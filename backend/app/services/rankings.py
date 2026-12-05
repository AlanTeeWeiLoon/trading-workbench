"""Rankings: leaderboards over stocks the app already knows (#/rankings).

Every board is built from data already saved; a page view costs no moomoo call:

* `market_earnings` holds each stock's quarterly EPS / revenue vs consensus
  (and moomoo's market cap). It is harvested from the full-market earnings
  calendar days in `api_cache` (each day covers every US report, ~4,000
  stocks over the last few years), so the history outlives that cache's month.
  `start_backfill` fetches the older weeks the cache never saw: one paced
  calendar call per week, no candle quota.
* saved daily candles (split-adjusted like the chart) for the price boards:
  time below the 200-day average, distance from the 1-year high, 1-year return.
* ValueSource (`stock_valuations` + singles) for moat, sector, fair-value gap
  and the S&P 500 universe.

A board describes; it is a place to look, not a buy signal. Only earnings
acceleration has published evidence behind it (He & Narayanamoorthy, JAE).
"""
from __future__ import annotations

import json
import logging
import math
import pickle
import re
import threading
import time
from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import select, text

from ..db.database import SessionLocal, with_write_retry
from ..db.models import (
    ApiCacheEntry,
    AppSetting,
    MarketEarnings,
    StockValuation,
    StockValuationSingle,
    WatchlistMembership,
)
from . import activity, splits
from .share_class import fold

log = logging.getLogger("rankings")

GROWTH_BAR = 0.10  # "double-digit" growth
PIPS = 12  # quarters shown per streak row
HISTORY_Q = 24  # quarters a streak may count back (the table keeps 5 years) - not capped at PIPS
TOP = 50  # rows per board
STALE_REPORT_DAYS = 200  # a stock whose last report is older has stopped reporting
KEEP_YEARS = 5
DOWN_MIN_DAYS = 40  # a "downtrend" board row: at least ~2 months under the 200-day
SOON_DAYS = 21
MEMO_S = 15 * 60
BACKFILL_WEEKS = 261  # ~5 years, what the table keeps: long streaks need the history (a 3-year fill capped them at ~13)
_SETTING = "rankings_backfill_weeks"

_PERIOD = re.compile(r"^(\d{4})Q([1-4])$")


# ---- pure helpers ---------------------------------------------------------------

def _num(v) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def prev_q(p: str) -> str:
    y, q = int(p[:4]), int(p[5])
    return f"{y - 1}Q4" if q == 1 else f"{y}Q{q - 1}"


def year_ago(p: str) -> str:
    return f"{int(p[:4]) - 1}Q{p[5]}"


def last_quarters(latest: str, n: int = PIPS) -> list[str]:
    """`n` fiscal quarters ending at `latest`, oldest first."""
    out = [latest]
    while len(out) < n:
        out.append(prev_q(out[-1]))
    return out[::-1]


def growth(new: float | None, old: float | None) -> float | None:
    """Year-over-year growth; None when the base is missing or not positive
    (growth off a loss means nothing)."""
    if new is None or old is None or old <= 0:
        return None
    return new / old - 1


def streak(states: list[bool | None]) -> int:
    """Consecutive True from the newest end; a quarter with no data ends it."""
    n = 0
    for s in reversed(states):
        if s is not True:
            break
        n += 1
    return n


def pip(s: bool | None) -> str:
    return "hit" if s is True else "miss" if s is False else "none"


def accel_run(g: list[float | None]) -> int:
    """How many quarters in a row (newest back) positive growth got faster."""
    n = 0
    for i in range(len(g) - 1, 0, -1):
        a, b = g[i], g[i - 1]
        if a is None or b is None or a <= 0 or a <= b:
            break
        n += 1
    return n


def sma200(closes: list[float]) -> list[float | None]:
    n = len(closes)
    sma: list[float | None] = [None] * n
    if n < 200:
        return sma
    run = sum(closes[:200])
    sma[199] = run / 200
    for i in range(200, n):
        run += closes[i] - closes[i - 200]
        sma[i] = run / 200
    return sma


