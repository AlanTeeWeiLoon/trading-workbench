import logging
import re
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request
from sqlalchemy.exc import OperationalError

from ..config import settings
from ..db.database import SessionLocal
from ..moomoo_client import MoomooError
from ..schemas import (
    Alert,
    AlertIn,
    AlertPatch,
    AlertSuggestion,
    AlertSuggestionFeed,
    TechSignal,
    CandlePoint,
    EarningsInfo,
    FinancialSeries,
    Quote,
    StockInfo,
)

# Economic-moat estimate from return on equity. This is a transparent heuristic
# (moomoo exposes no moat rating), so thresholds stay simple and are labelled as
# an estimate in the UI.
def _moat(roe: float | None) -> str | None:
    if roe is None:
        return None
    if roe >= 20:
        return "WIDE"
    if roe >= 10:
        return "NARROW"
    return "NONE"
from ..services import alert_history, financials_cache, suggestion_cache, tech_signals, themes_service
from ..services.fundamentals_service import earnings_info
from ..services.kline_service import get_candles, period_for, read_cached, store_period

log = logging.getLogger("market")

router = APIRouter()

CODE_PATTERN = r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$"


def _f(v) -> float | None:
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


# moomoo returns no "created at" for a price reminder, but its key is a
# snowflake-style int64: the leading 13 digits are a millisecond epoch and the
# rest a per-millisecond sequence. That is an INFERENCE from the id shape, not
# a documented field, so it was MEASURED before it was shipped: a reminder was
# created against the live account and its key decoded to within 0.2 s of the
# wall clock, and all 171 existing reminders are 19 digits decoding into the
# past, clustered on the days alerts were actually added. A key that doesn't fit the
# shape, or decodes outside a sane window, reports NOTHING - an unlabelled row
# is honest, "added in 2041" is a confident wrong answer.
_KEY_DIGITS = 19
_KEY_EPOCH_DIGITS = 13
_KEY_FLOOR = datetime(2015, 1, 1, tzinfo=timezone.utc)


def created_at_from_key(key: object) -> str | None:
    """When a reminder was created, read out of its moomoo id (UTC ISO-8601)."""
    text = str(key or "")
    if len(text) != _KEY_DIGITS or not text.isdigit():
        return None
    try:
        when = datetime.fromtimestamp(int(text[:_KEY_EPOCH_DIGITS]) / 1000, timezone.utc)
    except (OverflowError, OSError, ValueError):
        return None
    # A day of slack for clock skew between here and moomoo's servers.
    if not _KEY_FLOOR <= when <= datetime.now(timezone.utc) + timedelta(days=1):
        return None
    return when.isoformat()


@router.get("/alerts", response_model=list[Alert])
def alerts(request: Request) -> list[Alert]:
    """Every price reminder on the account, with its live distance."""
    client = request.app.state.client
    try:
        rows = client.price_reminders()
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"alerts fetch failed: {exc}")
    codes = sorted({str(r.get("code")) for r in rows if r.get("code")})
    try:
        prices = client.snapshots(codes)
    except MoomooError as exc:
        log.warning("alert snapshots failed (distances hidden): %s", exc)
        prices = {}
    # Every read is also a chance to notice a fire (see services/alert_history).
    # After the network calls, never around them.
    try:
        with SessionLocal() as session:
            alert_history.observe(session, rows)
            fires = alert_history.fired(session)
    except OperationalError as exc:
        log.warning("alert history unavailable: %s", exc)
        fires = {}
    out: list[Alert] = []
    for r in rows:
        code = r.get("code")
        if not code:
            continue
        key = r.get("key")
        out.append(
            Alert(
                code=str(code),
                # str(), never int: see schemas.Alert.key — these are int64 and
                # a JSON number would round them in the browser.
                key=str(key) if key is not None else None,
                name=r.get("stock_name") or r.get("name"),
                reminder_type=str(r.get("reminder_type") or "") or None,
                freq=str(r.get("reminder_freq") or "") or None,
                value=_f(r.get("value")),
                enabled=bool(r.get("enable")) if r.get("enable") is not None else None,
                note=r.get("note") or None,
                last_price=_f(prices.get(str(code))),
                created_at=created_at_from_key(key),
                fired_at=fires.get(str(key), (None, None))[0],
                fired_after=fires.get(str(key), (None, None))[1],
            )
        )
    return out


