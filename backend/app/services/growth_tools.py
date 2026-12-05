"""Tools → Growth Projector: measured returns for the scenarios it compares.

Everything here reads the SAVED daily candle cache only (never moomoo), so
opening the Tools page can't spend the 300-stock history quota. The projection
maths itself lives in the frontend (lib/growth.ts) so every slider is instant;
this module only supplies the measured inputs:

- `asset_returns(code)` — a stock / ETF's month-end closes turned into monthly
  returns, CAGR, volatility, worst drawdown and calendar-year returns. Candles
  are QFQ-adjusted (split + dividend), so the CAGR is close to a total return.
- `source_portfolios()` / `source_portfolio(source)` — "what if you had bought
  every bullish call this source made": each call enters at the next session's
  open (the scored entry, `SourceCall.entry_price`) and is held `hold` sessions
  (5 / 10 / 21, default HOLD), equal-weighted across whatever is open that day;
  days with nothing open sit in cash. With `shorts`, bearish calls are sold
  short the same way. Scored against SPY over the very same window so the edge
  (or lack of it) is visible, not just the raw return.
"""
from __future__ import annotations

import math
import threading
import time
from collections import defaultdict
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.models import Candle, SourceCall
from .kline_service import drop_unsettled, read_cached

BENCH = "US.SPY"
HOLD = 21  # sessions a followed call is held (the Source Accuracy long horizon)
HOLDS = (5, 10, 21)  # the hold lengths offered (Source Accuracy's three horizons)
MIN_MONTHS = 12  # less than a year of month-ends is too little to call a return
_TTL = 600.0
_cache: dict[tuple, tuple[float, object]] = {}
_lock = threading.Lock()


def _cached(key: tuple, build):
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < _TTL:
            return hit[1]
    val = build()
    with _lock:
        _cache[key] = (now, val)
    return val


def _closes(session: Session, code: str, start: str = "1990-01-01") -> list[tuple[str, float]]:
    rows = drop_unsettled(read_cached(session, code, start, "K_DAY"))
    return [(r.time_key[:10], float(r.close)) for r in rows if r.close]


def _month_ends(closes: list[tuple[str, float]]) -> list[tuple[str, float]]:
    """The last close of every calendar month, minus the month still running
    (its 'month-end' would just be today's price)."""
    out: dict[str, float] = {}
    for d, c in closes:
        out[d[:7]] = c
    months = sorted(out.items())
    if months and months[-1][0] == date.today().isoformat()[:7]:
        months = months[:-1]
    return months


def _max_drawdown(closes: list[tuple[str, float]]) -> tuple[float, str | None, str | None]:
    peak, peak_d, worst, w_from, w_to = 0.0, None, 0.0, None, None
    for d, c in closes:
        if c > peak:
            peak, peak_d = c, d
        dd = c / peak - 1 if peak else 0.0
        if dd < worst:
            worst, w_from, w_to = dd, peak_d, d
    return worst, w_from, w_to


def _stats(monthly: list[float]) -> dict:
    n = len(monthly)
    growth = math.prod(1 + r for r in monthly)
    cagr = growth ** (12 / n) - 1 if n else None
    mean = sum(monthly) / n if n else 0.0
    var = sum((r - mean) ** 2 for r in monthly) / (n - 1) if n > 1 else 0.0
    return {
        "cagr": cagr,
        "total": growth - 1,
        "vol": math.sqrt(var) * math.sqrt(12),
        "worst_month": min(monthly) if monthly else None,
        "best_month": max(monthly) if monthly else None,
        "up_months": sum(1 for r in monthly if r > 0) / n if n else None,
    }


def asset_returns(session: Session, code: str) -> dict | None:
    """Measured return profile of one ticker, or None with < MIN_MONTHS of history."""

    def build():
        closes = _closes(session, code)
        months = _month_ends(closes)
        if len(months) < MIN_MONTHS + 1:
            return None
        monthly = [months[i][1] / months[i - 1][1] - 1 for i in range(1, len(months))]
        yearly: list[dict] = []
        by_year: dict[str, float] = {}
        for m, c in months:
            by_year[m[:4]] = c
        ys = sorted(by_year.items())
        for i in range(1, len(ys)):
            yearly.append({"y": int(ys[i][0]), "r": round(ys[i][1] / ys[i - 1][1] - 1, 5)})
        dd, dd_from, dd_to = _max_drawdown(closes)
        return {
            "code": code,
            "start": months[0][0],
            "end": months[-1][0],
            "months": len(monthly),
            "years": round(len(monthly) / 12, 1),
            **_stats(monthly),
            "max_drawdown": dd,
            "drawdown_from": dd_from,
            "drawdown_to": dd_to,
            "monthly": [{"m": months[i][0], "r": round(monthly[i - 1], 6)} for i in range(1, len(months))],
            "yearly": yearly,
            "last_close": closes[-1][1],
        }

    return _cached(("asset", code), build)


def history_codes(session: Session, min_years: float = 2.0) -> list[dict]:
    """Every ticker with at least `min_years` of saved daily history — the One
    Stock picker's list (nothing outside it can be measured without a fetch)."""

    def build():
        rows = session.execute(
            select(Candle.code, func.min(Candle.time_key), func.max(Candle.time_key))
            .where(Candle.period == "K_DAY")
            .group_by(Candle.code)
        ).all()
        out = []
        for code, lo, hi in rows:
            yrs = (date.fromisoformat(hi[:10]) - date.fromisoformat(lo[:10])).days / 365.25
            # still being kept up to date (a delisted / long-unopened name would
            # project from a stale end point)
            if yrs >= min_years and (date.today() - date.fromisoformat(hi[:10])).days < 45:
                out.append({"code": code, "start": lo[:10], "years": round(yrs, 1)})
        return sorted(out, key=lambda r: r["code"])

    return _cached(("codes", min_years), build)


