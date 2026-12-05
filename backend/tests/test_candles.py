"""Candlestick pattern library — synthetic-bar tests.

For every pattern: a POSITIVE case (the shape, in the right trend), a NEAR-MISS
that sits just outside one numeric threshold and must NOT match, and a
WRONG-TREND case that must be gated out. Assertions are key-specific (a formation
can incidentally satisfy a neighbouring pattern too — we only care about the key
under test), which is what locks each threshold in place.
"""
from datetime import date, timedelta

from app.services.candles import classify
from app.services.force_strike_service import Bar


def _d(i: int) -> str:
    return (date(2024, 1, 1) + timedelta(days=i)).isoformat()


def _ctx(direction: str, n: int = 6, level: float = 100.0, step: float = 1.5) -> list[Bar]:
    """`n` bars trending toward `level` (last close == level). Only the closes
    matter — they feed the trend gate that precedes the formation."""
    out: list[Bar] = []
    for k in range(n):
        off = step * (n - 1 - k)
        c = level + off if direction == 'down' else level - off
        out.append(Bar(_d(k), c + 0.1, c + 0.4, c - 0.4, c))
    return out


def _keys(bars: list[Bar], rt: bool = True) -> set[str]:
    return {h.key for h in classify(bars, len(bars) - 1, rt)}


# ---- single-candle: long-lower-tail (bullish_pin ↔ hanging_man) --------------
_LONG_LOWER = Bar(_d(6), 100.0, 100.8, 97.0, 100.5)      # body .5, lower 3.0, upper .3
_SHORT_LOWER = Bar(_d(6), 100.0, 100.8, 99.3, 100.5)     # lower .7 < 2×body → no tail


def test_bullish_pin_positive():
    keys = _keys(_ctx('down') + [_LONG_LOWER])
    assert 'bullish_pin' in keys
    assert 'bullish_pin' in _keys(_ctx('down') + [_LONG_LOWER], rt=False)


def test_bullish_pin_near_miss():
    assert 'bullish_pin' not in _keys(_ctx('down') + [_SHORT_LOWER])


def test_long_lower_in_uptrend_is_hanging_man_not_pin():
    keys = _keys(_ctx('up') + [_LONG_LOWER])
    assert 'hanging_man' in keys
    assert 'bullish_pin' not in keys


# ---- single-candle: long-upper-tail (inverted_hammer ↔ bearish_pin) ----------
_LONG_UPPER = Bar(_d(6), 100.0, 103.0, 99.3, 99.6)       # body .4, upper 3.0, lower .3
_SHORT_UPPER = Bar(_d(6), 100.0, 100.7, 99.3, 99.6)      # upper .7 < 2×body → no tail


def test_inverted_hammer_positive():
    assert 'inverted_hammer' in _keys(_ctx('down') + [_LONG_UPPER])


def test_inverted_hammer_near_miss():
    assert 'inverted_hammer' not in _keys(_ctx('down') + [_SHORT_UPPER])


def test_long_upper_in_uptrend_is_bearish_pin_not_inverted():
    keys = _keys(_ctx('up') + [_LONG_UPPER])
    assert 'bearish_pin' in keys
    assert 'inverted_hammer' not in keys


# ---- single-candle: dragonfly doji + belt holds ------------------------------
def test_dragonfly_doji_positive_and_wrong_trend():
    doji = Bar(_d(6), 100.0, 100.2, 97.0, 100.05)        # body .05, upper .15, long lower
    assert 'dragonfly_doji' in _keys(_ctx('down') + [doji])
    assert 'dragonfly_doji' not in _keys(_ctx('up') + [doji])  # trend gate


def test_dragonfly_doji_near_miss_body_too_big():
    fat = Bar(_d(6), 100.0, 100.8, 97.0, 100.5)          # body .5 = 13% > doji 10%
    assert 'dragonfly_doji' not in _keys(_ctx('down') + [fat])


def test_bullish_belt_hold_positive_and_near_miss():
    belt = Bar(_d(6), 97.0, 100.2, 97.0, 100.0)          # opens at low, long green body
    assert 'bullish_belt_hold' in _keys(_ctx('down') + [belt])
    shadowed = Bar(_d(6), 98.0, 100.2, 97.0, 100.0)      # lower shadow 1.0 = 31% > stub 25%
    assert 'bullish_belt_hold' not in _keys(_ctx('down') + [shadowed])


