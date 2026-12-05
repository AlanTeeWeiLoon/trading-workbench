"""Thirty Turn detector (Mentor's EMA30 playbook): each setup rule on synthetic bars."""
from app.services import thirty_turn_service as TT
from app.services.force_strike_service import Bar


def _trend(n=220, start=50.0, step=1.0, rng=1.2):
    """A steady uptrend (stack EMA20 > 50 > 150 builds up)."""
    out, p = [], start
    for i in range(n):
        p += step
        out.append(Bar(d=f"2025-{1 + i // 28:02d}-{1 + i % 28:02d}", o=p - 0.2, h=p + rng, l=p - rng, c=p, v=1_000_000))
    return out


def _with_pullback(bars, depth=6, turn=True):
    """Pull back toward EMA30 over `depth` bars, then (optionally) a Turn-Up Day."""
    out = list(bars)
    n = len(out)
    # A short spike to a fresh high first, so the pullback ends 5%+ under it.
    for k in range(3):
        c = out[-1].c * 1.03
        out.append(Bar(d=f"2025-12-{20 + k:02d}", o=c - 1, h=c + 0.5, l=c - 1.5, c=c, v=1_200_000))
    e30 = TT._ema([b.c for b in out], 30)[-1]
    last = out[-1].c
    for k in range(depth):
        c = last - (last - e30 * 0.995) * (k + 1) / depth
        out.append(Bar(d=f"2026-01-{k + 1:02d}", o=c + 0.3, h=c + 0.5, l=c - 0.6, c=c, v=800_000))
    if turn:
        prev = out[-1]
        out.append(Bar(d="2026-01-20", o=prev.c, h=prev.h + 8.5, l=prev.c - 0.2, c=prev.h + 8.0, v=900_000))
    assert len(out) > n
    return out


def test_a_pullback_to_ema30_that_turns_up_fires():
    bars = _with_pullback(_trend())
    m = TT.detect(bars, "US.X", "DAY")
    assert m is not None and m.signal_date == "2026-01-20"
    assert m.close > m.prior_high and m.close > m.ema30
    assert 0.03 <= (m.entry - m.stop) / m.entry <= 0.08 + 1e-9
    assert abs(m.target - (m.entry + 2 * (m.entry - m.stop))) < 1e-3


def test_no_turn_up_day_no_signal():
    assert TT.detect(_with_pullback(_trend(), turn=False), "US.X", "DAY") is None


def test_no_ema30_test_no_signal():
    # A turn-up bar in the middle of a trend, far above EMA30.
    bars = _trend()
    p = bars[-1]
    bars.append(Bar(d="2026-01-20", o=p.c, h=p.h + 2, l=p.c - 0.1, c=p.h + 1.5, v=1e6))
    assert TT.detect(bars, "US.X", "DAY") is None


def test_a_downtrend_never_fires():
    bars = _with_pullback(_trend(step=-0.2, start=120.0))
    assert TT.detect(bars, "US.X", "DAY") is None


def test_valid_means_a_volatile_name():
    calm = TT.detect(_with_pullback(_trend(rng=0.5)), "US.X", "DAY")
    wild = TT.detect(_with_pullback(_trend(rng=9.0)), "US.X", "DAY")
    assert calm is not None and not calm.valid
    assert wild is not None and wild.valid and "VOLATILE" in wild.contexts


def test_one_signal_per_pullback():
    bars = _with_pullback(_trend())
    p = bars[-1]
    bars.append(Bar(d="2026-01-21", o=p.c, h=p.h + 4.5, l=p.c - 0.1, c=p.h + 4.0, v=1e6))
    sigs = [m.signal_date for m, _ in TT.find_all(bars, "US.X", "DAY")]
    assert "2026-01-20" in sigs and "2026-01-21" not in sigs


def test_tracked_signal_fills_at_the_turn_close():
    from app.services import signal_tracker as T

    bars = _with_pullback(_trend())
    st = T.evaluate_plan_setup(bars, "US.X", "DAY", "thirty_turn")
    assert st.stage == "TRIGGERED" and st.plan.entry_mode == "close"
    assert st.plan.fill_date == "2026-01-20" and st.plan.target_r == 2.0


def test_verify_entry_names_the_match_and_the_misses():
    bars = _with_pullback(_trend())
    assert TT.verify_entry(bars, "US.X", "2026-01-20")["status"] == "match"
    # a later day in the same pullback: the strategy fired before he bought
    p = bars[-1]
    for k, d in enumerate(("2026-01-21", "2026-01-22", "2026-01-23")):
        bars.append(Bar(d=d, o=p.c, h=p.c + 1, l=p.c - 1, c=p.c + 0.2 * k, v=1e6))
    early = TT.verify_entry(bars, "US.X", "2026-01-23")
    assert early["status"] == "early" and early["offset"] == -3
    # a plain trend day with no pullback: a miss, with the failed rules listed
    miss = TT.verify_entry(_trend(), "US.X", "2025-07-10")
    assert miss["status"] == "miss" and "Tested EMA30 in 6 bars" in miss["failed"]
