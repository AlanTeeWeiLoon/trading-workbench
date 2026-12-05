"""Candlestick patterns — the read-only reference catalogue plus a scan over the
local candle cache for whichever patterns are printing right now.

The reference (`GET /api/patterns`) drives the Learn pattern pages; the scan
(`POST /api/patterns/scan`) reuses the same detector library the backtest uses,
so the screener and the backtester can never disagree about what a pattern is."""
from fastapi import APIRouter, HTTPException, Request
from sqlalchemy.exc import OperationalError

from ..db.database import SessionLocal
from ..moomoo_client import MoomooError
from ..schemas import (
    BounceShapeDef,
    BounceShapeStats,
    CandleBar,
    CandlePatternDef,
    CandlePatternHit,
    CandleScanBarHit,
    CandleScanBarsRequest,
    CandleScanRequest,
    CandleScanRow,
)
from ..services import candles as C
from ..services.bounce_shape_defs import BOUNCE_SHAPES
from ..services.bounce_shape_stats import compute_bounce_shape_stats
from ..services.candle_defs import CANDLE_PATTERNS, CANDLE_PATTERNS_BY_KEY
from ..services.force_strike_service import Bar, bars_from_rows
from ..services.kline_service import drop_unsettled, get_candles, read_cached

router = APIRouter()

# Lookback for the scan — long enough for the 5-bar trend gate to be meaningful.
_SCAN_START = "2023-01-01"


@router.get("/patterns", response_model=list[CandlePatternDef])
def patterns() -> list[CandlePatternDef]:
    """The full candlestick catalogue (teaching content + schematic diagrams)."""
    return CANDLE_PATTERNS


@router.get("/bounce_shapes", response_model=list[BounceShapeDef])
def bounce_shapes() -> list[BounceShapeDef]:
    """The four EMA-test reversal shapes the Bounce detector recognises
    (PIN / TWO_CANDLE / TRADE_THROUGH / RECLAIM) — teaching content + diagrams,
    linked from the Bounce trade & strategy views."""
    return BOUNCE_SHAPES


@router.get("/bounce_shapes/stats", response_model=BounceShapeStats)
def bounce_shape_stats() -> BounceShapeStats:
    """Each shape's realised win rate, computed from the user's SAVED bounce
    backtests (attributes each saved trade to the shape that triggered it)."""
    with SessionLocal() as session:
        return compute_bounce_shape_stats(session)


def _hit_to_out(hit: C.PatternHit, bars: list[C.Bar]) -> CandlePatternHit:
    """Attach the real OHLC of the formation so the UI can draw the actual bars."""
    span_bars = bars[hit.end_index - hit.span + 1 : hit.end_index + 1]
    definition = CANDLE_PATTERNS_BY_KEY.get(hit.key)
    return CandlePatternHit(
        key=hit.key,
        name_en=definition.name_en if definition else hit.key,
        direction=hit.direction,
        category=hit.category,
        span=hit.span,
        date=hit.date,
        trend=hit.trend,
        strong=hit.strong,
        contexts=hit.contexts,
        bars=[CandleBar(o=b.o, h=b.h, l=b.l, c=b.c) for b in span_bars],
    )


@router.post("/patterns/scan", response_model=list[CandleScanRow])
def scan(request: Request, req: CandleScanRequest) -> list[CandleScanRow]:
    """For each code, the patterns whose last bar falls in the final `within`
    bars — 'what is printing now'. New codes cost one quota'd candle download."""
    bad = [k for k in req.keys if k not in CANDLE_PATTERNS_BY_KEY]
    if bad:
        raise HTTPException(status_code=422, detail=f"unknown pattern keys: {bad}")
    if len(req.codes) > 30:
        raise HTTPException(status_code=422, detail="at most 30 codes per scan")

    client = request.app.state.client
    out: list[CandleScanRow] = []
    try:
        with SessionLocal() as session:
            for code in req.codes:
                try:
                    rows = get_candles(client, session, code, _SCAN_START)
                except MoomooError:
                    rows = read_cached(session, code, _SCAN_START)
                # Settled bars only, same as the strategy scans: a pattern on
                # a forming candle can be gone by the close.
                bars = bars_from_rows(drop_unsettled(rows), req.timeframe)
                hits = C.detect_recent(
                    bars, keys=req.keys or None,
                    require_trend=req.require_trend, within=req.within,
                )
                if hits:
                    out.append(CandleScanRow(
                        code=code,
                        hits=[_hit_to_out(h, bars) for h in hits],
                    ))
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")
    return out


@router.post("/patterns/scan_bars", response_model=list[CandleScanBarHit])
def scan_bars(req: CandleScanBarsRequest) -> list[CandleScanBarHit]:
    """Detect EVERY candlestick pattern across a supplied bar series — the Chart
    Scan page sends the exact OHLC a chart drew, and this runs the same detector
    the backtest/Learn use. Pure (no cache, no network); anchored to `end_index`
    so the UI can annotate the precise candle(s)."""
    bad = [k for k in req.keys if k not in CANDLE_PATTERNS_BY_KEY]
    if bad:
        raise HTTPException(status_code=422, detail=f"unknown pattern keys: {bad}")
    bars = [Bar(b.date, b.o, b.h, b.l, b.c, 0.0) for b in req.bars]
    hits = C.find_all(bars, keys=req.keys or None, require_trend=req.require_trend)
    out: list[CandleScanBarHit] = []
    for hit, _idx in hits:
        definition = CANDLE_PATTERNS_BY_KEY.get(hit.key)
        out.append(CandleScanBarHit(
            key=hit.key,
            name_en=definition.name_en if definition else hit.key,
            direction=hit.direction,
            category=hit.category,
            span=hit.span,
            end_index=hit.end_index,
            date=hit.date,
            trend=hit.trend,
            strong=hit.strong,
        ))
    return out
