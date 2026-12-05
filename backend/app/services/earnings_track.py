"""Earnings track record: how a company's reports compared with the market's
consensus, report by report, plus what the market expects from the next one.

Sources (all read-only moomoo market data):
  * `get_financials_earnings_price_history` lists the past report dates, each
    with the options-implied move (`predict_vola_ratio_newest`, in %) and the
    IV crush.
  * `get_earnings_calendar` on a report date gives that report's actual vs
    consensus EPS / revenue. Past results never change, so each report is
    fetched ONCE and kept in `earnings_results` for good.
  * `get_financials_earnings_price_move` gives the post-report price reaction.

moomoo paces history calls 4 s apart, so a first visit (about 14 calls) is
backfilled in a background thread while the page shows what is stored so far.
Network calls never run inside a DB session (the lock lesson): read, release,
fetch, then write each row in its own short session.
"""
from __future__ import annotations

import logging
import math
import threading
import time
from datetime import date, datetime, timedelta
from statistics import median

from sqlalchemy import select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import EarningsEstimate, EarningsResult
from ..moomoo_client import MoomooClient, MoomooError
from . import financials_cache
from .earnings_service import _reaction_by_period, _sane_surprise

log = logging.getLogger("earnings_track")

KEEP = 12  # reports shown and backfilled
RECHECK_S = 6 * 3600  # look for a new report / refresh the next estimate this often
# S&P 500 base rates, FactSet Earnings Insight 5-year averages (Feb 2026): a
# beat is the norm, so a stock's own rate is read against these.
BASE_EPS_BEAT = 0.78
BASE_REV_BEAT = 0.70
# moomoo's EPS "actual" is GAAP diluted EPS but its estimate is the analysts'
# (usually ADJUSTED) consensus. A GAAP "miss" of more than 10% while revenue
# came in line usually means one-off charges, not a real miss. Two or more such
# quarters and the stock's EPS record is flagged as not comparable.
BASIS_GAP_SURPRISE = -0.10
BASIS_GAP_REV_FLOOR = -0.02
BASIS_GAP_MAX = 2

# ---- phase 3: report-day gap risk (measured) -------------------------------
# 2,760 US reports 2022-26 on the cached daily bars (scratchpad earn_study.py,
# 2026-10-06), bucketed by the stock's TYPICAL report-day move (mean |move| of
# its previous 4 reports) divided by a swing stop of 1.5 x ATR(14):
#   (lo, hi, share that GAPPED DOWN through the stop at the open,
#            share that closed the report day worse than -1.5R)
# It held in both halves (2022-23 and 2024-26) and rises steadily with the
# ratio, so it is shown as measured. The post-earnings DRIFT ideas were also
# tested and did not beat the universe's own drift, so they are not used.
GAP_RISK = (
    (0.0, 0.5, 0.121, 0.104),
    (0.5, 1.0, 0.152, 0.126),
    (1.0, 1.5, 0.204, 0.171),
    (1.5, 2.5, 0.256, 0.220),
    (2.5, 99.0, 0.241, 0.233),
)
GAP_RISK_N = 2760
STOP_ATR = 1.5


def typical_move(reactions: list[float | None]) -> float | None:
    """Mean |report-day move| over the newest 4 reports (needs 3), as a fraction.
    `reactions` newest first."""
    v = [abs(x) for x in reactions if x is not None][:4]
    return sum(v) / len(v) if len(v) >= 3 else None


def gap_risk(move: float | None, stop_pct: float | None) -> dict | None:
    """The measured risk for a typical move vs a stop distance (both fractions
    of price): ratio, share that gapped down through the stop, share worse than
    -1.5R on the day."""
    if move is None or not stop_pct or stop_pct <= 0:
        return None
    ratio = move / stop_pct
    for lo, hi, down, tail in GAP_RISK:
        if lo <= ratio < hi:
            return {"ratio": ratio, "down_past": down, "worse_than_1_5r": tail}
    return None


_lock = threading.Lock()
_running: set[str] = set()
_checked: dict[str, float] = {}  # code -> monotonic time of the last backfill run
_next: dict[str, dict | None] = {}  # code -> the next report (memo, refreshed with the backfill)


