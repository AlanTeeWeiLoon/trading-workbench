"""Social-media Insight sources (TrendFeed on Threads). See services/social_service.py."""
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel

from ..db.database import SessionLocal, with_write_retry
from ..services import social_service as S

router = APIRouter()


class ImportIn(BaseModel):
    source: str  # display name, e.g. TrendFeed
    posts: list[dict]  # scripts/threads_fetch.mjs output
    har: bool = False  # a HAR back-fill, not a fresh read of the profile


class ClassifyIn(BaseModel):
    items: list[dict]  # [{code, category, summary, plans}]


@router.get("/social")
def social_posts(source: str | None = None, days: int = Query(14, ge=1, le=120)) -> list[dict]:
    """Posts (newest first) from the last `days` New York dates."""
    with SessionLocal() as s:
        return S.list_posts(s, source, days)


@router.get("/social/pending")
def social_pending(source: str | None = None) -> list[dict]:
    """Imported posts the assistant hasn't read yet, oldest first, with each
    image's path on disk (for the assistant to open)."""
    with SessionLocal() as s:
        out = []
        for r in S.pending(s, source):
            o = S.to_out(r)
            for im in o["images"]:
                p = S.image_path(r.source, im["file"])
                im["path"] = str(p) if p else None
            out.append(o)
        return out


@router.post("/social/import")
def social_import(body: ImportIn) -> dict:
    """Save new posts + their images. Images download first, with no DB session open."""
    images = S.download_images(body.source, body.posts)
    if not body.har:
        S.mark_fetched(body.source)

    def go():
        with SessionLocal() as s:
            res = S.import_posts(s, body.source, body.posts, images)
            s.commit()
            res["pending"] = len(S.pending(s, body.source))
            return res

    return with_write_retry(go)


@router.post("/social/classify")
def social_classify(body: ClassifyIn) -> dict:
    """The assistant's read of each post; setup / signal calls then sync to Source Accuracy."""
    from ..services.source_calls_service import sync_calls

    def go():
        with SessionLocal() as s:
            res = S.classify(s, body.items)
            s.commit()
            res["calls"] = sync_calls(s)
            return res

    return with_write_retry(go)


@router.get("/social/image/{source}/{file}")
def social_image(source: str, file: str):
    p = S.image_path(source, file)
    if p is None:
        raise HTTPException(status_code=404, detail="no such image")
    # images never change once saved: let the browser / service worker keep them
    return FileResponse(p, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=2592000, immutable"})
