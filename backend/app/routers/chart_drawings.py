"""Chart drawings — the levels the user marks on a chart themselves.

Phase 1 is the horizontal line. It is stored as a PRICE, not as a pixel or a
bar index: the rule every charting platform lands on, because a pixel moves as
soon as you zoom and a bar index shifts as soon as new bars arrive. A price
also needs no timeframe, so one row draws on the daily, the 60-minute and the
backtest chart of the same ticker alike.

Rows are keyed by `code` and are the user's own work — nothing here expires.
"""
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import delete, select

from ..db.database import SessionLocal
from ..db.models import ChartDrawing, MaAlert
from ..schemas import ChartDrawingIn, ChartDrawingOut, ChartDrawingPatch
from ..services import drawing_origin as DO
from ..services import ma_alerts as MA
from ..services import trendline_alerts as TA

router = APIRouter()

# Guards against a bad client write silently poisoning a chart.
_KINDS = {"hline", "trendline"}
_STYLES = {"solid", "dashed", "dotted"}
_MAX_LABEL = 80


def _to_out(row: ChartDrawing, stale: dict | None = None) -> ChartDrawingOut:
    return ChartDrawingOut(
        origin=DO.origin_of(row),
        stale=stale,
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        code=row.code,
        kind=row.kind,
        price=row.price,
        price2=row.price2,
        date1=row.date1,
        date2=row.date2,
        color=row.color,
        style=row.style or "dashed",
        label=row.label,
        alert=TA.alert_of(row) if row.kind == "trendline" else None,
    )


def _clean_label(v: str | None) -> str | None:
    v = (v or "").strip()
    return v[:_MAX_LABEL] or None


@router.get("/chart_drawings", response_model=list[ChartDrawingOut])
def list_drawings(code: str | None = None) -> list[ChartDrawingOut]:
    """Every drawing, or just one ticker's. Ordered by price so the legend and
    any list of them reads top-of-chart down."""
    with SessionLocal() as session:
        stmt = select(ChartDrawing).order_by(ChartDrawing.price.desc())
        if code:
            stmt = stmt.where(ChartDrawing.code == code)
        rows = session.execute(stmt).scalars().all()
        DO.backfill(session, rows)
        stale = DO.staleness(session, rows)
        return [_to_out(r, stale.get(r.id)) for r in rows]


def _auto_alert(client, row_id: int) -> str:
    """Arm a cross alert on a just-saved line (owner, 2026-11-14: every line
    he draws or adds from Insight should notify). A horizontal line becomes a
    once-only moomoo price alert on the side price must cross to reach it, so
    it reaches the phone even with this PC off; a trend line moves daily, so
    it gets the app-side check (trendline_alerts, every 5 minutes). Never
    blocks the save: the reason it didn't arm comes back instead."""
    from .market import _reminder_write, duplicate_alert

    with SessionLocal() as session:
        row = session.get(ChartDrawing, row_id)
        code, kind, level, label = row.code, row.kind, row.price, row.label
    q = client.quotes([code]).get(code) or {}  # no session open
    last = q.get("last_price")
    if not last:
        return "no alert: no live price right now"
    last = float(last)
    if kind == "trendline":
        with SessionLocal() as session:
            row = session.get(ChartDrawing, row_id)
            a = TA.arm(session, row, last)
            session.commit()
        return f"{'≥' if a['dir'] == 'above' else '≤'} the line (checked every 5 min)"
    if abs(level - last) / last < 0.001:
        return "no alert: price is sitting on the line"
    try:
        existing = client.price_reminders()
    except Exception:  # noqa: BLE001 - can't read the list: still try the write
        existing = []
    if duplicate_alert(existing, code, level) is not None:
        return f"an alert at {level:g} already exists"
    up = level > last
    note = f"Line: {label}" if label else "Line"
    _reminder_write(client, code=code, op="ADD", reminder_type="PRICE_UP" if up else "PRICE_DOWN",
                    freq="ONCE", value=level, note=note[:60])
    return f"{'≥' if up else '≤'} {level:,.2f}"


