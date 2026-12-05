import csv
import io
import logging
from datetime import date

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from ..config import TRD_ENV
from ..db.database import SessionLocal
from ..db.models import CachedOrder
from ..moomoo_client import MoomooError
from ..schemas import (
    Account,
    MaxTradeQty,
    OrderModify,
    ManagedExitIn,
    ManagedExitOut,
    ManagedExitPatch,
    OrderPlanOut,
    OrderPlanPatch,
    TradeReview,
    OrderRequest,
    OrderResponse,
    OrderRow,
)
from ..services import exit_service, journal_service, review_service, trade_autopsy
from ..services.sync_service import sync_orders

log = logging.getLogger("orders")

router = APIRouter()


@router.get("/orders", response_model=list[OrderRow])
def list_orders(
    request: Request,
    account: Account = Query(default="paper"),
    code: str | None = Query(default=None),  # e.g. US.NVDA — filter to one stock
    limit: int = Query(default=0, ge=0, le=100000),  # 0 = no limit (full archive)
) -> list[OrderRow]:
    """Cached order history (any status) for analysis. Read-only."""
    client = request.app.state.client
    try:
        return _list_orders(client, account, code, limit)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


def _list_orders(
    client, account: Account, code: str | None, limit: int
) -> list[OrderRow]:
    with SessionLocal() as session:
        sync_error: str | None = None
        try:
            sync_orders(client, session, account)
        except MoomooError as exc:
            sync_error = str(exc)
            log.warning("order sync [%s] failed, serving cache: %s", account, sync_error)
        except Exception as exc:  # never let a sync bug take down the cached view
            sync_error = f"unexpected: {exc}"
            log.exception("order sync [%s] crashed, serving cache", account)
        query = (
            select(CachedOrder)
            .where(CachedOrder.account == account)
            .order_by(CachedOrder.updated_time.desc(), CachedOrder.create_time.desc())
        )
        if code:
            query = query.where(CachedOrder.code == code)
        if limit:
            query = query.limit(limit)
        rows = session.execute(query).scalars().all()
        if sync_error and not rows:
            raise HTTPException(status_code=502, detail=f"order sync failed: {sync_error}")
        return [
            OrderRow(
                order_id=r.order_id,
                account=account,
                code=r.code,
                stock_name=r.stock_name,
                trd_side=r.trd_side,
                order_type=r.order_type,
                order_status=r.order_status,
                qty=r.qty,
                price=r.price,
                dealt_qty=r.dealt_qty,
                dealt_avg_price=r.dealt_avg_price,
                create_time=r.create_time,
                updated_time=r.updated_time,
            )
            for r in rows
        ]


@router.get("/orders/export")
def export_orders(
    request: Request,
    account: Account = Query(default="paper"),
    code: str | None = Query(default=None),
) -> Response:
    """Dump the local order archive as CSV (opens in Excel).

    Pure local read — never calls the moomoo API.
    """
    with SessionLocal() as session:
        query = (
            select(CachedOrder)
            .where(CachedOrder.account == account)
            .order_by(CachedOrder.updated_time, CachedOrder.create_time)
        )
        if code:
            query = query.where(CachedOrder.code == code)
        rows = session.execute(query).scalars().all()
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(
        [
            "order_id", "account", "code", "stock_name", "trd_side", "order_type",
            "order_status", "qty", "price", "dealt_qty", "dealt_avg_price",
            "create_time", "updated_time",
        ]
    )
    for r in rows:
        writer.writerow(
            [
                r.order_id, r.account, r.code, r.stock_name, r.trd_side, r.order_type,
                r.order_status, r.qty, r.price, r.dealt_qty, r.dealt_avg_price,
                r.create_time, r.updated_time,
            ]
        )
    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="orders_{account}.csv"'
        },
    )


# Statuses that can still fill - the ones worth editing or cancelling.
WORKING = {"WAITING_SUBMIT", "SUBMITTING", "SUBMITTED", "FILLED_PART"}


def _resync(client) -> None:
    """After a place / modify / cancel: refresh the order cache at once (it
    otherwise re-syncs every 10 min), behind the response."""
    try:
        with SessionLocal() as session:
            sync_orders(client, session, "paper", force=True)
    except Exception as exc:  # noqa: BLE001 - the write already succeeded
        log.warning("post-write order sync failed: %s", exc)


def _num(v) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x else None  # NaN -> None