def price_state(days: list[str], closes: list[float], sma: list, i: int) -> dict | None:
    """Trend facts as of bar `i` (closes oldest first): the run of closes under
    a FALLING 200-day average, the 1-year high and return. Only bars up to `i`
    are read, so the measurement can replay it at any past date."""
    if i < 219:
        return None
    last = closes[i]
    below = 0
    j = i
    while j >= 199 and closes[j] < sma[j]:
        below += 1
        j -= 1
    falling = sma[i] < sma[i - 20]
    hi = max(closes[max(0, i - 251): i + 1])
    ret_1y = last / closes[i - 252] - 1 if i >= 252 and closes[i - 252] > 0 else None
    return {
        "last": last,
        "below_days": below if falling else 0,
        "below_since": days[i - below + 1] if below else None,
        "capped": j < 199 and below > 0,  # ran out of history: "at least"
        "from_high": last / hi - 1 if hi > 0 else None,
        "ret_1y": ret_1y,
    }


def price_read(days: list[str], closes: list[float]) -> dict | None:
    """price_state as of the newest bar."""
    if len(closes) < 220:
        return None
    return price_state(days, closes, sma200(closes), len(closes) - 1)


# ---- harvest -----------------------------------------------------------------------

_seen: dict[str, float] = {}  # cache key -> stored_at already harvested
_harvest_lock = threading.Lock()


def _rows_of(value) -> list[dict]:
    return [r for r in (value or []) if isinstance(r, dict)]


def _upsert(rows: list[dict]) -> int:
    recs = []
    for r in rows:
        code, period = r.get("security") or r.get("code"), r.get("period_text")
        if not code or not str(code).startswith("US.") or not period or not _PERIOD.match(str(period)):
            continue
        recs.append({
            "code": code, "period": period, "report_date": str(r.get("earnings_date") or "")[:10] or None,
            "name": r.get("name"), "eps_actual": _num(r.get("eps_actual")), "eps_est": _num(r.get("eps_predict")),
            "rev_actual": _num(r.get("revenue_actual")), "rev_est": _num(r.get("revenue_predict")),
            "market_cap": _num(r.get("market_cap")), "price": _num(r.get("price")),
        })
    if not recs:
        return 0
    sql = text(
        "INSERT INTO market_earnings (code, period, report_date, name, eps_actual, eps_est, rev_actual, rev_est, market_cap, price) "
        "VALUES (:code, :period, :report_date, :name, :eps_actual, :eps_est, :rev_actual, :rev_est, :market_cap, :price) "
        "ON CONFLICT(code, period) DO UPDATE SET "
        "report_date = COALESCE(excluded.report_date, report_date), name = COALESCE(excluded.name, name), "
        "eps_actual = COALESCE(excluded.eps_actual, eps_actual), eps_est = COALESCE(excluded.eps_est, eps_est), "
        "rev_actual = COALESCE(excluded.rev_actual, rev_actual), rev_est = COALESCE(excluded.rev_est, rev_est), "
        "market_cap = COALESCE(excluded.market_cap, market_cap), price = COALESCE(excluded.price, price)"
    )

    def go():
        with SessionLocal() as s:
            s.execute(sql, recs)
            s.commit()

    with_write_retry(go)
    return len(recs)


def harvest() -> int:
    """Copy new full-market calendar days from the cache into market_earnings."""
    with _harvest_lock:
        with SessionLocal() as s:
            keys = s.execute(
                select(ApiCacheEntry.key, ApiCacheEntry.stored_at).where(
                    (ApiCacheEntry.key.like("earncal:%")) | (ApiCacheEntry.key.like("earnrange:%"))
                )
            ).all()
            todo = [k for k, at in keys if _seen.get(k) != at]
            blobs = {k: (v, at) for k, v, at in s.execute(
                select(ApiCacheEntry.key, ApiCacheEntry.value, ApiCacheEntry.stored_at).where(ApiCacheEntry.key.in_(todo))
            ).all()} if todo else {}
        rows: list[dict] = []
        for k, (blob, at) in blobs.items():
            try:
                rows += _rows_of(pickle.loads(blob))
            except Exception:  # noqa: BLE001  a corrupt cache row just gets skipped
                pass
        n = _upsert(rows)
        for k, (_b, at) in blobs.items():
            _seen[k] = at
        return n


