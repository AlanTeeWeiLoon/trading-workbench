"""Funding & income: the account's cash-flow ledger (services/cash_flow_service.py)."""
from fastapi import APIRouter, Query, Request

from ..config import settings
from ..db.database import SessionLocal
from ..schemas import Account
from ..services import cash_flow_service as CF

router = APIRouter()


@router.get("/cash_flow")
def cash_flow(request: Request, account: Account = Query(default="real")) -> dict:
    """Deposits, FX, dividends / tax, interest, vouchers and fund moves from
    the stored ledger. Starts a background catch-up when the stored ledger
    doesn't reach yesterday (one moomoo call per clearing date)."""
    with SessionLocal() as s:
        out = CF.summary(s, account, settings.usd_sgd_rate)
    from datetime import date, timedelta

    behind = not out["synced_through"] or out["synced_through"] < (date.today() - timedelta(days=1)).isoformat()
    if behind and not out["running"]:
        out["running"] = CF.start_sync(request.app.state.client, SessionLocal, account)
    return out


@router.post("/cash_flow/sync")
def cash_flow_sync(request: Request, account: Account = Query(default="real")) -> dict:
    """Read every clearing date not stored yet, in the background."""
    started = CF.start_sync(request.app.state.client, SessionLocal, account)
    return {"started": started, "running": CF.running(account)}
