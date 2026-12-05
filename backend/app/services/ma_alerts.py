"""Alerts on a MOVING average: fire when price crosses a stock's EMA / SMA.

moomoo's price alerts are fixed-price, so a line that moves every day needs the
app to check it (like trendline_alerts). Every alert-watch pass (5 min):

  line     today's value of the average, computed from the cached DAILY bars
           before today (the same 1400-day window the chart loads, so a long
           EMA has the same warm-up) with the live price standing in for
           today's close, i.e. exactly where the chart's line is right now
  arming   remembers which side price is on, so it fires on the CROSS:
           price below the line -> fires at or above it, and vice versa
  firing   once-only: stamps fired_at; the Stock Activity feed shows it as an
           alert, so What's New, the Activity reminder and phone push pick it
           up with no extra wiring

Cache-only (no candle downloads): a stock with an alert has been charted, so
its bars are cached. Quotes are read with no DB session open.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import MaAlert
from . import kline_service
from .trendline_alerts import ny_today

log = logging.getLogger("ma-alerts")

WINDOW_DAYS = 1400  # the chart's daily load window (EMA warm-up parity)
KINDS = ("ema", "sma")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _closes_before_today(session: Session, code: str, today: str) -> list[float]:
    start = (date.fromisoformat(today) - timedelta(days=WINDOW_DAYS)).isoformat()
    rows = kline_service.read_cached(session, code, start)
    return [float(r.close) for r in rows if r.time_key[:10] < today and r.close is not None]


def prev_close_of(q: dict) -> float | None:
    """The quote's previous close: client.quotes gives moomoo's raw
    `prev_close_price` (the /quotes API renames it `prev_close`)."""
    v = q.get("prev_close_price", q.get("prev_close"))
    try:
        return float(v) if v else None
    except (TypeError, ValueError):
        return None


def session_closes(closes: list[float], price: float, prev_close: float | None) -> list[float]:
    """The closes BEFORE the quote's own session. Before the open (or on a
    weekend / holiday) the live price is still the last session's close, and
    that session's bar is already cached: counting it again as "today" would
    pull the line one extra step toward price (NVDA 50 EMA read 216.95 vs the
    chart's 217.63 pre-open, 2026-11-05). When the last bar closed at the live
    price and the one before it at the quote's previous close, the last bar IS
    the quote's session, so it's dropped."""
    def same(a: float, b: float) -> bool:
        return b > 0 and abs(a - b) / b < 5e-4

    if len(closes) >= 2 and prev_close and same(closes[-1], price) and same(closes[-2], float(prev_close)):
        return closes[:-1]
    return closes


def line_value(closes: list[float], kind: str, period: int, price: float) -> float | None:
    """The average with `price` as today's close (None: not enough history)."""
    if period < 1:
        return None
    if kind == "sma":
        if len(closes) < period - 1:
            return None
        window = closes[-(period - 1):] if period > 1 else []
        return (sum(window) + price) / period
    if kind == "ema":
        if len(closes) < period:
            return None
        k = 2 / (period + 1)
        e = sum(closes[:period]) / period  # seeded with an SMA, like the chart
        for c in closes[period:]:
            e = c * k + e * (1 - k)
        return price * k + e * (1 - k)
    return None


def out(a: MaAlert) -> dict:
    return {
        "id": a.id, "code": a.code, "kind": a.kind, "period": a.period, "dir": a.dir,
        "armed_at": a.armed_at, "armed_price": a.armed_price, "line_at_arm": a.line_at_arm,
        "fired_at": a.fired_at, "fired_price": a.fired_price, "line_at_fire": a.line_at_fire,
    }


def list_for(session: Session, code: str) -> list[dict]:
    rows = session.execute(select(MaAlert).where(MaAlert.code == code).order_by(MaAlert.id)).scalars()
    return [out(r) for r in rows]


def arm(session: Session, code: str, kind: str, period: int, last_price: float,
        prev_close: float | None = None) -> dict:
    """Arm (or re-arm) the bell on one average. Caller commits."""
    if kind not in KINDS:
        raise ValueError("kind must be ema or sma")
    closes = session_closes(_closes_before_today(session, code, ny_today()), last_price, prev_close)
    lv = line_value(closes, kind, period, last_price)
    if lv is None:
        raise ValueError(f"not enough daily history for the {period} {kind.upper()}: open the chart first")
    row = session.execute(
        select(MaAlert).where(MaAlert.code == code, MaAlert.kind == kind, MaAlert.period == period)
    ).scalar_one_or_none() or MaAlert(code=code, kind=kind, period=period)
    row.dir = "above" if last_price < lv else "below"
    row.armed_at, row.armed_price, row.line_at_arm = _now(), last_price, round(lv, 4)
    row.fired_at = row.fired_price = row.line_at_fire = None
    session.add(row)
    session.flush()
    return out(row)


def crossed(direction: str, price: float, line: float) -> bool:
    return price >= line if direction == "above" else price <= line


def run_once(client, session_factory) -> int:
    """Check every armed average against the live quote. Returns how many fired."""
    with session_factory() as s:
        armed = list(s.execute(select(MaAlert).where(MaAlert.fired_at.is_(None))).scalars())
        if not armed:
            return 0
        day = ny_today()
        closes = {code: _closes_before_today(s, code, day) for code in {a.code for a in armed}}
        todo = [(a.id, a.code, a.kind, a.period, a.dir) for a in armed]
    quotes = client.quotes(sorted(closes))  # network: no session open
    fired = []
    for aid, code, kind, period, direction in todo:
        q = quotes.get(code) or {}
        price = q.get("last_price") or q.get("cur_price")
        if not price:
            continue
        prior = session_closes(closes[code], float(price), prev_close_of(q))
        lv = line_value(prior, kind, period, float(price))
        if lv is not None and crossed(direction, float(price), lv):
            fired.append((aid, float(price), lv))
    if not fired:
        return 0
    with session_factory() as s:
        for aid, price, lv in fired:
            r = s.get(MaAlert, aid)
            if r is None or r.fired_at:
                continue
            r.fired_at, r.fired_price, r.line_at_fire = _now(), price, round(lv, 4)
        s.commit()
    log.info("MA alert(s) fired: %s", ", ".join(f"#{a}" for a, _, _ in fired))
    return len(fired)