# ---------------------------------------------------------------- sources


def _calls(session: Session) -> dict[str, list[SourceCall]]:
    rows = (
        session.execute(
            select(SourceCall)
            .where(
                SourceCall.stance.in_(("bullish", "bearish")),
                SourceCall.entry_price.is_not(None),
                SourceCall.skip_reason.is_(None),
            )
            .order_by(SourceCall.entry_date)
        )
        .scalars()
        .all()
    )
    out: dict[str, list[SourceCall]] = defaultdict(list)
    for r in rows:
        if r.entry_date:
            out[r.source].append(r)
    return out


def _simulate(
    session: Session,
    calls: list[SourceCall],
    bars: dict[str, dict[str, float]],
    days: list[str],
    hold: int = HOLD,
    shorts: bool = False,
) -> dict | None:
    """Equal-weight portfolio of every open call, daily. A call already open on
    the same ticker isn't doubled (a repeat mention is the same position). A
    short earns the stock's fall (and loses its rise), re-weighted daily."""
    calls = [c for c in calls if getattr(c, "stance", "bullish") == "bullish" or (shorts and c.stance == "bearish")]
    if not calls:
        return None
    first = calls[0].entry_date
    days = [d for d in days if d >= first]
    if len(days) < 2:
        return None
    idx = {d: i for i, d in enumerate(days)}
    # per day: list of that day's position returns
    daily: list[list[float]] = [[] for _ in days]
    open_until: dict[str, int] = {}
    taken = 0
    for c in calls:
        i0 = idx.get(c.entry_date)
        if i0 is None:
            continue
        if open_until.get(c.code, -1) >= i0:
            continue
        px = bars.get(c.code)
        if not px or c.entry_date not in px:
            continue
        prev = float(c.entry_price)
        side = -1.0 if getattr(c, "stance", "bullish") == "bearish" else 1.0
        end = min(i0 + hold, len(days))
        for i in range(i0, end):
            cl = px.get(days[i])
            if cl is None:
                continue  # a missing bar: carry the position, no return that day
            daily[i].append(side * (cl / prev - 1))
            prev = cl
        open_until[c.code] = end - 1
        taken += 1
    if not taken:
        return None
    eq, curve, invested_days = 1.0, [], 0
    for i, d in enumerate(days):
        if daily[i]:
            eq *= 1 + sum(daily[i]) / len(daily[i])
            invested_days += 1
        curve.append((d, eq))
    spy = bars.get(BENCH, {})
    s0 = next((spy[d] for d in days if d in spy), None)
    s1 = next((spy[d] for d in reversed(days) if d in spy), None)
    span = (date.fromisoformat(days[-1]) - date.fromisoformat(days[0])).days
    yrs = span / 365.25
    cagr = eq ** (1 / yrs) - 1 if yrs > 0 else None
    spy_total = s1 / s0 - 1 if s0 and s1 else None
    spy_cagr = (1 + spy_total) ** (1 / yrs) - 1 if spy_total is not None and yrs > 0 else None
    # month-end equity → monthly returns (for the range band)
    me: dict[str, float] = {}
    for d, v in curve:
        me[d[:7]] = v
    ms = sorted(me.items())
    monthly = [{"m": ms[i][0], "r": round(ms[i][1] / ms[i - 1][1] - 1, 6)} for i in range(1, len(ms))]
    step = max(1, len(curve) // 120)
    return {
        "hold": hold,
        "shorts": shorts,
        "start": days[0],
        "end": days[-1],
        "days": span,
        "years": round(yrs, 2),
        "calls": taken,
        "total": eq - 1,
        "cagr": cagr,
        "spy_total": spy_total,
        "spy_cagr": spy_cagr,
        "invested_share": invested_days / len(days),
        "short_sample": span < 365,
        "monthly": monthly,
        "curve": [{"d": d, "v": round(v, 5)} for d, v in curve[::step]] + ([{"d": curve[-1][0], "v": round(curve[-1][1], 5)}] if (len(curve) - 1) % step else []),
    }


def _all_sources(session: Session, hold: int = HOLD, shorts: bool = False) -> dict[str, dict]:
    by_src = _calls(session)
    if not by_src:
        return {}
    first = min(c[0].entry_date for c in by_src.values())
    codes = {c.code for cs in by_src.values() for c in cs} | {BENCH}
    bars: dict[str, dict[str, float]] = {code: dict(_closes(session, code, first)) for code in codes}
    days = sorted(bars.get(BENCH, {}))
    out = {}
    for src, cs in by_src.items():
        sim = _simulate(session, cs, bars, days, hold, shorts)
        if sim:
            out[src] = {"source": src, **sim}
    return out


def _sources_cached(session: Session, hold: int = HOLD, shorts: bool = False) -> dict[str, dict]:
    hold = hold if hold in HOLDS else HOLD
    stamp = session.execute(select(func.max(SourceCall.updated_at), func.count(SourceCall.id))).one()
    return _cached(("sources", stamp[0], stamp[1], hold, shorts), lambda: _all_sources(session, hold, shorts))


def source_portfolios(session: Session, hold: int = HOLD, shorts: bool = False) -> list[dict]:
    """Every source's followed-portfolio summary (no curve), best CAGR first."""
    rows = [{k: v for k, v in s.items() if k not in ("monthly", "curve")} for s in _sources_cached(session, hold, shorts).values()]
    return sorted(rows, key=lambda r: -(r["cagr"] or -9))


def source_portfolio(session: Session, source: str, hold: int = HOLD, shorts: bool = False) -> dict | None:
    return _sources_cached(session, hold, shorts).get(source)
