"""Bounce EMA-test shape catalogue — the teaching content for the reversal
shapes the Bounce detector recognises when a candle tests an EMA: the four
pierce-the-line shapes plus the opt-in near-EMA shape (which stops just above the
line without piercing).

These sit beside `bounce_service._pattern` (the code that classifies them), the
same way `candle_defs.py` sits beside `candles.py`. They are DISTINCT from the
candlestick reversal patterns: a candlestick pattern is about the candles' own
shape/colour in a trend; a bounce shape is about how the reversal candle
interacts with the *tested EMA line*. So the Learn library keeps them in their
own category, and the Bounce trade / strategy views deep-link into them.

Diagrams are LONG-side illustrations (price approaches the EMA from ABOVE as
support); the SHORT side is the exact mirror. The EMA is drawn as a
`kind="ema"` guide line. Keep KEYS in lockstep with `bounce_service._pattern`.
"""
from __future__ import annotations

from ..schemas import (
    BounceShapeDef,
    CandleAnnotation as _A,
    CandleBar as _B,
    CandleDiagramSpec,
    CandleGuide as _G,
)

_EMA = 100.0  # the tested EMA level all diagrams share


def _bar(o, h, l, c, label=None, role=None):
    return _B(o=o, h=h, l=l, c=c, label=label, role=role)


def _approach():
    """Two faded bars stepping DOWN into the EMA from above — the long 'support
    test' approach the detector requires (`_approached_from_correct_side`)."""
    return [
        _bar(109.0, 110.0, 106.5, 107.0, role="context"),
        _bar(107.0, 107.6, 103.0, 103.6, role="context"),
    ]


_EMA_GUIDE = _G(kind="ema", price=_EMA, label="tested EMA")


_PIN = BounceShapeDef(
    key="pin",
    detector_key="PIN",
    name="Pin-bar Reversal",
    documented=True,
    summary=(
        "The classic bounce: a single rejection candle whose real BODY sits above "
        "the EMA while a long lower tail spears down through it and snaps back. "
        "Buyers defended the line inside one bar."
    ),
    formation=[
        "Price has pulled back DOWN to the EMA from above (a support test)",
        "The reversal candle's body stays entirely ABOVE the EMA",
        "A long lower shadow pierces BELOW the EMA and closes back up",
        "A confirmation candle then closes above the reversal high",
    ],
    detection=[
        "reversal low < EMA (the shadow must pierce it)",
        "body low ≥ EMA (the body stays above the line)",
        "lower tail ≥ 60% of the candle's range",
    ],
    how_to_spot=[
        "A long wick poking through the EMA and rejecting, with a small body up top",
        "Strongest when stochastics is oversold at the same bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_approach(),
            _bar(101.5, 103.0, 96.5, 102.4, label="reversal", role="signal"),
            _bar(102.6, 105.0, 102.3, 104.6, label="confirm", role="confirm"),
        ],
        guides=[_EMA_GUIDE],
        annotations=[
            _A(at=2, text="long lower tail spears below the EMA (≥60% of the range)", part="lower"),
            _A(at=2, text="body stays above the EMA", part="body"),
            _A(at=3, text="confirmation closes above the reversal high", part="top"),
        ],
    ),
)

_TWO_CANDLE = BounceShapeDef(
    key="two_candle",
    detector_key="TWO_CANDLE",
    name="2-Candle Reversal",
    documented=True,
    summary=(
        "A two-bar version of the test: the reversal candle's body is still above "
        "the EMA, but its lower shadow undercuts BOTH the EMA and the prior bar's "
        "low — a deeper flush that gets bought back."
    ),
    formation=[
        "Price pulls back to the EMA from above",
        "The reversal body stays above the EMA (as with a pin)",
        "Its low dips below the EMA AND below the previous candle's low",
        "A confirmation candle then closes above the reversal high",
    ],
    detection=[
        "reversal low < EMA, and body low ≥ EMA",
        "reversal low < the previous bar's low (the 2-candle part)",
        "the tail need NOT reach the 60% a pin requires",
    ],
    how_to_spot=[
        "A candle that takes out the prior bar's low right at the EMA, then reverses",
        "Reads as a stop-run below support that immediately fails",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            _bar(108.0, 109.0, 105.5, 106.0, role="context"),
            _bar(106.0, 106.4, 100.9, 101.4, label="prior low", role="setup"),
            _bar(101.2, 104.0, 98.6, 102.6, label="reversal", role="signal"),
            _bar(102.8, 105.2, 102.5, 104.8, label="confirm", role="confirm"),
        ],
        guides=[_EMA_GUIDE],
        annotations=[
            _A(at=2, text="low dips below the EMA and below the prior bar's low", part="lower"),
            _A(at=1, text="prior bar's low", part="bottom"),
            _A(at=3, text="confirmation closes above the reversal high", part="top"),
        ],
    ),
)

