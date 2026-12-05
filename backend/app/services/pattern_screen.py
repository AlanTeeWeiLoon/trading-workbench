"""Pattern Screener: run the chart-pattern detectors (chart_patterns.py) over a
universe of tickers, from SAVED daily candles.

moomoo's history download is quota-bound (distinct stocks per 30 days), so a
whole-market chart scan is not possible: the universe is either every ticker
the app already keeps daily bars for, or a given list (a screen's results, a
watchlist). Tickers without fresh saved bars are reported, and `fetch` may
download up to that many of them, never spending the last QUOTA_FLOOR slots.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.models import Candle
from . import chart_patterns as cp
from . import pattern_edge as pe
from .force_strike_service import bars_from_rows, is_stale
from .kline_service import drop_unsettled, get_candles, read_cached

log = logging.getLogger("pattern_screen")

MAX_CODES = 600
MAX_FETCH = 40
QUOTA_FLOOR = 20  # history slots never spent by a pattern scan
LOOKBACK_DAYS = 420  # calendar days of bars read per ticker
CHART_BARS = 140  # bars sent back for each match's mini chart


def saved_universe(session: Session) -> list[str]:
    """Every ticker with daily bars saved in the last week (US listings)."""
    cut = (date.today() - timedelta(days=7)).isoformat()
    rows = session.execute(
        select(Candle.code, func.max(Candle.time_key)).where(Candle.period == "K_DAY").group_by(Candle.code)
    ).all()
    return sorted(code for code, last in rows if last and last >= cut and code.startswith("US."))


def _quota_left(client) -> int | None:
    try:
        return int(client.history_kl_quota().get("remain"))
    except Exception:  # OpenD down / no client: no downloads this run
        return None


def scan(
    client,
    session: Session,
    codes: list[str] | None,
    patterns: list[str] | None = None,
    statuses: list[str] | None = None,
    fetch: int = 0,
) -> dict:
    universe = (codes or saved_universe(session))[:MAX_CODES]
    want = [p for p in (patterns or list(cp.PATTERNS)) if p in cp.PATTERNS]
    keep = set(statuses or ["forming", "breakout"])
    start = (date.today() - timedelta(days=LOOKBACK_DAYS)).isoformat()

    # Downloads first (bounded), each its own short transaction: a lock or an
    # open write must never be held across a moomoo fetch.
    fetched: list[str] = []
    if fetch > 0 and client is not None:
        missing = [c for c in universe if _needs_bars(session, c, start)]
        left = _quota_left(client)
        budget = min(fetch, MAX_FETCH, max(0, (left or 0) - QUOTA_FLOOR)) if left is not None else 0
        for code in missing[:budget]:
            try:
                get_candles(client, session, code, start)
                session.commit()
                fetched.append(code)
            except Exception as exc:  # one ticker must not sink the scan
                session.rollback()
                log.warning("pattern scan: fetch %s failed: %s", code, exc)

    # the market's side today (SPY vs its 200-day SMA), for the edge-study slices
    spy = bars_from_rows(read_cached(session, "US.SPY", (date.today() - timedelta(days=420)).isoformat()), "DAY")
    regime = pe.regime_by_date(spy)
    rows: list[dict] = []
    no_data: list[str] = []
    stale: list[str] = []
    for code in universe:
        bars = bars_from_rows(drop_unsettled(read_cached(session, code, start)), "DAY")
        if len(bars) < 80:
            no_data.append(code)
            continue
        if is_stale(bars[-1].d, "DAY"):
            stale.append(code)
            continue
        try:
            matches = cp.detect(bars, want)
        except Exception as exc:
            log.warning("pattern scan [%s] failed: %s", code, exc)
            continue
        last = bars[-1]
        for m in matches:
            if m.status not in keep:
                continue
            dist = (m.breakout / last.c - 1) * 100
            bull = m.direction == "bullish"
            # what the breakout bar showed (the edge study's filters); a forming
            # pattern has no breakout bar yet, only today's market side
            bi = next((k for k in range(len(bars) - 1, -1, -1) if bars[k].d == m.breakout_date), None) if m.breakout_date else None
            feat = pe.features(bars, bi, bull, regime) if bi is not None else {"vol": None, "loc": None, "regime": None}
            if bi is None and regime.get(last.d) is not None:
                feat["regime"] = regime[last.d] == bull
            rows.append({
                "code": code,
                "pattern": m.pattern,
                "name": m.name,
                "direction": m.direction,
                "status": m.status,
                "breakout": m.breakout,
                "target": m.target,
                "stop": m.stop,
                "height_pct": m.height_pct,
                "quality": m.quality,
                "start": m.start,
                "breakout_date": m.breakout_date,
                "last": round(last.c, 4),
                "last_date": last.d,
                "to_breakout_pct": round(dist, 2),
                # broke out, now back at (just under) the level: retesting it
                "retest": m.status == "breakout" and ((last.c < m.breakout) if m.direction == "bullish" else (last.c > m.breakout)),
                "upside_pct": round((m.target / last.c - 1) * 100, 1),
                "risk_pct": round((m.stop / last.c - 1) * 100, 1),
                "note": m.note,
                "vol_ratio": feat["vol"],
                "close_loc": feat["loc"],
                "with_market": feat["regime"],
                "atr": round(pe._atr(bars, len(bars) - 1), 4),
                "points": [{"d": p.d, "p": p.p, "label": p.label} for p in m.points],
                "lines": [{"kind": k, "p0": p0, "p1": p1, "d0": d0, "d1": d1} for k, p0, p1, d0, d1 in m.lines],
                "bars": [[b.d, round(b.o, 4), round(b.h, 4), round(b.l, 4), round(b.c, 4)] for b in bars[-CHART_BARS:]],
            })
    # fresh breakouts first, then the setups nearest their trigger, best shaped first
    rows.sort(key=lambda r: (r["status"] != "breakout", abs(r["to_breakout_pct"]) if r["status"] == "forming" else 0, -r["quality"]))
    counts: dict[str, int] = {}
    for r in rows:
        counts[r["pattern"]] = counts.get(r["pattern"], 0) + 1
    return {
        "checked": len(universe) - len(no_data) - len(stale),
        "universe": len(universe),
        "no_data": no_data,
        "stale": stale,
        "fetched": fetched,
        "counts": counts,
        "rows": rows,
    }


def _needs_bars(session: Session, code: str, start: str) -> bool:
    last = session.execute(
        select(func.max(Candle.time_key)).where(Candle.code == code, Candle.period == "K_DAY")
    ).scalar_one_or_none()
    return last is None or is_stale(last[:10], "DAY")