def test_bullish_belt_hold_wrong_trend():
    belt = Bar(_d(6), 97.0, 100.2, 97.0, 100.0)
    assert 'bullish_belt_hold' not in _keys(_ctx('up') + [belt])


def test_bearish_belt_hold_positive_and_near_miss():
    belt = Bar(_d(6), 103.0, 103.0, 99.8, 100.0)         # opens at high, long red body
    assert 'bearish_belt_hold' in _keys(_ctx('up') + [belt])
    shadowed = Bar(_d(6), 102.0, 103.0, 99.8, 100.0)     # upper shadow 1.0 = 31% > stub 25%
    assert 'bearish_belt_hold' not in _keys(_ctx('up') + [shadowed])


def test_bearish_belt_hold_wrong_trend():
    belt = Bar(_d(6), 103.0, 103.0, 99.8, 100.0)
    assert 'bearish_belt_hold' not in _keys(_ctx('down') + [belt])


# ---- dual: engulfing ---------------------------------------------------------
def test_bullish_engulfing_positive_and_wrong_trend():
    a = Bar(_d(6), 100.5, 100.7, 99.3, 99.5)             # bearish
    b = Bar(_d(7), 99.3, 101.0, 99.2, 100.8)             # bullish, swallows body
    assert 'bullish_engulfing' in _keys(_ctx('down') + [a, b])
    assert 'bullish_engulfing' not in _keys(_ctx('up') + [a, b])  # trend gate


def test_bullish_engulfing_near_miss():
    a = Bar(_d(6), 100.5, 100.7, 99.3, 99.5)
    b = Bar(_d(7), 99.3, 100.4, 99.2, 100.3)             # top 100.3 < a-top 100.5
    assert 'bullish_engulfing' not in _keys(_ctx('down') + [a, b])


def test_bearish_engulfing_positive():
    a = Bar(_d(6), 99.5, 100.7, 99.3, 100.5)             # bullish
    b = Bar(_d(7), 100.7, 100.8, 99.0, 99.2)             # bearish, swallows body
    assert 'bearish_engulfing' in _keys(_ctx('up') + [a, b])


# ---- dual: piercing / dark cloud ---------------------------------------------
def test_piercing_positive_and_near_miss():
    a = Bar(_d(6), 101.0, 101.2, 98.8, 99.0)             # bearish, body mid = 100
    good = Bar(_d(7), 98.5, 100.4, 98.3, 100.2)          # closes above mid, below open
    weak = Bar(_d(7), 98.5, 100.0, 98.3, 99.8)           # closes below mid → not piercing
    assert 'piercing' in _keys(_ctx('down') + [a, good])
    assert 'piercing' not in _keys(_ctx('down') + [a, weak])


def test_dark_cloud_positive():
    a = Bar(_d(6), 99.0, 101.2, 98.8, 101.0)             # bullish, body mid = 100
    b = Bar(_d(7), 101.5, 101.6, 99.6, 99.8)             # closes below mid, above open
    assert 'dark_cloud' in _keys(_ctx('up') + [a, b])


# ---- dual: tweezers ----------------------------------------------------------
def test_tweezer_bottom_positive_and_near_miss():
    a = Bar(_d(6), 100.5, 100.7, 99.0, 99.6)
    eq = Bar(_d(7), 99.6, 100.4, 99.0, 100.2)            # equal low 99.0
    off = Bar(_d(7), 99.6, 100.4, 99.3, 100.2)           # low 99.3 ≠ 99.0
    assert 'tweezer_bottom' in _keys(_ctx('down') + [a, eq])
    assert 'tweezer_bottom' not in _keys(_ctx('down') + [a, off])


def test_tweezer_top_positive():
    a = Bar(_d(6), 99.5, 101.0, 99.3, 100.4)
    b = Bar(_d(7), 100.4, 101.0, 99.6, 99.8)             # equal high 101.0
    assert 'tweezer_top' in _keys(_ctx('up') + [a, b])