def _trim() -> None:
    cut = (date.today() - timedelta(days=365 * KEEP_YEARS)).isoformat()

    def go():
        with SessionLocal() as s:
            s.execute(text("DELETE FROM market_earnings WHERE report_date < :c"), {"c": cut})
            s.commit()

    with_write_retry(go)


# ---- per-stock features -----------------------------------------------------------

def _earnings_features(rows: list[MarketEarnings], today: str) -> dict | None:
    by = {r.period: r for r in rows}
    reported = [r for r in rows if r.report_date and r.report_date <= today and (r.eps_actual is not None or r.rev_actual is not None)]
    if not reported:
        return None
    latest = max(reported, key=lambda r: r.period)
    if (date.fromisoformat(today) - date.fromisoformat(latest.report_date)).days > STALE_REPORT_DAYS:
        return None
    # the whole saved history: a streak is counted over all of it (AAPL's
    # 13-quarter double beat read as 12 when it was counted inside the pips);
    # the pips and series show the last PIPS quarters
    qs = last_quarters(latest.period, HISTORY_Q)

    def val(p, f):
        r = by.get(p)
        return getattr(r, f) if r is not None else None

    rev_g = [growth(val(p, "rev_actual"), val(year_ago(p), "rev_actual")) for p in qs]
    eps_g = [growth(val(p, "eps_actual"), val(year_ago(p), "eps_actual")) for p in qs]

    def beat(p):
        r = by.get(p)
        if r is None or None in (r.eps_actual, r.eps_est, r.rev_actual, r.rev_est):
            return None
        return r.eps_actual > r.eps_est and r.rev_actual > r.rev_est

    beats = [beat(p) for p in qs]
    rev_dd = [None if g is None else g >= GROWTH_BAR for g in rev_g]
    eps_dd = [None if g is None else g >= GROWTH_BAR for g in eps_g]
    # by date alone, so a replay at a past date sees the report that came next
    upcoming = sorted((r for r in rows if r.report_date and r.report_date > today), key=lambda r: r.report_date)
    capped = [r for r in rows if r.market_cap]
    a, e = latest.eps_actual, latest.eps_est
    surprise = (a - e) / abs(e) if a is not None and e is not None and abs(e) >= 0.05 else None
    cap_row = max(capped, key=lambda r: r.report_date or "") if capped else None
    return {
        "name": latest.name,
        "latest": latest.period,
        "latest_date": latest.report_date,
        "rev": latest.rev_actual,
        "rev_g": rev_g[-1],
        "eps_g": eps_g[-1],
        "rev_g_series": rev_g[-PIPS:],
        "eps_g_series": eps_g[-PIPS:],
        "rev_streak": streak(rev_dd),
        "rev_pips": [pip(s) for s in rev_dd[-PIPS:]],
        "eps_streak": streak(eps_dd),
        "eps_pips": [pip(s) for s in eps_dd[-PIPS:]],
        "beat_streak": streak(beats),
        "beat_pips": [pip(s) for s in beats[-PIPS:]],
        "accel": accel_run(eps_g[-PIPS:]),
        "rev_up4": all(g is not None and g > 0 for g in rev_g[-4:]),
        "next_date": upcoming[0].report_date if upcoming else None,
        "surprise": surprise,
        "eps": a,
        "eps_est": e,
        "cap": cap_row.market_cap if cap_row else None,
        "cap_price": cap_row.price if cap_row else None,
    }


