"""Breakout from Base (BFB) detector — strategy id `breakout_from_base`.

Long only (first cut). Rules transcribed from `Trading Strategies.docx`
("Breakout from Base (BFB)") and enforced as literally as a price-only backtest
allows:

  FORMATION (the base + the trigger)
    * A consolidation under a FLAT-TOP resistance: swing highs at ≈the same
      level (within `RES_TOL`), the level tagged at least `TOUCH_MIN` (3) times.
    * The base's closes stay under the resistance (it really is resistance) and
      its lows hold (same-or-higher lows — no breakdown mid-base).
    * Enough length: at least `BASE_MIN` bars from the first touch to the break
      ("the longer it ranges, the harder it breaks").
    * A BREAKOUT CANDLE whose whole body clears the level: open AND close above
      resistance, and it is the FIRST close above it (a fresh break).
    * Not overextended: the breakout close is within `MAX_EXT_ATR` × ATR of the
      20 EMA (the doc's "breakout candle must be near / touching the 20 EMA").

  CONTEXT (makes the signal `valid`; gated by the backtest's require_context)
    * Confirmed uptrend: 20 EMA > 40 EMA, AND (50 SMA > 150 SMA OR price > the
      200 SMA with the 200 SMA sloping up).
    * At least 1 of 3 momentum indicators bullish: Force Index(13) > 0, MACD
      (12,26,9) line above its signal, or Parabolic SAR below price.

  PLAN
    * Entry: buy-stop a few cents above the breakout candle's high.
    * Stop: 1.5 ATR below the resistance level.  Target: 2R.

The S&P-500 / sector market filter in the doc is intentionally out of scope for
a single-stock price backtest (there is no index feed in the engine); it is
documented on the strategy card as an operator check.  SMAs/EMAs here are the
TRUE values from cached closes, not the screener's MA60/MA120/MA250 proxies.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta

from sqlalchemy.orm import Session

from ..moomoo_client import MoomooError
from ..schemas import BfbMatch, PricePoint
from .force_strike_service import Bar, bars_from_rows, is_stale
from .kline_service import drop_unsettled, get_candles, read_cached

log = logging.getLogger("bfb")

# ---- tunables (defaults; a later pass can expose them like the bounce EMAs) --
BASE_MAX = 180   # bars to look back for the base (≈9 months daily)
BASE_MIN = 20    # min bars from first resistance touch to the breakout
RES_TOL = 0.03   # a swing high within 3% of the top counts as touching resistance
TOUCH_MIN = 3    # resistance must be tested at least this many times
TOUCH_GAP = 2    # touches must be ≥ this many bars apart (not one 3-bar spike)
MAX_RANGE = 0.40 # base height (R − base_low)/R must be ≤ this (a range, not a swing)
LOW_TOL = 0.06   # recent-half base lows may sit at most this far under the earlier half
MAX_EXT_ATR = 3.0  # breakout close must be within this × ATR of the 20 EMA (near it)
SLOPE_LOOKBACK = 20  # bars over which the 200 SMA must be rising for the price>200 path
ATR_PERIOD = 14

LOOKBACK_DAYS = 420
_LOOKBACK_DAYS = {"DAY": 420, "WEEK": 1825, "15m": 25, "30m": 35, "60m": 60, "1h": 60}
RECENT_BARS = 6  # `detect` only surfaces a breakout this fresh


# ---- indicator series (computed once per code) ------------------------------


def _ema(vals: list[float], period: int) -> list[float | None]:
    """EMA seeded with the SMA of the first `period` values; None before that."""
    out: list[float | None] = [None] * len(vals)
    if len(vals) < period:
        return out
    seed = sum(vals[:period]) / period
    out[period - 1] = seed
    k = 2 / (period + 1)
    prev = seed
    for i in range(period, len(vals)):
        prev = vals[i] * k + prev * (1 - k)
        out[i] = prev
    return out


def _sma_series(vals: list[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(vals)
    run = 0.0
    for i, v in enumerate(vals):
        run += v
        if i >= period:
            run -= vals[i - period]
        if i >= period - 1:
            out[i] = run / period
    return out


def _atr_series(bars: list[Bar], period: int = ATR_PERIOD) -> list[float | None]:
    """Wilder ATR. TR uses the prior close, so it is None on bar 0."""
    n = len(bars)
    tr: list[float] = [0.0] * n
    for i in range(n):
        if i == 0:
            tr[i] = bars[i].h - bars[i].l
        else:
            pc = bars[i - 1].c
            tr[i] = max(bars[i].h - bars[i].l, abs(bars[i].h - pc), abs(bars[i].l - pc))
    out: list[float | None] = [None] * n
    if n <= period:
        return out
    seed = sum(tr[1 : period + 1]) / period  # first ATR = mean of TRs 1..period
    out[period] = seed
    prev = seed
    for i in range(period + 1, n):
        prev = (prev * (period - 1) + tr[i]) / period  # Wilder smoothing
        out[i] = prev
    return out


def _macd_hist(closes: list[float]) -> list[float | None]:
    """MACD(12,26,9): line − signal. >0 means the line is above its signal
    (bullish side) — all this detector needs of the three momentum gates."""
    e12 = _ema(closes, 12)
    e26 = _ema(closes, 26)
    line: list[float | None] = [
        (a - b) if (a is not None and b is not None) else None for a, b in zip(e12, e26)
    ]
    # signal = EMA9 of the (defined) MACD-line values, placed back on their bars
    idx = [i for i, v in enumerate(line) if v is not None]
    vals = [line[i] for i in idx]  # type: ignore[misc]
    sig_vals = _ema(vals, 9)
    out: list[float | None] = [None] * len(closes)
    for j, i in enumerate(idx):
        if sig_vals[j] is not None:
            out[i] = line[i] - sig_vals[j]  # type: ignore[operator]
    return out


def _force_index(bars: list[Bar], period: int = 13) -> list[float | None]:
    """Force Index(13) = EMA13 of (close − prev close) × volume. >0 is bullish."""
    raw = [0.0] + [
        (bars[i].c - bars[i - 1].c) * bars[i].v for i in range(1, len(bars))
    ]
    return _ema(raw, period)


def _psar(bars: list[Bar], step: float = 0.02, mx: float = 0.2) -> list[bool | None]:
    """Parabolic SAR trend flag per bar: True when SAR sits BELOW price (bull)."""
    n = len(bars)
    out: list[bool | None] = [None] * n
    if n < 3:
        return out
    up = bars[1].c >= bars[0].c
    ep = bars[1].h if up else bars[1].l
    sar = bars[0].l if up else bars[0].h
    af = step
    out[1] = up
    for i in range(2, n):
        sar = sar + af * (ep - sar)
        if up:
            sar = min(sar, bars[i - 1].l, bars[i - 2].l)
            if bars[i].l < sar:  # flip to down
                up, sar, ep, af = False, ep, bars[i].l, step
            else:
                if bars[i].h > ep:
                    ep, af = bars[i].h, min(af + step, mx)
        else:
            sar = max(sar, bars[i - 1].h, bars[i - 2].h)
            if bars[i].h > sar:  # flip to up
                up, sar, ep, af = True, ep, bars[i].h, step
            else:
                if bars[i].l < ep:
                    ep, af = bars[i].l, min(af + step, mx)
        out[i] = sar < bars[i].c
    return out


# ---- base + breakout detection ----------------------------------------------


def _resistance(bars: list[Bar], i: int) -> tuple[float, int, int, float] | None:
    """The flat-top resistance for a breakout at bar `i`, or None.

    Looks back up to BASE_MAX bars (excluding `i`), finds swing-high pivots,
    takes the highest as the level, and requires ≥ TOUCH_MIN pivots within
    RES_TOL of it and ≥ TOUCH_GAP bars apart. Also checks the base is a real
    range under the level (closes contained, lows holding, height ≤ MAX_RANGE).
    Returns (resistance, first_touch_idx, touches, base_low, touch_points)."""
    lo = max(0, i - BASE_MAX)
    W = bars[lo:i]
    if len(W) < BASE_MIN:
        return None
    pivots = [
        k for k in range(1, len(W) - 1)
        if W[k].h >= W[k - 1].h and W[k].h >= W[k + 1].h
    ]
    if len(pivots) < 2:
        return None
    R = max(W[k].h for k in pivots)
    if R <= 0:
        return None
    touching = [k for k in pivots if W[k].h >= R * (1 - RES_TOL)]
    # Thin out touches that are too close together (one spike ≠ three tests).
    spaced: list[int] = []
    for k in touching:
        if not spaced or k - spaced[-1] >= TOUCH_GAP:
            spaced.append(k)
    if len(spaced) < TOUCH_MIN:
        return None
    # The base must be genuine resistance: closes contained under R.
    if max(b.c for b in W) > R * 1.005:
        return None
    base_low = min(b.l for b in W)
    if base_low <= 0:
        return None
    if (R - base_low) / R > MAX_RANGE:  # a consolidation, not a wide swing
        return None
    # Same-or-higher lows: the recent half must not sag under the earlier half.
    half = len(W) // 2
    if half >= 3:
        early_low = min(b.l for b in W[:half])
        late_low = min(b.l for b in W[half:])
        if late_low < early_low * (1 - LOW_TOL):
            return None
    first_touch_idx = lo + spaced[0]
    touch_points = [(bars[lo + k].d, round(W[k].h, 4)) for k in spaced]
    return round(R, 4), first_touch_idx, len(spaced), round(base_low, 4), touch_points


def _match_at(
    bars: list[Bar],
    i: int,
    code: str,
    tf: str,
    ema20: list[float | None],
    ema40: list[float | None],
    sma50: list[float | None],
    sma150: list[float | None],
    sma200: list[float | None],
    atr: list[float | None],
    macd: list[float | None],
    fidx: list[float | None],
    psar: list[bool | None],
) -> tuple[BfbMatch, int] | None:
    """A BFB breakout at bar `i`, or None if `i` isn't a fresh valid breakout."""
    b = bars[i]
    e20, e40, a = ema20[i], ema40[i], atr[i]
    if e20 is None or e40 is None or a is None or a <= 0:
        return None
    # Find the base + resistance behind this bar.
    res = _resistance(bars, i)
    if res is None:
        return None
    R, first_touch_idx, touches, base_low, touch_points = res
    # A real base: at least BASE_MIN bars from the first touch to the break
    # (the window can be long while the tested level is only recent).
    if i - first_touch_idx < BASE_MIN:
        return None
    # Breakout candle: whole body above R, and the FIRST close above it.
    if not (b.o > R and b.c > R):
        return None
    if bars[i - 1].c > R:  # already broken out on a previous bar
        return None
    # Not overextended off the 20 EMA.
    if (b.c - e20) / a > MAX_EXT_ATR:
        return None

    # ---- context: trend + momentum -----------------------------------------
    contexts: list[str] = []
    ema_up = e20 > e40
    if ema_up:
        contexts.append("UPTREND_EMA")
    sma50_up = sma50[i] is not None and sma150[i] is not None and sma50[i] > sma150[i]
    if sma50_up:
        contexts.append("UPTREND_SMA50")
    sma200_up = (
        sma200[i] is not None
        and b.c > sma200[i]
        and sma200[i - SLOPE_LOOKBACK] is not None
        and sma200[i] > sma200[i - SLOPE_LOOKBACK]
    )
    if sma200_up:
        contexts.append("UPTREND_SMA200")
    trend_ok = ema_up and (sma50_up or sma200_up)

    if fidx[i] is not None and fidx[i] > 0:
        contexts.append("MOM_FORCE")
    if macd[i] is not None and macd[i] > 0:
        contexts.append("MOM_MACD")
    if psar[i] is True:
        contexts.append("MOM_SAR")
    mom_ok = any(c.startswith("MOM_") for c in contexts)

    # ---- plan --------------------------------------------------------------
    buffer = max(0.02, round(b.h * 0.0006, 2))  # "a few cents" above the high
    entry = round(b.h + buffer, 4)
    stop = round(R - 1.5 * a, 4)
    risk = entry - stop
    if risk <= 0:
        return None
    match = BfbMatch(
        code=code,
        timeframe=tf,
        base_start_date=bars[first_touch_idx].d,
        base_end_date=bars[i - 1].d,
        base_bars=i - first_touch_idx,
        resistance=R,
        base_low=base_low,
        touches=touches,
        resistance_touches=[PricePoint(date=d, price=p) for d, p in touch_points],
        breakout_date=b.d,
        breakout_open=round(b.o, 4),
        breakout_close=round(b.c, 4),
        breakout_high=round(b.h, 4),
        ema20=round(e20, 4),
        ema40=round(e40, 4),
        atr=round(a, 4),
        entry=entry,
        stop=stop,
        target=round(entry + 2 * risk, 4),
        contexts=contexts,
        valid=trend_ok and mom_ok,
    )
    return match, i


