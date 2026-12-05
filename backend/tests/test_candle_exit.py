"""The optional candlestick EXIT rule in the backtest engine.

A long is closed when an OPPOSING (bearish) reversal pattern prints. By default
the rule only arms once the trade has already reached +1R (the case it targets:
a runner that ran to a gain and then handed it back into a stop-out), and it can
be narrowed to a chosen set of patterns. These tests pin all three behaviours.
"""
from datetime import date, timedelta
from types import SimpleNamespace

import pytest

from app.schemas import BacktestRequest
from app.services import backtest_service as bts
from app.services.backtest_service import _pattern_exit_events, _simulate_code
from app.services.force_strike_service import Bar


def _d(i: int) -> str:
    return (date(2024, 1, 1) + timedelta(days=i)).isoformat()


def _downtrend() -> list[Bar]:
    """Six small bearish candles falling to a close of 100 — the context that
    makes the following pin a valid bullish reversal entry."""
    out: list[Bar] = []
    for k in range(6):
        c = 100.0 + 1.5 * (5 - k)
        out.append(Bar(_d(k), c + 0.1, c + 0.4, c - 0.4, c))  # open above close = red
    return out


# Bullish pin at index 6: long lower tail after a decline → candle_reversal LONG
# entry at its close (100.5), stop just below its low (96.95) → risk ≈ 3.55R, so
# +1R sits at ≈ 104.05.
_PIN = Bar(_d(6), 100.0, 100.8, 97.0, 100.5)


def _req(**kw) -> BacktestRequest:
    base = dict(
        codes=["US.TEST"],
        start_date="2024-01-01",
        timeframe="DAY",
        direction="LONG",  # only the long pin entry, no short signals to muddy it
        require_context=False,
    )
    base.update(kw)
    return BacktestRequest(**base)


def _run(bars, **kw):
    return _simulate_code(bars, "US.TEST", "DAY", _req(**kw), "candle_reversal")


def test_pattern_exit_fires_after_1r():
    # Advance past +1R (peak 104.6), then a bearish engulfing at index 9.
    bars = _downtrend() + [
        _PIN,
        Bar(_d(7), 101.0, 104.6, 100.9, 104.4),  # bullish surge → reaches +1R
        Bar(_d(8), 104.0, 104.4, 103.8, 104.1),  # small bullish
        Bar(_d(9), 104.3, 104.5, 103.4, 103.6),  # bearish engulfing of the prior body
    ]
    trades = _run(bars, candle_exit=True)
    longs = [t for t in trades if t.direction == "LONG"]
    assert len(longs) == 1
    t = longs[0]
    # Closes on the first opposing (bearish) pattern once past +1R, before the
    # advance can round-trip back into the stop.
    assert t.exit_reason == "PATTERN"
    assert t.entry_date == _d(6)


def test_no_pattern_exit_when_rule_off():
    bars = _downtrend() + [
        _PIN,
        Bar(_d(7), 101.0, 104.6, 100.9, 104.4),
        Bar(_d(8), 104.0, 104.4, 103.8, 104.1),
        Bar(_d(9), 104.3, 104.5, 103.4, 103.6),
    ]
    t = [t for t in _run(bars, candle_exit=False) if t.direction == "LONG"][0]
    assert t.exit_reason != "PATTERN"  # runs to the end of data instead


def test_pattern_exit_requires_1r_by_default():
    # Same shape, but the advance stalls BELOW +1R (peak 102.0 < 104.05) before
    # the bearish engulfing prints, so the default (after_1r) must NOT exit on it.
    bars = _downtrend() + [
        _PIN,
        Bar(_d(7), 101.0, 102.0, 100.9, 101.8),  # never reaches +1R
        Bar(_d(8), 101.6, 101.9, 101.4, 101.7),
        Bar(_d(9), 101.9, 102.0, 101.1, 101.2),  # bearish engulfing, but pre-1R
    ]
    gated = [t for t in _run(bars, candle_exit=True) if t.direction == "LONG"][0]
    assert gated.exit_reason != "PATTERN"
    # With the +1R gate off, the same bearish engulfing DOES close the trade.
    ungated = [
        t for t in _run(bars, candle_exit=True, candle_exit_after_1r=False)
        if t.direction == "LONG"
    ][0]
    assert ungated.exit_reason == "PATTERN"


def test_pattern_exit_respects_pattern_filter():
    bars = _downtrend() + [
        _PIN,
        Bar(_d(7), 101.0, 104.6, 100.9, 104.4),
        Bar(_d(8), 104.0, 104.4, 103.8, 104.1),
        Bar(_d(9), 104.3, 104.5, 103.4, 103.6),  # a bearish ENGULFING (not a pin)
    ]
    # Restricting to a pattern that never prints here means no pattern exit.
    other = [
        t for t in _run(bars, candle_exit=True, candle_exit_patterns=["bearish_pin"])
        if t.direction == "LONG"
    ][0]
    assert other.exit_reason != "PATTERN"
    # Naming the pattern that DOES print restores the exit.
    matched = [
        t for t in _run(bars, candle_exit=True, candle_exit_patterns=["bearish_engulfing"])
        if t.direction == "LONG"
    ][0]
    assert matched.exit_reason == "PATTERN"


