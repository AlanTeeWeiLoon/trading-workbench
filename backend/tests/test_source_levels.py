"""Stated levels: a source's entry / stop / target played as a trade."""
import random

from app.services import source_levels as sl
from app.services.force_strike_service import Bar


def series(*closes, wig=1.0):
    return [Bar(f"2026-01-{k + 1:02d}", c, c + wig, c - wig, c, 1e6) for k, c in enumerate(closes)]


def test_stated_reads_the_first_number_and_falls_back_to_support():
    p = {"entry": "$184.3附近回调中轨", "stop": "$183（中轨）跌破次日开盘尽早卖出", "support": "中轨 ≈$183", "resistance": "200"}
    assert sl.stated(p, "bullish") == {
        "entries": [184.3], "stop": 183.0, "target": 200.0,
        "raw": {"entry": p["entry"], "stop": p["stop"], "support": p["support"], "resistance": "200"},
    }
    # no entry number: a bullish call buys the support
    assert sl.stated({"entry": "回马枪", "support": "150", "stop": "跌破 145"}, "bullish")["entries"] == [150]
    # no stop number, or a neutral call: nothing to score
    assert sl.stated({"entry": "150", "stop": "跌破中轨"}, "bullish") is None
    assert sl.stated({"entry": "150", "stop": "140"}, "neutral") is None


def test_a_moving_average_length_is_not_a_price():
    bars = series(*[100] * 30)
    r = sl.evaluate(bars, "2026-01-01", "bullish", {"entries": [100], "stop": 10, "target": None})
    assert r["o"] == "bad"


def test_a_range_entry_takes_the_number_nearest_the_price_above_the_stop():
    # META at ~726: entry "609-703", stop 656 -> 703 (609 is under the stop)
    closes = [726, 726, 715, 702] + [702] * 70
    r = sl.evaluate(series(*closes, wig=2), "2026-01-01", "bullish", {"entries": [609, 703], "stop": 656, "target": 730})
    assert r["e"] == 703 and not r["m"] and r["fp"] == 702  # opened under the limit


def test_no_usable_entry_buys_the_next_open_with_their_stop():
    # support == stop (64): "强势股可追" -> a market buy at the next open
    closes = [65, 65.2, 66, 67, 70, 72] + [72] * 70
    r = sl.evaluate(series(*closes, wig=0.5), "2026-01-01", "bullish", {"entries": [64], "stop": 64, "target": 70})
    assert r["m"] and r["fp"] == 65.2 and r["fd"] == "2026-01-02" and r["o"] == "target"


def test_dip_buy_fills_then_hits_target():
    # call on day 1 at ~110; a buy limit at 105, stop 100, target 120
    closes = [110, 110, 108, 105, 107, 112, 118, 121] + [121] * 70
    r = sl.evaluate(series(*closes), "2026-01-01", "bullish", {"entries": [105], "stop": 100, "target": 120}, random.Random(1))
    # day 3's low is 107 (no fill); day 4 opens at 105 and fills there
    assert r["fd"] == "2026-01-04" and r["fp"] == 105
    assert r["o"] == "target" and abs(r["r"] - 3.0) < 1e-9  # +15 on a 5 risk


def test_breakout_buy_stop_and_no_fill():
    # price ~100 under a 105 breakout entry: a buy STOP; day 4 gaps open at
    # 106, through the stop order, so it fills at that open
    closes = [100, 100, 103, 106, 99, 98] + [98] * 70
    r = sl.evaluate(series(*closes), "2026-01-01", "bullish", {"entries": [105], "stop": 101, "target": 115}, random.Random(1))
    assert r["fp"] == 106 and r["o"] == "stop" and r["r"] == -1.0
    # never reaches the entry inside the 21-session window
    flat = series(*([100] * 80))
    assert sl.evaluate(flat, "2026-01-01", "bullish", {"entries": [120], "stop": 110, "target": None})["o"] == "nofill"
    # ...but while the window is still open it is only waiting
    assert sl.evaluate(series(*([100] * 10)), "2026-01-01", "bullish", {"entries": [120], "stop": 110, "target": None})["o"] == "waiting"


def test_bearish_mirror_and_bad_stop_side():
    closes = [100, 100, 104, 101, 96, 90, 88] + [88] * 70
    r = sl.evaluate(series(*closes), "2026-01-01", "bearish", {"entries": [103], "stop": 108, "target": 90}, random.Random(1))
    # a sell limit at 103 above the 100 price: day 3 opens at 104, through it
    assert r["fp"] == 104 and r["o"] == "target" and abs(r["r"] - 14 / 4) < 1e-9
    assert sl.evaluate(series(*closes), "2026-01-01", "bearish", {"entries": [103], "stop": 98, "target": 90})["o"] == "bad"


def test_summarize_rates_against_the_baseline():
    recs = [{"o": "target", "r": 2.0, "bt": 1, "bn": 5, "br": -1.0}] * 6 + [{"o": "stop", "r": -1.0, "bt": 1, "bn": 5, "br": -1.0}] * 4 + [{"o": "nofill"}] * 5 + [{"o": "bad"}]
    s = sl.summarize(recs)
    assert s["plans"] == 15 and s["bad"] == 1 and s["decided"] == 10 and s["nofill"] == 5
    assert s["fill_pct"] == 66.7 and s["target_pct"] == 60 and s["base_target_pct"] == 20 and s["edge"] == 40
    assert s["avg_r"] == 0.8 and s["base_avg_r"] == -0.2 and s["enough"]


def test_no_target_named_assumes_2r():
    closes = [100, 100, 101, 104, 106, 107] + [107] * 70
    r = sl.evaluate(series(*closes, wig=0.5), "2026-01-01", "bullish", {"entries": [], "stop": 97, "target": None})
    assert r["t2r"] and r["t"] == 106 and r["o"] == "target" and abs(r["r"] - 2.0) < 1e-9
