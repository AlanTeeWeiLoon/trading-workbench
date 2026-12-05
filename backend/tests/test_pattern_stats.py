"""Pattern hit-rate study: outcomes are followed bar by bar from the breakout
close, a breakout counts once, and the baseline uses the same geometry."""
import random

from app.services import pattern_stats as ps
from app.services.force_strike_service import Bar

from tests.test_chart_patterns import path


def bars_of(*closes, wiggle=0.0):
    return [Bar(f"2026-01-{k + 1:02d}", c, c * (1 + wiggle), c * (1 - wiggle), c, 1e6) for k, c in enumerate(closes)]


def test_follow_target_stop_expired():
    b = bars_of(100, 101, 105, 111, 99)
    out, n, ret = ps._follow(b, 0, True, 110, 95)
    assert out == "target" and n == 3 and round(ret, 6) == 10
    out, n, ret = ps._follow(bars_of(100, 99, 94, 120), 0, True, 110, 95)
    assert out == "stop" and n == 2 and round(ret, 6) == -5
    # bearish: target below, stop above
    assert ps._follow(bars_of(100, 98, 89), 0, False, 90, 105)[0] == "target"


def test_follow_stop_checked_first_inside_a_bar():
    wide = [Bar("2026-01-01", 100, 100, 100, 100, 1), Bar("2026-01-02", 100, 120, 80, 100, 1)]
    assert ps._follow(wide, 0, True, 110, 95)[0] == "stop"


def test_follow_unscored_when_horizon_runs_past_data(monkeypatch):
    monkeypatch.setattr(ps, "HORIZON", 10)
    assert ps._follow(bars_of(*[100] * 5), 0, True, 110, 90) is None
    assert ps._follow(bars_of(*[100] * 20), 0, True, 110, 90)[0] == "expired"


def test_walk_counts_a_breakout_once_and_draws_baselines(monkeypatch):
    monkeypatch.setattr(ps, "HORIZON", 30)
    # a long flat lead, then the double bottom from test_chart_patterns breaking out and running on
    shape = path((0, 100), (60, 70), (80, 80), (100, 71), (116, 83), (160, 100))
    flat = path((0, 100), (200, 100))[:-1]
    bars = flat + shape
    bars = [Bar(f"d{k:04d}", b.o, b.h, b.l, b.c, b.v) for k, b in enumerate(bars)]
    ev, base, forming = ps.walk(bars, random.Random(1))
    db = [e for e in ev if e["pattern"] == "double_bottom"]
    assert len(db) == 1 and db[0]["out"] == "target"
    assert any(p == "double_bottom" and broke for (p, _), broke in forming.items())
    assert len([b for b in base if b["pattern"] == "double_bottom"]) <= ps.BASE_DRAWS


def test_summarize_edge_is_rate_minus_baseline():
    ev = [{"pattern": "bull_flag", "out": o, "bars": 5, "ret": r} for o, r in [("target", 10), ("target", 10), ("stop", -5), ("expired", 1)]]
    base = [{"pattern": "bull_flag", "out": o, "ret": 0} for o in ["target", "stop", "stop", "stop"]]
    s = ps.summarize(ev, base, [("bull_flag", True), ("bull_flag", False)])["bull_flag"]
    assert s["n"] == 4 and s["target_pct"] == 50 and s["base_target_pct"] == 25 and s["edge"] == 25
    assert s["expired_pct"] == 25 and s["forming_broke_pct"] == 50