# ---- dual: harami ------------------------------------------------------------
def test_bullish_harami_positive_and_near_miss():
    a = Bar(_d(6), 101.0, 101.2, 98.8, 99.0)             # big bearish body 2.0
    inside = Bar(_d(7), 99.8, 100.4, 99.6, 100.2)        # body .4 inside
    toobig = Bar(_d(7), 99.2, 101.0, 99.0, 100.9)        # body 1.7 > .6×2.0
    assert 'bullish_harami' in _keys(_ctx('down') + [a, inside])
    assert 'bullish_harami' not in _keys(_ctx('down') + [a, toobig])


def test_bearish_harami_positive():
    a = Bar(_d(6), 99.0, 101.2, 98.8, 101.0)             # big bullish body 2.0
    b = Bar(_d(7), 100.2, 100.4, 99.6, 99.8)             # body .4 inside
    assert 'bearish_harami' in _keys(_ctx('up') + [a, b])


# ---- dual: counterattack -----------------------------------------------------
def test_bullish_counter_positive_and_wrong_trend():
    a = Bar(_d(6), 101.0, 101.2, 99.3, 99.5)             # bearish
    b = Bar(_d(7), 98.8, 100.0, 98.6, 99.5)              # bullish, equal close 99.5
    assert 'bullish_counter' in _keys(_ctx('down') + [a, b])
    assert 'bullish_counter' not in _keys(_ctx('up') + [a, b])


def test_bearish_counter_positive():
    a = Bar(_d(6), 99.0, 100.7, 98.8, 100.5)             # bullish
    b = Bar(_d(7), 101.2, 101.4, 100.3, 100.5)           # bearish, equal close 100.5
    assert 'bearish_counter' in _keys(_ctx('up') + [a, b])


# ---- dual: one soldier / crow ------------------------------------------------
def test_one_white_soldier_positive_and_near_miss():
    a = Bar(_d(6), 100.5, 100.6, 99.4, 99.5)             # bearish
    good = Bar(_d(7), 99.6, 100.9, 99.5, 100.8)          # opens ≥ close, shadows higher
    low = Bar(_d(7), 99.6, 100.9, 99.2, 100.8)           # low 99.2 < a.low 99.4
    assert 'one_white_soldier' in _keys(_ctx('down') + [a, good])
    assert 'one_white_soldier' not in _keys(_ctx('down') + [a, low])


def test_one_black_crow_positive():
    a = Bar(_d(6), 99.5, 100.6, 99.4, 100.5)             # bullish
    b = Bar(_d(7), 100.4, 100.5, 99.1, 99.2)             # bearish mirror
    assert 'one_black_crow' in _keys(_ctx('up') + [a, b])


# ---- triple: stars -----------------------------------------------------------
def test_morning_star_positive_and_near_miss():
    a = Bar(_d(6), 101.0, 101.2, 97.8, 98.0)             # big bearish, mid = 99.5
    s = Bar(_d(7), 97.5, 97.8, 97.2, 97.6)               # small star, gapped below
    c = Bar(_d(8), 98.2, 100.7, 98.0, 100.5)             # reclaims above mid
    weak = Bar(_d(8), 98.2, 99.3, 98.0, 99.0)            # closes below mid → no
    assert 'morning_star' in _keys(_ctx('down') + [a, s, c])
    assert 'morning_star' not in _keys(_ctx('down') + [a, s, weak])
    assert 'morning_star' not in _keys(_ctx('up') + [a, s, c])   # trend gate


def test_evening_star_positive():
    a = Bar(_d(6), 98.0, 101.2, 97.8, 101.0)             # big bullish, mid = 99.5
    s = Bar(_d(7), 101.5, 101.8, 101.2, 101.6)           # small star, gapped above
    c = Bar(_d(8), 101.0, 101.2, 98.3, 98.5)             # cuts below mid
    assert 'evening_star' in _keys(_ctx('up') + [a, s, c])


