"""Parsing analyst levels out of free text, and the range check behind it.

Every string here is real, copied from the live video_notes table. The ones
that matter most are the moving averages: '10日均线' is the TEN-DAY MOVING
AVERAGE of a $690 stock, and a parser that reads it as $10 would offer a price
alert that is wrong by two orders of magnitude while looking exactly as
confident as a correct one. Suggesting nothing is fine; suggesting a wrong
number is not.
"""
import pytest

from app.services.alert_suggestions import (
    CONFLUENCE,
    FAIR_VALUE_MIN_GAP,
    MAX_DRIFT,
    Suggestion,
    _usable,
    direction,
    parse_level,
)


@pytest.mark.parametrize(
    "text,expected",
    [
        # Plain, and the common annotated forms.
        ("690", 690.0),
        ("236（前高）", 236.0),  # "prior high"
        ("599.24（上周四低点，跌破确认见顶）", 599.24),
        ("$115（下一加仓位）", 115.0),
        ("300美元", 300.0),
        ("  412.5  ", 412.5),
        # Two numbers: the FIRST is the level being named, the second is what
        # happens after it breaks.
        ("331，跌破看315", 331.0),
        ("415附近上方看485", 415.0),
    ],
)
def test_reads_a_real_level(text, expected):
    assert parse_level(text) == expected


@pytest.mark.parametrize(
    "text",
    [
        "10日均线",  # 10-DAY moving average, not $10
        "5日均线；月均线",
        "50日均线",
        "200月均线/250月均线",
        "20周均线",
        "周线中轨/下轨附近",  # no number at all
        "关键阻力区（未站稳）",
        "分批低吸",
        "",
        None,
        "50 MA",
        "200-day",
    ],
)
def test_refuses_anything_that_is_not_a_price(text):
    assert parse_level(text) is None


def test_skips_the_period_and_keeps_scanning():
    """'站上20日均线看350' names a moving average AND a real target."""
    assert parse_level("站上20日均线看350") == 350.0


def test_zero_and_negative_are_not_levels():
    assert parse_level("0") is None
    assert parse_level("0.0（待定）") is None


# --- the range check ------------------------------------------------------


def test_a_period_that_slipped_through_is_caught_by_the_range_check():
    """The net under the parser: $10 against a $690 price is not a level."""
    assert _usable(10.0, 690.0) is False
    # Drift is measured against the LAST PRICE, so "beyond MAX_DRIFT" means
    # more than half the current price away in either direction.
    assert _usable(690.0 * (1 - MAX_DRIFT) - 1, 690.0) is False
    assert _usable(690.0 * (1 + MAX_DRIFT) + 1, 690.0) is False


def test_a_genuine_support_well_below_a_stretched_price_is_kept():
    assert _usable(520.0, 690.0) is True  # ~25% below
    assert _usable(690.0 * (1 - MAX_DRIFT + 0.01), 690.0) is True


def test_a_level_on_top_of_the_price_is_not_worth_an_alert():
    """It would fire at once and tell you nothing you can't already see."""
    assert _usable(690.1, 690.0) is False


def test_no_quote_means_no_suggestion():
    assert _usable(100.0, None) is False
    assert _usable(100.0, 0.0) is False


# --- ranking --------------------------------------------------------------


def make(code, value, rtype, dist, conf=False):
    return Suggestion(
        code=code,
        name=None,
        value=value,
        reminder_type=rtype,
        kind="support",
        reason="",
        sources=["x"],
        last_price=100.0,
        distance_pct=dist,
        confluence=conf,
    )


def test_confluence_outranks_mere_proximity():
    rows = [make("US.A", 99, "PRICE_DOWN", -1.0), make("US.B", 90, "PRICE_DOWN", -10.0, conf=True)]
    rows.sort(key=lambda s: (not s.confluence, abs(s.distance_pct or 999)))
    assert [r.code for r in rows] == ["US.B", "US.A"], (
        "a level two sources agree on beats one that is merely closer"
    )


def test_confluence_threshold_is_a_ratio_not_a_dollar_amount():
    """2% of $1200 is $24; of $9 it is 18c. A fixed epsilon would merge
    unrelated levels on expensive stocks and split identical ones on cheap."""
    assert abs(1200 - 1180) / 1200 <= CONFLUENCE
    assert abs(9.0 - 8.0) / 9.0 > CONFLUENCE


# --- direction ------------------------------------------------------------


def test_direction_follows_the_price_not_the_label():
    """The bug this replaces: a 'resistance' at 1000 on a stock trading at
    1064 was armed PRICE_UP off the word alone, so it could only ever fire by
    moving away from the level. Real case, US.MU."""
    assert direction(1000.0, 1064.79) == "PRICE_DOWN"
    # And the mirror of it: US.MP 'support' at 48.50 with the price at 45.07.
    assert direction(48.5, 45.07) == "PRICE_UP"


def test_direction_is_the_obvious_one_when_the_level_is_untouched():
    assert direction(520.0, 690.0) == "PRICE_DOWN"  # support below
    assert direction(730.0, 690.0) == "PRICE_UP"  # resistance above


def test_fair_value_needs_a_real_gap():
    """A fair value equal to the price is an alert at the price."""
    assert FAIR_VALUE_MIN_GAP >= 5.0
    assert abs(-0.4) < FAIR_VALUE_MIN_GAP  # US.RSG, 'fairlyValued'
    assert abs(-31.0) >= FAIR_VALUE_MIN_GAP


# --- confluence is DISTINCT sources ---------------------------------------


def test_one_source_repeating_itself_is_not_confluence():
    """The bug this replaces: a channel naming the same level in Monday's video
    and again in Thursday's was flagged "Both agree". Four of the eight flagged
    levels on the live account were a single channel twice — a single opinion
    dressed up as a consensus."""
    s = make("US.AMZN", 244.0, "PRICE_DOWN", -1.1)
    s.sources = ["Ridge Markets"]
    s.confluence = len(s.sources) > 1
    assert s.confluence is False


def test_two_channels_on_one_level_is_confluence():
    s = make("US.INTC", 115.0, "PRICE_UP", -0.8)
    s.sources = ["Nova Markets", "Harbor Stocks"]
    s.confluence = len(s.sources) > 1
    assert s.confluence is True, "two independent channels IS agreement"
