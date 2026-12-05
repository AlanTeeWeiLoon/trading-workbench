"""Pattern edge study: the breakout-bar features, the three entries, R scoring,
and verdicts that need every half of the data to agree."""
import random

from app.services import pattern_edge as pe
from app.services.force_strike_service import Bar

from tests.test_chart_patterns import path


def bar(d, o, h, l, c, v=1e6):
    return Bar(d, o, h, l, c, v)


def test_features_volume_close_location_and_regime():
    bars = [bar(f"2026-01-{k + 1:02d}", 10, 11, 9, 10, 100) for k in range(20)]
    bars.append(bar("2026-01-21", 10, 12, 10, 11.8, 300))  # 3x volume, closes near the high
    f = pe.features(bars, 20, True, {"2026-01-21": True})
    assert f["vol"] == 3.0 and f["loc"] == 0.9 and f["regime"] is True
    # a bearish read of the same bar: closed near the high = weak for a short,
    # and SPY above its 200-day is AGAINST a short
    g = pe.features(bars, 20, False, {"2026-01-21": True})
    assert g["loc"] == 0.1 and g["regime"] is False
    assert pe.features(bars, 20, True, {})["regime"] is None


def test_regime_by_date_needs_200_bars():
    up = [bar(f"d{k:04d}", 0, 0, 0, 100 + k) for k in range(250)]
    r = pe.regime_by_date(up)
    assert "d0198" not in r and r["d0199"] is True and r["d0249"] is True
    down = [bar(f"d{k:04d}", 0, 0, 0, 400 - k) for k in range(250)]
    assert pe.regime_by_date(down)["d0249"] is False


def test_trade_scores_in_r_and_a_limit_fill_can_stop_on_its_own_bar():
    bars = [bar("a", 100, 100, 100, 100), bar("b", 100, 112, 99, 111)]
    out, r = pe._trade(bars, 0, 100, True, 110, 95, first=False)
    assert out == "target" and abs(r - 2.0) < 1e-9  # +10 on a 5 risk
    # filled inside bar b (a limit) and the same bar dips through the stop
    wide = [bar("a", 100, 100, 100, 100), bar("b", 100, 101, 94, 100)]
    assert pe._trade(wide, 1, 100, True, 110, 95, first=True)[0] == "stop"


def test_walk_plays_all_three_entries_once_per_breakout(monkeypatch):
    monkeypatch.setattr(pe, "HORIZON", 30)
    flat = path((0, 100), (200, 100))[:-1]
    shape = path((0, 100), (60, 70), (80, 80), (100, 71), (116, 83), (119, 80.3), (170, 100))
    bars = [Bar(f"d{k:04d}", b.o, b.h, b.l, b.c, b.v) for k, b in enumerate(flat + shape)]
    trades, base = pe.walk(bars, {}, random.Random(1), "US.X")
    db = [t for t in trades if t["pattern"] == "double_bottom"]
    assert sorted(t["var"] for t in db) == ["close", "retest", "tight"]
    assert all(t["code"] == "US.X" and t["regime"] is None for t in db)
    # the dip back to the neckline (80.4) fills the retest limit
    assert next(t for t in db if t["var"] == "retest")["out"] != "nofill"
    assert base and all(b["var"] in pe.VARIANTS for b in base)


def _rows(n, out, r, code_of, date_of, var="close", pattern="bull_flag"):
    return [
        {"pattern": pattern, "var": var, "ev": f"e{out}{k}", "out": out, "r": r, "vol": 2.0, "loc": 0.9,
         "regime": True, "code": code_of(k), "d": date_of(k)}
        for k in range(n)
    ]


def test_verdict_needs_every_half_to_agree():
    codes = [f"US.T{k}" for k in range(400)]
    dates = ["2015-06-01", "2022-06-01"]
    # 60% of trades hit the target; their baselines only 30%
    t = _rows(240, "target", 1.0, lambda k: codes[k], lambda k: dates[k % 2]) + _rows(
        160, "stop", -1.0, lambda k: codes[240 + k], lambda k: dates[k % 2]
    )
    base = []
    for x in t:
        for j in range(10):
            hit = j < 3
            base.append({"ev": x["ev"], "var": "close", "pattern": "bull_flag", "out": "target" if hit else "stop",
                         "r": 1.0 if hit else -1.0, "regime": True})
    s = pe.summarize(t, base)["bull_flag"]["close"]["all"]
    assert s["verdict"] == "edge" and not s["loses_less"]
    # the same overall numbers, but every winner sits in the old half of time
    t2 = _rows(240, "target", 1.0, lambda k: codes[k], lambda k: "2015-06-01") + _rows(
        160, "stop", -1.0, lambda k: codes[240 + k], lambda k: "2022-06-01"
    )
    s2 = pe.summarize(t2, [dict(b, ev=b["ev"]) for b in base])["bull_flag"]["close"]["all"]
    assert s2["verdict"] == "promising"


def test_best_ranks_winners_first_then_edge_over_promising():
    summary = {
        "bear_flag": {"tight": {"all": {"verdict": "edge", "loses_less": True, "avg_r": -0.1, "base_avg_r": -0.3}}},
        "bull_flag": {"retest": {"vol_hi": {"verdict": "promising", "loses_less": False, "avg_r": 0.6, "base_avg_r": 0.3}}},
        "double_top": {"close": {"all": {"verdict": "edge", "loses_less": False, "avg_r": 0.2, "base_avg_r": 0.1}}},
    }
    order = [(c["pattern"], c["verdict"]) for c in pe.best(summary)]
    assert order == [("double_top", "edge"), ("bull_flag", "promising"), ("bear_flag", "edge")]
