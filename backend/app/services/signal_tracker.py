"""Staged tracking for the "plan" strategies on the Signals page.

Force Strike has its own staged evaluator (force_strike_service.evaluate_setup)
because its stages exist BEFORE the formation completes (coil -> strike -> EXE).
The Bounce family and BFB are different: their detectors report a COMPLETED
signal bar (the confirmation candle / the breakout candle) together with an
entry plan, so what is left to track is the order and the trade:

  WATCHING  no recent signal on this ticker yet; every verify looks again
  ARMED     signal printed; a stop order at `entry` waits to be filled
            (Bounce / Bounce Basic / BFB enter on a break of the signal bar)
  TRIGGERED filled. Bounce Aggressive fills at the signal close, so it goes
            straight here. Then: which of stop / target came first (`hit`)
  FAILED    the order was cancelled (a close beyond the stop, or a gap more
            than 1R past the trigger) or never filled inside the entry window,
            or the anchored signal no longer qualifies

The fill rules are the backtest's (backtest_service._ENTRY_WINDOW, the gap-fill
and the 1R gap cap), so a tracked signal behaves like a backtested one. The
target is the strategy's default R multiple off the ACTUAL fill: 2.5R for the
Bounce family, 2R for BFB.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy.orm import Session

from ..moomoo_client import MoomooError
from ..schemas import BfbMatch, BounceMatch, SetupState, SetupSuggestion, SignalPlan, SuggestedStrategy
from . import bfb_service, bounce_service, strategy_toggle, thirty_turn_service
from .force_strike_service import Bar, bars_from_rows, is_stale
from .kline_service import drop_unsettled, get_candles, read_cached
from .signal_outcome import score

log = logging.getLogger("signal_tracker")

PLAN_STRATEGIES = ("bounce", "bounce_basic", "bounce_aggressive", "breakout_from_base", "thirty_turn")

STRATEGY_LABEL = {
    "bullish_force_strike": "Force Strike",
    "bounce": "Bounce",
    "bounce_basic": "Bounce Basic",
    "bounce_aggressive": "Bounce Aggressive",
    "breakout_from_base": "BFB",
    "thirty_turn": "Thirty Turn",
}

# Mirrors backtest_service: bars a stop order may wait for a fill, and how far
# past the trigger (in planned R) a gap may fill before we stand aside.
ENTRY_WINDOW = 3
MAX_GAP_R = 1.0
# Thirty Turn's measured exit has no fixed target (a 1R closes-only trail);
# 2R is its first target, the level a tracked signal reports as "hit".
TARGET_R = {"breakout_from_base": 2.0, "thirty_turn": 2.0}  # everything else: 2.5R
# A target at or below zero means the R-multiple plan is impossible as drawn
# (CRWV weekly Bounce Aggressive 2026-10-16: entry 61.39 after a -25% week,
# stop 93.26 = 52% away, 2.5R target -18.29). A wide stop on its own is NOT a
# flag: measured (bounce_aggressive, 30 large caps, 2022-26, SKIP_WIDE_STOP)
# skipping stops over 2 ATR cut weekly longs from +0.25R to +0.19R a trade.


def plan_problem(entry: float, stop: float, target: float | None) -> str | None:
    """Why a plan can't be traded as drawn, or None when it can."""
    risk = abs(entry - stop)
    if target is not None and target <= 0:
        return f"Plan not workable — its target ({target:,.2f}) is below zero: the stop is {risk / entry * 100:.0f}% away"
    return None
# How recent a signal must be for an un-anchored add to adopt it.
RECENT_BARS = {"breakout_from_base": bfb_service.RECENT_BARS, "thirty_turn": thirty_turn_service.RECENT_BARS}  # else bounce's
_LOOKBACK_DAYS = {"DAY": 1400, "WEEK": 2600}


@dataclass
class _Signal:
    idx: int
    long: bool
    entry: float
    stop: float
    mode: str  # 'stop' | 'close'
    label: str
    contexts: list[str]
    valid: bool
    bounce: BounceMatch | None = None
    bfb: BfbMatch | None = None