@router.get("/orders/open", response_model=list[OrderRow])
def open_orders(
    request: Request,
    account: Account = Query(default="paper"),
    code: str | None = Query(default=None),
    working: bool = Query(default=True, description="only orders that can still fill"),
) -> list[OrderRow]:
    """Today's orders read live from moomoo (not the 10-min cache) - what the
    order ticket and the Open Orders list show right after a placement."""
    try:
        rows = request.app.state.client.open_orders(account)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"open orders failed: {exc}")
    out: list[OrderRow] = []
    for r in rows:
        status = str(r.get("order_status") or "")
        if working and status not in WORKING:
            continue
        if code and r.get("code") != code:
            continue
        out.append(
            OrderRow(
                order_id=str(r.get("order_id", "")),
                account=account,
                code=str(r.get("code") or ""),
                stock_name=r.get("stock_name"),
                trd_side=str(r.get("trd_side") or ""),
                order_type=r.get("order_type"),
                order_status=status or None,
                qty=_num(r.get("qty")),
                price=_num(r.get("price")),
                dealt_qty=_num(r.get("dealt_qty")),
                dealt_avg_price=_num(r.get("dealt_avg_price")),
                create_time=r.get("create_time"),
                updated_time=r.get("updated_time"),
            )
        )
    return out


@router.get("/order/max_qty", response_model=MaxTradeQty)
def max_qty(
    request: Request,
    code: str = Query(pattern=r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$"),
    price: float = Query(gt=0),
    order_type: str = Query(default="LIMIT", pattern="^(LIMIT|MARKET)$"),
) -> MaxTradeQty:
    """Buying power in shares for the order ticket's %-of-max sizing (paper)."""
    try:
        r = request.app.state.client.max_trade_qty(code, price, order_type)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"max qty failed: {exc}")
    return MaxTradeQty(
        code=code,
        price=price,
        max_cash_buy=_num(r.get("max_cash_buy")),
        max_cash_and_margin_buy=_num(r.get("max_cash_and_margin_buy")),
        max_position_sell=_num(r.get("max_position_sell")),
        max_sell_short=_num(r.get("max_sell_short")),
        max_buy_back=_num(r.get("max_buy_back")),
    )


@router.post("/order", response_model=OrderResponse)
def place_order(request: Request, order: OrderRequest, background: BackgroundTasks) -> OrderResponse:
    """Place a PAPER order. There is no parameter to target any other account."""
    background.add_task(_resync, request.app.state.client)
    try:
        row = request.app.state.client.place_order(
            code=order.code,
            side=order.side,
            qty=order.qty,
            order_type=order.order_type,
            price=order.price,
        )
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    order_id = str(row.get("order_id", ""))
    # The journal row - after moomoo accepted the order, never around the call.
    if order_id:
        try:
            with SessionLocal() as session:
                journal_service.record(
                    session,
                    order_id=order_id,
                    code=order.code,
                    side=order.side,
                    qty=order.qty,
                    order_type=order.order_type,
                    limit_price=order.price if order.order_type == "LIMIT" else None,
                    plan=order.plan,
                )
        except Exception as exc:  # noqa: BLE001 - the order is placed; don't 500 it
            log.warning("journal write failed for %s: %s", order_id, exc)
    return OrderResponse(
        order_id=order_id,
        order_status=row.get("order_status"),
        code=row.get("code"),
        trd_side=row.get("trd_side"),
        qty=row.get("qty"),
        price=row.get("price"),
        trd_env=TRD_ENV,
    )


@router.patch("/order/{order_id}", response_model=OrderResponse)
def modify_order(
    request: Request, order_id: str, body: OrderModify, background: BackgroundTasks
) -> OrderResponse:
    """Change a working PAPER order's price / quantity."""
    background.add_task(_resync, request.app.state.client)
    try:
        row = request.app.state.client.modify_order(order_id, body.qty, body.price)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return OrderResponse(
        order_id=str(row.get("order_id", order_id)),
        order_status=row.get("order_status"),
        qty=body.qty,
        price=body.price,
        trd_env=TRD_ENV,
    )


@router.post("/order/{order_id}/cancel", response_model=OrderResponse)
def cancel_order(request: Request, order_id: str, background: BackgroundTasks) -> OrderResponse:
    background.add_task(_resync, request.app.state.client)
    try:
        row = request.app.state.client.cancel_order(order_id)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return OrderResponse(
        order_id=str(row.get("order_id", order_id)),
        order_status=row.get("order_status"),
        trd_env=TRD_ENV,
    )


@router.get("/order_plans", response_model=list[OrderPlanOut])
def order_plans(code: str | None = Query(default=None)) -> list[OrderPlanOut]:
    """The trade journal - the plan behind each order the app placed."""
    with SessionLocal() as session:
        return journal_service.list_plans(session, code)


@router.patch("/order_plans/{order_id}", response_model=OrderPlanOut)
def patch_order_plan(order_id: str, body: OrderPlanPatch) -> OrderPlanOut:
    """Edit a journal entry afterwards: note, tags, stop / target."""
    with SessionLocal() as session:
        out = journal_service.patch(session, order_id, body)
    if out is None:
        raise HTTPException(status_code=404, detail="no journal entry for that order")
    return out


