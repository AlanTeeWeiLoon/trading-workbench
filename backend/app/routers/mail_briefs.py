"""Mail Digest — a daily categorized read of trading/investing Gmail labels.

The app has NO Gmail access of its own. On request, the assistant reads the
relevant labels via its own tooling, classifies each thread, and POSTs a batch
here. This router only stores and serves it — no network calls, no moomoo
import (per the firewall).

This is a standalone module (its own sidebar page), not an Insight source —
it is never fed into Cross-source consensus.
"""
import json
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from sqlalchemy import delete, select

from ..db.database import SessionLocal
from ..db.models import MailBrief
from ..schemas import MailBriefIn, MailBriefOut, MailBriefPatch

router = APIRouter()


def _tickers(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        return list(json.loads(raw))
    except Exception:
        return []


def _to_out(row: MailBrief) -> MailBriefOut:
    return MailBriefOut(
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        gmail_thread_id=row.gmail_thread_id,
        label=row.label,
        category=row.category,
        received_at=row.received_at,
        sender=row.sender,
        subject=row.subject,
        headline=row.headline,
        summary=row.summary,
        tickers=_tickers(row.tickers_json),
        webinar_at=row.webinar_at,
        webinar_status=row.webinar_status,
        link=row.link,
        event_key=row.event_key,
        offer_kind=row.offer_kind,
        price=row.price,
        expires_at=row.expires_at,
    )


@router.get("/mail_briefs", response_model=list[MailBriefOut])
def list_briefs() -> list[MailBriefOut]:
    with SessionLocal() as session:
        rows = (
            session.execute(
                select(MailBrief).order_by(MailBrief.received_at.desc(), MailBrief.id.desc())
            )
            .scalars()
            .all()
        )
        return [_to_out(r) for r in rows]


@router.post("/mail_briefs", response_model=MailBriefOut)
def upsert(req: MailBriefIn) -> MailBriefOut:
    """Create or update by gmail_thread_id — re-classifying the same thread
    refreshes it without piling up duplicates."""
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        row = session.execute(
            select(MailBrief).where(MailBrief.gmail_thread_id == req.gmail_thread_id)
        ).scalar_one_or_none()
        if row is None:
            row = MailBrief(created_at=now, gmail_thread_id=req.gmail_thread_id)
            session.add(row)
        row.updated_at = now
        row.label = req.label
        row.category = req.category
        row.received_at = req.received_at
        row.sender = req.sender
        row.subject = req.subject
        row.headline = req.headline
        row.summary = req.summary
        row.tickers_json = json.dumps(req.tickers)
        row.webinar_at = req.webinar_at
        row.webinar_status = req.webinar_status
        row.link = req.link
        row.event_key = req.event_key
        row.offer_kind = req.offer_kind
        row.price = req.price
        row.expires_at = req.expires_at
        session.commit()
        return _to_out(row)


@router.patch("/mail_briefs/{mid}", response_model=MailBriefOut)
def patch(mid: int, body: MailBriefPatch) -> MailBriefOut:
    with SessionLocal() as session:
        row = session.get(MailBrief, mid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.category is not None:
            row.category = body.category
        if body.headline is not None:
            row.headline = body.headline
        if body.summary is not None:
            row.summary = body.summary
        if body.tickers is not None:
            row.tickers_json = json.dumps(body.tickers)
        if body.webinar_at is not None:
            row.webinar_at = body.webinar_at
        if body.webinar_status is not None:
            row.webinar_status = body.webinar_status
        if body.link is not None:
            row.link = body.link
        if body.event_key is not None:
            row.event_key = body.event_key
        if body.offer_kind is not None:
            row.offer_kind = body.offer_kind
        if body.price is not None:
            row.price = body.price
        if body.expires_at is not None:
            row.expires_at = body.expires_at
        row.updated_at = datetime.now(timezone.utc).isoformat()
        session.commit()
        return _to_out(row)


@router.delete("/mail_briefs/{mid}")
def remove(mid: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(MailBrief).where(MailBrief.id == mid))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
    return {"ok": True}
