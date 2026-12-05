"""Candlestick pattern catalogue — the teaching content for the Learn reference.

Transcribed to English from the trading notes (`常见的K线形态` + `5 Powerful
Candlestick Patterns`). Each entry sits beside a detector of the SAME `key` in
[candles.py](candles.py): `formation`/`how_to_spot` are the human reading of the
shape, and `detection` states the exact numeric rule the detector enforces — so
the transcription is verifiable against the code. `diagram` is a schematic (not
live data) rendered as SVG client-side; a couple of faded `context` candles set
the prior trend, then the formation candles carry labels + callouts.

Keep this list's ORDER and KEYS in lockstep with `candles.PATTERN_KEYS`.
"""
from __future__ import annotations

from ..schemas import (
    CandleAnnotation as _A,
    CandleBar as _B,
    CandleDiagramSpec,
    CandleGuide as _G,
    CandlePatternDef,
)


def _bar(o, h, l, c, label=None, role=None):
    return _B(o=o, h=h, l=l, c=c, label=label, role=role)


def _down_ctx():
    """Three faded bars stepping DOWN into a bullish reversal — enough to read
    the prior trend clearly, not just a hint of it."""
    return [
        _bar(9.5, 9.8, 9.1, 9.2, role="context"),
        _bar(9.2, 9.4, 8.5, 8.6, role="context"),
        _bar(8.6, 8.8, 7.6, 7.8, role="context"),
    ]


def _up_ctx():
    """Three faded bars stepping UP into a bearish reversal."""
    return [
        _bar(5.3, 5.7, 5.1, 5.6, role="context"),
        _bar(5.6, 6.5, 5.4, 6.4, role="context"),
        _bar(6.4, 7.3, 6.2, 7.2, role="context"),
    ]


# ---- single-candle -----------------------------------------------------------
_BULLISH_PIN = CandlePatternDef(
    key="bullish_pin",
    name_en="Bullish Pin Bar / Hammer",
    name_zh="锤头",
    aka=["Hammer", "Bullish Pin"],
    direction="bullish", category="single", span=1, trend="down",
    summary=(
        "A single rejection candle at the end of a decline: sellers drove price "
        "far below, but buyers took control and pushed the close back up near the "
        "open, leaving a long lower tail. Bulls have found support."
    ),
    formation=[
        "Appears after a downtrend / a pullback into support (often a moving average)",
        "Small real body sitting in the TOP of the range; little or no upper shadow",
        "Long lower shadow — at least twice the body (doc: 两倍或两倍以上)",
        "Body colour doesn't matter; a doji body still counts",
    ],
    detection=[
        "body ≤ 30% of range, upper shadow ≤ 25% of range",
        "lower shadow ≥ 2 × body",
        "the prior 5-bar trend reads DOWN (else the same shape is a Hanging Man)",
    ],
    how_to_spot=[
        "Look for the long lower wick poking through a support level or EMA and snapping back",
        "Stronger if the next candle is a bullish confirmation closing above the pin's body",
    ],
    diagram=CandleDiagramSpec(
        candles=[*_down_ctx(), _bar(7.6, 7.9, 5.6, 7.7, label="hammer", role="signal")],
        guides=[_G(kind="support", price=5.8, label="support")],
        annotations=[
            _A(at=3, text="long lower tail ≥ 2× body", part="lower"),
            _A(at=3, text="small body near the high", part="body"),
        ],
    ),
)

_HANGING_MAN = CandlePatternDef(
    key="hanging_man",
    name_en="Hanging Man",
    name_zh="吊颈 / 上吊",
    aka=["Hanging Man"],
    direction="bearish", category="single", span=1, trend="up",
    summary=(
        "The same long-lower-tail shape as a hammer, but printed at the top of an "
        "advance. Sellers were able to slam price down intrabar — the fact that "
        "they showed up at all warns the uptrend may be ending."
    ),
    formation=[
        "Appears after an uptrend",
        "Small real body at the top of the range, long lower shadow, little/no upper shadow",
        "Lower shadow at least twice the body",
    ],
    detection=[
        "identical shape rule to the bullish pin (body ≤ 30% range, lower ≥ 2× body, upper ≤ 25% range)",
        "the prior 5-bar trend reads UP — that is the only difference from the hammer",
    ],
    how_to_spot=[
        "A hammer-looking candle after a rally, near resistance",
        "Confirm with a bearish candle closing below the hanging man's body",
    ],
    diagram=CandleDiagramSpec(
        candles=[*_up_ctx(), _bar(7.4, 7.7, 5.4, 7.5, label="hanging man", role="signal")],
        guides=[_G(kind="resistance", price=7.8, label="resistance")],
        annotations=[
            _A(at=3, text="long lower tail after a rally", part="lower"),
            _A(at=3, text="small body near the high", part="body"),
        ],
    ),
)

_INVERTED_HAMMER = CandlePatternDef(
    key="inverted_hammer",
    name_en="Inverted Hammer",
    name_zh="倒锤头",
    aka=["Inverted Hammer"],
    direction="bullish", category="single", span=1, trend="down",
    summary=(
        "A bottoming candle with a long UPPER wick: buyers tried to rally price "
        "hard, sellers pushed it back, but the attempt itself signals the decline "
        "is losing steam. A bullish confirmation next bar is the trigger."
    ),
    formation=[
        "Appears in a downtrend; a bullish body is a stronger signal than a bearish one",
        "Small real body at the bottom of the range, long upper shadow, little/no lower shadow",
        "Upper shadow at least twice the body",
    ],
    detection=[
        "body ≤ 30% of range, lower shadow ≤ 25% of range",
        "upper shadow ≥ 2 × body",
        "the prior 5-bar trend reads DOWN (the same shape in an uptrend is a Shooting Star)",
    ],
    how_to_spot=[
        "A long upper wick after a sell-off, price near a prior low",
        "Only act once the NEXT day closes above the inverted hammer's body",
    ],
    diagram=CandleDiagramSpec(
        candles=[*_down_ctx(), _bar(7.7, 9.7, 7.4, 7.9, label="inv. hammer", role="signal")],
        guides=[_G(kind="support", price=7.3, label="support")],
        annotations=[
            _A(at=3, text="long upper tail ≥ 2× body", part="upper"),
            _A(at=3, text="small body near the low", part="body"),
        ],
    ),
)

_BEARISH_PIN = CandlePatternDef(
    key="bearish_pin",
    name_en="Bearish Pin Bar / Shooting Star",
    name_zh="射击之星",
    aka=["Shooting Star", "Bearish Pin"],
    direction="bearish", category="single", span=1, trend="up",
    summary=(
        "A single rejection candle at the top of a rally: buyers pushed price to a "
        "new high, sellers overwhelmed them and dragged the close back to the open, "
        "leaving a long upper tail. Bulls were rejected at resistance."
    ),
    formation=[
        "Appears after an uptrend / a rally into resistance (often a moving average)",
        "Small real body in the BOTTOM of the range; little or no lower shadow",
        "Long upper shadow — at least twice the body",
    ],
    detection=[
        "body ≤ 30% of range, lower shadow ≤ 25% of range",
        "upper shadow ≥ 2 × body",
        "the prior 5-bar trend reads UP (the same shape in a downtrend is an Inverted Hammer)",
    ],
    how_to_spot=[
        "The long upper wick spikes above resistance / an EMA and closes back under it",
        "Confirm with a bearish candle closing below the star's body",
    ],
    diagram=CandleDiagramSpec(
        candles=[*_up_ctx(), _bar(7.4, 9.6, 7.2, 7.6, label="shooting star", role="signal")],
        guides=[_G(kind="resistance", price=9.8, label="resistance")],
        annotations=[
            _A(at=3, text="long upper tail ≥ 2× body", part="upper"),
            _A(at=3, text="small body near the low", part="body"),
        ],
    ),
)

_DRAGONFLY_DOJI = CandlePatternDef(
    key="dragonfly_doji",
    name_en="Dragonfly Doji",
    name_zh="蜻蜓十字",
    aka=["Dragonfly Doji"],
    direction="bullish", category="single", span=1, trend="down",
    summary=(
        "A hammer taken to its limit: price sold off hard intrabar but closed right "
        "back at the open, leaving a near-zero body at the top and a long lower "
        "tail. Open, high and close sit together — total rejection of the lows."
    ),
    formation=[
        "Appears after a downtrend / at support",
        "Doji-grade body (open ≈ close) sitting at the TOP of the range",
        "Long lower shadow; little or no upper shadow",
        "Differs from the Hammer only in that it has essentially NO real body",
    ],
    detection=[
        "body ≤ 10% of range (doji-grade), upper shadow ≤ 25% of range",
        "the long lower tail then follows automatically",
        "the prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A 'T' shape at the bottom of a decline — all the action below a flat top",
        "Confirm with a bullish candle closing above the doji",
    ],
    diagram=CandleDiagramSpec(
        candles=[*_down_ctx(), _bar(7.72, 7.8, 5.8, 7.72, label="dragonfly", role="signal")],
        guides=[_G(kind="support", price=5.8, label="support")],
        annotations=[
            _A(at=3, text="near-zero body — open ≈ high ≈ close", part="body"),
            _A(at=3, text="long lower tail rejecting the low", part="lower"),
        ],
    ),
)

