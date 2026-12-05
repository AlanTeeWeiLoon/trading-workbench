"""Backtest engine — replay a strategy's rules over the permanent candle cache
and score it (win rate, profit factor, drawdown, per-stock breakdown).

Modeling assumptions (kept deliberately simple and surfaced in the UI):
  * Force Strike enters at the EXE bar close (the signal price the chart
    annotates); the simulation then walks forward starting on the NEXT bar.
  * Bounce enters with a STOP order beyond the confirmation candle: it fills on
    a later bar that trades through the trigger, or at that bar's OPEN if the
    bar gapped past the trigger (a triggered stop is a market order — you pay
    the gap, and risk widens because the stop does not move with it). The order
    is cancelled if untriggered after 3 bars or if price closes through the
    stop level first.
  * Stop source (`stop_source`): 'strategy' uses the formation's own stop
    (reversal low, strike low, …); 'atr' puts the stop `stop_atr_mult` × ATR
    from the entry instead (falling back to the strategy stop if ATR isn't warm
    yet). Either way R = |entry − stop|. Target at
    `target_r` × R. `target_scale_pct` decides what the target does: 100 = the
    whole position exits there (classic); 0 = no fixed target, the trailing
    stop / breakeven / initial stop run the trade to its end; between = that %
    of the position is banked at the target and the remainder keeps being
    managed (trail/stop/time). A scaled trade stays ONE trade — its P&L, R and
    % blend both legs — and its exit_reason is the runner leg's (TRAIL/STOP/…).
    Optional breakeven: once a bar moves +1R in favor, the stop moves to entry.
    Optional trailing stop on top (services/exits.py) — strategy-agnostic, and
    it only ever tightens, so it composes with both.
  * Within a bar the stop is checked before the target (pessimistic when both
    are touched the same bar). A `max_hold_bars` time stop exits at that bar's
    close; anything still open at the end of data exits at the last close.
  * One position per stock at a time (a new signal while a position is open is
    skipped). Sizing (`sizing`): 'notional' deploys a fixed $ (position_size) so
    the $ risk floats; 'risk' sizes qty so a full stop loses exactly
    `risk_dollars` (= 1R) and the $ P&L is risk_dollars × R (position_size then
    just serves as the account base for return %). qty is fractional — this
    never places a real order, so it stays independent of share price.
Indicators warm up on extra calendar days before `start_date`, so context
flags are computed the same way as the live scan even for early signals.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy.orm import Session

from ..moomoo_client import MoomooError
from ..schemas import (
    BacktestByStock,
    BacktestRequest,
    BacktestResult,
    BacktestSummary,
    BacktestTrade,
    BfbMatch,
    ThirtyTurnMatch,
    BounceMatch,
    EquityPoint,
    FsMatch,
    PatternExitQuality,
)
from ..services.candle_defs import CANDLE_PATTERNS_BY_KEY
from .bfb_service import find_all as bfb_find_all
from .thirty_turn_service import find_all as tt_find_all
from .bounce_service import _TICK_OFF, find_all as bounce_find_all
from .candles import classify as candle_classify, find_all as candle_find_all
from .exits import TrailConfig, Trailer, atr_series
from .force_strike_service import bars_from_rows, find_all as fs_find_all
from .kline_service import get_candles, period_for, read_cached

log = logging.getLogger("backtest")

# Calendar days of history to pull BEFORE the first tradable bar so indicators
# are warm. A 200-period SMA only needs its 200 prior bars, but a 200-period EMA
# is seeded with the SMA and then converges: the seed's weight decays ~e^(-k·m)
# with k=2/201, so it takes roughly 5× the period (~1000 bars) before EMA200
# settles onto its true value. Under-warming pulls EMA200 low (toward the
# window-start price) and silently shifts marginal bounce signals, so DAY pulls
# ~1000 bars (≈1400 calendar days). Intraday history is quota-limited and a
# 200-EMA on weekly bars can't converge with the data that exists, so those keep
# their best-effort spans. Must stay in step with bounce_service._LOOKBACK_DAYS
# (live detection) and the frontend chart warmups, or the same bar reports a
# different EMA on each surface.
_WARMUP_DAYS = {"15m": 25, "30m": 35, "60m": 60, "1h": 60, "DAY": 1400, "WEEK": 1825}
# Bounce: an unfilled entry order is cancelled after this many bars.
_ENTRY_WINDOW = 3
# A gap through the entry trigger still fills (a triggered stop is a market
# order), but only while the slippage stays under this multiple of the planned
# risk — beyond it the trade is no longer the trade the setup described.
_MAX_GAP_R = 1.0


@dataclass
class _Sig:
    """One strategy signal in engine-neutral form."""

    idx: int  # signal bar index (FS exe bar / bounce confirmation bar)
    date: str
    valid: bool
    long: bool
    entry_mode: str  # 'close' (enter at signal close) | 'stop' (stop-limit beyond it)
    entry: float
    stop: float
    fs: FsMatch | None = None
    bounce: BounceMatch | None = None
    bfb: BfbMatch | None = None
    tt: ThirtyTurnMatch | None = None


# ---- Bounce market / quality gates (opt-in, measured one at a time) ---------
#
#   MARKET_REGIME   SPY on the trade's side of its 200-day EMA (40-week on the
#                   weekly) on the signal bar
#   RS_LEADER       the stock beat SPY over the last 63 bars (13 weeks); a short
#                   needs it to have lagged
#   VOLUME_CONFIRM  the confirmation bar's volume > 1.2 x its 20-bar average
#   ADX_TREND       ADX(14) > 20 on the signal bar: a trend, not a range
#   ATR_STOP_FLOOR  a stop closer than 1 x ATR is widened to 1 x ATR (whipsaw
#                   guard) instead of skipping the trade
#
# SPY comes from the saved candles (no moomoo call), cached per timeframe. A
# date SPY can't speak for (before its saved history) passes the market gates,
# so a run over older years is not silently emptied.

_GATES = {"MARKET_REGIME", "RS_LEADER", "VOLUME_CONFIRM", "ADX_TREND", "ATR_STOP_FLOOR"}
_SPY_CACHE: dict[str, tuple[float, dict[str, float], dict[str, bool]]] = {}
_SPY_TTL = 600.0


def _spy_context(tf: str) -> tuple[dict[str, float], dict[str, bool]]:
    """SPY close and 'above its long EMA' per bar date for this timeframe."""
    import time

    from ..db.database import SessionLocal
    from .bounce_service import ema_series
    from .force_strike_service import bars_from_rows
    from .kline_service import read_cached

    hit = _SPY_CACHE.get(tf)
    if hit and time.monotonic() - hit[0] < _SPY_TTL:
        return hit[1], hit[2]
    with SessionLocal() as s:
        spy = bars_from_rows(read_cached(s, "US.SPY", "1990-01-01"), tf)
    n = 40 if tf == "WEEK" else 200
    ema = ema_series([b.c for b in spy], n)
    close = {b.d: b.c for b in spy}
    above = {b.d: b.c > e for b, e in zip(spy, ema) if e is not None}
    _SPY_CACHE[tf] = (time.monotonic(), close, above)
    return close, above


def adx_series(bars, n: int = 14) -> list[float | None]:
    """Wilder's ADX: how strongly price trends, regardless of direction."""
    out: list[float | None] = [None] * len(bars)
    if len(bars) < 2 * n + 1:
        return out
    tr, pdm, ndm = [0.0], [0.0], [0.0]
    for k in range(1, len(bars)):
        b, p = bars[k], bars[k - 1]
        up, dn = b.h - p.h, p.l - b.l
        pdm.append(up if up > dn and up > 0 else 0.0)
        ndm.append(dn if dn > up and dn > 0 else 0.0)
        tr.append(max(b.h - b.l, abs(b.h - p.c), abs(b.l - p.c)))
    atr = sum(tr[1 : n + 1])
    sp = sum(pdm[1 : n + 1])
    sn = sum(ndm[1 : n + 1])
    dxs: list[float] = []
    adx = 0.0
    for k in range(n, len(bars)):
        if k > n:
            atr = atr - atr / n + tr[k]
            sp = sp - sp / n + pdm[k]
            sn = sn - sn / n + ndm[k]
        pdi = 100 * sp / atr if atr else 0.0
        ndi = 100 * sn / atr if atr else 0.0
        dxs.append(100 * abs(pdi - ndi) / (pdi + ndi) if pdi + ndi else 0.0)
        if len(dxs) == n:
            adx = sum(dxs) / n
            out[k] = adx
        elif len(dxs) > n:
            adx = (adx * (n - 1) + dxs[-1]) / n
            out[k] = adx
    return out


