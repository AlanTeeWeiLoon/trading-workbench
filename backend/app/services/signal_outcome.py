"""How a filled signal turned out — the Signals page's own track record.

Every tracked signal that FILLED is scored the same way, whether you traded it,
dismissed it, or it retired on its own (the strategy's record should not depend
on which ones you happened to take):

  target   the plan target was reached first  -> +target R (2R / 2.5R)
  stop     the stop was reached first          -> -1R
  timeout  neither within HORIZON bars          -> R at that bar's close

A bar that touches both levels counts as the stop (intrabar order unknown, so
assume the worse). The horizon caps the wait so a signal checked late, or one
that drifts for months, still gets a fair, comparable score: the result is
decided by the bars inside the window, never by what came after.
"""

from __future__ import annotations

from ..db.models import TradeChance
from ..schemas import SignalRecordRow
from .force_strike_service import Bar

# Bars after the fill a signal has to reach stop or target before it is
# scored as a timeout. ~2 months daily / ~3 months weekly.
HORIZON = {"DAY": 40, "WEEK": 12}


def score(
    bars: list[Bar],
    start: int,
    fill: int,
    long: bool,
    entry: float,
    stop: float,
    target: float | None,
    tf: str,
) -> dict:
    """Score the trade managed from bar `start` (the fill bar for a stop
    order, the bar after it for a close entry), filled at index `fill`.

    Returns {result, result_r, result_date} — all None while the trade is
    still open inside the horizon."""
    open_ = {"result": None, "result_r": None, "result_date": None}
    risk = (entry - stop) if long else (stop - entry)
    if risk <= 0:
        return open_
    last = fill + HORIZON.get(tf, 40)
    n = len(bars)
    for k in range(start, min(last, n - 1) + 1):
        b = bars[k]
        if (b.l <= stop) if long else (b.h >= stop):
            return {"result": "stop", "result_r": -1.0, "result_date": b.d}
        if target is not None and ((b.h >= target) if long else (b.l <= target)):
            r = ((target - entry) if long else (entry - target)) / risk
            return {"result": "target", "result_r": round(r, 2), "result_date": b.d}
    if last <= n - 1:
        c = bars[last].c
        r = ((c - entry) if long else (entry - c)) / risk
        return {"result": "timeout", "result_r": round(r, 2), "result_date": bars[last].d}
    return open_


def _dedupe(rows: list[TradeChance]) -> list[TradeChance]:
    """One row per signal (ticker + strategy + signal bar): the same signal
    tracked twice must count once. Prefer the row marked Traded, then a scored
    one, then the oldest."""
    best: dict[tuple, TradeChance] = {}
    for r in sorted(rows, key=lambda x: x.id):
        k = (r.code, r.strategy_id, r.anchor_mother_date or f"id{r.id}")
        cur = best.get(k)
        if cur is None:
            best[k] = r
            continue
        score = lambda x: (x.outcome == "traded", x.result is not None)  # noqa: E731
        if score(r) > score(cur):
            best[k] = r
    return list(best.values())


def record_rows(rows: list[TradeChance]) -> list[SignalRecordRow]:
    by: dict[str, list[TradeChance]] = {}
    for r in _dedupe(rows):
        by.setdefault(r.strategy_id, []).append(r)
    out: list[SignalRecordRow] = []
    for sid, rs in sorted(by.items()):
        done = [r for r in rs if r.result is not None]
        wins = sum(1 for r in done if (r.result_r or 0) > 0)
        total = round(sum(r.result_r or 0 for r in done), 2)
        out.append(SignalRecordRow(
            strategy_id=sid,
            signals=len(rs),
            open=len(rs) - len(done),
            resolved=len(done),
            wins=wins,
            losses=len(done) - wins,
            targets=sum(1 for r in done if r.result == "target"),
            stops=sum(1 for r in done if r.result == "stop"),
            timeouts=sum(1 for r in done if r.result == "timeout"),
            win_rate=round(wins / len(done), 4) if done else None,
            avg_r=round(total / len(done), 2) if done else None,
            total_r=total,
        ))
    return out