_BULLISH_BELT_HOLD = CandlePatternDef(
    key="bullish_belt_hold",
    name_en="Bullish Belt Hold",
    name_zh="看涨捉腰带线",
    aka=["Bullish Belt Hold", "Bullish Opening Marubozu"],
    direction="bullish", category="single", span=1, trend="down",
    summary=(
        "A long bullish bar that opens right at its low and never looks back, "
        "closing near the high. Buyers seized the bar from the first tick — a "
        "strong bottoming signal after a decline."
    ),
    formation=[
        "Appears after a downtrend",
        "Opens at (or very near) the LOW — little to no lower shadow",
        "Long bullish real body closing near the high",
    ],
    detection=[
        "bullish bar, lower shadow ≤ 25% of range",
        "real body ≥ 60% of range (a long, dominant body)",
        "the prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A tall green candle that opens on its low, printed into a sell-off",
        "The cleaner the bottom (no lower wick), the stronger the belt hold",
    ],
    diagram=CandleDiagramSpec(
        candles=[*_down_ctx(), _bar(6.0, 8.2, 6.0, 8.1, label="belt hold", role="signal")],
        annotations=[
            _A(at=3, text="opens right at the low — no lower shadow", part="bottom"),
            _A(at=3, text="closes near the high", part="top"),
        ],
    ),
)

_BEARISH_BELT_HOLD = CandlePatternDef(
    key="bearish_belt_hold",
    name_en="Bearish Belt Hold",
    name_zh="看跌捉腰带线",
    aka=["Bearish Belt Hold", "Bearish Opening Marubozu"],
    direction="bearish", category="single", span=1, trend="up",
    summary=(
        "A long bearish bar that opens right at its high and sells off all session, "
        "closing near the low. Sellers controlled the bar from the open — a strong "
        "topping signal after an advance."
    ),
    formation=[
        "Appears after an uptrend",
        "Opens at (or very near) the HIGH — little to no upper shadow",
        "Long bearish real body closing near the low",
    ],
    detection=[
        "bearish bar, upper shadow ≤ 25% of range",
        "real body ≥ 60% of range (a long, dominant body)",
        "the prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "A tall red candle that opens on its high, printed into a rally",
        "The cleaner the top (no upper wick), the stronger the belt hold",
    ],
    diagram=CandleDiagramSpec(
        candles=[*_up_ctx(), _bar(8.2, 8.2, 6.1, 6.2, label="belt hold", role="signal")],
        annotations=[
            _A(at=3, text="opens right at the high — no upper shadow", part="top"),
            _A(at=3, text="closes near the low", part="bottom"),
        ],
    ),
)

# ---- dual-candle -------------------------------------------------------------
_BULLISH_ENGULFING = CandlePatternDef(
    key="bullish_engulfing",
    name_en="Bullish Engulfing",
    name_zh="利多吞噬 (破脚穿头)",
    aka=["Bullish Engulfing"],
    direction="bullish", category="dual", span=2, trend="down",
    summary=(
        "A big bullish candle whose body completely swallows the previous bearish "
        "body. Buyers didn't just stop the decline — they reversed a full day of "
        "selling in one bar. The wider the second body, the stronger the signal."
    ),
    formation=[
        "Appears in a downtrend; the two candles are opposite colours",
        "First candle bearish, second candle bullish",
        "The bullish body fully engulfs the prior bearish body (covering the shadows too is stronger)",
    ],
    detection=[
        "bar1 bearish, bar2 bullish",
        "bar2 body top ≥ bar1 body top AND bar2 body bottom ≤ bar1 body bottom",
        "flagged STRONG when bar2 also engulfs bar1's high and low (shadows)",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A wide green candle appearing right after a red one at a support zone",
        "Best when volume expands on the engulfing bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            # A SMALL prior body nested well inside a tall wrapping bar, so the
            # "engulf" (body extends past BOTH ends) reads even at grid size —
            # the tell that separates this from a One White Soldier step-up.
            _bar(7.95, 8.05, 7.55, 7.6, label="bearish", role="setup"),
            _bar(7.15, 8.45, 7.05, 8.35, label="engulfs", role="signal"),
        ],
        annotations=[
            _A(at=4, text="opens below the prior body low", part="bottom"),
            _A(at=4, text="closes above the prior body top — wraps the red whole", part="top"),
        ],
    ),
)

_BEARISH_ENGULFING = CandlePatternDef(
    key="bearish_engulfing",
    name_en="Bearish Engulfing",
    name_zh="利空吞噬 (穿头破脚)",
    aka=["Bearish Engulfing"],
    direction="bearish", category="dual", span=2, trend="up",
    summary=(
        "A big bearish candle whose body completely swallows the previous bullish "
        "body — sellers erased a full day of buying in one bar, a top-reversal "
        "warning."
    ),
    formation=[
        "Appears in an uptrend; the two candles are opposite colours",
        "First candle bullish, second candle bearish",
        "The bearish body fully engulfs the prior bullish body",
    ],
    detection=[
        "bar1 bullish, bar2 bearish",
        "bar2 body top ≥ bar1 body top AND bar2 body bottom ≤ bar1 body bottom",
        "STRONG when bar2 also engulfs the shadows; prior trend reads UP",
    ],
    how_to_spot=[
        "A wide red candle after a green one at resistance, ideally on rising volume",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            # Mirror of the bullish case: a SMALL prior body nested inside a tall
            # wrapping bar whose top pokes ABOVE it and whose close drops BELOW it
            # — the wrap is the tell vs. a One Black Crow (which only steps down).
            _bar(7.6, 8.05, 7.55, 7.95, label="bullish", role="setup"),
            _bar(8.35, 8.45, 7.05, 7.15, label="engulfs", role="signal"),
        ],
        annotations=[
            _A(at=4, text="opens above the prior body top", part="top"),
            _A(at=4, text="closes below the prior body low — wraps the green whole", part="bottom"),
        ],
    ),
)

_PIERCING = CandlePatternDef(
    key="piercing",
    name_en="Piercing Line",
    name_zh="刺穿线",
    aka=["Piercing Line"],
    direction="bullish", category="dual", span=2, trend="down",
    summary=(
        "After a strong down day, price opens lower still but buyers drive the "
        "close back up past the MIDPOINT of the prior body. The deeper the "
        "close-back, the clearer the turning point."
    ),
    formation=[
        "Appears in a downtrend; opposite colours",
        "First candle bearish; second opens below the prior close and rallies",
        "Second candle closes above the midpoint of the first body (but not past its open — that would be an engulfing)",
    ],
    detection=[
        "bar1 bearish, bar2 bullish",
        "bar2 open < bar1 close, bar2 close > midpoint of bar1 body, bar2 close < bar1 open",
        "flagged STRONG (the classic form) when bar2 opens below the prior LOW — a full gap down",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "Gap or open down, then a strong recovery that reclaims more than half of the red candle",
        "The deeper the open-gap and the higher the reclaim, the stronger the turn",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.2, 8.4, 6.8, 6.9, label="bearish", role="setup"),
            _bar(6.6, 7.9, 6.5, 7.7, label="piercing", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.55, label="midpoint of prior body")],
        annotations=[_A(at=4, text="closes back above the midpoint", part="top")],
    ),
)

_DARK_CLOUD = CandlePatternDef(
    key="dark_cloud",
    name_en="Dark Cloud Cover",
    name_zh="乌云盖顶",
    aka=["Dark Cloud Cover"],
    direction="bearish", category="dual", span=2, trend="up",
    summary=(
        "After a strong up day, price opens higher but sellers push the close back "
        "DOWN below the midpoint of the prior body — a high-open, low-close "
        "top-reversal. If a bounce follows, it's often the last exit."
    ),
    formation=[
        "Appears in an uptrend; opposite colours",
        "First candle bullish; second opens above the prior close then sells off",
        "Second closes below the midpoint of the first body (but above its open)",
    ],
    detection=[
        "bar1 bullish, bar2 bearish",
        "bar2 open > bar1 close, bar2 close < midpoint of bar1 body, bar2 close > bar1 open",
        "flagged STRONG (the classic form) when bar2 opens above the prior HIGH — a full gap up",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "Open up into strength, then a red candle eating more than half of the prior green one",
        "Opening above the prior high (a clean gap) is the textbook Dark Cloud Cover",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(7.2, 8.6, 7.1, 8.5, label="bullish", role="setup"),
            _bar(8.8, 8.9, 7.4, 7.5, label="dark cloud", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.85, label="midpoint of prior body")],
        annotations=[_A(at=4, text="closes back below the midpoint", part="bottom")],
    ),
)

