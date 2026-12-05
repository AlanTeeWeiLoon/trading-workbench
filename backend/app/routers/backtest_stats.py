"""Measured backtest win-rate stats — unbiased aggregates recorded on every run.

Read-only aggregation endpoints plus a reset. Recording happens in the strategy
backtest endpoint (see routers/strategies.py). Pure SQLite; no moomoo access.
"""
from fastapi import APIRouter

from ..db.database import SessionLocal
from ..services import strategy_toggle
from ..schemas import (
    BacktestEmaRankingTf,
    BacktestStatByStock,
    BacktestStatByStrategy,
    BacktestStatTopStock,
)
from ..services.backtest_stats import (
    available_timeframes,
    ema_rankings,
    reset_stats,
    stats_by_stock,
    stats_by_strategy,
    top_stocks,
)

router = APIRouter()


@router.get("/backtest_stats/by_strategy", response_model=list[BacktestStatByStrategy])
def by_strategy(timeframe: str | None = None) -> list[BacktestStatByStrategy]:
    with SessionLocal() as session:
        cur = strategy_toggle.active_bounce(session)  # switched-off strategies aren't shown
        return [r for r in stats_by_strategy(session, timeframe) if strategy_toggle.is_on(r.strategy_id, active=cur)]


@router.get("/backtest_stats/timeframes", response_model=list[str])
def timeframes() -> list[str]:
    with SessionLocal() as session:
        return available_timeframes(session)


@router.get("/backtest_stats/by_stock", response_model=list[BacktestStatByStock])
def by_stock(code: str) -> list[BacktestStatByStock]:
    with SessionLocal() as session:
        cur = strategy_toggle.active_bounce(session)
        return [r for r in stats_by_stock(session, code) if strategy_toggle.is_on(r.strategy_id, active=cur)]


@router.get("/backtest_stats/top_stocks", response_model=list[BacktestStatTopStock])
def top_stocks_ep(
    strategy_id: str,  # one id, or several comma-separated (a whole family)
    direction: str = "LONG",
    timeframe: str | None = None,
    limit: int = 6,
) -> list[BacktestStatTopStock]:
    """Stocks with the best measured win rate for the strategy id(s) — the
    proven-name fallback tier for the Strategies page's live recommendations."""
    ids = [s for s in (strategy_id.split(",") if strategy_id else []) if s]
    with SessionLocal() as session:
        return top_stocks(session, strategy_toggle.only_on(ids, session), direction, timeframe, limit)


@router.get("/backtest_stats/ema_rankings", response_model=list[BacktestEmaRankingTf])
def ema_rankings_ep(
    strategy_id: str,  # one id, or several comma-separated (a whole family)
    direction: str = "LONG",
) -> list[BacktestEmaRankingTf]:
    """Per-EMA win rate & expectancy by timeframe, from isolated per-EMA runs —
    the pinned 'which EMA works best' board (Bounce family)."""
    ids = [s for s in (strategy_id.split(",") if strategy_id else []) if s]
    with SessionLocal() as session:
        return ema_rankings(session, strategy_toggle.only_on(ids, session), direction)


@router.delete("/backtest_stats")
def reset(
    code: str | None = None,
    strategy_id: str | None = None,
    timeframe: str | None = None,
) -> dict:
    """Reset measured stats. No params = wipe all; otherwise scoped to the given
    ticker / strategy / timeframe (any combination)."""
    with SessionLocal() as session:
        removed = reset_stats(session, code, strategy_id, timeframe)
        return {"ok": True, "removed": removed}