def _num(v) -> float | None:
    try:
        f = None if v is None else float(v)
    except (TypeError, ValueError):
        return None
    return None if f is None or math.isnan(f) else f


def norm_period(p: str | None) -> str | None:
    """'2026/Q4' and '2026Q4' -> '2026Q4' (the financials chart uses the slash)."""
    return p.replace("/", "").strip() if p else None


def report_events(history: list[dict], today: str) -> list[dict]:
    """Distinct past reports, newest first, from the price-history rows (one row
    per trading day around each report, so de-duplicate on the report date)."""
    seen: dict[str, dict] = {}
    for r in history:
        d = r.get("pub_trading_day_str")
        if not d or d > today or d in seen:
            continue
        seen[d] = {
            "date": d,
            "period": norm_period(r.get("period_text")),
            "pub_type": r.get("pub_type") or None,
            "implied_move": _num(r.get("predict_vola_ratio_newest")),
            "iv_crush": _num(r.get("option_iv_crush")),
        }
    return sorted(seen.values(), key=lambda e: e["date"], reverse=True)


def calendar_numbers(rows: list[dict], code: str) -> dict | None:
    for r in rows:
        if str(r.get("security")) == code:
            return {
                "period": norm_period(r.get("period_text")),
                "pub_type": r.get("pub_type") or None,
                "eps_actual": _num(r.get("eps_actual")),
                "eps_est": _num(r.get("eps_predict")),
                "rev_actual": _num(r.get("revenue_actual")),
                "rev_est": _num(r.get("revenue_predict")),
            }
    return None


# ---- backfill (background) -------------------------------------------------


def _stored_dates(code: str) -> dict[str, EarningsResult]:
    with SessionLocal() as s:
        rows = s.scalars(select(EarningsResult).where(EarningsResult.code == code)).all()
        s.expunge_all()
    return {r.report_date: r for r in rows}


def _write(code: str, ev: dict, nums: dict | None, reaction: float | None) -> None:
    def go():
        with SessionLocal() as s:
            row = s.scalar(
                select(EarningsResult).where(EarningsResult.code == code, EarningsResult.report_date == ev["date"])
            )
            if row is None:
                row = EarningsResult(code=code, report_date=ev["date"])
                s.add(row)
            row.period = (nums or {}).get("period") or ev["period"]
            row.pub_type = (nums or {}).get("pub_type") or ev["pub_type"]
            for k in ("eps_actual", "eps_est", "rev_actual", "rev_est"):
                if nums and nums.get(k) is not None:
                    setattr(row, k, nums[k])
            row.implied_move = ev["implied_move"] if ev["implied_move"] is not None else row.implied_move
            row.iv_crush = ev["iv_crush"] if ev["iv_crush"] is not None else row.iv_crush
            if reaction is not None:
                row.reaction_pct = reaction
            row.fetched_at = datetime.now().isoformat(timespec="seconds")
            s.commit()

    with_write_retry(go)


def find_next(client: MoomooClient, code: str, history: list[dict], last_date: str | None, today: date) -> dict | None:
    """The next report and its consensus. Its date is in the price history once
    moomoo lists it; otherwise look in the earnings-calendar weeks around the
    usual cadence (last report + 11 to 15 weeks). Week calls are cached 6 h and
    shared by every ticker."""
    iso = today.isoformat()
    future = sorted({r.get("pub_trading_day_str") for r in history if (r.get("pub_trading_day_str") or "") > iso})
    candidates: list[tuple[str, str]] = []
    if future:
        candidates.append((future[0], future[0]))
    elif last_date:
        base = date.fromisoformat(last_date)
        for wk in range(11, 16):
            begin = base + timedelta(weeks=wk)
            end = begin + timedelta(days=6)
            if end < today or begin > today + timedelta(days=120):
                continue
            candidates.append((begin.isoformat(), end.isoformat()))
    for begin, end in candidates:
        try:
            rows = (
                client.earnings_calendar_on(begin) if begin == end else client.earnings_calendar_range(begin, end)
            )
        except MoomooError:
            continue
        for r in rows:
            if str(r.get("security")) != code:
                continue
            d = str(r.get("earnings_date") or begin)[:10]
            if d < iso:
                continue
            return {
                "date": d,
                "period": norm_period(r.get("period_text")),
                "pub_type": r.get("pub_type") or None,
                "eps_est": _num(r.get("eps_predict")),
                "rev_est": _num(r.get("revenue_predict")),
            }
    return None