_TWEEZER_BOTTOM = CandlePatternDef(
    key="tweezer_bottom",
    name_en="Tweezer Bottom",
    name_zh="平头底",
    aka=["Tweezer Bottom"],
    direction="bullish", category="dual", span=2, trend="down",
    summary=(
        "Two candles that carve out the SAME low on consecutive bars — the market "
        "tested a floor twice and held. A bearish-then-bullish pair reads best."
    ),
    formation=[
        "Appears in a downtrend",
        "Two bars with (near-)equal lows — the equality can be in the body or the wick",
        "First bearish, second bullish is the cleaner signal",
    ],
    detection=[
        "|low2 − low1| ≤ 0.1% of price",
        "flagged STRONG when the colours flip bearish → bullish",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A shared price floor two bars in a row, ideally on a support level",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(7.6, 7.8, 6.6, 6.8, label="bearish", role="setup"),
            _bar(6.8, 7.6, 6.6, 7.4, label="bullish", role="signal"),
        ],
        guides=[_G(kind="support", price=6.6, label="matched low")],
        annotations=[_A(at=4, text="second bar makes the same low", part="lower")],
    ),
)

_TWEEZER_TOP = CandlePatternDef(
    key="tweezer_top",
    name_en="Tweezer Top",
    name_zh="平头顶",
    aka=["Tweezer Top"],
    direction="bearish", category="dual", span=2, trend="up",
    summary=(
        "Two candles that make the SAME high on consecutive bars — a ceiling "
        "tested twice and rejected. A bullish-then-bearish pair reads best."
    ),
    formation=[
        "Appears in an uptrend",
        "Two bars with (near-)equal highs (body, wick, or a doji high)",
        "First bullish, second bearish is the cleaner signal",
    ],
    detection=[
        "|high2 − high1| ≤ 0.1% of price",
        "STRONG when colours flip bullish → bearish; prior trend reads UP",
    ],
    how_to_spot=[
        "A shared price ceiling two bars running, at resistance",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(7.2, 8.4, 7.1, 8.2, label="bullish", role="setup"),
            _bar(8.2, 8.4, 7.4, 7.6, label="bearish", role="signal"),
        ],
        guides=[_G(kind="resistance", price=8.4, label="matched high")],
        annotations=[_A(at=4, text="second bar makes the same high", part="upper")],
    ),
)

_BULLISH_HARAMI = CandlePatternDef(
    key="bullish_harami",
    name_en="Bullish Harami",
    name_zh="利多身怀六甲",
    aka=["Bullish Harami", "蛇吞象"],
    direction="bullish", category="dual", span=2, trend="down",
    summary=(
        "A large bearish candle followed by a small candle whose body sits ENTIRELY "
        "inside it — the selling momentum has stalled. Often the market then goes "
        "sideways before turning up."
    ),
    formation=[
        "Appears in a downtrend; the first bar is a long candle, the second a short one",
        "The second body (and ideally its shadows) is contained within the first body",
        "Two bullish candles read stronger; the closer the small body to the low, the more likely a base",
    ],
    detection=[
        "bar1 bearish with a real body; bar2 body ≤ 60% of bar1 body",
        "bar2 body top ≤ bar1 body top AND bar2 body bottom ≥ bar1 body bottom (nested)",
        "flagged STRONG when bar2 is bullish; prior trend reads DOWN",
    ],
    how_to_spot=[
        "A big red candle then a small quiet candle inside it — momentum drying up",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.2, 8.4, 6.4, 6.5, label="mother", role="setup"),
            _bar(6.9, 7.2, 6.7, 7.1, label="inside", role="signal"),
        ],
        annotations=[_A(at=4, text="small body nested inside the prior body", part="body")],
    ),
)

_BEARISH_HARAMI = CandlePatternDef(
    key="bearish_harami",
    name_en="Bearish Harami",
    name_zh="利空身怀六甲",
    aka=["Bearish Harami"],
    direction="bearish", category="dual", span=2, trend="up",
    summary=(
        "A large bullish candle followed by a small candle nested inside it — "
        "buying momentum has stalled at the top, a possible reversal or a stall "
        "into sideways trade."
    ),
    formation=[
        "Appears in an uptrend; a long bullish bar then a short one inside it",
        "The small body is contained within the prior body",
        "Two bearish candles read stronger",
    ],
    detection=[
        "bar1 bullish with a real body; bar2 body ≤ 60% of bar1 body, nested inside it",
        "STRONG when bar2 is bearish; prior trend reads UP",
    ],
    how_to_spot=[
        "A big green candle then a small quiet candle inside it near resistance",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(7.2, 8.6, 7.0, 8.5, label="mother", role="setup"),
            _bar(7.9, 8.1, 7.6, 8.0, label="inside", role="signal"),
        ],
        annotations=[_A(at=4, text="small body nested inside the prior body", part="body")],
    ),
)

_BULLISH_COUNTER = CandlePatternDef(
    key="bullish_counter",
    name_en="Bullish Counterattack Line",
    name_zh="利多反击线",
    aka=["Bullish Counterattack", "Meeting Lines"],
    direction="bullish", category="dual", span=2, trend="down",
    summary=(
        "Two opposite-colour candles that close at (almost) the same price. After "
        "a bearish bar, the next bar opens weak but rallies to close level with the "
        "prior close — the down-move was met head-on."
    ),
    formation=[
        "Appears in a downtrend; first bearish, second bullish",
        "The two closes are almost identical",
        "A bullish third candle afterwards confirms the turn",
    ],
    detection=[
        "bar1 bearish, bar2 bullish",
        "|close2 − close1| ≤ 0.1% of price",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "Two candles ending at the same level, the second reversing the first's colour",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.2, 8.4, 7.4, 7.5, label="bearish", role="setup"),
            _bar(6.7, 7.6, 6.6, 7.5, label="counter", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.5, label="matched close")],
        annotations=[_A(at=4, text="closes level with the prior close", part="top")],
    ),
)

_BEARISH_COUNTER = CandlePatternDef(
    key="bearish_counter",
    name_en="Bearish Counterattack Line",
    name_zh="利空反击线",
    aka=["Bearish Counterattack"],
    direction="bearish", category="dual", span=2, trend="up",
    summary=(
        "Two opposite-colour candles closing at (almost) the same price after an "
        "advance. The bullish bar's gain is met by a bearish bar that closes level "
        "with the prior close — upside momentum checked."
    ),
    formation=[
        "Appears in an uptrend; first bullish, second bearish",
        "The two closes are almost identical",
    ],
    detection=[
        "bar1 bullish, bar2 bearish",
        "|close2 − close1| ≤ 0.1% of price",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "Two candles ending at the same level, the second flipping the first's colour, at resistance",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(7.2, 8.2, 7.1, 8.1, label="bullish", role="setup"),
            _bar(8.9, 9.0, 8.0, 8.1, label="counter", role="signal"),
        ],
        guides=[_G(kind="mid", price=8.1, label="matched close")],
        annotations=[_A(at=4, text="closes level with the prior close", part="bottom")],
    ),
)

_ONE_WHITE_SOLDIER = CandlePatternDef(
    key="one_white_soldier",
    name_en="One White Soldier",
    name_zh="独立白武士",
    aka=["One White (Green) Soldier"],
    direction="bullish", category="dual", span=2, trend="down",
    summary=(
        "A single strong bullish candle after a bearish one: it opens above the "
        "prior bearish close and closes above the prior open, with higher highs "
        "and higher lows — buyers seized control in one bar."
    ),
    formation=[
        "Appears at the bottom of a small down-swing within a bigger picture",
        "Bullish candle opening above the previous (bearish) candle's close",
        "Closes above the previous candle's open; shadows are higher than the prior bar's",
    ],
    detection=[
        "bar1 bearish, bar2 bullish",
        "bar2 open ≥ bar1 close, bar2 close ≥ bar1 open, bar2 high ≥ bar1 high, bar2 low ≥ bar1 low",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "One decisive green candle stepping up and away from the prior red bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            # The green STEPS UP off the red — its body stays ABOVE the prior low
            # (no wrap under), with a higher high AND higher low. That offset is
            # the tell vs. a Bullish Engulfing, whose body wraps under the red.
            _bar(8.0, 8.1, 6.95, 7.05, label="bearish", role="setup"),
            _bar(7.2, 8.45, 7.15, 8.35, label="steps up", role="signal"),
        ],
        annotations=[
            _A(at=4, text="body stays above the prior low — no wrap under it", part="bottom"),
            _A(at=4, text="higher high AND higher low — a step up, not an engulf", part="upper"),
        ],
    ),
)

