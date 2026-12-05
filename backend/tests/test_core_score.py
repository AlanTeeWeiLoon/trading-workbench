from datetime import date

from app.services import core_score as cs


FULL = {
    "code": "US.X", "price": 110.0, "sma50": 100.0, "sma200": 90.0, "rsi": 60.0, "ret_1m": 5.0,
    "tech": {"net": 4, "bulls": 4, "bears": 0, "checks": 6}, "verdict": "READY", "setup_dir": "LONG",
    "rev_yoy": 20.0, "ni_yoy": 25.0, "fcf": 1e9, "rev_beat": (12, 12), "eps_beat": (12, 12), "eps_comparable": True,
    "fair_value": 110.0, "roe": 25.0,
    "calls": [{"source": "a", "stance": "bullish", "weight": 1.0}] * 3,
    "news": {"n": 4, "good": 2, "bad": 0}, "eps_rev_30d": 0.05, "up_after": (6, 8),
}


def lens(out, key):
    return next(l for l in out["lenses"] if l["key"] == key)


def test_points_add_up_to_the_score():
    out = cs.compute(FULL, date(2026, 10, 6))
    for l in out["lenses"]:
        assert abs(50 + sum(i["points"] for i in l["inputs"]) - l["score"]) <= 1
    assert lens(out, "technicals")["score"] == 90  # vote, trend, READY full; RSI and +5% momentum half
    assert out["stance"] == "Bullish"


def test_same_inputs_same_score():
    assert cs.compute(FULL)["lenses"] == cs.compute(dict(FULL))["lenses"]


def test_missing_data_is_left_out_and_no_data_lens():
    out = cs.compute({"code": "US.X", "price": 10.0})
    assert all(l["label"] == "No Data" and l["score"] is None for l in out["lenses"])
    assert out["score"] is None and out["stance"] == "Neutral"


def test_one_input_cannot_decide_a_lens():
    out = cs.compute({"code": "US.X", "up_after": (0, 12)})
    c = lens(out, "catalysts")
    assert c["thin"] and c["score"] == 33  # -1 over a floor of 3 inputs, not 0


def test_short_setup_flips_the_verdict_and_gaps_score_both_ways():
    out = cs.compute({**FULL, "setup_dir": "SHORT"})
    v = next(i for i in lens(out, "technicals")["inputs"] if i["key"] == "verdict")
    assert v["sub"] == -1.0
    rich = cs.compute({"code": "US.X", "price": 130.0, "fair_value": 100.0})
    fv = next(i for i in lens(rich, "fundamentals")["inputs"] if i["key"] == "fv")
    assert fv["sub"] == -1.0 and "above" in fv["value"]


def test_gaap_mismatch_drops_the_eps_record():
    out = cs.compute({**FULL, "eps_comparable": False})
    assert "eps_beats" not in [i["key"] for i in lens(out, "fundamentals")["inputs"]]


def test_mixed_when_lenses_pull_apart():
    lenses = [{"score": 80}, {"score": 30}, {"score": 50}]
    assert cs.stance_for(lenses)[0] == "Mixed"


def test_watch_flags_near_earnings():
    out = cs.compute({**FULL, "next_report": "2026-10-10"}, date(2026, 10, 6))
    assert out["watch"] == ["Earnings in 4 days (2026-10-10)"]
