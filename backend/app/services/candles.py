"""Candlestick pattern library — the single, EMA-agnostic source of truth.

Transcribed from the trading notes (`常见的K线形态` catalog + the distilled
`5 Powerful Candlestick Patterns`). Every surface that needs candle patterns —
the Learn reference, the screener scan, the backtest `candle_reversal` strategy
and pattern-based exits — reads its logic from HERE, so a pattern is defined once
and the definition is the thing that's tested. The Bounce detector already grew
its own inline PIN / 2-candle shapes (`bounce_service._pattern`); this module is
the extracted, standalone version those could later delegate to.

Design rules that keep the detectors "clear, valid and stable":
  * Pure functions over a `Bar` list — no DB, no network, no indicators beyond
    the candles themselves. Deterministic → unit-testable to the threshold.
  * Every threshold is a NAMED constant, never a magic number inline.
  * Reversal patterns are gated by the trend that PRECEDES them (a bullish
    reversal needs a decline into it, a bearish one an advance). The gate is
    opt-in via `require_trend` — the same shape-vs-context split the Bounce
    detector uses with `require_stack`.
  * The classic Hammer / Hanging Man / Inverted Hammer / Shooting Star names all
    describe the SAME two shapes (a long-tail rejection) and differ only by which
    side the tail is on and the trend they appear in. We therefore key the four
    single-candle patterns on (tail side × trend) so any one candle matches AT
    MOST one of them — no self-contradicting "this bar is both bullish and
    bearish" hits.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .force_strike_service import Bar

# ---- tunable thresholds ------------------------------------------------------
SMALL_BODY = 0.30       # real body ≤ 30% of the range counts as "small"
DOJI_BODY = 0.10        # ≤ 10% is a doji-grade body
LONG_SHADOW = 2.0       # a rejection tail must be ≥ 2× the body (doc: 两倍以上)
STUB_SHADOW = 0.25      # the OPPOSING shadow must be ≤ 25% of the range
HARAMI_MAX = 0.60       # the inside body must be ≤ 60% of the mother body
BELT_BODY = 0.60        # a belt-hold's body must fill ≥ 60% of the range (marubozu-ish)
EQ_TOL = 0.001          # 0.1% of price — when two levels count as "equal"
STAR_MID = 0.50         # the middle star body ≤ 50% of the first candle's body
TREND_LOOKBACK = 5      # bars of context read just before a formation
TREND_EPS = 0.001       # ignore drift smaller than 0.1% when reading the trend
RECENT_BARS = 6         # a screener hit must be within the last N bars


# ---- candle geometry ---------------------------------------------------------
def body(b: Bar) -> float:
    return abs(b.c - b.o)


def rng(b: Bar) -> float:
    return b.h - b.l


def upper(b: Bar) -> float:
    return b.h - max(b.o, b.c)


def lower(b: Bar) -> float:
    return min(b.o, b.c) - b.l


def body_top(b: Bar) -> float:
    return max(b.o, b.c)


def body_bot(b: Bar) -> float:
    return min(b.o, b.c)


def body_mid(b: Bar) -> float:
    return (b.o + b.c) / 2


def bullish(b: Bar) -> bool:
    return b.c > b.o


def bearish(b: Bar) -> bool:
    return b.c < b.o


# ---- the hit -----------------------------------------------------------------
@dataclass
class PatternHit:
    """One detected pattern, ending at bar `end_index`. `span` is how many bars
    it occupies (1/2/3), so the formation is bars[end_index-span+1 : end_index+1].
    The router maps this to the Pydantic `CandlePatternHit` for the API."""

    key: str
    direction: str          # 'bullish' | 'bearish'
    category: str           # 'single' | 'dual' | 'triple'
    span: int
    end_index: int
    date: str
    trend: str = ''         # the trend read just before the formation
    strong: bool = False    # the doc's stronger form of the same pattern
    contexts: list[str] = field(default_factory=list)


# ---- trend context -----------------------------------------------------------
def trend_before(bars: list[Bar], first_idx: int, n: int = TREND_LOOKBACK) -> str:
    """The trend of the `n` bars immediately BEFORE the formation's first bar.

    'down' / 'up' need both a net move in that direction AND a majority of steps
    agreeing, so a single spike inside a sideways stretch reads as 'flat'. A
    bullish reversal wants 'down' here; a bearish one wants 'up'.
    """
    end = first_idx - 1
    start = end - n + 1
    if start < 0:
        return 'flat'
    seg = bars[start : end + 1]
    net = seg[-1].c - seg[0].c
    downs = sum(1 for k in range(1, len(seg)) if seg[k].c < seg[k - 1].c)
    ups = sum(1 for k in range(1, len(seg)) if seg[k].c > seg[k - 1].c)
    eps = TREND_EPS * seg[0].c
    if net < -eps and downs >= ups:
        return 'down'
    if net > eps and ups >= downs:
        return 'up'
    return 'flat'


def _expect(direction: str) -> str:
    return 'down' if direction == 'bullish' else 'up'


def _gate(bars: list[Bar], first_idx: int, direction: str, require_trend: bool) -> str:
    """Return the read trend, or '' if the trend gate rejects the formation.

    For REVERSALS: a bullish reversal wants 'down' before it, a bearish one 'up'."""
    tr = trend_before(bars, first_idx)
    if require_trend and tr != _expect(direction):
        return ''
    return tr


def _gate_trend(bars: list[Bar], first_idx: int, want: str, require_trend: bool) -> str:
    """Gate on a SPECIFIC preceding trend — used by CONTINUATION patterns, which
    want the trend to keep going (a bullish continuation wants 'up' before it, the
    opposite of the reversal gate)."""
    tr = trend_before(bars, first_idx)
    if require_trend and tr != want:
        return ''
    return tr


# ---- shape predicates --------------------------------------------------------
def _long_lower(b: Bar) -> bool:
    """Long-lower-tail rejection: small body up top, tail ≥ 2× body, stub upper."""
    r = rng(b)
    if r <= 0:
        return False
    return (
        body(b) <= SMALL_BODY * r
        and lower(b) >= LONG_SHADOW * body(b)
        and upper(b) <= STUB_SHADOW * r
    )


def _long_upper(b: Bar) -> bool:
    """Long-upper-tail rejection: small body at bottom, tail ≥ 2× body, stub lower."""
    r = rng(b)
    if r <= 0:
        return False
    return (
        body(b) <= SMALL_BODY * r
        and upper(b) >= LONG_SHADOW * body(b)
        and lower(b) <= STUB_SHADOW * r
    )


# ---- single-candle detectors -------------------------------------------------
# A long-tail candle is bullish when it caps a DECLINE and bearish when it caps
# an ADVANCE; the tail side + the trend pick exactly one name.
def _bullish_pin(bars, i, require_trend):
    """锤头 / Hammer / Bullish Pin — long lower tail rejecting a decline."""
    if not _long_lower(bars[i]):
        return None
    tr = _gate(bars, i, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('bullish_pin', 'bullish', 'single', 1, i, bars[i].d, tr)


def _hanging_man(bars, i, require_trend):
    """吊颈 / Hanging Man — the same long-lower-tail shape but AFTER an advance."""
    if not _long_lower(bars[i]):
        return None
    tr = _gate(bars, i, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('hanging_man', 'bearish', 'single', 1, i, bars[i].d, tr)


def _inverted_hammer(bars, i, require_trend):
    """倒锤头 / Inverted Hammer — long upper tail capping a decline (bullish)."""
    if not _long_upper(bars[i]):
        return None
    tr = _gate(bars, i, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('inverted_hammer', 'bullish', 'single', 1, i, bars[i].d, tr)


def _bearish_pin(bars, i, require_trend):
    """射击之星 / Shooting Star / Bearish Pin — long upper tail rejecting a rally."""
    if not _long_upper(bars[i]):
        return None
    tr = _gate(bars, i, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('bearish_pin', 'bearish', 'single', 1, i, bars[i].d, tr)


# ---- dual-candle detectors ---------------------------------------------------
def _bullish_engulfing(bars, i, require_trend):
    """利多吞噬 — a bullish body that swallows the prior bearish body."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bearish(a) and bullish(b)):
        return None
    if not (body_top(b) >= body_top(a) and body_bot(b) <= body_bot(a)):
        return None
    tr = _gate(bars, i - 1, 'bullish', require_trend)
    if not tr:
        return None
    strong = b.h >= a.h and b.l <= a.l  # swallows the shadows too
    return PatternHit(
        'bullish_engulfing', 'bullish', 'dual', 2, i, b.d, tr, strong,
        ['ENGULF_SHADOWS'] if strong else [],
    )