_ONE_BLACK_CROW = CandlePatternDef(
    key="one_black_crow",
    name_en="One Black Crow",
    name_zh="独立黑乌鸦",
    aka=["One Black (Red) Crow"],
    direction="bearish", category="dual", span=2, trend="up",
    summary=(
        "A single strong bearish candle after a bullish one: it opens below the "
        "prior bullish close and closes below the prior open, with lower highs and "
        "lower lows — sellers seized control in one bar."
    ),
    formation=[
        "Appears at the top of a small up-swing",
        "Bearish candle opening below the previous (bullish) candle's close",
        "Closes below the previous candle's open; shadows lower than the prior bar's",
    ],
    detection=[
        "bar1 bullish, bar2 bearish",
        "bar2 open ≤ bar1 close, bar2 close ≤ bar1 open, bar2 high ≤ bar1 high, bar2 low ≤ bar1 low",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "One decisive red candle stepping down and away from the prior green bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            # The red STEPS DOWN off the green — its top stays BELOW the prior
            # high (no wrap over), with a lower high AND lower low. That offset is
            # the tell vs. a Bearish Engulfing, whose body wraps over the green.
            _bar(7.2, 8.25, 7.1, 8.15, label="bullish", role="setup"),
            _bar(7.85, 7.95, 6.5, 6.6, label="steps down", role="signal"),
        ],
        annotations=[
            _A(at=4, text="top stays below the prior high — no wrap over it", part="top"),
            _A(at=4, text="lower high AND lower low — a step down, not an engulf", part="lower"),
        ],
    ),
)

_BULLISH_KICKER = CandlePatternDef(
    key="bullish_kicker",
    name_en="Bullish Kicker",
    name_zh="看涨反冲 / 跳空反转",
    aka=["Bullish Kicker", "Kicking (bullish)"],
    direction="bullish", category="dual", span=2, trend="down",
    summary=(
        "One of the most violent reversals: a bearish bar, then a decisive bullish "
        "bar that GAPS UP past the prior open and never overlaps it. Sentiment "
        "flipped overnight — the market re-priced, not just bounced."
    ),
    formation=[
        "Appears after a decline; the two candles are opposite colours",
        "First candle bearish; second opens ABOVE the first candle's open (a gap up)",
        "Second is a long, decisive body — classically a marubozu with tiny wicks",
        "No overlap between the bodies — the gap is the whole point",
    ],
    detection=[
        "bar1 bearish, bar2 bullish",
        "bar2 open ≥ bar1 open (gaps up through the prior body)",
        "bar2 body ≥ 60% of its range (a decisive bar, not a doji)",
        "STRONG when bar2 opens at/above bar1's HIGH (a full gap clear); prior trend reads DOWN",
    ],
    how_to_spot=[
        "A red bar, then a green bar that opens above where the red one opened and runs",
        "The clean gap (no fill) separates a kicker from a mere engulfing",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.0, 8.1, 7.4, 7.5, label="bearish", role="setup"),
            _bar(8.3, 9.4, 8.25, 9.35, label="kicker", role="signal"),
        ],
        annotations=[
            _A(at=4, text="gaps up past the prior OPEN — no overlap", part="bottom"),
            _A(at=4, text="long decisive body", part="body"),
        ],
    ),
)

_BEARISH_KICKER = CandlePatternDef(
    key="bearish_kicker",
    name_en="Bearish Kicker",
    name_zh="看跌反冲 / 跳空反转",
    aka=["Bearish Kicker", "Kicking (bearish)"],
    direction="bearish", category="dual", span=2, trend="up",
    summary=(
        "The mirror of the bullish kicker: a bullish bar, then a decisive bearish "
        "bar that GAPS DOWN past the prior open. A sudden, gap-driven flip of "
        "sentiment at the top."
    ),
    formation=[
        "Appears after an advance; opposite colours",
        "First candle bullish; second opens BELOW the first candle's open (a gap down)",
        "Second is a long, decisive body — classically a marubozu",
        "No overlap between the bodies",
    ],
    detection=[
        "bar1 bullish, bar2 bearish",
        "bar2 open ≤ bar1 open (gaps down through the prior body)",
        "bar2 body ≥ 60% of its range",
        "STRONG when bar2 opens at/below bar1's LOW; prior trend reads UP",
    ],
    how_to_spot=[
        "A green bar, then a red bar that opens below where the green one opened and drops",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(7.2, 8.2, 7.1, 8.1, label="bullish", role="setup"),
            _bar(6.9, 6.95, 5.8, 5.85, label="kicker", role="signal"),
        ],
        annotations=[
            _A(at=4, text="gaps down past the prior OPEN — no overlap", part="top"),
            _A(at=4, text="long decisive body", part="body"),
        ],
    ),
)

_BEARISH_DOJI_STAR = CandlePatternDef(
    key="bearish_doji_star",
    name_en="Bearish Doji Star",
    name_zh="看跌十字星",
    aka=["Bearish Doji Star"],
    direction="bearish", category="dual", span=2, trend="up",
    summary=(
        "A long bullish bar then a doji that gaps UP — the rally ran out of "
        "conviction and stalled into indecision at the highs. The 2-candle warning "
        "that, with a bearish third bar, becomes an Evening Star."
    ),
    formation=[
        "Appears after an advance; a long bullish bar then a small doji",
        "The doji GAPS UP — its body sits above the first candle's close",
        "The doji's near-zero body is the tell: buyers couldn't extend the gain",
    ],
    detection=[
        "bar1 bullish with a real body; bar2 is a doji (body ≤ 10% of its range)",
        "bar2 body ≤ 50% of bar1 body and its body bottom is above bar1 close (gap up)",
        "prior 5-bar trend reads UP — a bearish confirmation next bar completes an Evening Star",
    ],
    how_to_spot=[
        "A strong green candle, then a tiny cross floating just above it",
        "Treat it as a heads-up; wait for a bearish confirmation before acting",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(6.8, 8.3, 6.7, 8.2, label="long bullish", role="setup"),
            _bar(8.6, 8.75, 8.45, 8.62, label="doji star", role="signal"),
        ],
        annotations=[
            _A(at=4, text="doji gaps up above the prior close", part="body"),
            _A(at=4, text="near-zero body — indecision at the highs", part="top"),
        ],
    ),
)

# ---- triple-candle -----------------------------------------------------------
_MORNING_STAR = CandlePatternDef(
    key="morning_star",
    name_en="Morning Star",
    name_zh="早晨之星 / 希望之星",
    aka=["Morning Star"],
    direction="bullish", category="triple", span=3, trend="down",
    summary=(
        "A three-bar bottom: a strong bearish bar, a small indecision 'star' that "
        "gaps down, then a strong bullish bar that reclaims well into the first "
        "candle. Selling exhausted, buyers took over."
    ),
    formation=[
        "Appears in a downtrend, three candles",
        "1) a big bearish bar; 2) a small-bodied star gapping down (colour doesn't matter); 3) a big bullish bar",
        "The third bar reclaims past the midpoint of the first (closing above the whole first bar is stronger)",
        "Stop below the star's low — if broken, the setup has failed",
    ],
    detection=[
        "bar1 bearish, bar3 bullish, both with real bodies",
        "star body ≤ 50% of bar1 body and sits below bar1 close (gap down)",
        "bar3 body bottom > star body top (gap up) and bar3 close > midpoint of bar1 body",
        "STRONG when bar3 closes at/above bar1 open; prior trend reads DOWN",
    ],
    how_to_spot=[
        "Big red, tiny pause, big green — a V carved over three bars, ideally on rising volume",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.4, 8.6, 6.4, 6.5, label="big bearish", role="setup"),
            _bar(6.0, 6.3, 5.7, 6.1, label="star", role="context"),
            _bar(6.4, 8.5, 6.3, 8.3, label="big bullish", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.45, label="midpoint of bar 1")],
        annotations=[
            _A(at=4, text="small gapped-down star", part="body"),
            _A(at=5, text="reclaims past the midpoint", part="top"),
        ],
    ),
)

_EVENING_STAR = CandlePatternDef(
    key="evening_star",
    name_en="Evening Star",
    name_zh="黄昏之星",
    aka=["Evening Star"],
    direction="bearish", category="triple", span=3, trend="up",
    summary=(
        "A three-bar top: a strong bullish bar, a small star that gaps up, then a "
        "strong bearish bar that erases most of the first candle. Buying exhausted "
        "at the highs, sellers took over."
    ),
    formation=[
        "Appears in an uptrend, three candles",
        "1) a big bullish bar; 2) a small star gapping up; 3) a big bearish bar",
        "The third bar cuts back past the midpoint of the first (erasing the whole first bar is stronger)",
    ],
    detection=[
        "bar1 bullish, bar3 bearish, both with real bodies",
        "star body ≤ 50% of bar1 body and sits above bar1 close (gap up)",
        "bar3 body top < star body bottom and bar3 close < midpoint of bar1 body",
        "STRONG when bar3 closes at/below bar1 open; prior trend reads UP",
    ],
    how_to_spot=[
        "Big green, tiny pause at the highs, big red — an inverted V over three bars",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(7.0, 9.0, 6.9, 8.9, label="big bullish", role="setup"),
            _bar(9.2, 9.5, 9.0, 9.3, label="star", role="context"),
            _bar(8.9, 9.0, 6.9, 7.1, label="big bearish", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.95, label="midpoint of bar 1")],
        annotations=[
            _A(at=4, text="small gapped-up star", part="body"),
            _A(at=5, text="cuts back past the midpoint", part="bottom"),
        ],
    ),
)