@router.post("/chart_drawings", response_model=ChartDrawingOut)
def add(req: ChartDrawingIn, request: Request = None) -> ChartDrawingOut:  # type: ignore[assignment]
    if req.kind not in _KINDS:
        raise HTTPException(status_code=400, detail=f"unknown kind {req.kind!r}")
    if req.style not in _STYLES:
        raise HTTPException(status_code=400, detail=f"unknown style {req.style!r}")
    if not req.code.strip():
        raise HTTPException(status_code=400, detail="code is required")
    # A trend line is only a line if it has both ends; without them it would
    # save fine and then silently never draw.
    if req.kind == "trendline" and not (req.date1 and req.date2 and req.price2 is not None):
        raise HTTPException(
            status_code=400, detail="a trendline needs date1, date2 and price2"
        )
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        row = ChartDrawing(
            created_at=now,
            updated_at=now,
            code=req.code.strip(),
            kind=req.kind,
            price=req.price,
            price2=req.price2,
            date1=req.date1,
            date2=req.date2,
            color=req.color,
            style=req.style,
            label=_clean_label(req.label),
        )
        if req.origin and req.origin.get("source"):
            o = {k: req.origin.get(k) for k in ("source", "date", "level") if req.origin.get(k)}
            o["source"] = DO.SHORT.get(o["source"], o["source"])  # a chart label's short name
            if not o.get("date"):  # the caller didn't know the call's date: the latest call up to today
                o["date"] = (DO.infer(session, row) or {}).get("date") or now[:10]
            DO.set_origin(row, o)
        session.add(row)
        session.commit()
        row_id = row.id
    note = None
    if req.auto_alert and request is not None:
        try:
            note = _auto_alert(request.app.state.client, row_id)
        except Exception as exc:  # noqa: BLE001 - the line is saved either way
            note = f"no alert: {getattr(exc, 'detail', exc)}"
    with SessionLocal() as session:
        out = _to_out(session.get(ChartDrawing, row_id))
    out.auto_alert = note
    return out


@router.patch("/chart_drawings/{did}", response_model=ChartDrawingOut)
def patch(did: int, body: ChartDrawingPatch) -> ChartDrawingOut:
    with SessionLocal() as session:
        row = session.get(ChartDrawing, did)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.price is not None:
            row.price = body.price
        if body.price2 is not None:
            row.price2 = body.price2
        if body.date1 is not None:
            row.date1 = body.date1
        if body.date2 is not None:
            row.date2 = body.date2
        if body.color is not None:
            row.color = body.color
        if body.style is not None:
            if body.style not in _STYLES:
                raise HTTPException(status_code=400, detail=f"unknown style {body.style!r}")
            row.style = body.style
        # A present-but-empty label clears it, so key on what was actually sent:
        # a drag that only moves the price must not wipe the text.
        if "label" in body.model_fields_set:
            row.label = _clean_label(body.label)
        row.updated_at = datetime.now(timezone.utc).isoformat()
        session.commit()
        return _to_out(row)


@router.post("/chart_drawings/{did}/alert", response_model=ChartDrawingOut)
def arm_alert(did: int, request: Request) -> ChartDrawingOut:
    """Alert when price crosses this trend line (checked every 5 minutes).
    Re-arming a fired or moved line starts it fresh from today's price."""
    with SessionLocal() as session:
        row = session.get(ChartDrawing, did)
        if row is None or row.kind != "trendline":
            raise HTTPException(status_code=404, detail="no such trend line")
        code = row.code
    q = request.app.state.client.quotes([code]).get(code) or {}  # no session open
    price = q.get("last_price")
    if not price:
        raise HTTPException(status_code=503, detail="no live price for this ticker right now")
    with SessionLocal() as session:
        row = session.get(ChartDrawing, did)
        try:
            TA.arm(session, row, float(price))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        session.commit()
        return _to_out(row)


@router.delete("/chart_drawings/{did}/alert", response_model=ChartDrawingOut)
def disarm_alert(did: int) -> ChartDrawingOut:
    with SessionLocal() as session:
        row = session.get(ChartDrawing, did)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        TA.disarm(row)
        session.commit()
        return _to_out(row)


# ---- alerts on a moving average (EMA / SMA): services/ma_alerts.py ----------


@router.get("/ma_alerts")
def list_ma_alerts(code: str) -> list[dict]:
    with SessionLocal() as session:
        return MA.list_for(session, code)


@router.post("/ma_alerts")
def arm_ma_alert(body: dict, request: Request) -> dict:
    """Alert when price crosses a stock's EMA / SMA (checked every 5 minutes).
    Body: {code, kind: 'ema'|'sma', period}. Re-arming starts it fresh."""
    code, kind = str(body.get("code") or ""), str(body.get("kind") or "")
    try:
        period = int(body.get("period") or 0)
    except (TypeError, ValueError):
        period = 0
    if not code or kind not in MA.KINDS or not 1 < period <= 400:
        raise HTTPException(status_code=400, detail="need code, kind (ema|sma) and a period 2-400")
    q = request.app.state.client.quotes([code]).get(code) or {}  # no session open
    price = q.get("last_price")
    if not price:
        raise HTTPException(status_code=503, detail="no live price for this ticker right now")
    with SessionLocal() as session:
        try:
            res = MA.arm(session, code, kind, period, float(price), MA.prev_close_of(q))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        session.commit()
        return res


@router.delete("/ma_alerts/{aid}")
def remove_ma_alert(aid: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(MaAlert).where(MaAlert.id == aid))
        session.commit()
    if not res.rowcount:
        raise HTTPException(status_code=404, detail="not found")
    return {"ok": True}


@router.delete("/chart_drawings/{did}")
def remove(did: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(ChartDrawing).where(ChartDrawing.id == did))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
    return {"ok": True}
