"""On-demand moomoo data (services/market_extras.py): a GET shows what's saved
(no moomoo call), a POST Check fetches fresh. Stock panels use /extras/{code};
the Dashboard's macro + market lists use /market_extras."""
from fastapi import APIRouter, HTTPException, Request

from ..services import market_extras as X

router = APIRouter()


def _kinds(raw: str | None, allowed: tuple[str, ...]) -> tuple[str, ...]:
    if not raw:
        return allowed
    kinds = tuple(k for k in raw.split(",") if k)
    bad = [k for k in kinds if k not in allowed]
    if bad:
        raise HTTPException(status_code=400, detail=f"unknown kind: {', '.join(bad)}")
    return kinds


def _code(code: str) -> str:
    code = code.strip().upper()
    return code if "." in code else f"US.{code}"


@router.get("/extras/{code}")
def extras_saved(code: str, kinds: str | None = None) -> dict:
    """Saved Morningstar / short interest / money flow / ratings / valuation /
    business answers for one stock, each with when it was fetched."""
    return X.saved(_code(code), _kinds(kinds, X.STOCK_KINDS))


@router.post("/extras/{code}/check")
def extras_check(code: str, request: Request, kinds: str | None = None) -> dict:
    """Fetch the named kinds fresh from moomoo (no history quota) and save them."""
    return X.check(request.app.state.client, _code(code), _kinds(kinds, X.STOCK_KINDS))


@router.get("/market_extras")
def market_extras_saved(kinds: str | None = None) -> dict:
    """Saved Fed odds + economic calendar (macro) and market lists."""
    return X.saved(X.MARKET, _kinds(kinds, X.MARKET_KINDS))


@router.post("/market_extras/check")
def market_extras_check(request: Request, kinds: str | None = None) -> dict:
    return X.check(request.app.state.client, X.MARKET, _kinds(kinds, X.MARKET_KINDS))