def _load_series(session, since: str, fresh_only: bool) -> dict[str, tuple[list[str], list[float]]]:
    """Saved daily closes per US stock, split-adjusted like the chart."""
    out: dict[str, tuple[list[str], list[float]]] = {}
    rows = session.execute(
        text("SELECT code, time_key, close FROM candles WHERE period = 'K_DAY' AND time_key >= :s AND close > 0 ORDER BY code, time_key"),
        {"s": since},
    )
    stale = (date.today() - timedelta(days=10)).isoformat()
    cur, days, closes = None, [], []

    def flush():
        if cur is None or not days or not cur.startswith("US.") or (fresh_only and days[-1] < stale):
            return
        ev = splits.cached(cur)
        cl = closes
        if any(ex > days[0] for ex, _m in ev):
            cl = [c / splits.factor_after(ev, d) for d, c in zip(days, closes)]
        out[cur] = (days, cl)

    for code, tk, close in rows:
        if code != cur:
            flush()
            cur, days, closes = code, [], []
        days.append(str(tk)[:10])
        closes.append(float(close))
    flush()
    return out


def _price_features(session, since: str) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for code, (days, cl) in _load_series(session, since, fresh_only=True).items():
        r = price_read(days, cl)
        if r:
            out[code] = r
    return out


_memo: dict = {"at": 0.0, "data": None}
_memo_lock = threading.Lock()


def _features() -> dict:
    with _memo_lock:
        if _memo["data"] is not None and time.time() - _memo["at"] < MEMO_S:
            return _memo["data"]
        try:
            harvest()
            _trim()
        except Exception as exc:  # noqa: BLE001  boards still build from what is stored
            log.warning("rankings harvest failed: %s", exc)
        today = date.today().isoformat()
        with SessionLocal() as s:
            earn: dict[str, list] = defaultdict(list)
            for r in s.scalars(select(MarketEarnings)):
                earn[r.code].append(r)
            vals = {v.code: v for v in s.scalars(select(StockValuation))}
            singles = {v.code: v for v in s.scalars(select(StockValuationSingle))}
            watch = set(s.scalars(select(WatchlistMembership.code).distinct()))
            px = _price_features(s, (date.today() - timedelta(days=365 * 3 + 30)).isoformat())
        stocks: dict[str, dict] = {}
        for code in set(earn) | set(vals) | set(px):
            f = _earnings_features(earn[code], today) if code in earn else None
            v, sg, p = vals.get(code), singles.get(code), px.get(code)
            if not (f or v or p):
                continue
            cap = v.market_cap * 1e6 if v and v.market_cap else None
            if cap is None and f and f["cap"]:
                cap = f["cap"]
                if p and f["cap_price"]:  # moomoo's cap was at its own price: move it to today's
                    cap *= p["last"] / f["cap_price"]
            gap = v.discount_pct if v else (sg.discount_pct if sg else None)
            stocks[code] = {
                "code": code,
                "name": (v.company_name if v else None) or (sg.company_name if sg else None) or (f or {}).get("name"),
                "sector": (v.sector if v else None) or (sg.sector if sg else None),
                "moat": (v.moat if v else None) or (sg.moat if sg else None),
                "fv_gap": gap,
                "cap": cap,
                "sp500": v is not None,
                "watch": code in watch,
                "perf_1y": (v.perf_1y / 100 if v and v.perf_1y is not None else None),
                "earn": f,
                "px": p,
            }
        oldest = min((r.report_date for rs in earn.values() for r in rs if r.report_date), default=None)
        data = {
            "stocks": stocks,
            "coverage": {
                "earnings": sum(1 for s_ in stocks.values() if s_["earn"]),
                "prices": len(px),
                "moat": sum(1 for s_ in stocks.values() if s_["moat"]),
                "since": oldest,
            },
            "built_at": datetime.now().isoformat(timespec="seconds"),
        }
        _memo.update(at=time.time(), data=data)
        return data


def invalidate() -> None:
    with _memo_lock:
        _memo["data"] = None


# ---- boards ----------------------------------------------------------------------

def one_class(pool: list[dict]) -> list[dict]:
    """GOOG folded into GOOGL etc. (services/share_class.py)."""
    return fold(pool)


def _E(s: dict, k: str, d=None):
    v = (s["earn"] or {}).get(k)
    return d if v is None else v


