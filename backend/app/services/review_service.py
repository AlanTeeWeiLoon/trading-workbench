"""Trade Review - how the closed paper trades actually went, against their plans.

Joins each FIFO round trip (ledger_service.compute_closed_trades, which now
carries the entry / exit order ids) to the trade-journal row of its ENTRY order
(order_plans) and derives:

- realized R = P&L / (shares x |planned entry - stop|), when the plan had a stop
- plan adherence: exited at the target, at the stop, past the stop (the stop
  was ignored), or early (closed between the two) - "no plan" without a stop
- slippage: fill vs the planned entry, in % (positive = worse for you)
- MAE / MFE: the worst / best move against / for the trade between the entry
  and exit dates, from the CACHED daily bars only (never a download - the
  moomoo history quota), in R when a stop is known, else in %

and rolls them up by strategy, source, tag, weekday and hold time, next to the
measured backtest win rate for the same strategy (the live-vs-backtest gap).
Pure SQLite.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime

from sqlalchemy.orm import Session

from ..schemas import (
    ClosedTrade,
    OrderPlanOut,
    ReviewGroup,
    ReviewPoint,
    ReviewTrade,
    TradeReview,
)
from . import journal_service
from .backtest_stats import stats_by_strategy
from .kline_service import read_cached
from .ledger_service import compute_closed_trades

_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
_TOL = 0.003  # 0.3% - "at the stop / target" allows for a fill a tick away


def _d(ts: str | None) -> date | None:
    try:
        return datetime.strptime((ts or "")[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def _hold_bucket(days: int | None) -> str:
    if days is None:
        return "Unknown"
    if days < 1:
        return "Same day"
    if days <= 5:
        return "1-5 days"
    if days <= 28:
        return "1-4 weeks"
    return "Over a month"


def adherence(t: ClosedTrade, plan: OrderPlanOut | None) -> str:
    """target | stop | past_stop | early | no_plan."""
    if plan is None or plan.stop is None:
        return "no_plan"
    long = t.direction == "LONG"
    x, stop, target = t.exit_price, plan.stop, plan.target
    if target is not None and (x >= target * (1 - _TOL) if long else x <= target * (1 + _TOL)):
        return "target"
    if long:
        if x < stop * (1 - _TOL):
            return "past_stop"
        if x <= stop * (1 + _TOL):
            return "stop"
    else:
        if x > stop * (1 + _TOL):
            return "past_stop"
        if x >= stop * (1 - _TOL):
            return "stop"
    return "early"


def _excursions(session: Session, t: ClosedTrade, risk_ps: float | None) -> tuple[float | None, float | None]:
    """(MAE, MFE) from cached daily bars over the holding days. R when the
    per-share risk is known, else %. None when the cache has no bars."""
    d0, d1 = _d(t.entry_time), _d(t.exit_time)
    if d0 is None or d1 is None:
        return None, None
    rows = [
        r for r in read_cached(session, t.code, d0.isoformat())
        if r.high is not None and r.low is not None and (_d(r.time_key) or d1) <= d1
    ]
    if not rows:
        return None, None
    hi = max(r.high for r in rows)
    lo = min(r.low for r in rows)
    e = t.entry_price
    if t.direction == "LONG":
        adverse, favour = lo - e, hi - e
    else:
        adverse, favour = e - hi, e - lo
    unit = risk_ps if risk_ps else e / 100.0
    return round(min(0.0, adverse) / unit, 2), round(max(0.0, favour) / unit, 2)


def _group(name: str, items: list[ReviewTrade], bt: dict[str, float | None]) -> ReviewGroup:
    n = len(items)
    wins = sum(1 for i in items if i.pnl > 0)
    rs = [i.r for i in items if i.r is not None]
    return ReviewGroup(
        key=name,
        trades=n,
        wins=wins,
        win_rate=round(wins / n, 4) if n else None,
        total_pnl=round(sum(i.pnl for i in items), 2),
        avg_pnl=round(sum(i.pnl for i in items) / n, 2) if n else None,
        avg_r=round(sum(rs) / len(rs), 3) if rs else None,
        total_r=round(sum(rs), 2) if rs else None,
        r_trades=len(rs),
        backtest_win_rate=bt.get(name),
    )


def build(session: Session, account: str = "paper", code: str | None = None) -> TradeReview:
    closed = compute_closed_trades(session, account)
    if code:  # one ticker - the stock page's card
        closed = [t for t in closed if t.code == code]
    plans = journal_service.by_order_ids(session, [t.entry_order_id for t in closed if t.entry_order_id])

    out: list[ReviewTrade] = []
    for t in closed:
        plan = plans.get(t.entry_order_id or "")
        planned_entry = (plan.entry if plan and plan.entry else None) or t.entry_price
        risk_ps = abs(planned_entry - plan.stop) if plan and plan.stop else None
        r = round(t.pnl / (risk_ps * t.qty), 2) if risk_ps and t.qty else None
        slip = None
        if plan and plan.entry:
            raw = (t.entry_price - plan.entry) / plan.entry * 100
            slip = round(raw if t.direction == "LONG" else -raw, 3)
        d0, d1 = _d(t.entry_time), _d(t.exit_time)
        hold = (d1 - d0).days if d0 and d1 else None
        mae, mfe = _excursions(session, t, risk_ps)
        out.append(
            ReviewTrade(
                **t.model_dump(),
                hold_days=hold,
                r=r,
                adherence=adherence(t, plan),
                slippage_pct=slip,
                mae=mae,
                mfe=mfe,
                excursion_unit="R" if risk_ps else "%",
                source=plan.source if plan else None,
                strategy_id=plan.strategy_id if plan else None,
                stop=plan.stop if plan else None,
                target=plan.target if plan else None,
                note=plan.note if plan else None,
                tags=plan.tags if plan else [],
                weekday=_WEEKDAYS[d0.weekday()] if d0 else None,
            )
        )

    # Measured backtest win rate per strategy (long side, all timeframes).
    bt = {s.strategy_id: s.win_rate for s in stats_by_strategy(session) if s.direction == "LONG"}

    def by(keyf) -> list[ReviewGroup]:
        buckets: dict[str, list[ReviewTrade]] = defaultdict(list)
        for i in out:
            for k in keyf(i):
                buckets[k].append(i)
        return sorted((_group(k, v, bt) for k, v in buckets.items()), key=lambda g: -g.trades)

    curve: list[ReviewPoint] = []
    cum_r = cum_pnl = 0.0
    for i in sorted(out, key=lambda x: x.exit_time or ""):
        cum_pnl += i.pnl
        cum_r += i.r or 0.0
        curve.append(ReviewPoint(date=(i.exit_time or "")[:10], cum_pnl=round(cum_pnl, 2), cum_r=round(cum_r, 2)))

    planned = [i for i in out if i.adherence != "no_plan"]
    followed = [i for i in planned if i.adherence in ("target", "stop")]
    return TradeReview(
        account=account,
        summary=_group("All", out, {}),
        planned_trades=len(planned),
        followed_plan=len(followed),
        by_strategy=by(lambda i: [i.strategy_id or "Manual / none"]),
        by_source=by(lambda i: [i.source or "Before journal"]),
        by_tag=by(lambda i: i.tags or []),
        by_weekday=by(lambda i: [i.weekday or "Unknown"]),
        by_hold=by(lambda i: [_hold_bucket(i.hold_days)]),
        by_adherence=by(lambda i: [i.adherence]),
        curve=curve,
        trades=sorted(out, key=lambda x: x.exit_time or "", reverse=True),
    )