def _bearish_engulfing(bars, i, require_trend):
    """利空吞噬 — a bearish body that swallows the prior bullish body."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bullish(a) and bearish(b)):
        return None
    if not (body_top(b) >= body_top(a) and body_bot(b) <= body_bot(a)):
        return None
    tr = _gate(bars, i - 1, 'bearish', require_trend)
    if not tr:
        return None
    strong = b.h >= a.h and b.l <= a.l
    return PatternHit(
        'bearish_engulfing', 'bearish', 'dual', 2, i, b.d, tr, strong,
        ['ENGULF_SHADOWS'] if strong else [],
    )


def _piercing(bars, i, require_trend):
    """刺穿线 — bearish then a bullish bar closing back above the prior body's mid."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bearish(a) and bullish(b)):
        return None
    # opens below the prior close (still falling), closes above the prior body
    # midpoint but not fully past its open (that would be an engulfing instead).
    if not (b.o < a.c and b.c > body_mid(a) and b.c < a.o):
        return None
    tr = _gate(bars, i - 1, 'bullish', require_trend)
    if not tr:
        return None
    strong = b.o < a.l  # classic form: opens below the prior LOW (a full gap down)
    return PatternHit('piercing', 'bullish', 'dual', 2, i, b.d, tr, strong,
                      ['GAP_DOWN'] if strong else [])


