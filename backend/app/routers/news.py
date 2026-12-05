"""Popular financial news (moomoo Qot_GetSearchNews), refreshed ~every 12h.

Read-only market data; no order path. The list is cached in `news_items` and the
background loop (main.py) keeps it fresh — the manual /news/refresh is for an
on-demand pull.
"""
import logging

from fastapi import APIRouter, HTTPException, Query, Request

from ..db.database import SessionLocal
from ..db.models import NewsItem
from ..schemas import NewsItemOut, NewsPatch
from ..services.news_service import _row_out, recent_news, refresh_news, stock_news

log = logging.getLogger("news")
router = APIRouter()


@router.get("/news", response_model=list[NewsItemOut])
def list_news(limit: int = Query(40, ge=1, le=100)) -> list[NewsItemOut]:
    return recent_news(limit)


@router.post("/news/refresh", response_model=list[NewsItemOut])
def refresh(request: Request) -> list[NewsItemOut]:
    """Pull fresh headlines now (the page's manual refresh)."""
    try:
        refresh_news(request.app.state.client)
    except Exception as exc:  # never 500 the page on a data hiccup
        log.warning("manual news refresh failed: %s", exc)
    return recent_news()


@router.get("/news/stock/{code}", response_model=list[NewsItemOut])
def stock(code: str, request: Request, limit: int = Query(12, ge=1, le=30), fetch: bool = True) -> list[NewsItemOut]:
    """Recent news about one ticker, for its detail page (best-effort live pull
    for the symbol, then the cached items tagged with it). `fetch=false` =
    saved news only, no moomoo search."""
    return stock_news(request.app.state.client, code, limit, fetch=fetch)


@router.get("/news/{nid}", response_model=NewsItemOut)
def one(nid: int) -> NewsItemOut:
    """One saved item by id: the News page's deep link (#/news/{id}) shows it
    even when it isn't among the popular feed (a stock's own headline)."""
    with SessionLocal() as session:
        row = session.get(NewsItem, nid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        return _row_out(row)


@router.patch("/news/{nid}", response_model=NewsItemOut)
def patch(nid: int, body: NewsPatch) -> NewsItemOut:
    """Attach (or clear) the assistant's analysis note for one item."""
    with SessionLocal() as session:
        row = session.get(NewsItem, nid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.analysis is not None:
            row.analysis = body.analysis or None
        session.commit()
    # return the refreshed list entry
    for it in recent_news(100):
        if it.id == nid:
            return it
    raise HTTPException(status_code=404, detail="not found after update")
