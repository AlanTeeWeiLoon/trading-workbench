"""Monthly newsletter sources — e.g. the course author's QMI Newsletter.

The app has NO email access of its own. The user saves the monthly PDF and the
assistant reads it and POSTs the extraction here. This router only stores and
serves it — no network calls, no moomoo import (per the firewall).

Deliberately separate from `video_insight.py` / `discord.py`: this source is
NOT part of Cross-source consensus (see `insight.py`'s `_consensus` inputs) —
a monthly portfolio letter isn't the same signal as two fast sources agreeing
within days, so it simply never feeds that computation.
"""
import json
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from sqlalchemy import delete, select

from ..db.database import SessionLocal
from ..db.models import NewsletterNote
from ..schemas import NewsletterNoteIn, NewsletterNoteOut, NewsletterNotePatch, NewsletterPosition

router = APIRouter()


def _positions(raw: str | None) -> list[NewsletterPosition]:
    if not raw:
        return []
    try:
        return [NewsletterPosition.model_validate(p) for p in json.loads(raw)]
    except Exception:
        return []


def _to_out(row: NewsletterNote) -> NewsletterNoteOut:
    return NewsletterNoteOut(
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        source=row.source,
        period=row.period,
        published=row.published,
        title=row.title,
        summary=row.summary,
        portfolio_ytd_pct=row.portfolio_ytd_pct,
        positions=_positions(row.positions_json),
        watchlist=_positions(row.watchlist_json),
    )


@router.get("/newsletters", response_model=list[NewsletterNoteOut])
def list_notes() -> list[NewsletterNoteOut]:
    with SessionLocal() as session:
        rows = (
            session.execute(select(NewsletterNote).order_by(NewsletterNote.period.desc()))
            .scalars()
            .all()
        )
        return [_to_out(r) for r in rows]


@router.post("/newsletters", response_model=NewsletterNoteOut)
def upsert(req: NewsletterNoteIn) -> NewsletterNoteOut:
    """Create or update by (source, period) — re-posting the same month
    refreshes it without piling up duplicates."""
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        row = session.execute(
            select(NewsletterNote).where(
                NewsletterNote.source == req.source, NewsletterNote.period == req.period
            )
        ).scalar_one_or_none()
        if row is None:
            row = NewsletterNote(created_at=now, source=req.source, period=req.period)
            session.add(row)
        row.updated_at = now
        row.published = req.published
        row.title = req.title
        row.summary = req.summary
        row.portfolio_ytd_pct = req.portfolio_ytd_pct
        row.positions_json = json.dumps([p.model_dump() for p in req.positions])
        row.watchlist_json = json.dumps([p.model_dump() for p in req.watchlist])
        session.commit()
        return _to_out(row)


@router.patch("/newsletters/{nid}", response_model=NewsletterNoteOut)
def patch(nid: int, body: NewsletterNotePatch) -> NewsletterNoteOut:
    with SessionLocal() as session:
        row = session.get(NewsletterNote, nid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.title is not None:
            row.title = body.title
        if body.summary is not None:
            row.summary = body.summary
        if body.portfolio_ytd_pct is not None:
            row.portfolio_ytd_pct = body.portfolio_ytd_pct
        if body.positions is not None:
            row.positions_json = json.dumps([p.model_dump() for p in body.positions])
        if body.watchlist is not None:
            row.watchlist_json = json.dumps([p.model_dump() for p in body.watchlist])
        row.updated_at = datetime.now(timezone.utc).isoformat()
        session.commit()
        return _to_out(row)


@router.delete("/newsletters/{nid}")
def remove(nid: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(NewsletterNote).where(NewsletterNote.id == nid))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
    return {"ok": True}