def _bounce_gate(need: set[str], bars, i: int, long: bool, tf: str, cache: dict) -> bool:
    """The market / quality gates for a bounce signal on bar i (True = take it)."""
    d = bars[i].d
    if "MARKET_REGIME" in need or "RS_LEADER" in need:
        close, above = cache.setdefault("spy", _spy_context(tf))
        if "MARKET_REGIME" in need and d in above and above[d] != long:
            return False
        if "RS_LEADER" in need:
            back = 13 if tf == "WEEK" else 63
            j = i - back
            if j >= 0 and d in close and bars[j].d in close and bars[j].c > 0:
                rs = (bars[i].c / bars[j].c - 1) - (close[d] / close[bars[j].d] - 1)
                if (rs <= 0) if long else (rs >= 0):
                    return False
    if "VOLUME_CONFIRM" in need:
        win = bars[max(0, i - 20) : i]
        avg = sum(b.v for b in win) / len(win) if win else 0
        if avg > 0 and not bars[i].v > 1.2 * avg:
            return False
    if "ADX_TREND" in need:
        adx = cache.setdefault("adx", adx_series(bars))
        if adx[i] is not None and adx[i] <= 20:
            return False
    return True


def _signals_for(
    strategy_id: str, bars, code: str, tf: str, req: BacktestRequest
) -> list[_Sig]:
    if strategy_id == "thirty_turn":
        # Mentor's EMA30 playbook: enter at the Turn-Up Day close (no look-ahead —
        # the bar is complete), stop under the pullback low. `valid` = a volatile
        # name, gated by req.require_context like BFB's trend + momentum.
        return [
            _Sig(idx=idx, date=m.signal_date, valid=m.valid, long=True, entry_mode="close",
                 entry=m.entry, stop=m.stop, tt=m)
            for m, idx in tt_find_all(bars, code, tf)
        ]
    if strategy_id == "breakout_from_base":
        # Buy-stop above the breakout candle high; the sim's stop-order fill
        # path (shared with Bounce) handles the trigger and any gap. `valid`
        # carries the trend + momentum context, gated by req.require_context.
        return [
            _Sig(
                idx=idx,
                date=m.breakout_date,
                valid=m.valid,
                long=True,
                entry_mode="stop",
                entry=m.entry,
                stop=m.stop,
                bfb=m,
            )
            for m, idx in bfb_find_all(bars, code, tf)
        ]
    if strategy_id in ("bounce", "bounce_basic", "bounce_aggressive"):
        # bounce_basic = the same detector without the EMA-stack trend filter.
        # bounce_aggressive = the basic setup entered at the CONFIRMATION CLOSE
        # (see below) instead of a buy-stop above the confirmation high.
        # Context filters are applied HERE, not via req.require_context: each
        # is opt-in so a run can measure what one filter is actually worth.
        aggressive = strategy_id == "bounce_aggressive"
        need = set(req.bounce_filters or ())
        gates = need & _GATES
        gcache: dict = {}
        out = []
        for m, conf_i in bounce_find_all(
            bars,
            code,
            tf,
            req.direction,
            # Aggressive shares Basic's no-trend-filter detector.
            require_stack=strategy_id == "bounce",
            # Empty selection means "all EMAs" — the detector's own default.
            emas=req.emas or None,
            include_near=req.include_near,
        ):
            ctx = set(m.contexts)
            if "STOCH" in need and not ({"STOCH_OS", "STOCH_OB"} & ctx):
                continue
            if "MACD" in need and "MACD_OK" not in ctx:
                continue
            if "STRONG_CONFIRM" in need and "STRONG_CONFIRM" not in ctx:
                continue
            # Proven-support filter: only take a bounce off an EMA that has held
            # as support (matching the trade's direction) at least twice before.
            if "REQUIRE_TESTED" in need and "EMA_TESTED_2X" not in ctx:
                continue
            long = m.direction == "LONG"
            entry_i = conf_i
            if aggressive:
                # Enter at the CLOSE of the confirmation candle — no wait for a
                # break of its high on a later bar. That later stop-order fill
                # was entering higher and later, pushing the stop and 2.5R
                # target up and turning some winners into losers. The stop sits
                # just below the setup's swing low = the reversal candle low
                # (rule 3 makes the confirmation low the higher of the two).
                entry = bars[conf_i].c
                stop = (m.reversal_low - _TICK_OFF) if long else (m.reversal_high + _TICK_OFF)
                entry_mode = "close"
                # Chasing: the confirmation close already ran far past the EMA
                # (CRWV weekly 2026-10-16: a -25% week, entry 31% under the EMA).
                if "SKIP_EXTENDED" in need and m.atr and abs(entry - m.ema_value) > req.extended_atr * m.atr:
                    continue
                # The live plan_problem rule: a stop over 2 ATR away.
                if "SKIP_WIDE_STOP" in need and m.atr and abs(entry - stop) > 2.0 * m.atr:
                    continue
                # Coil on the EMA (EMA_CHOP). Two opt-in ways to act on it:
                #  • SKIP_ALL_COILS skips EVERY coil outright — portfolio-neutral
                #    on the recommended set but cleans up the sideways-chop losers
                #    on individual names (incl. coils on a proven EMA).
                #  • SKIP_CHOP / CHOP_BUFFER act only on the WEAK subset — a coil on
                #    a line that has NOT proven itself as support (no EMA_TESTED_2X).
                #    Measured, THAT subset is the loser (12% win); coils on a
                #    repeatedly-tested EMA stay profitable, so those two leave them
                #    in. SKIP_CHOP stands aside; CHOP_BUFFER waits ONE bar and only
                #    enters if it breaks OUT decisively (the "buffer candle").
                coil = "EMA_CHOP" in ctx
                weak = coil and "EMA_TESTED_2X" not in ctx
                if coil and "SKIP_ALL_COILS" in need:
                    continue  # skip any coil, tested or not (takes precedence)
                if weak and ("SKIP_CHOP" in need or "CHOP_BUFFER" in need):
                    if "CHOP_BUFFER" not in need:
                        continue  # SKIP_CHOP only: stand aside on the weak bounce
                    bi = conf_i + 1
                    if bi >= len(bars):
                        continue
                    bb = bars[bi]
                    body = bb.c - bb.o if long else bb.o - bb.c
                    broke_out = (bb.c > m.confirm_high) if long else (bb.c < m.confirm_low)
                    if not (body > 0 and broke_out and body >= 0.5 * (bb.h - bb.l)):
                        continue  # coil didn't resolve our way → skip
                    entry, entry_i = bb.c, bi  # delayed entry on the breakout bar
            else:
                entry, stop, entry_mode = m.entry, m.stop, "stop"
            if gates:
                if not _bounce_gate(gates, bars, conf_i, long, tf, gcache):
                    continue
                if "ATR_STOP_FLOOR" in gates and m.atr and abs(entry - stop) < m.atr:
                    stop = entry - m.atr if long else entry + m.atr
            out.append(
                _Sig(
                    idx=entry_i,
                    date=bars[entry_i].d,
                    # Already filtered above, so never gate again on the shared
                    # require_context flag (which means SMA context on Force
                    # Strike and has no bounce equivalent).
                    valid=True,
                    long=long,
                    entry_mode=entry_mode,
                    entry=entry,
                    stop=stop,
                    bounce=m,
                )
            )
        return out
    if strategy_id == "candle_reversal":
        # Trade the reversal candlestick formations from the Learn reference.
        # Entry at the confirmation (pattern) candle close; stop just beyond the
        # formation's extreme; direction from the pattern. Same detector library
        # as the Learn diagrams and the screener scan.
        keys = set(req.candle_patterns or ()) or None
        out = []
        for hit, i in candle_find_all(
            bars, keys=keys, require_trend=req.candle_require_trend
        ):
            long = hit.direction == "bullish"
            if req.direction == "LONG" and not long:
                continue
            if req.direction == "SHORT" and long:
                continue
            end = hit.end_index
            span = bars[end - hit.span + 1 : end + 1]
            entry = bars[end].c
            if long:
                stop = min(b.l for b in span) - _TICK_OFF
            else:
                stop = max(b.h for b in span) + _TICK_OFF
            out.append(
                _Sig(
                    idx=i,
                    date=hit.date,
                    valid=True,  # the pattern IS the setup — no separate context gate
                    long=long,
                    entry_mode="close",
                    entry=entry,
                    stop=stop,
                )
            )
        return out
    out = []
    for m, exe_i in fs_find_all(bars, code, tf):
        out.append(
            _Sig(
                idx=exe_i,
                date=m.exe_date,
                valid=m.valid,
                long=True,
                entry_mode="close",
                entry=m.close,
                stop=m.strike_low,
                fs=m,
            )
        )
    return out


