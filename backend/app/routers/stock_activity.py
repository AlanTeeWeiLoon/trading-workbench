"""The stock page's 🔔: everything new about one ticker (services/stock_activity.py)."""
from fastapi import APIRouter, Path, Query
from pydantic import BaseModel, Field

from ..db.database import SessionLocal, with_write_retry
from ..services import stock_activity as A

router = APIRouter()
CODE = r"^[A-Z]{2}\.[A-Z0-9.\-]{1,12}$"


class ActivityBatch(BaseModel):
    codes: list[str] = Field(default_factory=list, max_length=400)
    days: int = Field(default=7, ge=1, le=90)
    kinds: list[str] | None = None
    limit: int = Field(default=60, ge=1, le=500)


class SeenMany(BaseModel):
    codes: list[str] = Field(default_factory=list, max_length=400)


@router.post("/stock_activity/batch")
def stock_activity_batch(body: ActivityBatch) -> dict:
    """The feed across many tickers (your watchlist + holdings): merged items
    newest first and an unread count per ticker. Saved data only. POST for the
    long code list."""
    with SessionLocal() as s:
        return A.batch(s, body.codes, body.days, body.kinds, body.limit)


@router.post("/stock_activity/seen_many")
def stock_activity_seen_many(body: SeenMany) -> dict:
    """Mark these tickers read (What's New's Mark All Read)."""
    def run():
        with SessionLocal() as s:
            return A.mark_seen_many(s, body.codes)
    return {"codes": len(body.codes), "seen_at": with_write_retry(run)}


@router.get("/stock_activity/{code}")
def stock_activity(code: str = Path(pattern=CODE), days: int = Query(default=30, ge=1, le=365)) -> dict:
    """The feed, newest first, plus when you last marked it read. Saved data
    only — no moomoo calls."""
    with SessionLocal() as s:
        items = A.feed(s, code, days)
        seen = A.seen_map(s).get(code)
        upcoming = A.upcoming(s, code)
    return {"code": code, "days": days, "seen_at": seen, "items": items, "upcoming": upcoming}


@router.post("/stock_activity/{code}/seen")
def stock_activity_seen(code: str = Path(pattern=CODE)) -> dict:
    """Mark everything up to now as read (shared by the phone and the PC)."""
    def run():
        with SessionLocal() as s:
            return A.mark_seen(s, code)
    return {"code": code, "seen_at": with_write_retry(run)}
