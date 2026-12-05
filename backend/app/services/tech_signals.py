"""Technical Signals: a one-glance bullish / bearish read of a ticker's chart.

Six classic daily-bar checks each vote bullish (+1), bearish (-1) or neutral (0):

  Trend      close vs the 50- and 200-day SMAs (stacked = a vote)
  MACD       (12,26,9) line vs signal, flagging a cross in the last 3 bars
  RSI        (14) above / below 50; past 70 or under 30 is caution, not a vote
  Stochastic (14,3,3) %K vs %D; past 80 / under 20 is caution
  Bollinger  (20,2) which half of the band price sits in; outside = stretched
  Volume     latest volume vs the 20-day average; >=1.3x confirms the day's move

Net >= 2 one way sets Bullish / Bearish, >= 4 Strong. Settings match the stock
chart's indicator panes (frontend Charts.tsx) so the card and chart agree.

One implementation serves the stock page card, the Watchlist "Signals" view
and the Dashboard panel. The batch read is CACHE-ONLY: a watchlist of 100
tickers must never trigger 100 history downloads (moomoo's per-30-day quota),
nor hold a lock across a network fetch. A ticker whose newest cached bar is old
comes back `stale` with its `as_of` date; one never cached comes back empty.
"""

from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy.orm import Session

from . import kline_service
from .bounce_service import macd_series, stochastic
from .force_strike_service import Bar, bars_from_rows, is_stale

# ~280 trading bars: the 200-day SMA plus MACD warmup.
LOOKBACK_DAYS = 400
MIN_BARS = 60
SPARK_BARS = 60
HEAVY_VOLUME = 1.3

__all__ = ["analyse", "read", "LOOKBACK_DAYS"]


def _sma_last(xs: list[float], n: int) -> float | None:
    return sum(xs[-n:]) / n if len(xs) >= n else None


def rsi_series(closes: list[float], period: int = 14) -> list[float | None]:
    """Wilder's RSI, seeded with the simple average of the first `period`
    moves (identical to the frontend `rsi`)."""
    n = len(closes)
    out: list[float | None] = [None] * n
    if n < period + 1:
        return out
    gain = loss = 0.0
    for i in range(1, period + 1):
        ch = closes[i] - closes[i - 1]
        gain += max(ch, 0.0)
        loss += max(-ch, 0.0)
    ag, al = gain / period, loss / period
    out[period] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    for i in range(period + 1, n):
        ch = closes[i] - closes[i - 1]
        ag = (ag * (period - 1) + max(ch, 0.0)) / period
        al = (al * (period - 1) + max(-ch, 0.0)) / period
        out[i] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    return out


def _px(v: float) -> str:
    return f"{v:,.2f}"


def _check(key: str, label: str, vote: int, state: str, detail: str) -> dict:
    return {"key": key, "label": label, "vote": vote, "state": state, "detail": detail}


