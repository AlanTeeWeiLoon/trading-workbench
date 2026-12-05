"""Technical Signals: the six daily-bar votes and the verdict they add up to."""

import math
from datetime import date, timedelta

from app.services.force_strike_service import Bar
from app.services.tech_signals import analyse, rsi_series


def _bars(closes, vols=None):
    d0 = date(2025, 1, 1)
    out = []
    for i, c in enumerate(closes):
        v = vols[i] if vols else 1_000_000.0
        out.append(Bar((d0 + timedelta(days=i)).isoformat(), c, c * 1.01, c * 0.99, c, v))
    return out


def _wave_trend(n, slope):
    # a trend with a gentle wiggle so the oscillators aren't pinned at 100/0;
    # the fixtures below pick lengths that end on a with-trend swing
    return [100 + slope * i + 1.5 * math.sin(i / 4) for i in range(n)]


def _votes(res):
    return {c["key"]: c["vote"] for c in res["checks"]}


def test_short_history_is_unreadable():
    assert analyse(_bars([100.0] * 59)) is None


def test_steady_uptrend_reads_bullish():
    res = analyse(_bars(_wave_trend(280, 0.4)))
    assert res["checks"][0]["key"] == "trend"
    assert _votes(res)["trend"] == 1
    assert res["tone"] == 1 and res["net"] >= 2
    assert res["verdict"] in ("Bullish", "Strong Bullish")


def test_steady_downtrend_reads_bearish():
    res = analyse(_bars(_wave_trend(276, -0.4)))
    assert _votes(res)["trend"] == -1
    assert res["tone"] == -1
    assert res["verdict"] in ("Bearish", "Strong Bearish")


def test_verdict_thresholds_follow_the_net_count():
    res = analyse(_bars(_wave_trend(280, 0.4)))
    net = sum(c["vote"] for c in res["checks"])
    assert res["net"] == net
    assert res["bulls"] == sum(1 for c in res["checks"] if c["vote"] > 0)
    expected = "Strong Bullish" if net >= 4 else "Bullish" if net >= 2 else "Neutral"
    assert res["verdict"] == expected


def test_rsi_extremes_are_caution_not_votes():
    # straight up every day → RSI 100 → Overbought, counted neutral
    res = analyse(_bars([100 + i for i in range(120)]))
    rsi = next(c for c in res["checks"] if c["key"] == "rsi")
    assert rsi["state"] == "Overbought" and rsi["vote"] == 0
    assert res["rsi"] == 100.0


def test_rsi_matches_wilder_reference():
    closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08,
              45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64]
    r = rsi_series(closes, 14)
    assert r[13] is None
    # Wilder's classic worked example: first RSI ~70.5, later ~66.2
    assert abs(r[14] - 70.46) < 0.1
    assert abs(r[16] - 66.25) < 0.3


def test_heavy_volume_signs_the_day():
    closes = _wave_trend(120, 0.2)
    closes[-1] = closes[-2] * 0.95  # a red day
    vols = [1_000_000.0] * 119 + [2_000_000.0]
    vol = next(c for c in analyse(_bars(closes, vols))["checks"] if c["key"] == "vol")
    assert vol["vote"] == -1 and vol["state"].startswith("2.0")


def test_light_volume_is_neutral():
    vol = next(c for c in analyse(_bars(_wave_trend(120, 0.2)))["checks"] if c["key"] == "vol")
    assert vol["vote"] == 0


def test_spark_carries_the_last_60_bars():
    res = analyse(_bars(_wave_trend(280, 0.4)))
    assert len(res["spark"]) == 60 and len(res["spark_sma"]) == 60
    assert res["spark"][-1] == res["price"]
    assert res["as_of"] == _bars(_wave_trend(280, 0.4))[-1].d


def test_without_200_bars_there_is_no_trend_vote():
    res = analyse(_bars(_wave_trend(150, 0.5)))
    assert "trend" not in _votes(res)
    assert len(res["checks"]) == 5