def _P(s: dict, k: str, d=None):
    v = (s["px"] or {}).get(k)
    return d if v is None else v


def _one_y(s: dict):
    r = _P(s, "ret_1y")
    return r if r is not None else s.get("perf_1y")


def rules(today: date) -> dict[str, tuple]:
    """Each board's (qualifies, sort key) over a stock dict - shared by the live
    page and the replay in `measure`, so what is measured is what is shown."""
    soon = (today + timedelta(days=SOON_DAYS)).isoformat()
    recent = (today - timedelta(days=90)).isoformat()
    E, P = _E, _P
    return {
        "market_cap": (lambda s: bool(s["cap"]), lambda s: -(s["cap"] or 0)),
        "rev_growth": (lambda s: E(s, "rev_g") is not None and E(s, "rev", 0) >= 50e6, lambda s: -E(s, "rev_g")),
        "rev_streak": (lambda s: E(s, "rev_streak", 0) >= 4, lambda s: (-E(s, "rev_streak"), -E(s, "rev_g", 0))),
        "eps_streak": (lambda s: E(s, "eps_streak", 0) >= 4, lambda s: (-E(s, "eps_streak"), -E(s, "eps_g", 0))),
        "accel": (lambda s: E(s, "accel", 0) >= 2, lambda s: (-E(s, "accel"), -E(s, "eps_g", 0))),
        "double_beat": (lambda s: E(s, "beat_streak", 0) >= 4, lambda s: (-E(s, "beat_streak"), -(s["cap"] or 0))),
        "eps_surprise": (
            lambda s: E(s, "surprise") is not None and E(s, "latest_date", "") >= recent and E(s, "rev", 0) >= 50e6,
            lambda s: -E(s, "surprise"),
        ),
        "beaters_soon": (
            lambda s: E(s, "beat_streak", 0) >= 3 and E(s, "next_date") is not None and E(s, "next_date") <= soon,
            lambda s: (E(s, "next_date"), -E(s, "beat_streak")),
        ),
        "strong_1y": (lambda s: _one_y(s) is not None, lambda s: -_one_y(s)),
        "near_high_growth": (
            lambda s: P(s, "from_high") is not None and P(s, "from_high") >= -0.05 and E(s, "rev_g", 0) >= 0.20,
            lambda s: -E(s, "rev_g"),
        ),
        "moat_discount": (
            lambda s: s["moat"] == "WIDE" and s["fv_gap"] is not None and s["fv_gap"] < 0, lambda s: s["fv_gap"],
        ),
        "moat_downtrend": (
            lambda s: s["moat"] in ("WIDE", "NARROW") and P(s, "below_days", 0) >= DOWN_MIN_DAYS,
            lambda s: -P(s, "below_days"),
        ),
        "growing_downtrend": (
            lambda s: P(s, "below_days", 0) >= DOWN_MIN_DAYS and E(s, "rev_up4", False),
            lambda s: -P(s, "below_days"),
        ),
    }


_DOWN = {"since": lambda s: _P(s, "below_since"), "capped": lambda s: _P(s, "capped")}
EXTRAS: dict[str, dict] = {
    "market_cap": {"value": lambda s: s["cap"]},
    "rev_growth": {"value": lambda s: _E(s, "rev_g"), "rev": lambda s: _E(s, "rev")},
    "rev_streak": {"value": lambda s: _E(s, "rev_streak"), "pips": lambda s: _E(s, "rev_pips"), "growth": lambda s: _E(s, "rev_g")},
    "eps_streak": {"value": lambda s: _E(s, "eps_streak"), "pips": lambda s: _E(s, "eps_pips"), "growth": lambda s: _E(s, "eps_g")},
    "accel": {"value": lambda s: _E(s, "accel"), "growth": lambda s: _E(s, "eps_g"), "series": lambda s: _E(s, "eps_g_series")[-5:]},
    "double_beat": {"value": lambda s: _E(s, "beat_streak"), "pips": lambda s: _E(s, "beat_pips")},
    "eps_surprise": {"value": lambda s: _E(s, "surprise"), "eps": lambda s: _E(s, "eps"), "eps_est": lambda s: _E(s, "eps_est"),
                     "report_date": lambda s: _E(s, "latest_date")},
    "beaters_soon": {"value": lambda s: _E(s, "beat_streak"), "pips": lambda s: _E(s, "beat_pips"), "next_date": lambda s: _E(s, "next_date")},
    "strong_1y": {"value": _one_y},
    "near_high_growth": {"value": lambda s: _E(s, "rev_g")},
    "moat_discount": {"value": lambda s: s["fv_gap"]},
    "moat_downtrend": {"value": lambda s: _P(s, "below_days"), **_DOWN},
    "growing_downtrend": {"value": lambda s: _P(s, "below_days"), "growth": lambda s: _E(s, "rev_g"), **_DOWN},
}