def analyse(bars: list[Bar]) -> dict | None:
    """The six votes + verdict for daily `bars` (oldest first). None when the
    history is too short to read."""
    if len(bars) < MIN_BARS:
        return None
    closes = [b.c for b in bars]
    px = closes[-1]
    prev = closes[-2]
    checks: list[dict] = []

    s50, s200 = _sma_last(closes, 50), _sma_last(closes, 200)
    if s50 is not None and s200 is not None:
        vote = 1 if px > s50 > s200 else -1 if px < s50 < s200 else 0
        state = (
            "Uptrend" if vote > 0 else "Downtrend" if vote < 0
            else "Above 200" if px > s200 else "Below 200"
        )
        checks.append(_check(
            "trend", "Trend", vote, state,
            f"Now: close {_px(px)} · 50-day {_px(s50)} · 200-day {_px(s200)}\n"
            "Bullish: price above the 50-day, the 50-day above the 200-day\n"
            "Bearish: the same three stacked the other way",
        ))

    line, sig = macd_series(closes, 12, 26, 9)
    ml, ms = line[-1], sig[-1]
    macd_v = sig_v = None
    if ml is not None and ms is not None:
        macd_v, sig_v = ml, ms
        hist = ml - ms
        cross_ago = None
        for k in range(1, 4):
            a, b = line[-1 - k], sig[-1 - k]
            if a is not None and b is not None and (a - b > 0) != (hist > 0):
                cross_ago = k - 1
                break
        vote = 1 if hist > 0 else -1 if hist < 0 else 0
        if cross_ago is not None:
            state = "Fresh Bull Cross" if vote > 0 else "Fresh Bear Cross"
            when = "today" if cross_ago == 0 else f"{cross_ago} bar{'s' if cross_ago > 1 else ''} ago"
            extra = f" · crossed {when}"
        else:
            state = "Above Signal" if vote > 0 else "Below Signal"
            extra = ""
        checks.append(_check(
            "macd", "MACD", vote, state,
            f"Now: MACD {ml:.2f} vs signal {ms:.2f}\n"
            f"Histogram: {hist:+.2f}{extra}\n"
            "Bullish: MACD above its signal line\n"
            "Bearish: MACD below it\n"
            "Setting: 12, 26, 9",
        ))

    r = rsi_series(closes, 14)[-1]
    if r is not None:
        vote = 0 if r >= 70 or r <= 30 else 1 if r > 50 else -1
        state = "Overbought" if r >= 70 else "Oversold" if r <= 30 else "Bull Zone" if r > 50 else "Bear Zone"
        checks.append(_check(
            "rsi", "RSI", vote, state,
            f"Now: RSI {r:.1f}\n"
            "Bullish: above 50\n"
            "Bearish: below 50\n"
            "Caution: over 70 or under 30 is stretched - a caution, not a vote\n"
            "Setting: 14 days",
        ))

    kk, dd = stochastic(bars, 14, 3, 3)
    k, d = kk[-1], dd[-1]
    if k is not None and d is not None:
        vote = 0 if k >= 80 or k <= 20 else 1 if k > d else -1
        state = "Overbought" if k >= 80 else "Oversold" if k <= 20 else "%K Over %D" if k > d else "%K Under %D"
        checks.append(_check(
            "stoch", "Stochastic", vote, state,
            f"Now: %K {k:.0f} vs %D {d:.0f}\n"
            "Bullish: %K above %D\n"
            "Bearish: %K below %D\n"
            "Caution: over 80 or under 20 is stretched - a caution, not a vote\n"
            "Setting: 14, 3, 3",
        ))

    if len(closes) >= 20:
        seg = closes[-20:]
        mid = sum(seg) / 20
        sd = (sum((x - mid) ** 2 for x in seg) / 20) ** 0.5
        up, lo = mid + 2 * sd, mid - 2 * sd
        pct_b = 0.5 if up == lo else (px - lo) / (up - lo)
        vote = 0 if pct_b > 1 or pct_b < 0 else 1 if px > mid else -1
        state = (
            "Above Band" if pct_b > 1 else "Below Band" if pct_b < 0
            else "Upper Half" if px > mid else "Lower Half"
        )
        checks.append(_check(
            "bb", "Bollinger", vote, state,
            f"Now: %B {pct_b * 100:.0f}% of the way up the band\n"
            f"Band: {_px(lo)} – {_px(up)} · middle {_px(mid)}\n"
            "Bullish: price in the upper half\n"
            "Bearish: price in the lower half\n"
            "Caution: outside the band is stretched\n"
            "Setting: 20 days, 2 standard deviations",
        ))

    vols = [b.v for b in bars]
    v_avg = _sma_last(vols[:-1], 20)
    if v_avg and vols[-1]:
        ratio = vols[-1] / v_avg
        direction = (px > prev) - (px < prev)
        vote = direction if ratio >= HEAVY_VOLUME else 0
        day = "green" if direction > 0 else "red" if direction < 0 else "flat"
        checks.append(_check(
            "vol", "Volume", vote, f"{ratio:.1f}× Avg",
            f"Now: {ratio:.2f}× the 20-day average, on a {day} day\n"
            f"Confirms: {HEAVY_VOLUME}× or more backs the day's direction\n"
            "Neutral: lighter volume casts no vote",
        ))

    net = sum(c["vote"] for c in checks)
    verdict = (
        "Strong Bullish" if net >= 4 else "Bullish" if net >= 2
        else "Strong Bearish" if net <= -4 else "Bearish" if net <= -2 else "Neutral"
    )
    sma20 = [
        sum(closes[i - 19 : i + 1]) / 20 if i >= 19 else None for i in range(len(closes))
    ]
    return {
        "verdict": verdict,
        "tone": 1 if net >= 2 else -1 if net <= -2 else 0,
        "net": net,
        "bulls": sum(1 for c in checks if c["vote"] > 0),
        "bears": sum(1 for c in checks if c["vote"] < 0),
        "checks": checks,
        "price": px,
        "day_pct": (px / prev - 1) * 100 if prev else 0.0,
        "as_of": bars[-1].d[:10],
        "rsi": r,
        "macd": macd_v,
        "signal": sig_v,
        "spark": closes[-SPARK_BARS:],
        "spark_sma": sma20[-SPARK_BARS:],
    }


def read(client, session: Session, code: str, fetch: bool = False) -> dict:
    """Signals for one code from the daily cache. `fetch=True` lets the cache
    fill missing bars first (the single-ticker stock page only; never a batch)."""
    start = (date.today() - timedelta(days=LOOKBACK_DAYS)).isoformat()
    rows = kline_service.get_candles(client, session, code, start, "K_DAY", cache_only=not fetch)
    # A mid-session (forming) last bar isn't a settled read; vote on closed bars.
    bars = bars_from_rows(kline_service.drop_unsettled(rows), "DAY")
    out = analyse(bars)
    if out is None:
        return {"code": code, "available": False, "stale": False, "as_of": bars[-1].d if bars else None}
    return {"code": code, "available": True, "stale": is_stale(out["as_of"], "DAY"), **out}

