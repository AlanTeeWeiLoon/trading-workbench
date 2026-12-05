"""Chart-pattern detectors: each shape built bar by bar from anchor prices, so
the expected match (and its breakout / target / stop) is known exactly, plus
the near misses that must NOT match."""
from datetime import date, timedelta

from app.services import chart_patterns as cp
from app.services.force_strike_service import Bar


def path(*anchors: tuple[int, float], wiggle: float = 0.005) -> list[Bar]:
    """Daily bars walking straight between (index, close) anchors; each bar's
    high / low sit `wiggle` either side of its close."""
    closes: list[float] = []
    for (i0, p0), (i1, p1) in zip(anchors, anchors[1:]):
        for k in range(i0, i1):
            closes.append(p0 + (p1 - p0) * (k - i0) / (i1 - i0))
    closes.append(anchors[-1][1])
    d0 = date(2026, 1, 1)
    out = []
    for k, c in enumerate(closes):
        prev = closes[k - 1] if k else c
        out.append(Bar((d0 + timedelta(days=k)).isoformat(), prev, c * (1 + wiggle), c * (1 - wiggle), c, 1e6))
    return out


def find(bars, key):
    return next((m for m in cp.detect(bars, [key]) if m.pattern == key), None)


# ---------------------------------------------------------------- double bottom


def test_double_bottom_forming():
    # 100 -> 70 (a 30% fall into it), rebound to 80, retest 71, now 78
    bars = path((0, 100), (60, 70), (80, 80), (100, 71), (115, 78))
    m = find(bars, "double_bottom")
    assert m is not None and m.status == "forming" and m.direction == "bullish"
    assert abs(m.breakout - 80 * 1.005) < 0.01  # the neckline = the middle peak's high
    assert m.stop < 70 * 0.995  # under the lower trough
    assert m.target > m.breakout
    assert [p.label for p in m.points] == ["1st low", "Neckline", "2nd low"]


def test_double_bottom_breakout_is_fresh_then_stale():
    bars = path((0, 100), (60, 70), (80, 80), (100, 71), (116, 83))
    m = find(bars, "double_bottom")
    assert m is not None and m.status == "breakout" and m.breakout_date is not None
    # ...but the same breakout 10 bars on is old news
    later = path((0, 100), (60, 70), (80, 80), (100, 71), (116, 83), (126, 84))
    assert find(later, "double_bottom") is None


def test_double_bottom_needs_a_decline_into_it():
    # the same W, but sitting on a flat base: no prior trend, no pattern
    bars = path((0, 72), (60, 70), (80, 80), (100, 71), (115, 78))
    assert find(bars, "double_bottom") is None


def test_double_bottom_troughs_too_far_apart_in_price():
    # second low 12% above the first: a higher low, not a double bottom
    bars = path((0, 100), (60, 70), (80, 86), (100, 78.5), (115, 84))
    assert find(bars, "double_bottom") is None


def test_failed_breakout_is_not_reported():
    # cleared the neckline, then fell back well under it
    bars = path((0, 100), (60, 70), (80, 80), (100, 71), (112, 82), (115, 76))
    m = find(bars, "double_bottom")
    assert m is None or m.status != "breakout"


def test_double_top_mirror():
    bars = path((0, 70), (60, 100), (80, 88), (100, 99), (115, 91))
    m = find(bars, "double_top")
    assert m is not None and m.direction == "bearish" and m.status == "forming"
    assert m.target < m.breakout < m.stop


# ---------------------------------------------------------------- triangles


def test_ascending_triangle_forming():
    bars = path((0, 50), (30, 60), (45, 54), (60, 60), (75, 56), (90, 60.2), (100, 58), (105, 59.5))
    m = find(bars, "ascending_triangle")
    assert m is not None and m.status == "forming"
    assert abs(m.breakout - 60.2 * 1.005) < 0.05  # the flat ceiling
    assert m.stop < 58  # under the last higher low
    assert sum(p.label == "Higher low" for p in m.points) >= 2


def test_ascending_triangle_breakout():
    bars = path((0, 50), (30, 60), (45, 54), (60, 60), (75, 56), (90, 60.2), (100, 58), (106, 62.5))
    m = find(bars, "ascending_triangle")
    assert m is not None and m.status == "breakout"


def test_falling_lows_are_not_an_ascending_triangle():
    bars = path((0, 50), (30, 60), (45, 56), (60, 60), (75, 54), (90, 60.2), (100, 52), (105, 57))
    assert find(bars, "ascending_triangle") is None


def test_descending_triangle_mirror():
    bars = path((0, 70), (30, 60), (45, 66), (60, 60), (75, 64), (90, 59.8), (100, 62), (105, 60.5))
    m = find(bars, "descending_triangle")
    assert m is not None and m.direction == "bearish"


# ---------------------------------------------------------------- flags


def test_bull_flag_forming_and_breakout():
    base = [(0, 50), (40, 50), (50, 62), (60, 59)]
    m = find(path(*base, (62, 59.5)), "bull_flag")
    assert m is not None and m.status == "forming"
    assert m.target - m.breakout > 10  # the pole's height again
    b = find(path(*base, (62, 59.5), (63, 63.5)), "bull_flag")
    assert b is not None and b.status == "breakout"


def test_slow_drift_up_is_not_a_flag():
    # +12% over 20 bars: no pole
    assert find(path((0, 50), (40, 50), (60, 56), (68, 55)), "bull_flag") is None


def test_flag_that_gives_back_the_pole_is_not_a_flag():
    # pole 50 -> 62, then back down to 54: more than half retraced
    assert find(path((0, 50), (40, 50), (50, 62), (60, 54)), "bull_flag") is None


def test_bear_flag_mirror():
    m = find(path((0, 60), (40, 60), (50, 48), (60, 50.5), (62, 50)), "bear_flag")
    assert m is not None and m.direction == "bearish"


# ---------------------------------------------------------------- noise


def test_a_plain_trend_shows_no_patterns():
    up = path((0, 50), (150, 80))
    assert cp.detect(up) == []


def test_a_one_gap_pole_is_not_a_flag():
    # 50 flat, a +16% overnight gap inside a 4-bar "pole", then a pause
    bars = path((0, 50), (40, 50), (42, 50.5), (43, 58.5), (44, 59), (54, 57.5), (56, 58))
    assert find(bars, "bull_flag") is None
