"""Bounce strategy detector (strategies: bounce, bounce_basic).

Rules transcribed from the strategy document (Bounce Strategy chapter) and
validated against the published course summaries:

LONG side (SHORT is the exact mirror):
  1. Confirmed uptrend — EMA18 > EMA50 > EMA100 > EMA200 at the reversal bar.
     Rule 1 is the ONLY difference between the two strategies that share this
     detector: `bounce` enforces it, `bounce_basic` (require_stack=False)
     takes the bounce in any trend. Either way the stack is evaluated and
     reported as the TREND_STACKED context, so the two are comparable.
  2. Price bounces off the 50 / 100 / 150 / 200 EMA: a REVERSAL candle whose
     shadow extends below the EMA. Three documented variants:
       PIN            single bullish pin bar — body above the EMA, long lower
                      tail through it (dojis count).
       TWO_CANDLE     body above the EMA, shadow below the EMA AND below the
                      previous candle's low.
       TRADE_THROUGH  the reversal candle closes below the EMA; the
                      confirmation closes back above it.
     Bouncing off the 18 EMA is allowed only when MACD(18,50,9) AND
     MACD(50,100,9) both have line & signal above zero with line > signal.
  3. CONFIRMATION candle: bullish, HIGHER low than the reversal low, closes
     above the reversal high (and above the EMA — matters for trade-through).
  4. Setup filters (make the signal `valid`):
       STOCH_OS  slow stochastic (5,3,3) %K/%D below 30 at the reversal, or a
                 fresh bullish cross out of oversold within the last 3 bars.
       MACD_OK   MACD(50,100,9) line above signal, or no bearish cross within
                 the last 5 bars.
  5. Trade plan: entry = stop order a few cents above the confirmation high;
     stop = below the confirmation low (SL1) unless that risk is under 1 ATR,
     then below the reversal low (SL2). Target 2.5R. Quality flags recorded
     as contexts: EMA_TESTED_2X, WAVE_TREND (higher lows / lower highs),
     RISK_1_1p5_ATR (1R within 1–1.5 ATR, the doc's ideal band).
"""
from __future__ import annotations

import logging
from collections.abc import Sequence
from datetime import date, timedelta

from sqlalchemy.orm import Session

from ..moomoo_client import MoomooError
from ..schemas import BounceMatch, PricePoint
from .force_strike_service import Bar, bars_from_rows, is_stale
from .kline_service import drop_unsettled, get_candles, read_cached

log = logging.getLogger("bounce")

RECENT_BARS = 4  # confirmation must be within the last N bars to be actionable
# History to pull for live detection. DAY carries ~1000 bars so the 200-EMA is
# fully converged (see backtest_service._WARMUP_DAYS): a shorter window reports a
# lower EMA200 and would flag different bounces here than the backtest does off
# the same bars. Weekly/intraday keep best-effort spans (data / quota bound).
_LOOKBACK_DAYS = {"DAY": 1400, "WEEK": 2600, "15m": 25, "30m": 35, "60m": 60, "1h": 60}
# Entry/stop offset beyond the trigger candle ("3–5 cents" in the doc).
_TICK_OFF = 0.05
# How price must have ARRIVED at the EMA for the test to be a bounce rather
# than a cross. A close within ±2% of the EMA is "at" it and says nothing about
# which side price came from; we walk back up to 20 bars looking for one that
# was decisively clear of it.
_APPROACH_BAND = 0.02
_APPROACH_LOOKBACK = 20
# Chop / weak-support guard: if EVERY one of the last `_CHOP_LOOKBACK` bars up to
# and including the confirmation closed within ±`_CHOP_BAND` of the tested EMA,
# price has been coiling ON the line rather than pulling back to it from clear
# air — thin support that whipsaws the stop. Flagged as the EMA_CHOP context so a
# backtest filter can skip it (or demand a breakout buffer bar first).
# Lookback 4 (not 5) chosen by sweep: across the 12 recommended tickers the
# SKIP_CHOP (coil & untested) lift was +$232 at 4 bars vs only +$44 at 5, while 4
# consecutive glued bars + the confirmation is still a genuine coil (3 bars lifts
# more, +$328, but flags ~30% of trades — too loose to still mean "coiling").
_CHOP_BAND = 0.02
_CHOP_LOOKBACK = 4
# Near-EMA bounce (opt-in `include_near`): a pullback whose low comes down to
# WITHIN this band just ABOVE the EMA without piercing it, on a bullish candle
# that makes a fresh local low — a test of the line as support from above. The
# standard formations all require the shadow to pierce the EMA; this adds the
# "approached but didn't quite touch, then went up" case. Tunable; measured
# examples sat +0.7% to +6% above the line.
_NEAR_BAND = 0.03
# The EMAs a bounce may be traded off. 18 needs the MACD gates.
_BOUNCE_EMAS: list[tuple[str, int]] = [
    ("EMA50", 50),
    ("EMA100", 100),
    ("EMA150", 150),
    ("EMA200", 200),
    ("EMA18", 18),
]


