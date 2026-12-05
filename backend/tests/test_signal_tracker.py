"""signal_tracker: the order + trade stages of a tracked Bounce / BFB signal.

The detectors themselves are covered by their own tests; here `_signals` is
stubbed with one hand-built signal so the fill rules (the backtest's), the
first-hit scoring and the WATCHING / anchor behaviour are deterministic.
"""

from datetime import date, timedelta

import pytest

from app.services import signal_tracker as st
from app.services.force_strike_service import Bar

D0 = date(2025, 1, 1)
SIG = 69  # signal bar index (bars 0..69 are warmup)


def _bars(tail):
    """70 flat warmup bars at ~100, then `tail` (o, h, l, c) after the signal."""
    warm = [Bar((D0 + timedelta(days=i)).isoformat(), 100, 101, 99, 100) for i in range(SIG + 1)]
    return warm + [
        Bar((D0 + timedelta(days=SIG + 1 + k)).isoformat(), o, h, l, c) for k, (o, h, l, c) in enumerate(tail)
    ]


def _d(k):  # date of the k-th bar after the signal (k=0 is the signal bar)
    return (D0 + timedelta(days=SIG + k)).isoformat()


@pytest.fixture
def signal(monkeypatch):
    """Install one signal at SIG: long buy-stop 102, stop 98 (risk 4)."""
    holder = {}

    def make(long=True, entry=102.0, stop=98.0, mode="stop"):
        s = st._Signal(SIG, long, entry, stop, mode, "Pin bar off the 50 EMA", ["MACD_OK"], True)
        holder["s"] = s
        monkeypatch.setattr(st, "_signals", lambda bars, code, tf, sid: [holder["s"]])
        return s

    return make


def ev(bars, sid="bounce_basic", anchor=None):
    return st.evaluate_plan_setup(bars, "US.X", "DAY", sid, anchor)


def test_stop_order_waits_armed_while_window_open(signal):
    signal()
    s = ev(_bars([(100, 101, 99, 100)]))
    assert s.stage == "ARMED"
    assert s.plan.planned_entry == 102 and s.plan.fill_date is None
    assert "2 more bars" in s.note


def test_stop_order_fills_on_trade_through_and_targets_off_fill(signal):
    signal()
    s = ev(_bars([(100, 103, 99.5, 102.5)]))
    assert s.stage == "TRIGGERED"
    assert s.plan.fill_date == _d(1) and s.plan.entry == 102
    assert s.plan.target == 112  # 2.5R x 4
    assert s.bars_since_exe == 0 and s.hit is None


def test_gap_fills_at_the_open_and_target_moves_with_it(signal):
    signal()
    s = ev(_bars([(104, 105, 103.5, 104.5)]))
    assert s.plan.entry == 104  # paid the gap
    assert s.plan.target == 104 + 2.5 * 6  # risk widened to 6, stop didn't move


def test_gap_past_one_r_stands_aside(signal):
    signal()
    s = ev(_bars([(107, 108, 106, 107)]))
    assert s.stage == "FAILED" and "gapped" in s.note


def test_close_beyond_stop_cancels_the_order(signal):
    signal()
    s = ev(_bars([(99, 99.5, 96, 97)]))
    assert s.stage == "FAILED" and "Cancelled" in s.note


def test_unfilled_after_the_window_fails(signal):
    signal()
    s = ev(_bars([(100, 101, 99, 100)] * 3))
    assert s.stage == "FAILED" and "never filled" in s.note


def test_close_entry_is_triggered_on_the_signal_bar(signal):
    signal(entry=100.0, mode="close")
    s = ev(_bars([]), sid="bounce_aggressive")
    assert s.stage == "TRIGGERED"
    assert s.plan.fill_date == _d(0) and s.bars_since_exe == 0


def test_close_entry_managed_from_next_bar_first_hit(signal):
    signal(entry=100.0, mode="close")  # risk 2 -> target 105
    s = ev(_bars([(100, 106, 99, 105)]), sid="bounce_aggressive")
    assert s.hit == "target" and s.hit_date == _d(1)


def test_bar_touching_both_is_the_stop(signal):
    signal(entry=100.0, mode="close")
    s = ev(_bars([(100, 106, 97, 100)]), sid="bounce_aggressive")
    assert s.hit == "stop" and s.stopped_out


