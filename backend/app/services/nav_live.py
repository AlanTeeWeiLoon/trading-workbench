"""Menu badges that need moomoo data (services/nav_badges.py is the pure-SQLite
rest): your stocks reporting earnings this week, and big movers on your
watchlist today.

Both stay cheap enough to poll every minute:
  earnings   one calendar call per week window, scoped server-side to your
             watchlist + position lists, already cached 6 h (and persisted)
  watchlist  the watchlist snapshot already in memory (never a cold ~40 s
             fetch), then a quote snapshot - per-code cached, and snapshots
             don't touch the 300-stock history quota

Their tokens are SETS: "<period>:<code,code,...>". The badge counts the codes
not in the token you saw last for the same period, so opening the page clears
it and only a NEW name brings it back; a new week / trading day starts over.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from ..moomoo_client import MoomooClient

log = logging.getLogger("nav_live")

_NY = ZoneInfo("America/New_York")
MOVER_PCT = 5.0  # |day change| that counts as a big move


def _set_badge(period: str, codes: list[str], since: str | None) -> dict:
    codes = sorted(set(codes))
    latest = f"{period}:{','.join(codes)}" if codes else None
    if since is None:  # never seen: start from now, no badge
        return {"latest": latest, "count": 0}
    seen_period, _, seen = since.partition(":")
    old = set(seen.split(",")) if seen_period == period and seen else set()
    return {"latest": latest, "count": sum(c not in old for c in codes)}


def earnings_badge(client: MoomooClient, since: str | None) -> dict:
    """Your watchlist / position names reporting from today to Sunday (NY
    date), not reported yet."""
    from .earnings_service import _row_item

    today = datetime.now(_NY).date()
    monday = today - timedelta(days=today.weekday())
    sunday = monday + timedelta(days=6)
    rows = client.earnings_calendar_range(monday.isoformat(), sunday.isoformat(), list_types=["WATCHLIST", "POSITION"])
    codes = []
    for r in rows:
        it = _row_item(r, set(), set())
        if it and not it["released"] and (it["date"] or "") >= today.isoformat():
            codes.append(it["code"])
    return _set_badge(monday.isoformat(), codes, since)


def movers_badge(client: MoomooClient, since: str | None) -> dict:
    """Watchlist names up or down MOVER_PCT% or more on the day."""
    groups = client.watchlists_cached()
    if not groups:
        return {"latest": None, "count": 0}
    codes = list(dict.fromkeys(it["code"] for g in groups for it in g.get("items", []) if it.get("code")))
    quotes = client.quotes(codes)
    movers = []
    for c, q in quotes.items():
        try:
            last, prev = float(q.get("last_price") or 0), float(q.get("prev_close_price") or 0)
        except (TypeError, ValueError):
            continue
        if last and prev and abs(last / prev - 1) * 100 >= MOVER_PCT:
            movers.append(c)
    return _set_badge(datetime.now(_NY).date().isoformat(), movers, since)
