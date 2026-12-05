"""Lessons — assistant-authored educational breakdowns of concept/framework
videos (e.g. Course Author), rendered on the Learn page.

The app has NO YouTube access. The assistant fetches the public captions with
its own tooling, writes a rich structured breakdown, and POSTs it here. This
router only stores and serves it — no network calls, no moomoo import (per the
firewall). Deliberately NOT part of Cross-source consensus: an evergreen lesson
is knowledge, not a same-week trade signal.
"""
import base64
import binascii
import json
import re
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select

from ..config import settings
from ..db.database import SessionLocal
from ..db.models import Lesson
from ..schemas import LessonContent, LessonIn, LessonOut, LessonPatch
from ..services.emailer import send_pdf

router = APIRouter()


def _content(raw: str | None) -> LessonContent:
    if not raw:
        return LessonContent()
    try:
        return LessonContent.model_validate(json.loads(raw))
    except Exception:
        return LessonContent()


def _to_out(row: Lesson) -> LessonOut:
    return LessonOut(
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        channel=row.channel,
        source=row.source,
        video_id=row.video_id,
        url=row.url,
        title=row.title,
        published=row.published,
        duration=row.duration,
        thumbnail=row.thumbnail,
        content=_content(row.content_json),
    )


# what a list card needs from `content`; the rest comes with /lessons/{id}
_BRIEF_KEYS = ("tags", "category", "course", "order", "featured")


@router.get("/lessons", response_model=list[LessonOut])
def list_lessons(brief: bool = False) -> list[LessonOut]:
    """Newest first — published date if known, else insertion order.
    `brief=1` keeps only the card fields of `content` (titles, category,
    course...): ~5% of the full list, for pages that don't search inside it."""
    with SessionLocal() as session:
        rows = (
            session.execute(
                select(Lesson).order_by(
                    Lesson.published.is_(None), Lesson.published.desc(), Lesson.id.desc()
                )
            )
            .scalars()
            .all()
        )
        out = [_to_out(r) for r in rows]
    if brief:
        out = [o.model_copy(update={"content": LessonContent(**o.content.model_dump(include=set(_BRIEF_KEYS)))}) for o in out]
    return out


@router.get("/lessons/email_status")
def email_status() -> dict:
    """Whether the 'Email PDF to me' button should show, and where it'd send.
    Declared before /lessons/{lesson_id} so the static path wins the match."""
    return {"email_ready": settings.email_ready, "to": settings.email_to}


@router.get("/lessons/{lesson_id}", response_model=LessonOut)
def get_lesson(lesson_id: int) -> LessonOut:
    with SessionLocal() as session:
        row = session.get(Lesson, lesson_id)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        return _to_out(row)


@router.post("/lessons", response_model=LessonOut)
def upsert(req: LessonIn) -> LessonOut:
    """Create or update by `video_id` — re-posting the same video refreshes it
    without piling up duplicates."""
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        row = session.execute(
            select(Lesson).where(Lesson.video_id == req.video_id)
        ).scalar_one_or_none()
        if row is None:
            row = Lesson(created_at=now, video_id=req.video_id)
            session.add(row)
        row.updated_at = now
        row.channel = req.channel
        row.source = req.source
        row.url = req.url
        row.title = req.title
        row.published = req.published
        row.duration = req.duration
        row.thumbnail = req.thumbnail
        row.tldr = req.content.tldr
        if req.transcript is not None:
            row.transcript = req.transcript
        row.content_json = json.dumps(req.content.model_dump())
        session.commit()
        return _to_out(row)


@router.patch("/lessons/{lesson_id}", response_model=LessonOut)
def patch(lesson_id: int, body: LessonPatch) -> LessonOut:
    with SessionLocal() as session:
        row = session.get(Lesson, lesson_id)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.title is not None:
            row.title = body.title
        if body.published is not None:
            row.published = body.published
        if body.content is not None:
            row.tldr = body.content.tldr
            row.content_json = json.dumps(body.content.model_dump())
        row.updated_at = datetime.now(timezone.utc).isoformat()
        session.commit()
        return _to_out(row)


class EmailLessonIn(BaseModel):
    pdf_base64: str          # the browser-rendered PDF (base64, no data: prefix)
    filename: str | None = None


@router.post("/lessons/{lesson_id}/email")
def email_lesson(lesson_id: int, body: EmailLessonIn) -> dict:
    """Email the client-rendered PDF of a lesson to the configured address.

    The PDF is produced in the browser (so it captures the live charts/diagrams)
    and uploaded here; this endpoint only attaches and sends it."""
    if not settings.email_ready:
        raise HTTPException(status_code=503, detail="Email is not configured. Set SMTP_* in backend/.env.")
    with SessionLocal() as session:
        row = session.get(Lesson, lesson_id)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        title = row.title
        source = row.source

    try:
        pdf = base64.b64decode(body.pdf_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="pdf_base64 is not valid base64")
    if not pdf.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="uploaded data is not a PDF")

    safe = re.sub(r"[^\w\-]+", "_", title).strip("_")[:60] or f"lesson-{lesson_id}"
    filename = body.filename or f"{safe}.pdf"
    subject = f"Learn · {title}"
    text = (
        f"Your lesson breakdown is attached.\n\n"
        f"{title}\n{source}\n\n"
        f"— sent from your moomoo dashboard's Learn page."
    )
    try:
        send_pdf(subject, text, filename, pdf)
    except Exception as exc:  # smtplib raises a variety of socket/auth errors
        raise HTTPException(status_code=502, detail=f"Email failed: {exc}")
    return {"ok": True, "to": settings.email_to}


@router.delete("/lessons/{lesson_id}")
def remove(lesson_id: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(Lesson).where(Lesson.id == lesson_id))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
    return {"ok": True}
