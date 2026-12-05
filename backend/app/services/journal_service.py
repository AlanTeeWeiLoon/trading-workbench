"""Trade journal - the plan behind each paper order (db.models.OrderPlan).

Written once at placement by routers/orders.place_order, AFTER moomoo has
accepted the order (so a refused order leaves no journal row), and editable
afterwards (note, tags, stop / target). Pure SQLite.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import CachedOrder, OrderPlan, TradeChance
from ..schemas import OrderPlanIn, OrderPlanOut, OrderPlanPatch


def _tags(raw: str | None) -> list[str]:
    try:
        v = json.loads(raw or "[]")
        return [str(t) for t in v] if isinstance(v, list) else []
    except ValueError:
        return []


def _clean_tags(tags: list[str]) -> list[str]:
    seen: list[str] = []
    for t in tags:
        t = t.strip().lower()[:30]
        if t and t not in seen:
            seen.append(t)
    return seen


def to_out(r: OrderPlan) -> OrderPlanOut:
    return OrderPlanOut(
        order_id=r.order_id,
        created_at=r.created_at,
        code=r.code,
        side=r.side,
        qty=r.qty,
        order_type=r.order_type,
        limit_price=r.limit_price,
        source=r.source,  # type: ignore[arg-type]
        source_ref=r.source_ref,
        strategy_id=r.strategy_id,
        timeframe=r.timeframe,
        entry=r.entry,
        stop=r.stop,
        target=r.target,
        risk_usd=r.risk_usd,
        note=r.note,
        tags=_tags(r.tags_json),
    )


def record(
    session: Session,
    *,
    order_id: str,
    code: str,
    side: str,
    qty: float,
    order_type: str,
    limit_price: float | None,
    plan: OrderPlanIn | None,
) -> OrderPlanOut:
    p = plan or OrderPlanIn()
    row = OrderPlan(
        order_id=order_id,
        created_at=datetime.now(timezone.utc).isoformat(),
        code=code,
        side=side,
        qty=qty,
        order_type=order_type,
        limit_price=limit_price,
        source=p.source,
        source_ref=p.source_ref,
        strategy_id=p.strategy_id,
        timeframe=p.timeframe,
        # A plan without an explicit entry planned to fill at the limit.
        entry=p.entry if p.entry is not None else limit_price,
        stop=p.stop,
        target=p.target,
        risk_usd=p.risk_usd,
        note=(p.note or "").strip() or None,
        tags_json=json.dumps(_clean_tags(p.tags)) if p.tags else None,
    )
    session.merge(row)
    session.commit()
    return to_out(row)


def list_plans(session: Session, code: str | None = None) -> list[OrderPlanOut]:
    q = select(OrderPlan).order_by(OrderPlan.created_at.desc())
    if code:
        q = q.where(OrderPlan.code == code)
    return [to_out(r) for r in session.scalars(q).all()]


def by_order_ids(session: Session, ids: list[str]) -> dict[str, OrderPlanOut]:
    if not ids:
        return {}
    rows = session.scalars(select(OrderPlan).where(OrderPlan.order_id.in_(ids))).all()
    return {r.order_id: to_out(r) for r in rows}


def patch(session: Session, order_id: str, body: OrderPlanPatch) -> OrderPlanOut | None:
    row = session.get(OrderPlan, order_id)
    if row is None:
        return None
    if body.note is not None:
        row.note = body.note.strip() or None
    if body.tags is not None:
        row.tags_json = json.dumps(_clean_tags(body.tags))
    if body.stop is not None:
        row.stop = body.stop
    if body.target is not None:
        row.target = body.target
    session.commit()
    return to_out(row)


# An unlinked order counts for a signal when it was placed no earlier than
# this before the signal was tracked (you often buy first, then track).
_UNLINKED_LOOKBACK_DAYS = 3


def mark_filled_signals_traded(session: Session, account: str = "paper") -> list[int]:
    """A tracked signal whose order has FILLED is a trade you took.

    1. Linked: the ticket links an order to its signal through the plan's
       source_ref (the trade_chance id) - both Buy on Paper buttons do.
    2. Unlinked: an order placed another way (Quick Trade from a chart setup,
       or before the signal was tracked) still counts when its plan names the
       same ticker, strategy and timeframe and it was placed no earlier than
       _UNLINKED_LOOKBACK_DAYS before the signal was tracked. That order is
       then linked to the signal (source_ref), so the journal shows it too.

    Only a FILL counts - an unfilled or cancelled limit never makes a trade.
    Only signals still on the active list are touched: one that already
    retired (stopped / target / removed) keeps its reason. Returns the ids
    marked. Pure SQLite; the caller commits."""
    filled = session.execute(
        select(OrderPlan)
        .join(CachedOrder, (CachedOrder.order_id == OrderPlan.order_id) & (CachedOrder.account == account))
        .where(CachedOrder.dealt_qty > 0)
    ).scalars().all()
    if not filled:
        return []
    active = session.scalars(select(TradeChance).where(TradeChance.dismissed.is_(False))).all()
    by_id = {c.id: c for c in active}
    hits: set[int] = set()
    for plan in filled:
        ref = plan.source_ref
        if ref and str(ref).isdigit():
            if int(ref) in by_id:
                hits.add(int(ref))
            continue
        if ref or not plan.strategy_id:
            continue  # linked to something else (an exit), or no strategy named
        for ch in active:
            if (ch.code, ch.strategy_id, ch.timeframe) != (plan.code, plan.strategy_id, plan.timeframe):
                continue
            try:
                tracked = datetime.fromisoformat(ch.created_at)
                placed = datetime.fromisoformat(plan.created_at)
            except ValueError:
                continue
            if tracked.tzinfo is None:
                tracked = tracked.replace(tzinfo=timezone.utc)
            if placed.tzinfo is None:
                placed = placed.replace(tzinfo=timezone.utc)
            if (tracked - placed).days < _UNLINKED_LOOKBACK_DAYS:
                plan.source_ref = str(ch.id)
                hits.add(ch.id)
                break
    now = datetime.now(timezone.utc).isoformat()
    marked: list[int] = []
    for cid in sorted(hits):
        ch = by_id[cid]
        ch.dismissed = True
        ch.outcome = "traded"
        ch.pinned = False
        ch.updated_at = now
        marked.append(cid)
    return marked