# ---- triple: three soldiers / crows ------------------------------------------
def test_three_soldiers_positive_and_near_miss():
    x = Bar(_d(6), 99.0, 100.2, 98.8, 100.0)
    y = Bar(_d(7), 99.5, 101.0, 99.3, 100.8)             # opens inside x body
    z = Bar(_d(8), 100.2, 101.7, 100.0, 101.5)           # opens inside y body
    zbad = Bar(_d(8), 101.2, 101.7, 100.0, 101.5)        # opens above y body
    assert 'three_soldiers' in _keys(_ctx('down') + [x, y, z])
    assert 'three_soldiers' not in _keys(_ctx('down') + [x, y, zbad])


def test_three_crows_positive():
    x = Bar(_d(6), 101.0, 101.2, 99.8, 100.0)
    y = Bar(_d(7), 100.5, 100.7, 99.0, 99.2)             # opens inside x body
    z = Bar(_d(8), 99.8, 100.0, 98.3, 98.5)              # opens inside y body
    assert 'three_crows' in _keys(_ctx('up') + [x, y, z])


# ---- dual: kickers / doji star + gap-STRONG flags ----------------------------
def _hit(bars, key):
    return next((h for h in classify(bars, len(bars) - 1, True) if h.key == key), None)


def test_bullish_kicker_positive_strong_and_wrong_trend():
    a = Bar(_d(6), 100.5, 100.7, 99.3, 99.5)             # bearish
    b = Bar(_d(7), 101.0, 103.0, 100.9, 102.9)           # gaps up past prior open+high
    h = _hit(_ctx('down') + [a, b], 'bullish_kicker')
    assert h is not None and h.strong                    # opens above prior high
    assert 'bullish_kicker' not in _keys(_ctx('up') + [a, b])  # trend gate


def test_bullish_kicker_near_miss_small_body_and_no_gap():
    a = Bar(_d(6), 100.5, 100.7, 99.3, 99.5)
    small = Bar(_d(7), 101.0, 101.3, 100.9, 101.1)       # body .1 = 25% < 60%
    assert 'bullish_kicker' not in _keys(_ctx('down') + [a, small])
    nogap = Bar(_d(7), 100.0, 102.0, 99.9, 101.9)        # opens 100.0 < prior open 100.5
    assert 'bullish_kicker' not in _keys(_ctx('down') + [a, nogap])


def test_bearish_kicker_positive_and_wrong_trend():
    a = Bar(_d(6), 99.5, 100.7, 99.3, 100.5)             # bullish
    b = Bar(_d(7), 99.0, 99.1, 97.0, 97.1)               # gaps down past prior open+low
    h = _hit(_ctx('up') + [a, b], 'bearish_kicker')
    assert h is not None and h.strong
    assert 'bearish_kicker' not in _keys(_ctx('down') + [a, b])


def test_bearish_doji_star_positive_and_near_misses():
    a = Bar(_d(6), 98.0, 100.2, 97.9, 100.0)             # long bullish
    doji = Bar(_d(7), 100.6, 100.8, 100.4, 100.62)       # doji gapping above the close
    assert 'bearish_doji_star' in _keys(_ctx('up') + [a, doji])
    fat = Bar(_d(7), 100.6, 101.5, 100.5, 101.4)         # body .8 = 80% → not a doji
    assert 'bearish_doji_star' not in _keys(_ctx('up') + [a, fat])
    nogap = Bar(_d(7), 99.8, 100.0, 99.6, 99.82)         # body sits below the prior close
    assert 'bearish_doji_star' not in _keys(_ctx('up') + [a, nogap])
    assert 'bearish_doji_star' not in _keys(_ctx('down') + [a, doji])  # trend gate


def test_dark_cloud_and_piercing_strong_on_full_gap():
    # Dark cloud opening above the prior HIGH is the classic (STRONG) form.
    a = Bar(_d(6), 99.0, 100.0, 98.9, 99.9)              # bullish
    b = Bar(_d(7), 100.5, 100.6, 99.0, 99.2)             # opens > prior high, closes < mid
    hd = _hit(_ctx('up') + [a, b], 'dark_cloud')
    assert hd is not None and hd.strong
    # Piercing opening below the prior LOW is its classic (STRONG) form.
    a2 = Bar(_d(6), 100.1, 100.2, 99.0, 99.1)            # bearish
    b2 = Bar(_d(7), 98.5, 99.8, 98.4, 99.7)              # opens < prior low, closes > mid
    hp = _hit(_ctx('down') + [a2, b2], 'piercing')
    assert hp is not None and hp.strong