# ---- indicator math ----------------------------------------------------------


def ema_series(vals: list[float], n: int) -> list[float | None]:
    """Standard EMA seeded with the SMA of the first n values."""
    out: list[float | None] = [None] * len(vals)
    if len(vals) < n:
        return out
    k = 2 / (n + 1)
    seed = sum(vals[:n]) / n
    out[n - 1] = seed
    prev = seed
    for i in range(n, len(vals)):
        prev = vals[i] * k + prev * (1 - k)
        out[i] = prev
    return out


def _sma_of(vals: list[float | None], n: int) -> list[float | None]:
    out: list[float | None] = [None] * len(vals)
    for i in range(len(vals)):
        seg = vals[i - n + 1 : i + 1] if i + 1 >= n else []
        if seg and all(v is not None for v in seg):
            out[i] = sum(v for v in seg if v is not None) / n
    return out


def stochastic(bars: list[Bar], k_period: int = 5, k_smooth: int = 3, d_smooth: int = 3):
    """Slow stochastic (5,3,3): raw %K over `k_period`, smoothed by `k_smooth`,
    %D = SMA(`d_smooth`) of %K. Returns (%K, %D) series."""
    n = len(bars)
    raw: list[float | None] = [None] * n
    for i in range(k_period - 1, n):
        seg = bars[i - k_period + 1 : i + 1]
        hh = max(b.h for b in seg)
        ll = min(b.l for b in seg)
        raw[i] = 50.0 if hh == ll else (bars[i].c - ll) / (hh - ll) * 100
    k = _sma_of(raw, k_smooth)
    d = _sma_of(k, d_smooth)
    return k, d


def macd_series(closes: list[float], fast: int, slow: int, signal: int):
    """MACD line = EMA(fast) − EMA(slow); signal = EMA(signal) of the line.
    Returns (line, signal) series."""
    ef = ema_series(closes, fast)
    es = ema_series(closes, slow)
    line: list[float | None] = [
        (f - s) if f is not None and s is not None else None for f, s in zip(ef, es)
    ]
    # EMA of the line, seeded on the first `signal` non-None values.
    sig: list[float | None] = [None] * len(line)
    vals = [(i, v) for i, v in enumerate(line) if v is not None]
    if len(vals) >= signal:
        k = 2 / (signal + 1)
        seed_idx = vals[signal - 1][0]
        prev = sum(v for _, v in vals[:signal]) / signal
        sig[seed_idx] = prev
        for i in range(seed_idx + 1, len(line)):
            if line[i] is None:
                continue
            prev = line[i] * k + prev * (1 - k)
            sig[i] = prev
    return line, sig


def atr_series(bars: list[Bar], n: int = 14) -> list[float | None]:
    """ATR(14), Wilder smoothing."""
    out: list[float | None] = [None] * len(bars)
    if len(bars) < n + 1:
        return out
    trs: list[float] = [0.0]
    for i in range(1, len(bars)):
        b, p = bars[i], bars[i - 1]
        trs.append(max(b.h - b.l, abs(b.h - p.c), abs(b.l - p.c)))
    prev = sum(trs[1 : n + 1]) / n
    out[n] = prev
    for i in range(n + 1, len(bars)):
        prev = (prev * (n - 1) + trs[i]) / n
        out[i] = prev
    return out


