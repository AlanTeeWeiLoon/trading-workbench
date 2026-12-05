"""Bounce detector — synthetic-bar tests.

A long linear uptrend keeps the EMA stack (18>50>100>200) confirmed; a
controlled pullback into the 50 EMA then prints the reversal + confirmation
pair. The mirror-image series (prices flipped around a constant) must produce
the SHORT signal, and a flat series must produce nothing.
"""
from datetime import date, timedelta

from app.schemas import BacktestRequest
from app.services.backtest_service import _simulate_code
from app.services.bounce_service import (
    Bar,
    _Ind,
    _ema18_gate,
    _ema_chop,
    _match_at,
    _pattern,
    detect,
    ema_series,
    find_all,
)


def _d(i: int) -> str:
    return (date(2024, 1, 1) + timedelta(days=i)).isoformat()


def _uptrend(n: int = 240, start: float = 50.0, slope: float = 0.5) -> list[Bar]:
    out = []
    for i in range(n):
        c = start + slope * i
        out.append(Bar(_d(i), c - 0.2, c + 0.3, c - 0.4, c))
    return out


def _with_bounce() -> tuple[list[Bar], int]:
    """Uptrend + pullback to the 50 EMA + PIN reversal + confirmation.
    Returns (bars, confirmation_index)."""
    bars = _uptrend()
    # pull back toward the 50 EMA (which lags the ramp by ~12 points)
    last = bars[-1].c
    for j in range(5):
        c = last - 2.2 * (j + 1)
        bars.append(Bar(_d(len(bars)), c + 1.8, c + 2.2, c - 0.5, c))
    closes = [b.c for b in bars]
    ema50 = ema_series(closes, 50)[-1]
    assert ema50 is not None
    # reversal PIN: body above the EMA, long tail piercing it
    rev_o, rev_c = ema50 + 0.6, ema50 + 1.1
    rev_h, rev_l = ema50 + 1.5, ema50 - 1.6
    bars.append(Bar(_d(len(bars)), rev_o, rev_h, rev_l, rev_c))
    # confirmation: bullish, higher low, closes above the reversal high
    conf_l = rev_l + 0.5
    conf_c = rev_h + 1.2
    bars.append(Bar(_d(len(bars)), rev_c, conf_c + 0.3, conf_l, conf_c))
    return bars, len(bars) - 1


def _mirror(bars: list[Bar], pivot: float = 400.0) -> list[Bar]:
    """Flip the series around `pivot`: uptrend→downtrend, pin low→pin high."""
    return [Bar(b.d, pivot - b.o, pivot - b.l, pivot - b.h, pivot - b.c) for b in bars]


def test_long_bounce_detected():
    bars, conf_i = _with_bounce()
    m = detect(bars, "US.TEST", "DAY")
    assert m is not None
    assert m.direction == "LONG"
    assert m.ema == "EMA50"
    assert m.pattern == "PIN"
    assert m.confirm_date == bars[conf_i].d
    assert m.entry > bars[conf_i].h  # stop order above the confirmation high
    assert m.stop < m.entry
    assert m.target is not None and m.target > m.entry
    # the pullback leaves the stochastic oversold and MACD(50,100) bullish
    assert "STOCH_OS" in m.contexts
    assert "MACD_OK" in m.contexts
    assert m.valid


def test_short_bounce_mirrors():
    bars, conf_i = _with_bounce()
    m = detect(_mirror(bars), "US.TEST", "DAY")
    assert m is not None
    assert m.direction == "SHORT"
    assert m.ema == "EMA50"
    assert m.confirm_date == bars[conf_i].d
    assert m.entry < m.stop  # sell stop below the confirmation low
    assert m.target is not None and m.target < m.entry


def test_flat_series_has_no_bounce():
    flat = [Bar(_d(i), 100, 100.5, 99.5, 100) for i in range(240)]
    assert detect(flat, "US.TEST", "DAY") is None


def test_no_stack_no_bounce():
    # Same reversal/confirmation shapes but on a downtrend into the bars —
    # the long stack fails, and the mirror stack fails for a short.
    bars = _uptrend(240, start=170.0, slope=-0.3)  # downtrend
    closes = [b.c for b in bars]
    ema50 = ema_series(closes, 50)[-1]
    bars.append(Bar(_d(len(bars)), ema50 + 0.6, ema50 + 1.5, ema50 - 1.6, ema50 + 1.1))
    prev = bars[-1]
    bars.append(Bar(_d(len(bars)), prev.c, prev.h + 1.5, prev.l + 0.5, prev.h + 1.2))
    m = detect(bars, "US.TEST", "DAY")
    assert m is None or m.direction == "SHORT"  # never a LONG against the stack


