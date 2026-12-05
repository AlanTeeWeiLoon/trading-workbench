"""evaluate_setup() — the Trade Chances staged evaluator.

Uses synthetic bars so the WATCHING → ARMED → TRIGGERED → FAILED lifecycle is
deterministic and independent of the candle cache. The stage is a structural
property (mother/baby → strike → EXE); context validity is separate and covered
by the live-data checks.
"""
from datetime import date, timedelta

from app.services.force_strike_service import Bar, evaluate_setup

MOTHER_I = 11
MDATE = (date(2025, 6, 2) + timedelta(days=MOTHER_I)).isoformat()


def _bar(i: int, o: float, h: float, l: float, c: float) -> Bar:
    return Bar((date(2025, 6, 2) + timedelta(days=i)).isoformat(), o, h, l, c)


def _warmup() -> list[Bar]:
    # Flat bars before the mother (index 0..10); enough for n >= 10.
    return [_bar(i, 95, 96, 94, 95) for i in range(MOTHER_I)]


def _mother() -> Bar:
    return _bar(MOTHER_I, 95, 100, 90, 94)  # range 90–100


def _baby() -> Bar:
    return _bar(MOTHER_I + 1, 95, 98, 92, 96)  # inside the mother range


def _strike() -> Bar:
    return _bar(MOTHER_I + 2, 93, 95, 88, 89)  # low 88 breaks below the mother low


def _exe() -> Bar:
    return _bar(MOTHER_I + 3, 90.5, 99, 88, 98)  # bullish mark-up reclaim into range


def test_watching_coil_no_strike():
    st = evaluate_setup(_warmup() + [_mother(), _baby()], "X", "DAY", {"mother_date": MDATE})
    assert st.stage == "WATCHING"
    assert st.strike_low is None


def test_armed_strike_no_exe():
    bars = _warmup() + [_mother(), _baby(), _strike()]
    st = evaluate_setup(bars, "X", "DAY", {"mother_date": MDATE})
    assert st.stage == "ARMED"
    assert st.strike_low == 88


def test_triggered_full_formation():
    bars = _warmup() + [_mother(), _baby(), _strike(), _exe()]
    st = evaluate_setup(bars, "X", "DAY", {"mother_date": MDATE})
    assert st.stage == "TRIGGERED"
    assert st.match is not None
    assert st.match.close == 98  # entry = EXE close
    assert st.match.strike_low == 88  # stop = false-break low
    # No SMA/force-bottom context in synthetic data → structurally valid but not
    # a tradable signal on its own.
    assert st.match.valid is False


def test_failed_when_return_window_closes():
    # Strike, then several bars that never reclaim into the range.
    tail = [_bar(MOTHER_I + 2 + k, 92, 93, 85, 86) for k in range(5)]
    bars = _warmup() + [_mother(), _baby()] + tail
    st = evaluate_setup(bars, "X", "DAY", {"mother_date": MDATE})
    assert st.stage == "FAILED"


def test_anchor_gone_is_failed():
    # No coil at the claimed mother date → the tracked setup failed.
    rising = [_bar(i, 90 + i, 95 + i, 89 + i, 94 + i) for i in range(15)]
    st = evaluate_setup(rising, "X", "DAY", {"mother_date": MDATE})
    assert st.stage == "FAILED"


def test_none_when_no_coil():
    # Strictly higher highs and lows → no inside bar, so no setup at all.
    rising = [_bar(i, 90 + i, 95 + i, 89 + i, 94 + i) for i in range(15)]
    st = evaluate_setup(rising, "X", "DAY")  # no anchor
    assert st.stage == "NONE"


# ---- after the trigger: which plan level came first (stop 88, 2R target 118) --

def _after(*bars_ohlc):
    base = _warmup() + [_mother(), _baby(), _strike(), _exe()]
    tail = [_bar(MOTHER_I + 4 + k, *ohlc) for k, ohlc in enumerate(bars_ohlc)]
    return evaluate_setup(base + tail, "X", "DAY", {"mother_date": MDATE})


def test_open_trigger_has_no_hit_and_reports_last_close():
    st = _after((98, 104, 97, 103))
    assert st.stage == "TRIGGERED" and st.hit is None
    assert st.bars_since_exe == 1
    assert st.last_close == 103


def test_target_reached_first():
    st = _after((98, 110, 97, 109), (109, 119, 108, 117), (117, 117, 80, 82))
    assert st.match.target == 118
    assert st.hit == "target"
    assert st.hit_date == _bar(MOTHER_I + 5, 0, 0, 0, 0).d
    assert st.stopped_out is True  # the later stop doesn't change who came first


def test_stop_reached_first():
    st = _after((98, 99, 87, 88), (88, 120, 88, 119))
    assert st.hit == "stop" and st.stopped_out is True


def test_bar_touching_both_counts_as_the_stop():
    st = _after((98, 125, 85, 100))
    assert st.hit == "stop"


def test_retire_reason_rules():
    from types import SimpleNamespace

    from app.routers.trade_chances import _retire_reason

    day = SimpleNamespace(timeframe="DAY")
    assert _retire_reason(day, _after((98, 99, 87, 88))) == "stopped"
    assert _retire_reason(day, _after((98, 119, 97, 118))) == "target"
    assert _retire_reason(day, _after((98, 104, 97, 103))) is None
    # 11 quiet bars after the EXE: past the 10-bar entry window
    quiet = [(98, 100, 96, 98)] * 11
    assert _retire_reason(day, _after(*quiet)) == "expired"
    assert _retire_reason(SimpleNamespace(timeframe="WEEK"), _after(*quiet[:4])) is None