def _series(bars: list[Bar]):
    closes = [b.c for b in bars]
    return (
        _ema(closes, 20),
        _ema(closes, 40),
        _sma_series(closes, 50),
        _sma_series(closes, 150),
        _sma_series(closes, 200),
        _atr_series(bars),
        _macd_hist(closes),
        _force_index(bars),
        _psar(bars),
    )


def find_all(bars: list[Bar], code: str, timeframe: str) -> list[tuple[BfbMatch, int]]:
    """Every BFB breakout across the series (for backtesting). Sorted by bar."""
    n = len(bars)
    if n < BASE_MIN + 5:
        return []
    e20, e40, s50, s150, s200, atr, macd, fidx, psar = _series(bars)
    out: list[tuple[BfbMatch, int]] = []
    # Start once the base window and the slope lookback can both exist.
    for i in range(BASE_MIN + 1, n):
        m = _match_at(bars, i, code, timeframe, e20, e40, s50, s150, s200, atr, macd, fidx, psar)
        if m is not None:
            out.append(m)
    return out


def detect(bars: list[Bar], code: str, timeframe: str) -> BfbMatch | None:
    """Most recent BFB breakout whose candle is within the last RECENT_BARS."""
    all_m = find_all(bars, code, timeframe)
    if not all_m:
        return None
    cutoff = len(bars) - RECENT_BARS
    recent = [m for m, idx in all_m if idx >= cutoff]
    return recent[-1] if recent else None


def scan(
    client, session: Session, codes: list[str], timeframe: str, cache_only: bool = False
) -> list[BfbMatch]:
    start = (
        date.today() - timedelta(days=_LOOKBACK_DAYS.get(timeframe, LOOKBACK_DAYS))
    ).isoformat()
    out: list[BfbMatch] = []
    for code in codes:
        try:
            rows = get_candles(client, session, code, start, cache_only=cache_only)
        except MoomooError as exc:
            log.warning("bfb scan candles [%s] failed, cache only: %s", code, exc)
            rows = read_cached(session, code, start)
        # Drop a daily bar synced mid-session: a signal read off a candle that
        # hasn't closed can vanish at the close (COIN/CRWV 2026-10-02).
        bars = bars_from_rows(drop_unsettled(rows), timeframe)
        # Skip a code whose cached tail is stale so an old breakout isn't
        # surfaced as current.
        if bars and is_stale(bars[-1].d, timeframe):
            continue
        match = detect(bars, code, timeframe)
        if match is not None:
            out.append(match)
    out.sort(key=lambda x: x.breakout_date, reverse=True)
    out.sort(key=lambda x: not x.valid)
    return out