def _base(s: dict) -> dict:
    e, p = s["earn"] or {}, s["px"] or {}
    return {
        "code": s["code"], "name": s["name"], "sector": s["sector"], "moat": s["moat"],
        "cap": s["cap"], "fv_gap": s["fv_gap"], "latest": e.get("latest"),
        "from_high": p.get("from_high"),
    }


def boards(universe: str = "all", min_cap: float = 0) -> dict:
    data = _features()
    floor = (min_cap or 0) * 1e9
    pool = one_class([
        s for s in data["stocks"].values()
        if (universe != "sp500" or s["sp500"])
        and (universe != "watchlist" or s["watch"])
        and (floor <= 0 or (s["cap"] or 0) >= floor)
    ])
    out = {}
    for bid, (keep, key) in rules(date.today()).items():
        rows = sorted((s for s in pool if keep(s)), key=key)[:TOP]
        out[bid] = [{**_base(s), **{k: f(s) for k, f in EXTRAS[bid].items()}} for s in rows]
    return {
        "boards": out,
        "pool": len(pool),
        "coverage": data["coverage"],
        "built_at": data["built_at"],
        "backfill": backfill_status(),
        "measure": measure_status(),
    }


# ---- Fill History ------------------------------------------------------------------

_bf = {"running": False, "done": 0, "total": 0, "error": None}


def _weeks(today: date) -> list[str]:
    """Monday of every finished week in the backfill window, newest first."""
    monday = today - timedelta(days=today.weekday())
    return [(monday - timedelta(weeks=i)).isoformat() for i in range(1, BACKFILL_WEEKS + 1)]


def _done_weeks() -> set[str]:
    with SessionLocal() as s:
        row = s.get(AppSetting, _SETTING)
    try:
        return set(json.loads(row.value)) if row else set()
    except ValueError:
        return set()


def _mark_week(week: str) -> None:
    def go():
        with SessionLocal() as s:
            row = s.get(AppSetting, _SETTING)
            have = set(json.loads(row.value)) if row else set()
            have.add(week)
            if row is None:
                row = AppSetting(key=_SETTING, value="[]")
                s.add(row)
            row.value = json.dumps(sorted(have))
            row.updated_at = datetime.now().isoformat(timespec="seconds")
            s.commit()

    with_write_retry(go)


def backfill_status() -> dict:
    todo = [w for w in _weeks(date.today()) if w not in _done_weeks()]
    return {**_bf, "missing": len(todo), "window": BACKFILL_WEEKS}


def start_backfill(client) -> dict:
    """Fetch every finished week in the window not fetched before (one paced
    calendar call each, ~4 s apart), harvesting as it goes."""
    if _bf["running"]:
        return backfill_status()
    todo = [w for w in _weeks(date.today()) if w not in _done_weeks()]
    _bf.update(running=True, done=0, total=len(todo), error=None)

    def run():
        try:
            with activity.job("rankings_backfill", "Rankings: fill earnings history", total=len(todo)) as j:
                for w in todo:
                    end = (date.fromisoformat(w) + timedelta(days=6)).isoformat()
                    rows = client.earnings_calendar_range(w, end)
                    _upsert(_rows_of(rows))
                    _mark_week(w)
                    _bf["done"] += 1
                    j.step(w)
                    if _bf["done"] % 10 == 0:
                        invalidate()
        except Exception as exc:  # noqa: BLE001
            _bf["error"] = str(exc)[:200]
            log.warning("rankings backfill stopped: %s", exc)
        finally:
            _bf["running"] = False
            invalidate()
            start_measure()  # more history: re-measure the boards

    threading.Thread(target=run, name="rankings-backfill", daemon=True).start()
    return backfill_status()