# The reminder types this app offers. moomoo supports a dozen more (volume,
# turnover, bid/ask size), but a price dashboard that quietly accepted
# TURNOVER_UP would also have to explain its 10-unit rounding and its
# shares-not-lots convention, so the picker stays on the four PRICE types and
# anything else is still editable in the moomoo app.
ALERT_TYPES = {"PRICE_UP", "PRICE_DOWN", "BID_PRICE_UP", "ASK_PRICE_DOWN"}
ALERT_FREQS = {"ONCE", "ONCE_A_DAY", "ALWAYS"}


def _reminder_write(client, **kwargs) -> str:
    """Shared error handling for the four write endpoints."""
    try:
        return client.set_price_reminder(**kwargs)
    except MoomooError as exc:
        # moomoo caps reminders at 10 per stock per type; surfacing that as a
        # 502 would read as "the dashboard broke" rather than "you are at the
        # limit", so a rejection the user can act on comes back as a 400.
        text = str(exc)
        status = 400 if "limit" in text.lower() or "exceed" in text.lower() else 502
        raise HTTPException(status_code=status, detail=f"alert write failed: {text}")


@router.get("/alerts/suggestions", response_model=AlertSuggestionFeed)
def alert_suggestions(
    request: Request,
    background: BackgroundTasks,
    days: int = Query(21, ge=1, le=120),
    refresh: bool = Query(False, description="force a rebuild even if the inputs are unchanged"),
) -> AlertSuggestionFeed:
    """Levels worth an alert, from the analyst plans and the fair-value import.

    Served from the cache and never blocking. Building the shortlist takes
    about a minute — a watchlist sweep plus a quote on every followed stock —
    which is three times the browser's read timeout, so this used to answer
    "signal timed out" while the work carried on behind it and the poll started
    it over. Now the request returns whatever is stored, and a rebuild is
    scheduled behind the response when the inputs have actually changed (a new
    video note, a new fair-value import) or the stored distances have aged out.

    `refresh=1` forces one — the panel's Refresh button.
    """
    with SessionLocal() as session:
        state = suggestion_cache.snapshot(session, days)
    building = state["building"]
    if (state["stale"] or refresh) and suggestion_cache.claim(days):
        background.add_task(
            suggestion_cache.rebuild, request.app.state.client, days, state["want"]
        )
        building = True
    return AlertSuggestionFeed(
        items=[AlertSuggestion(**it) for it in state["items"]],
        generated_at=state["generated_at"],
        building=building,
        stale=state["stale"] or refresh,
        error=state["error"],
    )


def duplicate_alert(rows: list[dict], code: str, value: float) -> dict | None:
    """An existing reminder on this ticker at the same price (within 0.1%),
    whatever its direction or state - one alert per price."""
    for r in rows:
        v = _f(r.get("value"))
        if str(r.get("code") or "").upper() == code.upper() and v and abs(v / value - 1) < 0.001:
            return r
    return None


@router.post("/alerts", response_model=Alert, status_code=201)
def create_alert(body: AlertIn, request: Request) -> Alert:
    """Add a price reminder. Writes to moomoo, which owns the alert."""
    if body.reminder_type.upper() not in ALERT_TYPES:
        raise HTTPException(status_code=400, detail=f"unsupported type: {body.reminder_type}")
    if body.freq.upper() not in ALERT_FREQS:
        raise HTTPException(status_code=400, detail=f"unsupported frequency: {body.freq}")
    if body.value <= 0:
        raise HTTPException(status_code=400, detail="alert price must be above zero")
    try:
        existing = request.app.state.client.price_reminders()
    except Exception as exc:  # noqa: BLE001 - can't read the list: don't block the write
        log.info("duplicate-alert check skipped: %s", exc)
        existing = []
    dup = duplicate_alert(existing, body.code, body.value)
    if dup is not None:
        state = "active" if dup.get("enable") else "paused"
        raise HTTPException(
            status_code=409,
            detail=f"An alert at {_f(dup.get('value')):g} is already set on {body.code.split('.')[-1]} ({state}) - edit that one instead",
        )
    key = _reminder_write(
        request.app.state.client,
        code=body.code,
        op="ADD",
        reminder_type=body.reminder_type.upper(),
        freq=body.freq.upper(),
        value=body.value,
        note=body.note or "",
    )
    out = Alert(
        code=body.code,
        key=key,
        reminder_type=body.reminder_type.upper(),
        freq=body.freq.upper(),
        value=body.value,
        enabled=True,
        note=body.note or None,
        created_at=created_at_from_key(key),
    )
    # The level now has an alert, so it is no longer a suggestion. Struck from
    # the cached shortlist directly (DB only) rather than by a rebuild, which
    # would cost a quote sweep to remove one row - and without it the level
    # would reappear on the next visit for up to MAX_AGE.
    with SessionLocal() as session:
        suggestion_cache.strike(session, body.code, body.value)
    return out