def test_short_mirror(signal):
    signal(long=False, entry=98.0, stop=102.0)  # sell-stop 98, stop 102, risk 4
    s = ev(_bars([(99, 99.5, 97, 97.5), (97, 97.5, 87, 88)]))
    assert s.stage == "TRIGGERED" and s.plan.direction == "SHORT"
    assert s.plan.target == 88  # 98 - 2.5 x 4
    assert s.hit == "target"


def test_bfb_targets_two_r(signal):
    signal()
    s = ev(_bars([(100, 103, 99.5, 102.5)]), sid="breakout_from_base")
    assert s.plan.target_r == 2.0 and s.plan.target == 110


def test_no_recent_signal_is_watching(monkeypatch):
    monkeypatch.setattr(st, "_signals", lambda *a: [])
    s = ev(_bars([(100, 101, 99, 100)]))
    assert s.stage == "WATCHING" and s.plan is None
    assert s.last_close == 100


def test_old_unanchored_signal_is_not_adopted(signal):
    signal()
    s = ev(_bars([(100, 101, 99, 100)] * 10))
    assert s.stage == "WATCHING"


def test_anchor_follows_the_signal_or_fails(signal):
    signal()
    bars = _bars([(100, 103, 99.5, 102.5)] + [(102, 103, 101, 102)] * 10)
    assert ev(bars, anchor=_d(0)).stage == "TRIGGERED"  # old, but anchored
    assert ev(bars, anchor="2024-01-01").stage == "FAILED"


# ---- suggestions (phase 4) ----------------------------------------------------

def _sugg(sid, stage, sig="2025-03-11", direction="LONG", valid=True):
    s = st.SuggestedStrategy(strategy_id=sid, stage=stage, valid=valid, anchor_signal_date=sig)
    return sig, direction, "Pin bar off the 50 EMA", s


def test_suggest_groups_strategies_and_skips_tracked(monkeypatch):
    bars = _bars([(100, 101, 99, 100)])
    monkeypatch.setattr(st, "read_cached", lambda *a: [])
    monkeypatch.setattr(st, "bars_from_rows", lambda rows, tf: bars)
    monkeypatch.setattr(st, "is_stale", lambda d, tf: False)
    monkeypatch.setattr(st, "_fs_suggestion", lambda b, c, tf: None)
    fired = {"bounce_basic": "ARMED", "bounce_aggressive": "TRIGGERED", "bounce": "ARMED"}
    monkeypatch.setattr(
        st, "_plan_suggestion",
        lambda b, c, tf, sid: _sugg(sid, fired[sid]) if sid in fired else None,
    )
    out = st.suggest(None, ["US.A", "US.B"], "DAY", tracked={("US.A", "bounce")})
    a = next(g for g in out if g.code == "US.A")
    assert {x.strategy_id for x in a.strategies} == {"bounce_basic", "bounce_aggressive"}
    assert a.stage == "TRIGGERED"  # the most advanced among the group
    assert len(next(g for g in out if g.code == "US.B").strategies) == 3


def test_suggest_skips_stale_caches(monkeypatch):
    monkeypatch.setattr(st, "read_cached", lambda *a: [])
    monkeypatch.setattr(st, "bars_from_rows", lambda rows, tf: _bars([]))
    monkeypatch.setattr(st, "is_stale", lambda d, tf: True)
    monkeypatch.setattr(st, "_plan_suggestion", lambda *a: _sugg("bounce", "ARMED"))
    assert st.suggest(None, ["US.A"], "DAY", tracked=set()) == []


def test_plan_suggestion_only_fresh_unresolved(signal):
    signal()
    # filled today -> suggested
    assert st._plan_suggestion(_bars([(100, 103, 99.5, 102.5)]), "US.X", "DAY", "bounce_basic")
    # filled 3 bars ago -> past the entry window
    old = _bars([(100, 103, 99.5, 102.5)] + [(102, 103, 101, 102)] * 3)
    assert st._plan_suggestion(old, "US.X", "DAY", "bounce_basic") is None
    # armed -> suggested; failed -> not
    assert st._plan_suggestion(_bars([(100, 101, 99, 100)]), "US.X", "DAY", "bounce_basic")[3].stage == "ARMED"
    assert st._plan_suggestion(_bars([(99, 99.5, 96, 97)]), "US.X", "DAY", "bounce_basic") is None
