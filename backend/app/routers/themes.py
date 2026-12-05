"""Themes & concepts: moomoo's concept plates as a browsable catalogue and a
per-theme member board (services/themes_service.py)."""
from fastapi import APIRouter, HTTPException, Query, Request

from ..db.database import SessionLocal
from ..moomoo_client import MoomooError
from ..routers.market import CODE_PATTERN
from ..schemas import (
    ThemeDetail,
    ThemeExposure,
    ThemeMomentum,
    ThemeNewsItem,
    ThemePeer,
    ThemeTag,
    ThemeWhyStatus,
)
from ..services import theme_why_service, themes_service

router = APIRouter()

PLATE = r"^US\.[A-Z0-9]+$"


@router.get("/themes", response_model=list[ThemeTag])
def themes(request: Request) -> list[ThemeTag]:
    """Every US theme and basket, A–Z, with member counts known so far."""
    try:
        return [ThemeTag(**t) for t in themes_service.catalogue(request.app.state.client)]
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"theme list failed: {exc}")


@router.get("/themes/momentum", response_model=list[ThemeMomentum])
def momentum(request: Request) -> list[ThemeMomentum]:
    """Every theme's move today (and over the week, from saved daily levels),
    breadth and leader; hottest first."""
    try:
        with SessionLocal() as s:
            return [ThemeMomentum(**t) for t in themes_service.momentum(request.app.state.client, s)]
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"theme heat map failed: {exc}")


@router.get("/themes/exposure", response_model=ThemeExposure)
def exposure(request: Request, account: str = Query(default="paper", pattern="^(paper|real)$")) -> ThemeExposure:
    """How much of the account's stock value sits in each theme."""
    try:
        return ThemeExposure(**themes_service.exposure(request.app.state.client, account))
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"positions failed: {exc}")


@router.get("/themes/peers", response_model=list[ThemePeer])
def peers(request: Request, code: str = Query(pattern=CODE_PATTERN)) -> list[ThemePeer]:
    """The stocks sharing the most themes with this one."""
    return [ThemePeer(**p) for p in themes_service.peers(request.app.state.client, code)]


@router.get("/themes/why", response_model=ThemeWhyStatus)
def why_status(code: str = Query(pattern=CODE_PATTERN)) -> ThemeWhyStatus:
    """The saved AI explanations of a stock's themes, and whether one is running."""
    return ThemeWhyStatus(**theme_why_service.status(code))


@router.post("/themes/why", response_model=ThemeWhyStatus)
def why_start(request: Request, code: str = Query(pattern=CODE_PATTERN)) -> ThemeWhyStatus:
    """Explain (or re-explain) every theme of a stock — one Claude call on the
    user's subscription, in the background; poll GET for the result."""
    try:
        theme_why_service.start(request.app.state.client, code)
    except theme_why_service.WhyError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)
    return ThemeWhyStatus(**theme_why_service.status(code))


@router.get("/themes/news", response_model=list[ThemeNewsItem])
def news(
    request: Request,
    code: str = Query(pattern=CODE_PATTERN),
    theme: str = Query(min_length=2, max_length=80),
    name: str | None = Query(default=None, max_length=120),
) -> list[ThemeNewsItem]:
    """Latest headlines for the stock within one theme."""
    try:
        return [ThemeNewsItem(**n) for n in theme_why_service.theme_news(request.app.state.client, code, theme, name)]
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"news search failed: {exc}")


@router.get("/themes/{plate_code}", response_model=ThemeDetail)
def theme(
    request: Request,
    plate_code: str,
    name: str | None = Query(default=None, max_length=120),
) -> ThemeDetail:
    """One theme's members priced live, with Fair Value where covered."""
    import re

    if not re.match(PLATE, plate_code):
        raise HTTPException(status_code=422, detail="bad plate code")
    try:
        with SessionLocal() as s:
            return ThemeDetail(**themes_service.detail(request.app.state.client, s, plate_code, name))
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"theme fetch failed: {exc}")