# ---- triple: inside / outside / abandoned baby / two crows -------------------
def test_three_inside_up_positive_near_miss_wrong_trend():
    a = Bar(_d(6), 101.0, 101.2, 98.8, 99.0)             # big bearish, mid 100
    b = Bar(_d(7), 99.5, 100.5, 99.4, 100.4)             # bullish harami past mid
    c = Bar(_d(8), 100.5, 101.6, 100.4, 101.5)           # closes above a's open 101.0
    assert 'three_inside_up' in _keys(_ctx('down') + [a, b, c])
    weak = Bar(_d(8), 100.5, 100.9, 100.4, 100.8)        # 100.8 < 101.0 → no confirm
    assert 'three_inside_up' not in _keys(_ctx('down') + [a, b, weak])
    assert 'three_inside_up' not in _keys(_ctx('up') + [a, b, c])


def test_three_inside_down_positive():
    a = Bar(_d(6), 99.0, 101.2, 98.8, 101.0)             # big bullish, mid 100
    b = Bar(_d(7), 100.5, 100.6, 99.5, 99.6)             # bearish harami below mid
    c = Bar(_d(8), 99.5, 99.6, 98.4, 98.5)               # closes below a's open 99.0
    assert 'three_inside_down' in _keys(_ctx('up') + [a, b, c])


def test_three_outside_up_positive_and_near_miss():
    a = Bar(_d(6), 100.5, 100.7, 99.3, 99.5)             # bearish
    b = Bar(_d(7), 99.3, 101.0, 99.2, 100.8)             # bullish engulfing
    c = Bar(_d(8), 100.8, 101.5, 100.7, 101.4)           # closes higher than b
    assert 'three_outside_up' in _keys(_ctx('down') + [a, b, c])
    weak = Bar(_d(8), 100.5, 100.9, 100.3, 100.7)        # 100.7 ≤ b.close 100.8
    assert 'three_outside_up' not in _keys(_ctx('down') + [a, b, weak])


def test_three_outside_down_positive():
    a = Bar(_d(6), 99.5, 100.7, 99.3, 100.5)             # bullish
    b = Bar(_d(7), 100.7, 100.8, 99.0, 99.2)             # bearish engulfing
    c = Bar(_d(8), 99.2, 99.3, 98.0, 98.1)               # closes lower than b
    assert 'three_outside_down' in _keys(_ctx('up') + [a, b, c])


def test_bullish_abandoned_baby_positive_and_near_miss():
    a = Bar(_d(6), 101.0, 101.2, 99.5, 99.6)             # bearish, low 99.5
    s = Bar(_d(7), 99.0, 99.1, 98.8, 99.02)              # doji island, high 99.1 < 99.5
    c = Bar(_d(8), 99.5, 101.0, 99.4, 100.9)             # bullish, low 99.4 > 99.1
    assert 'bullish_abandoned_baby' in _keys(_ctx('down') + [a, s, c])
    nogap = Bar(_d(8), 99.0, 100.5, 98.9, 100.4)         # low 98.9 ≤ doji high → no 2nd gap
    assert 'bullish_abandoned_baby' not in _keys(_ctx('down') + [a, s, nogap])
    assert 'bullish_abandoned_baby' not in _keys(_ctx('up') + [a, s, c])


def test_bearish_abandoned_baby_positive():
    a = Bar(_d(6), 99.0, 100.5, 98.8, 100.4)             # bullish, high 100.5
    s = Bar(_d(7), 101.0, 101.2, 100.9, 101.02)          # doji island, low 100.9 > 100.5
    c = Bar(_d(8), 100.5, 100.6, 99.0, 99.1)             # bearish, high 100.6 < 100.9
    assert 'bearish_abandoned_baby' in _keys(_ctx('up') + [a, s, c])


