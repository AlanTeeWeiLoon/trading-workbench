"""Trade Review: realized R, plan adherence, slippage and MAE / MFE from the
cached candles, joined through the entry order's journal row. Pure SQLite."""
from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import CachedOrder, Candle
from app.schemas import OrderPlanIn
from app.services import journal_service as J
from app.services import review_service as R


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


def _fill(s, oid, side, day, px, qty=10, code="US.X"):
    t = f"{day} 10:00:00"
    s.add(CachedOrder(order_id=oid, account="paper", code=code, trd_side=side, order_status="FILLED_ALL",
                      qty=qty, dealt_qty=qty, dealt_avg_price=px, create_time=t, updated_time=t))


def _bar(s, day, high, low, code="US.X"):
    s.add(Candle(code=code, period="K_DAY", time_key=f"{day} 00:00:00", open=low, high=high, low=low,
                 close=high, volume=1, synced_at=datetime(2026, 10, 10, tzinfo=timezone.utc).isoformat()))


def test_target_trade_scores_r_adherence_slippage_and_excursions(session):
    J.record(session, order_id="1", code="US.X", side="BUY", qty=10, order_type="LIMIT", limit_price=100,
             plan=OrderPlanIn(source="signal", strategy_id="bounce_basic", stop=95, target=110, tags=["ema18"]))
    _fill(session, "1", "BUY", "2026-10-05", 100.5)  # filled 0.5 above the plan
    _fill(session, "2", "SELL", "2026-10-07", 110.0)
    for day, hi, lo in [("2026-10-05", 101, 97), ("2026-10-06", 106, 98), ("2026-10-07", 111, 105)]:
        _bar(session, day, hi, lo)
    session.commit()
    rev = R.build(session, "paper")
    (t,) = rev.trades
    assert t.adherence == "target"
    assert t.r == round(95 / (5 * 10), 2)  # pnl 95 / (risk 5/sh x 10)
    assert t.slippage_pct == 0.5
    assert (t.mae, t.mfe, t.excursion_unit) == (-0.7, 2.1, "R")  # 97-100.5=-3.5/5 ; 111-100.5=10.5/5
    assert t.hold_days == 2 and t.weekday == "Mon"
    assert rev.by_strategy[0].key == "bounce_basic" and rev.by_tag[0].key == "ema18"
    assert (rev.planned_trades, rev.followed_plan) == (1, 1)
    assert rev.curve[-1].cum_r == t.r


@pytest.mark.parametrize("exit_px,expected", [(95.1, "stop"), (93.0, "past_stop"), (102.0, "early"), (110.0, "target")])
def test_adherence_long(session, exit_px, expected):
    J.record(session, order_id="1", code="US.X", side="BUY", qty=10, order_type="LIMIT", limit_price=100,
             plan=OrderPlanIn(source="stock", stop=95, target=110))
    _fill(session, "1", "BUY", "2026-10-05", 100)
    _fill(session, "2", "SELL", "2026-10-06", exit_px)
    session.commit()
    assert R.build(session).trades[0].adherence == expected


def test_trade_without_a_journal_row_is_no_plan_in_percent(session):
    _fill(session, "1", "BUY", "2026-10-05", 100)
    _fill(session, "2", "SELL", "2026-10-05", 104)
    _bar(session, "2026-10-05", 105, 99)
    session.commit()
    (t,) = R.build(session).trades
    assert (t.adherence, t.r, t.excursion_unit, t.mae, t.mfe) == ("no_plan", None, "%", -1.0, 5.0)
    assert R.build(session).by_source[0].key == "Before journal"


def test_review_filters_to_one_ticker(session):
    _fill(session, "1", "BUY", "2026-10-05", 100, code="US.X")
    _fill(session, "2", "SELL", "2026-10-06", 101, code="US.X")
    _fill(session, "3", "BUY", "2026-10-05", 50, code="US.Y")
    _fill(session, "4", "SELL", "2026-10-06", 49, code="US.Y")
    session.commit()
    assert R.build(session).summary.trades == 2
    rev = R.build(session, code="US.Y")
    assert rev.summary.trades == 1 and rev.trades[0].code == "US.Y"
