"""Earnings calendar endpoints — a weekly board scoped to the account's
watchlist / holdings (plus optional notable mega-caps) and a per-stock detail.
All read-only market data via the shared MoomooClient."""
import logging
import re
from datetime import datetime

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from ..moomoo_client import MoomooError
from ..schemas import EarningsStockDetail, EarningsTrack, EarningsWeek
from ..services.earnings_service import stock_detail, week_calendar
from ..services.earnings_track import track

log = logging.getLogger("earnings")

router = APIRouter()

CODE_PATTERN = r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$"


@router.get("/earnings/week", response_model=EarningsWeek)
def earnings_week(
    request: Request,
    start: str = Query(description="Monday of the week, YYYY-MM-DD"),
    lists: str = Query("watchlist,position", description="csv: watchlist,position"),
    notable: bool = Query(True, description="also include notable mega-caps"),
) -> EarningsWeek:
    """One week (Mon start) of earnings, grouped by day and BEFORE/AFTER timing,
    tagged held / watched / notable with the beat-miss verdict for reported ones."""
    try:
        datetime.strptime(start, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=422, detail="start must be YYYY-MM-DD")
    selected = [s.strip() for s in lists.split(",") if s.strip()]
    client = request.app.state.client
    try:
        data = week_calendar(client, start, lists=selected, notable=notable)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"earnings calendar failed: {exc}")
    return EarningsWeek(**data)


@router.get("/earnings/stock/{code}", response_model=EarningsStockDetail)
def earnings_stock(
    request: Request,
    code: str,
) -> EarningsStockDetail:
    """Latest-quarter verdict, computed key points, and price-reaction history."""
    import re

    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    client = request.app.state.client
    try:
        data = stock_detail(client, code)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"earnings detail failed: {exc}")
    return EarningsStockDetail(**data)


@router.get("/earnings/track/{code}", response_model=EarningsTrack)
def earnings_track(request: Request, code: str, fetch: bool = True) -> EarningsTrack:
    """Report-by-report actual vs consensus, the beat record, the reaction vs
    the options-implied move, and the next report's consensus. Answers from
    SQLite at once; a missing history is backfilled in the background
    (`filling` stays true until it is done). `fetch=false` = saved data only,
    no moomoo call (the stock page until the user presses Check)."""
    import re

    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    return EarningsTrack(**track(request.app.state.client, code, fetch=fetch))


# ---- Results board: Claude's key points per reported stock ----------------

class DigestStart(BaseModel):
    codes: list[str]
    force: bool = False


@router.get("/earnings/digests")
def earnings_digests(codes: str = Query("", description="csv of codes")) -> dict:
    """The newest key points per code, plus whether asking is possible now.
    SQLite only (no moomoo call)."""
    from ..services import earnings_digest

    wanted = [c for c in (x.strip() for x in codes.split(",")) if re.match(CODE_PATTERN, c)][:60]
    return {"status": earnings_digest.status(), "items": earnings_digest.latest_for(wanted)}


@router.delete("/earnings/digests/{code}")
def earnings_digest_prune(code: str, before: str = Query(description="the newer report date, YYYY-MM-DD")) -> dict:
    """The stock has reported again: drop its key points for earlier reports."""
    from ..services import earnings_digest

    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    try:
        datetime.strptime(before, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=422, detail="before must be YYYY-MM-DD")
    return {"deleted": earnings_digest.prune_before(code, before)}


@router.post("/earnings/digests")
def earnings_digest_start(request: Request, body: DigestStart) -> dict:
    """Queue key points for these stocks (one at a time, through the user's
    Claude subscription; refused unless that can't be billed)."""
    from ..services import earnings_digest

    codes = [c for c in body.codes if re.match(CODE_PATTERN, c)][:30]
    if not codes:
        raise HTTPException(status_code=422, detail="no valid codes")
    try:
        ids = earnings_digest.start(request.app.state.client, codes, force=body.force)
    except earnings_digest.Refused as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)
    return {"queued": ids, "status": earnings_digest.status()}
