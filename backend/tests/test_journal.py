"""Trade journal: the plan written with each order, its edits, and the link
from a closed round trip back to the order that opened it. Pure SQLite."""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import CachedOrder
from app.schemas import OrderPlanIn, OrderPlanPatch
from app.services import journal_service as J
from app.services.ledger_service import compute_closed_trades


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


def test_record_keeps_the_plan_and_defaults_entry_to_the_limit(session):
    J.record(
        session, order_id="1", code="US.AAPL", side="BUY", qty=50, order_type="LIMIT",
        limit_price=333.69,
        plan=OrderPlanIn(source="signal", source_ref="7", strategy_id="bounce_basic",
                         stop=325.76, target=353.52, risk_usd=396.5, tags=["Bounce ", "bounce", "ema18"]),
    )
    (p,) = J.list_plans(session, "US.AAPL")
    assert (p.source, p.source_ref, p.strategy_id) == ("signal", "7", "bounce_basic")
    assert p.entry == 333.69  # no explicit entry -> the limit
    assert p.tags == ["bounce", "ema18"]  # trimmed, lower-cased, de-duplicated


def test_order_without_a_plan_is_journaled_as_api(session):
    J.record(session, order_id="2", code="US.X", side="SELL", qty=1, order_type="MARKET",
             limit_price=None, plan=None)
    (p,) = J.list_plans(session)
    assert p.source == "api" and p.entry is None


def test_patch_edits_note_tags_and_levels(session):
    J.record(session, order_id="3", code="US.X", side="BUY", qty=1, order_type="LIMIT",
             limit_price=10, plan=OrderPlanIn(source="stock"))
    out = J.patch(session, "3", OrderPlanPatch(note=" chased it ", tags=["FOMO"], stop=9.5))
    assert (out.note, out.tags, out.stop) == ("chased it", ["fomo"], 9.5)
    assert J.patch(session, "nope", OrderPlanPatch(note="x")) is None


def test_closed_trade_carries_its_entry_and_exit_order_ids(session):
    for oid, side, t, px in [("10", "BUY", "2026-10-05 10:00:00", 100.0), ("11", "SELL", "2026-10-06 10:00:00", 110.0)]:
        session.add(CachedOrder(order_id=oid, account="paper", code="US.X", trd_side=side,
                                order_status="FILLED_ALL", qty=5, dealt_qty=5, dealt_avg_price=px,
                                create_time=t, updated_time=t))
    session.commit()
    (t,) = compute_closed_trades(session, "paper")
    assert (t.entry_order_id, t.exit_order_id, t.pnl) == ("10", "11", 50.0)


def test_a_filled_signal_order_marks_its_signal_traded(session):
    from app.db.models import TradeChance

    def chance(cid):
        session.add(TradeChance(id=cid, created_at="2026-11-01", strategy_id="bullish_force_strike", code="US.AMD",
                                timeframe="DAY", status="TRIGGERED", dismissed=False))

    chance(1)  # its order filled -> traded
    chance(2)  # its order is still working -> stays active
    session.add(TradeChance(id=3, created_at="2026-11-01", code="US.AMD", timeframe="DAY", status="TRIGGERED",
                            dismissed=True, outcome="stopped"))  # already retired -> untouched
    for oid, ref, dealt in [("21", "1", 46), ("22", "2", 0), ("23", "3", 10)]:
        J.record(session, order_id=oid, code="US.AMD", side="BUY", qty=46, order_type="LIMIT", limit_price=508.58,
                 plan=OrderPlanIn(source="signal", source_ref=ref, strategy_id="bullish_force_strike"))
        session.add(CachedOrder(order_id=oid, account="paper", code="US.AMD", trd_side="BUY",
                                order_status="FILLED_ALL" if dealt else "SUBMITTED", qty=46, dealt_qty=dealt))
    session.commit()

    assert J.mark_filled_signals_traded(session) == [1]
    session.commit()
    got = {c.id: (c.dismissed, c.outcome) for c in session.query(TradeChance)}
    assert got == {1: (True, "traded"), 2: (False, None), 3: (True, "stopped")}
    assert J.mark_filled_signals_traded(session) == []  # idempotent


def test_an_unlinked_filled_order_for_the_same_setup_counts_and_gets_linked(session):
    from app.db.models import TradeChance

    # tracked 8 s AFTER a Quick Trade order with no source_ref (the AMD case)
    session.add(TradeChance(id=14, created_at="2026-11-10T07:50:33+00:00", strategy_id="bullish_force_strike",
                            code="US.AMD", timeframe="DAY", status="TRIGGERED", dismissed=False))
    session.add(TradeChance(id=15, created_at="2026-11-10T07:50:33+00:00", strategy_id="bullish_force_strike",
                            code="US.NVDA", timeframe="DAY", status="TRIGGERED", dismissed=False))
    plans = [
        ("31", "US.AMD", "bullish_force_strike", 46),   # same setup, filled -> counts
        ("32", "US.NVDA", "bounce_aggressive", 10),     # other strategy -> no
        ("33", "US.NVDA", None, 10),                    # no strategy named -> no
    ]
    for oid, code, strat, dealt in plans:
        J.record(session, order_id=oid, code=code, side="BUY", qty=dealt, order_type="LIMIT", limit_price=1.0,
                 plan=OrderPlanIn(source="strategy", strategy_id=strat, timeframe="DAY"))
        session.add(CachedOrder(order_id=oid, account="paper", code=code, trd_side="BUY",
                                order_status="FILLED_ALL", qty=dealt, dealt_qty=dealt))
    session.commit()
    for p in J.list_plans(session):  # placed just before the signal was tracked
        session.get(J.OrderPlan, p.order_id).created_at = "2026-11-10T07:50:25+00:00"
    session.commit()

    assert J.mark_filled_signals_traded(session) == [14]
    session.commit()
    assert session.get(J.OrderPlan, "31").source_ref == "14"
    assert session.get(TradeChance, 15).dismissed is False