# ---- per-pattern exit quality ------------------------------------------------

_EPS = 0.05


def _tally(bars, **kw):
    good = bad = 0
    for _key, _dir, exit_r, held_r, _entry in _pattern_exit_events(
        bars, "US.TEST", "DAY", _req(**kw), "candle_reversal"
    ):
        d = exit_r - held_r
        if d > _EPS:
            good += 1
        elif d < -_EPS:
            bad += 1
    return good, bad


def test_exit_quality_flags_a_good_exit():
    # Runs past +1R, bearish patterns print, THEN price falls back to the
    # breakeven stop — holding gave ~0R, so exiting on those patterns (in profit)
    # was the better move: good candidates outnumber bad.
    bars = _downtrend() + [
        _PIN,
        Bar(_d(7), 101.0, 104.6, 100.9, 104.4),  # +1R
        Bar(_d(8), 104.0, 104.4, 103.8, 104.1),
        Bar(_d(9), 104.3, 104.5, 103.4, 103.6),  # bearish engulfing, ~+0.87R
        Bar(_d(10), 103.0, 103.5, 100.0, 100.4),  # collapses to the breakeven stop
    ]
    good, bad = _tally(bars)
    assert good > bad and good > 0


def test_exit_quality_flags_a_bad_exit():
    # Same entry, but price runs ON to the 2R target — holding won +2R, so
    # exiting on the pattern was the worse move: bad candidates outnumber good.
    bars = _downtrend() + [
        _PIN,
        Bar(_d(7), 101.0, 104.6, 100.9, 104.4),
        Bar(_d(8), 104.0, 104.4, 103.8, 104.1),
        Bar(_d(9), 104.3, 104.5, 103.4, 103.6),  # bearish engulfing, ~+0.87R
        Bar(_d(10), 104.0, 108.5, 103.9, 108.2),  # tags the +2R target (107.6)
    ]
    good, bad = _tally(bars)
    assert bad > good and bad > 0


def test_exit_quality_accounts_for_target_scale_out(monkeypatch):
    """When a target scale-out already booked part of the position, the pattern
    exit can only close the REMAINDER, so exit_r must blend the booked target R
    with the pattern-bar close R — not score a full-position exit at that close.
    (The bug this guards: a pattern printing above a scaled target was rated
    "good" even though turning the exit on lowered the trade's P&L.)"""
    entry, stop = 100.0, 90.0  # risk 10 → 1R=10, 2R target=120
    bars = [
        Bar(_d(1), 100.0, 101.0, 99.5, 100.5),   # entry bar
        Bar(_d(2), 101.0, 121.0, 100.9, 119.0),  # tags +2R (120) → 50% scaled; peak > +1R
        Bar(_d(3), 119.0, 124.0, 118.5, 123.5),  # green, rising
        Bar(_d(4), 128.0, 132.5, 127.5, 132.0),  # green body [128, 132]
        Bar(_d(5), 133.0, 133.5, 125.5, 126.0),  # RED, engulfs [128, 132] → bearish engulfing
        Bar(_d(6), 126.0, 127.0, 125.0, 126.5),
        Bar(_d(7), 126.5, 127.5, 125.5, 127.0),
        Bar(_d(8), 127.0, 128.0, 126.0, 127.5),
        Bar(_d(9), 127.5, 128.5, 126.5, 128.0),   # baseline holds the remainder to here
    ]
    # The baseline trade: half booked at the 120 target, remainder rides on (no
    # pattern exit). We inject it so the test controls the scale + risk exactly.
    trade = SimpleNamespace(
        direction="LONG", entry_date=_d(1), exit_date=_d(9),
        entry_price=entry, stop_price=stop, r_multiple=3.0,
        scale_date=_d(2), scale_out_pct=50.0, scale_price=120.0,
    )
    monkeypatch.setattr(bts, "_simulate_code", lambda *a, **k: [trade])
    events = {
        key: exit_r
        for key, _dir, exit_r, _held, _entry in _pattern_exit_events(
            bars, "US.TEST", "DAY", _req(), "candle_reversal"
        )
    }
    assert "bearish_engulfing" in events
    close_r = (126.0 - entry) / (entry - stop)   # full-position exit at the close = 2.6R
    scale_r = (120.0 - entry) / (entry - stop)   # the half booked at target = 2.0R
    blended = 0.5 * scale_r + 0.5 * close_r      # only the remaining half exits → 2.3R
    assert events["bearish_engulfing"] == pytest.approx(blended)
    assert events["bearish_engulfing"] < close_r  # the fix: below the full-exit value
