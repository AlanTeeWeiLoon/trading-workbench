"""Strategy definitions (read-only registry, transcribed from the user's
strategy document) plus formation scans over the local candle cache."""
import logging

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.exc import OperationalError

from ..db.database import SessionLocal
from ..schemas import (
    BacktestRequest,
    BacktestResult,
    BfbMatch,
    BounceMatch,
    ChartSignal,
    ChartSignalsRequest,
    FsMatch,
    PatternExitQuality,
    ScanRequest,
    SetupState,
    StrategyDef,
    ThirtyTurnMatch,
)
from ..services.backtest_service import run_backtest, run_pattern_exit_quality
from ..services.backtest_stats import record_backtest_stats
from ..services.pattern_exit_stats import (
    pattern_exit_board,
    record_pattern_exit_stats,
    reset_pattern_exit_stats,
)
from ..services.bfb_service import scan as bfb_scan
from ..services.chart_signals import chart_signals, setup_match
from ..services.thirty_turn_service import scan as tt_scan
from ..services.bounce_service import scan as bounce_scan
from ..services.force_strike_service import scan as fs_scan
from ..services.force_strike_service import scan_setups as fs_scan_setups
from ..services import strategy_toggle
from ..strategy_defs import STRATEGIES

log = logging.getLogger("strategies")
router = APIRouter()

def _bounce_basic_scan(client, session, codes, timeframe, cache_only=False):
    """Bounce with rule 1 (the confirmed EMA-stack trend) switched off."""
    return bounce_scan(
        client, session, codes, timeframe, require_stack=False, cache_only=cache_only
    )


# Strategies with a formation scanner / backtest engine wired up.
_SCANNERS = {
    "bullish_force_strike": fs_scan,
    "bounce": bounce_scan,
    "bounce_basic": _bounce_basic_scan,
    # Aggressive shares Basic's detector — the entry method only differs in the
    # backtest engine, so the setup scan is identical.
    "bounce_aggressive": _bounce_basic_scan,
    "breakout_from_base": bfb_scan,
    "thirty_turn": tt_scan,
}
_BACKTESTABLE = {
    "bullish_force_strike",
    "bounce",
    "bounce_basic",
    "bounce_aggressive",
    "breakout_from_base",
    "thirty_turn",
    "candle_reversal",
}


@router.get("/strategies", response_model=list[StrategyDef])
def strategies() -> list[StrategyDef]:
    """The switched-ON strategies (a Bounce variant that's off is left out, so
    the Strategies page, Backtest picker and offline copy never show it)."""
    cur = strategy_toggle.active_bounce()
    return [s for s in STRATEGIES if strategy_toggle.is_on(s.id, active=cur)]


class StrategyToggleIn(BaseModel):
    bounce_active: str | None  # a Bounce variant id, or null = all Bounce off


@router.get("/strategy_toggles")
def get_strategy_toggles() -> dict:
    return strategy_toggle.state()


@router.put("/strategy_toggles")
def put_strategy_toggles(body: StrategyToggleIn) -> dict:
    """One Bounce variant on at a time (turning one on turns the others off)."""
    try:
        strategy_toggle.set_active_bounce(body.bounce_active or None)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    from ..services import signal_summary

    signal_summary.clear_detect_cache()
    return strategy_toggle.state()


@router.post("/strategies/{strategy_id}/scan", response_model=None)
def scan(
    request: Request, strategy_id: str, req: ScanRequest
) -> list[FsMatch] | list[BounceMatch] | list[BfbMatch] | list[ThirtyTurnMatch]:
    """Scan codes for the strategy's bar formation using cached candles
    (new codes trigger one quota'd download each — hence the 30-code cap)."""
    scanner = _SCANNERS.get(strategy_id)
    if scanner is None:
        raise HTTPException(status_code=404, detail=f"no scanner for {strategy_id!r}")
    if not strategy_toggle.is_on(strategy_id):
        return []  # switched off in Preferences / Strategies
    client = request.app.state.client
    try:
        with SessionLocal() as session:
            return scanner(client, session, req.codes, req.timeframe, cache_only=req.cache_only)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.post("/strategies/{strategy_id}/scan_setups", response_model=list[SetupState])