_THREE_SOLDIERS = CandlePatternDef(
    key="three_soldiers",
    name_en="Three White Soldiers",
    name_zh="三个白武士",
    aka=["Three White Soldiers", "三个红武士"],
    direction="bullish", category="triple", span=3, trend="down",
    summary=(
        "Three bullish candles marching up, each closing higher than the last and "
        "each opening within the prior body. A steady, high-conviction bottoming "
        "advance — best with expanding volume."
    ),
    formation=[
        "Appears after a decline; three consecutive bullish candles",
        "Each close is higher than the previous close",
        "Each opens inside the previous real body (a controlled, not gapping, advance)",
        "Rising volume across the three strengthens the signal",
    ],
    detection=[
        "three bullish bars with strictly rising closes (close3 > close2 > close1)",
        "each bar opens within the prior real body",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "Three green candles stair-stepping up with small wicks",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(7.2, 7.9, 7.0, 7.8, label="soldier 1", role="setup"),
            _bar(7.6, 8.6, 7.5, 8.5, label="soldier 2", role="signal"),
            _bar(8.3, 9.3, 8.2, 9.2, label="soldier 3", role="signal"),
        ],
        annotations=[_A(at=5, text="each closes higher, opens inside prior body", part="body")],
    ),
)

_THREE_CROWS = CandlePatternDef(
    key="three_crows",
    name_en="Three Black Crows",
    name_zh="三只乌鸦",
    aka=["Three Black Crows"],
    direction="bearish", category="triple", span=3, trend="up",
    summary=(
        "Three bearish candles stepping down, each closing lower than the last and "
        "each opening within the prior body. A steady distribution top, especially "
        "telling when volume expands as the trend rolls over."
    ),
    formation=[
        "Appears after an advance; three consecutive bearish candles",
        "Each close is lower than the previous close",
        "Each opens inside the previous real body",
        "Low volume into the top then expanding volume on the crows is a classic tell",
    ],
    detection=[
        "three bearish bars with strictly falling closes (close3 < close2 < close1)",
        "each bar opens within the prior real body",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "Three red candles stair-stepping down with small wicks",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(7.4, 7.6, 6.7, 6.8, label="crow 1", role="setup"),
            _bar(7.1, 7.2, 6.0, 6.1, label="crow 2", role="signal"),
            _bar(6.4, 6.5, 5.3, 5.4, label="crow 3", role="signal"),
        ],
        annotations=[_A(at=5, text="each closes lower, opens inside prior body", part="body")],
    ),
)

_THREE_INSIDE_UP = CandlePatternDef(
    key="three_inside_up",
    name_en="Three Inside Up",
    name_zh="三内部上涨",
    aka=["Three Inside Up"],
    direction="bullish", category="triple", span=3, trend="down",
    summary=(
        "A Bullish Harami with a confirmation bar: a big bearish candle, a small "
        "bullish body nested inside it that closes past the midpoint, then a third "
        "bullish bar closing above the first candle's open. The Harami's 'maybe' "
        "turned into a 'yes'."
    ),
    formation=[
        "Appears in a downtrend, three candles",
        "1) a large bearish bar; 2) a small bullish body inside it (a Harami), closing above the first bar's 50%",
        "3) a bullish bar closing above the first candle's OPEN — the confirmation",
    ],
    detection=[
        "bar1 bearish; bar2 bullish, body ≤ 60% of bar1 and nested inside it, closing above bar1's midpoint",
        "bar3 bullish with close > bar1 open",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A Harami you can act on — the third candle confirms the turn",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.5, 8.7, 6.5, 6.6, label="big bearish", role="setup"),
            _bar(6.9, 7.7, 6.8, 7.6, label="harami", role="context"),
            _bar(7.7, 8.9, 7.6, 8.8, label="confirm", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.55, label="midpoint of bar 1")],
        annotations=[
            _A(at=4, text="small bar closes past the midpoint", part="body"),
            _A(at=5, text="closes above bar 1's open", part="top"),
        ],
    ),
)

_THREE_INSIDE_DOWN = CandlePatternDef(
    key="three_inside_down",
    name_en="Three Inside Down",
    name_zh="三内部下跌",
    aka=["Three Inside Down"],
    direction="bearish", category="triple", span=3, trend="up",
    summary=(
        "A Bearish Harami with a confirmation bar: a big bullish candle, a small "
        "bearish body nested inside it closing below the midpoint, then a third "
        "bearish bar closing below the first candle's open."
    ),
    formation=[
        "Appears in an uptrend, three candles",
        "1) a large bullish bar; 2) a small bearish body inside it, closing below the first bar's 50%",
        "3) a bearish bar closing below the first candle's OPEN — the confirmation",
    ],
    detection=[
        "bar1 bullish; bar2 bearish, body ≤ 60% of bar1 and nested inside it, closing below bar1's midpoint",
        "bar3 bearish with close < bar1 open",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "A Bearish Harami whose third candle confirms the rollover",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(6.5, 8.6, 6.3, 8.5, label="big bullish", role="setup"),
            _bar(8.1, 8.2, 7.3, 7.4, label="harami", role="context"),
            _bar(7.3, 7.4, 6.0, 6.1, label="confirm", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.5, label="midpoint of bar 1")],
        annotations=[
            _A(at=4, text="small bar closes below the midpoint", part="body"),
            _A(at=5, text="closes below bar 1's open", part="bottom"),
        ],
    ),
)

_THREE_OUTSIDE_UP = CandlePatternDef(
    key="three_outside_up",
    name_en="Three Outside Up",
    name_zh="三外部上涨",
    aka=["Three Outside Up"],
    direction="bullish", category="triple", span=3, trend="down",
    summary=(
        "A Bullish Engulfing with a confirmation bar: a bearish candle, a bullish "
        "bar that engulfs it, then a third bullish bar closing higher still. The "
        "engulfing's reversal, confirmed."
    ),
    formation=[
        "Appears in a downtrend, three candles",
        "1) a bearish bar; 2) a bullish bar whose body engulfs it; 3) a bullish bar closing higher than bar 2",
    ],
    detection=[
        "bar1 bearish; bar2 bullish engulfing bar1's body; bar3 bullish with close > bar2 close",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A Bullish Engulfing that follows through on a third green bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.0, 8.1, 7.4, 7.5, label="bearish", role="setup"),
            _bar(7.3, 8.5, 7.2, 8.4, label="engulfs", role="context"),
            _bar(8.4, 9.4, 8.3, 9.3, label="confirm", role="signal"),
        ],
        annotations=[
            _A(at=4, text="bar 2 engulfs bar 1", part="body"),
            _A(at=5, text="bar 3 closes higher still", part="top"),
        ],
    ),
)

_THREE_OUTSIDE_DOWN = CandlePatternDef(
    key="three_outside_down",
    name_en="Three Outside Down",
    name_zh="三外部下跌",
    aka=["Three Outside Down"],
    direction="bearish", category="triple", span=3, trend="up",
    summary=(
        "A Bearish Engulfing with a confirmation bar: a bullish candle, a bearish "
        "bar that engulfs it, then a third bearish bar closing lower still."
    ),
    formation=[
        "Appears in an uptrend, three candles",
        "1) a bullish bar; 2) a bearish bar whose body engulfs it; 3) a bearish bar closing lower than bar 2",
    ],
    detection=[
        "bar1 bullish; bar2 bearish engulfing bar1's body; bar3 bearish with close < bar2 close",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "A Bearish Engulfing that follows through on a third red bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(7.2, 8.2, 7.1, 8.1, label="bullish", role="setup"),
            _bar(8.3, 8.4, 7.0, 7.1, label="engulfs", role="context"),
            _bar(7.0, 7.1, 6.0, 6.1, label="confirm", role="signal"),
        ],
        annotations=[
            _A(at=4, text="bar 2 engulfs bar 1", part="body"),
            _A(at=5, text="bar 3 closes lower still", part="bottom"),
        ],
    ),
)

_BULLISH_ABANDONED_BABY = CandlePatternDef(
    key="bullish_abandoned_baby",
    name_en="Bullish Abandoned Baby",
    name_zh="看涨弃婴",
    aka=["Bullish Abandoned Baby", "Island Bottom"],
    direction="bullish", category="triple", span=3, trend="down",
    summary=(
        "A rare, powerful Morning Star: the middle doji is an ISLAND, gapped clear "
        "of BOTH neighbours — nothing overlaps it. The market gapped down in panic, "
        "hung on a doji, then gapped straight back up. A sharp sentiment flip."
    ),
    formation=[
        "Appears in a downtrend, three candles",
        "1) a bearish bar; 2) a doji that gaps DOWN so its whole range sits below bar 1; 3) a bullish bar that gaps UP above the doji",
        "The doji's shadows must not overlap either neighbour — a true island",
    ],
    detection=[
        "bar1 bearish, bar3 bullish; bar2 is a doji (body ≤ 10% of its range)",
        "bar2 high < bar1 low (gap down) AND bar3 low > bar2 high (gap up)",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A lone doji stranded below the action, with clean air above and below it",
        "Rarer than a Morning Star, and a stronger signal when it appears",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.5, 8.7, 7.4, 7.5, label="bearish", role="setup"),
            _bar(6.9, 7.0, 6.7, 6.92, label="doji island", role="context"),
            _bar(7.6, 8.8, 7.5, 8.7, label="gap up", role="signal"),
        ],
        annotations=[
            _A(at=4, text="doji gapped clear BELOW bar 1", part="body"),
            _A(at=5, text="gaps back up — an island reversal", part="bottom"),
        ],
    ),
)

