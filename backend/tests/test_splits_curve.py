"""Splits restate fills in today's share terms (services/splits.py), and the
P&L curve values what was HELD each day (services/pnl_curve_service.py)."""
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import Candle, CachedOrder
from app.services import ledger_service, pnl_curve_service, splits


def test_rehab_rows_become_share_multipliers():
    rows = [
        {"ex_div_date": "2026-06-26", "split_base": 1.0, "split_ert": 3.0},  # 3-for-1
        {"ex_div_date": "2025-06-23", "join_base": 20, "join_ert": 1},  # 1-for-20 reverse
        {"ex_div_date": "2026-03-04", "per_cash_div": 0.14, "split_base": float("nan")},  # dividend: ignored
    ]
    ev = splits.events_from_rehab(rows)
    assert ev == [("2025-06-23", 0.05), ("2026-06-26", 3.0)]
    assert splits.factor_after(ev, "2025-01-01") == pytest.approx(0.15)
    assert splits.factor_after(ev, "2026-06-26") == 1.0  # a fill on the ex-date is post-split


@pytest.fixture()
def session(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine)()
    events = {"US.NVDL": [("2026-06-26", 3.0)]}
    monkeypatch.setattr(splits, "cached", lambda code: events.get(code, []))
    monkeypatch.setattr(splits, "refresh", lambda client, codes: None)
    return s


def _fill(s, oid, code, side, qty, px, day):
    s.add(CachedOrder(order_id=oid, account="real", code=code, trd_side=side, qty=qty, dealt_qty=qty,
                      price=px, dealt_avg_price=px, order_status="FILLED_ALL", create_time=f"{day} 10:00:00",
                      updated_time=f"{day} 10:00:00"))


def test_a_split_between_buy_and_sell_is_no_phantom_loss(session):
    _fill(session, "1", "US.NVDL", "BUY", 10, 113.0, "2026-06-03")  # pre-split
    _fill(session, "2", "US.NVDL", "SELL", 30, 39.73, "2026-10-07")  # post-split
    session.commit()
    trades, lots, _ = ledger_service._fifo(session, "real")
    assert len(trades) == 1 and trades[0].qty == 30
    assert trades[0].pnl == pytest.approx(30 * (39.73 - 113.0 / 3), abs=1e-6)  # +61.9, not −735
    assert not any(lots.values())  # no fake short left behind


def test_curve_counts_only_what_was_held_on_each_day(session):
    # Bought Dec 1 at 100, 80 by Dec 31, sold Jan 15 at 70: the year-end point
    # already carries −20; the new year only adds the last −10.
    _fill(session, "1", "US.AAA", "BUY", 10, 100.0, "2025-12-01")
    _fill(session, "2", "US.AAA", "SELL", 10, 70.0, "2026-01-15")
    for d, c in (("2025-12-01", 100.0), ("2025-12-31", 80.0), ("2026-01-15", 70.0), ("2026-01-16", 75.0)):
        session.add(Candle(code="US.AAA", period="K_DAY", time_key=f"{d} 00:00:00", open=c, high=c, low=c, close=c, volume=1))
    session.commit()
    pts = {p.date: p for p in pnl_curve_service.compute_pnl_curve(None, session, "real")}
    assert pts["2025-12-31"].total == -200.0
    assert pts["2026-01-15"].total == -300.0 and pts["2026-01-15"].unrealized == 0.0
    assert pts["2026-01-16"].total == -300.0  # sold: later prices don't move it
    assert pts["2026-01-16"].total - pts["2025-12-31"].total == -100.0