def backfill(client: MoomooClient, code: str, today: date | None = None) -> None:
    """Store every missing past report (newest first, up to KEEP) and refresh the
    next-report memo. Safe to call repeatedly: stored reports are skipped."""
    today = today or date.today()
    try:
        history = client.earnings_history(code)
    except MoomooError as exc:
        log.info("earnings history %s unavailable: %s", code, exc)
        return
    events = report_events(history, today.isoformat())[:KEEP]
    stored = _stored_dates(code)
    missing = [e for e in events if e["date"] not in stored or stored[e["date"]].eps_actual is None and stored[e["date"]].rev_actual is None]
    no_reaction = [e for e in events if e["date"] in stored and stored[e["date"]].reaction_pct is None]
    reactions = _reaction_by_period(client, code) if (missing or no_reaction) else {}
    for ev in missing:
        try:
            nums = calendar_numbers(client.earnings_calendar_on(ev["date"]), code)
        except MoomooError as exc:
            log.info("earnings calendar %s %s failed: %s", code, ev["date"], exc)
            continue
        _write(code, ev, nums, (reactions.get(ev["date"]) or {}).get("reaction_pct"))
    for ev in no_reaction:
        rx = (reactions.get(ev["date"]) or {}).get("reaction_pct")
        if rx is not None:
            _write(code, ev, None, rx)
    nxt = find_next(client, code, history, events[0]["date"] if events else None, today)
    _next[code] = nxt
    if nxt:
        record_estimates([{"code": code, **nxt}], today)


def ensure(client: MoomooClient, code: str) -> bool:
    """Kick off a background backfill if this ticker hasn't been checked in the
    last RECHECK_S. Returns True while one is running."""
    with _lock:
        if code in _running:
            return True
        last = _checked.get(code)
        if last is not None and time.monotonic() - last < RECHECK_S:
            return False
        _running.add(code)

    def run():
        try:
            backfill(client, code)
        except Exception:  # noqa: BLE001 - a background refresh must never crash the app
            log.exception("earnings track backfill %s failed", code)
        finally:
            with _lock:
                _running.discard(code)
                _checked[code] = time.monotonic()

    threading.Thread(target=run, name=f"earnings-track-{code}", daemon=True).start()
    return True


# ---- the summary (pure) ----------------------------------------------------


def _surprise(actual: float | None, est: float | None) -> float | None:
    if actual is None or est is None or est == 0:
        return None
    return (actual - est) / abs(est)


def _tally(pairs: list[tuple[float | None, float | None]], *, eps: bool) -> dict:
    """Beat / met / missed counts and the typical surprise for one metric."""
    beat = met = missed = 0
    sur: list[float] = []
    for a, e in pairs:
        if a is None or e is None:
            continue
        # EPS is reported to the cent, so equal-to-the-cent is "met"; revenue
        # within 0.1% of the estimate counts as met too.
        if (eps and round(a, 2) == round(e, 2)) or (not eps and e and abs(a - e) / abs(e) < 0.001):
            met += 1
        elif a > e:
            beat += 1
        else:
            missed += 1
        s = _sane_surprise(_surprise(a, e), e) if eps else _surprise(a, e)
        if s is not None:
            sur.append(s)
    n = beat + met + missed
    return {
        "n": n,
        "beat": beat,
        "met": met,
        "missed": missed,
        "beat_rate": beat / n if n else None,
        "avg_surprise": sum(sur) / len(sur) if sur else None,
        "median_surprise": median(sur) if sur else None,
        "surprises": sur,
    }