def _signals(bars: list[Bar], code: str, tf: str, sid: str) -> list[_Signal]:
    """Every signal of strategy `sid` across the bars, oldest first."""
    out: list[_Signal] = []
    if sid == "thirty_turn":
        # Entered at the Turn-Up Day close, so it fills on the signal bar.
        for m, i in thirty_turn_service.find_all(bars, code, tf):
            out.append(_Signal(
                i, True, m.entry, m.stop, "close",
                f"Turn-Up Day off EMA30 ({m.off_high_pct:g}% under the high)",
                m.contexts, m.valid,
            ))
        return out
    if sid == "breakout_from_base":
        for m, i in bfb_service.find_all(bars, code, tf):
            out.append(_Signal(
                i, True, m.entry, m.stop, "stop",
                f"Breakout over {m.resistance:g} ({m.touches} touches, {m.base_bars}-bar base)",
                m.contexts, m.valid, bfb=m,
            ))
        return out
    pattern = {"PIN": "Pin bar", "TWO_CANDLE": "2-candle", "TRADE_THROUGH": "Trade-through",
               "RECLAIM": "Reclaim", "NEAR": "Near-EMA"}
    for m, i in bounce_service.find_all(bars, code, tf, "BOTH", require_stack=sid == "bounce"):
        long = m.direction == "LONG"
        if sid == "bounce_aggressive":
            entry = bars[i].c
            stop = (m.reversal_low - bounce_service._TICK_OFF) if long else (
                m.reversal_high + bounce_service._TICK_OFF
            )
            mode = "close"
        else:
            entry, stop, mode = m.entry, m.stop, "stop"
        pat = pattern.get(m.pattern, m.pattern.replace("_", " ").title())
        out.append(_Signal(
            i, long, entry, stop, mode,
            f"{pat} off the {m.ema.replace('EMA', '')} EMA",
            m.contexts, m.valid, bounce=m,
        ))
    return out


def _fill(bars: list[Bar], s: _Signal) -> tuple[int | None, float | None, str | None]:
    """(fill index, fill price, why-not) for the signal's entry order. A None
    index with no reason means the window is still open (ARMED)."""
    if s.mode == "close":
        return s.idx, s.entry, None
    n = len(bars)
    risk = abs(s.entry - s.stop)
    last = s.idx + ENTRY_WINDOW
    for k in range(s.idx + 1, min(last, n - 1) + 1):
        b = bars[k]
        if (s.long and b.c < s.stop) or (not s.long and b.c > s.stop):
            return None, None, f"Cancelled {b.d}: closed beyond the stop before the entry filled."
        gapped = (b.o >= s.entry) if s.long else (b.o <= s.entry)
        if gapped:
            slip = (b.o - s.entry) if s.long else (s.entry - b.o)
            if slip > MAX_GAP_R * risk:
                return None, None, f"Stood aside {b.d}: gapped more than 1R past the entry."
            return k, b.o, None
        if b.l <= s.entry <= b.h:
            return k, s.entry, None
    if last <= n - 1:
        return None, None, f"Entry never filled within {ENTRY_WINDOW} bars."
    return None, None, None


def _plan(sid: str, s: _Signal, bars: list[Bar], fill_i: int | None, fill_px: float | None) -> SignalPlan:
    entry = fill_px if fill_px is not None else s.entry
    risk = abs(entry - s.stop)
    r = TARGET_R.get(sid, 2.5)
    target = (entry + r * risk if s.long else entry - r * risk) if risk > 0 else None
    return SignalPlan(
        strategy_id=sid,
        direction="LONG" if s.long else "SHORT",
        signal_date=bars[s.idx].d,
        entry=round(entry, 4),
        planned_entry=round(s.entry, 4),
        stop=round(s.stop, 4),
        target=round(target, 4) if target is not None else None,
        target_r=r,
        entry_mode=s.mode,
        fill_date=bars[fill_i].d if fill_i is not None else None,
        label=s.label,
        contexts=s.contexts,
        valid=s.valid,
        unworkable=plan_problem(entry, s.stop, target),
    )


