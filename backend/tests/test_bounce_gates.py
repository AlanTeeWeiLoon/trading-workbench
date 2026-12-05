"""Bounce market / quality gates (backtest_service._bounce_gate, opt-in)."""
from app.services import backtest_service as bs
from app.services.force_strike_service import Bar


def bars_up(n, v=100.0, last_v=None):
    out = [Bar(f"d{k:04d}", 100 + k, 101 + k, 99 + k, 100.5 + k, v) for k in range(n)]
    if last_v is not None:
        b = out[-1]
        out[-1] = Bar(b.d, b.o, b.h, b.l, b.c, last_v)
    return out


def test_adx_reads_a_clean_trend_high_and_starts_after_warmup():
    a = bs.adx_series(bars_up(60))
    assert a[26] is None and a[27] is not None and a[-1] > 50
    flat = [Bar(f"d{k}", 100, 101 + (k % 2), 99 - (k % 2), 100, 1) for k in range(60)]
    assert bs.adx_series(flat)[-1] < 20


def test_volume_confirm_needs_1_2x_the_20_bar_average():
    assert bs._bounce_gate({"VOLUME_CONFIRM"}, bars_up(30, last_v=130), 29, True, "DAY", {})
    assert not bs._bounce_gate({"VOLUME_CONFIRM"}, bars_up(30, last_v=110), 29, True, "DAY", {})


def test_market_regime_and_rs_use_spy(monkeypatch):
    bars = bars_up(80)  # +79 points from ~100: a big outperformer if SPY is flat
    flat = {b.d: 400.0 for b in bars}
    monkeypatch.setattr(bs, "_spy_context", lambda tf: (flat, {b.d: False for b in bars}))
    assert not bs._bounce_gate({"MARKET_REGIME"}, bars, 79, True, "DAY", {})  # SPY under its EMA: no long
    assert bs._bounce_gate({"MARKET_REGIME"}, bars, 79, False, "DAY", {})  # ...a short is fine
    assert bs._bounce_gate({"RS_LEADER"}, bars, 79, True, "DAY", {})  # a leader
    assert not bs._bounce_gate({"RS_LEADER"}, bars, 79, False, "DAY", {})  # don't short a leader


def test_market_gates_pass_where_spy_has_no_history(monkeypatch):
    monkeypatch.setattr(bs, "_spy_context", lambda tf: ({}, {}))
    assert bs._bounce_gate({"MARKET_REGIME", "RS_LEADER"}, bars_up(80), 79, True, "DAY", {})


def test_adx_gate(monkeypatch):
    assert bs._bounce_gate({"ADX_TREND"}, bars_up(60), 59, True, "DAY", {})
    flat = [Bar(f"d{k}", 100, 101 + (k % 2), 99 - (k % 2), 100, 1) for k in range(60)]
    assert not bs._bounce_gate({"ADX_TREND"}, flat, 59, True, "DAY", {})