_BEARISH_ABANDONED_BABY = CandlePatternDef(
    key="bearish_abandoned_baby",
    name_en="Bearish Abandoned Baby",
    name_zh="看跌弃婴",
    aka=["Bearish Abandoned Baby", "Island Top"],
    direction="bearish", category="triple", span=3, trend="up",
    summary=(
        "A rare, powerful Evening Star: the middle doji is an ISLAND gapped clear "
        "ABOVE both neighbours. The market gapped up in euphoria, stalled on a "
        "doji, then gapped straight back down."
    ),
    formation=[
        "Appears in an uptrend, three candles",
        "1) a bullish bar; 2) a doji that gaps UP so its whole range sits above bar 1; 3) a bearish bar that gaps DOWN below the doji",
        "The doji's shadows must not overlap either neighbour — a true island",
    ],
    detection=[
        "bar1 bullish, bar3 bearish; bar2 is a doji (body ≤ 10% of its range)",
        "bar2 low > bar1 high (gap up) AND bar3 high < bar2 low (gap down)",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "A lone doji stranded above the action, with clean air above and below it",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(6.5, 7.6, 6.4, 7.5, label="bullish", role="setup"),
            _bar(8.1, 8.2, 8.0, 8.12, label="doji island", role="context"),
            _bar(7.4, 7.5, 6.3, 6.4, label="gap down", role="signal"),
        ],
        annotations=[
            _A(at=4, text="doji gapped clear ABOVE bar 1", part="body"),
            _A(at=5, text="gaps back down — an island reversal", part="top"),
        ],
    ),
)

_UPSIDE_GAP_TWO_CROWS = CandlePatternDef(
    key="upside_gap_two_crows",
    name_en="Upside Gap Two Crows",
    name_zh="向上跳空两只乌鸦",
    aka=["Upside Gap Two Crows"],
    direction="bearish", category="triple", span=3, trend="up",
    summary=(
        "A long bullish bar, then two bearish 'crows' that open on a gap ABOVE it. "
        "The second crow engulfs the first yet still can't close the gap — buyers "
        "are defending, but the failed follow-through above warns of a top."
    ),
    formation=[
        "Appears in an uptrend, three candles",
        "1) a long bullish bar; 2) a small bearish bar gapping UP above bar 1's close",
        "3) a bearish bar that opens above crow 1 and closes below it, but STILL above bar 1's close (the gap holds)",
    ],
    detection=[
        "bar1 bullish; bar2 bearish with open > bar1 close (gap up)",
        "bar3 bearish with open > bar2 open and close < bar2 close, yet close > bar1 close",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "Two red candles hanging in the gap above a green one, the second bigger but not filling it",
        "A warning, not a trigger — a close back below bar 1 confirms the top",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(6.5, 8.1, 6.4, 8.0, label="long bullish", role="setup"),
            _bar(8.5, 8.7, 8.3, 8.4, label="crow 1", role="context"),
            _bar(8.9, 9.0, 8.1, 8.2, label="crow 2", role="signal"),
        ],
        guides=[_G(kind="support", price=8.0, label="the gap holds")],
        annotations=[
            _A(at=4, text="gaps up — opens a gap over bar 1", part="top"),
            _A(at=5, text="engulfs crow 1 but stays above bar 1's close", part="bottom"),
        ],
    ),
)

# ---- multi-candle (4-5 bars): continuation + rare reversals ------------------
_RISING_THREE_METHODS = CandlePatternDef(
    key="rising_three_methods",
    name_en="Rising Three Methods",
    name_zh="上升三法",
    aka=["Rising Three Methods"],
    direction="bullish", category="multi", span=5, trend="up",
    summary=(
        "A bullish CONTINUATION — the market catches its breath. A long bullish "
        "bar, three small bars that pull back into its range, then a long bullish "
        "bar breaking to a new high. The pause is bought; the trend resumes."
    ),
    formation=[
        "Appears IN an uptrend (it continues, not reverses)",
        "1) a long bullish bar; 2-4) three small bars that stay within its high-low range and drift down",
        "5) a long bullish bar closing ABOVE the first bar's high",
    ],
    detection=[
        "bar1 & bar5 bullish; bars 2-4 contained within bar1's range and smaller than it",
        "the pullback is DEEP — a middle low dips below bar1's body midpoint (vs Mat Hold's shallow hold)",
        "bar4 closes below bar1's close, then bar5 closes above bar1's high",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "A tall green bar, a three-bar dip that never leaves its range, then a breakout green bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(6.5, 8.7, 6.4, 8.5, label="long bullish", role="setup"),
            _bar(8.2, 8.3, 7.6, 7.7, label="pull back", role="context"),
            _bar(7.7, 7.8, 7.0, 7.1, label="pull back", role="context"),
            _bar(7.1, 7.3, 6.8, 7.0, label="pull back", role="context"),
            _bar(7.2, 9.2, 7.1, 9.0, label="resume", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.5, label="midpoint of bar 1")],
        annotations=[
            _A(at=3, text="long trend bar", part="body"),
            _A(at=5, text="three small bars pull back inside the range", part="body"),
            _A(at=7, text="breaks out above bar 1's high", part="top"),
        ],
    ),
)

_FALLING_THREE_METHODS = CandlePatternDef(
    key="falling_three_methods",
    name_en="Falling Three Methods",
    name_zh="下降三法",
    aka=["Falling Three Methods"],
    direction="bearish", category="multi", span=5, trend="down",
    summary=(
        "The bearish mirror: a long bearish bar, three small bars that rally up into "
        "its range, then a long bearish bar breaking to a new low. A pause in the "
        "downtrend that gets sold."
    ),
    formation=[
        "Appears IN a downtrend",
        "1) a long bearish bar; 2-4) three small bars contained in its range, drifting up",
        "5) a long bearish bar closing BELOW the first bar's low",
    ],
    detection=[
        "bar1 & bar5 bearish; bars 2-4 contained within bar1's range and smaller than it",
        "a middle high rallies above bar1's body midpoint; bar4 closes above bar1's close",
        "bar5 closes below bar1's low; prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A tall red bar, a three-bar bounce that stays in its range, then a breakdown red bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.5, 8.6, 6.4, 6.5, label="long bearish", role="setup"),
            _bar(6.8, 7.7, 6.7, 7.6, label="bounce", role="context"),
            _bar(7.6, 8.0, 7.5, 7.9, label="bounce", role="context"),
            _bar(7.9, 8.2, 7.8, 8.0, label="bounce", role="context"),
            _bar(7.8, 7.9, 5.8, 6.0, label="resume", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.5, label="midpoint of bar 1")],
        annotations=[
            _A(at=3, text="long trend bar", part="body"),
            _A(at=5, text="three small bars bounce inside the range", part="body"),
            _A(at=7, text="breaks down below bar 1's low", part="bottom"),
        ],
    ),
)

_MAT_HOLD = CandlePatternDef(
    key="mat_hold",
    name_en="Mat Hold",
    name_zh="铺垫 / 上升缓整",
    aka=["Mat Hold", "Bullish Mat Hold"],
    direction="bullish", category="multi", span=5, trend="up",
    summary=(
        "A stronger cousin of Rising Three Methods: the pause GAPS UP off the first "
        "bar and holds shallow, in the UPPER half of its range, before a fifth bar "
        "breaks out. The trend barely rested."
    ),
    formation=[
        "Appears IN an uptrend",
        "1) a long bullish bar; 2) a small bar that GAPS UP; 3-4) small bars holding above bar1's midpoint",
        "5) a LONG bullish bar closing at a NEW HIGH above the whole pause",
    ],
    detection=[
        "bar1 & bar5 bullish; bar2 opens above bar1's close (a gap up)",
        "the three small bars are smaller than bar1 and all hold ABOVE bar1's body midpoint (a shallow pause)",
        "bar5 is a long bar (body ≥ ½ bar1's) closing above the highest high of bars 1-4 — a genuine breakout, not just above bar1's high; prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "Like Rising Three Methods but the dip gaps up and never gives much back",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(6.5, 8.2, 6.4, 8.0, label="long bullish", role="setup"),
            _bar(8.3, 8.5, 8.1, 8.2, label="gap-up pause", role="context"),
            _bar(8.2, 8.3, 7.9, 8.0, label="hold", role="context"),
            _bar(8.0, 8.1, 7.6, 7.7, label="hold", role="context"),
            _bar(7.8, 9.0, 7.7, 8.9, label="resume", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.25, label="midpoint of bar 1")],
        annotations=[
            _A(at=4, text="gaps up, then a shallow hold", part="body"),
            _A(at=7, text="breaks out above bar 1's high", part="top"),
        ],
    ),
)