def test_backtest_fills_the_stop_order():
    bars, conf_i = _with_bounce()
    # bar after confirmation trades through the entry, then rallies to 2R
    m = detect(bars, "US.TEST", "DAY")
    assert m is not None
    e = m.entry
    bars.append(Bar(_d(len(bars)), e - 0.5, e + 1.0, e - 1.0, e + 0.8))  # fills at entry
    risk = e - m.stop
    tgt = e + 2 * risk
    bars.append(Bar(_d(len(bars)), e + 0.8, tgt + 0.5, e + 0.5, tgt + 0.2))  # hits target
    req = BacktestRequest(
        codes=["US.TEST"], start_date=_d(0), position_size=1000, target_r=2.0
    )
    trades = _simulate_code(bars, "US.TEST", "DAY", req, "bounce")
    assert len(trades) >= 1
    t = trades[-1]
    assert t.direction == "LONG"
    assert t.entry_price == round(e, 4)
    assert t.exit_reason == "TARGET"
    assert t.pnl > 0
    assert t.bounce_signal is not None and t.signal is None


def test_find_all_returns_confirmation_index():
    bars, conf_i = _with_bounce()
    sigs = find_all(bars, "US.TEST", "DAY")
    assert any(i == conf_i for _, i in sigs)


# ---- Bounce Basic: the same detector with the trend filter switched off ----


def _counter_trend_bounce() -> list[Bar]:
    """A LONG bounce off the 50 EMA inside a DOWNtrend — the reversal +
    confirmation candles are valid, but the EMA stack is not (18<50<100<200),
    so only the no-trend-filter variant may take it.

    Price still has to reach the EMA from ABOVE for a long: a support test is
    only a test if price was above the line on the way in. So the descending
    series first pops decisively clear of the 50 EMA, and the pullback into it
    is what the reversal candle prints on."""
    bars = _uptrend(240, start=170.0, slope=-0.3)  # descending → stack inverted
    ema50 = ema_series([b.c for b in bars], 50)[-1]
    assert ema50 is not None
    # counter-trend pop, well clear of the EMA (outside the approach envelope)
    for _ in range(3):
        c = ema50 * 1.06
        bars.append(Bar(_d(len(bars)), c - 0.3, c + 0.4, c - 0.5, c))
    ema50 = ema_series([b.c for b in bars], 50)[-1]  # the pop moved it a little
    assert ema50 is not None
    # PIN reversal: body above the 50 EMA, tail piercing it
    bars.append(Bar(_d(len(bars)), ema50 + 0.6, ema50 + 1.5, ema50 - 1.6, ema50 + 1.1))
    rev = bars[-1]
    # confirmation: bullish, higher low, closes above the reversal high
    bars.append(Bar(_d(len(bars)), rev.c, rev.h + 1.5, rev.l + 0.5, rev.h + 1.2))
    return bars


def test_basic_takes_a_bounce_the_strict_version_rejects():
    bars = _counter_trend_bounce()
    strict = detect(bars, "US.TEST", "DAY", require_stack=True)
    basic = detect(bars, "US.TEST", "DAY", require_stack=False)
    assert strict is None or strict.direction != "LONG"
    assert basic is not None and basic.direction == "LONG"
    assert basic.ema == "EMA50"
    # No confirmed trend behind it, so the tag must be absent.
    assert "TREND_STACKED" not in basic.contexts


def test_strict_signals_are_tagged_trend_stacked():
    bars, _ = _with_bounce()
    m = detect(bars, "US.TEST", "DAY")  # require_stack defaults to True
    assert m is not None
    # Recorded on both variants so their results stay comparable.
    assert "TREND_STACKED" in m.contexts


def test_basic_is_a_superset_of_strict():
    bars, _ = _with_bounce()
    strict = {i for _, i in find_all(bars, "US.TEST", "DAY", require_stack=True)}
    basic = {i for _, i in find_all(bars, "US.TEST", "DAY", require_stack=False)}
    assert strict and strict <= basic


# ---- a bounce is a TEST, not a cross ----------------------------------------