@router.patch("/alerts/{key}", status_code=204)
def update_alert(key: str, body: AlertPatch, request: Request) -> None:
    """Edit one reminder: its price/note/frequency, and/or enable-disable.

    `code` comes from the query string because moomoo keys a reminder by
    (code, key), not by key alone.
    """
    code = request.query_params.get("code")
    if not code:
        raise HTTPException(status_code=400, detail="code is required")
    client = request.app.state.client
    if body.freq is not None and body.freq.upper() not in ALERT_FREQS:
        raise HTTPException(status_code=400, detail=f"unsupported frequency: {body.freq}")
    if body.value is not None and body.value <= 0:
        raise HTTPException(status_code=400, detail="alert price must be above zero")

    # Order matters: MODIFY first, then the enable/disable op. Doing it the
    # other way round means a reminder that was just re-enabled can be left
    # disabled again by a MODIFY that carries the old state.
    if body.value is not None or body.note is not None or body.freq is not None:
        # MODIFY rewrites the reminder wholesale, so the caller restates the
        # type it wants kept. Inferring it here would mean re-reading the list
        # from moomoo (two markets and a 3.2 s pause) on every edit.
        if not body.reminder_type or body.reminder_type.upper() not in ALERT_TYPES:
            raise HTTPException(status_code=400, detail="reminder_type is required to edit")
        _reminder_write(
            client,
            code=code,
            op="MODIFY",
            key=int(key),
            reminder_type=body.reminder_type.upper(),
            freq=body.freq.upper() if body.freq else None,
            value=body.value,
            note=body.note,
        )
    if body.enabled is not None:
        # Marked BEFORE the write: the alert-watch thread may read the list the
        # moment moomoo applies it, and a pause from here must not read as a fire.
        with SessionLocal() as session:
            alert_history.mark_app_toggle(session, key, code, body.enabled)
        _reminder_write(
            client, code=code, op="ENABLE" if body.enabled else "DISABLE", key=int(key)
        )


@router.delete("/alerts/{key}", status_code=204)
def delete_alert(key: str, request: Request) -> None:
    """Remove one reminder from moomoo."""
    code = request.query_params.get("code")
    if not code:
        raise HTTPException(status_code=400, detail="code is required")
    _reminder_write(request.app.state.client, code=code, op="DEL", key=int(key))


def _fin(v) -> float | None:
    """Like _f, but NaN is None too - the fund fields are NaN on a stock,
    and NaN isn't valid JSON."""
    x = _f(v)
    return None if x is None or x != x else x


def _kind(code: str, r: dict) -> str:
    """stock / etf / index. moomoo index codes have an empty symbol part
    before the dot-prefixed name (US..SPX); a fund carries trust_valid."""
    if ".." in code:
        return "index"
    tv = r.get("trust_valid")
    return "etf" if tv is True or str(tv).lower() == "true" else "stock"


def _to_quote(code: str, r: dict) -> Quote:
    last = _f(r.get("last_price"))
    prev = _f(r.get("prev_close_price"))
    change = (last - prev) / prev * 100 if last is not None and prev else None
    net_profit = _f(r.get("net_profit"))
    net_asset = _f(r.get("net_asset"))
    roe = net_profit / net_asset * 100 if net_profit is not None and net_asset else None
    return Quote(
        code=code,
        name=r.get("name") or None,
        last_price=last,
        prev_close=prev,
        change_pct=change,
        open=_f(r.get("open_price")),
        high=_f(r.get("high_price")),
        low=_f(r.get("low_price")),
        volume=_f(r.get("volume")),
        turnover=_f(r.get("turnover")),
        turnover_rate=_f(r.get("turnover_rate")),
        amplitude=_f(r.get("amplitude")),
        market_val=_f(r.get("total_market_val")),
        pe_ttm=_f(r.get("pe_ttm_ratio")),
        pb=_f(r.get("pb_ratio")),
        eps=_f(r.get("earning_per_share")),
        dividend_yield=_f(r.get("dividend_ratio_ttm")),
        week52_high=_f(r.get("highest52weeks_price")),
        week52_low=_f(r.get("lowest52weeks_price")),
        listing_date=(r.get("listing_date") or None),
        pre_price=_f(r.get("pre_price")),
        pre_change_val=_f(r.get("pre_change_val")),
        pre_change_pct=_f(r.get("pre_change_rate")),
        after_price=_f(r.get("after_price")),
        after_change_val=_f(r.get("after_change_val")),
        after_change_pct=_f(r.get("after_change_rate")),
        roe=roe,
        moat=_moat(roe),
        kind=_kind(code, r),
        etf_aum=_fin(r.get("trust_aum")),
        etf_nav=_fin(r.get("trust_netAssetValue")),
        etf_premium_pct=_fin(r.get("trust_premium")),
        etf_dividend_yield=_fin(r.get("trust_dividend_yield")),
        etf_units=_fin(r.get("trust_outstanding_units")),
        etf_asset_class=(
            str(r.get("trust_assetClass"))
            if r.get("trust_assetClass") not in (None, "", "N/A")
            else None
        ),
    )