def basis_gap(r: EarningsResult) -> bool:
    """A GAAP EPS shortfall the revenue line doesn't explain (see BASIS_GAP_*)."""
    es = _surprise(r.eps_actual, r.eps_est)
    rs = _surprise(r.rev_actual, r.rev_est)
    return es is not None and es < BASIS_GAP_SURPRISE and (rs is None or rs > BASIS_GAP_REV_FLOOR)


def summarize(
    code: str,
    rows: list[EarningsResult],
    nxt: dict | None,
    filling: bool,
    estimates: list[EarningsEstimate] | None = None,
    today: date | None = None,
) -> dict:
    rows = sorted(rows, key=lambda r: r.report_date, reverse=True)[:KEEP]
    gaps = sum(1 for r in rows if basis_gap(r))
    eps_ok = gaps < BASIS_GAP_MAX
    reports = [
        {
            "date": r.report_date,
            "period": r.period,
            "pub_type": r.pub_type,
            "eps_actual": r.eps_actual,
            "eps_est": r.eps_est,
            "eps_surprise": _sane_surprise(_surprise(r.eps_actual, r.eps_est), r.eps_est),
            "rev_actual": r.rev_actual,
            "rev_est": r.rev_est,
            "rev_surprise": _surprise(r.rev_actual, r.rev_est),
            "implied_move": r.implied_move,
            "reaction": r.reaction_pct,
            "basis_gap": basis_gap(r),
        }
        for r in rows
    ]
    eps = _tally([(r.eps_actual, r.eps_est) for r in rows], eps=True)
    rev = _tally([(r.rev_actual, r.rev_est) for r in rows], eps=False)
    both = [r for r in rows if None not in (r.eps_actual, r.eps_est, r.rev_actual, r.rev_est)]
    doubles = sum(1 for r in both if r.eps_actual > r.eps_est and r.rev_actual > r.rev_est)
    rx = [r for r in rows if r.reaction_pct is not None]
    with_move = [r for r in rx if r.implied_move]
    stats = {
        "eps": {k: v for k, v in eps.items() if k != "surprises"},
        "rev": {k: v for k, v in rev.items() if k != "surprises"},
        "double_beats": doubles,
        "both_n": len(both),
        "reaction_n": len(rx),
        "up_after": sum(1 for r in rx if r.reaction_pct > 0),
        "avg_abs_reaction": sum(abs(r.reaction_pct) for r in rx) / len(rx) if rx else None,
        "avg_implied_move": (sum(r.implied_move for r in with_move) / len(with_move) / 100) if with_move else None,
        "beyond_implied": sum(1 for r in with_move if abs(r.reaction_pct) * 100 > r.implied_move),
        "implied_n": len(with_move),
        "beat_but_fell": sum(
            1 for r in rx if r.eps_actual is not None and r.eps_est is not None and r.eps_actual > r.eps_est and r.reaction_pct < 0
        ),
        "typical_move": typical_move([r.reaction_pct for r in rows]),
        "eps_comparable": eps_ok,
        "basis_gaps": gaps,
        "base_eps_beat": BASE_EPS_BEAT,
        "base_rev_beat": BASE_REV_BEAT,
    }
    next_out = None
    if nxt:
        prior = _year_ago(nxt.get("period"), rows)
        eps_med = eps["median_surprise"] if eps["n"] >= 4 and eps_ok else None
        rev_med = rev["median_surprise"] if rev["n"] >= 4 else None
        next_out = {
            **nxt,
            # an adjusted estimate over last year's GAAP figure is no growth rate
            "eps_yoy": _growth(nxt.get("eps_est"), prior.eps_actual if prior else None) if eps_ok else None,
            "rev_yoy": _growth(nxt.get("rev_est"), prior.rev_actual if prior else None),
            # "If it beats by its usual margin": consensus x (1 + median surprise).
            "eps_if_usual": nxt["eps_est"] * (1 + eps_med) if nxt.get("eps_est") is not None and eps_med is not None else None,
            "rev_if_usual": nxt["rev_est"] * (1 + rev_med) if nxt.get("rev_est") is not None and rev_med is not None else None,
            **revisions([e for e in (estimates or []) if e.period == nxt.get("period")], today or date.today()),
        }
    return {"code": code, "filling": filling, "reports": reports, "stats": stats, "next": next_out}