# ---- detector ----------------------------------------------------------------


class _Ind:
    """All indicator series for one bar list, computed once per code."""

    def __init__(self, bars: list[Bar]):
        closes = [b.c for b in bars]
        self.ema = {n: ema_series(closes, n) for n in (18, 50, 100, 150, 200)}
        self.k, self.d = stochastic(bars)
        self.macd, self.macd_sig = macd_series(closes, 50, 100, 9)
        self.macd18, self.macd18_sig = macd_series(closes, 18, 50, 9)
        self.atr = atr_series(bars)


def _stacked(ind: _Ind, i: int, long: bool) -> bool:
    """Confirmed trend: EMA18>50>100>200 (long) / EMA18<50<100<200 (short)."""
    vs = [ind.ema[n][i] for n in (18, 50, 100, 200)]
    if any(v is None for v in vs):
        return False
    pairs = zip(vs, vs[1:])
    return all(a > b for a, b in pairs) if long else all(a < b for a, b in pairs)


def _approached_from_correct_side(
    bars: list[Bar], ema: list[float | None], rev: int, long: bool
) -> bool:
    """Did price arrive at the EMA from the side that makes this a TEST?

    A bounce is a test and rejection: for a LONG, price must be ABOVE the EMA
    and come DOWN to it (support); for a SHORT, BELOW it and come UP to it
    (resistance). Without this, the candle geometry alone can't tell a bounce
    from a CROSS — a stock that has traded above its 150 EMA for months and
    finally breaks down through it prints exactly the same shape as a rally
    that gets rejected at the same line, and the detector used to trade the
    breakdown short.

    "Which side did it come from" is answered by the last bar that closed
    DECISIVELY clear of the EMA (outside a ±`_APPROACH_BAND` envelope). The
    band matters: an overshoot that dips a bar or two through the line is still
    a test of it, and only counting bars outside the envelope keeps those from
    being read as "price was already below".
    """
    for j in range(rev - 1, max(-1, rev - 1 - _APPROACH_LOOKBACK), -1):
        v = ema[j]
        if v is None:
            continue
        band = v * _APPROACH_BAND
        if bars[j].c > v + band:
            return long  # came from above -> a support test, i.e. a long
        if bars[j].c < v - band:
            return not long  # came from below -> a resistance test, i.e. a short
    # Price has been glued to the EMA for the whole lookback: there is no
    # approach to speak of, so there is nothing to bounce off.
    return False


def _ema_chop(bars: list[Bar], ema: list[float | None], conf: int) -> bool:
    """Weak / chop-y EMA support: every one of the last `_CHOP_LOOKBACK` bars up
    to AND INCLUDING the confirmation closed within ±`_CHOP_BAND` of the tested
    EMA. Price has been glued to the line (a coil), not pulled back to it from
    clear air, so the 'bounce' has no real support behind it and the stop — set
    just under the swing — sits inside the noise and gets whipsawed."""
    start = conf - _CHOP_LOOKBACK
    if start < 0:
        return False
    for j in range(start, conf + 1):
        v = ema[j]
        if v is None or abs(bars[j].c - v) > _CHOP_BAND * v:
            return False
    return True