_BEARISH_MAT_HOLD = CandlePatternDef(
    key="bearish_mat_hold",
    name_en="Bearish Mat Hold",
    name_zh="看跌铺垫 / 下降缓整",
    aka=["Bearish Mat Hold"],
    direction="bearish", category="multi", span=5, trend="down",
    summary=(
        "The downtrend mirror: a small bounce that gaps DOWN off the first bar and "
        "holds below its midpoint, then a fifth bar breaks to a new low."
    ),
    formation=[
        "Appears IN a downtrend",
        "1) a long bearish bar; 2) a small bar that GAPS DOWN; 3-4) small bars holding below bar1's midpoint",
        "5) a long bearish bar closing below bar1's low",
    ],
    detection=[
        "bar1 & bar5 bearish; bar2 opens below bar1's close (a gap down)",
        "the three small bars are smaller than bar1 and all hold BELOW bar1's body midpoint",
        "bar5 closes below bar1's low; prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A shallow, gapped-down bounce that fails, then a breakdown red bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.5, 8.6, 6.8, 7.0, label="long bearish", role="setup"),
            _bar(6.7, 6.9, 6.6, 6.8, label="gap-down pause", role="context"),
            _bar(6.8, 7.1, 6.7, 7.0, label="bounce", role="context"),
            _bar(7.0, 7.3, 6.9, 7.1, label="bounce", role="context"),
            _bar(6.9, 7.0, 5.5, 5.7, label="resume", role="signal"),
        ],
        guides=[_G(kind="mid", price=7.75, label="midpoint of bar 1")],
        annotations=[
            _A(at=4, text="gaps down, then a shallow bounce", part="body"),
            _A(at=7, text="breaks down below bar 1's low", part="bottom"),
        ],
    ),
)

_THREE_LINE_STRIKE = CandlePatternDef(
    key="three_line_strike",
    name_en="Bullish Three-Line Strike",
    name_zh="看涨三线打击",
    aka=["Three-Line Strike (bullish)"],
    direction="bullish", category="multi", span=4, trend="up",
    summary=(
        "Three rising bullish bars, then one long bearish bar that opens higher and "
        "engulfs all three in a single stroke. Counter-intuitively a bullish "
        "CONTINUATION — the sharp 'strike' is a pullback that gets bought straight "
        "back."
    ),
    formation=[
        "Appears IN an uptrend, four candles",
        "1-3) three bullish bars with rising closes, each opening within the prior body",
        "4) a long bearish bar that opens above bar 3 and closes below bar 1's open",
    ],
    detection=[
        "bars 1-3 bullish, closes rising, each open inside the prior body",
        "bar4 bearish with open > bar3 close and close < bar1 open (it engulfs the run)",
        "prior 5-bar trend reads UP",
    ],
    how_to_spot=[
        "Three green stairs, then one big red bar erasing them — often bought back next",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_up_ctx(),
            _bar(6.8, 7.5, 6.7, 7.4, label="soldier 1", role="setup"),
            _bar(7.2, 8.2, 7.1, 8.1, label="soldier 2", role="context"),
            _bar(7.9, 8.9, 7.8, 8.8, label="soldier 3", role="context"),
            _bar(9.0, 9.1, 6.5, 6.6, label="strike", role="signal"),
        ],
        annotations=[
            _A(at=3, text="three rising bars", part="body"),
            _A(at=6, text="one bar strikes back through all three", part="body"),
        ],
    ),
)

_BEARISH_THREE_LINE_STRIKE = CandlePatternDef(
    key="bearish_three_line_strike",
    name_en="Bearish Three-Line Strike",
    name_zh="看跌三线打击",
    aka=["Three-Line Strike (bearish)"],
    direction="bearish", category="multi", span=4, trend="down",
    summary=(
        "Three falling bearish bars, then one long bullish bar that opens lower and "
        "closes above the first bar's open. A bearish CONTINUATION — the snap-back "
        "rally is sold."
    ),
    formation=[
        "Appears IN a downtrend, four candles",
        "1-3) three bearish bars with falling closes, each opening within the prior body",
        "4) a long bullish bar that opens below bar 3 and closes above bar 1's open",
    ],
    detection=[
        "bars 1-3 bearish, closes falling, each open inside the prior body",
        "bar4 bullish with open < bar3 close and close > bar1 open",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "Three red stairs, then one big green bar erasing them — often sold back into",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.5, 8.6, 7.6, 7.7, label="crow 1", role="setup"),
            _bar(8.0, 8.1, 6.9, 7.0, label="crow 2", role="context"),
            _bar(7.3, 7.4, 6.0, 6.1, label="crow 3", role="context"),
            _bar(5.9, 8.7, 5.8, 8.6, label="strike", role="signal"),
        ],
        annotations=[
            _A(at=3, text="three falling bars", part="body"),
            _A(at=6, text="one bar strikes back through all three", part="body"),
        ],
    ),
)

_LADDER_BOTTOM = CandlePatternDef(
    key="ladder_bottom",
    name_en="Ladder Bottom",
    name_zh="梯底",
    aka=["Ladder Bottom"],
    direction="bullish", category="multi", span=5, trend="down",
    summary=(
        "A bullish REVERSAL: three bearish bars stepping down like the rungs of a "
        "ladder, a small fourth bar, then a decisive bullish fifth bar that opens "
        "above the fourth and closes above its high. The descent finally breaks."
    ),
    formation=[
        "Appears in a downtrend, five candles",
        "1-3) three bearish bars with falling closes, each opening within the prior body (rungs stepping down)",
        "4) a small bar; 5) a long bullish bar opening above bar 4 and closing above its high",
    ],
    detection=[
        "bars 1-3 bearish with falling closes, each open inside the prior body",
        "bar5 bullish with open > bar4 open and close > bar4 high (a decisive reversal)",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "A steady staircase down that ends with a sharp green bar jumping the last rung",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.5, 8.6, 7.6, 7.7, label="rung 1", role="setup"),
            _bar(8.0, 8.1, 6.9, 7.0, label="rung 2", role="context"),
            _bar(7.3, 7.4, 6.0, 6.1, label="rung 3", role="context"),
            _bar(6.1, 6.6, 5.9, 6.4, label="small", role="context"),
            _bar(6.7, 8.0, 6.6, 7.9, label="reversal", role="signal"),
        ],
        annotations=[
            _A(at=3, text="three bars stepping down", part="body"),
            _A(at=7, text="a decisive bar reverses above the fourth", part="top"),
        ],
    ),
)

_CONCEALING_BABY_SWALLOW = CandlePatternDef(
    key="concealing_baby_swallow",
    name_en="Concealing Baby Swallow",
    name_zh="孕育吞噬",
    aka=["Concealing Baby Swallow"],
    direction="bullish", category="multi", span=4, trend="down",
    summary=(
        "A rare bullish REVERSAL of exhaustion. Two long bearish bars, a third that "
        "gaps down but rallies intrabar, then a fourth long bearish bar that "
        "completely ENGULFS the third. All four are red, yet swallowing the gap "
        "marks capitulation — the last of the sellers."
    ),
    formation=[
        "Appears in a downtrend, four candles",
        "1-2) two long bearish bodies (marubozu-like)",
        "3) a bar that GAPS down (opens below bar 2's close), often with a long upper shadow",
        "4) a long bearish bar whose range fully covers bar 3 — shadows and all",
    ],
    detection=[
        "bars 1, 2 and 4 bearish; bars 1-2 have long bodies (≥ 60% of range)",
        "bar3 opens below bar2's close (a gap down)",
        "bar4 high ≥ bar3 high AND bar4 low ≤ bar3 low (it engulfs bar 3 whole)",
        "prior 5-bar trend reads DOWN",
    ],
    how_to_spot=[
        "Four red bars, but the last one wraps the third's whole range — a capitulation tell",
        "Rare; treat as a heads-up and wait for follow-through",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_down_ctx(),
            _bar(8.5, 8.55, 7.0, 7.05, label="long bearish", role="setup"),
            _bar(7.0, 7.05, 5.6, 5.65, label="long bearish", role="context"),
            _bar(5.2, 6.5, 5.1, 5.3, label="gap down", role="context"),
            _bar(6.7, 6.8, 5.0, 5.1, label="swallow", role="signal"),
        ],
        annotations=[
            _A(at=5, text="gaps down with an upper shadow", part="upper"),
            _A(at=6, text="engulfs the third bar's whole range", part="body"),
        ],
    ),
)

