from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..moomoo_client import MoomooError
from ..schemas import WatchlistEdit, WatchlistGroup

router = APIRouter()


@router.get("/watchlists", response_model=list[WatchlistGroup])
def watchlists(request: Request, refresh: bool = False) -> list[WatchlistGroup]:
    """Every custom group's tickers (10-min cache). `refresh` re-reads moomoo:
    lists created / renamed / deleted in the moomoo app show up at once."""
    try:
        return request.app.state.client.watchlists(force=refresh)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.post("/watchlists/add", response_model=list[WatchlistGroup])
def watchlist_add(body: WatchlistEdit, request: Request) -> list[WatchlistGroup]:
    """Add a ticker to a moomoo custom watchlist group (syncs to your moomoo
    apps — watchlists are user-level, not a paper/real trade)."""
    try:
        return request.app.state.client.modify_watchlist(body.group, "ADD", body.code)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.post("/watchlists/remove", response_model=list[WatchlistGroup])
def watchlist_remove(body: WatchlistEdit, request: Request) -> list[WatchlistGroup]:
    """Remove a ticker from a moomoo custom watchlist group."""
    try:
        return request.app.state.client.modify_watchlist(body.group, "DEL", body.code)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.get("/watchlists/health")
def watchlist_health(request: Request) -> dict:
    """Watchlist Health: every stock checked against the five-stage funnel
    rules (held, duplicate, old list, no alert, stale, stage fit, over cap).
    Cached / local data only (services/watchlist_health.py)."""
    from ..services import watchlist_health

    try:
        return watchlist_health.build(request.app.state.client)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.get("/watchlists/inbox_suggestions")
def inbox_suggestions(request: Request) -> dict:
    """Stocks worth a look today, not on any watchlist or held, with the
    reasons (services/inbox_suggest.py). Returns the stored list at once and
    starts a background rebuild when it is from an earlier day or 4 h old."""
    from ..db.database import SessionLocal
    from ..services import inbox_suggest

    client = request.app.state.client
    on_lists: set[str] = set()
    try:
        for g in client.watchlists():  # 10-min cache
            on_lists |= {i["code"] for i in g.get("items") or []}
    except MoomooError:
        pass
    with SessionLocal() as s:
        data = inbox_suggest.stored(s) or {}
        items = inbox_suggest.visible(s, on_lists)
    if inbox_suggest.is_stale(data):
        inbox_suggest.rebuild_async(client)
    return {
        "items": items, "built_at": data.get("built_at"), "day": data.get("day"),
        "counts": data.get("counts", {}), "building": inbox_suggest.building(),
    }


class InboxDismiss(BaseModel):
    code: str


@router.post("/watchlists/inbox_suggestions/dismiss", status_code=204)
def inbox_dismiss(body: InboxDismiss) -> None:
    """Hide one suggestion for 30 days."""
    from ..services import inbox_suggest

    inbox_suggest.dismiss(body.code)


@router.post("/watchlists/inbox_suggestions/refresh")
def inbox_refresh(request: Request) -> dict:
    """Rebuild the list now (background, ~30 s)."""
    from ..services import inbox_suggest

    return {"started": inbox_suggest.rebuild_async(request.app.state.client)}


class WatchlistMove(BaseModel):
    code: str
    from_group: str | None = None  # None = add only
    to_group: str | None = None  # None = remove only


@router.post("/watchlists/move", response_model=list[WatchlistGroup])
def watchlist_move(body: WatchlistMove, request: Request) -> list[WatchlistGroup]:
    """Move one ticker between moomoo lists (add to the new one FIRST, so a
    failure never loses it), or remove it (`to_group` empty)."""
    client = request.app.state.client
    if not body.from_group and not body.to_group:
        raise HTTPException(status_code=422, detail="from_group or to_group is required")
    try:
        out = None
        if body.to_group:
            out = client.modify_watchlist(body.to_group, "ADD", body.code)
        if body.from_group and body.from_group != body.to_group:
            out = client.modify_watchlist(body.from_group, "DEL", body.code)
        return out or []
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.post("/watchlists/refresh", response_model=list[WatchlistGroup])
def watchlist_refresh(request: Request) -> list[WatchlistGroup]:
    """Re-read every list from moomoo now (~3.5 s a list, so a POST: page GETs
    give up at 20 s). For lists created, renamed or deleted in the moomoo app."""
    try:
        return request.app.state.client.watchlists(force=True)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