def _simulate_code(
    bars, code: str, tf: str, req: BacktestRequest, strategy_id: str
) -> list[BacktestTrade]:
    n = len(bars)
    trail_cfg = req.trail_config()
    # ATR-based stop (optional): the stop sits stop_atr_mult × ATR from the
    # entry, independent of the formation's own stop. Computed once per code.
    stop_atr = atr_series(bars, req.stop_atr_period) if req.stop_source == "atr" else None
    signals = _signals_for(strategy_id, bars, code, tf, req)
    trades: list[BacktestTrade] = []
    guard = -1  # signal bars at/under this index fall inside an open position
    for sig in signals:
        if sig.date < req.start_date:
            continue  # warmup region — indicators only, no trading
        if req.require_context and not sig.valid:
            continue
        if sig.idx <= guard:
            continue
        long = sig.long
        entry = sig.entry
        stop0 = sig.stop

        # ---- entry fill -----------------------------------------------------
        if sig.entry_mode == "close":
            fill_i = sig.idx
            manage_from = sig.idx + 1
        else:
            fill_i = None
            for k in range(sig.idx + 1, min(sig.idx + _ENTRY_WINDOW, n - 1) + 1):
                b = bars[k]
                # cancelled: price broke the stop side before triggering entry
                if (long and b.c < stop0) or (not long and b.c > stop0):
                    break
                # A triggered stop order becomes a MARKET order, so a bar that
                # opens beyond the trigger fills at that open — you pay the gap
                # (which widens risk, since the stop does not move) instead of
                # missing the trade. Modelling it as a strict stop-LIMIT threw
                # away every setup that gapped in its favour.
                gapped = (b.o >= entry) if long else (b.o <= entry)
                traded_through = b.l <= entry <= b.h
                if gapped:
                    # …but not at any price. The stop does not move with the
                    # gap, so filling far beyond the trigger silently buys a
                    # much bigger position risk than the setup was worth: NVDA
                    # 2025-11-20 gapped 8 points through a 187.67 buy stop and
                    # turned a planned 8.30 risk into 16.33. Past _MAX_GAP_R of
                    # the planned R, a live trader stands aside — so do we.
                    slip = (b.o - entry) if long else (entry - b.o)
                    if slip > _MAX_GAP_R * abs(entry - stop0):
                        break
                    fill_i, entry = k, b.o
                    break
                if traded_through:
                    fill_i = k
                    break
            if fill_i is None:
                continue  # order never triggered inside the window — no trade
            manage_from = fill_i  # the fill bar itself can still hit the stop
        # ATR stop: replace the formation's stop with entry ∓ mult × ATR at the
        # fill bar. If ATR isn't warm yet on an early signal, keep the strategy's
        # own stop (a safe fallback rather than skipping the trade).
        if stop_atr is not None:
            a = stop_atr[fill_i]
            if a is not None and a > 0:
                stop0 = (entry - req.stop_atr_mult * a) if long else (entry + req.stop_atr_mult * a)
        risk = (entry - stop0) if long else (stop0 - entry)
        if risk <= 0:
            continue
        target = entry + req.target_r * risk if long else entry - req.target_r * risk
        be_trigger = entry + risk if long else entry - risk  # ±1R
        # How the fixed target behaves: 100 = full exit (classic), 0 = no target
        # at all (the trail / breakeven / stop run the whole trade), between =
        # scale OUT that % at the target and let the rest ride the trail.
        scale_pct = req.target_scale_pct
        cur_stop = stop0
        moved_be = False
        trailed = False
        # Scale-out bookkeeping: the first (partial) leg banked at the target.
        scaled = False
        scale_price: float | None = None
        scale_i: int | None = None
        peak = entry  # best (most-favorable) price reached while open — the MFE
        trail = Trailer(trail_cfg, bars, long, fill_i, entry, risk)
        exit_price: float | None = None
        exit_i: int | None = None
        reason = ""
        exit_pattern_key: str | None = None  # set only on a PATTERN exit
        last_k = min(fill_i + req.max_hold_bars, n - 1)
        for k in range(manage_from, last_k + 1):
            b = bars[k]
            peak = max(peak, b.h) if long else min(peak, b.l)
            # On a closes-only trail an intrabar spike through the level does
            # not end the trade — only a close beyond it does.
            ref = b.c if (trailed and trail_cfg.on_close) else (b.l if long else b.h)
            stop_hit = (ref <= cur_stop) if long else (ref >= cur_stop)
            if stop_hit:  # stop first (pessimistic)
                # A gap straight through the stop fills at the open, not at the
                # stop price — the same honesty as the entry gap.
                px = cur_stop
                if (b.o < cur_stop) if long else (b.o > cur_stop):
                    px = b.o
                exit_price, exit_i = px, k
                reason = "TRAIL" if trailed else ("BREAKEVEN" if moved_be else "STOP")
                break
            # Fixed target. At 100% it ends the trade; a partial scale-out banks
            # its share here once, then the remainder keeps being managed by the
            # stop / breakeven / trail below. At 0% the target is ignored.
            if scale_pct > 0 and not scaled:
                target_hit = (b.h >= target) if long else (b.l <= target)
                if target_hit:
                    if scale_pct >= 100:
                        exit_price, exit_i, reason = target, k, "TARGET"
                        break
                    scaled, scale_price, scale_i = True, target, k
            # Optional candlestick exit: an OPPOSING reversal pattern printing
            # on this bar closes the trade at its close (checked after the
            # stop/target so those still take precedence within the bar). By
            # default it only arms once the trade has already reached +1R — the
            # case it targets is a runner that gave a gain back into a stop-out —
            # and it can be narrowed to specific patterns. Detected on the raw
            # shape (require_trend=False): the trade's own advance into profit is
            # the "prior trend" a topping pattern needs, so re-checking a 5-bar
            # trend gate here would just suppress valid exits at the peak.
            if req.candle_exit:
                reached_1r = (peak >= be_trigger) if long else (peak <= be_trigger)
                if not req.candle_exit_after_1r or reached_1r:
                    opp = "bearish" if long else "bullish"
                    allow = set(req.candle_exit_patterns or ())
                    hit = next(
                        (
                            h
                            for h in candle_classify(bars, k, require_trend=False)
                            if h.direction == opp and (not allow or h.key in allow)
                        ),
                        None,
                    )
                    if hit is not None:
                        exit_price, exit_i, reason = b.c, k, "PATTERN"
                        exit_pattern_key = hit.key  # the exact pattern that fired
                        break
            be_hit = (b.h >= be_trigger) if long else (b.l <= be_trigger)
            if req.breakeven and not moved_be and be_hit:
                moved_be, cur_stop = True, entry  # protect from the next bar on
            # Trailing stop, applied from the NEXT bar (see Trailer.update).
            # It only ever tightens, so it composes with the breakeven move
            # rather than fighting it. In a partial scale-out run the trail
            # manages the RUNNER, so it must not tighten the stop until the
            # partial has actually been banked — otherwise a dip before the
            # target would trail the WHOLE position out and no scale-out would
            # ever happen. This makes the scale-out itself the trail's
            # activation point, so `activate_r` ("Start at +R") is irrelevant in
            # scale mode. Full-exit (100) and no-target (0) modes are unchanged.
            scaling_run = 0 < scale_pct < 100
            lvl = trail.update(k)  # always fold the bar in so the peak tracks
            if lvl is not None and (scaled or not scaling_run):
                tighter = (lvl > cur_stop) if long else (lvl < cur_stop)
                if tighter:
                    cur_stop, trailed = lvl, True
        if exit_price is None:
            exit_i = last_k
            exit_price = bars[last_k].c
            reason = "TIME" if last_k == fill_i + req.max_hold_bars else "EOD"
        # Position sizing. 'notional': deploy a fixed $ (position_size), so the $
        # risk floats with the stop distance. 'risk': size so a full stop loses
        # exactly risk_dollars (= 1R), so the $ P&L is risk_dollars × R-multiple.
        if req.sizing == "risk":
            qty = req.risk_dollars / risk
        else:
            qty = req.position_size / entry
        # Per-share P&L, blended across both legs on a scale-out: `frac` of the
        # position exits at the target and the remainder at the final exit. A
        # plain (non-scaled) trade is just the whole position at exit_price, so
        # the same formula collapses to the old one. R-multiple and % return are
        # derived from this blended per-share number so all three agree.
        def leg(px: float) -> float:
            return (px - entry) if long else (entry - px)

        if scaled and scale_price is not None:
            frac = scale_pct / 100.0
            per_share = frac * leg(scale_price) + (1 - frac) * leg(exit_price)
        else:
            per_share = leg(exit_price)
        pnl = qty * per_share
        # % the trade handed back from its peak to the trailed stop that fired —
        # only meaningful when the trail is what ended it.
        giveback = None
        if reason == "TRAIL" and peak > 0:
            giveback = round(abs(peak - exit_price) / peak * 100, 2)
        trades.append(
            BacktestTrade(
                code=code,
                direction="LONG" if long else "SHORT",
                entry_date=bars[fill_i].d,
                entry_price=round(entry, 4),
                exit_date=bars[exit_i].d,
                exit_price=round(exit_price, 4),
                qty=round(qty, 4),
                pnl=round(pnl, 2),
                pnl_pct=round(per_share / entry * 100, 2),
                r_multiple=round(per_share / risk, 2),
                exit_reason=reason,
                bars_held=exit_i - fill_i,
                stop_price=round(stop0, 4),
                target_price=round(target, 4),
                exit_stop=round(cur_stop, 4),
                peak_price=round(peak, 4),
                trail_giveback_pct=giveback,
                scale_out_pct=scale_pct if scaled else None,
                scale_price=round(scale_price, 4) if scaled and scale_price is not None else None,
                scale_date=bars[scale_i].d if scaled and scale_i is not None else None,
                exit_pattern=exit_pattern_key,
                exit_pattern_name=(
                    CANDLE_PATTERNS_BY_KEY[exit_pattern_key].name_en
                    if exit_pattern_key and exit_pattern_key in CANDLE_PATTERNS_BY_KEY
                    else None
                ),
                signal=sig.fs,
                bounce_signal=sig.bounce,
                bfb_signal=sig.bfb,
                tt_signal=sig.tt,
            )
        )
        guard = exit_i
    return trades


