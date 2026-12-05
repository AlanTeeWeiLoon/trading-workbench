"""Bullish Force Strike formation detector (strategy: bullish_force_strike).

Rules transcribed from the strategy document and enforced literally:
  1. Mother bar + at least one baby bar equal-or-within its range
  2. Whole formation 3..6 bars (mother → execution bar)
  3. Strike: a bar trades BELOW the mother bar low (bear trap). Up to
     MAX_NEUTRAL_BARS neutral bars ("do nothing") may precede the break.
  4. Within a cluster of at most 4 bars after the babies, price returns
     inside the mother range with a bullish EXE bar (PIN / Ice Cream /
     Mark Up — close in the top 1/3 of its range)
Context flags (at least one required for a valid signal):
  TEST_20SMA / TEST_50SMA / TEST_100SMA — uptrend (SMA50 > SMA200) retracement
  where the MA sits AT the coil (inside the mother range, or just under it where
  the strike tags it — not merely anywhere above a deep strike low); TEST_200SMA
  — the long MA at the coil (no uptrend requirement); FORCE_BOTTOM — the strike
  undercuts the prior swing low.
SMAs here are the TRUE 20/50/100/200 computed from cached closes (the
server-side screener can only proxy them with MA60/MA100/MA250).
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from sqlalchemy.orm import Session

from ..moomoo_client import MoomooError
from ..schemas import FsMatch, SetupState
from .kline_service import drop_unsettled, get_candles, read_cached

log = logging.getLogger("force_strike")

RECENT_BARS = 6  # exe bar must be within the last N bars to be actionable

# Freshness gate for every live detector. "Within the last N bars" only means
# "actionable now" if the data is actually up to date — a code whose cache tail
# failed to refresh has stale last bars, and a setup found there would be
# surfaced as current even though it printed weeks ago (the funnel once showed an
# August bounce in September). Reject when the latest bar is older than this many
# CALENDAR days for the timeframe (generous margin for weekends/holidays).
_STALE_DAYS = {"DAY": 6, "WEEK": 12, "15m": 3, "30m": 3, "60m": 3, "1h": 3}


def is_stale(last_key: str, timeframe: str) -> bool:
    """True if the most recent bar's date is too old to trust a recent-bars scan."""
    try:
        d = datetime.strptime(str(last_key)[:10], "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return False  # unparseable date — don't block the scan on it
    return (date.today() - d).days > _STALE_DAYS.get(timeframe, 6)
# Neutral bars ("does nothing") tolerated between the last baby and the strike,
# before the bear-trap break must appear. The 3–6 total-bar and ≤4-bar-cluster
# limits still bound the whole formation.
MAX_NEUTRAL_BARS = 1
# How far below bottom-1 the interim (between the two bottoms) may dip before the
# pair stops being a real double bottom — a small noise margin only.
_DB_UNDERCUT_TOL = 0.03
# How far the bear-trap strike (bottom 2) may FALSE-BREAK below the prior support
# (bottom 1) and still count as a retest of the same level. A trap's overshoot
# scales with the stock's volatility, so this is derived per-stock from recent
# ATR% rather than fixed: trap_tol = clamp(_DB_TRAP_MULT × ATR%, MIN, MAX). E.g.
# volatile LUNR (~10% ATR) → ~7%; calm KO/AAPL (~2% ATR) → the 4% floor (on a
# quiet name a 7% break is a real breakdown, not a trap).
_DB_TRAP_MULT = 0.7
_DB_TRAP_MIN = 0.04
_DB_TRAP_MAX = 0.12
# Candle history to pull per timeframe so SMA200 (200 bars) + the 60-bar
# prior-swing window are warm. A weekly SMA200 needs ~200 weeks (~4 yrs), far
# more calendar days than the daily case — too short a weekly lookback leaves
# SMA200 null, which drops the uptrend flag and every TEST_xSMA context.
LOOKBACK_DAYS = 420  # daily default
_LOOKBACK_DAYS = {"DAY": 420, "WEEK": 1825, "15m": 25, "30m": 35, "60m": 60, "1h": 60}
# How far BELOW the mother low an MA may sit and still count as "tested" — the
# margin for a false-break strike that tags the MA just under the coil.
MA_COIL_TOL = 0.015


@dataclass
class Bar:
    d: str  # date 'YYYY-MM-DD'
    o: float
    h: float
    l: float
    c: float
    v: float = 0.0  # volume — only some detectors (e.g. BFB Force Index) use it


def _weekly(bars: list[Bar]) -> list[Bar]:
    """Resample daily bars into ISO-week bars (dated at the last day)."""
    out: list[Bar] = []
    cur_key: tuple[int, int] | None = None
    for b in bars:
        y, w, _ = date.fromisoformat(b.d).isocalendar()
        if cur_key == (y, w):
            last = out[-1]
            last.h = max(last.h, b.h)
            last.l = min(last.l, b.l)
            last.c = b.c
            last.d = b.d
            last.v += b.v  # weekly volume is the sum of the daily bars
        else:
            cur_key = (y, w)
            out.append(Bar(b.d, b.o, b.h, b.l, b.c, b.v))
    return out


def _sma(closes: list[float], idx: int, n: int) -> float | None:
    if idx + 1 < n:
        return None
    return sum(closes[idx - n + 1 : idx + 1]) / n


def _atr_pct(bars: list[Bar], idx: int, n: int = 14) -> float | None:
    """Mean bar range as a fraction of price over the last `n` bars up to `idx`
    — a simple volatility proxy used to size the double-bottom trap tolerance to
    each stock. (Uses high−low, not the true range; close enough here and it
    avoids reaching across the prior bar.)"""
    seg = bars[max(0, idx - n + 1) : idx + 1]
    vals = [(b.h - b.l) / b.c for b in seg if b.c > 0]
    return sum(vals) / len(vals) if vals else None


def _double_bottom(bars: list[Bar], m: int, strike_low: float) -> tuple[float, str] | None:
    """Force-bottom = the strike is the SECOND low of a double bottom ("W").

    A textbook double bottom is: a swing low (bottom 1) → a clear rally to an
    interim peak → a second decline to roughly the same low (bottom 2), which
    here is the Force Strike's false break. We require, in the ~60 bars before
    the mother bar:
      * a prior SWING LOW (pivot) at roughly the strike's level — the strike
        within a tolerance band of it (a false break of the SAME support, not a
        deep breakdown, not far above it). Bottom 1 is the matching swing low,
        NOT the window's global minimum (an older, lower low is a different
        level and would wrongly disqualify a real double bottom),
      * a real bounce between the two lows (interim peak ≥ ~8% over the low), so
        it is a genuine W and not a slow grind along the lows,
      * NO lower low between the two bottoms (else bottom 1 was not the support —
        the deeper low was — and the pair is not a matched double bottom),
      * enough separation between the two lows.
    Returns (prior_low, prior_low_date) or None. The MOST RECENT qualifying
    swing low wins (the support the strike is actually retesting). Note bottom 1
    is a swing low BEFORE the mother — the mother's own low being retested by the
    strike is just the base Force Strike, not this separate-support context.
    """
    window = bars[max(0, m - 60) : m]
    if len(window) < 12 or strike_low <= 0:
        return None
    # The strike may undercut the prior low (false break) up to a
    # volatility-scaled tolerance, or sit up to 3% above it → prior_low must fall
    # in this band. Tolerance grows with the stock's recent ATR% (a trap on a
    # volatile name overshoots more), clamped to [MIN, MAX].
    atr = _atr_pct(bars, m) or 0.05
    trap_tol = min(max(_DB_TRAP_MULT * atr, _DB_TRAP_MIN), _DB_TRAP_MAX)
    lo_band, hi_band = strike_low / 1.03, strike_low / (1 - trap_tol)
    pivots = [
        k
        for k in range(1, len(window) - 1)
        if lo_band <= window[k].l <= hi_band
        and window[k].l <= window[k - 1].l
        and window[k].l <= window[k + 1].l  # 3-bar swing low in the band
    ]
    # Most recent qualifying pivot that also has a real bounce + separation wins
    # (the support the strike is actually retesting). An earlier pivot without a
    # bounce must not disqualify a valid one further back.
    for k in reversed(pivots):
        between = window[k + 1 :]  # peak / separation between the two lows
        if len(between) < 3:
            continue
        if max(p.h for p in between) < window[k].l * 1.08:  # real bounce (~8%)
            continue
        # A true W: the interim must not print a LOWER low than bottom 1. If it
        # does, bottom 1 was never the support (the deeper low was), so the two
        # "bottoms" are not a matched pair. (This is what wrongly tagged a force
        # bottom on ZS Dec-2024: bottom-1 candidate ~190 in Mar-2024, but price
        # plunged to ~165 in Oct-2024 in between.)
        if min(p.l for p in between) < window[k].l * (1 - _DB_UNDERCUT_TOL):
            continue
        return round(window[k].l, 4), window[k].d
    return None


def _context_flags(
    bars: list[Bar], closes: list[float], m: int, eval_idx: int, strike_low: float
) -> tuple[list[str], float | None, str | None]:
    """The qualifying contexts (TEST_x0SMA / FORCE_BOTTOM) for the formation with
    mother `m`, evaluated with the SMAs at `eval_idx` and the given strike low.
    Also returns the force-bottom's bottom-1 (prior_low, date) when present.

    "Testing" an MA means the coil sits ON it as support: the MA lies inside the
    mother range, or just under it where the false-break strike tags it — the
    floor is the mother low (not the strike low) so a deep flush doesn't sweep in
    every MA far below the coil. Shared by the completed-formation detector and
    the in-progress staged evaluator so both stay in lockstep."""
    mother = bars[m]
    contexts: list[str] = []
    sma20 = _sma(closes, eval_idx, 20)
    sma50 = _sma(closes, eval_idx, 50)
    sma100 = _sma(closes, eval_idx, 100)
    sma150 = _sma(closes, eval_idx, 150)
    sma200 = _sma(closes, eval_idx, 200)
    uptrend = sma50 is not None and sma200 is not None and sma50 > sma200
    zone_lo = max(strike_low, mother.l * (1 - MA_COIL_TOL))
    zone_hi = mother.h
    if uptrend and sma20 is not None and zone_lo <= sma20 <= zone_hi:
        contexts.append("TEST_20SMA")
    if uptrend and sma50 is not None and zone_lo <= sma50 <= zone_hi:
        contexts.append("TEST_50SMA")
    if uptrend and sma100 is not None and zone_lo <= sma100 <= zone_hi:
        contexts.append("TEST_100SMA")
    if uptrend and sma150 is not None and zone_lo <= sma150 <= zone_hi:
        contexts.append("TEST_150SMA")
    if sma200 is not None and zone_lo <= sma200 <= zone_hi:
        contexts.append("TEST_200SMA")
    db = _double_bottom(bars, m, strike_low)
    if db is not None:
        contexts.append("FORCE_BOTTOM")
    prior_low, prior_low_date = db if db is not None else (None, None)
    return contexts, prior_low, prior_low_date


def _exe_bar(b: Bar) -> str | None:
    """Classify a bullish execution bar; None if it isn't one."""
    rng = b.h - b.l
    if rng <= 0:
        return None
    if b.c < b.h - rng / 3:  # must close in the top 1/3 of its range
        return None
    body = abs(b.c - b.o)
    lower_wick = min(b.o, b.c) - b.l
    if lower_wick >= rng * 0.5:
        return "PIN"
    if b.c > b.o and body >= rng * 0.6:
        return "MARK_UP"
    if b.c > b.o:
        return "ICE_CREAM"
    return None


def _find_from_mother(
    bars: list[Bar],
    closes: list[float],
    m: int,
    n: int,
    code: str,
    timeframe: str,
    recent_cutoff: int,
) -> tuple[FsMatch, int] | None:
    """The first completed Bullish FS whose mother bar is at index `m`, or None.

    Returns (match, exe_index). `recent_cutoff` skips formations whose exe bar
    is before that index (used by `detect` for actionability; 0 = keep all)."""
    mother = bars[m]
    if mother.h - mother.l <= 0:
        return None
    # babies: consecutive bars equal-or-within the mother range
    i = m + 1
    while i < n and bars[i].h <= mother.h and bars[i].l >= mother.l:
        i += 1
    if i - (m + 1) < 1:
        return None
    # strike + return, within a cluster of at most 4 bars after babies
    broke = False
    strike_low = mother.l
    strike_date = mother.d
    neutral = 0
    for j in range(i, min(i + 4, n)):
        if bars[j].l < mother.l:
            broke = True
            if bars[j].l < strike_low:
                strike_low = bars[j].l
                strike_date = bars[j].d
        if not broke:
            # A "neutral" bar (doc: it does nothing) may sit between the coil and
            # the strike — allow a bounded number before the break instead of
            # rejecting outright. This is what let a real setup slip through: on
            # ZS weekly, mother 2025-03-07 coils (2 babies) then prints a neutral
            # bar (03-28) before the 04-04/04-11 bear-trap flush that reclaims.
            neutral += 1
            if neutral > MAX_NEUTRAL_BARS:
                break
            continue
        exe = _exe_bar(bars[j])
        if exe and mother.l <= bars[j].c <= mother.h:
            total = j - m + 1
            if not (3 <= total <= 6):
                continue
            if j < recent_cutoff:
                continue  # completed too long ago to act on
            contexts, prior_low_val, prior_low_dt = _context_flags(
                bars, closes, m, j, strike_low
            )
            entry = bars[j].c
            risk = entry - strike_low  # R = entry − stop (stop = strike low)
            match = FsMatch(
                code=code,
                timeframe=timeframe,
                mother_date=mother.d,
                strike_date=strike_date,
                exe_date=bars[j].d,
                exe_bar=exe,
                bars_used=total,
                mother_high=round(mother.h, 4),
                mother_low=round(mother.l, 4),
                strike_low=round(strike_low, 4),
                close=round(entry, 4),
                # Trade plan (doc): stop below the strike low, target 2R.
                target=round(entry + 2 * risk, 4) if risk > 0 else None,
                contexts=contexts,
                valid=bool(contexts),
                prior_low=prior_low_val,
                prior_low_date=prior_low_dt,
            )
            return match, j
    return None


def detect(bars: list[Bar], code: str, timeframe: str) -> FsMatch | None:
    """Most recent completed Bullish FS whose exe bar is recent."""
    n = len(bars)
    if n < 10:
        return None
    closes = [b.c for b in bars]
    cutoff = n - RECENT_BARS
    best: FsMatch | None = None
    for m in range(max(0, n - 14), n - 2):
        found = _find_from_mother(bars, closes, m, n, code, timeframe, cutoff)
        if found and (best is None or found[0].exe_date >= best.exe_date):
            best = found[0]
    return best


def find_all(bars: list[Bar], code: str, timeframe: str) -> list[tuple[FsMatch, int]]:
    """Every completed Bullish FS across the whole series (for backtesting).
    Returns (match, exe_index) sorted by exe bar. No recency filter."""
    n = len(bars)
    if n < 10:
        return []
    closes = [b.c for b in bars]
    out: list[tuple[FsMatch, int]] = []
    for m in range(0, n - 2):
        found = _find_from_mother(bars, closes, m, n, code, timeframe, 0)
        if found:
            out.append(found)
    out.sort(key=lambda t: t[1])
    return out


# ---- in-progress setup evaluation (Trade Chances) ---------------------------

_RETURN_WINDOW = 4  # bars after the coil in which the trap+reclaim must complete
_STAGE_RANK = {"TRIGGERED": 3, "ARMED": 2, "WATCHING": 1, "FAILED": 0}


def _stage_from_mother(
    bars: list[Bar], closes: list[float], m: int, n: int, code: str, timeframe: str
) -> dict | None:
    """Furthest stage reached by the formation whose mother is at index `m`:
    WATCHING (coil, no strike) → ARMED (strike, no EXE) → TRIGGERED (full FS).
    Returns levels + detected contexts, and the FsMatch when TRIGGERED, or None
    if there is no mother/baby coil at `m`. Mirrors `_find_from_mother`'s walk
    but stops at the intermediate stages instead of requiring completion."""
    mother = bars[m]
    if mother.h - mother.l <= 0:
        return None
    i = m + 1
    while i < n and bars[i].h <= mother.h and bars[i].l >= mother.l:
        i += 1
    if i - (m + 1) < 1:
        return None  # no inside baby yet — not a coil
    broke = False
    strike_low = mother.l
    strike_date = mother.d
    neutral = 0
    exe_idx: int | None = None
    for j in range(i, min(i + _RETURN_WINDOW, n)):
        if bars[j].l < mother.l:
            broke = True
            if bars[j].l < strike_low:
                strike_low, strike_date = bars[j].l, bars[j].d
        if not broke:
            neutral += 1
            if neutral > MAX_NEUTRAL_BARS:
                break
            continue
        exe = _exe_bar(bars[j])
        if exe and mother.l <= bars[j].c <= mother.h and 3 <= (j - m + 1) <= 6:
            exe_idx = j
            break

    base = {
        "mother_date": mother.d,
        "mother_high": round(mother.h, 4),
        "mother_low": round(mother.l, 4),
        "strike_low": round(strike_low, 4) if broke else None,
        "strike_date": strike_date if broke else None,
    }

    if exe_idx is not None:
        contexts, plow, pdate = _context_flags(bars, closes, m, exe_idx, strike_low)
        entry = bars[exe_idx].c
        risk = entry - strike_low
        match = FsMatch(
            code=code,
            timeframe=timeframe,
            mother_date=mother.d,
            strike_date=strike_date,
            exe_date=bars[exe_idx].d,
            exe_bar=_exe_bar(bars[exe_idx]) or "",
            bars_used=exe_idx - m + 1,
            mother_high=round(mother.h, 4),
            mother_low=round(mother.l, 4),
            strike_low=round(strike_low, 4),
            close=round(entry, 4),
            target=round(entry + 2 * risk, 4) if risk > 0 else None,
            contexts=contexts,
            valid=bool(contexts),
            prior_low=plow,
            prior_low_date=pdate,
        )
        # Freshness + confirmed-failure: how old is the EXE, and did price hit the
        # stop after it (a sure loss if entered at the EXE close)?
        stopped = any(bars[k].l <= strike_low for k in range(exe_idx + 1, n))
        # Which plan level came FIRST after the EXE: the stop or the 2R target.
        # A bar that touches both is scored as the stop (we can't know the
        # intrabar order, so assume the worse one).
        hit = hit_date = None
        for k in range(exe_idx + 1, n):
            if bars[k].l <= strike_low:
                hit, hit_date = "stop", bars[k].d
                break
            if match.target is not None and bars[k].h >= match.target:
                hit, hit_date = "target", bars[k].d
                break
        # Entered at the EXE close, managed from the next bar.
        from .signal_outcome import score  # local: signal_outcome imports Bar from here

        outcome = score(bars, exe_idx + 1, exe_idx, True, entry, strike_low, match.target, timeframe)
        return {"stage": "TRIGGERED", "match": match, "contexts": contexts,
                "prior_low": plow, "prior_low_date": pdate, "exe_idx": exe_idx,
                "bars_since_exe": (n - 1) - exe_idx, "stopped_out": stopped,
                "hit": hit, "hit_date": hit_date, **outcome, **base}

    # No EXE yet. Contexts are provisional — evaluated at the latest bar with the
    # current support (strike low once the trap prints, else the mother low).
    sl = strike_low if broke else mother.l
    contexts, plow, pdate = _context_flags(bars, closes, m, n - 1, sl)
    window_open = (n - i) < _RETURN_WINDOW  # room left in the return cluster?
    if broke:
        stage = "ARMED" if window_open else "FAILED"
    else:
        stage = "WATCHING" if window_open else "FAILED"
    return {"stage": stage, "match": None, "contexts": contexts,
            "prior_low": plow, "prior_low_date": pdate, "exe_idx": None,
            "bars_since_exe": None, "stopped_out": False, **base}


def _stage_note(st: dict) -> str:
    ctx = ", ".join(c.replace("_", " ").title() for c in st["contexts"]) or (
        "no qualifying context yet"
    )
    stage = st["stage"]
    if stage == "TRIGGERED":
        m = st["match"]
        tgt = f", 2R {m.target}" if m.target is not None else ""
        return (
            f"Bullish {m.exe_bar.replace('_', ' ').lower()} on {m.exe_date} — LONG "
            f"signal. Entry {m.close}, stop {m.strike_low}{tgt}. Context: {ctx}."
        )
    if stage == "ARMED":
        return (
            f"Bear-trap strike printed {st['strike_date']} at {st['strike_low']}; "
            f"waiting for a bullish EXE bar to reclaim the range. Context: {ctx}."
        )
    if stage == "WATCHING":
        return (
            f"Mother+baby coil ({st['mother_low']}–{st['mother_high']}); waiting for "
            f"the bear-trap strike below {st['mother_low']}. Context: {ctx}."
        )
    return "The return window closed with no bullish EXE — the setup did not complete."


def _dict_to_state(d: dict, code: str, timeframe: str, as_of: str | None) -> SetupState:
    return SetupState(
        code=code, timeframe=timeframe, stage=d["stage"], note=_stage_note(d), as_of=as_of,
        mother_date=d["mother_date"], mother_high=d["mother_high"], mother_low=d["mother_low"],
        strike_low=d["strike_low"], strike_date=d["strike_date"], contexts=d["contexts"],
        prior_low=d["prior_low"], prior_low_date=d["prior_low_date"], match=d["match"],
        bars_since_exe=d.get("bars_since_exe"), stopped_out=d.get("stopped_out", False),
        hit=d.get("hit"), hit_date=d.get("hit_date"),
        result=d.get("result"), result_r=d.get("result_r"), result_date=d.get("result_date"),
    )


def evaluate_setup(
    bars: list[Bar], code: str, timeframe: str, anchor: dict | None = None
) -> SetupState:
    """Current stage of the ticker's Force Strike setup.

    With an `anchor` ({mother_date, mother_low}) the SAME formation is
    re-evaluated as new bars append — its stage only advances, or it FAILS when
    the return window closes. Without an anchor, the most advanced recent setup
    is chosen (used when a ticker is first added)."""
    n = len(bars)
    as_of = bars[-1].d if n else None
    if n < 10:
        return SetupState(
            code=code, timeframe=timeframe, stage="NONE", as_of=as_of,
            note="Not enough bars to evaluate a setup.",
        )
    closes = [b.c for b in bars]

    chosen: dict | None = None
    if anchor and anchor.get("mother_date"):
        idx = next((k for k, b in enumerate(bars) if b.d == anchor["mother_date"]), None)
        if idx is not None:
            chosen = _stage_from_mother(bars, closes, idx, n, code, timeframe)
        if chosen is None:
            return SetupState(
                code=code, timeframe=timeframe, stage="FAILED", as_of=as_of,
                note="The tracked mother/baby coil no longer holds.",
            )
    else:
        best_m = -1
        for m in range(max(0, n - 20), n - 1):
            st = _stage_from_mother(bars, closes, m, n, code, timeframe)
            if st is None:
                continue
            better = _STAGE_RANK[st["stage"]] > _STAGE_RANK[chosen["stage"]] if chosen else True
            same = chosen and _STAGE_RANK[st["stage"]] == _STAGE_RANK[chosen["stage"]] and m > best_m
            if better or same:
                chosen, best_m = st, m
        if chosen is None:
            return SetupState(
                code=code, timeframe=timeframe, stage="NONE", as_of=as_of,
                note="No Force Strike coil found in the recent bars.",
            )

    return _dict_to_state(chosen, code, timeframe, as_of).model_copy(
        update={"last_close": round(bars[-1].c, 4)}
    )


# A completed EXE at most this many bars old is still fresh enough to enter; older
# than that, the entry window has passed and the funnel drops it.
_FRESH_BARS = 2


def _actionable_rank(d: dict) -> int | None:
    """Priority of an in-progress setup for the funnel, or None if it is not an
    actionable chance (a stale or already-stopped trigger, a failed coil)."""
    stage = d["stage"]
    if stage == "TRIGGERED":
        if d.get("stopped_out") or d.get("hit") == "target":
            return None  # already resolved: a sure loss, or the move is gone
        if (d.get("bars_since_exe") or 0) > _FRESH_BARS:
            return None  # too late to enter
        return 3
    if stage == "ARMED":
        return 2
    if stage == "WATCHING":
        return 1
    return None


def _best_actionable(bars: list[Bar], code: str, timeframe: str) -> SetupState | None:
    """The single most actionable recent setup for a ticker (a fresh trigger, else
    an armed/watching coil), or None. Prefers a fresh TRIGGERED, then ARMED, then
    WATCHING; ties broken by the most recent mother."""
    n = len(bars)
    if n < 10:
        return None
    closes = [b.c for b in bars]
    best: dict | None = None
    best_key: tuple[int, int] | None = None
    for m in range(max(0, n - 20), n - 1):
        d = _stage_from_mother(bars, closes, m, n, code, timeframe)
        if d is None:
            continue
        rank = _actionable_rank(d)
        if rank is None:
            continue
        key = (rank, m)
        if best_key is None or key > best_key:
            best, best_key = d, key
    return _dict_to_state(best, code, timeframe, bars[-1].d) if best else None


def scan_setups(
    client, session: Session, codes: list[str], timeframe: str
) -> list[SetupState]:
    """Actionable Force Strike chances for a set of codes — fresh triggers plus
    armed/watching coils, with stale and already-failed setups dropped. Same
    candle-loading as `scan`."""
    start = (
        date.today() - timedelta(days=_LOOKBACK_DAYS.get(timeframe, LOOKBACK_DAYS))
    ).isoformat()
    out: list[SetupState] = []
    for code in codes:
        try:
            rows = get_candles(client, session, code, start)
        except MoomooError as exc:
            log.warning("scan_setups candles [%s] failed, cache only: %s", code, exc)
            rows = read_cached(session, code, start)
        # Drop a daily bar synced mid-session: a signal read off a candle that
        # hasn't closed can vanish at the close (COIN/CRWV 2026-10-02).
        bars = bars_from_rows(drop_unsettled(rows), timeframe)
        # Skip a code whose cached tail is stale so an old coil/trigger isn't
        # surfaced as an actionable chance "now".
        if bars and is_stale(bars[-1].d, timeframe):
            continue
        st = _best_actionable(bars, code, timeframe)
        if st is not None:
            out.append(st)
    order = {"TRIGGERED": 0, "ARMED": 1, "WATCHING": 2}
    out.sort(key=lambda s: (order.get(s.stage, 9), s.bars_since_exe or 0))
    return out


def bars_from_rows(rows, timeframe: str) -> list[Bar]:
    """Cached candle rows → clean OHLC bars. Daily/weekly bars are keyed by
    date; intraday bars keep the full 'YYYY-MM-DD HH:MM:SS' key so many bars
    per day stay distinct. Weekly is resampled from the daily cache."""
    intraday = timeframe in ("15m", "30m", "60m", "1h")
    bars = [
        Bar(
            r.time_key if intraday else r.time_key[:10],
            r.open, r.high, r.low, r.close, r.volume or 0.0,
        )
        for r in rows
        if r.open is not None
        and r.high is not None
        and r.low is not None
        and r.close is not None
    ]
    return _weekly(bars) if timeframe == "WEEK" else bars


def scan(
    client, session: Session, codes: list[str], timeframe: str, cache_only: bool = False
) -> list[FsMatch]:
    start = (
        date.today() - timedelta(days=_LOOKBACK_DAYS.get(timeframe, LOOKBACK_DAYS))
    ).isoformat()
    out: list[FsMatch] = []
    for code in codes:
        try:
            rows = get_candles(client, session, code, start, cache_only=cache_only)
        except MoomooError as exc:
            log.warning("fs scan candles [%s] failed, cache only: %s", code, exc)
            rows = read_cached(session, code, start)
        # Drop a daily bar synced mid-session: a signal read off a candle that
        # hasn't closed can vanish at the close (COIN/CRWV 2026-10-02).
        bars = bars_from_rows(drop_unsettled(rows), timeframe)
        # Skip a code whose cached tail is stale (see is_stale) so an old setup
        # isn't surfaced as current.
        if bars and is_stale(bars[-1].d, timeframe):
            continue
        match = detect(bars, code, timeframe)
        if match is not None:
            out.append(match)
    # valid (context-confirmed) first, most recent exe bar first within each
    out.sort(key=lambda x: x.exe_date, reverse=True)
    out.sort(key=lambda x: not x.valid)
    return out


def evaluate_code(
    client, session: Session, code: str, timeframe: str, anchor: dict | None = None
) -> SetupState:
    """Load `code`'s cached candles (fetching only the missing tail) and return
    the current setup stage. Same candle-loading as `scan`, one code at a time —
    used by the Trade Chances verify."""
    start = (
        date.today() - timedelta(days=_LOOKBACK_DAYS.get(timeframe, LOOKBACK_DAYS))
    ).isoformat()
    try:
        rows = get_candles(client, session, code, start)
    except MoomooError as exc:
        log.warning("setup eval candles [%s] failed, cache only: %s", code, exc)
        rows = read_cached(session, code, start)
    bars = bars_from_rows(drop_unsettled(rows), timeframe)
    return evaluate_setup(bars, code, timeframe, anchor)