def _pattern(
    bars: list[Bar], rev: int, ema_v: float, long: bool, include_near: bool = False
) -> str | None:
    """Classify the reversal candle at index `rev` against the tested EMA."""
    b = bars[rev]
    rng = b.h - b.l
    if rng <= 0:
        return None
    if long:
        if b.l >= ema_v:  # the shadow did NOT pierce the EMA
            # Near-EMA bounce (opt-in): the low came down to within _NEAR_BAND
            # just ABOVE the line without piercing, on a bullish candle that made
            # a fresh local low (a genuine pullback to test support, not price
            # merely hugging the line). Off by default.
            if (
                include_near
                and (b.l - ema_v) <= _NEAR_BAND * ema_v
                and b.c > b.o
                and rev >= 1
                and b.l <= bars[rev - 1].l
            ):
                return "NEAR"
            return None
        body_lo = min(b.o, b.c)
        tail = body_lo - b.l
        if body_lo >= ema_v and tail >= rng * 0.6:
            return "PIN"
        if body_lo >= ema_v and rev >= 1 and b.l < bars[rev - 1].l:
            return "TWO_CANDLE"
        if b.c < ema_v:
            return "TRADE_THROUGH"
        # Body STRADDLES the EMA: opened under it, closed back over it. The
        # three patterns above all assume the body sits cleanly on one side, so
        # this — the strongest bounce candle there is, a full intrabar reclaim —
        # used to fall straight through the gap between them.
        if b.o < ema_v:
            return "RECLAIM"
        return None
    # short mirror: shadow pierces the EMA from below
    if b.h <= ema_v:
        if (
            include_near
            and (ema_v - b.h) <= _NEAR_BAND * ema_v
            and b.c < b.o
            and rev >= 1
            and b.h >= bars[rev - 1].h
        ):
            return "NEAR"
        return None
    body_hi = max(b.o, b.c)
    tail = b.h - body_hi
    if body_hi <= ema_v and tail >= rng * 0.6:
        return "PIN"
    if body_hi <= ema_v and rev >= 1 and b.h > bars[rev - 1].h:
        return "TWO_CANDLE"
    if b.c > ema_v:
        return "TRADE_THROUGH"
    if b.o > ema_v:  # straddling body, closed back under — see the long side
        return "RECLAIM"
    return None


def _stoch_ok(ind: _Ind, rev: int, long: bool) -> bool:
    """Oversold (<30) / overbought (>70) at the reversal, or a fresh cross out
    of that zone within the last 3 bars."""
    k, d = ind.k[rev], ind.d[rev]
    if k is None or d is None:
        return False
    if long:
        if k < 30 or d < 30:
            return True
        if k > d:  # crossed bullish recently, out of oversold
            for j in range(max(1, rev - 3), rev + 1):
                kj, dj, kp, dp = ind.k[j], ind.d[j], ind.k[j - 1], ind.d[j - 1]
                if None in (kj, dj, kp, dp):
                    continue
                if kp <= dp and kj > dj and min(kp, kj) < 35:
                    return True
        return False
    if k > 70 or d > 70:
        return True
    if k < d:
        for j in range(max(1, rev - 3), rev + 1):
            kj, dj, kp, dp = ind.k[j], ind.d[j], ind.k[j - 1], ind.d[j - 1]
            if None in (kj, dj, kp, dp):
                continue
            if kp >= dp and kj < dj and max(kp, kj) > 65:
                return True
    return False


def _macd_ok(ind: _Ind, conf: int, long: bool) -> bool:
    """MACD(50,100,9) on the right side, or no adverse cross in the last 5 bars."""
    m, s = ind.macd[conf], ind.macd_sig[conf]
    if m is None or s is None:
        return False
    if (m > s) if long else (m < s):
        return True
    for j in range(max(1, conf - 4), conf + 1):  # adverse cross within last 5 bars?
        mj, sj, mp, sp = ind.macd[j], ind.macd_sig[j], ind.macd[j - 1], ind.macd_sig[j - 1]
        if None in (mj, sj, mp, sp):
            continue
        crossed = (mp >= sp and mj < sj) if long else (mp <= sp and mj > sj)
        if crossed:
            return False
    return True  # adverse but the cross is old (≥5 bars)


def _ema18_gate(ind: _Ind, i: int, long: bool) -> bool:
    """18 EMA bounces need MACD(18,50,9) AND MACD(50,100,9): line & signal on
    the right side of zero, line beyond signal."""
    for line, sig in ((ind.macd18, ind.macd18_sig), (ind.macd, ind.macd_sig)):
        m, s = line[i], sig[i]
        if m is None or s is None:
            return False
        ok = (m > 0 and s > 0 and m > s) if long else (m < 0 and s < 0 and m < s)
        if not ok:
            return False
    return True


