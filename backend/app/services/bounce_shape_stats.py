"""Win-rate stats for the four EMA-bounce shapes, computed from the user's
SAVED backtest results.

A saved trade doesn't store which reversal shape triggered it (the formation
signal is deliberately not persisted), but the saved row keeps the full run
config. So for each saved bounce row we re-run the *detector* (`bounce_service.
find_all` — pattern classification only, no exits, so the trailing-stop config
is irrelevant) over the cached candles, then attribute each saved trade to the
match whose confirmation leads to its entry:
  * bounce_aggressive enters at the confirmation close → entry_date == confirm.
  * standard bounce fills a buy-stop within `_ENTRY_WINDOW` bars after confirm.
The trade's own r_multiple (its real, saved outcome) then counts toward that
shape's win rate. Deterministic and self-contained — no schema change needed.
"""
from __future__ import annotations

import json

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import SavedBacktest
from ..schemas import BounceShapeStat, BounceShapeStats
from .backtest_service import _ENTRY_WINDOW
from .bounce_service import find_all as bounce_find_all
from .force_strike_service import bars_from_rows
from .kline_service import period_for, read_cached

_BOUNCE_IDS = ("bounce", "bounce_basic", "bounce_aggressive")
# detector key -> shape route slug (matches BounceShapeDef.key)
_KEY = {
    "PIN": "pin",
    "TWO_CANDLE": "two_candle",
    "TRADE_THROUGH": "trade_through",
    "RECLAIM": "reclaim",
    "NEAR": "near",
}
_ORDER = ["pin", "two_candle", "trade_through", "reclaim", "near"]


def compute_bounce_shape_stats(session: Session) -> BounceShapeStats:
    tally = {k: {"n": 0, "w": 0, "sumR": 0.0} for k in _ORDER}
    rows = (
        session.execute(select(SavedBacktest).where(SavedBacktest.strategy_id.in_(_BOUNCE_IDS)))
        .scalars()
        .all()
    )
    runs = 0
    for r in rows:
        trades = json.loads(r.trades_json) if r.trades_json else []
        if not trades:
            continue
        bars = bars_from_rows(
            read_cached(session, r.code, "2010-01-01", period=period_for(r.timeframe)), r.timeframe
        )
        if not bars:
            continue
        idx = {b.d: i for i, b in enumerate(bars)}
        emas = [e for e in (r.emas or "").split(",") if e] or None
        # (confirm bar index, shape) — sorted so the nearest preceding match wins.
        matches = sorted(
            (ci, m.pattern)
            for m, ci in bounce_find_all(
                bars,
                r.code,
                r.timeframe,
                direction=r.direction or "BOTH",
                require_stack=r.strategy_id == "bounce",
                emas=emas,
                # Mirror the saved run: only classify near-EMA matches when that
                # run had the toggle on, so its NEAR trades get attributed.
                include_near=bool(r.include_near),
            )
        )
        contributed = False
        for t in trades:
            ei = idx.get(t["entry_date"])
            if ei is None:
                continue
            # The match whose confirm bar is closest at/before the entry, within
            # the fill window (0 bars for the confirm-close aggressive variant).
            shape = None
            best = -1
            for ci, pat in matches:
                if 0 <= ei - ci <= _ENTRY_WINDOW and ci > best:
                    best, shape = ci, pat
            key = _KEY.get(shape or "")
            if key is None:
                continue
            g = tally[key]
            g["n"] += 1
            g["w"] += 1 if t["r_multiple"] > 0 else 0
            g["sumR"] += t["r_multiple"]
            contributed = True
        if contributed:
            runs += 1

    shapes = [
        BounceShapeStat(
            key=k,
            trades=g["n"],
            wins=g["w"],
            win_rate=round(g["w"] / g["n"] * 100, 1) if g["n"] else None,
            avg_r=round(g["sumR"] / g["n"], 2) if g["n"] else None,
        )
        for k in _ORDER
        for g in (tally[k],)
    ]
    return BounceShapeStats(
        from_runs=runs,
        total_trades=sum(g["n"] for g in tally.values()),
        shapes=shapes,
    )