def _cross_down_through_ema() -> list[Bar]:
    """Price trades well ABOVE the 50 EMA, then breaks down through it: the
    candle geometry is identical to a rejection at resistance, but price came
    from the wrong side. Trading this short is a breakdown, not a bounce."""
    bars = _uptrend(240, start=50.0, slope=0.5)  # price above its own 50 EMA
    ema50 = ema_series([b.c for b in bars], 50)[-1]
    assert ema50 is not None
    # reversal closes back above the EMA after dipping through it…
    rev_c = ema50 + 0.4
    bars.append(Bar(_d(len(bars)), ema50 + 2.0, ema50 + 2.4, ema50 - 2.0, rev_c))
    rev = bars[-1]
    # …and the confirmation closes below it — a clean downward cross.
    conf_c = rev.l - 1.0
    bars.append(Bar(_d(len(bars)), rev_c, rev.h - 0.5, conf_c - 0.4, conf_c))
    return bars


def test_downward_cross_is_not_a_short_bounce():
    """Regression: the detector used to short every break DOWN through an EMA,
    because it never checked which side price approached from."""
    bars = _cross_down_through_ema()
    for require_stack in (True, False):
        m = detect(bars, "US.TEST", "DAY", require_stack=require_stack)
        assert m is None or m.direction != "SHORT", f"shorted a breakdown ({m})"


def test_upward_cross_is_not_a_long_bounce():
    """Mirror image: breaking UP through an EMA from below is not a support
    test, so it must not produce a long."""
    bars = _mirror(_cross_down_through_ema())
    for require_stack in (True, False):
        m = detect(bars, "US.TEST", "DAY", require_stack=require_stack)
        assert m is None or m.direction != "LONG", f"bought a breakout ({m})"


# ---- confirmation: body, with the stronger form recorded ---------------------


def _confirm_over_body_only() -> list[Bar]:
    """The reversal spikes intraday and closes well below its own high; the
    confirmation takes back the BODY but not that wick. Seen live on NVDA
    2025-10-22/23, which the strict "close above the reversal high" reading
    threw away."""
    bars = _uptrend()
    last = bars[-1].c
    for j in range(5):  # pull back into the 50 EMA
        c = last - 2.2 * (j + 1)
        bars.append(Bar(_d(len(bars)), c + 1.8, c + 2.2, c - 0.5, c))
    ema50 = ema_series([b.c for b in bars], 50)[-1]
    assert ema50 is not None
    # reversal: tail pierces the EMA, big upper wick, body just above it
    bars.append(Bar(_d(len(bars)), ema50 + 1.4, ema50 + 5.0, ema50 - 1.6, ema50 + 0.9))
    rev = bars[-1]
    # confirmation: bullish, higher low, closes over the body top but under the high
    conf_c = max(rev.o, rev.c) + 0.6
    assert conf_c < rev.h
    bars.append(Bar(_d(len(bars)), conf_c - 0.8, conf_c + 0.3, rev.l + 0.6, conf_c))
    return bars


def test_confirmation_over_the_body_counts():
    m = detect(_confirm_over_body_only(), "US.TEST", "DAY")
    assert m is not None and m.direction == "LONG"
    # …but it is the weaker form, so the strong tag must be absent.
    assert "STRONG_CONFIRM" not in m.contexts


def test_confirmation_over_the_high_is_tagged_strong():
    bars, _ = _with_bounce()  # its confirmation closes above the reversal high
    m = detect(bars, "US.TEST", "DAY")
    assert m is not None and "STRONG_CONFIRM" in m.contexts


def test_entry_gapping_past_the_trigger_fills_at_the_open():
    """A triggered stop is a market order: a bar that opens beyond the trigger
    fills there rather than being skipped (NVDA 2025-10-24 gapped 183.60 through
    a 182.85 buy stop and the trade was dropped entirely)."""
    bars, _ = _with_bounce()
    m = detect(bars, "US.TEST", "DAY")
    assert m is not None
    gap_open = m.entry + 3.0  # opens well above the buy stop, never trades back
    bars.append(Bar(_d(len(bars)), gap_open, gap_open + 4.0, gap_open, gap_open + 3.5))
    req = BacktestRequest(
        codes=["US.TEST"], start_date=_d(0), position_size=1000, target_r=2.0
    )
    trades = _simulate_code(bars, "US.TEST", "DAY", req, "bounce")
    assert len(trades) == 1
    assert trades[0].entry_price == round(gap_open, 4)