def _ema_touch_points(
    bars: list[Bar], ema: list[float | None], rev: int, long: bool
) -> list[tuple[str, float]]:
    """Prior *directional* tests of the tested EMA in the ~60 bars before the
    setup (doc: 'EMA has been tested before (at least 2 times prior)'). Each
    test is returned as (date, EMA value at that bar); ≥2 is the EMA_TESTED_2X
    evidence.

    A test only counts when it matches the trade's direction — for a LONG the
    EMA must be tested as SUPPORT, for a SHORT as RESISTANCE. Price merely
    trading through the line the *other* way is not a test of the same thing:
      1. the bar's range touches the EMA (low ≤ EMA ≤ high), AND
      2. price ARRIVED from the correct side (from above for a long support
         test / from below for a short resistance test) — same
         `_approached_from_correct_side` gate the live reversal uses, AND
      3. the bar CLOSED back on that side (held the level: close ≥ EMA for a
         long, close ≤ EMA for a short) — so a candle that only pokes the line
         with a wick from the wrong side, or slices straight through it, is not
         counted.
    """
    out: list[tuple[str, float]] = []
    for j in range(max(0, rev - 60), max(0, rev - 2)):
        v = ema[j]
        if v is None or not (bars[j].l <= v <= bars[j].h):
            continue
        if not _approached_from_correct_side(bars, ema, j, long):
            continue
        if (bars[j].c < v) if long else (bars[j].c > v):
            continue
        out.append((bars[j].d, round(v, 4)))
    return out


def _wave_pivot_points(bars: list[Bar], rev: int, long: bool) -> list[tuple[str, float]]:
    """The swing lows (long) / highs (short) in the ~40 bars before the setup,
    as (date, price). The last two decide the wave: ascending lows = higher
    lows (uptrend intact), descending highs = lower highs (downtrend intact)."""
    out: list[tuple[str, float]] = []
    for j in range(max(1, rev - 40), rev - 1):
        if long:
            if bars[j].l <= bars[j - 1].l and bars[j].l <= bars[j + 1].l:
                out.append((bars[j].d, round(bars[j].l, 4)))
        else:
            if bars[j].h >= bars[j - 1].h and bars[j].h >= bars[j + 1].h:
                out.append((bars[j].d, round(bars[j].h, 4)))
    return out


def _wave_ok(pivots: list[tuple[str, float]], long: bool) -> bool:
    """Higher-lows (long) / lower-highs (short) on the last two swing pivots."""
    if len(pivots) < 2:
        return False
    return pivots[-1][1] > pivots[-2][1] if long else pivots[-1][1] < pivots[-2][1]


