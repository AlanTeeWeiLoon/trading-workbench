"""Chart-pattern detectors for the Pattern Screener (classic multi-week shapes,
not the 1-3 bar candlestick patterns in candles.py).

Every detector reads the same skeleton: the series' swing points (a zigzag of
alternating highs and lows, each swing at least `_swing_min` in size), then
looks for its shape among the most recent ones. A match reports what a trader
needs to act on it, not just a name: the pattern's key points (for drawing),
the breakout level, a measured-move target, the stop that invalidates it, and
a status:

  forming   the shape is complete and price sits between it and the breakout
            level, not yet through
  breakout  price closed through the breakout level within the last
            `BREAKOUT_FRESH` bars and hasn't fallen back

Rules follow the classic definitions (Bulkowski's identification guidelines
for double tops / bottoms: troughs within ~6% of each other, weeks apart, a
real rebound between them, a prior trend into the pattern, confirmed by a
close beyond the middle peak, target = the pattern's height). They are
deliberately strict: a screen that shows ten clean patterns is useful, one
that shows two hundred vague ones is not.

Pure functions over Bar lists; no I/O, no moomoo.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .force_strike_service import Bar

BREAKOUT_FRESH = 5  # a breakout older than this many bars is no longer news
WINDOW = 160  # bars a pattern may span back from today

PATTERNS = {
    "double_bottom": ("Double Bottom", "bullish"),
    "double_top": ("Double Top", "bearish"),
    "ascending_triangle": ("Ascending Triangle", "bullish"),
    "descending_triangle": ("Descending Triangle", "bearish"),
    "bull_flag": ("Bull Flag", "bullish"),
    "bear_flag": ("Bear Flag", "bearish"),
}


@dataclass
class Point:
    i: int
    d: str
    p: float
    label: str


@dataclass
class Match:
    pattern: str
    name: str
    direction: str  # bullish | bearish
    status: str  # forming | breakout
    breakout: float  # the level that confirms it
    target: float  # measured move
    stop: float  # where the pattern is wrong
    height_pct: float  # pattern height vs the breakout level, %
    quality: int  # 0-100, how textbook it is
    start: str  # first bar of the pattern
    breakout_date: str | None
    points: list[Point] = field(default_factory=list)
    # straight lines to draw: (from point index in `points`, to index) or a level
    lines: list[tuple[str, float, float, str, str]] = field(default_factory=list)  # (kind, p0, p1, d0, d1)
    note: str = ""


# ---------------------------------------------------------------- swings


def atr_pct(bars: list[Bar], n: int = 14) -> float:
    """Average true range over the last n bars, as % of the last close."""
    if len(bars) < n + 1:
        return 2.0
    trs = []
    for a, b in zip(bars[-n - 1 : -1], bars[-n:]):
        trs.append(max(b.h - b.l, abs(b.h - a.c), abs(b.l - a.c)))
    return 100.0 * (sum(trs) / n) / bars[-1].c if bars[-1].c else 2.0


def _swing_min(bars: list[Bar]) -> float:
    """Smallest move that counts as a swing: 2.5x ATR, never under 3% —
    ordinary daily noise must not register as a peak or a trough."""
    return max(3.0, 2.5 * atr_pct(bars))


def zigzag(bars: list[Bar], min_pct: float | None = None) -> list[Point]:
    """Alternating swing highs (label 'H') and lows ('L'): a new extreme is
    only fixed once price has moved min_pct% away from it the other way.
    The last, still-open swing is included (it is today's running extreme)."""
    if len(bars) < 3:
        return []
    m = (min_pct if min_pct is not None else _swing_min(bars)) / 100.0
    pts: list[Point] = []
    hi_i = lo_i = 0
    trend = 0  # +1 looking for a high, -1 looking for a low, 0 undecided
    for i, b in enumerate(bars):
        if b.h > bars[hi_i].h:
            hi_i = i
        if b.l < bars[lo_i].l:
            lo_i = i
        if trend >= 0 and b.l <= bars[hi_i].h * (1 - m) and hi_i < i:
            if trend == 0 and lo_i < hi_i:
                pts.append(Point(lo_i, bars[lo_i].d, bars[lo_i].l, "L"))
            pts.append(Point(hi_i, bars[hi_i].d, bars[hi_i].h, "H"))
            trend, lo_i = -1, i
        elif trend <= 0 and b.h >= bars[lo_i].l * (1 + m) and lo_i < i:
            if trend == 0 and hi_i < lo_i:
                pts.append(Point(hi_i, bars[hi_i].d, bars[hi_i].h, "H"))
            pts.append(Point(lo_i, bars[lo_i].d, bars[lo_i].l, "L"))
            trend, hi_i = 1, i
    # the open swing: the running extreme in the current direction
    if trend == -1 and (not pts or pts[-1].i != lo_i):
        pts.append(Point(lo_i, bars[lo_i].d, bars[lo_i].l, "L"))
    elif trend == 1 and (not pts or pts[-1].i != hi_i):
        pts.append(Point(hi_i, bars[hi_i].d, bars[hi_i].h, "H"))
    return pts


def _first_close_beyond(bars: list[Bar], start: int, level: float, up: bool) -> int | None:
    for j in range(start, len(bars)):
        if (bars[j].c > level) if up else (bars[j].c < level):
            return j
    return None


def _status(bars: list[Bar], after: int, level: float, up: bool) -> tuple[str, int | None] | None:
    """forming / breakout for a level that confirms a pattern, or None when the
    breakout is stale or failed. `after` = first bar that may break out."""
    last = len(bars) - 1
    j = _first_close_beyond(bars, after, level * (1.003 if up else 0.997), up)
    if j is None:
        return "forming", None
    if last - j >= BREAKOUT_FRESH:
        return None  # old news
    c = bars[-1].c
    if (c < level * 0.985) if up else (c > level * 1.015):
        return None  # broke out and fell back: a failed breakout
    return "breakout", j


# ---------------------------------------------------------------- double bottom / top


def _double(bars: list[Bar], pts: list[Point], bottom: bool) -> Match | None:
    key = "double_bottom" if bottom else "double_top"
    t = "L" if bottom else "H"
    last = len(bars) - 1
    trough = [p for p in pts if p.label == t]
    if len(trough) < 2:
        return None
    a, b = trough[-2], trough[-1]
    # the zigzag alternates, so exactly one opposite swing sits between them
    mids = [p for p in pts if a.i < p.i < b.i]
    if len(mids) != 1:
        return None
    mid = mids[0]
    span = b.i - a.i
    if not 10 <= span <= 120 or last - b.i > 60 or b.i - mid.i < 3:
        return None
    diff = abs(b.p - a.p) / min(a.p, b.p) * 100
    if diff > 6.0:
        return None
    extreme = min(a.p, b.p) if bottom else max(a.p, b.p)
    height = abs(mid.p - extreme) / extreme * 100
    if height < max(8.0, 3 * atr_pct(bars)):
        return None
    # a prior trend INTO the pattern: the 60 bars before the first trough
    before = bars[max(0, a.i - 60) : a.i]
    if not before:
        return None
    lead = (max(x.h for x in before) / a.p - 1) * 100 if bottom else (1 - min(x.l for x in before) / a.p) * 100
    if lead < 10.0:
        return None
    # nothing after the second trough may undercut the pattern
    tail = bars[b.i + 1 :]
    if tail and ((min(x.l for x in tail) < extreme * 0.97) if bottom else (max(x.h for x in tail) > extreme * 1.03)):
        return None
    st = _status(bars, b.i + 1, mid.p, up=bottom)
    if st is None:
        return None
    status, bj = st
    c = bars[-1].c
    if status == "forming":
        # ready = already climbed at least half way back to the neckline
        half = extreme + (mid.p - extreme) * 0.5
        if (c < half) if bottom else (c > half):
            return None
    neck = mid.p
    target = neck * (1 + height / 100) if bottom else neck * (1 - height / 100)
    stop = extreme * (0.98 if bottom else 1.02)
    # quality: equal troughs, a deep pattern, a long lead-in, quieter 2nd trough
    va = sum(x.v for x in bars[max(0, a.i - 2) : a.i + 3])
    vb = sum(x.v for x in bars[max(0, b.i - 2) : b.i + 3])
    q = 100 - diff * 7 + min(10, height - 8) + min(10, (lead - 10) / 2) + (8 if vb < va else 0) - 18
    name, direction = PATTERNS[key]
    return Match(
        pattern=key, name=name, direction=direction, status=status,
        breakout=round(neck, 2), target=round(target, 2), stop=round(stop, 2),
        height_pct=round(height, 1), quality=int(max(5, min(100, q))),
        start=a.d, breakout_date=bars[bj].d if bj is not None else None,
        points=[
            Point(a.i, a.d, round(a.p, 2), "1st low" if bottom else "1st high"),
            Point(mid.i, mid.d, round(mid.p, 2), "Neckline"),
            Point(b.i, b.d, round(b.p, 2), "2nd low" if bottom else "2nd high"),
        ],
        lines=[("level", round(neck, 2), round(neck, 2), a.d, bars[-1].d)],
        note=f"Troughs {diff:.1f}% apart, {span} bars; {height:.0f}% deep" if bottom
        else f"Peaks {diff:.1f}% apart, {span} bars; {height:.0f}% deep",
    )


# ---------------------------------------------------------------- triangles


def _triangle(bars: list[Bar], pts: list[Point], ascending: bool) -> Match | None:
    """Ascending: a flat ceiling (2+ swing highs within 2.5%) over rising lows.
    Descending is the mirror: a flat floor under falling highs."""
    flat_t = "H" if ascending else "L"
    m = _triangle_on(bars, pts, ascending)
    # A breakout rally is itself the newest swing on the flat side, and it sits
    # above the ceiling, so judge the triangle without it too.
    if m is None and pts and pts[-1].label == flat_t and pts[-1].i >= len(bars) - 1 - 2 * BREAKOUT_FRESH:
        m = _triangle_on(bars, pts[:-1], ascending)
    return m


def _triangle_on(bars: list[Bar], pts: list[Point], ascending: bool) -> Match | None:
    key = "ascending_triangle" if ascending else "descending_triangle"
    flat_t, slope_t = ("H", "L") if ascending else ("L", "H")
    flats = [p for p in pts if p.label == flat_t]
    if len(flats) < 2:
        return None
    # the latest run of flat-side swings that agree within 2.5%
    run = [flats[-1]]
    for p in reversed(flats[:-1]):
        lvl = max(x.p for x in run + [p]) if ascending else min(x.p for x in run + [p])
        if all(abs(x.p - lvl) / lvl * 100 <= 2.5 for x in run + [p]):
            run.insert(0, p)
        else:
            break
    if len(run) < 2:
        return None
    first = run[0]
    level = max(x.p for x in run) if ascending else min(x.p for x in run)
    slopes = [p for p in pts if p.label == slope_t and p.i > first.i - 1]
    # the slope side must start before the last flat touch and keep converging
    slopes = [p for p in slopes if p.i < run[-1].i] + [p for p in slopes if p.i > run[-1].i][:1]
    if len(slopes) < 2:
        return None
    rising = all((b.p > a.p * 1.005) if ascending else (b.p < a.p * 0.995) for a, b in zip(slopes, slopes[1:]))
    if not rising:
        return None
    last = len(bars) - 1
    span = last - first.i
    if not 15 <= span <= WINDOW or last - run[-1].i > 40:
        return None
    base = slopes[0].p
    height = abs(level - base) / level * 100
    if height < max(5.0, 2 * atr_pct(bars)):
        return None
    # converging: the last slope swing sits nearer the flat side than the first
    if abs(level - slopes[-1].p) > abs(level - base) * 0.8:
        return None
    st = _status(bars, run[-1].i + 1, level, up=ascending)
    if st is None:
        return None
    status, bj = st
    c = bars[-1].c
    if status == "forming":
        # still inside: within 6% of the flat side and not under the slope side
        if abs(level - c) / level * 100 > 6.0:
            return None
        if (c < slopes[-1].p) if ascending else (c > slopes[-1].p):
            return None
    target = level * (1 + height / 100) if ascending else level * (1 - height / 100)
    stop = slopes[-1].p * (0.98 if ascending else 1.02)
    q = 55 + 8 * min(3, len(run) - 1) + 6 * min(3, len(slopes) - 1) + min(10, height - 5)
    name, direction = PATTERNS[key]
    points = sorted(
        [Point(p.i, p.d, round(p.p, 2), "Resistance" if ascending else "Support") for p in run]
        + [Point(p.i, p.d, round(p.p, 2), "Higher low" if ascending else "Lower high") for p in slopes],
        key=lambda x: x.i,
    )
    return Match(
        pattern=key, name=name, direction=direction, status=status,
        breakout=round(level, 2), target=round(target, 2), stop=round(stop, 2),
        height_pct=round(height, 1), quality=int(max(5, min(100, q))),
        start=min(first.d, slopes[0].d), breakout_date=bars[bj].d if bj is not None else None,
        points=points,
        lines=[
            ("level", round(level, 2), round(level, 2), first.d, bars[-1].d),
            ("trend", round(slopes[0].p, 2), round(slopes[-1].p, 2), slopes[0].d, slopes[-1].d),
        ],
        note=f"{len(run)} touches of {level:.2f}, {len(slopes)} {'higher lows' if ascending else 'lower highs'}",
    )


# ---------------------------------------------------------------- flags


def _flag(bars: list[Bar], bull: bool) -> Match | None:
    """A sharp pole (15%+ in 20 bars or fewer) then a tight, sideways-to-
    counter-trend pause of 4-20 bars that gives back no more than half the
    pole. Breakout = a close beyond the flag's far edge."""
    key = "bull_flag" if bull else "bear_flag"
    last = len(bars) - 1
    best = None
    # the pole's end is the extreme of the last 25 bars (before the flag)
    for top in range(max(0, last - 24), last - 3):
        seg = bars[max(0, top - 20) : top + 1]
        if bull:
            lo_j = min(range(len(seg)), key=lambda k: seg[k].l)
            base, peak = seg[lo_j].l, bars[top].h
            gain = (peak / base - 1) * 100
        else:
            hi_j = max(range(len(seg)), key=lambda k: seg[k].h)
            base, peak = seg[hi_j].h, bars[top].l
            gain = (1 - peak / base) * 100
        if gain >= 15 and (best is None or gain > best[2]):
            best = (top, top - (len(seg) - 1 - (lo_j if bull else hi_j)), gain, base, peak)
    if best is None:
        return None
    top, pole_start, gain, base, peak = best
    if top - pole_start < 3:
        return None  # a one-day gap is not a pole
    # ...nor is a run that is mostly one gap (EWZ +12% overnight on 2026-10-05):
    # a pole is a run of buying, so no single bar may carry 60% of it
    moves = [abs(bars[k].c - bars[k - 1].c) for k in range(pole_start + 1, top + 1)]
    if moves and max(moves) > 0.6 * abs(bars[top].c - bars[pole_start].c):
        return None
    flag = bars[top + 1 :]
    # leave the last bar out of the box when it is the breakout candidate
    box = flag[:-1] if len(flag) > 4 else flag
    if not 4 <= len(flag) <= 20:
        return None
    hi = max(x.h for x in box)
    lo = min(x.l for x in box)
    pole = abs(peak - base)
    if bull:
        if hi > peak * 1.01 or (peak - lo) > pole * 0.5:
            return None
    else:
        if lo < peak * 0.99 or (hi - peak) > pole * 0.5:
            return None
    if (hi - lo) > pole * 0.5:
        return None
    # no new extreme in the flag: drifting against the pole or sideways
    drift = (box[-1].c - box[0].c) / box[0].c * 100
    if (drift > 3) if bull else (drift < -3):
        return None
    edge = hi if bull else lo
    c = bars[-1].c
    if (c > edge * 1.003) if bull else (c < edge * 0.997):
        status, bdate = "breakout", bars[-1].d
    else:
        status, bdate = "forming", None
        if (c < lo) if bull else (c > hi):
            return None
    # measured move in percent, so a deep bear pole can't project below zero
    target = edge * (1 + gain / 100) if bull else edge * (1 - gain / 100)
    stop = lo * 0.99 if bull else hi * 1.01
    height = pole / edge * 100
    tight = (hi - lo) / pole
    q = 60 + min(20, (gain - 15)) + int((0.5 - tight) * 40)
    name, direction = PATTERNS[key]
    return Match(
        pattern=key, name=name, direction=direction, status=status,
        breakout=round(edge, 2), target=round(target, 2), stop=round(stop, 2),
        height_pct=round(height, 1), quality=int(max(5, min(100, q))),
        start=bars[pole_start].d, breakout_date=bdate,
        points=[
            Point(pole_start, bars[pole_start].d, round(base, 2), "Pole start"),
            Point(top, bars[top].d, round(peak, 2), "Pole top" if bull else "Pole low"),
        ],
        lines=[
            ("level", round(hi, 2), round(hi, 2), bars[top + 1].d, bars[-1].d),
            ("level", round(lo, 2), round(lo, 2), bars[top + 1].d, bars[-1].d),
        ],
        note=f"{gain:.0f}% pole in {top - pole_start} bars, {len(flag)}-bar flag",
    )


# ---------------------------------------------------------------- entry point


def detect(bars: list[Bar], wanted: list[str] | None = None) -> list[Match]:
    """Every wanted pattern the series shows now (at most one per pattern)."""
    want = set(wanted or PATTERNS)
    bars = bars[-(WINDOW + 60) :]  # the window plus room for the lead-in trend
    if len(bars) < 60:
        return []
    pts = zigzag(bars)
    out: list[Match] = []
    for key, fn in (
        ("double_bottom", lambda: _double(bars, pts, True)),
        ("double_top", lambda: _double(bars, pts, False)),
        ("ascending_triangle", lambda: _triangle(bars, pts, True)),
        ("descending_triangle", lambda: _triangle(bars, pts, False)),
        ("bull_flag", lambda: _flag(bars, True)),
        ("bear_flag", lambda: _flag(bars, False)),
    ):
        if key in want:
            m = fn()
            if m is not None:
                out.append(m)
    return out
