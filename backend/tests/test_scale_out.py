"""Target scale-out — a partial banked at the target, the rest managed on.

Driven through the real exit engine (`_simulate_code`) with synthetic bars and
a stubbed signal, so the blended P&L / R / % and the exit reason are asserted
exactly as the frontend would see them.
"""
from dataclasses import dataclass

import app.services.backtest_service as bt
from app.schemas import BacktestRequest


@dataclass
class Bar:
    d: str
    o: float
    h: float
    l: float
    c: float


def _bars() -> list[Bar]:
    # Entry at bar 0 close = 100 (R = 10, target 2R = 120). A clean climb that
    # touches the target on bar 2 and keeps running to a 130 close on bar 3.
    return [
        Bar("2026-01-01", 100, 101, 99, 100),
        Bar("2026-01-02", 100, 115, 100, 110),
        Bar("2026-01-03", 115, 125, 115, 124),  # high 125 ≥ target 120
        Bar("2026-01-04", 125, 135, 125, 130),  # last bar → EOD exit at 130
    ]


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


def _stub_signal(monkeypatch, entry=100.0, stop=90.0):
    sig = bt._Sig(
        idx=0, date="2026-01-01", valid=True, long=True,
        entry_mode="close", entry=entry, stop=stop,
    )
    monkeypatch.setattr(bt, "_signals_for", lambda *a, **k: [sig])


def test_full_exit_at_target_is_the_default(monkeypatch):
    _stub_signal(monkeypatch)
    t = bt._simulate_code(_bars(), "US.TEST", "DAY", _req(), "force_strike")[0]
    assert t.exit_reason == "TARGET"
    assert t.r_multiple == 2.0
    assert t.exit_price == 120.0
    assert t.scale_out_pct is None


def test_no_target_lets_the_trade_run(monkeypatch):
    _stub_signal(monkeypatch)
    # 0% at target → target ignored; trail off + breakeven off → runs to EOD 130.
    t = bt._simulate_code(_bars(), "US.TEST", "DAY", _req(target_scale_pct=0), "force_strike")[0]
    assert t.exit_reason == "EOD"
    assert t.exit_price == 130.0
    assert t.r_multiple == 3.0  # (130 - 100) / 10
    assert t.scale_out_pct is None


def test_scale_out_blends_both_legs(monkeypatch):
    _stub_signal(monkeypatch)
    # 50% banked at 120 (+2R), remainder runs to the 130 EOD close (+3R).
    t = bt._simulate_code(_bars(), "US.TEST", "DAY", _req(target_scale_pct=50), "force_strike")[0]
    assert t.exit_reason == "EOD"          # the runner leg ends the trade
    assert t.scale_out_pct == 50
    assert t.scale_price == 120.0
    assert t.scale_date == "2026-01-03"
    # Blended: 0.5·(120−100) + 0.5·(130−100) = 25 per share → 2.5R.
    assert t.r_multiple == 2.5
    assert t.pnl == 250.0                  # qty 10 × 25
    assert t.pnl_pct == 25.0


def test_scale_mode_trail_waits_for_the_partial(monkeypatch):
    """In scale mode a $ trail set to start immediately (activate 0) must NOT
    exit the whole position on a pre-target dip — the scale-out is the trail's
    real activation point, so the trade reaches the target, scales, then the
    runner trails a flat $5 off its peak."""
    _stub_signal(monkeypatch)  # entry 100, stop 90 (R = 10)
    bars = [
        Bar("2026-01-01", 100, 101, 99, 100),
        Bar("2026-01-02", 100, 116, 100, 110),   # peak 116, below the 120 target
        Bar("2026-01-03", 110, 118, 104, 112),   # dip to 104 — a $5 trail off 116
        #   would exit the whole position here at 111 without the fix
        Bar("2026-01-04", 112, 125, 112, 124),   # high 125 ≥ target 120 → scale 50%
        Bar("2026-01-05", 124, 128, 124, 127),   # runner peak 128
        Bar("2026-01-06", 127, 128, 121, 122),   # gives back $5 → trail at 123
    ]
    req = _req(
        target_scale_pct=50,
        trail_mode="dollar",
        trail_dollar=5.0,
        trail_activate_r=0.0,
    )
    t = bt._simulate_code(bars, "US.TEST", "DAY", req, "force_strike")[0]
    assert t.scale_out_pct == 50            # the partial DID happen (survived the dip)
    assert t.scale_price == 120.0
    assert t.exit_reason == "TRAIL"         # the runner exited on the peak give-back
    assert t.exit_price == 123.0            # 128 peak − $5
    # Blended: 0.5·(120−100) + 0.5·(123−100) = 21.5 per share → 2.15R.
    assert t.r_multiple == 2.15
