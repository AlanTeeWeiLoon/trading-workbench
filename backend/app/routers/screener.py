"""Screener: server-side stock filtering via moomoo (read-only market data)
plus locally-saved presets. moomoo's servers scan the market, so no bulk
price data ever needs downloading."""
import json
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from ..db.database import SessionLocal
from ..db.models import ScreenerPreset
from ..moomoo_client import MoomooError
from ..screener_quick import CATEGORIES, QUICK_SCREENS
from ..services import chart_patterns, pattern_screen, pattern_stats, screener_plus
from ..schemas import (
    ScreenerPresetIn,
    ScreenerPresetOut,
    ScreenerResult,
    ScreenerRow,
    ScreenerSetups,
    ScreenerSetupsRequest,
    ScreenerSpec,
)

log = logging.getLogger("screener")

router = APIRouter()
from ..services.share_class import fold


@router.post("/screener/run", response_model=ScreenerResult)
def run(request: Request, spec: ScreenerSpec) -> ScreenerResult:
    client = request.app.state.client
    try:
        with SessionLocal() as session:
            out = screener_plus.run(client, session, spec.model_dump())
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"screener failed: {exc}")
    return ScreenerResult(
        all_count=out["all_count"],
        last_page=out["last_page"],
        rows=[ScreenerRow(**r) for r in fold(out["rows"]) if r.get("code")],
        scanned=out.get("scanned"),
        capped=out.get("capped", False),
        ignored=out.get("ignored", []),
    )


@router.post("/screener/setups", response_model=ScreenerSetups)
def setups(body: ScreenerSetupsRequest) -> ScreenerSetups:
    """Which of these codes is a Thirty Turn / Bounce setup right now — SAVED
    daily candles only (no download, no history quota)."""
    try:
        with SessionLocal() as session:
            return ScreenerSetups(**screener_plus.setups(session, body.codes))
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


class PatternScanRequest(BaseModel):
    codes: list[str] | None = None  # None = every ticker with saved daily bars
    patterns: list[str] | None = None  # None = all (chart_patterns.PATTERNS)
    statuses: list[str] | None = None  # forming / breakout (None = both)
    fetch: int = Field(default=0, ge=0, le=40)  # download bars for up to N tickers missing them


@router.get("/screener/patterns")
def pattern_catalog() -> dict:
    """The chart patterns the Pattern Screener can find."""
    return {"patterns": [{"key": k, "name": n, "direction": d} for k, (n, d) in chart_patterns.PATTERNS.items()]}


@router.post("/screener/patterns")
def pattern_scan(request: Request, body: PatternScanRequest) -> dict:
    """Chart patterns forming or breaking out now, from SAVED daily candles
    (`fetch` may download a few missing tickers, keeping a quota reserve)."""
    try:
        with SessionLocal() as session:
            return pattern_screen.scan(
                request.app.state.client, session, body.codes, body.patterns, body.statuses, body.fetch
            )
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.get("/screener/patterns/stats")
def pattern_stats_get() -> dict:
    """Each pattern's measured target-before-stop rate vs a random-day baseline
    (services/pattern_stats.py); starts the first measurement if none exists."""
    out = pattern_stats.status()
    if out["stats"] is None and not out["running"] and not out["error"]:
        pattern_stats.start()
        out["running"] = True
    return out


@router.post("/screener/patterns/stats")
def pattern_stats_run() -> dict:
    """Re-measure in the background (~75 s of CPU over the candle cache, no quota)."""
    started = pattern_stats.start()
    return {**pattern_stats.status(), "running": True, "started": started}


@router.get("/screener/quick")
def quick_screens() -> dict:
    """The one-click Quick Screens catalogue (app/screener_quick.py)."""
    return {"categories": CATEGORIES, "screens": QUICK_SCREENS}


@router.get("/screener/history_quota")
def history_quota(request: Request, detail: bool = False) -> dict:
    """moomoo's remaining historical-K-line download quota (distinct stocks) —
    what the Screening Funnel spends when it scans NEW tickers. Reading it does
    not consume it."""
    client = request.app.state.client
    try:
        return client.history_kl_quota(detail=detail)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"quota check failed: {exc}")


@router.get("/screener/presets", response_model=list[ScreenerPresetOut])
def presets() -> list[ScreenerPresetOut]:
    try:
        with SessionLocal() as session:
            rows = (
                session.execute(select(ScreenerPreset).order_by(ScreenerPreset.name))
                .scalars()
                .all()
            )
            return [
                ScreenerPresetOut(
                    id=r.id, name=r.name, spec=ScreenerSpec(**json.loads(r.spec))
                )
                for r in rows
            ]
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.post("/screener/presets", response_model=ScreenerPresetOut)
def save_preset(preset: ScreenerPresetIn) -> ScreenerPresetOut:
    try:
        with SessionLocal() as session:
            row = session.execute(
                select(ScreenerPreset).where(ScreenerPreset.name == preset.name)
            ).scalar_one_or_none()
            if row is None:
                row = ScreenerPreset(
                    name=preset.name,
                    spec=preset.spec.model_dump_json(),
                    created_at=datetime.now(timezone.utc).isoformat(),
                )
                session.add(row)
            else:
                row.spec = preset.spec.model_dump_json()  # same name = update
            session.commit()
            return ScreenerPresetOut(id=row.id, name=row.name, spec=preset.spec)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.delete("/screener/presets/{preset_id}")
def delete_preset(preset_id: int) -> dict:
    try:
        with SessionLocal() as session:
            row = session.get(ScreenerPreset, preset_id)
            if row is None:
                raise HTTPException(status_code=404, detail="preset not found")
            session.delete(row)
            session.commit()
            return {"ok": True}
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")