def test_upside_gap_two_crows_positive_and_near_miss():
    a = Bar(_d(6), 98.0, 100.2, 97.9, 100.0)             # long bullish, close 100.0
    b = Bar(_d(7), 100.8, 100.9, 100.4, 100.5)           # crow 1 gaps up, bearish
    c = Bar(_d(8), 101.0, 101.1, 100.1, 100.2)           # crow 2 engulfs, still > 100.0
    assert 'upside_gap_two_crows' in _keys(_ctx('up') + [a, b, c])
    fill = Bar(_d(8), 101.0, 101.1, 99.5, 99.6)          # closes 99.6 < bar1 close → gap filled
    assert 'upside_gap_two_crows' not in _keys(_ctx('up') + [a, b, fill])
    assert 'upside_gap_two_crows' not in _keys(_ctx('down') + [a, b, c])


# ---- multi (4-5 candle): three methods / mat hold / strikes / ladder / swallow
def test_rising_three_methods_positive_near_miss_wrong_trend():
    b1 = Bar(_d(6), 98.0, 102.2, 97.9, 102.0)           # long bullish, mid 100
    b2 = Bar(_d(7), 101.0, 101.3, 99.5, 99.7)           # small, contained
    b3 = Bar(_d(8), 99.7, 100.0, 98.5, 98.7)            # dips below mid 100
    b4 = Bar(_d(9), 98.7, 99.5, 98.2, 99.3)             # deepest, still in range
    b5 = Bar(_d(10), 99.5, 103.0, 99.4, 102.8)          # breaks above bar1 high
    assert 'rising_three_methods' in _keys(_ctx('up') + [b1, b2, b3, b4, b5])
    weak = Bar(_d(10), 99.5, 101.5, 99.4, 101.3)        # 101.3 < bar1 high 102.2
    assert 'rising_three_methods' not in _keys(_ctx('up') + [b1, b2, b3, b4, weak])
    assert 'rising_three_methods' not in _keys(_ctx('down') + [b1, b2, b3, b4, b5])


def test_falling_three_methods_positive():
    b1 = Bar(_d(6), 102.0, 102.1, 97.8, 98.0)           # long bearish, mid 100
    b2 = Bar(_d(7), 99.0, 100.5, 98.7, 100.3)           # rallies above mid, contained
    b3 = Bar(_d(8), 100.3, 101.0, 100.0, 100.8)
    b4 = Bar(_d(9), 100.8, 101.2, 100.5, 100.7)
    b5 = Bar(_d(10), 100.5, 100.6, 97.0, 97.2)          # breaks below bar1 low
    assert 'falling_three_methods' in _keys(_ctx('down') + [b1, b2, b3, b4, b5])


def test_mat_hold_positive_and_gap_near_miss():
    b1 = Bar(_d(6), 98.0, 100.2, 97.9, 100.0)           # long bullish, mid 99
    b2 = Bar(_d(7), 100.5, 101.0, 100.2, 100.4)         # gaps up, shallow (low ≥ mid)
    b3 = Bar(_d(8), 100.4, 100.6, 99.8, 99.9)
    b4 = Bar(_d(9), 99.9, 100.3, 99.5, 100.1)           # lowest 99.5 ≥ mid 99
    b5 = Bar(_d(10), 100.2, 101.5, 100.1, 101.3)        # breaks above bar1 high
    assert 'mat_hold' in _keys(_ctx('up') + [b1, b2, b3, b4, b5])
    nogap = Bar(_d(7), 99.9, 100.6, 99.8, 100.4)        # opens ≤ bar1 close → no gap
    assert 'mat_hold' not in _keys(_ctx('up') + [b1, nogap, b3, b4, b5])
    # bar5 must be a LONG resume bar — a near-doji breakout is rejected (the NVDA
    # 2025-02-20 false positive: mids ran up, then a doji nudged past bar1's high).
    doji5 = Bar(_d(10), 100.2, 101.5, 100.1, 100.25)    # body 0.05 « ½ bar1 body 1.0
    assert 'mat_hold' not in _keys(_ctx('up') + [b1, b2, b3, b4, doji5])
    # …and the breakout must clear the WHOLE pause, not just bar1's high. Mids that
    # ran above bar1 (highs 102.x) aren't cleared by a close of 101.3.
    hi3 = Bar(_d(8), 100.4, 102.5, 99.9, 100.2)         # a mid that spikes above bar1 high 100.2
    assert 'mat_hold' not in _keys(_ctx('up') + [b1, b2, hi3, b4, b5])


