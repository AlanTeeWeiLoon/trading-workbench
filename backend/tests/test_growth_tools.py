"""Tools → Growth Projector: measured returns and the followed-source portfolio."""
from types import SimpleNamespace as NS

import pytest

from app.services import growth_tools as gt


def test_month_ends_take_the_last_close_and_drop_the_running_month(monkeypatch):
    closes = [("2025-01-02", 10.0), ("2025-01-31", 11.0), ("2025-02-27", 12.1), ("2025-03-03", 13.0)]

    class D:  # 'today' is in March 2025, so March is still running
        @staticmethod
        def today():
            import datetime
            return datetime.date(2025, 3, 10)

    monkeypatch.setattr(gt, "date", D)
    assert gt._month_ends(closes) == [("2025-01", 11.0), ("2025-02", 12.1)]


def test_stats_compound_monthly_returns_into_a_cagr():
    s = gt._stats([0.01] * 24)
    assert s["cagr"] == pytest.approx(1.01**12 - 1)
    assert s["total"] == pytest.approx(1.01**24 - 1)
    assert s["vol"] == pytest.approx(0.0)
    assert s["up_months"] == 1.0


def test_max_drawdown_finds_peak_to_trough():
    dd, a, b = gt._max_drawdown([("d1", 100), ("d2", 120), ("d3", 90), ("d4", 130), ("d5", 117)])
    assert dd == pytest.approx(90 / 120 - 1)
    assert (a, b) == ("d2", "d3")


def _days(n):
    return [f"2026-01-{i + 1:02d}" for i in range(n)]


def test_followed_calls_hold_21_sessions_equal_weight_then_sit_in_cash(monkeypatch):

    days = _days(8)
    # AAA enters day 0 at 10 (open) and rises 10% a day; flat SPY
    bars = {
        "US.AAA": {d: 10 * 1.1 ** (i + 1) for i, d in enumerate(days)},
        "US.SPY": {d: 100.0 for d in days},
    }
    calls = [NS(code="US.AAA", entry_date=days[0], entry_price=10.0)]
    r = gt._simulate(None, calls, bars, days, hold=3)
    # three sessions of +10% (entry open -> close, then close -> close), then cash
    assert r["total"] == pytest.approx(1.1**3 - 1)
    assert r["calls"] == 1
    assert r["invested_share"] == pytest.approx(3 / 8)
    assert r["spy_total"] == pytest.approx(0.0)


def test_a_repeat_call_on_an_open_position_is_not_doubled(monkeypatch):

    days = _days(6)
    bars = {
        "US.AAA": {d: 10.0 * (1 + 0.1 * i) for i, d in enumerate(days)},
        "US.BBB": {d: 20.0 for d in days},
        "US.SPY": {d: 100.0 for d in days},
    }
    calls = [
        NS(code="US.AAA", entry_date=days[0], entry_price=10.0),
        NS(code="US.AAA", entry_date=days[1], entry_price=11.0),  # still open: skipped
        NS(code="US.BBB", entry_date=days[1], entry_price=20.0),  # flat, halves the day's return
    ]
    r = gt._simulate(None, calls, bars, days, hold=4)
    assert r["calls"] == 2
    # day0: AAA 10->10 (0%); day1: AAA 10->11 (+10%) with BBB 0% => +5%
    eq = 1.0 * (1 + (0.1 + 0) / 2) * (1 + (12 / 11 - 1) / 2) * (1 + (13 / 12 - 1) / 2)
    # day4 only BBB is open (AAA closed after day 3): 0%
    assert r["total"] == pytest.approx(eq - 1)


def test_shorts_earn_the_fall_and_only_count_when_asked(monkeypatch):
    days = _days(4)
    bars = {"US.AAA": {d: 10 * 0.9 ** (i + 1) for i, d in enumerate(days)}, "US.SPY": {d: 100.0 for d in days}}
    calls = [NS(code="US.AAA", entry_date=days[0], entry_price=10.0, stance="bearish")]
    assert gt._simulate(None, calls, bars, days, hold=2) is None  # bearish calls are skipped by default
    r = gt._simulate(None, calls, bars, days, hold=2, shorts=True)
    assert r["total"] == pytest.approx(1.1**2 - 1)  # two sessions of a 10% fall, short
    assert (r["hold"], r["shorts"]) == (2, True)
