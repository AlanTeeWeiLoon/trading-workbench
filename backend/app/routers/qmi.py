"""QMI 7-Step check (the course author's Quality Momentum Investing formula) — per
ticker and as a scan over the watchlists + positions. See services/qmi_service.py."""
import re

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..db.database import SessionLocal, with_write_retry
from ..services import buyzone_service, qmi_service

router = APIRouter()

CODE_PATTERN = r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$"


class MoatIn(BaseModel):
    moat: str | None = None  # wide | narrow | none; null clears your rating


@router.get("/qmi/results")
def qmi_results() -> list[dict]:
    """The latest stored result for every checked ticker (the scanner table)."""
    return qmi_service.stored_results()


@router.get("/qmi/scan")
def qmi_scan_status() -> dict:
    return qmi_service.scan_status()


@router.post("/qmi/scan", status_code=202)
def qmi_scan(request: Request) -> dict:
    """Check every watchlist + position ticker in the background (statements
    are paced, so a first scan takes a while)."""
    started = qmi_service.start_scan(request.app.state.client)
    return {"started": started, **qmi_service.scan_status()}


@router.get("/qmi/buy-zone")
def qmi_buy_zone() -> dict:
    """Measuring the Buy Zone: each verdict change logged with its price, then
    1 / 3 / 6-month returns vs SPY from the cached bars, rolled up per verdict.
    Pure SQLite. Declared before /qmi/{code} so it isn't read as a ticker."""

    def go():
        with SessionLocal() as s:
            out = buyzone_service.report(s)
            s.commit()
            return out

    return with_write_retry(go)


@router.get("/qmi/{code}/stored")
def qmi_stored(code: str) -> dict | None:
    """The last saved 7-step result (null if never checked). No moomoo call."""
    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    return qmi_service.stored_result(code)


@router.get("/qmi/{code}")
def qmi_check(code: str, request: Request, cached: bool = False) -> dict:
    """Run the 7 steps for one ticker. `cached` = no moomoo fetch (fast)."""
    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    return qmi_service.check(request.app.state.client, code, allow_fetch=not cached)


@router.post("/qmi/{code}/check")
def qmi_check_now(code: str, request: Request) -> dict:
    """The stock page's Check button: a full check (a first one reads ~10 years
    of statements, ~20 s). A POST, so the app's 20 s read timeout doesn't cut it."""
    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    return qmi_service.check(request.app.state.client, code, allow_fetch=True)


@router.put("/qmi/{code}/moat")
def qmi_moat(code: str, body: MoatIn, request: Request) -> dict:
    """Your own moat rating for Step 3 (overrides ValueSource / the estimate)."""
    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    if body.moat is not None and body.moat.lower() not in ("wide", "narrow", "none"):
        raise HTTPException(status_code=422, detail="moat must be wide, narrow or none")
    qmi_service.set_override(code, body.moat.lower() if body.moat else None)
    return qmi_service.check(request.app.state.client, code, allow_fetch=False)