_TRADE_THROUGH = BounceShapeDef(
    key="trade_through",
    detector_key="TRADE_THROUGH",
    name="Trade-through Reversal",
    documented=True,
    summary=(
        "Price actually CLOSES below the EMA — it looks like a breakdown — but the "
        "very next candle reclaims the line and closes back above the reversal, so "
        "the break was a fake-out that trapped sellers."
    ),
    formation=[
        "Price pulls back to the EMA from above",
        "The reversal candle CLOSES below the EMA (a break, not just a wick)",
        "The confirmation candle closes back ABOVE the EMA",
        "…and above the reversal candle's high",
    ],
    detection=[
        "reversal close < EMA (the body is under the line, not just the shadow)",
        "confirmation close > EMA (reclaims it) and > reversal high",
    ],
    how_to_spot=[
        "A red close under the EMA followed by a decisive green reclaim",
        "The failed-breakdown / bear-trap look",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_approach(),
            _bar(101.2, 101.8, 97.6, 98.2, label="closes under", role="signal"),
            _bar(98.6, 103.2, 98.4, 102.6, label="reclaim", role="confirm"),
        ],
        guides=[_EMA_GUIDE],
        annotations=[
            _A(at=2, text="reversal CLOSES below the EMA — looks like a breakdown", part="bottom"),
            _A(at=3, text="confirmation reclaims the EMA and closes above the reversal high", part="top"),
        ],
    ),
)

_RECLAIM = BounceShapeDef(
    key="reclaim",
    detector_key="RECLAIM",
    name="Reclaim Reversal",
    documented=False,  # our addition — the strongest single-bar reclaim
    summary=(
        "The strongest single bar: it OPENS below the EMA and CLOSES back above it "
        "in one candle — a full intra-bar reclaim. (Our addition to the three "
        "documented shapes, to catch this decisive case the others miss.)"
    ),
    formation=[
        "Price pulls back to the EMA from above",
        "The reversal candle OPENS below the EMA",
        "…and CLOSES back above it in the same bar (the body straddles the line)",
        "A confirmation candle then closes above the reversal high",
    ],
    detection=[
        "reversal open < EMA and reversal close > EMA (body straddles the line)",
        "not already a pin / 2-candle / trade-through — the full-reclaim case",
    ],
    how_to_spot=[
        "One big engulfing-style green bar that opens under the EMA and closes well over it",
        "The most decisive of the four — buyers took the line in a single bar",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_approach(),
            _bar(98.0, 102.6, 97.5, 102.2, label="reclaim bar", role="signal"),
            _bar(102.4, 104.8, 102.1, 104.4, label="confirm", role="confirm"),
        ],
        guides=[_EMA_GUIDE],
        annotations=[
            _A(at=2, text="opens below the EMA, closes back above it in one bar", part="body"),
            _A(at=3, text="confirmation closes above the reversal high", part="top"),
        ],
    ),
)


_NEAR = BounceShapeDef(
    key="near",
    detector_key="NEAR",
    name="Near-EMA Bounce",
    documented=False,  # our addition — opt-in, off by default
    summary=(
        "An OPT-IN setup: price dips DOWN to just above the EMA — within ~3% — and "
        "turns back up WITHOUT ever piercing the line. Support was respected from a "
        "small distance rather than tested with a wick, so the standard shapes "
        "(which all require the shadow to break the EMA) miss it. Off by default; "
        "enable the Backtest page's Near-EMA bounce toggle to trade it."
    ),
    formation=[
        "Price pulls back DOWN toward the EMA from above (a support test)",
        "The reversal candle's low stops just ABOVE the EMA (within ~3%) — it never pierces it",
        "It is a bullish candle (closes up) making a fresh local low vs the prior bar",
        "A confirmation candle then closes above the reversal high",
    ],
    detection=[
        "reversal low ≥ EMA (never pierces — this is what separates it from the pin / 2-candle)",
        "(reversal low − EMA) ≤ 3% of the EMA (it came genuinely close to the line)",
        "reversal close > open (bullish) and reversal low ≤ the prior bar's low (a fresh local low)",
        "opt-in: only detected when the Near-EMA bounce toggle (include_near) is on",
    ],
    how_to_spot=[
        "Price dips toward support and turns UP before actually reaching the line",
        "The 'respected the EMA from a distance' case — weaker than a pierce-and-reclaim, so it's an opt-in add-on",
    ],
    diagram=CandleDiagramSpec(
        candles=[
            *_approach(),
            _bar(101.4, 103.2, 100.8, 102.9, label="near test", role="signal"),
            _bar(103.0, 105.2, 102.8, 104.9, label="confirm", role="confirm"),
        ],
        guides=[_EMA_GUIDE],
        annotations=[
            _A(at=2, text="low stops just ABOVE the EMA (≤3%) — it never pierces the line", part="lower"),
            _A(at=2, text="a bullish candle making a fresh local low", part="body"),
            _A(at=3, text="confirmation closes above the reversal high", part="top"),
        ],
    ),
)


BOUNCE_SHAPES: list[BounceShapeDef] = [_PIN, _TWO_CANDLE, _TRADE_THROUGH, _RECLAIM, _NEAR]
BOUNCE_SHAPES_BY_KEY: dict[str, BounceShapeDef] = {s.key: s for s in BOUNCE_SHAPES}