@router.get("/managed_exits", response_model=list[ManagedExitOut])
def managed_exits(code: str | None = Query(default=None)) -> list[ManagedExitOut]:
    """App-managed stop / target exits: active ones plus the last 14 days'."""
    with SessionLocal() as session:
        return exit_service.list_exits(session, code)


@router.post("/managed_exits", response_model=ManagedExitOut, status_code=201)
def create_managed_exit(body: ManagedExitIn) -> ManagedExitOut:
    """Protect a paper position (replaces the ticker's active exit)."""
    with SessionLocal() as session:
        try:
            return exit_service.create(session, body)
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e


@router.patch("/managed_exits/{exit_id}", response_model=ManagedExitOut)
def patch_managed_exit(exit_id: int, body: ManagedExitPatch) -> ManagedExitOut:
    with SessionLocal() as session:
        try:
            out = exit_service.patch(session, exit_id, body)
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e
    if out is None:
        raise HTTPException(status_code=404, detail="no such exit")
    return out


@router.get("/managed_exits/paused", response_model=bool)
def exits_paused() -> bool:
    with SessionLocal() as session:
        return exit_service.is_paused(session)


@router.put("/managed_exits/paused", response_model=bool)
def set_exits_paused(paused: bool = Query(...)) -> bool:
    """The kill switch: while paused, the watcher sends nothing."""
    with SessionLocal() as session:
        exit_service.set_paused(session, paused)
        return exit_service.is_paused(session)


@router.get("/trade_review", response_model=TradeReview)
def trade_review(
    account: Account = Query(default="paper"), code: str | None = Query(default=None)
) -> TradeReview:
    """Closed round trips against their journal plans: R, adherence, MAE / MFE,
    rolled up by strategy / source / tag / weekday / hold (cache-only)."""
    try:
        with SessionLocal() as session:
            return review_service.build(session, account, code)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.get("/trade_autopsy")
def get_trade_autopsy(account: Account = Query(default="real")) -> dict:
    """Every closed position graded from its own chart: the entry (setup vs
    chase), the exit (too early / gave back / held too long / shaken out), the
    rules kept, alternative exits on the same entry, and the lessons and best
    stocks they add up to (cache-only, pure SQLite)."""
    try:
        with SessionLocal() as session:
            return trade_autopsy.with_notes(session, trade_autopsy.build(session, account))
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.get("/trade_charts")
def get_trade_charts(request: Request, account: Account = Query(default="real")) -> dict:
    """Trade Lessons' ungraded stocks (no saved chart), the history quota the
    download would cost, and the download job's progress. Reads only."""
    try:
        with SessionLocal() as session:
            return trade_autopsy.missing_charts(session, account, request.app.state.client)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.post("/trade_charts")
def post_trade_charts(request: Request, account: Account = Query(default="real")) -> dict:
    """Download the missing daily charts in the background (spends moomoo
    history quota: one slot per stock not fetched in the last 30 days)."""
    return trade_autopsy.start_fetch_charts(request.app.state.client, account)


@router.get("/trade_autopsy/export")
def export_trades(account: Account = Query(default="real")) -> Response:
    """Every position as an Excel workbook in the layout of the trade journal
    it replaced: one sheet per year (newest first), the same columns, formulas
    and colours, plus the position-size calculator (services/trade_export.py)."""
    from ..services import trade_export

    try:
        with SessionLocal() as session:
            data = trade_export.workbook(session, account)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")
    name = f"Trades_{account}_{date.today().isoformat()}.xlsx"
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.get("/position_review")
def position_review(
    request: Request,
    account: Account = Query(default="real"),
    code: str = Query(pattern=r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$"),
) -> dict:
    """The position you hold in one stock, reviewed (stock page): the entry
    graded like Trade Lessons, the stop working right now, R / ATR so far and
    your record on the stock. Live orders are read first (no DB session held
    across the call); offline, the stop is left unknown."""
    try:
        live = request.app.state.client.open_orders(account)
    except MoomooError:
        live = None
    try:
        with SessionLocal() as session:
            return trade_autopsy.open_review(session, account, code, live)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.put("/trade_autopsy/{account}/{position_id}/note")
def put_trade_note(account: Account, position_id: str, body: dict) -> dict:
    """Your own word on a trade: why you entered (a REASONS key), your setup
    in your own words and a note. All empty deletes it."""
    try:
        with SessionLocal() as session:
            return trade_autopsy.set_note(session, account, position_id, body.get("reason") or None,
                                          body.get("note"), body.get("setup"))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