def _summarize(
    trades: list[BacktestTrade], position_size: float, years: float
) -> BacktestSummary:
    n = len(trades)
    wins = [t for t in trades if t.pnl > 0]
    losses = [t for t in trades if t.pnl < 0]
    gross_win = sum(t.pnl for t in wins)
    gross_loss = sum(t.pnl for t in losses)  # ≤ 0
    # Max drawdown of the cumulative equity, ordered by exit date.
    eq = peak = 0.0
    maxdd = 0.0
    for t in sorted(trades, key=lambda x: x.exit_date):
        eq += t.pnl
        peak = max(peak, eq)
        maxdd = min(maxdd, eq - peak)
    net = sum(t.pnl for t in trades)
    # ROI treats position_size as the working capital cycled through the trades
    # (one position at a time). Annualize as CAGR over the tested window.
    return_pct = net / position_size * 100 if position_size else 0.0
    annualized = None
    if years >= 1 / 12 and return_pct > -100:
        annualized = ((1 + return_pct / 100) ** (1 / years) - 1) * 100
    return BacktestSummary(
        trades=n,
        wins=len(wins),
        losses=len(losses),
        win_rate=round(len(wins) / n, 4) if n else None,
        net_pnl=round(net, 2),
        profit_factor=round(gross_win / abs(gross_loss), 2) if gross_loss < 0 else None,
        avg_win=round(gross_win / len(wins), 2) if wins else None,
        avg_loss=round(gross_loss / len(losses), 2) if losses else None,
        avg_r=round(sum(t.r_multiple for t in trades) / n, 2) if n else None,
        max_drawdown=round(maxdd, 2),
        position_size=position_size,
        return_pct=round(return_pct, 2),
        annualized_pct=round(annualized, 2) if annualized is not None else None,
    )