def test_bearish_mat_hold_positive():
    b1 = Bar(_d(6), 102.0, 102.2, 99.8, 100.0)          # long bearish, mid 101
    b2 = Bar(_d(7), 99.5, 99.8, 99.4, 99.6)             # gaps down, shallow (high ≤ mid)
    b3 = Bar(_d(8), 99.6, 100.2, 99.5, 100.0)
    b4 = Bar(_d(9), 100.0, 100.5, 99.7, 99.8)           # highest 100.5 ≤ mid 101
    b5 = Bar(_d(10), 99.7, 99.8, 98.0, 98.2)            # breaks below bar1 low
    assert 'bearish_mat_hold' in _keys(_ctx('down') + [b1, b2, b3, b4, b5])


def test_three_line_strike_positive_near_miss_wrong_trend():
    b1 = Bar(_d(6), 99.0, 100.2, 98.8, 100.0)
    b2 = Bar(_d(7), 99.5, 101.0, 99.4, 100.8)
    b3 = Bar(_d(8), 100.2, 101.7, 100.0, 101.5)
    b4 = Bar(_d(9), 101.8, 101.9, 98.5, 98.7)           # opens above b3, closes below b1 open
    assert 'three_line_strike' in _keys(_ctx('up') + [b1, b2, b3, b4])
    weak = Bar(_d(9), 101.8, 101.9, 99.4, 99.5)         # 99.5 > b1 open 99.0
    assert 'three_line_strike' not in _keys(_ctx('up') + [b1, b2, b3, weak])
    assert 'three_line_strike' not in _keys(_ctx('down') + [b1, b2, b3, b4])


def test_bearish_three_line_strike_positive():
    b1 = Bar(_d(6), 101.0, 101.2, 99.8, 100.0)
    b2 = Bar(_d(7), 100.5, 100.7, 99.0, 99.2)
    b3 = Bar(_d(8), 99.8, 100.0, 98.3, 98.5)
    b4 = Bar(_d(9), 98.2, 101.5, 98.1, 101.3)           # opens below b3, closes above b1 open
    assert 'bearish_three_line_strike' in _keys(_ctx('down') + [b1, b2, b3, b4])


def test_ladder_bottom_positive_near_miss_wrong_trend():
    b1 = Bar(_d(6), 101.0, 101.2, 99.8, 100.0)
    b2 = Bar(_d(7), 100.5, 100.7, 99.0, 99.2)
    b3 = Bar(_d(8), 99.8, 100.0, 98.3, 98.5)
    b4 = Bar(_d(9), 98.4, 98.9, 98.0, 98.6)             # small bar
    b5 = Bar(_d(10), 98.7, 100.5, 98.6, 100.3)          # opens above b4, closes above b4 high
    assert 'ladder_bottom' in _keys(_ctx('down') + [b1, b2, b3, b4, b5])
    weak = Bar(_d(10), 98.7, 98.85, 98.6, 98.8)         # 98.8 < b4 high 98.9
    assert 'ladder_bottom' not in _keys(_ctx('down') + [b1, b2, b3, b4, weak])
    assert 'ladder_bottom' not in _keys(_ctx('up') + [b1, b2, b3, b4, b5])


def test_concealing_baby_swallow_positive_and_near_miss():
    b1 = Bar(_d(6), 101.0, 101.05, 99.0, 99.05)         # long bearish marubozu
    b2 = Bar(_d(7), 99.0, 99.05, 97.0, 97.05)           # long bearish marubozu
    b3 = Bar(_d(8), 96.5, 98.0, 96.4, 96.6)             # gaps down, upper shadow
    b4 = Bar(_d(9), 98.2, 98.3, 96.0, 96.1)             # long bearish, engulfs b3 whole
    assert 'concealing_baby_swallow' in _keys(_ctx('down') + [b1, b2, b3, b4])
    weak = Bar(_d(9), 97.4, 97.5, 96.0, 96.1)           # high 97.5 < b3 high 98.0 → no engulf
    assert 'concealing_baby_swallow' not in _keys(_ctx('down') + [b1, b2, b3, weak])
    assert 'concealing_baby_swallow' not in _keys(_ctx('up') + [b1, b2, b3, b4])