def evaluate_plan_setup(
    bars: list[Bar], code: str, tf: str, sid: str, anchor_date: str | None = None
) -> SetupState:
    """Current stage of `sid`'s signal on these bars. With `anchor_date` the
    signal printed on that bar is followed; without, the most recent signal
    inside the recent window is adopted (or WATCHING if none)."""
    n = len(bars)
    as_of = bars[-1].d if n else None
    last_close = round(bars[-1].c, 4) if n else None
    base = {"code": code, "timeframe": tf, "as_of": as_of, "last_close": last_close}
    name = STRATEGY_LABEL.get(sid, sid)
    if n < 60:
        return SetupState(stage="NONE", note="Not enough bars to evaluate a setup.", **base)
    sigs = _signals(bars, code, tf, sid)
    if anchor_date:
        s = next((x for x in sigs if bars[x.idx].d == anchor_date), None)
        if s is None:
            return SetupState(
                stage="FAILED",
                note=(
                    f"The tracked {name} signal of {anchor_date} no longer qualifies — the bars "
                    "it was read from changed (usually a mid-session snapshot that closed differently)."
                ),
                **base,
            )
    else:
        recent = [x for x in sigs if x.idx >= n - RECENT_BARS.get(sid, bounce_service.RECENT_BARS)]
        if not recent:
            return SetupState(
                stage="WATCHING",
                note=f"Watching for a {name} signal — none in the last few bars. Each verify looks again.",
                **base,
            )
        s = recent[-1]

    fill_i, fill_px, why = _fill(bars, s)
    plan = _plan(sid, s, bars, fill_i, fill_px)
    extra = {"plan": plan, "contexts": s.contexts, "bounce": s.bounce, "bfb": s.bfb}
    side = "buy" if s.long else "sell"
    if fill_i is None:
        if why:
            return SetupState(stage="FAILED", note=f"{plan.label} on {plan.signal_date}. {why}", **base, **extra)
        left = s.idx + ENTRY_WINDOW - (n - 1)
        return SetupState(
            stage="ARMED",
            note=(
                f"{plan.label} on {plan.signal_date}. {side.title()}-stop at {plan.planned_entry}, "
                f"stop {plan.stop}; the order stays open {left} more bar{'s' if left != 1 else ''}."
            ),
            **base, **extra,
        )

    # Filled: which plan level came first? A close entry is managed from the
    # next bar; a stop fill's own bar can already hit the stop. A bar touching
    # both counts as the stop (intrabar order unknown — assume the worse).
    start = fill_i + 1 if s.mode == "close" else fill_i
    hit = hit_date = None
    stopped = False
    for k in range(start, n):
        b = bars[k]
        stop_hit = b.l <= plan.stop if s.long else b.h >= plan.stop
        tgt_hit = plan.target is not None and (b.h >= plan.target if s.long else b.l <= plan.target)
        stopped = stopped or stop_hit
        if hit is None and stop_hit:
            hit, hit_date = "stop", b.d
        elif hit is None and tgt_hit:
            hit, hit_date = "target", b.d
    outcome = score(bars, start, fill_i, s.long, plan.entry, plan.stop, plan.target, tf)
    tgt = f", {plan.target_r:g}R {plan.target}" if plan.target is not None else ""
    return SetupState(
        stage="TRIGGERED",
        note=(
            f"{plan.label} — {'LONG' if s.long else 'SHORT'} filled {plan.fill_date} at {plan.entry}. "
            f"Stop {plan.stop}{tgt}."
        ),
        bars_since_exe=(n - 1) - fill_i,
        stopped_out=stopped,
        hit=hit,
        hit_date=hit_date,
        **outcome,
        **base,
        **extra,
    )


def evaluate_plan_code(
    client, session: Session, code: str, tf: str, sid: str, anchor_date: str | None = None
) -> SetupState:
    """Load `code`'s candles (fetching only the missing tail, like the Force
    Strike verify) and evaluate. Bounce needs the long EMA200 warmup."""
    start = (date.today() - timedelta(days=_LOOKBACK_DAYS.get(tf, 1400))).isoformat()
    try:
        rows = get_candles(client, session, code, start)
    except MoomooError as exc:
        log.warning("plan eval candles [%s] failed, cache only: %s", code, exc)
        rows = read_cached(session, code, start)
    return evaluate_plan_setup(bars_from_rows(drop_unsettled(rows), tf), code, tf, sid, anchor_date)


# ---- suggestions (phase 4) ---------------------------------------------------

# A TRIGGERED signal is still worth suggesting only inside the entry window the
# funnel uses (force_strike_service._FRESH_BARS): later, the move has started.
FRESH_BARS = 2


