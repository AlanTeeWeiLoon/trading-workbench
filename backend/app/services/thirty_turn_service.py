"""Thirty Turn detector — strategy id `thirty_turn` (Mentor's EMA30 playbook).

Long only. The rules are not from a book: they are the pattern measured on Mentor
Investment's 42 disclosed trades (services/trader_service.py RULES, Insight →
Mentor). Of his entries, 39 were in an EMA20 > EMA50 > EMA150 stack, 41 had
tested EMA30 in the 5 days before, 40 sat 5-50% under the 52-week high — and
the one rule that separated his wins from his losses was the TURN-UP DAY (the
entry day closed above the prior day's high: 65% wins when met vs 47% when not).
So the strategy is: a stock in a clean uptrend pulls back to its EMA30, and you
buy the first day it turns back up.

  SETUP (all four required)
    1. Uptrend stack at the prior close: EMA20 > EMA50 > EMA150.
    2. Tested EMA30: a low within 1% of (or under) EMA30 in the last 6 bars
       (the signal bar + 5 before), and the signal bar closes back ABOVE EMA30.
    3. Below the high: the close is 5-50% under the 52-week (252-bar) high — a
       pullback in a trend, not a breakout and not a broken stock.
    4. Turn-Up Day: the signal bar closes above the prior bar's HIGH — and it is
       the FIRST such close since the EMA30 test (one signal per pullback).

  CONTEXT (`contexts`; `valid` = VOLATILE, gated by the backtest's require_context)
    VOLATILE    ATR(14) ≥ 4% of price — his names move; 62% wins vs 46% without
    NEAR_EMA20  close 0-6% above EMA20 (not chased)
    MOMENTUM    up 10%+ over the prior 60 bars
    QUIET_VOL   signal-bar volume under its 50-bar average
  Only VOLATILE separated his outcomes, so it is the one promoted to `valid`;
  the rest are recorded so a backtest can measure them one at a time.

  PLAN
    Entry: the Turn-Up Day close (he buys intraday on the turn; the close is
           the honest no-look-ahead fill).
    Stop:  just under the pullback low (lowest low of the 6 bars), kept between
           3% and 8% under the entry — his stops sat ~5% under cost at a level.
    Target: 2R (≈ +10% at a 5% stop, his median win was +11%); his way of
           managing it — sell half at the first target, trail the rest — is the
           backtest's scale-out + 1R closes-only trail.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta

from sqlalchemy.orm import Session

from ..moomoo_client import MoomooError
from ..schemas import ThirtyTurnMatch
from .bfb_service import _atr_series, _ema
from .force_strike_service import Bar, bars_from_rows, is_stale
from .kline_service import drop_unsettled, get_candles, read_cached

log = logging.getLogger("thirty_turn")

TOUCH_BARS = 6  # the signal bar + the 5 before it
TOUCH_TOL = 0.01  # a low within 1% of EMA30 counts as a test
OFF_HIGH_MIN, OFF_HIGH_MAX = 5.0, 50.0  # % under the 52-week high
HIGH_BARS = 252
VOLATILE_ATR = 4.0  # ATR(14) as % of price
NEAR20_MAX = 6.0
MOM_BARS, MOM_MIN = 60, 10.0
STOP_BUFFER = 0.005  # under the pullback low
STOP_MIN, STOP_MAX = 0.03, 0.08  # stop distance kept within 3-8% of the entry
TARGET_R = 2.0
RECENT_BARS = 3  # `detect` surfaces a turn this fresh

_LOOKBACK_DAYS = {"DAY": 1400, "WEEK": 1825}


def _series(bars: list[Bar]):
    closes = [b.c for b in bars]
    return _ema(closes, 20), _ema(closes, 30), _ema(closes, 50), _ema(closes, 150), _atr_series(bars)


# The setup rules, in the order a reader checks them. `rules_at` scores every
# one on a bar so a miss can say WHICH rule failed (the Mentor-trade check uses it);
# `_match_at` requires all of them.
RULE_LABELS = {
    "trend": "Uptrend stack (EMA20 > 50 > 150)",
    "ema30_test": "Tested EMA30 in 6 bars",
    "reclaim": "Closed above EMA30",
    "off_high": "5-50% under the 52w high",
    "turn_up": "Turn-Up Day (close > prior high)",
    "first": "First turn since the test (else a signal fired earlier)",
}


def rules_at(bars: list[Bar], i: int, e20, e30, e50, e150) -> dict | None:
    """Each setup rule's pass / fail at bar i (None when the EMAs aren't warm)."""
    if i < max(HIGH_BARS // 4, MOM_BARS + 1, TOUCH_BARS + 1):
        return None
    b, p = bars[i], bars[i - 1]
    p20, p50, p150, c30 = e20[i - 1], e50[i - 1], e150[i - 1], e30[i]
    if None in (p20, p50, p150, c30):
        return None
    lo = i - TOUCH_BARS + 1
    touches = [k for k in range(lo, i + 1) if e30[k] is not None and bars[k].l <= e30[k] * (1 + TOUCH_TOL)]
    hi = max(x.h for x in bars[max(0, i - HIGH_BARS) : i])
    off = (1 - b.c / hi) * 100 if hi > 0 else 0.0
    # One signal per pullback: no earlier turn-up close above EMA30 in the window
    # (a shallow next-day dip would otherwise read as a fresh test).
    first = not any(
        bars[k].c > bars[k - 1].h and bars[k].c > (e30[k] or float("inf")) for k in range(max(lo, 1), i)
    )
    return {
        "trend": p20 > p50 > p150,
        "ema30_test": bool(touches),
        "reclaim": b.c > c30,
        "off_high": OFF_HIGH_MIN <= off <= OFF_HIGH_MAX,
        "turn_up": b.c > p.h,
        "first": first,
        "_touch": touches[-1] if touches else None,
        "_high": hi,
        "_off": off,
    }


def _match_at(bars: list[Bar], i: int, code: str, tf: str, e20, e30, e50, e150, atr) -> ThirtyTurnMatch | None:
    # Cheapest test first: most bars aren't a Turn-Up Day at all.
    if i < 1 or not bars[i].c > bars[i - 1].h:
        return None
    r = rules_at(bars, i, e20, e30, e50, e150)
    if r is None or atr[i] is None or not all(r[k] for k in RULE_LABELS):
        return None
    b, p = bars[i], bars[i - 1]
    p20, p30, p50, p150, c30, a = e20[i - 1], e30[i - 1], e50[i - 1], e150[i - 1], e30[i], atr[i]
    lo = i - TOUCH_BARS + 1
    last_touch, hi, off = r["_touch"], r["_high"], r["_off"]

    contexts: list[str] = []
    atr_pct = a / b.c * 100
    if atr_pct >= VOLATILE_ATR:
        contexts.append("VOLATILE")
    to20 = (b.c / p20 - 1) * 100
    if 0 <= to20 <= NEAR20_MAX:
        contexts.append("NEAR_EMA20")
    mom = (p.c / bars[i - MOM_BARS - 1].c - 1) * 100
    if mom >= MOM_MIN:
        contexts.append("MOMENTUM")
    vol50 = sum(x.v for x in bars[i - 50 : i]) / 50 if i >= 50 else 0
    if vol50 and b.v < vol50:
        contexts.append("QUIET_VOL")

    pull_low = min(x.l for x in bars[lo : i + 1])
    entry = b.c
    stop = pull_low * (1 - STOP_BUFFER)
    stop = min(max(stop, entry * (1 - STOP_MAX)), entry * (1 - STOP_MIN))
    risk = entry - stop
    return ThirtyTurnMatch(
        code=code,
        timeframe=tf,
        signal_date=b.d,
        touch_date=bars[last_touch].d,
        close=round(b.c, 4),
        prior_high=round(p.h, 4),
        ema20=round(p20, 4),
        ema30=round(c30, 4),
        ema50=round(p50, 4),
        ema150=round(p150, 4),
        pullback_low=round(pull_low, 4),
        high_52w=round(hi, 4),
        off_high_pct=round(off, 1),
        atr_pct=round(atr_pct, 2),
        to_ema20_pct=round(to20, 1),
        momentum_pct=round(mom, 1),
        entry=round(entry, 4),
        stop=round(stop, 4),
        target=round(entry + TARGET_R * risk, 4),
        risk_pct=round(risk / entry * 100, 1),
        contexts=contexts,
        valid="VOLATILE" in contexts,
    )


def find_all(bars: list[Bar], code: str, timeframe: str) -> list[tuple[ThirtyTurnMatch, int]]:
    """Every Thirty Turn signal across the series (for backtesting)."""
    if len(bars) < 160:
        return []
    e20, e30, e50, e150, atr = _series(bars)
    out = []
    for i in range(1, len(bars)):
        m = _match_at(bars, i, code, timeframe, e20, e30, e50, e150, atr)
        if m is not None:
            out.append((m, i))
    return out


def detect(bars: list[Bar], code: str, timeframe: str) -> ThirtyTurnMatch | None:
    """The latest signal within the last RECENT_BARS bars."""
    hits = find_all(bars, code, timeframe)
    cutoff = len(bars) - RECENT_BARS
    recent = [m for m, i in hits if i >= cutoff]
    return recent[-1] if recent else None


def scan(client, session: Session, codes: list[str], timeframe: str, cache_only: bool = False) -> list[ThirtyTurnMatch]:
    start = (date.today() - timedelta(days=_LOOKBACK_DAYS.get(timeframe, 1400))).isoformat()
    out: list[ThirtyTurnMatch] = []
    for code in codes:
        try:
            rows = get_candles(client, session, code, start, cache_only=cache_only)
        except MoomooError as exc:
            log.warning("thirty turn scan candles [%s] failed, cache only: %s", code, exc)
            rows = read_cached(session, code, start)
        # A daily bar synced mid-session is still forming (drop_unsettled).
        bars = bars_from_rows(drop_unsettled(rows), timeframe)
        if not bars or is_stale(bars[-1].d, timeframe):
            continue
        m = detect(bars, code, timeframe)
        if m is not None:
            out.append(m)
    out.sort(key=lambda x: x.signal_date, reverse=True)
    out.sort(key=lambda x: not x.valid)
    return out


EARLY_BARS = 6  # a signal this many bars before his entry is the same pullback


def verify_entry(bars: list[Bar], code: str, entry_date: str, tol: int = 2) -> dict | None:
    """Would Thirty Turn have taken this entry?

      match   a signal on the entry bar
      near    within `tol` bars (his dates are estimated from story dates)
      early   the strategy fired 3-6 bars BEFORE he bought — same pullback, he
              waited for a later turn-up (`entry_gap_pct`: his cost vs its entry)
      miss    no signal — with the rules that failed on the entry bar
    """
    idx = next((i for i, b in enumerate(bars) if b.d == entry_date), None)
    if idx is None:
        return None
    e20, e30, e50, e150, atr = _series(bars)
    hits = []
    for k in range(max(1, idx - EARLY_BARS), min(len(bars), idx + tol + 1)):
        m = _match_at(bars, k, code, "DAY", e20, e30, e50, e150, atr)
        if m is not None:
            hits.append((m, k))
    near = [h for h in hits if abs(h[1] - idx) <= tol]
    best = min(near, key=lambda h: abs(h[1] - idx)) if near else (max(hits, key=lambda h: h[1]) if hits else None)
    r = rules_at(bars, idx, e20, e30, e50, e150) or {}
    rules = {k: bool(r.get(k)) for k in RULE_LABELS}
    if best is None:
        status = "miss"
    elif best[1] == idx:
        status = "match"
    elif abs(best[1] - idx) <= tol:
        status = "near"
    else:
        status = "early"
    out = {
        "status": status,
        "rules": rules,
        "failed": [RULE_LABELS[k] for k, ok in rules.items() if not ok] if status == "miss" else [],
    }
    if best is not None:
        m, k = best
        out.update(signal_date=m.signal_date, offset=k - idx, valid=m.valid, stop=m.stop,
                   risk_pct=m.risk_pct, entry=m.entry,
                   entry_gap_pct=round((bars[idx].c / m.entry - 1) * 100, 1))
    return out