def run_backtest(
    client, session: Session, req: BacktestRequest, strategy_id: str = "bullish_force_strike"
) -> BacktestResult:
    end = req.end_date or date.today().isoformat()
    period = period_for(req.timeframe)
    warmup = _WARMUP_DAYS.get(req.timeframe, 420)
    fetch_start = (
        date.fromisoformat(req.start_date) - timedelta(days=warmup)
    ).isoformat()
    years = max((date.fromisoformat(end) - date.fromisoformat(req.start_date)).days, 1) / 365.25

    all_trades: list[BacktestTrade] = []
    by_stock: list[BacktestByStock] = []
    for code in req.codes:
        try:
            rows = get_candles(client, session, code, fetch_start, period)
        except MoomooError as exc:
            log.warning("backtest candles [%s] failed, cache only: %s", code, exc)
            rows = read_cached(session, code, fetch_start, period)
        rows = [r for r in rows if r.time_key[:10] <= end]
        bars = bars_from_rows(rows, req.timeframe)
        trades = _simulate_code(bars, code, req.timeframe, req, strategy_id)
        all_trades.extend(trades)
        cs = _summarize(trades, req.position_size, years)  # per-ticker metrics
        by_stock.append(
            BacktestByStock(
                code=code,
                trades=cs.trades,
                wins=cs.wins,
                losses=cs.losses,
                win_rate=cs.win_rate,
                net_pnl=cs.net_pnl,
                return_pct=cs.return_pct,
                profit_factor=cs.profit_factor,
                avg_r=cs.avg_r,
                max_drawdown=cs.max_drawdown,
                annualized_pct=cs.annualized_pct,
            )
        )

    # Equity curve across ALL trades, chronological by exit.
    eq = 0.0
    curve: list[EquityPoint] = []
    for t in sorted(all_trades, key=lambda x: x.exit_date):
        eq += t.pnl
        curve.append(EquityPoint(date=t.exit_date, equity=round(eq, 2)))

    by_stock.sort(key=lambda s: s.net_pnl, reverse=True)
    all_trades.sort(key=lambda t: t.exit_date, reverse=True)
    return BacktestResult(
        summary=_summarize(all_trades, req.position_size, years),
        by_stock=by_stock,
        trades=all_trades,
        equity_curve=curve,
    )