def _fs_suggestion(bars: list[Bar], code: str, tf: str) -> tuple[str, str, str, SuggestedStrategy] | None:
    from .force_strike_service import evaluate_setup

    st = evaluate_setup(bars, code, tf)
    if st.stage == "TRIGGERED" and st.match is not None:
        m = st.match
        if not m.valid or st.hit is not None or (st.bars_since_exe or 0) > FRESH_BARS:
            return None
        s = SuggestedStrategy(
            strategy_id="bullish_force_strike", stage="TRIGGERED", entry=m.close, stop=m.strike_low,
            target=m.target, valid=True, bars_since=st.bars_since_exe,
            anchor_mother_date=st.mother_date, anchor_mother_low=st.mother_low,
        )
        return m.exe_date, "LONG", f"Force Strike {m.exe_bar.replace('_', ' ').lower()}", s
    if st.stage == "ARMED" and st.contexts and st.strike_date:
        s = SuggestedStrategy(
            strategy_id="bullish_force_strike", stage="ARMED", stop=st.strike_low, valid=True,
            anchor_mother_date=st.mother_date, anchor_mother_low=st.mother_low,
        )
        return st.strike_date, "LONG", "Force Strike trap printed, waiting for the EXE", s
    return None


def _plan_suggestion(bars: list[Bar], code: str, tf: str, sid: str):
    st = evaluate_plan_setup(bars, code, tf, sid)
    p = st.plan
    if p is None or p.unworkable:  # never offer a plan that can't be traded
        return None
    if st.stage == "TRIGGERED":
        if st.hit is not None or (st.bars_since_exe or 0) > FRESH_BARS:
            return None
    elif st.stage != "ARMED":
        return None
    s = SuggestedStrategy(
        strategy_id=sid, stage=st.stage, entry=p.entry, stop=p.stop, target=p.target,
        valid=p.valid, bars_since=st.bars_since_exe, anchor_signal_date=p.signal_date,
    )
    return p.signal_date, p.direction, p.label, s


def suggest(
    session: Session,
    codes: list[str],
    tf: str,
    tracked: set[tuple[str, str]],
    handled: set[tuple[str, str, str]] | None = None,
) -> list[SetupSuggestion]:
    """Fresh setups across `codes` for every trackable strategy, minus the
    (code, strategy) pairs already tracked. CACHE-ONLY: a watchlist sweep must
    never trigger history downloads (moomoo's per-30-day quota) or hold a lock
    across one; stale caches are skipped so an old signal isn't offered as new."""
    start = (date.today() - timedelta(days=_LOOKBACK_DAYS.get(tf, 1400))).isoformat()
    groups: dict[tuple[str, str, str], SetupSuggestion] = {}
    rank = {"TRIGGERED": 2, "ARMED": 1}
    plan_ids = strategy_toggle.only_on(PLAN_STRATEGIES, session)  # a Bounce variant switched off isn't scanned
    for code in codes:
        bars = bars_from_rows(drop_unsettled(read_cached(session, code, start, "K_DAY")), tf)
        if len(bars) < 60 or is_stale(bars[-1].d, tf):
            continue
        hits = []
        if (code, "bullish_force_strike") not in tracked:
            hits.append(_fs_suggestion(bars, code, tf))
        for sid in plan_ids:
            if (code, sid) not in tracked:
                hits.append(_plan_suggestion(bars, code, tf, sid))
        for h in hits:
            if h is None:
                continue
            sig_date, direction, label, s = h
            anchor = s.anchor_signal_date or s.anchor_mother_date
            if handled and (code, s.strategy_id, anchor) in handled:
                continue  # this exact signal was already tracked (now in History)
            key = (code, sig_date, direction)
            g = groups.get(key)
            if g is None:
                g = groups[key] = SetupSuggestion(
                    code=code, timeframe=tf, signal_date=sig_date, direction=direction,
                    label=label, stage=s.stage, last_close=round(bars[-1].c, 4), strategies=[],
                )
            g.strategies.append(s)
            if rank[s.stage] > rank[g.stage]:
                g.stage = s.stage
    # Filled-and-fresh first, then setups whose filters pass, then newest
    # (stable sorts: the last key applied is the primary one).
    out = sorted(groups.values(), key=lambda g: g.signal_date, reverse=True)
    out.sort(key=lambda g: (-rank[g.stage], -max(int(x.valid) for x in g.strategies)))
    return out
