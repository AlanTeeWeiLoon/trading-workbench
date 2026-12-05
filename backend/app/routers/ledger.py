import logging
import threading
import time

from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy.exc import OperationalError

from ..config import settings
from ..db.database import SessionLocal
from ..db.models import SyncState
from ..moomoo_client import MoomooError
from ..schemas import Account, ClosedTrade, LedgerResponse, PnlCurvePoint
from ..services import api_cache
from ..services.ledger_service import compute_closed_trades, compute_ledger
from ..services.pnl_curve_service import compute_pnl_curve
from ..services.sync_service import sync_orders

log = logging.getLogger("ledger")

router = APIRouter()


def _tolerant_sync(client, session, account: Account, force: bool) -> str | None:
    """Sync if stale; return an error string instead of raising."""
    try:
        sync_orders(client, session, account, force=force)
        return None
    except MoomooError as exc:
        log.warning("sync [%s] failed, serving cache: %s", account, exc)
        return str(exc)
    except Exception as exc:  # never let a sync bug take down the cached view
        log.exception("sync [%s] crashed, serving cache", account)
        return f"unexpected: {exc}"


@router.get("/ledger", response_model=LedgerResponse)
def ledger(
    request: Request,
    account: Account = Query(default="paper"),
    refresh: bool = Query(default=False),
) -> LedgerResponse:
    client = request.app.state.client
    try:
        with SessionLocal() as session:
            sync_error = _tolerant_sync(client, session, account, refresh)
            result = compute_ledger(session, account)
            if sync_error and result.summary.last_sync_utc is None:
                # No cache to fall back on.
                raise HTTPException(status_code=502, detail=f"ledger sync failed: {sync_error}")
            return result
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


# The curve is cached WHOLE as the last good one (api_cache, restart-proof) and
# served instantly. It can't just be appended to: fills are restated in today's
# share terms (a new split rescales history), so the whole line is redrawn.
# Older than _CURVE_FRESH -> served anyway while a background thread recomputes;
# a failed recompute (moomoo slow / positions unreadable) keeps the last good.
_CURVE_FRESH = 600.0  # s
_CURVE_KEEP = 30 * 86_400.0  # how long a last-good curve may stand in
_curve_busy: set[str] = set()
_curve_lock = threading.Lock()


def _curve_key(account: str) -> str:
    return f"pnl_curve:{account}"


def _compute_and_store(client, account: str) -> list[PnlCurvePoint]:
    """A fresh curve with the broker's positions read OK, saved as last good."""
    with SessionLocal() as session:
        _tolerant_sync(client, session, account, False)
        result = compute_pnl_curve(client, session, account, strict=True)
    if result:
        api_cache.save(_curve_key(account), {"at": time.time(), "points": [p.model_dump() for p in result]},
                       time.time() + _CURVE_KEEP)
    return result


def _refresh_in_background(client, account: str) -> None:
    with _curve_lock:
        if account in _curve_busy:
            return
        _curve_busy.add(account)

    def run():
        try:
            _compute_and_store(client, account)
        except Exception as exc:  # noqa: BLE001 - keep serving the last good curve
            log.info("pnl curve refresh [%s] failed, keeping last good: %s", account, exc)
        finally:
            with _curve_lock:
                _curve_busy.discard(account)

    threading.Thread(target=run, name=f"pnl-curve-{account}", daemon=True).start()


@router.get("/pnl_curve", response_model=list[PnlCurvePoint])
def pnl_curve(
    request: Request,
    account: Account = Query(default="paper"),
) -> list[PnlCurvePoint]:
    """Daily cumulative realized + unrealized (open lots at that day's
    close) + total P&L. Served from the last good curve when there is one
    (refreshed in the background once it's 10 min old); computed live only
    the first time."""
    client = request.app.state.client
    stored = api_cache.load(_curve_key(account))
    if stored is not None:
        value, _exp = stored
        if time.time() - value["at"] > _CURVE_FRESH:
            _refresh_in_background(client, account)
        # growth % from the CURRENT base, so a BASE_CAPITAL_* change shows at
        # once — unless the point's base is the account's own net deposits
        # (cash-flow ledger), which no setting overrides
        base = settings.base_capital_real if account == "real" else settings.base_capital_paper
        env_base = float(base) if base > 0 else None
        out = []
        for p in value["points"]:
            pb = p.get("base")
            if pb is None or pb == env_base:
                p = {**p, "base": env_base, "yield_pct": round(p["total"] / env_base * 100, 2) if env_base else None}
            out.append(PnlCurvePoint(**p))
        return out
    try:
        return _compute_and_store(client, account)
    except (MoomooError, OperationalError) as exc:
        log.warning("pnl curve [%s] strict compute failed, drawing what we can: %s", account, exc)
    try:
        with SessionLocal() as session:
            sync_error = _tolerant_sync(client, session, account, False)
            result = compute_pnl_curve(client, session, account)
            if sync_error and not result:
                raise HTTPException(status_code=502, detail=f"pnl curve sync failed: {sync_error}")
            return result
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.get("/trades", response_model=list[ClosedTrade])
def trades(
    request: Request,
    account: Account = Query(default="paper"),
    refresh: bool = Query(default=False),
) -> list[ClosedTrade]:
    """Individual FIFO round trips — the raw material for charts and
    signal mining. Read-only."""
    client = request.app.state.client
    try:
        with SessionLocal() as session:
            sync_error = _tolerant_sync(client, session, account, refresh)
            result = compute_closed_trades(session, account)
            state = session.get(SyncState, account)
            if sync_error and (state is None or state.last_sync_utc is None):
                raise HTTPException(status_code=502, detail=f"trade sync failed: {sync_error}")
            return result
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.post("/ledger/resync")
def ledger_resync(
    request: Request,
    account: Account = Query(default="real"),
    since: str = Query(..., description="YYYY-MM-DD: re-read every order from this day"),
) -> dict:
    """One-off: re-read the order archive from `since` (fills in columns the
    archive gained later, e.g. stop triggers). Order history reads only - no
    candle quota."""
    from datetime import datetime as _dt

    try:
        start = _dt.strptime(since, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="since must be YYYY-MM-DD") from exc
    client = request.app.state.client
    try:
        with SessionLocal() as session:
            sync_orders(client, session, account, since=start)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"ok": True, "account": account, "since": since}