# ---- per-pattern exit quality -----------------------------------------------
# "If I exit a trade the first time this pattern prints (past +1R), is that a
# good move or a bad one?" Measured over the BASELINE run of the same setup (no
# pattern exit), so it says exactly what the pattern would do to THESE trades.

_EXIT_EPS = 0.05  # R either side of a tie — within this the exit is a wash


def _pattern_exit_events(bars, code: str, tf: str, req: BacktestRequest, strategy_id: str):
    """Yield (key, direction, exit_r, held_r, entry_date) for each trade ×
    first-occurrence of an opposing reversal past +1R, over the baseline
    (no-pattern-exit) run. entry_date keys the trade so a re-run dedupes."""
    base = req.model_copy(update={"candle_exit": False})
    trades = _simulate_code(bars, code, tf, base, strategy_id)
    idx = {b.d: i for i, b in enumerate(bars)}
    for t in trades:
        ei = idx.get(t.entry_date)
        xi = idx.get(t.exit_date)
        if ei is None or xi is None:
            continue
        long = t.direction == "LONG"
        entry = t.entry_price
        risk = abs(entry - t.stop_price)
        if risk <= 0:
            continue
        be_trigger = entry + risk if long else entry - risk
        opp = "bearish" if long else "bullish"
        held_r = t.r_multiple  # the trade's actual outcome without the pattern exit
        # Mirror the exit engine's target scale-out. If part of the position was
        # already booked at the target BEFORE the pattern prints, the pattern exit
        # only closes the REMAINDER — so blend the realized R the same way the real
        # trade does. Scoring a FULL-position pattern exit against a scaled baseline
        # over-credits the pattern (it could rate an exit "good" even though turning
        # it on LOWERS the trade's P&L), which is exactly the bug this avoids.
        scaled = bool(t.scale_date) and bool(t.scale_out_pct) and t.scale_price is not None
        scale_frac = (t.scale_out_pct or 0) / 100.0 if scaled else 0.0
        scale_r = (
            ((t.scale_price - entry) if long else (entry - t.scale_price)) / risk
            if scaled
            else 0.0
        )
        peak = entry
        seen: set[str] = set()
        for k in range(ei + 1, xi + 1):
            b = bars[k]
            peak = max(peak, b.h) if long else min(peak, b.l)
            reached = (peak >= be_trigger) if long else (peak <= be_trigger)
            if not reached:
                continue
            close_r = (b.c - entry) / risk if long else (entry - b.c) / risk
            # The target partial counts only once it has actually filled (on/before
            # this bar); before then the whole position still exits on the pattern.
            if scaled and t.scale_date <= b.d:
                exit_r = scale_frac * scale_r + (1.0 - scale_frac) * close_r
            else:
                exit_r = close_r
            for h in candle_classify(bars, k, require_trend=False):
                if h.direction != opp or h.key in seen:
                    continue
                seen.add(h.key)  # only the FIRST time each pattern prints in a trade
                yield h.key, h.direction, exit_r, held_r, t.entry_date