CANDLE_PATTERNS: list[CandlePatternDef] = [
    _BULLISH_PIN, _HANGING_MAN, _INVERTED_HAMMER, _BEARISH_PIN,
    _DRAGONFLY_DOJI, _BULLISH_BELT_HOLD, _BEARISH_BELT_HOLD,
    _BULLISH_ENGULFING, _BEARISH_ENGULFING, _PIERCING, _DARK_CLOUD,
    _TWEEZER_BOTTOM, _TWEEZER_TOP, _BULLISH_HARAMI, _BEARISH_HARAMI,
    _BULLISH_COUNTER, _BEARISH_COUNTER, _ONE_WHITE_SOLDIER, _ONE_BLACK_CROW,
    _BULLISH_KICKER, _BEARISH_KICKER, _BEARISH_DOJI_STAR,
    _MORNING_STAR, _EVENING_STAR, _THREE_SOLDIERS, _THREE_CROWS,
    _THREE_INSIDE_UP, _THREE_INSIDE_DOWN, _THREE_OUTSIDE_UP, _THREE_OUTSIDE_DOWN,
    _BULLISH_ABANDONED_BABY, _BEARISH_ABANDONED_BABY, _UPSIDE_GAP_TWO_CROWS,
    _RISING_THREE_METHODS, _FALLING_THREE_METHODS, _MAT_HOLD, _BEARISH_MAT_HOLD,
    _THREE_LINE_STRIKE, _BEARISH_THREE_LINE_STRIKE, _LADDER_BOTTOM, _CONCEALING_BABY_SWALLOW,
]

# ---- shadow / tail role ------------------------------------------------------
# Whether the wicks matter to EACH pattern's rule, checked against the detector
# in candles.py so the Learn page can state it accurately. Roles:
#   key     — the shadows define the shape or are part of the rule
#   bonus   — not required, but covering the wicks strengthens the signal
#   ignored — the detector reads bodies / closes only; wick length is irrelevant
_SHADOW_ROLES: dict[str, tuple[str, str]] = {
    # Single-candle rejections — the long tail IS the pattern.
    "bullish_pin": ("key", "The long lower tail is the whole pattern — it must be at least twice the body, with little or no upper wick."),
    "hanging_man": ("key", "Same long-lower-tail shape as the Hammer; the tail (≥ 2× the body) and a stubby upper wick are required."),
    "inverted_hammer": ("key", "The long UPPER tail is the signal — at least twice the body, with little or no lower wick."),
    "bearish_pin": ("key", "The long upper tail is the whole pattern — at least twice the body, with a stubby lower wick."),
    # Dragonfly doji + belt holds — the missing shadow / lone tail IS the shape.
    "dragonfly_doji": ("key", "The near-zero body with a long lower tail is the whole pattern — open, high and close cluster at the top, little or no upper wick."),
    "bullish_belt_hold": ("key", "The MISSING lower shadow is the point — it opens right at the low; a long body with a stubby-to-no lower wick is required."),
    "bearish_belt_hold": ("key", "The MISSING upper shadow is the point — it opens right at the high; a long body with a stubby-to-no upper wick is required."),
    # Engulfing — body-only rule; wicks are a strength bonus.
    "bullish_engulfing": ("bonus", "Only the bodies must engulf; the wicks are ignored by the core rule — but a bar that also swallows the prior wicks (a 'full' engulf) is flagged STRONG."),
    "bearish_engulfing": ("bonus", "Only the bodies must engulf; the wicks are ignored by the core rule — swallowing the prior wicks too (a 'full' engulf) is flagged STRONG."),
    # Piercing / dark cloud — measured on opens & closes.
    "piercing": ("ignored", "Measured on the bodies only — the open, close and the prior body's midpoint. Wick length doesn't matter."),
    "dark_cloud": ("ignored", "Measured on the bodies only — the open, close and the prior body's midpoint. Wick length doesn't matter."),
    # Tweezers — the matching wick tip is the pattern.
    "tweezer_bottom": ("key", "The two bars must share the SAME low — the tip of the lower wicks lining up is exactly what makes it a tweezer."),
    "tweezer_top": ("key", "The two bars must share the SAME high — the tip of the upper wicks lining up is exactly what makes it a tweezer."),
    # Harami — nested bodies; wicks free to poke out.
    "bullish_harami": ("ignored", "Only the small body sitting inside the prior body matters; the wicks may poke outside it."),
    "bearish_harami": ("ignored", "Only the small body sitting inside the prior body matters; the wicks may poke outside it."),
    # Counterattack / meeting lines — equal closes.
    "bullish_counter": ("ignored", "Defined by the two closes landing at the same level; wick length is irrelevant."),
    "bearish_counter": ("ignored", "Defined by the two closes landing at the same level; wick length is irrelevant."),
    # Kickers — the gap between the two OPENS is the rule; wicks are a strength bonus.
    "bullish_kicker": ("bonus", "The gap between the two opens is the rule; clean marubozu bodies with tiny wicks read strongest but aren't required."),
    "bearish_kicker": ("bonus", "The gap between the two opens is the rule; clean marubozu bodies with tiny wicks read strongest but aren't required."),
    # Doji star — the tiny second body is the whole point.
    "bearish_doji_star": ("key", "The second bar must be a DOJI — a near-zero body — gapping above the prior close; the tiny body carries the meaning, not the wicks."),
    # Soldier / crow — the whole bar (wicks included) steps.
    "one_white_soldier": ("key", "The whole bar must step up — a higher high AND a higher low — so the shadow tips shift up with the body, not just the close."),
    "one_black_crow": ("key", "The whole bar must step down — a lower high AND a lower low — so the shadow tips shift down with the body, not just the close."),
    # Stars — body-based gap + reclaim.
    "morning_star": ("ignored", "The small middle body and the reclaim past the first body's midpoint are what count; the detector reads bodies, not wicks."),
    "evening_star": ("ignored", "The small middle body and the cut back past the first body's midpoint are what count; the detector reads bodies, not wicks."),
    # Three soldiers / crows — closes and body overlap.
    "three_soldiers": ("ignored", "Rising closes with each open inside the prior body define it; long wicks don't disqualify it, though small wicks read cleaner."),
    "three_crows": ("ignored", "Falling closes with each open inside the prior body define it; long wicks don't disqualify it, though small wicks read cleaner."),
    # Three inside/outside — Harami/Engulfing bodies + a confirming close.
    "three_inside_up": ("ignored", "A Harami (nested bodies) plus a confirming close — read on the bodies; the wicks may poke out."),
    "three_inside_down": ("ignored", "A Harami (nested bodies) plus a confirming close — read on the bodies; the wicks may poke out."),
    "three_outside_up": ("bonus", "An engulfing body plus a higher close — the bodies carry it; swallowing the prior wicks too reads stronger."),
    "three_outside_down": ("bonus", "An engulfing body plus a lower close — the bodies carry it; swallowing the prior wicks too reads stronger."),
    # Abandoned baby — the doji island's untouched shadows ARE the pattern.
    "bullish_abandoned_baby": ("key", "The doji must be a true ISLAND — its shadows gap clear of BOTH neighbours; the untouched wicks are exactly what make it 'abandoned'."),
    "bearish_abandoned_baby": ("key", "The doji must be a true ISLAND — its shadows gap clear of BOTH neighbours; the untouched wicks are exactly what make it 'abandoned'."),
    # Two crows — the gap over bar 1 and the two lower closes.
    "upside_gap_two_crows": ("ignored", "Defined by the gap over bar 1 and the two lower closes; measured on opens/closes, not wick length."),
    # Three/Mat methods — long-bar bodies plus a contained pause; bodies only.
    "rising_three_methods": ("ignored", "A long bar, three small contained pullback bars, then a breakout close — read on the bodies; wick length isn't part of the rule."),
    "falling_three_methods": ("ignored", "A long bar, three small contained bounce bars, then a breakdown close — read on the bodies; wick length isn't part of the rule."),
    "mat_hold": ("ignored", "The gap off bar 1 and the shallow hold above its midpoint define it; measured on opens/closes."),
    "bearish_mat_hold": ("ignored", "The gap off bar 1 and the shallow hold below its midpoint define it; measured on opens/closes."),
    # Three-line strikes — three bodies then a strike bar; bodies only.
    "three_line_strike": ("ignored", "Three rising bodies then a bar that opens higher and closes below bar 1's open — bodies only."),
    "bearish_three_line_strike": ("ignored", "Three falling bodies then a bar that opens lower and closes above bar 1's open — bodies only."),
    # Ladder / concealing — the stepping bodies + a swallow.
    "ladder_bottom": ("bonus", "The three stepping bodies and the reversal close carry it; a clean reversal bar with small wicks reads strongest."),
    "concealing_baby_swallow": ("key", "The fourth bar must swallow the third ENTIRELY — shadows included — so the wick tips matter here."),
}

for _p in CANDLE_PATTERNS:
    _role, _note = _SHADOW_ROLES[_p.key]
    _p.shadow_role, _p.shadow_note = _role, _note  # type: ignore[assignment]

CANDLE_PATTERNS_BY_KEY: dict[str, CandlePatternDef] = {p.key: p for p in CANDLE_PATTERNS}