def _match_at(
    bars: list[Bar],
    ind: _Ind,
    conf: int,
    code: str,
    timeframe: str,
    long: bool,
    require_stack: bool = True,
    emas: Sequence[str] | None = None,
    include_near: bool = False,
) -> BounceMatch | None:
    """A completed bounce whose CONFIRMATION candle is at index `conf`.

    `require_stack=False` is the "Bounce Basic" variant: rule 1 (the confirmed
    EMA-stack trend) is not enforced, so any EMA bounce qualifies regardless of
    trend. The stack is still evaluated and recorded as the TREND_STACKED
    context, so basic-variant results stay comparable with the strict ones.
    """
    rev = conf - 1
    if rev < 1:
        return None
    rb, cb = bars[rev], bars[conf]
    stacked = _stacked(ind, rev, long)
    if require_stack and not stacked:
        return None
    # Confirmation candle: bullish, a HIGHER low than the reversal, and a close
    # that takes back the reversal candle's BODY (mirror for shorts).
    #
    # Body, not the whole high: the reversal candle at a support test often
    # spikes intraday and closes well below its own high, and demanding the
    # next close clear that wick throws away the confirmation. Clearing the
    # body is what says buyers took the candle back; clearing the high as well
    # is a stronger version of the same thing, recorded as STRONG_CONFIRM so it
    # stays measurable instead of silently gating the signal.
    if long:
        if not (cb.c > cb.o and cb.l > rb.l and cb.c > max(rb.o, rb.c)):
            return None
    else:
        if not (cb.c < cb.o and cb.h < rb.h and cb.c < min(rb.o, rb.c)):
            return None

    # which EMA is being tested (main EMAs first; 18 needs its MACD gates).
    # `emas` restricts the search: a bar that would have matched a higher-
    # priority EMA is then tested against the selected ones only, so a run
    # limited to e.g. the 200 reports 200-EMA bounces and nothing else.
    found: tuple[str, float, str] | None = None
    for name, n in _BOUNCE_EMAS:
        if emas is not None and name not in emas:
            continue
        v = ind.ema[n][rev]
        if v is None:
            continue
        pat = _pattern(bars, rev, v, long, include_near)
        if pat is None:
            continue
        # Geometry alone can't tell a bounce from a cross — see the docstring.
        if not _approached_from_correct_side(bars, ind.ema[n], rev, long):
            continue
        # the confirmation must close back on the right side of the EMA
        cv = ind.ema[n][conf]
        if cv is None or ((cb.c <= cv) if long else (cb.c >= cv)):
            continue
        # The 18 EMA's double-MACD gate is a TREND requirement — it only lets
        # the fastest EMA be traded when momentum already agrees. Bounce Basic
        # is defined as the bounce without the trend filter, so it does not
        # apply there; the strict Bounce still enforces it.
        if require_stack and name == "EMA18" and not _ema18_gate(ind, rev, long):
            continue
        found = (name, v, pat)
        break
    if found is None:
        return None
    ema_name, ema_v, pattern = found

    # trade plan: entry beyond the confirmation; SL1 unless its risk < 1 ATR
    atr = ind.atr[conf]
    if long:
        entry = cb.h + _TICK_OFF
        sl1, sl2 = cb.l - _TICK_OFF, rb.l - _TICK_OFF
        stop, stop_kind = sl1, "SL1_CONFIRM"
        if atr is not None and (entry - sl1) < atr:
            stop, stop_kind = sl2, "SL2_REVERSAL"
        risk = entry - stop
        target = entry + 2.5 * risk if risk > 0 else None
    else:
        entry = cb.l - _TICK_OFF
        sl1, sl2 = cb.h + _TICK_OFF, rb.h + _TICK_OFF
        stop, stop_kind = sl1, "SL1_CONFIRM"
        if atr is not None and (sl1 - entry) < atr:
            stop, stop_kind = sl2, "SL2_REVERSAL"
        risk = stop - entry
        target = entry - 2.5 * risk if risk > 0 else None
    if risk <= 0:
        return None

    contexts: list[str] = []
    if stacked:
        contexts.append("TREND_STACKED")
    # The confirmation also closed beyond the reversal's extreme, not just its
    # body — the doc's strong form of the rule.
    if (cb.c > rb.h) if long else (cb.c < rb.l):
        contexts.append("STRONG_CONFIRM")
    if _stoch_ok(ind, rev, long):
        contexts.append("STOCH_OS" if long else "STOCH_OB")
    # Context is judged at the REVERSAL bar, like the stochastics check — that
    # is the candle the setup is built on.
    if _macd_ok(ind, rev, long):
        contexts.append("MACD_OK")
    ema_series = ind.ema[dict(_BOUNCE_EMAS)[ema_name]]
    ema_touches = _ema_touch_points(bars, ema_series, rev, long)
    if len(ema_touches) >= 2:
        contexts.append("EMA_TESTED_2X")
    # Coiling ON the EMA (see _ema_chop) — weak support that whipsaws the stop.
    if _ema_chop(bars, ema_series, conf):
        contexts.append("EMA_CHOP")
    wave_pivots = _wave_pivot_points(bars, rev, long)
    if _wave_ok(wave_pivots, long):
        contexts.append("WAVE_TREND")
    if atr is not None and atr <= risk <= 1.5 * atr:
        contexts.append("RISK_1_1p5_ATR")
    valid = ("STOCH_OS" in contexts or "STOCH_OB" in contexts) and "MACD_OK" in contexts

    return BounceMatch(
        code=code,
        timeframe=timeframe,
        direction="LONG" if long else "SHORT",
        ema=ema_name,
        ema_value=round(ema_v, 4),
        pattern=pattern,
        reversal_date=rb.d,
        confirm_date=cb.d,
        reversal_low=round(rb.l, 4),
        reversal_high=round(rb.h, 4),
        confirm_low=round(cb.l, 4),
        confirm_high=round(cb.h, 4),
        entry=round(entry, 4),
        stop=round(stop, 4),
        stop_kind=stop_kind,
        target=round(target, 4) if target is not None else None,
        stoch_k=round(ind.k[rev], 2) if ind.k[rev] is not None else None,
        stoch_d=round(ind.d[rev], 2) if ind.d[rev] is not None else None,
        atr=round(atr, 4) if atr is not None else None,
        contexts=contexts,
        valid=valid,
        wave_pivots=[PricePoint(date=d, price=p) for d, p in wave_pivots],
        ema_touches=[PricePoint(date=d, price=p) for d, p in ema_touches],
    )


