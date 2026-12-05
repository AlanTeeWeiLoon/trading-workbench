"""Position Analyzer: per-holding trend, type, action and the proof for it."""
import threading

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..services import position_analyzer as PA

router = APIRouter()


def _account(account: str) -> str:
    if account not in ("paper", "real"):
        raise HTTPException(status_code=400, detail="account must be paper or real")
    return account


@router.get("/positions/analysis")
def analysis(account: str = "paper") -> dict:
    """The saved read of every open position (no moomoo call)."""
    account = _account(account)
    rows = PA.saved_reviews(account)
    return {"account": account, "running": PA.is_running(account), "reviews": rows,
            "updated_at": max((r["updated_at"] for r in rows), default=None),
            "measured": PA.MEASURED, "flow_rule": PA.FLOW_MEASURED}


@router.post("/positions/analysis/refresh")
def analysis_refresh(request: Request, account: str = "paper") -> dict:
    """Re-read every position in the background; poll GET for the result."""
    account = _account(account)
    client = request.app.state.client
    if account == "real" and getattr(client, "real_acc_id", None) is None:
        raise HTTPException(status_code=400, detail="no real account connected")
    if not PA.is_running(account):
        threading.Thread(target=PA.refresh, args=(client, account), daemon=True,
                         name=f"position-analyzer-{account}").start()
    return {"started": True}


class KindIn(BaseModel):
    code: str
    kind: str | None = None  # long | spec | None (= back to automatic)


@router.post("/positions/analysis/kind")
def analysis_kind(body: KindIn, request: Request, account: str = "paper") -> dict:
    """Override a stock's holding type, then re-read the account."""
    if body.kind not in ("long", "spec", None):
        raise HTTPException(status_code=400, detail="kind must be long, spec or null")
    out = PA.set_override(body.code, body.kind)
    account = _account(account)
    if not PA.is_running(account):
        threading.Thread(target=PA.refresh, args=(request.app.state.client, account), kwargs={"notify_changes": False},
                         daemon=True, name=f"position-analyzer-{account}").start()
    return {"overrides": out}
