"""Ask about a stock - a typed question answered as a Core Assessment card by
Claude, through the user's own Claude subscription (see services/ask_service.py
for the no-charge / no-tools / no-personal-data guarantees)."""
import re

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy import select

from ..db.database import SessionLocal
from ..db.models import AiAssessment
from ..services import ask_service, core_score

router = APIRouter()

CODE_PATTERN = r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$"
# the symbol part of a real ticker: 1-6 chars plus an optional class suffix (BRK.B)
ASK_SYMBOL = r"^[A-Za-z0-9]{1,6}(?:[.\-][A-Za-z])?$"


class AskIn(BaseModel):
    code: str
    question: str


@router.get("/ask/status")
def ask_status(refresh: bool = False) -> dict:
    """Whether asking works right now: a subscription login, today's usage."""
    return ask_service.status(force=refresh)


@router.get("/core_score/{code}")
def get_core_score(code: str, request: Request) -> dict:
    """The rule-based Core Assessment score (no AI, no usage): three lenses
    from the app's own data, each input with the points it adds or takes away."""
    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    return core_score.build(request.app.state.client, code)


@router.get("/ask/questions/{code}")
def ask_questions(code: str, request: Request) -> dict:
    """The earnings questions that fit this stock right now (just reported /
    reporting soon), from the saved earnings record: no moomoo call."""
    if not re.match(CODE_PATTERN, code):
        raise HTTPException(status_code=422, detail="bad code")
    from ..services import earnings_ask

    return earnings_ask.questions(request.app.state.client, code)


@router.post("/ask", status_code=202)
def ask(body: AskIn, request: Request) -> dict:
    """Start answering a question (runs in the background; poll GET /ask/{id})."""
    if not re.match(CODE_PATTERN, body.code) or not re.match(ASK_SYMBOL, body.code.split(".", 1)[1]):
        # a sentence typed into the ticker box must not cost a question
        raise HTTPException(status_code=422, detail="bad code")
    try:
        aid = ask_service.start(request.app.state.client, body.code, body.question)
    except ask_service.AskRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)
    return {"id": aid}


@router.get("/ask")
def ask_history(code: str = Query(pattern=CODE_PATTERN), limit: int = Query(10, ge=1, le=50)) -> list[dict]:
    """Past questions for one ticker, newest first."""
    with SessionLocal() as s:
        rows = s.scalars(
            select(AiAssessment).where(AiAssessment.code == code).order_by(AiAssessment.id.desc()).limit(limit)
        ).all()
        return [ask_service.to_out(r) for r in rows]


@router.get("/ask/recent")
def ask_recent(limit: int = Query(12, ge=1, le=50)) -> list[dict]:
    """The latest questions across every ticker, newest first (the AI chat's
    history)."""
    with SessionLocal() as s:
        rows = s.scalars(select(AiAssessment).order_by(AiAssessment.id.desc()).limit(limit)).all()
        return [ask_service.to_out(r) for r in rows]


@router.get("/ask/{aid}")
def ask_one(aid: int) -> dict:
    with SessionLocal() as s:
        row = s.get(AiAssessment, aid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        return ask_service.to_out(row)


@router.delete("/ask/{aid}", status_code=204)
def ask_delete(aid: int) -> None:
    with SessionLocal() as s:
        row = s.get(AiAssessment, aid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if row.status not in ("done", "error"):
            raise HTTPException(status_code=409, detail="still being answered")
        f = ask_service.transcript(row.session_id)
        s.delete(row)
        s.commit()
    if f is not None:
        f.unlink(missing_ok=True)  # its Claude Code transcript goes with it