def fill_gaps(reports: list[dict], fin: dict | None) -> list[dict]:
    """Quarters moomoo's report list skips, filled from the saved quarterly
    statements: actual EPS / revenue only (no date, consensus or reaction, so
    they never count in the beat record).

    NU (2026-11-12): get_financials_earnings_price_history jumps from 2026 Q3
    to 2025 Q3 and the earnings calendar has no NU row for those weeks either
    (sorted by market cap), while the statements carry 2025 Q4 - 2026 Q2. Only
    quarters BETWEEN two listed reports are filled, so a company whose
    statement and report periods are labelled differently gets nothing odd."""
    have = [r["period"] for r in reports if r.get("period")]
    if len(have) < 2 or not fin:
        return reports
    lo, hi = min(have), max(have)
    m = fin.get("metrics") or {}
    eps = {norm_period(p["period"]): p.get("value") for p in m.get("eps") or []}
    rev = {norm_period(p["period"]): p.get("value") for p in m.get("revenue") or []}
    extra = [
        {"date": None, "period": per, "pub_type": None, "eps_actual": eps.get(per), "eps_est": None,
         "eps_surprise": None, "rev_actual": rev.get(per), "rev_est": None, "rev_surprise": None,
         "implied_move": None, "reaction": None, "basis_gap": False, "source": "statements"}
        for per in sorted(set(eps) | set(rev))
        if per and lo < per < hi and per not in have
    ]
    if not extra:
        return reports
    return sorted(reports + extra, key=lambda r: r.get("period") or "", reverse=True)


def _year_ago(period: str | None, rows: list[EarningsResult]) -> EarningsResult | None:
    if not period or len(period) < 6 or not period[:4].isdigit():
        return None
    want = f"{int(period[:4]) - 1}{period[4:]}"
    return next((r for r in rows if r.period == want), None)


def _growth(new: float | None, old: float | None) -> float | None:
    if new is None or old is None or old <= 0:
        return None
    return new / old - 1


def track(client: MoomooClient, code: str, fetch: bool = True) -> dict:
    """What the endpoint returns: the stored record now (pure SQLite), with a
    background backfill started when the ticker is due for a check. With
    `fetch=False` it never asks moomoo: just what's saved (the stock page shows
    that until the user presses Check, to save API calls)."""
    if fetch:
        filling = ensure(client, code)
    else:
        with _lock:
            filling = code in _running
    with SessionLocal() as s:
        rows = s.scalars(select(EarningsResult).where(EarningsResult.code == code)).all()
        ests = s.scalars(select(EarningsEstimate).where(EarningsEstimate.code == code)).all()
        nxt = _next.get(code) or _latest_upcoming(list(ests), date.today())
        out = summarize(code, list(rows), nxt, filling, list(ests))
        atr = _atr_pct(s, code)
    try:
        out["reports"] = fill_gaps(out["reports"], financials_cache.stored(code, "quarter"))
    except Exception as exc:  # noqa: BLE001 - the record stands without the fill
        log.info("earnings gap fill %s: %s", code, exc)
    st = out["stats"]
    st["atr_pct"] = atr
    st["gap_risk"] = gap_risk(st["typical_move"], STOP_ATR * atr if atr else None)
    st["gap_risk_n"] = GAP_RISK_N
    return out


def _atr_pct(session, code: str) -> float | None:
    """ATR(14) / last close from the cached daily bars (None if too few)."""
    from ..db.models import Candle

    bars = session.execute(
        select(Candle.high, Candle.low, Candle.close)
        .where(Candle.code == code, Candle.period == "K_DAY", Candle.close.is_not(None))
        .order_by(Candle.time_key.desc())
        .limit(15)
    ).all()[::-1]
    if len(bars) < 15:
        return None
    trs = [max(h - l, abs(h - bars[i - 1][2]), abs(l - bars[i - 1][2])) for i, (h, l, _c) in enumerate(bars) if i > 0]
    last = bars[-1][2]
    return (sum(trs) / len(trs)) / last if last else None


