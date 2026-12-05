"""Risk-based position sizing + ATR stop — driven through the real exit engine
with a stubbed signal and synthetic bars."""
from dataclasses import dataclass

import app.services.backtest_service as bt
from app.schemas import BacktestRequest
from app.services.exits import atr_series


@dataclass
class Bar:
    d: str
    o: float
    h: float
    l: float
    c: float


def _req(**kw) -> BacktestRequest:
    base = dict(
        codes=["US.TEST"],
        timeframe="DAY",
        start_date="2026-01-01",
        position_size=1000.0,
        require_context=False,
        target_r=2.0,
        breakeven=False,
        max_hold_bars=40,
        trail_mode="off",
    )
    base.update(kw)
    return BacktestRequest(**base)


def _stub(monkeypatch, idx=0, entry=100.0, stop=90.0):
    sig = bt._Sig(
        idx=idx, date="2026-01-01", valid=True, long=True,
        entry_mode="close", entry=entry, stop=stop,
    )
    monkeypatch.setattr(bt, "_signals_for", lambda *a, **k: [sig])


def test_fixed_risk_full_stop_loses_exactly_risk_dollars(monkeypatch):
    _stub(monkeypatch)  # entry 100, stop 90 → $10/share of risk
    bars = [Bar("2026-01-01", 100, 101, 99, 100), Bar("2026-01-02", 100, 101, 89, 90)]
    t = bt._simulate_code(bars, "US.TEST", "DAY", _req(sizing="risk", risk_dollars=50.0), "force_strike")[0]
    assert t.exit_reason == "STOP"
    assert t.qty == 5.0        # 50 / 10
    assert t.pnl == -50.0      # exactly the fixed risk = -1R
    assert t.r_multiple == -1.0


def test_fixed_risk_target_wins_two_r_in_dollars(monkeypatch):
    _stub(monkeypatch)
    bars = [Bar("2026-01-01", 100, 101, 99, 100), Bar("2026-01-02", 100, 121, 100, 120)]
    t = bt._simulate_code(
        bars, "US.TEST", "DAY", _req(sizing="risk", risk_dollars=50.0, target_r=2.0), "force_strike"
    )[0]
    assert t.exit_reason == "TARGET"
    assert t.pnl == 100.0      # 2R × $50
    assert t.r_multiple == 2.0


def test_notional_sizing_is_unchanged(monkeypatch):
    _stub(monkeypatch)  # entry 100, stop 90
    bars = [Bar("2026-01-01", 100, 101, 99, 100), Bar("2026-01-02", 100, 101, 89, 90)]
    t = bt._simulate_code(bars, "US.TEST", "DAY", _req(position_size=1000.0), "force_strike")[0]
    assert t.qty == 10.0       # 1000 / 100 (unchanged default behaviour)
    assert t.pnl == -100.0     # 10 × -10


def test_atr_stop_replaces_the_strategy_stop(monkeypatch):
    # Enter at bar 4 (ATR warm), constant true range of 2 → ATR(3) = 2, so a
    # 1.5× ATR stop sits at 100 − 3 = 97, regardless of the strategy's stop 90.
    _stub(monkeypatch, idx=4, entry=100.0, stop=90.0)
    bars = [Bar(f"2026-01-{i + 1:02d}", 100 + i, 101 + i, 99 + i, 100 + i) for i in range(9)]
    assert atr_series(bars, 3)[4] == 2.0
    req = _req(stop_source="atr", stop_atr_mult=1.5, stop_atr_period=3, target_r=10.0)
    t = bt._simulate_code(bars, "US.TEST", "DAY", req, "force_strike")[0]
    assert t.stop_price == 97.0


def test_atr_stop_falls_back_when_atr_not_warm(monkeypatch):
    # Entry on bar 0 with a 3-period ATR → ATR is None (warmup) → keep the
    # strategy's own stop (90) rather than skipping the trade.
    _stub(monkeypatch, idx=0, entry=100.0, stop=90.0)
    bars = [Bar(f"2026-01-{i + 1:02d}", 100 + i, 101 + i, 99 + i, 100 + i) for i in range(9)]
    req = _req(stop_source="atr", stop_atr_period=3, target_r=10.0)
    t = bt._simulate_code(bars, "US.TEST", "DAY", req, "force_strike")[0]
    assert t.stop_price == 90.0