# ---- Measure: did a board's picks beat the other stocks? ---------------------------
#
# Replays each board at past dates on saved data only: the board is rebuilt
# from the reports and prices known ON that date, its top picks are held for
# HOLD sessions, and each pick is scored against every other stock with saved
# prices that day (beat the median? return above the average?). Dates are a
# month apart while the hold is three months, so neighbouring dates overlap;
# the range is therefore a block bootstrap over runs of 3 dates.
#
# Caveats shown on the page: the universe is the stocks this app saved prices
# for (S&P 500, watchlists, names looked at - not a random sample), and moat
# is today's rating, not the one at the time. A board must beat the median 55%
# of the time with a range above 0 to count (the Pattern Screener's 5-point bar).

HOLD = 63
STEP = 21
PICKS = 20
MIN_PICKS = 60
BOOT = 2000
_MEASURE_KEY = "rankings_measure"
MEASURE_EVERY = timedelta(days=7)
NOT_MEASURED = {
    "market_cap": "A size list, not a pick",
    "moat_discount": "Fair-value history is too short (weekly since Sep 2026)",
}

_ms = {"running": False, "error": None}


def _block_boot(date_means: list[float], seed: int = 7) -> tuple[float, float] | None:
    import random

    n = len(date_means)
    if n < 6:
        return None
    rng = random.Random(seed)
    blocks = [date_means[i:i + 3] for i in range(0, n - 2)]
    k = math.ceil(n / 3)
    means = []
    for _ in range(BOOT):
        xs = [x for _ in range(k) for x in rng.choice(blocks)][:n]
        means.append(sum(xs) / len(xs))
    means.sort()
    return means[int(0.025 * BOOT)], means[int(0.975 * BOOT) - 1]


def verdict(picks: int, dates: int, beat: float, ci: tuple[float, float] | None) -> str:
    if picks < MIN_PICKS or dates < 6 or ci is None:
        return "thin"
    if beat >= 0.55 and ci[0] > 0:
        return "edge"
    if beat >= 0.5 and ci[1] > 0 and (ci[0] + ci[1]) > 0:
        return "weak"
    return "none"