@router.get("/quotes", response_model=list[Quote])
def quotes(
    request: Request,
    codes: str = Query(description="comma-separated codes, e.g. US.NVDA,US.AMD"),
) -> list[Quote]:
    """Latest snapshot metrics for a set of codes (read-only market data)."""
    client = request.app.state.client
    code_list = [c.strip() for c in codes.split(",") if c.strip()][:200]
    if not code_list:
        return []
    try:
        data = client.quotes(code_list)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"quotes fetch failed: {exc}")
    return [_to_quote(c, data[c]) for c in code_list if c in data]


@router.get("/stock_info", response_model=StockInfo)
def stock_info(
    request: Request,
    code: str = Query(pattern=CODE_PATTERN, description="e.g. US.NVDA"),
) -> StockInfo:
    """One stock's snapshot metrics + moomoo industry/concept plates."""
    client = request.app.state.client
    try:
        q = client.quotes([code], retry_denied=True).get(code, {})
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"quote fetch failed: {exc}")
    plate = client.owner_industry(code)  # never raises; empties on failure
    tags = themes_service.stock_themes(client, code)  # never raises
    return StockInfo(
        code=code,
        quote=_to_quote(code, q),
        industry=plate.get("industry") or _valuesource_industry(code),
        concepts=plate.get("concepts", []),
        themes=tags["themes"],
        baskets=tags["baskets"],
    )


def _valuesource_industry(code: str) -> str | None:
    """moomoo files some stocks under no INDUSTRY plate at all (UNH sits only
    in OTHER lists like 'Healthcare Plans'), so fall back to ValueSource's
    classification: the single-stock capture's 'Sector · Industry', else the
    weekly S&P 500 export's sector."""
    from sqlalchemy import select

    from ..db.models import StockValuation, StockValuationSingle

    try:
        with SessionLocal() as s:
            one = s.execute(
                select(StockValuationSingle.sector, StockValuationSingle.industry).where(StockValuationSingle.code == code)
            ).first()
            if one and (one.sector or one.industry):
                return " · ".join(x for x in (one.sector, one.industry) if x)
            return s.execute(select(StockValuation.sector).where(StockValuation.code == code)).scalar()
    except OperationalError:
        return None


@router.get("/financials", response_model=FinancialSeries)
def financials(
    request: Request,
    code: str = Query(pattern=CODE_PATTERN, description="e.g. US.AAPL"),
    basis: str = Query(default="year", pattern="^(year|quarter)$"),
) -> FinancialSeries:
    """Revenue / profit / cash-flow history (with YoY growth) for the stock
    page's stat chart. Empty series for names with no fundamentals (ETFs)."""
    client = request.app.state.client
    try:
        data = financials_cache.get(client, code, basis)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"financials fetch failed: {exc}")
    return FinancialSeries(**data)


@router.get("/stock_metrics")
def stock_metrics(
    request: Request,
    code: str = Query(pattern=CODE_PATTERN, description="e.g. US.AAPL"),
) -> dict:
    """moomoo's own figures for the Profile's Key Metrics, keyed by ValueSource's
    metric names - the fallback when ValueSource hasn't captured the stock."""
    from ..services import moomoo_metrics

    return moomoo_metrics.get(request.app.state.client, code)


@router.get("/earnings", response_model=EarningsInfo)
def earnings(
    request: Request,
    code: str = Query(pattern=CODE_PATTERN, description="e.g. US.AAPL"),
) -> EarningsInfo:
    """Next earnings date, last-quarter beat (EPS + revenue vs. estimate) and
    sell-side consensus. Sections independently null when data is absent."""
    client = request.app.state.client
    try:
        data = earnings_info(client, code)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"earnings fetch failed: {exc}")
    return EarningsInfo(**data)


