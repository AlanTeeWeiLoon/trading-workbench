"""The stock chart's EMA periods setting is guarded: 1-6 whole numbers, 2-400."""
import pytest
from fastapi import HTTPException

from app.routers.settings import _validate


def test_valid_periods_pass():
    _validate("chart_emas", [18, 30, 50, 100, 150, 200])
    _validate("chart_emas", [9])


@pytest.mark.parametrize("bad", [[], [1], [401], [1, 2, 3, 4, 5, 6, 7], [20.5], ["30"], [True], "30"])
def test_bad_periods_are_rejected(bad):
    with pytest.raises(HTTPException):
        _validate("chart_emas", bad)


def test_sma_periods_use_the_same_guard():
    _validate("chart_smas", [20, 50, 200])
    with pytest.raises(HTTPException):
        _validate("chart_smas", [1])


GOOD = {"bb": {"period": 20, "mult": 2}, "macd": {"fast": 12, "slow": 26, "signal": 9},
        "rsi": {"period": 14}, "stoch": {"k": 14, "smooth": 3, "d": 3}}


def test_indicator_settings_pass_and_fail():
    _validate("chart_indicators", GOOD)
    _validate("chart_indicators", {**GOOD, "bb": {"period": 10, "mult": 2.5}})
    for bad in (
        {**GOOD, "rsi": {"period": 1}},
        {**GOOD, "macd": {"fast": 30, "slow": 26, "signal": 9}},
        {**GOOD, "stoch": {"k": 14}},
        "nope",
    ):
        with pytest.raises(HTTPException):
            _validate("chart_indicators", bad)
