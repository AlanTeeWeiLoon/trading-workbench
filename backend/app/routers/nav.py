"""Menu badges for the sidebar / phone tab bar. See services/nav_badges.py
(pure SQLite) and services/nav_live.py (the two that read moomoo)."""
import logging

from fastapi import APIRouter, Request

from ..db.database import SessionLocal
from ..services import nav_badges, nav_live

router = APIRouter()
log = logging.getLogger("nav")

LIVE = {"earnings": nav_live.earnings_badge, "watchlist": nav_live.movers_badge}


@router.get("/nav/badges")
def nav_badges_view(request: Request) -> dict:
    """Per module: `latest` token and the count newer than the `?<module>=`
    token the client saw last (0 when none is given)."""
    q = request.query_params
    with SessionLocal() as s:
        out = nav_badges.badges(s, {m: q.get(m) for m in nav_badges.MODULES})
    # moomoo reads after the session is closed: never hold a DB session across a
    # network call. A failure only drops that one badge.
    client = request.app.state.client
    for key, fn in LIVE.items():
        try:
            out[key] = fn(client, q.get(key))  # "" = seen, nothing yet: count all
        except Exception as exc:  # noqa: BLE001 - a badge is a hint, never an error
            log.info("nav badge %s: %s", key, exc)
    return out
