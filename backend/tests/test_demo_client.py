"""Demo mode: synthetic data is stable, settled, and orders are impossible."""
from __future__ import annotations

import pytest

from app.demo_client import UNIVERSE, DemoClient
from app.moomoo_client import MoomooError


def test_history_is_deterministic_and_well_formed():
    a = DemoClient().history_kline("US.NVDA", "2024-01-01", "2024-12-31")
    b = DemoClient().history_kline("US.NVDA", "2024-01-01", "2024-12-31")
    assert a == b and len(a) > 240
    for bar in a:
        assert bar["low"] <= min(bar["open"], bar["close"]) <= max(bar["open"], bar["close"]) <= bar["high"]
        assert bar["time_key"][:4] == "2024"


def test_every_universe_ticker_has_enough_bars_for_ema200_warmup():
    c = DemoClient()
    for code in UNIVERSE:
        assert len(c.history_kline(code, "2019-01-01", "2099-01-01")) > 1000


def test_orders_and_watchlist_writes_are_refused():
    c = DemoClient()
    for call in (c.place_order, c.modify_order, c.cancel_order, c.modify_watchlist):
        with pytest.raises(MoomooError):
            call("US.AAPL", 1)


def test_unknown_methods_fail_like_moomoo_being_down():
    with pytest.raises(MoomooError):
        DemoClient().analyst_consensus("US.AAPL")


def test_paper_account_adds_up_and_there_is_no_live_account():
    c = DemoClient()
    s = c.account_summary("paper")
    assert s["total_assets"] == pytest.approx(s["cash"] + sum(p["market_val"] for p in c.positions("paper")))
    assert c.real_acc_id is None and c.positions("real") == []


def test_quotes_match_the_last_bar():
    c = DemoClient()
    q = c.quotes(["US.SPY", "US.ZZZZ"])
    assert set(q) == {"US.SPY"}
    assert q["US.SPY"]["last_price"] == c.history_kline("US.SPY", "2019-01-01", "2099-01-01")[-1]["close"]
    assert q["US.SPY"]["trust_valid"] is True