def iter_pattern_exit_events(
    client, session: Session, req: BacktestRequest, strategy_id: str
):
    """Yield (code, entry_date, key, direction, exit_r, held_r) across every
    requested code, fetching candles (cache-only fallback) exactly like a
    backtest. The single fetch+baseline path shared by the on-demand drawer
    scores AND the accumulating exit-pattern board."""
    end = req.end_date or date.today().isoformat()
    period = period_for(req.timeframe)
    warmup = _WARMUP_DAYS.get(req.timeframe, 420)
    fetch_start = (
        date.fromisoformat(req.start_date) - timedelta(days=warmup)
    ).isoformat()
    for code in req.codes:
        try:
            rows = get_candles(client, session, code, fetch_start, period)
        except MoomooError as exc:
            log.warning("exit-quality candles [%s] failed, cache only: %s", code, exc)
            rows = read_cached(session, code, fetch_start, period)
        rows = [r for r in rows if r.time_key[:10] <= end]
        bars = bars_from_rows(rows, req.timeframe)
        for key, direction, exit_r, held_r, entry_date in _pattern_exit_events(
            bars, code, req.timeframe, req, strategy_id
        ):
            yield code, entry_date, key, direction, exit_r, held_r


def run_pattern_exit_quality(
    client, session: Session, req: BacktestRequest, strategy_id: str
) -> list[PatternExitQuality]:
    """Aggregate `_pattern_exit_events` across the requested codes into one
    good/bad/neutral tally per pattern, for the drawer's per-pattern scores."""
    agg: dict[str, dict] = {}
    for _code, _entry_date, key, direction, exit_r, held_r in iter_pattern_exit_events(
        client, session, req, strategy_id
    ):
        a = agg.setdefault(
            key, {"dir": direction, "signals": 0, "good": 0, "bad": 0, "neutral": 0, "sum": 0.0}
        )
        delta = exit_r - held_r  # +ve = exiting here banked more R than holding did
        a["signals"] += 1
        a["sum"] += delta
        if delta > _EXIT_EPS:
            a["good"] += 1
        elif delta < -_EXIT_EPS:
            a["bad"] += 1
        else:
            a["neutral"] += 1

    out: list[PatternExitQuality] = []
    for key, a in agg.items():
        d = CANDLE_PATTERNS_BY_KEY.get(key)
        decided = a["good"] + a["bad"]
        out.append(
            PatternExitQuality(
                key=key,
                name_en=d.name_en if d else key,
                direction=a["dir"],
                signals=a["signals"],
                good=a["good"],
                bad=a["bad"],
                neutral=a["neutral"],
                good_rate=round(a["good"] / decided, 4) if decided else None,
                avg_r_saved=round(a["sum"] / a["signals"], 3) if a["signals"] else None,
            )
        )
    # Best exits first: highest good-rate, then most evidence.
    out.sort(key=lambda x: (x.good_rate if x.good_rate is not None else -1.0, x.signals), reverse=True)
    return out
