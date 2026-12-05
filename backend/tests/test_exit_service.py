"""App-managed exits: the trigger / breakeven rules (pure) and the watcher's
safety behaviour - fires once, caps at the held qty, never trades without a
position, respects market hours, the pause, and the 3-strike stop."""
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import ManagedExit, OrderPlan
from app.schemas import ManagedExitIn
from app.services import exit_service as X

OPEN = datetime(2026, 10, 6, 15, 0, tzinfo=timezone.utc)  # Tue 11:00 New York
CLOSED = datetime(2026, 10, 4, 15, 0, tzinfo=timezone.utc)  # Sunday


@pytest.fixture()
def maker():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


class FakeClient:
    def __init__(self, price: float, held: float, fail: bool = False):
        self.price, self.held, self.fail = price, held, fail
        self.orders: list[dict] = []

    def snapshots(self, codes):
        return {c: self.price for c in codes}

    def positions(self, account):
        assert account == "paper"
        return [{"code": "US.AAPL", "qty": self.held}] if self.held else []

    def place_order(self, **kw):
        if self.fail:
            raise RuntimeError("rejected")
        self.orders.append(kw)
        return {"order_id": f"X{len(self.orders)}"}


def _row(**kw):
    base = dict(code="US.AAPL", long=True, entry=100.0, stop=95.0, initial_stop=95.0, target=110.0,
                breakeven_at_r=None, status="active", seen_position=True, errors=0,
                created_at=OPEN.isoformat())
    base.update(kw)
    return ManagedExit(**base)


# ---- evaluate (pure)

@pytest.mark.parametrize("last,fire", [(94.9, "stop"), (95.0, "stop"), (100, None), (110.0, "target")])
def test_long_triggers(last, fire):
    assert X.evaluate(_row(), last).fire == fire


@pytest.mark.parametrize("last,fire", [(105.1, "stop"), (100, None), (89.9, "target")])
def test_short_triggers(last, fire):
    row = _row(long=False, stop=105.0, initial_stop=105.0, target=90.0)
    assert X.evaluate(row, last).fire == fire


def test_breakeven_moves_the_stop_up_but_never_down():
    row = _row(breakeven_at_r=1.0)
    d = X.evaluate(row, 105.0)  # +1R
    assert d.new_stop == 100.0 and d.fire is None
    assert X.evaluate(_row(breakeven_at_r=1.0, stop=101.0), 105.0).new_stop is None  # already tighter


def test_create_needs_a_level_on_the_right_side():
    with pytest.raises(ValueError):
        ManagedExitIn(code="US.AAPL", long=True, entry=100, stop=101)
    with pytest.raises(ValueError):
        ManagedExitIn(code="US.AAPL", long=True)


def test_new_exit_replaces_the_tickers_active_one(maker):
    with maker() as s:
        a = X.create(s, ManagedExitIn(code="US.AAPL", entry=100, stop=95))
        X.create(s, ManagedExitIn(code="US.AAPL", entry=100, stop=97))
        assert s.get(ManagedExit, a.id).status == "cancelled"


# ---- run_once

def test_stop_hit_sells_the_held_qty_once_and_journals_it(maker):
    with maker() as s:
        s.add(_row(qty=50))
        s.commit()
    c = FakeClient(price=94.0, held=30)  # holds less than the exit's qty
    X.run_once(c, maker, OPEN)
    X.run_once(c, maker, OPEN)  # second pass: already fired, nothing more
    assert c.orders == [{"code": "US.AAPL", "side": "SELL", "qty": 30, "order_type": "MARKET", "price": None}]
    with maker() as s:
        row = s.query(ManagedExit).one()
        assert (row.status, row.fired_reason, row.exit_order_id) == ("fired", "stop", "X1")
        assert s.get(OrderPlan, "X1").source == "position"