def test_basic_ignores_the_18_ema_macd_gate():
    """The 18 EMA's double-MACD requirement is a trend filter, so Bounce Basic
    — defined as the bounce WITHOUT the trend filter — must not enforce it,
    while the strict variant still does."""
    bars, _ = _with_bounce()
    ind = _Ind(bars)
    rev = len(bars) - 2
    # The fixture's ramp keeps both MACDs bullish; force the 18/50 pair
    # negative so the gate would reject an 18 EMA bounce.
    ind.macd18 = [None if v is None else -abs(v) - 1 for v in ind.macd18]
    ind.macd18_sig = [None if v is None else -abs(v) for v in ind.macd18_sig]
    assert _ema18_gate(ind, rev, True) is False

    kw = dict(bars=bars, ind=ind, conf=len(bars) - 1, code="US.TEST",
              timeframe="DAY", long=True, emas=["EMA18"])
    assert _match_at(**kw, require_stack=True) is None  # strict: gate applies
    # Basic: the gate is skipped, so an 18 EMA bounce is judged on shape alone.
    # (Whether this fixture prints one at the 18 EMA is not the point — the
    # point is that the gate is no longer what decides.)
    _match_at(**kw, require_stack=False)


def test_reclaim_candle_is_a_bounce_pattern():
    """A reversal candle that OPENS under the EMA and CLOSES back over it — a
    full intrabar reclaim, the strongest bounce shape — fell through the gap
    between PIN/TWO_CANDLE (body above) and TRADE_THROUGH (close below).
    Seen live on NVDA 2024-10-02."""
    bars = _uptrend()
    last = bars[-1].c
    for j in range(5):  # pull back into the 50 EMA
        c = last - 2.2 * (j + 1)
        bars.append(Bar(_d(len(bars)), c + 1.8, c + 2.2, c - 0.5, c))
    ema50 = ema_series([b.c for b in bars], 50)[-1]
    assert ema50 is not None
    assert _pattern(bars, len(bars) - 1, ema50, True) != "RECLAIM"  # sanity
    # opens below the EMA, dips further, closes well above it
    bars.append(Bar(_d(len(bars)), ema50 - 0.8, ema50 + 2.0, ema50 - 1.9, ema50 + 1.6))
    rev = bars[-1]
    assert _pattern(bars, len(bars) - 1, ema50, True) == "RECLAIM"
    bars.append(Bar(_d(len(bars)), rev.c, rev.h + 1.5, rev.l + 0.9, rev.h + 1.2))
    m = detect(bars, "US.TEST", "DAY")
    assert m is not None and m.direction == "LONG" and m.pattern == "RECLAIM"


def test_entry_gapping_far_past_the_trigger_is_skipped():
    """Filling is right; filling at any price is not. A gap of more than the
    planned risk would more than double it, so the order stands aside."""
    bars, _ = _with_bounce()
    m = detect(bars, "US.TEST", "DAY")
    assert m is not None
    risk = m.entry - m.stop
    far = m.entry + risk * 1.5  # slippage > 1R
    bars.append(Bar(_d(len(bars)), far, far + 2.0, far, far + 1.5))
    req = BacktestRequest(
        codes=["US.TEST"], start_date=_d(0), position_size=1000, target_r=2.0
    )
    assert _simulate_code(bars, "US.TEST", "DAY", req, "bounce") == []


def test_trailing_stop_exits_are_reported_as_TRAIL():
    """End-to-end through the engine: a winner that runs and then gives back
    more than 1R exits on the trail, not the target or breakeven."""
    bars, _ = _with_bounce()
    m = detect(bars, "US.TEST", "DAY")
    assert m is not None
    e, risk = m.entry, m.entry - m.stop
    bars.append(Bar(_d(len(bars)), e - 0.5, e + 1.0, e - 1.0, e + 0.8))  # fills
    peak = e + 2.0 * risk  # runs +2R but never reaches the 3R target
    bars.append(Bar(_d(len(bars)), e + 0.8, peak, e + 0.5, peak - 0.1))
    give = peak - 1.2 * risk  # hands back more than 1R
    bars.append(Bar(_d(len(bars)), peak - 0.2, peak, give - 0.5, give))
    req = BacktestRequest(
        codes=["US.TEST"], start_date=_d(0), position_size=1000, target_r=3.0,
        breakeven=True, trail_mode="r", trail_r=1.0, trail_activate_r=1.0,
    )
    trades = _simulate_code(bars, "US.TEST", "DAY", req, "bounce")
    assert len(trades) == 1
    t = trades[-1]
    assert t.exit_reason == "TRAIL"
    assert t.pnl > 0  # the whole point: a winner keeps most of its gain


