"""Every past strategy signal on one stock, for the chart's Signals markers.

Runs the SAME detectors the scanners, backtests and Signals tracker use
(Thirty Turn, Bounce, BFB, Force Strike) over the cached bars, so a marker on
the chart is exactly a bar the strategy would have fired on. Cache-only: a
chart toggle must never spend the moomoo history quota."""
from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy.orm import Session

from ..schemas import ChartSignal
from . import bfb_service, bounce_service, force_strike_service, strategy_toggle, thirty_turn_service
from .force_strike_service import Bar, bars_from_rows
from .kline_service import drop_unsettled, read_cached

# Same warm-up the tracker uses, so EMA200 / the 52-week high are converged.
_LOOKBACK_DAYS = {"DAY": 1400, "WEEK": 2600}
STRATEGIES = ("thirty_turn", "bounce", "breakout_from_base", "bullish_force_strike")


def _r(v: float | None) -> float | None:
    return round(v, 4) if v is not None else None


def signals_for(
    bars: list[Bar], code: str, tf: str, strategies=STRATEGIES, bounce_variant: str | None | bool = False
) -> list[ChartSignal]:
    """All signals of the asked strategies across `bars`, oldest first. The
    "bounce" markers follow the ONE Bounce variant switched on (strict Bounce
    enforces the EMA stack; Basic / Aggressive don't) and vanish when all
    three are off. `bounce_variant` overrides the saved switch (tests)."""
    out: list[ChartSignal] = []
    variant = strategy_toggle.active_bounce() if bounce_variant is False else bounce_variant
    if "thirty_turn" in strategies:
        for m, _i in thirty_turn_service.find_all(bars, code, tf):
            out.append(ChartSignal(
                strategy="thirty_turn", date=m.signal_date, direction="LONG",
                entry=_r(m.entry), stop=_r(m.stop), target=_r(m.target), valid=m.valid,
                note=f"Turn-Up Day off EMA30, {m.off_high_pct:g}% under the 52-week high · ATR {m.atr_pct:g}%",
                ema=30,
            ))
    if "bounce" in strategies and variant:
        names = {"PIN": "Pin bar", "TWO_CANDLE": "2-candle", "TRADE_THROUGH": "Trade-through",
                 "RECLAIM": "Reclaim", "NEAR": "Near-EMA"}
        for m, _i in bounce_service.find_all(bars, code, tf, "BOTH", require_stack=variant == "bounce"):
            pat = names.get(m.pattern, m.pattern.replace("_", " ").title())
            out.append(ChartSignal(
                strategy="bounce", date=m.confirm_date, direction=m.direction,
                entry=_r(m.entry), stop=_r(m.stop), target=_r(m.target), valid=m.valid,
                note=f"{pat} off the {m.ema.replace('EMA', '')} EMA · "
                     + ("buy-stop entry over" if m.direction == "LONG" else "sell-stop entry under")
                     + " the confirmation bar",
                ema=int(m.ema.replace("EMA", "")),
            ))
    if "breakout_from_base" in strategies:
        for m, _i in bfb_service.find_all(bars, code, tf):
            out.append(ChartSignal(
                strategy="breakout_from_base", date=m.breakout_date, direction="LONG",
                entry=_r(m.entry), stop=_r(m.stop), target=_r(m.target), valid=m.valid,
                note=f"Breakout over {m.resistance:g} ({m.touches} touches, {m.base_bars}-bar base)",
            ))
    if "bullish_force_strike" in strategies:
        for m, _i in force_strike_service.find_all(bars, code, tf):
            out.append(ChartSignal(
                strategy="bullish_force_strike", date=m.exe_date, direction="LONG",
                entry=_r(m.close), stop=_r(m.strike_low), target=_r(m.target), valid=m.valid,
                note=f"{m.exe_bar.replace('_', ' ').title()} reclaim after a false break of {m.mother_low:g}",
            ))
    out.sort(key=lambda s: s.date)
    return out


def chart_signals(session: Session, code: str, tf: str) -> list[ChartSignal]:
    """Signals over the cached daily bars (resampled for WEEK); settled bars only."""
    start = (date.today() - timedelta(days=_LOOKBACK_DAYS.get(tf, 1400))).isoformat()
    rows = drop_unsettled(read_cached(session, code, start, "K_DAY"))
    return signals_for(bars_from_rows(rows, tf), code, tf)


def setup_match(session: Session, code: str, strategy_id: str, tf: str, signal_date: str | None) -> dict:
    """The full detector match behind one setup (the Signal Summary's), so the
    page can draw it annotated with every rule: {"match" | "bounce" | "bfb" |
    "tt": …}. Picks the signal on `signal_date`; without one (or no match that
    day) the latest. Cache-only, settled bars — the same read as the markers."""
    start = (date.today() - timedelta(days=_LOOKBACK_DAYS.get(tf, 1400))).isoformat()
    bars = bars_from_rows(drop_unsettled(read_cached(session, code, start, "K_DAY")), tf)
    if strategy_id == "bullish_force_strike":
        found = [(m.exe_date, "match", m) for m, _i in force_strike_service.find_all(bars, code, tf)]
    elif strategy_id == "breakout_from_base":
        found = [(m.breakout_date, "bfb", m) for m, _i in bfb_service.find_all(bars, code, tf)]
    elif strategy_id == "thirty_turn":
        found = [(m.signal_date, "tt", m) for m, _i in thirty_turn_service.find_all(bars, code, tf)]
    elif strategy_id.startswith("bounce"):
        found = [
            (m.confirm_date, "bounce", m)
            for m, _i in bounce_service.find_all(bars, code, tf, "BOTH", require_stack=strategy_id == "bounce")
        ]
    else:
        return {}
    if not found:
        return {}
    hit = next((f for f in reversed(found) if f[0] == signal_date), None) if signal_date else None
    d, key, m = hit or found[-1]
    return {key: m.model_dump(), "exact": hit is not None}