def test_no_position_means_no_order(maker):
    with maker() as s:
        s.add(_row())
        s.add(_row(code="US.AAPL", seen_position=False, created_at=OPEN.isoformat()))
        s.commit()
    c = FakeClient(price=90.0, held=0)
    X.run_once(c, maker, OPEN)
    assert c.orders == []
    with maker() as s:
        assert sorted(r.status for r in s.query(ManagedExit)) == ["active", "done"]  # unseen one waits


def test_closed_market_and_pause_send_nothing(maker):
    with maker() as s:
        s.add(_row())
        s.commit()
    c = FakeClient(price=90.0, held=10)
    X.run_once(c, maker, CLOSED)
    with maker() as s:
        X.set_paused(s, True)
    X.run_once(c, maker, OPEN)
    assert c.orders == []


def test_three_failed_sends_stop_retrying(maker):
    with maker() as s:
        s.add(_row())
        s.commit()
    c = FakeClient(price=90.0, held=10, fail=True)
    for _ in range(5):
        X.run_once(c, maker, OPEN)
    with maker() as s:
        row = s.query(ManagedExit).one()
        assert (row.status, row.errors) == ("error", 3)


# ---- trailing stop + time exit

def test_trailing_pct_ratchets_and_fires_as_trail():
    row = _row(stop=95.0, trail_type="pct", trail_value=5.0, high_water=None, target=None)
    d = X.evaluate(row, 110.0)  # best 110 -> trail 104.5 > stop 95
    assert (d.new_high, d.new_stop, d.fire) == (110.0, 104.5, None)
    row.high_water, row.stop = d.new_high, d.new_stop
    assert X.evaluate(row, 106.0).new_stop is None  # never loosens on a pullback
    assert X.evaluate(row, 104.0).fire == "trail"


def test_trailing_amount_for_a_short():
    row = _row(long=False, entry=100.0, stop=105.0, initial_stop=105.0, target=None,
               trail_type="amount", trail_value=3.0, high_water=None)
    d = X.evaluate(row, 90.0)  # best (lowest) 90 -> trail 93 < stop 105
    assert (d.new_high, d.new_stop) == (90.0, 93.0)
    row.high_water, row.stop = 90.0, 93.0
    assert X.evaluate(row, 93.5).fire == "trail"


def test_r_trail_waits_for_activation_then_gives_back_1r():
    # R = 5 (100 -> 95). Trail 1R, only from +1R.
    row = _row(target=None, trail_type="r", trail_value=1.0, trail_activate_r=1.0, high_water=None)
    d = X.evaluate(row, 104.0)  # +0.8R: not armed yet
    assert d.new_stop is None and d.fire is None
    row.high_water = d.new_high
    d = X.evaluate(row, 108.0)  # +1.6R: trail = 108 - 5
    assert (d.new_high, d.new_stop) == (108.0, 103.0)
    row.high_water, row.stop = d.new_high, d.new_stop
    assert X.evaluate(row, 102.9).fire == "trail"


def test_closes_only_trail_ignores_intraday_but_keeps_the_hard_stop():
    row = _row(target=None, trail_type="r", trail_value=1.0, trail_activate_r=1.0,
               trail_on_close=True, high_water=None)
    d = X.evaluate(row, 108.0)  # mid-session: the best price doesn't move
    assert d.new_stop is None and d.new_high == 100.0
    row.high_water = d.new_high
    d = X.evaluate(row, 108.0, at_close=True)  # the close moves it
    assert (d.new_high, d.new_stop) == (108.0, 103.0)
    row.high_water, row.stop = d.new_high, d.new_stop
    assert X.evaluate(row, 110.0).new_high is None  # intraday high ignored
    assert X.evaluate(row, 101.0).fire is None  # a dip through the trail mid-day
    assert X.evaluate(row, 94.0).fire == "stop"  # the initial stop still protects
    assert X.evaluate(row, 102.0, at_close=True).fire == "trail"  # closes below