def _latest_upcoming(ests: list[EarningsEstimate], today: date) -> dict | None:
    """After a restart the next-report memo is empty: fall back to the newest
    recorded consensus for a report that is still ahead."""
    iso = today.isoformat()
    ahead = [e for e in ests if e.report_date and e.report_date >= iso]
    if not ahead:
        return None
    e = max(ahead, key=lambda x: (x.as_of, x.report_date or ""))
    return {"date": e.report_date, "period": e.period, "pub_type": None, "eps_est": e.eps_est, "rev_est": e.rev_est}


# ---- phase 2: estimate revisions ---------------------------------------------

REVISION_WINDOWS = (7, 30, 90)


def record_estimates(items: list[dict], today: date | None = None) -> int:
    """Write today's consensus for upcoming reports (one row per ticker, period
    and day; a re-read the same day overwrites). Items: code, period, date,
    eps_est, rev_est. Pure SQLite - call it after the network fetch."""
    iso = (today or date.today()).isoformat()
    todo = [i for i in items if i.get("period") and (i.get("eps_est") is not None or i.get("rev_est") is not None)]
    if not todo:
        return 0

    def go():
        with SessionLocal() as s:
            for i in todo:
                row = s.scalar(
                    select(EarningsEstimate).where(
                        EarningsEstimate.code == i["code"],
                        EarningsEstimate.period == i["period"],
                        EarningsEstimate.as_of == iso,
                    )
                )
                if row is None:
                    row = EarningsEstimate(code=i["code"], period=i["period"], as_of=iso)
                    s.add(row)
                row.report_date = i.get("date")
                row.eps_est = i.get("eps_est")
                row.rev_est = i.get("rev_est")
            s.commit()

    with_write_retry(go)
    return len(todo)


def revisions(ests: list[EarningsEstimate], today: date) -> dict:
    """How one upcoming report's consensus has moved: the change vs the newest
    reading at least 7 / 30 / 90 days old (None until the ledger is that old),
    plus how long it has been tracked and every reading for a sparkline."""
    ests = sorted(ests, key=lambda e: e.as_of)
    out: dict = {"est_since": ests[0].as_of if ests else None, "est_points": len(ests), "est_history": []}
    if not ests:
        return out
    latest = ests[-1]
    for days in REVISION_WINDOWS:
        cut = (today - timedelta(days=days)).isoformat()
        old = [e for e in ests if e.as_of <= cut]
        base = old[-1] if old else None
        out[f"eps_rev_{days}d"] = _change(latest.eps_est, base.eps_est if base else None)
        out[f"rev_rev_{days}d"] = _change(latest.rev_est, base.rev_est if base else None)
    out["est_history"] = [{"as_of": e.as_of, "eps_est": e.eps_est, "rev_est": e.rev_est} for e in ests[-120:]]
    return out


def _change(new: float | None, old: float | None) -> float | None:
    if new is None or old is None or old == 0:
        return None
    return (new - old) / abs(old)


def sweep_estimates(client: MoomooClient, today: date | None = None, weeks: int = 13) -> int:
    """The daily recorder: the next `weeks` of the earnings calendar scoped to
    the account's watchlist + holdings (one paced call per week, cached 6 h),
    every listed report's consensus written down for today."""
    today = today or date.today()
    items: list[dict] = []
    monday = today - timedelta(days=today.weekday())
    for k in range(weeks):
        begin = monday + timedelta(weeks=k)
        try:
            rows = client.earnings_calendar_range(
                begin.isoformat(), (begin + timedelta(days=6)).isoformat(), list_types=["WATCHLIST", "POSITION"]
            )
        except MoomooError as exc:
            log.info("estimate sweep week %s failed: %s", begin, exc)
            continue
        for r in rows:
            d = str(r.get("earnings_date") or "")[:10]
            if not d or d < today.isoformat() or _num(r.get("eps_actual")) is not None:
                continue  # reported already: that is a result, not an estimate
            items.append(
                {
                    "code": str(r.get("security")),
                    "period": norm_period(r.get("period_text")),
                    "date": d,
                    "eps_est": _num(r.get("eps_predict")),
                    "rev_est": _num(r.get("revenue_predict")),
                }
            )
    return record_estimates(items, today)
