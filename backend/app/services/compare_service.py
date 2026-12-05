"""Compare: several tickers' price history side by side (the Compare page).

Reads the SAVED daily candle cache only, never moomoo, so opening Compare
can't spend the 300-stock history quota. A ticker without saved history comes
back in `missing`; the page offers a one-tap load for it (a normal candle
fetch, which is the only thing that spends quota).

Weekly closes (each ISO week's last settled close) keep twenty years of eight
tickers small; the page rebases them to any window (1Y … Max) and works out
the total return, CAGR and worst drawdown itself, so switching the window is
instant. Prices are split-adjusted only (the same as the moomoo chart), so
`points` are PRICE returns; `tr` beside them (same dates) is the TOTAL return,
each cash dividend reinvested at the close before its ex-date, from the
dividends saved off moomoo's rehab data (splits.dividends).
"""
from __future__ import annotations

from bisect import bisect_left
from datetime import date, timedelta

from sqlalchemy.orm import Session

from . import splits
from .kline_service import drop_unsettled, read_cached

MIN_WEEKS = 26  # under half a year of history is too little to compare


def _weekly(rows) -> list[tuple[str, float]]:
    out: dict[tuple[int, int], tuple[str, float]] = {}
    for r in rows:
        if not r.close:
            continue
        d = date.fromisoformat(r.time_key[:10])
        y, w, _ = d.isocalendar()
        out[(y, w)] = (r.time_key[:10], float(r.close))
    return [out[k] for k in sorted(out)]


def total_return(daily: list[tuple[str, float]], divs, events) -> dict[str, float]:
    """Reinvestment factor per day: the product, over every dividend gone ex
    on or before it, of (1 + dividend / the close the day before). Dividends
    come as paid, so each is put in today's share terms like the (split-only)
    closes: ÷ the splits after its ex-date."""
    days = [d for d, _ in daily]
    steps: list[tuple[str, float]] = []
    for ex, cash in divs:
        i = bisect_left(days, ex) - 1  # the last close before the ex-date
        if i < 0:
            continue
        prev = daily[i][1]
        if prev > 0:
            steps.append((ex, 1 + cash / splits.factor_after(events, ex) / prev))
    out: dict[str, float] = {}
    f, j = 1.0, 0
    for d in days:
        while j < len(steps) and steps[j][0] <= d:
            f *= steps[j][1]
            j += 1
        out[d] = f
    return out


def dividend_yield(session: Session, code: str) -> list[list] | None:
    """Weekly trailing dividend yield (%): the cash dividends gone ex in the
    365 days to each week ÷ that week's close, both in today's share terms.
    None when the dividends were never read; [] for a stock that pays none."""
    divs = splits.dividends(code)
    if divs is None:
        return None
    if not divs:
        return []
    events = splits.cached(code)
    adj = [(ex, cash / splits.factor_after(events, ex)) for ex, cash in divs]
    pts = _weekly(drop_unsettled(read_cached(session, code, "2000-01-01", "K_DAY")))
    out = []
    for d, c in pts:
        since = (date.fromisoformat(d) - timedelta(days=365)).isoformat()
        year = sum(a for ex, a in adj if since < ex <= d)
        if c > 0:
            out.append([d, round(year / c * 100, 3)])
    return out


def prices(session: Session, codes: list[str]) -> dict:
    series: dict[str, dict] = {}
    missing: list[str] = []
    for code in codes:
        rows = drop_unsettled(read_cached(session, code, "1990-01-01", "K_DAY"))
        pts = _weekly(rows)
        if len(pts) < MIN_WEEKS:
            missing.append(code)
            continue
        first, last = date.fromisoformat(pts[0][0]), date.fromisoformat(pts[-1][0])
        out = {
            "start": pts[0][0],
            "end": pts[-1][0],
            "years": round((last - first).days / 365.25, 1),
            "points": [[d, round(c, 4)] for d, c in pts],
            "tr": None,  # dividends not read yet
            "div_yield": None,
        }
        divs = splits.dividends(code)
        if divs is not None:
            daily = [(r.time_key[:10], float(r.close)) for r in rows if r.close]
            events = splits.cached(code)
            f = total_return(daily, divs, events)
            out["tr"] = [round(c * f.get(d, 1.0), 4) for d, c in pts]
            # the last year's dividends ÷ the last close, in percent
            since = (last - timedelta(days=365)).isoformat()
            year = sum(cash / splits.factor_after(events, ex) for ex, cash in divs if ex > since)
            out["div_yield"] = round(year / pts[-1][1] * 100, 2) if pts[-1][1] else None
        series[code] = out
    return {"series": series, "missing": missing}
