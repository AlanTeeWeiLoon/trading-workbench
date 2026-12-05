"""Rankings page: leaderboards built from saved data (services/rankings.py)."""
from fastapi import APIRouter, HTTPException, Request

from ..services import rankings

router = APIRouter()

UNIVERSES = {"all", "sp500", "watchlist"}


@router.get("/rankings")
def get_rankings(universe: str = "all", min_cap: float = 0) -> dict:
    """Every board's top 50 for one universe and size floor (USD billions)."""
    if universe not in UNIVERSES:
        raise HTTPException(400, "universe must be all, sp500 or watchlist")
    return rankings.boards(universe, max(0.0, min_cap))


@router.post("/rankings/backfill")
def rankings_backfill(request: Request) -> dict:
    """Fetch the earnings-calendar weeks the cache never saw (paced, background)."""
    return rankings.start_backfill(request.app.state.client)


@router.post("/rankings/measure")
def rankings_measure() -> dict:
    """Re-run the board measurement now (it also runs weekly on its own)."""
    rankings.start_measure()
    return rankings.measure_status()
