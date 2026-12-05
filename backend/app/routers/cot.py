"""Futures positioning (CFTC Commitments of Traders): services/cot_service.py."""
from fastapi import APIRouter, HTTPException

from ..services import cot_service as C

router = APIRouter()


@router.get("/cot")
def cot_summary() -> dict:
    """Each market's latest commercials / large specs / small traders net position
    and 3-year COT Index. Starts a background refresh when a newer report is out."""
    return C.summary()


@router.get("/cot/{key}")
def cot_detail(key: str, years: int = 5) -> dict:
    d = C.detail(key.upper(), max(1, min(years, C.HISTORY_YEARS)))
    if d is None:
        raise HTTPException(status_code=404, detail=f"unknown market {key!r}")
    return d


@router.post("/cot/refresh")
def cot_refresh() -> dict:
    """Fetch any newer weekly reports now (normally automatic)."""
    return {"added": C.refresh(force=True)}
