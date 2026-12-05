"""Trailing-stop exits — the engine is strategy-agnostic, so it is tested that
way: synthetic bars, an entry, and assertions about where the stop ends up."""
from dataclasses import dataclass

import pytest

from app.schemas import BacktestRequest
from app.services.exits import TrailConfig, Trailer, atr_series


@dataclass
class B:
    o: float
    h: float
    l: float
    c: float


def ramp(n: int, start: float = 100.0, step: float = 1.0) -> list[B]:
    return [B(start + step * i, start + step * i + 0.5, start + step * i - 0.5,
              start + step * i) for i in range(n)]


def run(cfg: TrailConfig, bars, long=True, entry_i=0, entry=100.0, risk=2.0):
    """Drive the trailer over every bar; return the final stop."""
    tr = Trailer(cfg, bars, long, entry_i, entry, risk)
    stop = None
    for k in range(entry_i, len(bars)):
        stop = tr.update(k)
    return stop


def test_off_never_produces_a_stop():
    assert run(TrailConfig(), ramp(30)) is None


def test_atr_is_wilder_and_warms_up():
    bars = ramp(30)
    a = atr_series(bars, 14)
    assert a[:13] == [None] * 13
    assert a[13] is not None and a[13] > 0


def test_r_mode_gives_back_exactly_one_r():
    bars = ramp(20, 100.0, 1.0)  # closes 100…119, best 119.5 (high)
    stop = run(TrailConfig(mode="r", r_mult=1.0, activate_r=1.0), bars, risk=2.0)
    assert stop == pytest.approx(bars[-1].h - 2.0)


def test_trail_never_loosens():
    up = ramp(20, 100.0, 1.0)
    # then a sharp pullback: the stop must hold where it was, not follow down
    bars = up + [B(119, 119, 110, 110), B(110, 111, 105, 106)]
    cfg = TrailConfig(mode="r", r_mult=1.0, activate_r=1.0)
    tr = Trailer(cfg, bars, True, 0, 100.0, 2.0)
    peak = None
    for k in range(len(bars)):
        s = tr.update(k)
        if s is not None:
            if peak is not None:
                assert s >= peak  # monotonic for a long
            peak = s
    assert peak is not None


def test_activate_r_holds_the_trail_off_until_in_profit():
    bars = ramp(20, 100.0, 0.05)  # barely moves: never reaches +1R (risk 2.0)
    assert run(TrailConfig(mode="r", activate_r=1.0), bars, risk=2.0) is None
    # …and with activation switched off it engages immediately.
    assert run(TrailConfig(mode="r", activate_r=0.0), bars, risk=2.0) is not None


def test_short_mirrors():
    bars = [B(100 - i, 100 - i + 0.5, 100 - i - 0.5, 100 - i) for i in range(20)]
    stop = run(TrailConfig(mode="r", r_mult=1.0, activate_r=1.0), bars,
               long=False, entry=100.0, risk=2.0)
    assert stop == pytest.approx(bars[-1].l + 2.0)


def test_percent_mode_scales_with_price_not_risk():
    bars = ramp(20, 100.0, 1.0)
    stop = run(TrailConfig(mode="percent", percent=10.0, activate_r=1.0), bars)
    assert stop == pytest.approx(bars[-1].h * 0.9)


def test_on_close_ignores_the_spike_high():
    bars = ramp(15, 100.0, 1.0)
    bars.append(B(114, 140, 113, 115))  # huge upper wick, closes near the body
    intrabar = run(TrailConfig(mode="r", activate_r=1.0), bars)
    on_close = run(TrailConfig(mode="r", activate_r=1.0, on_close=True), bars)
    assert intrabar > on_close  # the wick ratchets the intrabar trail higher


def test_request_maps_onto_the_engine_config():
    req = BacktestRequest(
        codes=["US.TEST"], start_date="2024-01-01",
        trail_mode="atr", trail_atr_mult=2.5, trail_atr_period=14,
        trail_activate_r=0.5, trail_on_close=True,
    )
    cfg = req.trail_config()
    assert (cfg.mode, cfg.atr_mult, cfg.atr_period) == ("atr", 2.5, 14)
    assert cfg.activate_r == 0.5 and cfg.on_close is True
    assert TrailConfig().on is False and cfg.on is True
