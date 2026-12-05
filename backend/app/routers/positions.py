from fastapi import APIRouter, HTTPException, Query, Request

from ..moomoo_client import MoomooError
from ..schemas import Account, AccountSummary, Position

router = APIRouter()


def _f(v) -> float | None:
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


@router.get("/account_summary", response_model=AccountSummary)
def account_summary(
    request: Request, account: Account = Query(default="paper")
) -> AccountSummary:
    """Cash / total assets / market value for the account (read-only)."""
    try:
        r = request.app.state.client.account_summary(account)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return AccountSummary(
        account=account,
        cash=_f(r.get("cash")),
        total_assets=_f(r.get("total_assets")),
        market_val=_f(r.get("market_val")),
        currency=r.get("currency"),
    )


@router.get("/positions", response_model=list[Position])
def positions(
    request: Request, account: Account = Query(default="paper")
) -> list[Position]:
    try:
        rows = request.app.state.client.positions(account)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return [_position(r) for r in rows]


def _position(r: dict) -> Position:
    qty = float(r.get("qty") or 0)
    price = _f(r.get("nominal_price"))
    diluted = _f(r.get("diluted_cost")) or _f(r.get("cost_price"))
    avg = _f(r.get("average_cost")) or diluted
    if avg == diluted:  # no separate average cost reported: both bases agree
        pl, ratio = _f(r.get("pl_val")), _f(r.get("pl_ratio"))
    else:
        pl = _f(r.get("unrealized_pl"))
        if pl is None and price is not None and avg is not None:
            pl = (price - avg) * qty
        ratio = _f(r.get("pl_ratio_avg_cost"))
        if ratio is None and price is not None and avg:
            ratio = (price / avg - 1) * 100 * (1 if qty >= 0 else -1)
    return Position(
        code=r.get("code") or "",
        name=r.get("stock_name"),
        qty=qty,
        can_sell_qty=r.get("can_sell_qty"),
        cost_price=avg,
        current_price=price,
        market_val=r.get("market_val"),
        pl_val=pl,
        pl_ratio=ratio,
        today_pl_val=_f(r.get("today_pl_val")),
        currency=r.get("currency"),
        diluted_cost=diluted,
        diluted_pl_val=_f(r.get("pl_val")),
        diluted_pl_ratio=_f(r.get("pl_ratio")),
        realized_pl=_f(r.get("realized_pl")),
    )