def find_all(
    bars: list[Bar],
    code: str,
    timeframe: str,
    direction: str = "BOTH",
    require_stack: bool = True,
    emas: Sequence[str] | None = None,
    include_near: bool = False,
) -> list[tuple[BounceMatch, int]]:
    """Every completed bounce across the series (for backtesting), sorted by
    the confirmation index. `direction`: LONG / SHORT / BOTH.
    `require_stack=False` = the Bounce Basic variant (no trend filter).
    `emas` = which EMAs may be traded off (None / empty = all of them), so a
    backtest can measure one EMA at a time instead of every bounce at once."""
    n = len(bars)
    if n < 60:
        return []
    ind = _Ind(bars)
    out: list[tuple[BounceMatch, int]] = []
    for conf in range(2, n):
        for long in (True, False):
            if direction == "LONG" and not long:
                continue
            if direction == "SHORT" and long:
                continue
            m = _match_at(bars, ind, conf, code, timeframe, long, require_stack, emas, include_near)
            if m is not None:
                out.append((m, conf))
                break  # a bar can't be both a long and a short confirmation
    return out


def detect(
    bars: list[Bar], code: str, timeframe: str, require_stack: bool = True
) -> BounceMatch | None:
    """Most recent completed bounce whose confirmation bar is recent."""
    n = len(bars)
    if n < 60:
        return None
    ind = _Ind(bars)
    for conf in range(n - 1, max(1, n - 1 - RECENT_BARS), -1):
        for long in (True, False):
            m = _match_at(bars, ind, conf, code, timeframe, long, require_stack)
            if m is not None:
                return m
    return None


def scan(
    client,
    session: Session,
    codes: list[str],
    timeframe: str,
    require_stack: bool = True,
    cache_only: bool = False,
) -> list[BounceMatch]:
    start = (
        date.today() - timedelta(days=_LOOKBACK_DAYS.get(timeframe, 700))
    ).isoformat()
    out: list[BounceMatch] = []
    for code in codes:
        try:
            rows = get_candles(client, session, code, start, cache_only=cache_only)
        except MoomooError as exc:
            log.warning("bounce scan candles [%s] failed, cache only: %s", code, exc)
            rows = read_cached(session, code, start)
        # Drop a daily bar synced mid-session: a signal read off a candle that
        # hasn't closed can vanish at the close (COIN/CRWV 2026-10-02).
        bars = bars_from_rows(drop_unsettled(rows), timeframe)
        # Freshness gate: skip a code whose cached tail is stale (failed to
        # refresh), so a weeks-old bounce isn't surfaced as printing "now".
        if bars and is_stale(bars[-1].d, timeframe):
            continue
        m = detect(bars, code, timeframe, require_stack)
        if m is not None:
            out.append(m)
    out.sort(key=lambda x: x.confirm_date, reverse=True)
    out.sort(key=lambda x: not x.valid)
    return out