@router.get("/industries", response_model=dict[str, str | None])
def industries(
    request: Request,
    codes: str = Query(description="comma-separated codes"),
) -> dict[str, str | None]:
    """Industry plate per code (for the sector breakdown). A name moomoo has
    no plate for (or a read that was throttled — retried next time, never
    cached) falls back to its sector in the weekly Fair Value import (the
    ValueSource file's `parent`); ETFs and names in neither map to null."""
    client = request.app.state.client
    code_list = [c.strip() for c in codes.split(",") if c.strip()][:60]
    out: dict[str, str | None] = {}
    for c in code_list:
        try:
            out[c] = client.owner_industry(c).get("industry")
        except MoomooError:
            out[c] = None
    missing = [c for c, v in out.items() if not v]
    if missing:
        from sqlalchemy import select

        from ..db.database import SessionLocal
        from ..db.models import StockValuation

        with SessionLocal() as s:
            for code, sector in s.execute(
                select(StockValuation.code, StockValuation.sector).where(StockValuation.code.in_(missing))
            ).all():
                if sector:
                    out[code] = sector
    return out


@router.get("/tech_signals", response_model=list[TechSignal])
def get_tech_signals(
    request: Request,
    codes: str = Query(description="comma-separated, e.g. US.NVDA,US.SMH"),
    fetch: bool = Query(
        default=False,
        description="single code only: fill missing daily bars first (the stock page)",
    ),
) -> list[TechSignal]:
    """Technical Signals (six daily-bar votes → Bullish / Bearish) per ticker.

    Cache-only for a batch, so a 100-ticker watchlist never spends moomoo's
    history quota or blocks on a download; uncached tickers come back
    `available: false`, old caches `stale: true`. `fetch` is honoured only for
    one code."""
    wanted = [c.strip() for c in codes.split(",") if c.strip()][:200]
    bad = [c for c in wanted if not re.match(CODE_PATTERN, c)]
    if bad:
        raise HTTPException(status_code=422, detail=f"bad code(s): {', '.join(bad[:5])}")
    client = request.app.state.client
    allow_fetch = fetch and len(wanted) == 1
    out: list[TechSignal] = []
    try:
        with SessionLocal() as session:
            for code in wanted:
                try:
                    out.append(TechSignal(**tech_signals.read(client, session, code, fetch=allow_fetch)))
                except MoomooError as exc:
                    log.warning("tech signals fetch [%s] failed, serving cache: %s", code, exc)
                    out.append(TechSignal(**tech_signals.read(client, session, code)))
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")
    return out


@router.get("/candles", response_model=list[CandlePoint])
def candles(
    request: Request,
    code: str = Query(pattern=CODE_PATTERN, description="e.g. US.SPY, US.NVDA"),
    # 0 = LEDGER_LOOKBACK_DAYS. The ceiling has to clear a multi-year backtest
    # span PLUS the ~1400-day EMA200 warmup a chart pulls on top of it, so the
    # plotted 200-EMA converges to the same value the detectors use. 6000 =
    # the chart's 10Y range plus that warmup (frontend MAX_FETCH_DAYS).
    days: int = Query(default=0, ge=0, le=6000),
    tf: str = Query(default="DAY", description="15m | 30m | 60m | DAY | WEEK"),
    ext: bool = Query(
        default=False,
        description="include US pre/after-hours bars (intraday only; display-only cache)",
    ),
    cached: bool = Query(default=False, description="saved bars only: never fetch (no history quota spent)"),
) -> list[CandlePoint]:
    """Candles served from the permanent local cache (read-only market data;
    only missing bars are fetched). `tf` picks the timeframe — intraday steps
    return native bars keyed by 'YYYY-MM-DD HH:MM:SS'. `ext` adds pre/after-hours
    bars (intraday only), served from a separate display-only cache."""
    client = request.app.state.client
    period = period_for(tf)
    intraday = tf in ("15m", "30m", "60m", "1h")
    extended = ext and intraday  # extended hours are an intraday-only concept
    lookback = days or settings.ledger_lookback_days
    start = (date.today() - timedelta(days=lookback)).isoformat()
    try:
        with SessionLocal() as session:
            try:
                rows = get_candles(client, session, code, start, period, cache_only=cached, extended=extended)
            except MoomooError as exc:
                log.warning("kline fetch [%s %s] failed, serving cache: %s", code, period, exc)
                rows = read_cached(session, code, start, store_period(period, extended))
                if not rows:
                    raise HTTPException(status_code=502, detail=f"candle fetch failed: {exc}")
            return [
                CandlePoint(
                    time=r.time_key if intraday else r.time_key[:10],
                    open=r.open,
                    high=r.high,
                    low=r.low,
                    close=r.close,
                    volume=r.volume,
                )
                for r in rows
            ]
    except OperationalError as exc:
        raise HTTPException(status_code=503, detail=f"cache busy, retry shortly: {exc}")