def test_closes_only_trail_keeps_the_breakeven_floor_intraday():
    row = _row(target=None, breakeven_at_r=1.0, trail_type="r", trail_value=1.0,
               trail_activate_r=1.0, trail_on_close=True, high_water=108.0, stop=103.0)
    assert X.evaluate(row, 99.5).fire == "stop"  # below entry: breakeven was earned
    assert X.evaluate(row, 100.5).fire is None


def test_near_close_is_the_last_ten_minutes_new_york():
    ny = ZoneInfo("America/New_York")
    assert not X.near_close(datetime(2026, 10, 13, 15, 49, tzinfo=ny))
    assert X.near_close(datetime(2026, 10, 13, 15, 50, tzinfo=ny))
    assert not X.near_close(datetime(2026, 10, 13, 16, 0, tzinfo=ny))
    assert not X.near_close(datetime(2026, 10, 17, 15, 55, tzinfo=ny))  # Saturday


def test_r_trail_needs_an_entry_and_stop():
    with pytest.raises(ValueError):
        ManagedExitIn(code="US.AAPL", long=True, entry=100.0, trail_type="r", trail_value=1.0)


def test_time_exit_fires_on_its_date_new_york():
    row = _row(target=None, time_exit_date="2026-10-06")
    assert X.evaluate(row, 100.0, "2026-10-05").fire is None
    assert X.evaluate(row, 100.0, "2026-10-06").fire == "time"


def test_time_exit_closes_through_the_watcher(maker):
    with maker() as s:
        s.add(_row(stop=None, initial_stop=None, target=None, time_exit_date="2026-10-06"))
        s.commit()
    c = FakeClient(price=101.0, held=10)
    X.run_once(c, maker, OPEN)  # OPEN is Tue 2026-10-06 in New York
    assert c.orders and c.orders[0]["side"] == "SELL"
    with maker() as s:
        assert s.query(ManagedExit).one().fired_reason == "time"


# ---- levels that would fire the moment they're armed (SMCI, 2026-10-21)

def test_levels_problem_catches_targets_and_stops_behind_the_entry():
    assert X.levels_problem(True, 35.73, 30.92, 35.57)  # target below a market fill
    assert X.levels_problem(True, 30.0, 31.0, 40.0)  # stop above the entry
    assert X.levels_problem(False, 50.0, 55.0, 51.0)  # short target above entry
    assert X.levels_problem(True, 32.47, 30.92, 35.57) is None


def test_create_refuses_levels_that_would_fire_at_once(maker):
    with maker() as s, pytest.raises(ValueError):
        X.create(s, ManagedExitIn(code="US.SMCI", long=True, entry=35.73, stop=30.92, target=35.57))


class CostClient(FakeClient):
    def __init__(self, price, held, cost):
        super().__init__(price, held)
        self.cost = cost

    def positions(self, account):
        return [{"code": "US.AAPL", "qty": self.held, "cost_price": self.cost}] if self.held else []


def test_arming_re_bases_on_the_fill_and_holds_off_when_the_target_is_behind_it(maker):
    with maker() as s:
        s.add(_row(seen_position=False, entry=32.47, stop=30.92, initial_stop=30.92, target=35.57))
        s.commit()
    c = CostClient(price=35.745, held=322, cost=35.73)
    X.run_once(c, maker, OPEN)
    assert c.orders == []  # nothing sold
    with maker() as s:
        row = s.query(ManagedExit).one()
        assert row.status == "error" and row.entry == 35.73 and "Held off" in row.last_error


def test_arming_takes_the_real_fill_as_entry(maker):
    with maker() as s:
        s.add(_row(seen_position=False, entry=100.0, stop=95.0, initial_stop=95.0, target=110.0))
        s.commit()
    X.run_once(CostClient(price=101.0, held=10, cost=100.6), maker, OPEN)
    with maker() as s:
        row = s.query(ManagedExit).one()
        assert row.status == "active" and row.entry == 100.6
