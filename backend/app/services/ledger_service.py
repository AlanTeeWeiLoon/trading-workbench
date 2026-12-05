"""Ledger analytics from cached filled orders (FIFO lot matching).

Every SELL fill is matched against the oldest open BUY lots of the same code
(and symmetrically for short positions — US paper accounts can short). Each
match is one closed trade with a realized P&L. compute_closed_trades exposes
the individual round trips (for charts and signal mining); compute_ledger
aggregates them. Fees are excluded: the paper environment does not expose
them, and the live account uses the same method so the numbers compare.
"""
from __future__ import annotations

from collections import defaultdict, deque

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.models import CachedOrder, SyncState
from ..schemas import ClosedTrade, LedgerResponse, LedgerSummary, SymbolStats
from . import splits

BUY_SIDES = {"BUY", "BUY_BACK"}
SELL_SIDES = {"SELL", "SELL_SHORT"}
EPS = 1e-9


def _fifo(
    session: Session, account: str
) -> tuple[list[ClosedTrade], dict[str, deque[list]], dict[str, str | None]]:
    """One pass over fills -> (closed trades, open lots per code, names).

    Each open lot is [signed_qty, price, fill_time, fee_per_share, order_id]
    (>0 long, <0 short). Where the order archive has fees (real account),
    they are allocated per share and netted out of each matched trade's
    P&L; paper orders have no fees, so their P&L is unchanged."""
    fills = (
        session.execute(
            select(CachedOrder).where(
                CachedOrder.account == account,
                CachedOrder.dealt_qty.is_not(None),
                CachedOrder.dealt_qty > 0,
            )
        )
        .scalars()
        .all()
    )
    fills = sorted(fills, key=lambda o: (o.updated_time or o.create_time or "", o.order_id))

    trades: list[ClosedTrade] = []
    # per code: deque of [signed_qty, price, fill_time]; >0 long, <0 short
    lots_by_code: dict[str, deque[list]] = defaultdict(deque)
    names: dict[str, str | None] = {}
    split_events: dict[str, list[tuple[str, float]]] = {}

    for f in fills:
        code = f.code
        names[code] = f.stock_name or names.get(code)
        side = (f.trd_side or "").upper()
        if side in BUY_SIDES:
            remaining = float(f.dealt_qty or 0)
        elif side in SELL_SIDES:
            remaining = -float(f.dealt_qty or 0)
        else:
            continue
        price = float(f.dealt_avg_price or 0)
        ftime = f.updated_time or f.create_time
        fee_ps = float(f.fee or 0) / float(f.dealt_qty or 1)
        # Restate in today's share terms (services/splits.py): a fill before a
        # split must match a fill after it like for like.
        if code not in split_events:
            split_events[code] = splits.cached(code)
        m = splits.factor_after(split_events[code], (ftime or "")[:10]) if split_events[code] else 1.0
        if m != 1.0:
            remaining *= m
            price /= m
            fee_ps /= m

        lots = lots_by_code[code]
        # Opposite-signed fills close existing lots, oldest first.
        while abs(remaining) > EPS and lots and (lots[0][0] > 0) != (remaining > 0):
            lot = lots[0]
            matched = min(abs(remaining), abs(lot[0]))
            long_lot = lot[0] > 0
            pnl = (price - lot[1]) * matched if long_lot else (lot[1] - price) * matched
            pnl -= matched * (lot[3] + fee_ps)  # entry + exit fees, per share
            trades.append(
                ClosedTrade(
                    code=code,
                    name=names[code],
                    qty=round(matched, 4),
                    direction="LONG" if long_lot else "SHORT",
                    entry_price=round(lot[1], 6),
                    exit_price=round(price, 6),
                    entry_time=lot[2],
                    exit_time=ftime,
                    pnl=round(pnl, 4),
                    entry_order_id=lot[4],
                    exit_order_id=f.order_id,
                )
            )
            step = matched if remaining > 0 else -matched
            lot[0] += step
            remaining -= step
            if abs(lot[0]) < EPS:
                lots.popleft()
        if abs(remaining) > EPS:
            lots.append([remaining, price, ftime, fee_ps, f.order_id])

    return trades, lots_by_code, names


def compute_closed_trades(session: Session, account: str) -> list[ClosedTrade]:
    trades, _, _ = _fifo(session, account)
    trades.sort(key=lambda t: (t.exit_time or "", t.code))
    return trades


def compute_ledger(session: Session, account: str) -> LedgerResponse:
    state = session.get(SyncState, account)
    trades, lots_by_code, names = _fifo(session, account)
    open_qty = {
        code: round(sum(lot[0] for lot in lots), 4)
        for code, lots in lots_by_code.items()
    }

    pnls_by_code: dict[str, list[float]] = defaultdict(list)
    for t in trades:
        pnls_by_code[t.code].append(t.pnl)

    symbol_stats: list[SymbolStats] = []
    for code in sorted(set(pnls_by_code) | set(open_qty)):
        pnls = pnls_by_code.get(code, [])
        wins = sum(1 for p in pnls if p > 0)
        losses = sum(1 for p in pnls if p < 0)
        closed = len(pnls)
        symbol_stats.append(
            SymbolStats(
                code=code,
                name=names.get(code),
                realized_pnl=round(sum(pnls), 4),
                closed_trades=closed,
                wins=wins,
                losses=losses,
                win_rate=round(wins / closed, 4) if closed else None,
                open_qty=open_qty.get(code, 0.0),
            )
        )

    all_pnls = [t.pnl for t in trades]
    win_pnls = [p for p in all_pnls if p > 0]
    loss_pnls = [p for p in all_pnls if p < 0]
    gross_win = sum(win_pnls)
    gross_loss = sum(loss_pnls)
    closed = len(all_pnls)

    fees_total = session.execute(
        select(func.sum(CachedOrder.fee)).where(CachedOrder.account == account)
    ).scalar()

    summary = LedgerSummary(
        realized_pnl=round(sum(all_pnls), 4),
        fees_total=round(float(fees_total), 4) if fees_total is not None else None,
        closed_trades=closed,
        wins=len(win_pnls),
        losses=len(loss_pnls),
        win_rate=round(len(win_pnls) / closed, 4) if closed else None,
        avg_win=round(gross_win / len(win_pnls), 4) if win_pnls else None,
        avg_loss=round(gross_loss / len(loss_pnls), 4) if loss_pnls else None,
        profit_factor=round(gross_win / abs(gross_loss), 4) if gross_loss else None,
        last_sync_utc=state.last_sync_utc if state else None,
    )
    symbol_stats.sort(key=lambda s: s.realized_pnl, reverse=True)
    return LedgerResponse(summary=summary, by_symbol=symbol_stats)
