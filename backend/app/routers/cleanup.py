"""Retention cleanup — preview what's stale and delete it on user consent.

Pure SQLite (see services/cleanup_service.py); never imports the moomoo SDK, so
the frontend can poll the preview freely. Deletion happens only via POST /run,
which the UI calls after the user approves the consent prompt.
"""
from fastapi import APIRouter

from ..db.database import SessionLocal
from ..schemas import CleanupPreview, CleanupResult, CleanupRunRequest
from ..services import cleanup_service

router = APIRouter()


@router.get("/cleanup/preview", response_model=CleanupPreview)
def preview() -> CleanupPreview:
    with SessionLocal() as session:
        return cleanup_service.preview(session)


@router.post("/cleanup/run", response_model=CleanupResult)
def run(body: CleanupRunRequest) -> CleanupResult:
    with SessionLocal() as session:
        return cleanup_service.run(session, body.keys)
