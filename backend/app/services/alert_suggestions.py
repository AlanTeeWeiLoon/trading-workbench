"""Suggest price alerts from what the app already knows.

Two independent sources, combined:

  * the **analyst levels** in the video plans (support / resistance, written by
    the assistant when it summarises each day's videos), and
  * the **ValueSource fair value** imported on the Fair Value page.

A level more than one of them points at is the interesting case, and it gets
flagged as confluence rather than listed twice. "More than one" means DISTINCT
sources -- two channels, or a channel and the model -- never the same channel
repeating itself across two days' videos.

The hard part is not the combining, it is the PARSING. The levels are free text
written by a human summarising a Chinese-language video, and they look like
this in the real data::

    '690'                          -> 690
    '236（前高）'                   -> 236        (prior high)
    '599.24（上周四低点）'           -> 599.24
    '$115（下一加仓位）'             -> 115
    '300美元'                       -> 300
    '331，跌破看315'                -> 331        (the first is the level)
    '10日均线'                      -> NOTHING    (the 10-DAY MOVING AVERAGE)
    '200月均线/250月均线'            -> NOTHING
    '周线中轨/下轨附近'              -> NOTHING
    '关键阻力区（未站稳）'           -> NOTHING

That third group is the whole reason this module is tested rather than inlined.
Reading '10日均线' as a price would put a $10 alert on a $690 stock — a wrong
number presented with the same confidence as a right one, which is worse than
offering nothing. So numbers that are really periods (N日/月/周均线, N line,
N-day) are rejected outright, and everything that survives is then range-checked
against the live price: a "level" further than MAX_DRIFT from the last trade is
treated as a misparse and dropped, which catches whatever the patterns miss.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import VideoNote
from .valuation_service import get_for_codes

# How far from the last trade a parsed level may sit before we call it a
# misparse. Deliberately generous -- a genuine support level can be 30% below a
# stretched price -- but tight enough to catch a moving-average period read as
# a dollar figure, which is always off by an order of magnitude.
MAX_DRIFT = 0.5

# A level closer than this to the current price is not worth an alert: it would
# fire immediately and tell you nothing you can't see on screen.
MIN_DRIFT = 0.005

# Two levels within this of each other are the same idea said twice.
CONFLUENCE = 0.02

# Fair value only earns a suggestion when the stock is actually mispriced. At a
# 0% discount the "alert at fair value" is an alert at today's price: true,
# useless, and numerous enough to bury the analyst levels underneath it.
FAIR_VALUE_MIN_GAP = 10.0


def direction(value: float, last: float) -> str:
    """Which way the price has to move to reach `value`.

    Derived from the geometry, NEVER from the support/resistance label. A level
    the price has already travelled through is the common case — a resistance
    at 1000 on a stock now trading at 1064 is real and worth an alert, but it
    is a PRICE_DOWN alert, and taking PRICE_UP from the word "resistance" would
    arm something that can only fire by going the wrong way. The label still
    describes WHY the level matters; it just doesn't decide the direction.
    """
    return "PRICE_UP" if value > last else "PRICE_DOWN"

# How far back to read video plans. Older levels are stale -- the price has
# moved and so has the thesis.
DEFAULT_DAYS = 21

# A number that is really a PERIOD, not a price: 10日均线 (10-day MA), 200月均线
# (200-month MA), 5日线, 20周均线, and the English forms. Checked on the text
# immediately following the number.
_PERIOD_AFTER = re.compile(r"^\s*(日|月|周|天)?\s*(均线|均價|均价|线|線|ma\b|-?day|d\s*ma)", re.I)

# The number itself, optionally with a currency mark in front or behind.
_NUMBER = re.compile(r"(?:\$|US\$|USD)?\s*(\d+(?:\.\d+)?)\s*(美元|美金|元|usd)?", re.I)


def parse_level(text: str | None) -> float | None:
    """The first real price in a free-text level, or None.

    Returns the FIRST usable number: '331，跌破看315' means support at 331 and a
    next stop at 315, so 331 is the level being named.
    """
    if not text:
        return None
    for m in _NUMBER.finditer(text):
        rest = text[m.end(1) :]
        # '10日均线' / '200月均线' / '50 MA' -- a lookback period wearing a
        # number's clothes. Skip it and keep scanning: '站上20日均线看350' still
        # has a real level in it.
        if _PERIOD_AFTER.match(rest):
            continue
        try:
            value = float(m.group(1))
        except ValueError:
            continue
        if value <= 0:
            continue
        return value
    return None


@dataclass
class Suggestion:
    code: str
    name: str | None
    value: float
    reminder_type: str  # PRICE_UP (resistance) / PRICE_DOWN (support)
    kind: str  # support | resistance | fair_value
    reason: str
    sources: list[str]
    last_price: float | None
    distance_pct: float | None
    confluence: bool = False


def _plans_within(session: Session, since: str, limit: int = 400) -> list[tuple[dict, str, str]]:
    """(plan, channel, published) for recent notes, newest last."""
    rows = session.execute(
        select(VideoNote).where(VideoNote.published >= since).order_by(VideoNote.published)
    ).scalars()
    out: list[tuple[dict, str, str]] = []
    for note in rows:
        if not note.plans_json:
            continue
        try:
            plans = json.loads(note.plans_json)
        except (ValueError, TypeError):
            continue
        for plan in plans if isinstance(plans, list) else []:
            if isinstance(plan, dict) and plan.get("code"):
                out.append((plan, note.channel or note.source, note.published or ""))
    return out[-limit:]


def _usable(value: float, last: float | None) -> bool:
    """Range check -- the net that catches whatever the patterns missed."""
    if last is None or last <= 0:
        return False
    drift = abs(value - last) / last
    return MIN_DRIFT <= drift <= MAX_DRIFT


def build(
    session: Session,
    quotes: dict[str, float],
    *,
    since: str,
    existing: set[tuple[str, float]] | None = None,
) -> list[Suggestion]:
    """Rank suggestions for the codes present in `quotes`.

    `existing` is (code, value) for alerts already set, so a level you have
    already covered isn't offered again.
    """
    existing = existing or set()
    found: dict[tuple[str, str], Suggestion] = {}

    def covered(code: str, value: float) -> bool:
        return any(
            c == code and v > 0 and abs(v - value) / v <= CONFLUENCE for c, v in existing
        )

    def add(s: Suggestion) -> None:
        if covered(s.code, s.value):
            return
        # Same code and side twice -> keep the one nearer the price, and record
        # that more than one thing pointed at it.
        key = (s.code, s.reminder_type)
        prior = found.get(key)
        if prior is None:
            found[key] = s
            return
        if abs(prior.value - s.value) / max(prior.value, 1e-9) <= CONFLUENCE:
            for src in s.sources:
                if src not in prior.sources:
                    prior.sources.append(src)
            # Confluence is DISTINCT sources agreeing, which is why it is
            # derived from the merged list rather than set on the merge itself.
            # One channel naming the same level in Monday's video and again in
            # Thursday's is the same opinion twice -- it says nothing new, and
            # flagging it as agreement would dress a single view up as a
            # consensus. Four of the eight flagged levels were exactly that.
            prior.confluence = len(prior.sources) > 1
            return
        if s.distance_pct is not None and prior.distance_pct is not None:
            if abs(s.distance_pct) < abs(prior.distance_pct):
                s.sources = sorted({*s.sources, *prior.sources})
                s.confluence = prior.confluence or len(s.sources) > 1
                found[key] = s

    # --- analyst levels ---------------------------------------------------
    for plan, channel, _published in _plans_within(session, since):
        code = str(plan.get("code"))
        last = quotes.get(code)
        for field, kind in (("support", "support"), ("resistance", "resistance")):
            value = parse_level(plan.get(field))
            if value is None or last is None or not _usable(value, last):
                continue
            rtype = direction(value, last)
            add(
                Suggestion(
                    code=code,
                    name=plan.get("name"),
                    value=round(value, 3),
                    reminder_type=rtype,
                    kind=kind,
                    reason=f"{kind.title()} named by {channel}",
                    sources=[channel],
                    last_price=last,
                    distance_pct=(value - last) / last * 100 if last else None,
                )
            )

    # --- fair value -------------------------------------------------------
    vals = get_for_codes(session, list(quotes))
    for code, val in vals.items():
        fair = val.oracle_value
        last = quotes.get(code)
        if fair is None or last is None or not _usable(fair, last):
            continue
        # Only when the model actually disagrees with the market (see
        # FAIR_VALUE_MIN_GAP) -- otherwise this is an alert at today's price.
        if val.discount_pct is None or abs(val.discount_pct) < FAIR_VALUE_MIN_GAP:
            continue
        rtype = direction(fair, last)
        add(
            Suggestion(
                code=code,
                name=val.company_name,
                value=round(fair, 3),
                reminder_type=rtype,
                kind="fair_value",
                reason=(
                    f"ValueSource fair value"
                    + (f" · {val.bucket}" if val.bucket else "")
                    + (f" · {val.discount_pct:+.0f}% vs price" if val.discount_pct is not None else "")
                ),
                sources=["Fair Value"],
                last_price=last,
                distance_pct=(fair - last) / last * 100 if last else None,
            )
        )

    out = list(found.values())
    # Confluence first, then nearest -- a level two sources agree on is worth
    # more than one that is merely closer.
    out.sort(key=lambda s: (not s.confluence, abs(s.distance_pct or 999)))
    return out