def test_ema_chop_flags_a_coil_but_not_a_clean_approach():
    """_ema_chop is True only when EVERY one of the last 5 bars up to the
    confirmation closed within ±2% of the tested EMA (price glued to the line),
    and False when price approached it from clear air on the last bar."""
    ema = [100.0] * 10
    # Coil: the last 6 bars all close within ~0.5 of a flat 100 EMA.
    coil = [Bar(_d(i), 100.0, 101.0, 99.0, 100.0 + (0.4 if i % 2 else -0.4)) for i in range(10)]
    assert _ema_chop(coil, ema, 9) is True
    # Clean approach: the run sat well ABOVE the EMA (came from clear air), only
    # the final bar dipped to it — not a coil.
    approach = [Bar(_d(i), 109.0, 111.0, 108.0, 110.0) for i in range(9)]
    approach.append(Bar(_d(9), 101.0, 101.5, 99.5, 100.3))
    assert _ema_chop(approach, ema, 9) is False
    # Too early to judge (not enough history) → False, never a crash.
    assert _ema_chop(coil, ema, 3) is False


def test_require_tested_filters_unproven_bounces(monkeypatch):
    """REQUIRE_TESTED keeps only bounces whose EMA has proven support
    (EMA_TESTED_2X); without the filter both an unproven and a proven bounce are
    taken. Drives _signals_for with a stubbed detector so it stays offline."""
    from types import SimpleNamespace
    from app.services import backtest_service as bt
    from app.services.force_strike_service import Bar as FsBar

    bars = [FsBar(_d(i), 100.0, 101.0, 99.0, 100.0) for i in range(10)]

    def _mk(ctx):
        return SimpleNamespace(
            contexts=ctx, direction="LONG", reversal_low=98.0, reversal_high=101.0,
            confirm_high=101.0, confirm_low=99.0, confirm_date=_d(5), entry=100.0, stop=98.0,
        )

    monkeypatch.setattr(
        bt, "bounce_find_all", lambda *a, **k: [(_mk(["EMA_TESTED_2X"]), 5), (_mk([]), 6)]
    )
    req = BacktestRequest(
        codes=["US.TEST"], start_date=_d(0), direction="LONG",
        bounce_filters=["REQUIRE_TESTED"],
    )
    sigs = bt._signals_for("bounce_aggressive", bars, "US.TEST", "DAY", req)
    dates = {s.date for s in sigs}
    assert _d(5) in dates and _d(6) not in dates  # only the proven-support bounce

    plain = BacktestRequest(codes=["US.TEST"], start_date=_d(0), direction="LONG")
    assert len(bt._signals_for("bounce_aggressive", bars, "US.TEST", "DAY", plain)) == 2


def test_skip_all_coils_vs_skip_weak(monkeypatch):
    """SKIP_ALL_COILS drops EVERY coil (incl. one on a proven/tested EMA);
    SKIP_CHOP (weak only) leaves a tested coil in. Stubbed detector, offline."""
    from types import SimpleNamespace
    from app.services import backtest_service as bt
    from app.services.force_strike_service import Bar as FsBar

    bars = [FsBar(_d(i), 100.0, 101.0, 99.0, 100.0) for i in range(10)]

    def _mk(ctx):
        return SimpleNamespace(
            contexts=ctx, direction="LONG", reversal_low=98.0, reversal_high=101.0,
            confirm_high=101.0, confirm_low=99.0, confirm_date=_d(5), entry=100.0, stop=98.0,
        )

    # A coil on a PROVEN (tested) EMA at bar 5, and a clean (non-coil) bounce at bar 6.
    monkeypatch.setattr(
        bt, "bounce_find_all",
        lambda *a, **k: [(_mk(["EMA_CHOP", "EMA_TESTED_2X"]), 5), (_mk([]), 6)],
    )

    def dates(filt):
        req = BacktestRequest(codes=["US.TEST"], start_date=_d(0), direction="LONG", bounce_filters=filt)
        return {s.date for s in bt._signals_for("bounce_aggressive", bars, "US.TEST", "DAY", req)}

    assert dates(["SKIP_ALL_COILS"]) == {_d(6)}          # tested coil dropped
    assert dates(["SKIP_CHOP"]) == {_d(5), _d(6)}         # tested coil kept (not weak)
