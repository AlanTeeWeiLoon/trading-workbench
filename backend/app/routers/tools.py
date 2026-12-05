"""Tools page — measured inputs for the Growth Projector (services/growth_tools.py).
All reads come from the saved candle cache; the only moomoo call is the
Compare page's one-ticker statement-history load (POST /compare/history)."""
import re

from fastapi import APIRouter, HTTPException, Request

from ..db.database import SessionLocal
from ..services import growth_tools

router = APIRouter()

CODE_PATTERN = re.compile(r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$")


@router.get("/tools/returns")
def tool_returns(code: str = growth_tools.BENCH) -> dict:
    """One ticker's measured monthly returns, CAGR, volatility and drawdown."""
    if not CODE_PATTERN.match(code):
        raise HTTPException(400, "bad code")
    with SessionLocal() as session:
        out = growth_tools.asset_returns(session, code)
    if out is None:
        raise HTTPException(404, f"Less than {growth_tools.MIN_MONTHS} months of saved history for {code}")
    return out


@router.get("/tools/history_codes")
def tool_history_codes(min_years: float = 2.0) -> list[dict]:
    """Tickers with enough saved daily history to measure (the One Stock picker)."""
    with SessionLocal() as session:
        return growth_tools.history_codes(session, min_years)


@router.get("/tools/source_portfolios")
def tool_source_portfolios(hold: int = growth_tools.HOLD, shorts: bool = False) -> list[dict]:
    """Each Insight source's 'buy every bullish call' portfolio, vs SPY. `hold`
    = sessions per call (5 / 10 / 21); `shorts` also sells the bearish calls."""
    with SessionLocal() as session:
        return growth_tools.source_portfolios(session, hold, shorts)


@router.get("/tools/source_portfolio")
def tool_source_portfolio(source: str, hold: int = growth_tools.HOLD, shorts: bool = False) -> dict:
    with SessionLocal() as session:
        out = growth_tools.source_portfolio(session, source, hold, shorts)
    if out is None:
        raise HTTPException(404, f"No scoreable bullish calls for {source}")
    return out


@router.get("/compare/prices")
def compare_prices(codes: str, request: Request) -> dict:
    """Weekly closes of up to 12 tickers for the Compare page (saved candles
    only; tickers without saved history come back in `missing`), with the
    total return beside them. A ticker whose dividends were never read gets
    one paced rehab read first (no history quota)."""
    from ..services import compare_service, splits

    wanted = list(dict.fromkeys(c for c in (x.strip() for x in codes.split(",")) if CODE_PATTERN.match(c)))[:12]
    if not wanted:
        raise HTTPException(400, "no codes")
    unread = [c for c in wanted if splits.dividends(c) is None]
    if unread:
        # before the session opens: never hold a DB transaction across a fetch
        splits.refresh(request.app.state.client, unread, max_age_s=0)
    with SessionLocal() as session:
        return compare_service.prices(session, wanted)


@router.get("/compare/peers")
def compare_peers(code: str, request: Request, limit: int = 8) -> dict:
    """The stock and its closest-sized peers in its moomoo industry plate
    (one plate read + one snapshot; no history quota)."""
    from ..moomoo_client import MoomooError
    from ..services import themes_service

    if not CODE_PATTERN.match(code):
        raise HTTPException(400, "bad code")
    try:
        return themes_service.industry_peers(request.app.state.client, code, max(2, min(limit, 8)))
    except MoomooError as exc:
        raise HTTPException(503, str(exc)) from exc


# Valuation History's business pane (metric_history quarterly metrics)
BUSINESS_LINES = ("rev_g", "eps_g", "gm", "om", "nm", "roic")


@router.get("/stock/valuation_lines")
def stock_valuation_lines(code: str, request: Request) -> dict:
    """The stock page's Valuation History: the lines moomoo has no history
    for, from saved data. P/FCF and P/CF weekly from the saved 40 quarters of
    statements (`statements` false = not loaded yet: POST /compare/history),
    the business behind them quarterly (`business`: revenue / EPS growth,
    margins, ROIC), dividend yield weekly from saved prices + dividends (one rehab read the
    first time, no history quota)."""
    from datetime import date, timedelta

    from ..services import compare_service, metric_history, splits

    if not CODE_PATTERN.match(code):
        raise HTTPException(400, "bad code")
    if splits.dividends(code) is None:
        splits.refresh(request.app.state.client, [code], max_age_s=0)
    with SessionLocal() as session:
        out: dict = {"code": code, "series": {}, "business": {}, "statements": True}
        for m in ("pfcf", "pocf"):
            r = metric_history.series(session, [code], m, 10)
            if code in r["missing"]:
                out["statements"] = False
            else:
                out["series"][m] = r["series"][code]
        # the business behind the multiple, quarterly (dated when reported)
        for m in BUSINESS_LINES:
            r = metric_history.series(session, [code], m, 10)
            if code not in r["missing"]:
                out["business"][m] = r["series"][code]
        dy = compare_service.dividend_yield(session, code)
        if dy is not None:
            since = (date.today() - timedelta(days=round(10 * 365.25))).isoformat()
            out["series"]["dy"] = [p for p in dy if p[0] >= since]
    return out


@router.get("/compare/metric")
def compare_metric(codes: str, metric: str = "pe", years: float = 10) -> dict:
    """One key number over time for each ticker (saved statements + saved
    prices only); tickers without saved statement history come back in
    `missing` (load them with POST /compare/history)."""
    from ..services import metric_history

    if metric not in metric_history.METRICS:
        raise HTTPException(400, "unknown metric")
    wanted = list(dict.fromkeys(c for c in (x.strip() for x in codes.split(",")) if CODE_PATTERN.match(c)))[:12]
    if not wanted:
        raise HTTPException(400, "no codes")
    with SessionLocal() as session:
        return metric_history.series(session, wanted, metric, max(0.0, min(years, 30.0)))


@router.post("/compare/history")
def compare_history(code: str, request: Request, force: bool = False) -> dict:
    """Fetch and save one ticker's 40 quarters of statements (three paced
    moomoo statement calls; not the price-history quota). A fresh saved copy is
    kept unless `force`."""
    from ..services import metric_history

    if not CODE_PATTERN.match(code):
        raise HTTPException(400, "bad code")
    return metric_history.load(request.app.state.client, code, force)


@router.get("/tools/correlation")
def tool_correlation(codes: str, days: int = 365) -> dict:
    """Volatility, correlation and covariance of these tickers' daily returns
    over the last `days` (saved candles only)."""
    from ..services import correlation_tool

    wanted = [c for c in (x.strip() for x in codes.split(",")) if CODE_PATTERN.match(c)][:30]
    if len(wanted) < 2:
        raise HTTPException(400, "need at least two codes")
    with SessionLocal() as session:
        return correlation_tool.correlation(session, wanted, max(60, min(days, 1825)))
