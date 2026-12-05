"""EMA / SMA alerts: line math matches the chart, crosses fire once, feed shows them."""
from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import Candle, MaAlert
from app.services import ma_alerts as MA
from app.services import stock_activity


@pytest.fixture
def sf(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'ma.db'}")
    Base.metadata.create_all(engine)
    monkeypatch.setattr(MA, "ny_today", lambda: "2026-11-05")
    return sessionmaker(bind=engine, expire_on_commit=False)


def _bars(s, code, closes, last="2026-11-04"):
    d = date.fromisoformat(last)
    days = []
    while len(days) < len(closes):
        if d.weekday() < 5:
            days.append(d)
        d -= timedelta(days=1)
    for day, c in zip(reversed(days), closes):
        s.add(Candle(code=code, period="K_DAY", time_key=f"{day} 00:00:00", open=c, high=c, low=c, close=c, volume=1))
    s.commit()


def _ref_ema(vals, n):  # frontend lib/sma.ts emaSeries
    k = 2 / (n + 1)
    e = sum(vals[:n]) / n
    for v in vals[n:]:
        e = v * k + e * (1 - k)
    return e


def test_line_value_matches_chart_math():
    closes = [100 + (i % 7) - i * 0.1 for i in range(60)]
    assert MA.line_value(closes, "ema", 10, 95.0) == pytest.approx(_ref_ema(closes + [95.0], 10))
    assert MA.line_value(closes, "sma", 20, 95.0) == pytest.approx((sum(closes[-19:]) + 95.0) / 20)
    assert MA.line_value(closes[:5], "ema", 10, 95.0) is None


class _Client:
    def __init__(self, price):
        self.price = price

    def quotes(self, codes):
        return {c: {"last_price": self.price} for c in codes}


def test_arm_then_fire_once_and_show_in_feed(sf):
    with sf() as s:
        _bars(s, "US.X", [100.0] * 30)  # flat 100 -> the SMA/EMA sit at ~100
        a = MA.arm(s, "US.X", "sma", 10, 95.0)  # price below the line -> fires at/above it
        s.commit()
    assert a["dir"] == "above" and a["line_at_arm"] == pytest.approx(99.5)
    assert MA.run_once(_Client(98.0), sf) == 0  # still below
    assert MA.run_once(_Client(101.0), sf) == 1  # crossed up
    assert MA.run_once(_Client(105.0), sf) == 0  # once-only
    with sf() as s:
        row = s.query(MaAlert).one()
        assert row.fired_price == 101.0 and row.line_at_fire == pytest.approx(100.1)
        items = [i for i in stock_activity.feed(s, "US.X", days=30) if i["kind"] == "alert"]
    assert len(items) == 1 and "above the 10 SMA" in items[0]["title"] and items[0]["tone"] == "up"


def test_rearm_resets_and_needs_history(sf):
    with sf() as s:
        _bars(s, "US.Y", [50.0] * 30)
        MA.arm(s, "US.Y", "ema", 20, 60.0)  # above -> fires at/below
        s.commit()
    assert MA.run_once(_Client(49.0), sf) == 1
    with sf() as s:
        again = MA.arm(s, "US.Y", "ema", 20, 49.0)
        s.commit()
        assert again["fired_at"] is None and again["dir"] == "above"
        assert s.query(MaAlert).count() == 1  # re-arm reuses the row
        with pytest.raises(ValueError):
            MA.arm(s, "US.Y", "ema", 200, 49.0)  # 30 bars can't seed a 200 EMA


def test_pre_open_price_does_not_double_count_last_bar():
    closes = [10.0, 11.0, 12.0]
    # pre-open: the live price IS the last bar's close, prev close the bar before
    assert MA.session_closes(closes, 12.0, 11.0) == [10.0, 11.0]
    # in session: a new price, prev close = the last bar -> keep every bar
    assert MA.session_closes(closes, 12.5, 12.0) == closes
    assert MA.session_closes(closes, 12.0, None) == closes