def scan_setups(request: Request, strategy_id: str, req: ScanRequest) -> list[SetupState]:
    """Actionable Force Strike chances for the codes: fresh triggers (EXE within
    the last ~2 bars, not yet stopped out) plus armed/watching coils. Stale or
    already-failed setups are dropped — the funnel shows only what's tradable."""
    if strategy_id != "bullish_force_strike":
        raise HTTPException(status_code=404, detail=f"no setup scanner for {strategy_id!r}")
    client = request.app.state.client
    try:
        with SessionLocal() as session:
            return fs_scan_setups(client, session, req.codes, req.timeframe)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.post("/strategies/{strategy_id}/backtest", response_model=BacktestResult)
def backtest(request: Request, strategy_id: str, req: BacktestRequest) -> BacktestResult:
    """Replay the strategy's rules over cached candles and score it (new codes
    trigger one quota'd download each — hence the 30-code cap)."""
    if strategy_id not in _BACKTESTABLE:
        raise HTTPException(status_code=404, detail=f"no backtest for {strategy_id!r}")
    client = request.app.state.client
    try:
        with SessionLocal() as session:
            result = run_backtest(client, session, req, strategy_id)
            # Record unbiased win-rate stats for EVERY run. Never let a stats
            # hiccup break the backtest the user actually asked for.
            try:
                record_backtest_stats(session, req, strategy_id, result)
            except Exception:  # noqa: BLE001
                log.exception("recording backtest stats failed for %s", strategy_id)
            # Accumulate the per-pattern EXIT win-rate too (baseline sim), so the
            # exit-pattern board grows with every run like the strategy board.
            try:
                record_pattern_exit_stats(client, session, req, strategy_id)
            except Exception:  # noqa: BLE001
                log.exception("recording pattern-exit stats failed for %s", strategy_id)
            return result
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.post(
    "/strategies/{strategy_id}/pattern_exit_quality",
    response_model=list[PatternExitQuality],
)
def pattern_exit_quality(
    request: Request, strategy_id: str, req: BacktestRequest
) -> list[PatternExitQuality]:
    """Per candlestick pattern, how good it would be to EXIT on it — measured
    over the baseline run of THIS setup. Feeds the exit-pattern picker so the
    user chooses patterns by their actual good-exit rate on what they're testing."""
    if strategy_id not in _BACKTESTABLE:
        raise HTTPException(status_code=404, detail=f"no backtest for {strategy_id!r}")
    client = request.app.state.client
    try:
        with SessionLocal() as session:
            return run_pattern_exit_quality(client, session, req, strategy_id)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.get("/pattern_exit_stats", response_model=list[PatternExitQuality])
def pattern_exit_stats(
    timeframe: str | None = None, strategy_id: str | None = None
) -> list[PatternExitQuality]:
    """The ACCUMULATED per-pattern exit win-rate, recorded across every backtest
    run (optionally scoped to a timeframe / strategy). Unlike pattern_exit_quality
    this is not tied to one setup — it's the pattern's lifetime good-exit rate."""
    with SessionLocal() as session:
        return pattern_exit_board(session, timeframe=timeframe, strategy_id=strategy_id)


@router.delete("/pattern_exit_stats")
def clear_pattern_exit_stats(
    strategy_id: str | None = None, timeframe: str | None = None
) -> dict:
    """Wipe recorded exit-pattern stats (optionally scoped). Resets the board."""
    with SessionLocal() as session:
        removed = reset_pattern_exit_stats(session, strategy_id=strategy_id, timeframe=timeframe)
    return {"removed": removed}


@router.post("/chart_signals", response_model=list[ChartSignal])
def chart_signals_route(req: ChartSignalsRequest) -> list[ChartSignal]:
    """Every past Thirty Turn / Bounce / BFB / Force Strike signal on one stock —
    the stock chart's Signals markers. Cache-only (no quota); a POST because it
    runs four detectors over ~1000 bars."""
    try:
        with SessionLocal() as session:
            return chart_signals(session, req.code, req.timeframe)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")


@router.get("/setup_match/{code}")
def setup_match_route(code: str, strategy: str, timeframe: str = "DAY", date: str | None = None) -> dict:
    """The detector match behind one setup — drawn annotated (every rule) when
    the Signal Summary's Verify on Chart opens. Cache-only (no quota)."""
    if timeframe not in ("DAY", "WEEK"):
        raise HTTPException(status_code=422, detail="timeframe must be DAY or WEEK")
    try:
        with SessionLocal() as session:
            return setup_match(session, code.upper(), strategy, timeframe, date)
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")
