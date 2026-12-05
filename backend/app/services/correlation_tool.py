"""Tools → Diversification: how a set of tickers move together, from the saved
daily candles only (no moomoo call, no quota).

Daily returns are taken on the days every ticker traded (aligned by date),
over the last `days` calendar days. Output: each name's yearly volatility, the
correlation matrix and the yearly covariance matrix, so the page can work out
the portfolio's volatility for any weights."""
from __future__ import annotations

import math
from datetime import date, timedelta

from sqlalchemy.orm import Session

from .growth_tools import _closes

TRADING_DAYS = 252
MIN_DAYS = 40  # fewer shared days than this and the numbers mean little


def _returns(closes: list[tuple[str, float]]) -> dict[str, float]:
    out: dict[str, float] = {}
    for (_d0, c0), (d1, c1) in zip(closes, closes[1:]):
        if c0 > 0:
            out[d1] = c1 / c0 - 1
    return out


def correlation(session: Session, codes: list[str], days: int = 365, today: date | None = None) -> dict:
    today = today or date.today()
    start = (today - timedelta(days=days + 10)).isoformat()
    series: dict[str, dict[str, float]] = {}
    missing: list[str] = []
    for c in dict.fromkeys(codes):
        r = _returns(_closes(session, c, start))
        lo = (today - timedelta(days=days)).isoformat()
        r = {d: v for d, v in r.items() if d >= lo}
        if len(r) < MIN_DAYS:
            missing.append(c)
        else:
            series[c] = r
    names = list(series)
    shared = sorted(set.intersection(*(set(s) for s in series.values()))) if series else []
    if len(shared) < MIN_DAYS:
        return {"codes": names, "missing": missing, "days": len(shared), "vol": {}, "corr": [], "cov": [],
                "note": f"Fewer than {MIN_DAYS} shared trading days in the saved history"}
    cols = [[series[c][d] for d in shared] for c in names]
    n = len(shared)
    means = [sum(x) / n for x in cols]
    cov = [[sum((a - ma) * (b - mb) for a, b in zip(xa, xb)) / (n - 1) for xb, mb in zip(cols, means)]
           for xa, ma in zip(cols, means)]
    sd = [math.sqrt(cov[i][i]) for i in range(len(names))]
    corr = [[(cov[i][j] / (sd[i] * sd[j])) if sd[i] and sd[j] else 0.0 for j in range(len(names))]
            for i in range(len(names))]
    return {
        "codes": names,
        "missing": missing,
        "days": n,
        "from": shared[0],
        "to": shared[-1],
        "vol": {c: sd[i] * math.sqrt(TRADING_DAYS) * 100 for i, c in enumerate(names)},
        "corr": [[round(v, 4) for v in row] for row in corr],
        # yearly, in %^2, so w' C w is the portfolio variance in %^2
        "cov": [[v * TRADING_DAYS * 1e4 for v in row] for row in cov],
    }