def _dark_cloud(bars, i, require_trend):
    """乌云盖顶 — bullish then a bearish bar closing back below the prior body's mid."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bullish(a) and bearish(b)):
        return None
    if not (b.o > a.c and b.c < body_mid(a) and b.c > a.o):
        return None
    tr = _gate(bars, i - 1, 'bearish', require_trend)
    if not tr:
        return None
    strong = b.o > a.h  # classic form: opens above the prior HIGH (a full gap up)
    return PatternHit('dark_cloud', 'bearish', 'dual', 2, i, b.d, tr, strong,
                      ['GAP_UP'] if strong else [])


def _tweezer_bottom(bars, i, require_trend):
    """平头底 — two bars sharing (near-)equal lows after a decline."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if abs(b.l - a.l) > EQ_TOL * b.l:
        return None
    tr = _gate(bars, i - 1, 'bullish', require_trend)
    if not tr:
        return None
    strong = bearish(a) and bullish(b)  # down-then-up reads cleaner
    return PatternHit(
        'tweezer_bottom', 'bullish', 'dual', 2, i, b.d, tr, strong,
        ['COLOR_FLIP'] if strong else [],
    )


def _tweezer_top(bars, i, require_trend):
    """平头顶 — two bars sharing (near-)equal highs after an advance."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if abs(b.h - a.h) > EQ_TOL * b.h:
        return None
    tr = _gate(bars, i - 1, 'bearish', require_trend)
    if not tr:
        return None
    strong = bullish(a) and bearish(b)
    return PatternHit(
        'tweezer_top', 'bearish', 'dual', 2, i, b.d, tr, strong,
        ['COLOR_FLIP'] if strong else [],
    )


def _bullish_harami(bars, i, require_trend):
    """利多身怀六甲 — a small body nested inside the prior large (bearish) body."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if body(a) <= 0 or body(b) > HARAMI_MAX * body(a):
        return None
    if not (body_top(b) <= body_top(a) and body_bot(b) >= body_bot(a)):
        return None
    if not bearish(a):  # the mother should be the trend's last strong down bar
        return None
    tr = _gate(bars, i - 1, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('bullish_harami', 'bullish', 'dual', 2, i, b.d, tr,
                      bullish(b), ['STRONG_INSIDE'] if bullish(b) else [])


def _bearish_harami(bars, i, require_trend):
    """利空身怀六甲 — a small body nested inside the prior large (bullish) body."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if body(a) <= 0 or body(b) > HARAMI_MAX * body(a):
        return None
    if not (body_top(b) <= body_top(a) and body_bot(b) >= body_bot(a)):
        return None
    if not bullish(a):
        return None
    tr = _gate(bars, i - 1, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('bearish_harami', 'bearish', 'dual', 2, i, b.d, tr,
                      bearish(b), ['STRONG_INSIDE'] if bearish(b) else [])


def _bullish_counter(bars, i, require_trend):
    """利多反击线 — bearish then bullish with (near-)equal closes, after a decline."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bearish(a) and bullish(b)):
        return None
    if abs(b.c - a.c) > EQ_TOL * b.c:
        return None
    tr = _gate(bars, i - 1, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('bullish_counter', 'bullish', 'dual', 2, i, b.d, tr)


def _bearish_counter(bars, i, require_trend):
    """利空反击线 — bullish then bearish with (near-)equal closes, after an advance."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bullish(a) and bearish(b)):
        return None
    if abs(b.c - a.c) > EQ_TOL * b.c:
        return None
    tr = _gate(bars, i - 1, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('bearish_counter', 'bearish', 'dual', 2, i, b.d, tr)


def _one_white_soldier(bars, i, require_trend):
    """One White Soldier — a lone strong bullish bar that opens ≥ the prior
    bearish close and closes ≥ its open, with higher shadows."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bearish(a) and bullish(b)):
        return None
    if not (b.o >= a.c and b.c >= a.o and b.h >= a.h and b.l >= a.l):
        return None
    tr = _gate(bars, i - 1, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('one_white_soldier', 'bullish', 'dual', 2, i, b.d, tr)


def _one_black_crow(bars, i, require_trend):
    """One Black Crow — a lone strong bearish bar mirroring the white soldier."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bullish(a) and bearish(b)):
        return None
    if not (b.o <= a.c and b.c <= a.o and b.h <= a.h and b.l <= a.l):
        return None
    tr = _gate(bars, i - 1, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('one_black_crow', 'bearish', 'dual', 2, i, b.d, tr)


# ---- triple-candle detectors -------------------------------------------------
def _morning_star(bars, i, require_trend):
    """早晨之星 — big bearish, a small gapped-down star, then a big bullish bar
    that reclaims past the midpoint of the first candle's body."""
    if i < 2:
        return None
    a, s, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bearish(a) and bullish(c)):
        return None
    if body(a) <= 0 or body(c) <= 0:
        return None
    if body(s) > STAR_MID * body(a):                 # small middle body
        return None
    if body_top(s) > a.c + EQ_TOL * a.c:             # star sits below the 1st close (gap down)
        return None
    if not (body_bot(c) > body_top(s) and c.c > body_mid(a)):  # gap up + reclaim
        return None
    tr = _gate(bars, i - 2, 'bullish', require_trend)
    if not tr:
        return None
    strong = c.c >= a.o                              # fully retraces the 1st bar
    return PatternHit('morning_star', 'bullish', 'triple', 3, i, c.d, tr, strong,
                      ['FULL_RETRACE'] if strong else [])


def _evening_star(bars, i, require_trend):
    """黄昏之星 — big bullish, a small gapped-up star, then a big bearish bar
    that cuts back past the midpoint of the first candle's body."""
    if i < 2:
        return None
    a, s, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bullish(a) and bearish(c)):
        return None
    if body(a) <= 0 or body(c) <= 0:
        return None
    if body(s) > STAR_MID * body(a):
        return None
    if body_bot(s) < a.c - EQ_TOL * a.c:             # star sits above the 1st close (gap up)
        return None
    if not (body_top(c) < body_bot(s) and c.c < body_mid(a)):
        return None
    tr = _gate(bars, i - 2, 'bearish', require_trend)
    if not tr:
        return None
    strong = c.c <= a.o
    return PatternHit('evening_star', 'bearish', 'triple', 3, i, c.d, tr, strong,
                      ['FULL_RETRACE'] if strong else [])


def _three_soldiers(bars, i, require_trend):
    """三个白武士 — three bullish bars, each closing higher and opening inside
    the prior real body, after a decline."""
    if i < 2:
        return None
    x, y, z = bars[i - 2], bars[i - 1], bars[i]
    if not (bullish(x) and bullish(y) and bullish(z)):
        return None
    if not (z.c > y.c > x.c):
        return None
    if not (body_bot(x) <= y.o <= body_top(x) and body_bot(y) <= z.o <= body_top(y)):
        return None
    tr = _gate(bars, i - 2, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('three_soldiers', 'bullish', 'triple', 3, i, z.d, tr)


def _three_crows(bars, i, require_trend):
    """三只乌鸦 — three bearish bars, each closing lower and opening inside the
    prior real body, after an advance."""
    if i < 2:
        return None
    x, y, z = bars[i - 2], bars[i - 1], bars[i]
    if not (bearish(x) and bearish(y) and bearish(z)):
        return None
    if not (z.c < y.c < x.c):
        return None
    if not (body_bot(x) <= y.o <= body_top(x) and body_bot(y) <= z.o <= body_top(y)):
        return None
    tr = _gate(bars, i - 2, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('three_crows', 'bearish', 'triple', 3, i, z.d, tr)


# ---- additional triple-candle reversals (groww catalogue) --------------------
def _three_inside_up(bars, i, require_trend):
    """三内部上涨 / Three Inside Up — a bullish Harami (small bullish body nested in
    a big bearish bar, closing past its midpoint) confirmed by a third bullish bar
    that closes above the first bar's open."""
    if i < 2:
        return None
    a, b, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bearish(a) and bullish(b) and bullish(c)):
        return None
    if body(a) <= 0 or body(b) > HARAMI_MAX * body(a):
        return None
    if not (body_top(b) <= body_top(a) and body_bot(b) >= body_bot(a)):  # b nested in a
        return None
    if b.c <= body_mid(a):                                # b closes past the mid
        return None
    if c.c <= a.o:                                        # c confirms above a's open
        return None
    tr = _gate(bars, i - 2, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('three_inside_up', 'bullish', 'triple', 3, i, c.d, tr)


def _three_inside_down(bars, i, require_trend):
    """三内部下跌 / Three Inside Down — the bearish mirror: a bearish Harami confirmed
    by a third bearish bar closing below the first bar's open."""
    if i < 2:
        return None
    a, b, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bullish(a) and bearish(b) and bearish(c)):
        return None
    if body(a) <= 0 or body(b) > HARAMI_MAX * body(a):
        return None
    if not (body_top(b) <= body_top(a) and body_bot(b) >= body_bot(a)):
        return None
    if b.c >= body_mid(a):
        return None
    if c.c >= a.o:
        return None
    tr = _gate(bars, i - 2, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('three_inside_down', 'bearish', 'triple', 3, i, c.d, tr)


def _three_outside_up(bars, i, require_trend):
    """三外部上涨 / Three Outside Up — a Bullish Engulfing (bar2 wraps bar1's body)
    confirmed by a third bullish bar closing higher still."""
    if i < 2:
        return None
    a, b, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bearish(a) and bullish(b) and bullish(c)):
        return None
    if not (body_top(b) >= body_top(a) and body_bot(b) <= body_bot(a)):  # b engulfs a
        return None
    if c.c <= b.c:                                        # c closes higher than the engulfing bar
        return None
    tr = _gate(bars, i - 2, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('three_outside_up', 'bullish', 'triple', 3, i, c.d, tr)


def _three_outside_down(bars, i, require_trend):
    """三外部下跌 / Three Outside Down — a Bearish Engulfing confirmed by a third
    bearish bar closing lower still."""
    if i < 2:
        return None
    a, b, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bullish(a) and bearish(b) and bearish(c)):
        return None
    if not (body_top(b) >= body_top(a) and body_bot(b) <= body_bot(a)):
        return None
    if c.c >= b.c:
        return None
    tr = _gate(bars, i - 2, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('three_outside_down', 'bearish', 'triple', 3, i, c.d, tr)


def _bullish_abandoned_baby(bars, i, require_trend):
    """看涨弃婴 / Bullish Abandoned Baby — a Morning Star's rarer, stronger cousin: a
    doji ISLAND, gapped clear on BOTH sides (its high below bar1's low and below
    bar3's low). No shadow overlap at all."""
    if i < 2:
        return None
    a, s, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bearish(a) and bullish(c)):
        return None
    rs = rng(s)
    if rs <= 0 or body(s) > DOJI_BODY * rs:              # middle is a doji
        return None
    if not (s.h < a.l and c.l > s.h):                    # gapped down then up (island)
        return None
    tr = _gate(bars, i - 2, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('bullish_abandoned_baby', 'bullish', 'triple', 3, i, c.d, tr)


def _bearish_abandoned_baby(bars, i, require_trend):
    """看跌弃婴 / Bearish Abandoned Baby — the top mirror: a doji island gapped clear
    ABOVE on both sides (its low above bar1's high and above bar3's high)."""
    if i < 2:
        return None
    a, s, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bullish(a) and bearish(c)):
        return None
    rs = rng(s)
    if rs <= 0 or body(s) > DOJI_BODY * rs:
        return None
    if not (s.l > a.h and c.h < s.l):                    # gapped up then down (island)
        return None
    tr = _gate(bars, i - 2, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('bearish_abandoned_baby', 'bearish', 'triple', 3, i, c.d, tr)


def _upside_gap_two_crows(bars, i, require_trend):
    """向上跳空两只乌鸦 / Upside Gap Two Crows — a long bullish bar, a small bearish bar
    gapping UP, then a second bearish bar that engulfs the first crow yet still
    closes ABOVE the bullish bar's close (the gap holds). A stalling-top warning."""
    if i < 2:
        return None
    a, b, c = bars[i - 2], bars[i - 1], bars[i]
    if not (bullish(a) and bearish(b) and bearish(c)):
        return None
    if b.o <= a.c:                                        # crow 1 gaps up above bar1's close
        return None
    if not (c.o > b.o and c.c < b.c):                     # crow 2 opens higher, closes below crow 1
        return None
    if c.c <= a.c:                                        # ...but still above bar1 close (gap unfilled)
        return None
    tr = _gate(bars, i - 2, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('upside_gap_two_crows', 'bearish', 'triple', 3, i, c.d, tr)


# ---- additional dual-candle reversals (groww catalogue) ----------------------
def _bullish_kicker(bars, i, require_trend):
    """看涨反冲 / Bullish Kicker — a bearish bar then a decisive bullish bar that
    GAPS UP past the prior OPEN, a violent sentiment flip with no overlap. Flagged
    STRONG when the second bar opens clear above the prior HIGH."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bearish(a) and bullish(b)):
        return None
    if b.o < a.o:                        # must open at/above the prior open (gap up)
        return None
    if rng(b) <= 0 or body(b) < BELT_BODY * rng(b):  # a decisive body, not a doji
        return None
    tr = _gate(bars, i - 1, 'bullish', require_trend)
    if not tr:
        return None
    strong = b.o >= a.h                  # a full gap clear of the prior bar
    return PatternHit('bullish_kicker', 'bullish', 'dual', 2, i, b.d, tr, strong,
                      ['FULL_GAP'] if strong else [])


def _bearish_kicker(bars, i, require_trend):
    """看跌反冲 / Bearish Kicker — a bullish bar then a decisive bearish bar that
    GAPS DOWN past the prior OPEN. STRONG when it opens clear below the prior LOW."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not (bullish(a) and bearish(b)):
        return None
    if b.o > a.o:                        # must open at/below the prior open (gap down)
        return None
    if rng(b) <= 0 or body(b) < BELT_BODY * rng(b):
        return None
    tr = _gate(bars, i - 1, 'bearish', require_trend)
    if not tr:
        return None
    strong = b.o <= a.l
    return PatternHit('bearish_kicker', 'bearish', 'dual', 2, i, b.d, tr, strong,
                      ['FULL_GAP'] if strong else [])


def _bearish_doji_star(bars, i, require_trend):
    """看跌十字星 / Bearish Doji Star — a long bullish bar then a doji that GAPS UP,
    a stall at the highs. The 2-candle warning that precedes an Evening Star."""
    if i < 1:
        return None
    a, b = bars[i - 1], bars[i]
    if not bullish(a):
        return None
    r = rng(b)
    if r <= 0 or body(b) > DOJI_BODY * r:                 # 2nd bar is a doji
        return None
    if body(a) <= 0 or body(b) > STAR_MID * body(a):      # small vs the long 1st bar
        return None
    if body_bot(b) <= a.c:                                # the doji gaps ABOVE the close
        return None
    tr = _gate(bars, i - 1, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('bearish_doji_star', 'bearish', 'dual', 2, i, b.d, tr)


# ---- additional single-candle reversals (groww catalogue) --------------------
def _dragonfly_doji(bars, i, require_trend):
    """蜻蜓十字 / Dragonfly Doji — a doji-grade body at the TOP of the range with a
    long lower tail, capping a decline. A hammer taken to its limit: (almost) no
    real body, so open ≈ high ≈ close, all the action below."""
    b = bars[i]
    r = rng(b)
    if r <= 0:
        return None
    if not (body(b) <= DOJI_BODY * r and upper(b) <= STUB_SHADOW * r):
        return None
    tr = _gate(bars, i, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('dragonfly_doji', 'bullish', 'single', 1, i, b.d, tr)


def _bullish_belt_hold(bars, i, require_trend):
    """看涨捉腰带线 / Bullish Belt Hold — a long bullish bar that OPENS at/near the
    low (no lower shadow) and closes near the high, after a decline. Buyers took
    the bar from the first tick and never let go."""
    b = bars[i]
    r = rng(b)
    if r <= 0 or not bullish(b):
        return None
    if not (lower(b) <= STUB_SHADOW * r and body(b) >= BELT_BODY * r):
        return None
    tr = _gate(bars, i, 'bullish', require_trend)
    if not tr:
        return None
    return PatternHit('bullish_belt_hold', 'bullish', 'single', 1, i, b.d, tr)


def _bearish_belt_hold(bars, i, require_trend):
    """看跌捉腰带线 / Bearish Belt Hold — a long bearish bar that OPENS at/near the
    high (no upper shadow) and closes near the low, after an advance. Sellers
    controlled the bar from the open."""
    b = bars[i]
    r = rng(b)
    if r <= 0 or not bearish(b):
        return None
    if not (upper(b) <= STUB_SHADOW * r and body(b) >= BELT_BODY * r):
        return None
    tr = _gate(bars, i, 'bearish', require_trend)
    if not tr:
        return None
    return PatternHit('bearish_belt_hold', 'bearish', 'single', 1, i, b.d, tr)


# ---- 4-5 candle patterns (continuation + rare reversals, groww catalogue) ----
def _rising_three_methods(bars, i, require_trend):
    """上升三法 / Rising Three Methods — a bullish CONTINUATION: a long bullish bar,
    three small bars that pull back INTO its range (dipping below its midpoint),
    then a long bullish bar breaking to a new high. A rest, then resumption."""
    if i < 4:
        return None
    b1, b2, b3, b4, b5 = bars[i - 4 : i + 1]
    if not (bullish(b1) and bullish(b5)) or body(b1) <= 0 or body(b5) <= 0:
        return None
    mids = (b2, b3, b4)
    if not all(m.h <= b1.h and m.l >= b1.l and body(m) <= body(b1) for m in mids):
        return None
    if min(m.l for m in mids) >= body_mid(b1):           # a DEEP pullback (vs Mat Hold's shallow)
        return None
    if not (b4.c < b1.c and b5.c > b1.h):                # dips, then breaks out above bar1
        return None
    tr = _gate_trend(bars, i - 4, 'up', require_trend)
    if not tr:
        return None
    return PatternHit('rising_three_methods', 'bullish', 'multi', 5, i, b5.d, tr)


def _falling_three_methods(bars, i, require_trend):
    """下降三法 / Falling Three Methods — the bearish mirror: a long bearish bar,
    three small bars rallying up into its range, then a long bearish bar breaking
    to a new low."""
    if i < 4:
        return None
    b1, b2, b3, b4, b5 = bars[i - 4 : i + 1]
    if not (bearish(b1) and bearish(b5)) or body(b1) <= 0 or body(b5) <= 0:
        return None
    mids = (b2, b3, b4)
    if not all(m.h <= b1.h and m.l >= b1.l and body(m) <= body(b1) for m in mids):
        return None
    if max(m.h for m in mids) <= body_mid(b1):
        return None
    if not (b4.c > b1.c and b5.c < b1.l):
        return None
    tr = _gate_trend(bars, i - 4, 'down', require_trend)
    if not tr:
        return None
    return PatternHit('falling_three_methods', 'bearish', 'multi', 5, i, b5.d, tr)


def _mat_hold(bars, i, require_trend):
    """铺垫 / Mat Hold — a bullish CONTINUATION like Rising Three Methods but the
    pause is SHALLOW: the second bar gaps up and the three small bars hold ABOVE
    the first bar's midpoint before a fifth bar breaks out. A stronger hold."""
    if i < 4:
        return None
    b1, b2, b3, b4, b5 = bars[i - 4 : i + 1]
    if not (bullish(b1) and bullish(b5)) or body(b1) <= 0 or body(b5) <= 0:
        return None
    mids = (b2, b3, b4)
    if b2.o <= b1.c:                                     # the pause gaps UP off bar 1
        return None
    if not all(body(m) <= body(b1) for m in mids):
        return None
    if min(m.l for m in mids) < body_mid(b1):           # a SHALLOW hold (stays in the upper half)
        return None
    if body(b5) < 0.5 * body(b1):                       # bar5 must be a LONG resume bar, not a doji
        return None
    if not (b5.c > max(b1.h, b2.h, b3.h, b4.h)):        # a GENUINE breakout: new high vs the whole pause
        return None
    tr = _gate_trend(bars, i - 4, 'up', require_trend)
    if not tr:
        return None
    return PatternHit('mat_hold', 'bullish', 'multi', 5, i, b5.d, tr)


def _bearish_mat_hold(bars, i, require_trend):
    """看跌铺垫 / Bearish Mat Hold — the downtrend mirror: a shallow bounce that
    gaps down and holds below the first bar's midpoint, then a fifth bar breaks
    to a new low."""
    if i < 4:
        return None
    b1, b2, b3, b4, b5 = bars[i - 4 : i + 1]
    if not (bearish(b1) and bearish(b5)) or body(b1) <= 0 or body(b5) <= 0:
        return None
    mids = (b2, b3, b4)
    if b2.o >= b1.c:                                     # the bounce gaps DOWN off bar 1
        return None
    if not all(body(m) <= body(b1) for m in mids):
        return None
    if max(m.h for m in mids) > body_mid(b1):
        return None
    if body(b5) < 0.5 * body(b1):                       # bar5 must be a LONG resume bar, not a doji
        return None
    if not (b5.c < min(b1.l, b2.l, b3.l, b4.l)):        # a GENUINE breakdown: new low vs the whole pause
        return None
    tr = _gate_trend(bars, i - 4, 'down', require_trend)
    if not tr:
        return None
    return PatternHit('bearish_mat_hold', 'bearish', 'multi', 5, i, b5.d, tr)


def _three_line_strike(bars, i, require_trend):
    """看涨三线打击 / Bullish Three-Line Strike — three rising bullish bars, then one
    long bearish bar that opens higher and engulfs all three (closing below the
    first bar's open). Counter-intuitively a bullish CONTINUATION — the strike is
    bought back."""
    if i < 3:
        return None
    b1, b2, b3, b4 = bars[i - 3 : i + 1]
    if not (bullish(b1) and bullish(b2) and bullish(b3) and bearish(b4)):
        return None
    if not (b3.c > b2.c > b1.c):
        return None
    if not (body_bot(b1) <= b2.o <= body_top(b1) and body_bot(b2) <= b3.o <= body_top(b2)):
        return None
    if not (b4.o > b3.c and b4.c < b1.o):                # opens higher, closes below bar1 open
        return None
    tr = _gate_trend(bars, i - 3, 'up', require_trend)
    if not tr:
        return None
    return PatternHit('three_line_strike', 'bullish', 'multi', 4, i, b4.d, tr)


def _bearish_three_line_strike(bars, i, require_trend):
    """看跌三线打击 / Bearish Three-Line Strike — three falling bearish bars, then one
    long bullish bar that opens lower and closes above the first bar's open. A
    bearish CONTINUATION."""
    if i < 3:
        return None
    b1, b2, b3, b4 = bars[i - 3 : i + 1]
    if not (bearish(b1) and bearish(b2) and bearish(b3) and bullish(b4)):
        return None
    if not (b3.c < b2.c < b1.c):
        return None
    if not (body_bot(b1) <= b2.o <= body_top(b1) and body_bot(b2) <= b3.o <= body_top(b2)):
        return None
    if not (b4.o < b3.c and b4.c > b1.o):
        return None
    tr = _gate_trend(bars, i - 3, 'down', require_trend)
    if not tr:
        return None
    return PatternHit('bearish_three_line_strike', 'bearish', 'multi', 4, i, b4.d, tr)


def _ladder_bottom(bars, i, require_trend):
    """梯底 / Ladder Bottom — a bullish REVERSAL: three bearish bars stepping down
    (like Three Black Crows), a small fourth bar, then a decisive bullish fifth
    bar that opens above the fourth and closes above its high. The rungs of the
    ladder give way to a sharp turn."""
    if i < 4:
        return None
    b1, b2, b3, b4, b5 = bars[i - 4 : i + 1]
    if not (bearish(b1) and bearish(b2) and bearish(b3) and bullish(b5)):
        return None
    if not (b3.c < b2.c < b1.c):
        return None
    if not (body_bot(b1) <= b2.o <= body_top(b1) and body_bot(b2) <= b3.o <= body_top(b2)):
        return None
    if not (b5.o > b4.o and b5.c > b4.h):               # the fifth bar decisively reverses
        return None
    tr = _gate(bars, i - 4, 'bullish', require_trend)   # a reversal → prior trend DOWN
    if not tr:
        return None
    return PatternHit('ladder_bottom', 'bullish', 'multi', 5, i, b5.d, tr)


def _concealing_baby_swallow(bars, i, require_trend):
    """孕育吞噬 / Concealing Baby Swallow — a rare bullish REVERSAL of exhaustion:
    two long bearish bars, a third that gaps down, then a fourth long bearish bar
    that completely ENGULFS the third (shadows and all). All four are red, yet the
    engulfing of the gap marks capitulation."""
    if i < 3:
        return None
    b1, b2, b3, b4 = bars[i - 3 : i + 1]
    if not (bearish(b1) and bearish(b2) and bearish(b4)):
        return None
    if not (body(b1) >= BELT_BODY * rng(b1) and body(b2) >= BELT_BODY * rng(b2)):
        return None
    if b3.o >= b2.c:                                     # the third bar gaps DOWN
        return None
    if not (b4.h >= b3.h and b4.l <= b3.l):             # the fourth swallows the third whole
        return None
    tr = _gate(bars, i - 3, 'bullish', require_trend)   # a reversal → prior trend DOWN
    if not tr:
        return None
    return PatternHit('concealing_baby_swallow', 'bullish', 'multi', 4, i, b4.d, tr)


# ---- registry of detector functions -----------------------------------------
# Order is stable and mirrors the Learn catalogue (single → dual → triple).
_DETECTORS = [
    _bullish_pin, _hanging_man, _inverted_hammer, _bearish_pin,
    _dragonfly_doji, _bullish_belt_hold, _bearish_belt_hold,
    _bullish_engulfing, _bearish_engulfing, _piercing, _dark_cloud,
    _tweezer_bottom, _tweezer_top, _bullish_harami, _bearish_harami,
    _bullish_counter, _bearish_counter, _one_white_soldier, _one_black_crow,
    _bullish_kicker, _bearish_kicker, _bearish_doji_star,
    _morning_star, _evening_star, _three_soldiers, _three_crows,
    _three_inside_up, _three_inside_down, _three_outside_up, _three_outside_down,
    _bullish_abandoned_baby, _bearish_abandoned_baby, _upside_gap_two_crows,
    _rising_three_methods, _falling_three_methods, _mat_hold, _bearish_mat_hold,
    _three_line_strike, _bearish_three_line_strike, _ladder_bottom, _concealing_baby_swallow,
]

# Every key the library can emit — handy for validation / API enumeration.
PATTERN_KEYS = [
    'bullish_pin', 'hanging_man', 'inverted_hammer', 'bearish_pin',
    'dragonfly_doji', 'bullish_belt_hold', 'bearish_belt_hold',
    'bullish_engulfing', 'bearish_engulfing', 'piercing', 'dark_cloud',
    'tweezer_bottom', 'tweezer_top', 'bullish_harami', 'bearish_harami',
    'bullish_counter', 'bearish_counter', 'one_white_soldier', 'one_black_crow',
    'bullish_kicker', 'bearish_kicker', 'bearish_doji_star',
    'morning_star', 'evening_star', 'three_soldiers', 'three_crows',
    'three_inside_up', 'three_inside_down', 'three_outside_up', 'three_outside_down',
    'bullish_abandoned_baby', 'bearish_abandoned_baby', 'upside_gap_two_crows',
    'rising_three_methods', 'falling_three_methods', 'mat_hold', 'bearish_mat_hold',
    'three_line_strike', 'bearish_three_line_strike', 'ladder_bottom', 'concealing_baby_swallow',
]


# ---- public API --------------------------------------------------------------
def classify(bars: list[Bar], i: int, require_trend: bool = True) -> list[PatternHit]:
    """Every pattern whose LAST bar is index `i`."""
    out: list[PatternHit] = []
    for fn in _DETECTORS:
        hit = fn(bars, i, require_trend)
        if hit is not None:
            out.append(hit)
    return out


def find_all(
    bars: list[Bar],
    keys: list[str] | set[str] | None = None,
    require_trend: bool = True,
) -> list[tuple[PatternHit, int]]:
    """Every pattern across the series (for backtest / screener), by end index.
    `keys` restricts to a chosen subset (None = all)."""
    keyset = set(keys) if keys else None
    out: list[tuple[PatternHit, int]] = []
    for i in range(len(bars)):
        for hit in classify(bars, i, require_trend):
            if keyset is None or hit.key in keyset:
                out.append((hit, i))
    return out


def detect_recent(
    bars: list[Bar],
    keys: list[str] | set[str] | None = None,
    require_trend: bool = True,
    within: int = RECENT_BARS,
) -> list[PatternHit]:
    """Patterns whose last bar falls in the final `within` bars — the screener's
    'what is printing right now' view. Newest first."""
    keyset = set(keys) if keys else None
    n = len(bars)
    out: list[PatternHit] = []
    for i in range(n - 1, max(-1, n - 1 - within), -1):
        for hit in classify(bars, i, require_trend):
            if keyset is None or hit.key in keyset:
                out.append(hit)
    return out