def measure() -> dict:
    """Replay every measurable board (see the block comment above)."""
    from bisect import bisect_right
    from statistics import median

    with SessionLocal() as s:
        earn: dict[str, list] = defaultdict(list)
        for r in s.scalars(select(MarketEarnings)):
            earn[r.code].append(r)
        moat = {v.code: v.moat for v in s.scalars(select(StockValuationSingle))}
        moat.update({v.code: v.moat for v in s.scalars(select(StockValuation))})
        series = _load_series(s, "2021-01-01", fresh_only=False)
    if not series:
        return {"boards": {}, "error": "no saved prices"}
    smas = {c: sma200(cl) for c, (_d, cl) in series.items()}
    cal = (series.get("US.SPY") or max(series.values(), key=lambda t: len(t[0])))[0]
    first_report = min((r.report_date for rs in earn.values() for r in rs if r.report_date), default=None)
    if not first_report:
        return {"boards": {}, "error": "no earnings history"}
    # streak boards need ~5 quarters of reports behind them before they mean anything
    start = (date.fromisoformat(first_report) + timedelta(days=450)).isoformat()
    idx = [i for i in range(len(cal) - HOLD) if cal[i] >= start][::STEP]
    dates = [cal[i] for i in idx]

    acc: dict[str, dict] = {b: {"picks": 0, "beat": 0, "excess": [], "date_means": []} for b in EXTRAS if b not in NOT_MEASURED}
    universe_sizes = []
    for D in dates:
        Dd = date.fromisoformat(D)
        lo_day = (Dd - timedelta(days=5)).isoformat()
        stocks, fwd = [], {}
        for code, (dl, cl) in series.items():
            i = bisect_right(dl, D) - 1
            if i < 0 or dl[i] < lo_day or i + HOLD >= len(dl):
                continue
            fwd[code] = cl[i + HOLD] / cl[i] - 1
            f = _earnings_features(earn[code], D) if code in earn else None
            stocks.append({
                "code": code, "moat": moat.get(code), "fv_gap": None, "perf_1y": None,
                "cap": (f or {}).get("cap"), "earn": f, "px": price_state(dl, cl, smas[code], i),
            })
        stocks = one_class(stocks)
        if len(stocks) < 50:
            continue
        universe_sizes.append(len(stocks))
        rets = [fwd[x["code"]] for x in stocks]
        med, avg = median(rets), sum(rets) / len(rets)
        for bid, (keep, key) in rules(Dd).items():
            if bid not in acc:
                continue
            picks = sorted((x for x in stocks if keep(x)), key=key)[:PICKS]
            if not picks:
                continue
            ex = [fwd[x["code"]] - avg for x in picks]
            a = acc[bid]
            a["picks"] += len(picks)
            a["beat"] += sum(1 for x in picks if fwd[x["code"]] > med)
            a["excess"] += ex
            a["date_means"].append(sum(ex) / len(ex))

    out = {}
    for bid, a in acc.items():
        n = a["picks"]
        ci = _block_boot(a["date_means"])
        beat = a["beat"] / n if n else 0.0
        out[bid] = {
            "verdict": verdict(n, len(a["date_means"]), beat, ci),
            "picks": n,
            "dates": len(a["date_means"]),
            "beat_rate": round(beat, 4),
            "avg_excess": round(sum(a["excess"]) / n, 4) if n else None,
            "lo": round(ci[0], 4) if ci else None,
            "hi": round(ci[1], 4) if ci else None,
        }
    for bid, why in NOT_MEASURED.items():
        out[bid] = {"verdict": "na", "why": why}
    return {
        "boards": out,
        "hold": HOLD,
        "picks_per_date": PICKS,
        "first": dates[0] if dates else None,
        "last": dates[-1] if dates else None,
        "universe": round(sum(universe_sizes) / len(universe_sizes)) if universe_sizes else 0,
        "computed_at": datetime.now().isoformat(timespec="seconds"),
    }


def _saved_measure() -> dict | None:
    with SessionLocal() as s:
        row = s.get(AppSetting, _MEASURE_KEY)
    try:
        return json.loads(row.value) if row else None
    except ValueError:
        return None


def start_measure() -> None:
    if _ms["running"]:
        return
    _ms.update(running=True, error=None)

    def run():
        try:
            with activity.job("rankings_measure", "Rankings: measure boards"):
                res = measure()

            def go():
                with SessionLocal() as s:
                    row = s.get(AppSetting, _MEASURE_KEY)
                    if row is None:
                        row = AppSetting(key=_MEASURE_KEY, value="{}")
                        s.add(row)
                    row.value = json.dumps(res)
                    row.updated_at = res["computed_at"]
                    s.commit()

            with_write_retry(go)
        except Exception as exc:  # noqa: BLE001
            _ms["error"] = str(exc)[:200]
            log.warning("rankings measure failed: %s", exc)
        finally:
            _ms["running"] = False

    threading.Thread(target=run, name="rankings-measure", daemon=True).start()


def measure_status() -> dict:
    saved = _saved_measure()
    stale = saved is None or not saved.get("computed_at") or (
        datetime.now() - datetime.fromisoformat(saved["computed_at"]) > MEASURE_EVERY
    )
    if stale and not _bf["running"]:
        start_measure()  # weekly, in the background; the page shows the last result meanwhile
    return {**(saved or {}), "running": _ms["running"], "error": _ms["error"]}
