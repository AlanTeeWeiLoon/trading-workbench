"""Chart Signals markers: the same detectors, every past signal, oldest first."""
from app.services.chart_signals import signals_for
from tests.test_thirty_turn import _trend, _with_pullback


def test_a_thirty_turn_signal_is_marked_with_its_plan():
    bars = _with_pullback(_trend())
    sigs = [s for s in signals_for(bars, "US.X", "DAY") if s.strategy == "thirty_turn"]
    assert sigs and sigs[-1].date == "2026-01-20"
    s = sigs[-1]
    assert s.direction == "LONG" and s.stop < s.entry < s.target
    assert "EMA30" in s.note


def test_signals_come_back_oldest_first_and_filtered():
    bars = _with_pullback(_trend())
    sigs = signals_for(bars, "US.X", "DAY")
    assert [s.date for s in sigs] == sorted(s.date for s in sigs)
    only = signals_for(bars, "US.X", "DAY", strategies=("bounce",))
    assert all(s.strategy == "bounce" for s in only)


def test_too_few_bars_gives_nothing():
    assert signals_for(_trend(n=5), "US.X", "DAY") == []
