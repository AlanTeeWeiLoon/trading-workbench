"""Notes — free-form capture from anywhere in the app.

A note is whatever the user wants to keep: a highlighted sentence from a news
story or an Insight summary, their own comment, pasted screenshots, and the
tickers it concerns. Every note remembers the page it came from so it can link
back. Pure SQLite + local image files; no moomoo SDK, no network calls.
"""
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy import delete, select

from ..config import settings
from ..db.database import SessionLocal
from ..db.models import Note
from ..schemas import NoteExportResult, NoteIn, NoteOut, NotePatch, NoteShareStatus
from ..services.media_store import drop_images, media_root, next_index, save_images
from ..services.note_export import export_notes

router = APIRouter()

_MEDIA_ROOT = "note_media"

# Uppercase tokens that look like tickers but aren't — same idea as the Discord
# extractor, trimmed to the words that actually show up in captured prose.
_NOT_TICKER = {
    "THE", "AND", "FOR", "YOU", "ARE", "BUY", "SELL", "USD", "CEO", "CFO", "IPO",
    "ATH", "EPS", "PE", "PT", "YOY", "QOQ", "ETF", "US", "UK", "EU", "AI", "GDP",
    "CPI", "FOMC", "FED", "SEC", "TA", "FA", "PM", "AM", "TP", "SL", "OK", "NO",
    "ALL", "OUT", "UP", "NEW", "NOW", "EST", "GMT", "USA", "NYSE", "OTC", "R",
}


def _detect_tickers(*texts: str | None) -> list[str]:
    """Best-effort symbols mentioned in the captured text — $TSLA first, then
    bare uppercase tokens. The user can edit the result."""
    blob = " ".join(t for t in texts if t)
    cash = [m.upper() for m in re.findall(r"\$([A-Za-z]{1,6})", blob)]
    upper = [m for m in re.findall(r"\b[A-Z]{2,5}\b", blob) if m not in _NOT_TICKER]
    return list(dict.fromkeys(cash + upper))[:8]


def _to_out(row: Note) -> NoteOut:
    names = json.loads(row.images_json) if row.images_json else []
    return NoteOut(
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        title=row.title,
        body=row.body or "",
        quote=row.quote,
        source_label=row.source_label,
        source_href=row.source_href,
        backtest_settings=row.backtest_settings,
        tickers=json.loads(row.tickers_json) if row.tickers_json else [],
        images=[f"/api/note_media/{row.id}/{n}" for n in names],
        color=row.color,  # type: ignore[arg-type]
        level=row.level or "normal",  # type: ignore[arg-type]
        pinned=row.pinned,
    )


@router.get("/notes", response_model=list[NoteOut])
def list_notes(
    q: str | None = Query(None, description="free-text search"),
    ticker: str | None = Query(None),
) -> list[NoteOut]:
    """Newest first, pinned notes always on top."""
    with SessionLocal() as session:
        rows = (
            session.execute(select(Note).order_by(Note.pinned.desc(), Note.id.desc()))
            .scalars()
            .all()
        )
        out = [_to_out(r) for r in rows]
    if ticker:
        want = ticker.upper()
        out = [n for n in out if want in n.tickers]
    if q:
        needle = q.lower()
        out = [
            n
            for n in out
            if needle in (n.title or "").lower()
            or needle in n.body.lower()
            or needle in (n.quote or "").lower()
            or any(needle in t.lower() for t in n.tickers)
        ]
    return out


@router.post("/notes", response_model=NoteOut)
def add(req: NoteIn) -> NoteOut:
    now = datetime.now(timezone.utc).isoformat()
    tickers = req.tickers or _detect_tickers(req.quote, req.title, req.body)
    with SessionLocal() as session:
        row = Note(
            created_at=now,
            updated_at=now,
            title=req.title,
            body=req.body,
            quote=req.quote,
            source_label=req.source_label,
            source_href=req.source_href,
            backtest_settings=(req.backtest_settings or "").strip() or None,
            tickers_json=json.dumps(tickers),
            color=req.color,
            level=req.level,
            pinned=req.pinned,
        )
        session.add(row)
        session.flush()  # assign row.id before saving images under it
        row.images_json = json.dumps(save_images(_MEDIA_ROOT, row.id, req.images))
        session.commit()
        return _to_out(row)


@router.patch("/notes/{nid}", response_model=NoteOut)
def patch(nid: int, body: NotePatch) -> NoteOut:
    with SessionLocal() as session:
        row = session.get(Note, nid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.title is not None:
            row.title = body.title or None
        if body.body is not None:
            row.body = body.body
        if body.quote is not None:
            row.quote = body.quote or None
        if body.tickers is not None:
            row.tickers_json = json.dumps(body.tickers)
        if body.color is not None:
            row.color = body.color
        if body.level is not None:
            row.level = body.level
        if body.pinned is not None:
            row.pinned = body.pinned
        # Present-but-null clears the module, so key on what the request sent
        # (fields_set) rather than "is not None" — a pin toggle omits these and
        # must leave the source untouched.
        sent = body.model_fields_set
        if "source_label" in sent:
            row.source_label = (body.source_label or "").strip().upper() or None
        if "source_href" in sent:
            row.source_href = body.source_href
        if "backtest_settings" in sent:
            row.backtest_settings = (body.backtest_settings or "").strip() or None
        if body.images is not None:
            # The client sends the images it wants to END UP with: already-saved
            # ones as their /api/ URLs, newly pasted ones as data URLs. So an
            # edit can drop one image without re-uploading the others.
            existing = json.loads(row.images_json) if row.images_json else []
            keep = {os.path.basename(u) for u in body.images if not u.startswith("data:")}
            kept = [n for n in existing if n in keep]
            folder = media_root(_MEDIA_ROOT) / str(row.id)
            for name in existing:  # delete the files the user removed
                if name not in keep:
                    (folder / name).unlink(missing_ok=True)
            fresh = [u for u in body.images if u.startswith("data:")]
            # Number new files past the existing ones so nothing is overwritten.
            added = save_images(_MEDIA_ROOT, row.id, fresh, start=next_index(existing))
            row.images_json = json.dumps(kept + added)
        row.updated_at = datetime.now(timezone.utc).isoformat()
        session.commit()
        return _to_out(row)


@router.get("/notes/share_status", response_model=NoteShareStatus)
def share_status() -> NoteShareStatus:
    return NoteShareStatus(
        export_ready=bool(settings.note_export_dir),
        export_dir=settings.note_export_dir or None,
    )


@router.post("/notes/export", response_model=NoteExportResult)
def export(prune: bool = Query(False, description="also delete files for notes no longer present")) -> NoteExportResult:
    if not settings.note_export_dir:
        raise HTTPException(status_code=400, detail="NOTE_EXPORT_DIR is not set in backend/.env")
    with SessionLocal() as session:
        rows = session.execute(select(Note).order_by(Note.pinned.desc(), Note.id.desc())).scalars().all()
        out = [_to_out(r) for r in rows]
    result = export_notes(out, Path(settings.note_export_dir), prune=prune)
    return NoteExportResult(ok=True, dir=result.dir, written=result.written, skipped=result.skipped)


@router.delete("/notes/{nid}")
def remove(nid: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(Note).where(Note.id == nid))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
    drop_images(_MEDIA_ROOT, nid)
    return {"ok": True}


@router.get("/note_media/{nid}/{name}")
def media(nid: int, name: str) -> FileResponse:
    path = media_root(_MEDIA_ROOT) / str(nid) / os.path.basename(name)  # blocks traversal
    if not path.exists():
        raise HTTPException(status_code=404, detail="not found")
    return FileResponse(path)
