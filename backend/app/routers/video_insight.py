"""YouTube video insights — assistant-written summaries of finance videos.

The app has NO YouTube access. The assistant fetches a video's public
auto-captions with its own tooling, writes the summary (kept in the video's own
language) plus structured trade plans (support / resistance / entry levels per
ticker), and POSTs them here. This router only stores and serves them — it makes
no network calls and (per the firewall) never imports the moomoo SDK.
"""
import json
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import delete, select

from ..db.database import SessionLocal
from ..db.models import VideoNote
from ..schemas import VideoNoteIn, VideoNoteOut, VideoNotePatch, VideoPlan

router = APIRouter()


def _plans(row: VideoNote) -> list[VideoPlan]:
    if not row.plans_json:
        return []
    try:
        return [VideoPlan.model_validate(p) for p in json.loads(row.plans_json)]
    except Exception:
        return []


def _to_out(row: VideoNote, full: bool = True) -> VideoNoteOut:
    plans = _plans(row)
    thumbnail = (
        f"https://i.ytimg.com/vi/{row.video_id}/hqdefault.jpg"
        if row.source == "youtube"
        else None
    )
    return VideoNoteOut(
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        source=row.source,
        channel=row.channel,
        video_id=row.video_id,
        url=row.url,
        title=row.title,
        published=row.published,
        thumbnail=thumbnail,
        summary=row.summary,
        transcript=row.transcript if full else None,
        has_transcript=bool(row.transcript),
        plans=plans,
        tickers=list(dict.fromkeys(p.code for p in plans)),
    )


@router.get("/video_notes/{nid}/transcript")
def note_transcript(nid: int) -> dict:
    """One note's transcript, read when the Insight card's Transcript opens."""
    with SessionLocal() as session:
        row = session.get(VideoNote, nid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        return {"id": nid, "transcript": row.transcript}


@router.get("/video_notes", response_model=list[VideoNoteOut])
def list_notes(full: bool = Query(False, description="include each transcript (large)")) -> list[VideoNoteOut]:
    with SessionLocal() as session:
        rows = (
            session.execute(
                select(VideoNote).order_by(
                    VideoNote.published.desc(), VideoNote.id.desc()
                )
            )
            .scalars()
            .all()
        )
        return [_to_out(r, full) for r in rows]


@router.post("/video_notes/check")
def check_new_videos() -> dict:
    """Detect new uploads on the followed channels now (metadata-only stubs).
    Returns the titles added — the assistant summarizes them on request."""
    from ..services.video_watch import check_new

    return {"added": check_new(force=True)}


@router.post("/video_notes", response_model=VideoNoteOut)
def upsert(req: VideoNoteIn) -> VideoNoteOut:
    """Create or update by video_id — re-summarizing the same video refreshes it
    without piling up duplicates."""
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        row = session.execute(
            select(VideoNote).where(VideoNote.video_id == req.video_id)
        ).scalar_one_or_none()
        if row is None:
            row = VideoNote(created_at=now, video_id=req.video_id, url=req.url, title=req.title)
            session.add(row)
        row.updated_at = now
        row.url = req.url
        row.title = req.title
        if req.source is not None:
            row.source = req.source
        if req.channel is not None:
            row.channel = req.channel
        if req.published is not None:
            row.published = req.published
        if req.transcript is not None:
            row.transcript = req.transcript
        if req.summary is not None:
            row.summary = req.summary
        if req.plans:
            row.plans_json = json.dumps([p.model_dump() for p in req.plans])
        session.commit()
        return _to_out(row)


@router.patch("/video_notes/{nid}", response_model=VideoNoteOut)
def patch(nid: int, body: VideoNotePatch) -> VideoNoteOut:
    with SessionLocal() as session:
        row = session.get(VideoNote, nid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.title is not None:
            row.title = body.title
        if body.published is not None:
            row.published = body.published
        if body.summary is not None:
            row.summary = body.summary
        if body.plans is not None:
            row.plans_json = json.dumps([p.model_dump() for p in body.plans])
        row.updated_at = datetime.now(timezone.utc).isoformat()
        session.commit()
        return _to_out(row)


@router.delete("/video_notes/{nid}")
def remove(nid: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(VideoNote).where(VideoNote.id == nid))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
    return {"ok": True}
