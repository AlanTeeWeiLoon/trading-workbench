"""Alerts on a drawn TREND line (horizontal lines use moomoo's own price alerts).

A trend line's price changes every bar, which a moomoo price alert can't
follow, so the app checks it itself: every alert-watch pass (5 min) each armed
line is projected to today's bar and compared with the live quote.

  projection  the chart draws a line straight in BAR INDEX (one slot per
              trading day), so it's projected the same way: the ticker's saved
              daily bars give the index of each date, and days after the last
              saved bar count as weekdays
  arming      remembers which side price is on, so it fires on the CROSS:
              price below the line -> fires at or above it, and vice versa
  firing      once-only, like a moomoo ONCE alert: the line disarms and keeps
              when and at what price it fired. The Stock Activity feed shows it
              as an alert, so What's New, the Activity reminder and phone push
              all pick it up with no extra wiring.

State lives in the drawing's `extra_json` ({"alert": {...}}). Quotes are read
with no DB session open.
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import Candle, ChartDrawing

log = logging.getLogger("trendline-alerts")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def extra(row: ChartDrawing) -> dict:
    try:
        return json.loads(row.extra_json) if row.extra_json else {}
    except ValueError:
        return {}


def alert_of(row: ChartDrawing) -> dict | None:
    a = extra(row).get("alert")
    return a if isinstance(a, dict) else None


def _weekdays_between(a: date, b: date) -> int:
    """Weekdays after `a` up to and including `b` (b > a)."""
    n, d = 0, a
    while d < b:
        d += timedelta(days=1)
        if d.weekday() < 5:
            n += 1
    return n


def bar_index(day: str, dates: list[str]) -> float:
    """The bar slot of a 'YYYY-MM-DD' among the saved daily bar dates (sorted).
    Past the last bar it counts weekdays; before the first, weekdays back."""
    import bisect

    if not dates:
        return float(_weekdays_between(date(2000, 1, 3), date.fromisoformat(day)))
    i = bisect.bisect_left(dates, day)
    if i < len(dates) and dates[i] == day:
        return float(i)
    if i >= len(dates):
        return len(dates) - 1 + _weekdays_between(date.fromisoformat(dates[-1]), date.fromisoformat(day))
    if i == 0:
        return -float(_weekdays_between(date.fromisoformat(day), date.fromisoformat(dates[0])))
    return i - 0.5  # a non-trading day between two bars


def line_price(row: ChartDrawing, dates: list[str], day: str) -> float | None:
    """The trend line's price on `day`, extended straight past either end."""
    if row.kind != "trendline" or not row.date1 or not row.date2 or row.price2 is None:
        return None
    x1, x2 = bar_index(row.date1[:10], dates), bar_index(row.date2[:10], dates)
    if x1 == x2:
        return None
    x = bar_index(day, dates)
    return row.price + (row.price2 - row.price) * (x - x1) / (x2 - x1)


def daily_dates(session: Session, code: str) -> list[str]:
    rows = session.execute(
        select(Candle.time_key).where(Candle.code == code, Candle.period == "K_DAY").order_by(Candle.time_key)
    ).scalars()
    return [t[:10] for t in rows]


def ny_today() -> str:
    from zoneinfo import ZoneInfo

    return datetime.now(ZoneInfo("America/New_York")).date().isoformat()


def arm(session: Session, row: ChartDrawing, last_price: float) -> dict:
    """Arm the line on the side opposite to where price is now. Caller commits."""
    lp = line_price(row, daily_dates(session, row.code), ny_today())
    if lp is None:
        raise ValueError("not a trend line")
    a = {"dir": "above" if last_price < lp else "below", "armed_at": _now(), "armed_price": last_price,
         "line_at_arm": round(lp, 4)}
    _set_alert(row, a)
    return a


def disarm(row: ChartDrawing) -> None:
    _set_alert(row, None)


def _set_alert(row: ChartDrawing, a: dict | None) -> None:
    e = extra(row)
    if a is None:
        e.pop("alert", None)
    else:
        e["alert"] = a
    row.extra_json = json.dumps(e) if e else None
    row.updated_at = _now()


def crossed(a: dict, price: float, line: float) -> bool:
    return price >= line if a.get("dir") == "above" else price <= line


def run_once(client, session_factory) -> int:
    """Check every armed trend line against the live quote. Returns how many fired."""
    with session_factory() as s:
        armed = [r for r in s.execute(select(ChartDrawing).where(ChartDrawing.kind == "trendline")).scalars()
                 if (alert_of(r) or {}).get("dir") and not (alert_of(r) or {}).get("fired_at")]
        if not armed:
            return 0
        day = ny_today()
        lines = {}
        for r in armed:
            lp = line_price(r, daily_dates(s, r.code), day)
            if lp is not None:
                lines[r.id] = (r.code, lp, alert_of(r))
    codes = sorted({c for c, _, _ in lines.values()})
    if not codes:
        return 0
    quotes = client.quotes(codes)  # network: no session open
    fired = []
    for did, (code, lp, a) in lines.items():
        q = quotes.get(code) or {}
        price = q.get("last_price") or q.get("cur_price")
        if price and crossed(a, float(price), lp):
            fired.append((did, float(price), lp))
    if not fired:
        return 0
    with session_factory() as s:
        for did, price, lp in fired:
            r = s.get(ChartDrawing, did)
            a = alert_of(r) if r else None
            if not a or a.get("fired_at"):
                continue
            a.update(fired_at=_now(), fired_price=price, line_at_fire=round(lp, 4))
            _set_alert(r, a)
        s.commit()
    log.info("trend-line alert(s) fired: %s", ", ".join(f"#{d}" for d, _, _ in fired))
    return len(fired)
