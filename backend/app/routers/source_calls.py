"""Source Accuracy - a measured win rate for the Insight sources.

Reads and aggregation are pure SQLite. Only /resolve touches moomoo, and only
for candles it doesn't already have cached, so the UI paths stay fast.
See services/source_calls_service.py for the scoring rule itself.
"""
import json

from fastapi import APIRouter, Query, Request
from sqlalchemy import select

from ..db.database import SessionLocal
from ..db.models import SocialPost, VideoNote
from ..schemas import (
    SourceCallOut,
    SourceCallResolveResult,
    SourceCallSyncResult,
    SourceScoreboard,
)
from ..services.source_calls_service import (
    HORIZONS,
    call_rows,
    resolve_calls,
    scoreboard,
    sync_calls,
    to_out,
)

router = APIRouter()


@router.get("/source_calls", response_model=list[SourceCallOut])
def list_calls(
    source: str | None = None,
    stance: str | None = None,
    outcome: str | None = None,
    code: str | None = None,
    horizon: int = Query(HORIZONS[0]),
) -> list[dict]:
    """The full call ledger, newest first. `outcome` filters on the horizon
    given (a call is a hit at 5 days and a miss at 21 just as often as not, so
    the two have to be filtered together). `code` narrows to one ticker (the
    stock page's per-source insight section)."""
    with SessionLocal() as session:
        rows = [to_out(r) for r in call_rows(session)]
        if code:
            rows = [r for r in rows if r["code"] == code]
            _attach_levels(session, rows)
    if source:
        rows = [r for r in rows if r["source"] == source]
    if stance:
        rows = [r for r in rows if r["stance"] == stance]
    if outcome:
        rows = [
            r
            for r in rows
            if next(
                (h["outcome"] for h in r["horizons"] if h["horizon"] == horizon),
                "pending",
            )
            == outcome
        ]
    return rows


def _attach_levels(session, rows: list[dict]) -> None:
    """Each call's level card (support / resistance / entry / stop / note) from
    the video note or social post it came from, for the stock page's level
    chips. Only for one ticker's calls - a handful of rows."""
    vids = {r["video_id"] for r in rows}
    plans: dict[str, list] = {}
    for v in session.execute(select(VideoNote.video_id, VideoNote.plans_json).where(VideoNote.video_id.in_(vids))):
        plans[v[0]] = json.loads(v[1]) if v[1] else []
    social = [x.split(":", 1)[1] for x in vids if x.startswith("social:")]
    if social:
        for c, pj in session.execute(select(SocialPost.code, SocialPost.plans_json).where(SocialPost.code.in_(social))):
            plans[f"social:{c}"] = json.loads(pj) if pj else []
    for r in rows:
        sym = r["code"].split(".", 1)[-1].upper()
        p = next((x for x in plans.get(r["video_id"], []) if str(x.get("code", "")).split(".")[-1].upper() == sym), None)
        r["levels"] = {k: p.get(k) for k in ("support", "resistance", "entry", "stop", "note")} if p else None


@router.get("/source_calls/scoreboard", response_model=SourceScoreboard)
def board(collapse_repeats: bool = False) -> dict:
    with SessionLocal() as session:
        return scoreboard(session, collapse_repeats)


@router.post("/source_calls/sync", response_model=SourceCallSyncResult)
def sync() -> dict:
    """Harvest new calls out of the video notes. No network."""
    with SessionLocal() as session:
        return sync_calls(session)


@router.post("/source_calls/resolve", response_model=SourceCallResolveResult)
def resolve(request: Request, limit: int | None = Query(None)) -> dict:
    """Score every call with an undecided horizon against fresh candles.

    The slow one: a ticker not yet in the candle cache costs a quota'd download,
    spaced by the shared 4s history throttle. `limit` caps how many calls one
    run touches so a first backfill can be done in chunks.
    """
    with SessionLocal() as session:
        sync_calls(session)
        return resolve_calls(request.app.state.client, session, limit)
