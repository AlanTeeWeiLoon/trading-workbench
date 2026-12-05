"""Pydantic I/O models.

Safety note: OrderRequest intentionally has NO trd_env, NO acc_id and NO
account fields. Orders always route to the pinned PAPER account; the live
account is read-only and nothing in a request body can change either.
Read endpoints take `account=paper|real` as a query parameter instead.
"""
from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, Field, model_validator

if TYPE_CHECKING:  # import-cycle-free: schemas must not import services at runtime
    from .services.exits import TrailConfig

Account = Literal["paper", "real"]


class Health(BaseModel):
    status: str
    trd_env: str  # the environment ORDERS are sent to — always SIMULATE
    # Account ids are serialized as strings: live universal-account ids exceed
    # JavaScript's Number.MAX_SAFE_INTEGER and would be silently rounded.
    paper_acc_id: str
    real_acc_id: str | None
    real_readonly: bool
    opend_connected: bool
    demo: bool = False  # DEMO_MODE: synthetic data, orders disabled
    security_firm: str
    market: str
    base_currency: str  # currency of P&L aggregates (US trades -> USD)
    usd_sgd_rate: float


class Position(BaseModel):
    code: str
    name: str | None = None
    qty: float
    can_sell_qty: float | None = None
    # cost_price / pl_val / pl_ratio are on the AVERAGE-cost basis (what you paid
    # per share for the shares you still hold). moomoo's own default is the
    # DILUTED cost, which also spreads past realized P&L on the stock over the
    # remaining shares — kept in the diluted_* fields.
    cost_price: float | None = None
    current_price: float | None = None
    market_val: float | None = None
    pl_val: float | None = None
    pl_ratio: float | None = None
    today_pl_val: float | None = None  # day's P&L (moomoo td_plVal)
    currency: str | None = None
    diluted_cost: float | None = None
    diluted_pl_val: float | None = None  # unrealized + realized on this stock
    diluted_pl_ratio: float | None = None
    realized_pl: float | None = None


class WatchlistItem(BaseModel):
    code: str
    name: str | None = None


class WatchlistGroup(BaseModel):
    name: str
    items: list[WatchlistItem]
    error: str | None = None


class WatchlistEdit(BaseModel):
    """Add/remove one ticker in a moomoo custom watchlist group."""

    group: str = Field(min_length=1)
    code: str = Field(min_length=4)


class OrderPlanIn(BaseModel):
    """Why an order was placed - the journal row written with it."""

    source: Literal[
        "signal", "stock", "chart", "position", "suggestion", "alert", "insight",
        "watchlist", "screener", "strategy", "api",
    ] = "api"
    source_ref: str | None = Field(default=None, max_length=120)
    strategy_id: str | None = Field(default=None, max_length=60)
    timeframe: str | None = Field(default=None, max_length=10)
    entry: float | None = Field(default=None, gt=0)
    stop: float | None = Field(default=None, gt=0)
    target: float | None = Field(default=None, gt=0)
    risk_usd: float | None = Field(default=None, ge=0)
    note: str | None = Field(default=None, max_length=2000)
    tags: list[str] = Field(default_factory=list, max_length=12)


class OrderPlanOut(OrderPlanIn):
    order_id: str
    created_at: str
    code: str
    side: str
    qty: float
    order_type: str
    limit_price: float | None = None


class OrderPlanPatch(BaseModel):
    """Edit the journal side of an order afterwards (note / tags / stop / target)."""

    note: str | None = Field(default=None, max_length=2000)
    tags: list[str] | None = Field(default=None, max_length=12)
    stop: float | None = Field(default=None, gt=0)
    target: float | None = Field(default=None, gt=0)


class ManagedExitIn(BaseModel):
    """Protect a paper position with an app-managed stop and/or target."""

    code: str = Field(min_length=4, pattern=r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$")
    long: bool = True
    qty: float | None = Field(default=None, gt=0)  # None = the whole position
    entry: float | None = Field(default=None, gt=0)
    stop: float | None = Field(default=None, gt=0)
    target: float | None = Field(default=None, gt=0)
    breakeven_at_r: float | None = Field(default=None, ge=0, le=10)
    trail_type: Literal["pct", "amount", "r"] | None = None
    trail_value: float | None = Field(default=None, gt=0)
    trail_activate_r: float | None = Field(default=None, ge=0, le=10)
    trail_on_close: bool = False
    time_exit_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    source_order_id: str | None = None

    @model_validator(mode="after")
    def _levels(self) -> "ManagedExitIn":
        if self.stop is None and self.target is None and not self.trail_type and not self.time_exit_date:
            raise ValueError("a stop, target, trailing stop or time exit is required")
        if self.trail_type and not self.trail_value:
            raise ValueError("a trailing stop needs a distance")
        if self.trail_type == "pct" and self.trail_value and self.trail_value >= 50:
            raise ValueError("a trailing % must be under 50")
        if (self.trail_type == "r" or self.trail_activate_r) and not (self.entry and self.stop):
            raise ValueError("a trail in R needs an entry and a stop (they define 1R)")
        if self.entry and self.stop and (self.stop >= self.entry if self.long else self.stop <= self.entry):
            raise ValueError("the stop must be on the losing side of the entry")
        if self.entry and self.target and (self.target <= self.entry if self.long else self.target >= self.entry):
            raise ValueError("the target must be on the winning side of the entry")
        return self


class ManagedExitPatch(BaseModel):
    stop: float | None = Field(default=None, gt=0)
    target: float | None = Field(default=None, gt=0)
    clear_target: bool = False
    breakeven_at_r: float | None = Field(default=None, ge=0, le=10)  # 0 = off
    trail_type: Literal["pct", "amount", "r", "off"] | None = None
    trail_value: float | None = Field(default=None, gt=0)
    trail_activate_r: float | None = Field(default=None, ge=0, le=10)  # 0 = from the start
    trail_on_close: bool | None = None
    time_exit_date: str | None = Field(default=None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")  # "" clears
    cancel: bool = False
    rearm: bool = False  # after 3 failed sends


class ManagedExitOut(BaseModel):
    id: int
    code: str
    long: bool
    qty: float | None = None
    entry: float | None = None
    stop: float | None = None
    initial_stop: float | None = None
    target: float | None = None
    breakeven_at_r: float | None = None
    trail_type: str | None = None
    trail_value: float | None = None
    trail_activate_r: float | None = None
    trail_on_close: bool = False
    high_water: float | None = None
    time_exit_date: str | None = None
    status: str
    seen_position: bool
    fired_reason: str | None = None
    fired_at: str | None = None
    fired_price: float | None = None
    exit_order_id: str | None = None
    last_error: str | None = None
    errors: int = 0
    source_order_id: str | None = None
    created_at: str
    updated_at: str | None = None


class OrderRequest(BaseModel):
    code: str = Field(
        min_length=4,
        pattern=r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$",
        description="moomoo code, e.g. US.AAPL or HK.00700",
    )
    side: Literal["BUY", "SELL"]
    qty: float = Field(gt=0)
    order_type: Literal["LIMIT", "MARKET"] = "LIMIT"
    price: float | None = Field(default=None, gt=0)
    # The journal entry for this order (T4). Optional on the wire, but every
    # ticket in the app sends one; without it the order is journaled as "api".
    plan: OrderPlanIn | None = None

    @model_validator(mode="after")
    def _limit_needs_price(self) -> "OrderRequest":
        if self.order_type == "LIMIT" and self.price is None:
            raise ValueError("price is required for LIMIT orders")
        return self


class OrderModify(BaseModel):
    """New price and/or quantity for a working paper order. moomoo's modify
    takes both, so the UI sends the unchanged one as it was."""

    qty: float = Field(gt=0)
    price: float = Field(gt=0)


class MaxTradeQty(BaseModel):
    """What the PAPER account can trade in one code at one price
    (acctradinginfo_query). Shares; None when moomoo didn't report it."""

    code: str
    price: float
    max_cash_buy: float | None = None
    max_cash_and_margin_buy: float | None = None
    max_position_sell: float | None = None
    max_sell_short: float | None = None
    max_buy_back: float | None = None


class OrderResponse(BaseModel):
    order_id: str
    order_status: str | None = None
    code: str | None = None
    trd_side: str | None = None
    qty: float | None = None
    price: float | None = None
    trd_env: str  # echoed back so the UI can prove SIMULATE


class OrderRow(BaseModel):
    """One cached historical order (any status), for analysis views."""

    order_id: str
    account: Account
    code: str
    stock_name: str | None = None
    trd_side: str
    order_type: str | None = None
    order_status: str | None = None
    qty: float | None = None
    price: float | None = None
    dealt_qty: float | None = None
    dealt_avg_price: float | None = None
    create_time: str | None = None
    updated_time: str | None = None


class CandlePoint(BaseModel):
    time: str  # 'YYYY-MM-DD'
    open: float | None = None
    high: float | None = None
    low: float | None = None
    close: float | None = None
    volume: float | None = None


class Quote(BaseModel):
    """A live-ish market snapshot for one stock (read-only). Feeds the
    dashboard heat list and the stock page's key metrics."""

    code: str
    name: str | None = None
    last_price: float | None = None
    prev_close: float | None = None
    change_pct: float | None = None  # (last − prev_close) / prev_close × 100
    open: float | None = None
    high: float | None = None
    low: float | None = None
    volume: float | None = None
    turnover: float | None = None
    turnover_rate: float | None = None
    amplitude: float | None = None
    market_val: float | None = None  # total market cap
    pe_ttm: float | None = None
    pb: float | None = None
    eps: float | None = None
    dividend_yield: float | None = None  # TTM %
    week52_high: float | None = None
    week52_low: float | None = None
    listing_date: str | None = None
    # US extended-hours snapshot (null outside the pre/after sessions or for
    # non-US listings). change_% is measured against the regular-session close.
    pre_price: float | None = None
    pre_change_val: float | None = None
    pre_change_pct: float | None = None
    after_price: float | None = None
    after_change_val: float | None = None
    after_change_pct: float | None = None
    roe: float | None = None  # return on equity %, net_profit / net_asset
    # Heuristic economic-moat estimate from ROE — WIDE / NARROW / NONE. NOT an
    # official Morningstar rating; moomoo does not expose one.
    moat: Literal["WIDE", "NARROW", "NONE"] | None = None
    # What this security IS, so the stock page can drop what doesn't apply:
    # a fund has no income statement, earnings date, analyst targets or moat.
    # "etf" from moomoo's trust_valid flag; "index" from the moomoo index
    # code shape (US..SPX); everything else "stock".
    kind: Literal["stock", "etf", "index"] = "stock"
    # Fund fields, from moomoo's snapshot (None for stocks).
    etf_aum: float | None = None  # assets under management, USD
    etf_nav: float | None = None  # net asset value per unit (often prior close)
    etf_premium_pct: float | None = None  # price vs NAV, %; + = premium
    etf_dividend_yield: float | None = None  # distribution yield, %
    etf_units: float | None = None  # units outstanding
    etf_asset_class: str | None = None


class AccountSummary(BaseModel):
    """Cash / assets snapshot for one account (read-only)."""

    account: Account
    cash: float | None = None
    total_assets: float | None = None
    market_val: float | None = None
    currency: str | None = None


class StockInfo(BaseModel):
    """Stock page profile: the snapshot metrics plus the moomoo industry plate
    and a few concept/theme tags (both empty for ETFs, which moomoo's sector
    interface does not classify)."""

    code: str
    quote: Quote
    industry: str | None = None
    concepts: list[str] = []
    # services/themes_service.py: real themes (most specific first) and the
    # portfolios / market baskets it's in; broker lists dropped.
    themes: list["ThemeTag"] = []
    baskets: list["ThemeTag"] = []


class ThemeTag(BaseModel):
    code: str  # moomoo plate code, e.g. US.LIST2548
    name: str
    size: int | None = None  # member count (None until first fetched)
    kind: Literal["theme", "basket"] | None = None
    # AI-written (theme_why_service), only once the stock's themes are explained
    why: str | None = None
    relevance: Literal["core", "partial", "loose"] | None = None


class ThemeWhyItem(BaseModel):
    plate_code: str
    why: str
    relevance: str
    created_at: str


class ThemeWhyStatus(BaseModel):
    state: Literal["none", "running", "done", "error"]
    error: str | None = None
    items: list[ThemeWhyItem] = []
    created_at: str | None = None
    used_today: int = 0
    daily_cap: int = 0


class ThemeNewsItem(BaseModel):
    title: str
    source: str | None = None
    date: str | None = None  # YYYY-MM-DD
    url: str | None = None
    mentions: bool = False  # the headline names the stock


class ThemeMember(BaseModel):
    code: str
    name: str | None = None
    price: float | None = None
    change_pct: float | None = None
    market_val: float | None = None
    pe_ttm: float | None = None
    range52_pos: float | None = None  # 0 = 52-week low, 1 = high
    fair_value: float | None = None
    fair_discount: float | None = None  # % vs fair value (+ = above)
    fair_bucket: str | None = None
    perf_ytd: float | None = None  # from the weekly ValueSource import
    sector: str | None = None


class ThemeDetail(BaseModel):
    code: str
    name: str
    size: int
    avg_change_pct: float | None = None
    up: int = 0
    down: int = 0
    members: list[ThemeMember] = []
    # from today's theme heat map (themes_service.heat_of)
    description: str | None = None
    rank: int | None = None  # by today's move, 1 = hottest
    rank_of: int | None = None
    week_pct: float | None = None


class ThemeMomentum(BaseModel):
    code: str
    name: str
    kind: Literal["theme", "basket"]
    change_pct: float | None = None
    week_pct: float | None = None  # vs the level saved a week ago
    up: int = 0
    down: int = 0
    leader: str | None = None
    size: int | None = None


class ThemeExposureRow(BaseModel):
    code: str
    name: str
    value: float
    pct: float  # of the account's stock value
    stocks: list[str] = []


class ThemeExposure(BaseModel):
    total_value: float
    covered_pct: float  # share of value whose themes are known yet
    pending: list[str] = []  # holdings whose themes are still being read
    positions: int
    themes: list[ThemeExposureRow] = []


class ThemePeer(BaseModel):
    code: str
    name: str | None = None
    count: int
    shared: list[str] = []


class FinancialPoint(BaseModel):
    period: str  # SDK period text, e.g. '2025/FY' or '2026/Q2'
    value: float | None = None
    yoy: float | None = None  # year-over-year growth %, as reported by moomoo


class FinancialSeries(BaseModel):
    """Revenue / profit / cash-flow history for the stock page's stat chart.
    One value metric per key so each series keeps a single axis."""

    basis: Literal["year", "quarter"]
    periods: list[str]  # oldest → newest
    currency: str | None = None
    # keys: revenue, gross_profit, net_income, eps, ocf, fcf
    metrics: dict[str, list[FinancialPoint]]
    fetched_at: str | None = None  # when moomoo was last asked (financials_cache)
    refreshing: bool = False  # a stale copy is being refreshed in the background


class EarningsBeat(BaseModel):
    """One reported quarter's actual vs. consensus (the 'double beat' check)."""

    date: str
    period: str | None = None
    eps_actual: float | None = None
    eps_predict: float | None = None
    revenue_actual: float | None = None
    revenue_predict: float | None = None
    eps_beat: bool | None = None
    revenue_beat: bool | None = None


class AnalystConsensus(BaseModel):
    target_high: float | None = None
    target_avg: float | None = None
    target_low: float | None = None
    rating: float | None = None  # 1 (strong sell) … 5 (strong buy)
    total: int | None = None  # number of analysts
    buy: float | None = None  # % of ratings
    hold: float | None = None
    sell: float | None = None


class EarningsInfo(BaseModel):
    """Stock page 'Earnings & analysts' card — all sections independently
    optional (moomoo has no earnings/consensus data for many names)."""

    code: str
    next_date: str | None = None  # next scheduled earnings release
    last: EarningsBeat | None = None
    analyst: AnalystConsensus | None = None


class StrategyDef(BaseModel):
    """A trading strategy transcribed from the user's strategy document.

    Human-readable criteria now; the same ids will anchor the detection,
    backtest and paper-execution engines as those features land."""

    id: str
    name: str
    style: str  # e.g. "Swing trading"
    direction: Literal["LONG", "SHORT", "BOTH"]
    summary: str
    timeframes: list[str]
    formation: list[str]  # bar-structure rules
    context: list[str]  # market context that must hold
    entry_trigger: list[str]  # execution (EXE) bar rules
    screener_criteria: list[str]  # liquidity / tradability pre-filter
    management: list[str]  # stop / target / earnings rules
    screener_spec: "ScreenerSpec | None" = None  # one-click screener preset
    status: dict[str, bool]  # defined / screener / backtest / signals / paper_exec


class ScreenerFilter(BaseModel):
    """One screening condition. `simple`/`financial` use field+min/max;
    `indicator` compares field1 against field2 (or VALUE + value)."""

    # `extra` = applied after the moomoo scan (dividends, fair value) — see
    # services/screener_plus.py.
    family: Literal["simple", "accumulate", "financial", "indicator", "pattern", "extra"]
    field: str | None = None
    min: float | None = None
    max: float | None = None
    quarter: str | None = None  # financial only: ANNUAL, MOST_RECENT_QUARTER…
    days: int | None = None  # accumulate only: window in days (default 1)
    field1: str | None = None
    field2: str | None = None
    relation: str | None = None  # MORE, LESS, CROSS_UP, CROSS_DOWN
    value: float | None = None
    # indicator / pattern — K-line timeframe the condition is evaluated on
    ktype: Literal["K_60M", "K_DAY", "K_WEEK", "K_MON"] | None = None


class ScreenerSpec(BaseModel):
    market: Literal["US", "SG"] = "US"
    filters: list[ScreenerFilter] = []
    begin: int = Field(default=0, ge=0)
    num: int = Field(default=50, ge=1, le=200)
    # moomoo sorts on ONE field; it is attached to that field's condition (or a
    # no-op condition is added for it).
    sort_field: str | None = None
    sort_dir: Literal["ASC", "DESC"] = "DESC"
    # "fair_value" = the ValueSource S&P 500 list priced live instead of a
    # whole-market moomoo scan.
    # "theme:<plate code>" = one moomoo theme's members (themes_service).
    universe: str = Field(default="market", pattern=r"^(market|fair_value|theme:US\.[A-Z0-9]+)$")


class ScreenerRow(BaseModel):
    code: str
    name: str | None = None
    values: dict[str, float] = {}


class ScreenerResult(BaseModel):
    all_count: int
    last_page: bool
    rows: list[ScreenerRow]
    # Set when extra conditions ran: candidates checked, whether the candidate
    # scan hit its cap, and conditions the fair-value universe couldn't apply.
    scanned: int | None = None
    capped: bool = False
    ignored: list[str] = []


class ScreenerSetupsRequest(BaseModel):
    codes: list[str] = Field(min_length=1, max_length=1000)


class ScreenerSetupHit(BaseModel):
    code: str
    strategy: str  # thirty_turn / bounce
    direction: Literal["LONG", "SHORT"]
    date: str
    entry: float | None = None
    stop: float | None = None
    target: float | None = None
    valid: bool = False
    detail: str = ""


class ScreenerSetups(BaseModel):
    checked: int
    no_data: list[str] = []  # no saved candles (never downloaded here — quota)
    stale: list[str] = []
    hits: list[ScreenerSetupHit] = []


class ScreenerPresetIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    spec: ScreenerSpec


class ScreenerPresetOut(BaseModel):
    id: int
    name: str
    spec: ScreenerSpec


class ScanRequest(BaseModel):
    """Scan a list of codes (e.g. screener results) for a strategy's bar
    formation. Capped: each new code costs one quota'd candle download."""

    codes: list[str] = Field(min_length=1, max_length=30)
    timeframe: Literal["DAY", "WEEK"] = "DAY"
    # Live "is it printing now" scans (Strategies page recommendations) set this
    # so the scan reads cache only and never triggers a slow OpenD download that
    # would hold the quote/position lock and freeze other pages.
    cache_only: bool = False


class PricePoint(BaseModel):
    """A single (date, price) marker the chart can plot — used for the criteria
    overlays (swing pivots, prior EMA touches, resistance touches)."""

    date: str
    price: float


class FsMatch(BaseModel):
    """One detected Bullish Force Strike formation."""

    code: str
    timeframe: str
    mother_date: str
    strike_date: str  # bar that printed the lowest false-break low
    exe_date: str  # the execution (return) bar's date
    exe_bar: str  # PIN / ICE_CREAM / MARK_UP
    bars_used: int  # mother → exe, must be 3..6
    mother_high: float
    mother_low: float
    strike_low: float  # lowest low of the false break (= stop reference)
    close: float  # exe bar close (= entry reference)
    target: float | None = None  # entry + 2R (None if risk is non-positive)
    contexts: list[str]  # TEST_20SMA / TEST_50SMA / TEST_200SMA / FORCE_BOTTOM
    valid: bool  # formation + at least one context
    # Force-bottom (double bottom) only: the first bottom's low + date, so the
    # chart can draw the shared support and mark both lows of the "W".
    prior_low: float | None = None
    prior_low_date: str | None = None


class BounceMatch(BaseModel):
    """One detected Bounce setup (EMA test + reversal & confirmation candles).

    LONG: confirmed uptrend (EMA18>50>100>200), price bounces off the 50/100/
    150/200 EMA (18 with MACD gates) with a reversal candle whose shadow
    pierces the EMA and a bullish confirmation closing above the reversal
    high. SHORT is the mirror. Entry is a stop order just beyond the
    confirmation candle; stop below/above the confirmation (SL1) or the
    reversal (SL2, used when SL1 risk < 1 ATR); target 2.5R."""

    code: str
    timeframe: str
    direction: Literal["LONG", "SHORT"]
    ema: str  # EMA18 / EMA50 / EMA100 / EMA150 / EMA200 (the tested MA)
    ema_value: float  # its value at the reversal bar
    pattern: str  # PIN / TWO_CANDLE / TRADE_THROUGH
    reversal_date: str
    confirm_date: str
    reversal_low: float
    reversal_high: float
    confirm_low: float
    confirm_high: float
    entry: float  # stop order just beyond the confirmation candle
    stop: float
    stop_kind: str  # SL1_CONFIRM / SL2_REVERSAL
    target: float | None = None  # 2.5R from entry (display; backtest uses its own R)
    stoch_k: float | None = None  # slow stochastic (5,3,3) %K at the reversal
    stoch_d: float | None = None
    atr: float | None = None  # ATR(14) at the confirmation bar
    contexts: list[str]  # STOCH_OS / MACD_OK / EMA_TESTED_2X / WAVE_TREND / RISK_1_1p5_ATR
    valid: bool  # formation + the doc's setup filters (STOCH_OS and MACD_OK)
    # --- criteria-overlay geometry (so the chart can DRAW each met criterion) ---
    # The swing lows (long) / highs (short) the WAVE_TREND check compared; the
    # last two are the ones that decide higher-lows / lower-highs.
    wave_pivots: list[PricePoint] = []
    # Prior touches of the tested EMA (the EMA_TESTED_2X evidence).
    ema_touches: list[PricePoint] = []


class ThirtyTurnMatch(BaseModel):
    """One Thirty Turn signal (Mentor's EMA30 playbook) — long only.

    An EMA20 > EMA50 > EMA150 uptrend that pulled back to test its EMA30 and
    then turned back up: the signal bar closes above the prior bar's high and
    back above EMA30, 5-50% under the 52-week high. Entry at that close; stop
    under the pullback low (3-8% away); target 2R. See
    services/thirty_turn_service.py."""

    code: str
    timeframe: str
    direction: Literal["LONG"] = "LONG"
    signal_date: str  # the Turn-Up Day
    touch_date: str  # the latest bar that tested EMA30
    close: float
    prior_high: float  # the high it closed above
    ema20: float
    ema30: float
    ema50: float
    ema150: float
    pullback_low: float
    high_52w: float
    off_high_pct: float
    atr_pct: float
    to_ema20_pct: float
    momentum_pct: float  # % over the prior 60 bars
    entry: float
    stop: float
    target: float
    risk_pct: float
    contexts: list[str]  # VOLATILE / NEAR_EMA20 / MOMENTUM / QUIET_VOL
    valid: bool  # the setup AND a volatile name (ATR ≥ 4%)


class ChartSignal(BaseModel):
    """One past strategy signal on a stock, for the chart's Signals markers
    (services/chart_signals.py)."""

    strategy: str  # thirty_turn / bounce / breakout_from_base / bullish_force_strike
    date: str  # the signal bar
    direction: Literal["LONG", "SHORT"]
    entry: float | None = None
    stop: float | None = None
    target: float | None = None
    valid: bool = False  # the full rule set held (not just the formation)
    note: str = ""
    ema: int | None = None  # the EMA period it played off (Bounce, Thirty Turn)


class ChartSignalsRequest(BaseModel):
    code: str = Field(pattern=r"^[A-Z]{2}\.[A-Z0-9.\-]+$")
    timeframe: Literal["DAY", "WEEK"] = "DAY"


class BfbMatch(BaseModel):
    """One detected Breakout from Base (BFB) — long only, for now.

    A consolidation under a flat-top resistance (≈same highs) tested at least
    3 times, then a breakout candle whose whole BODY (open and close) clears
    the resistance while price is still near the 20 EMA (not overextended), in
    a confirmed uptrend with at least one of three momentum indicators (Force
    Index 13 / MACD 12,26,9 / Parabolic SAR) bullish. Entry is a buy-stop just
    above the breakout candle's high; stop 1.5 ATR below the resistance;
    target 2R."""

    code: str
    timeframe: str
    direction: Literal["LONG"] = "LONG"
    base_start_date: str  # first touch of the resistance
    base_end_date: str  # bar before the breakout candle
    base_bars: int  # length of the base (first touch → breakout)
    resistance: float  # the flat-top level (= stop reference: 1.5 ATR below it)
    base_low: float  # lowest low inside the base
    touches: int  # swing highs that tagged the resistance (≥3)
    resistance_touches: list[PricePoint] = []  # the swing-high points that tagged R
    breakout_date: str
    breakout_open: float
    breakout_close: float
    breakout_high: float  # entry reference (buy-stop just above it)
    ema20: float  # 20 EMA at the breakout (extension is measured off it)
    ema40: float | None = None
    atr: float  # ATR(14) at the breakout — sizes the 1.5-ATR stop
    entry: float  # buy-stop a few cents above the breakout high
    stop: float  # resistance − 1.5 ATR
    target: float | None = None  # entry + 2R (display; backtest uses its own R)
    contexts: list[str]  # UPTREND_EMA / UPTREND_SMA50 / UPTREND_SMA200 / MOM_FORCE / MOM_MACD / MOM_SAR
    valid: bool  # base + breakout formation AND confirmed trend AND ≥1 momentum


class SignalPlan(BaseModel):
    """The order + trade plan of a tracked Bounce / BFB signal
    (services/signal_tracker.py). Force Strike keeps its own `FsMatch`."""

    strategy_id: str
    direction: Literal["LONG", "SHORT"]
    signal_date: str  # the confirmation / breakout bar (the tracking anchor)
    entry: float  # the fill price once filled (a gap fills at the open), else planned
    planned_entry: float  # the stop-order trigger / signal close
    stop: float
    target: float | None = None  # target_r x risk off `entry`
    target_r: float = 2.5
    entry_mode: Literal["stop", "close"]
    fill_date: str | None = None
    label: str  # e.g. "Pin bar off the 50 EMA"
    contexts: list[str] = []
    valid: bool = False
    # Why the plan can't be traded as drawn (its target at or below zero) —
    # services/signal_tracker.plan_problem. None = fine.
    unworkable: str | None = None


# The maturity of a tracked setup, recomputed from fresh bars.
SetupStage = Literal["WATCHING", "ARMED", "TRIGGERED", "FAILED", "EXPIRED", "NONE"]


class SetupState(BaseModel):
    """Current stage of a Force Strike setup for one ticker/timeframe.

    WATCHING  mother+baby coil at a context, no bear-trap strike yet.
    ARMED     strike printed, still in the return window, no bullish EXE yet.
    TRIGGERED full valid FS — `match` carries the trade plan (a BUY signal).
    FAILED    the return window closed with no EXE / the coil broke down.
    NONE      no coil found near the current bars.
    """

    code: str
    timeframe: str
    stage: SetupStage
    note: str  # plain-language explanation of the current stage
    as_of: str | None = None  # last bar date evaluated
    mother_date: str | None = None
    mother_high: float | None = None
    mother_low: float | None = None
    strike_low: float | None = None
    strike_date: str | None = None
    contexts: list[str] = []  # qualifying contexts detected so far
    prior_low: float | None = None  # force-bottom bottom-1 (if any)
    prior_low_date: str | None = None
    match: FsMatch | None = None  # full trade plan, present only when TRIGGERED
    # TRIGGERED only: bars since the EXE (freshness) and whether price has since
    # hit the stop (a confirmed loss if entered at the EXE close).
    bars_since_exe: int | None = None
    stopped_out: bool = False
    # TRIGGERED only: which plan level price reached FIRST after the EXE —
    # 'stop' or 'target' (2R); a bar touching both counts as the stop
    # (conservative). None = neither yet, the trade would still be open.
    hit: Literal["stop", "target"] | None = None
    hit_date: str | None = None
    last_close: float | None = None  # newest bar's close (price "now")
    # Bounce / BFB signals (the "plan" strategies): their order + trade plan,
    # plus the raw match so the chart modal can annotate the formation.
    plan: SignalPlan | None = None
    bounce: BounceMatch | None = None
    bfb: BfbMatch | None = None
    # How the filled trade turned out within the scoring horizon
    # (services/signal_outcome.py): target / stop / timeout, in R. None = open.
    result: Literal["target", "stop", "timeout"] | None = None
    result_r: float | None = None
    result_date: str | None = None


TrackableStrategy = Literal[
    "bullish_force_strike", "bounce", "bounce_basic", "bounce_aggressive", "breakout_from_base", "thirty_turn"
]


class TradeChanceIn(BaseModel):
    """Start tracking a setup for one ticker/timeframe."""

    code: str = Field(pattern=r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$")
    timeframe: Literal["DAY", "WEEK"] = "DAY"
    strategy_id: TrackableStrategy = "bullish_force_strike"
    # Bounce / BFB: follow the signal printed on this bar (the funnel's match);
    # omitted = adopt the most recent signal, or watch for the next one.
    anchor_signal_date: str | None = None
    context_key: str | None = None  # funnel context this was found under
    note: str | None = None
    # Optional anchor so it locks to a specific formation (e.g. one the funnel
    # already found); when omitted the current best setup is adopted.
    anchor_mother_date: str | None = None
    anchor_mother_low: float | None = None


class TradeChancePatch(BaseModel):
    note: str | None = None
    dismissed: bool | None = None
    # Archive reason when dismissing: removed | traded (failed / expired /
    # stopped / target are set automatically on verify). Cleared on restore.
    outcome: str | None = None


class TradeChanceOut(BaseModel):
    id: int
    created_at: str
    updated_at: str | None = None
    strategy_id: str
    code: str
    timeframe: str
    context_key: str | None = None
    note: str | None = None
    dismissed: bool = False
    outcome: str | None = None  # removed | traded | failed | expired | stopped | target
    last_checked: str | None = None
    # The signal's scored result (frozen once decided; see signal_outcome.py).
    result: str | None = None  # target | stop | timeout
    result_r: float | None = None
    result_date: str | None = None
    # Restored from History: stays on the live list even though it resolved.
    pinned: bool = False
    state: SetupState  # current stage + trade plan


class SuggestedStrategy(BaseModel):
    """One strategy that fires on a suggested setup, with what Track needs."""

    strategy_id: str
    stage: SetupStage  # ARMED (order waiting / strike printed) or TRIGGERED (fresh)
    entry: float | None = None  # None for a Force Strike still waiting on its EXE
    stop: float | None = None
    target: float | None = None
    valid: bool = False  # the strategy's own context filters pass
    bars_since: int | None = None  # TRIGGERED: bars since the fill / EXE
    # Passed back to POST /trade_chances so tracking follows THIS formation.
    anchor_signal_date: str | None = None  # Bounce / BFB
    anchor_mother_date: str | None = None  # Force Strike
    anchor_mother_low: float | None = None


class SetupSuggestion(BaseModel):
    """A fresh setup on a watchlist ticker that isn't tracked yet — one row
    per ticker + signal bar + direction, listing every strategy that fires."""

    code: str
    timeframe: str
    signal_date: str
    direction: Literal["LONG", "SHORT"]
    label: str
    stage: SetupStage  # the most advanced stage among `strategies`
    last_close: float | None = None
    strategies: list[SuggestedStrategy]


class SuggestRequest(BaseModel):
    codes: list[str] = Field(default_factory=list, max_length=300)
    timeframe: Literal["DAY", "WEEK"] = "DAY"


class SignalRecordRow(BaseModel):
    """Track record of one strategy's FILLED tracked signals."""

    strategy_id: str
    signals: int  # filled signals (scored or still open)
    open: int  # filled, not decided yet
    resolved: int
    wins: int  # result R > 0 (target, or a timeout in profit)
    losses: int
    targets: int
    stops: int
    timeouts: int
    win_rate: float | None = None  # wins / resolved
    avg_r: float | None = None
    total_r: float = 0.0


class SignalRecord(BaseModel):
    all: list[SignalRecordRow]  # every filled signal (the strategy's record)
    traded: list[SignalRecordRow]  # only the ones you marked Traded
    horizon: dict[str, int]  # bars before a timeout, per timeframe


class SummarySetup(BaseModel):
    """One live setup on the ticker, tracked on the Signals page or freshly
    detected (the Suggested Setups scan)."""

    strategy_id: str
    strategy: str  # display name, e.g. "Bounce Basic"
    label: str  # the pattern, e.g. "Pin bar off the 50 EMA"
    timeframe: str
    direction: Literal["LONG", "SHORT"]
    stage: SetupStage
    entry: float | None = None
    stop: float | None = None
    target: float | None = None
    signal_date: str | None = None
    bars_since: int | None = None  # TRIGGERED: bars since the fill / EXE
    valid: bool = False  # the strategy's own context filters pass
    tracked: bool = False
    chance_id: int | None = None
    # Untracked only: what POST /trade_chances needs to start following it.
    anchor_signal_date: str | None = None
    anchor_mother_date: str | None = None
    anchor_mother_low: float | None = None
    last_close: float | None = None
    as_of: str | None = None
    verdict: Literal["READY", "WAIT", "CAUTION"] | None = None  # this setup on its own
    blockers: list[str] = []  # why this setup is CAUTION
    unworkable: str | None = None  # the plan can't be traded as drawn (see SignalPlan)


class SummaryEdge(BaseModel):
    """The setup's measured track record: the backtest across every stock,
    the backtest on this ticker, and the Signals page's live record."""

    status: Literal["proven", "weak", "unproven", "negative"]
    all_trades: int = 0
    all_win_rate: float | None = None
    all_avg_r: float | None = None
    code_trades: int = 0
    code_win_rate: float | None = None
    code_avg_r: float | None = None
    live_resolved: int = 0
    live_wins: int = 0
    live_avg_r: float | None = None


class SummaryRead(BaseModel):
    """A supporting read. `measured` says whether it has a proven effect on
    results; only measured reads ever change the verdict."""

    key: str  # indicators | source:<name> | fair_value
    label: str
    value: str
    tone: Literal["pro", "con", "neutral"]
    measured: bool
    note: str


class EvidenceBucket(BaseModel):
    key: str  # fav | mid | bad
    label: str
    n: int
    win_rate: float | None = None
    avg_r: float | None = None
    ci: float | None = None  # 95% half-width of avg R


class EvidenceRead(BaseModel):
    read: str  # indicators | fair_value | channels | earnings
    label: str
    status: Literal["collecting", "helps", "no_effect", "backwards"]
    note: str
    buckets: list[EvidenceBucket]


class EvidenceReport(BaseModel):
    """The Read Evidence ledger rolled up (services/evidence_service.py)."""

    total: int
    scored: int
    open: int
    failed: int
    since: str | None = None
    min_n: int
    reads: list[EvidenceRead]


class SummaryBatchRequest(BaseModel):
    codes: list[str] = Field(default_factory=list, max_length=300)


class SignalSummary(BaseModel):
    """Everything the app knows about trading one ticker, in one verdict:
    READY (a fresh fill with a proven edge and nothing against it), WAIT (an
    order waiting on its trigger), CAUTION (a setup with a blocker), or
    NO_SETUP. Built from data already on disk - no moomoo call."""

    code: str
    verdict: Literal["READY", "WAIT", "CAUTION", "NO_SETUP"]
    headline: str
    setup: SummarySetup | None = None
    others: list[SummarySetup] = []
    edge: SummaryEdge | None = None
    blockers: list[str] = []
    reads: list[SummaryRead] = []
    # One line for the whole reads list: what the Read Evidence ledger found for
    # the read kinds shown (per-read notes only when a kind proved or backfired)
    ledger_note: str | None = None
    as_of: str | None = None


class DiscordHighlights(BaseModel):
    """No-AI extraction from a pasted message dump."""

    tickers: list[str] = []  # cashtags / uppercase symbols, most-frequent first
    links: list[str] = []
    keywords: list[str] = []  # most-frequent notable words
    lines: int = 0  # non-empty lines (rough message count)
    key_points: list[str] = []  # messages from a "key author" (Sifu / Course Author)


class DiscordNoteIn(BaseModel):
    note_date: str  # YYYY-MM-DD
    channel_label: str | None = None
    raw_text: str = Field(min_length=1)
    summary: str | None = None
    images: list[str] = []  # base64 data URLs (pasted screenshots) to store


class DiscordNotePatch(BaseModel):
    summary: str | None = None
    raw_text: str | None = None
    channel_label: str | None = None


class DiscordNoteOut(BaseModel):
    id: int
    created_at: str
    updated_at: str | None = None
    note_date: str
    channel_label: str | None = None
    raw_text: str
    summary: str | None = None
    images: list[str] = []  # served URLs (/api/discord_media/{id}/{name})
    highlights: DiscordHighlights


class VideoPlan(BaseModel):
    """One stock the video's presenter is watching, with the levels they named.
    Levels are free-text strings so ranges / Fibonacci lines / '$115–123' fit."""

    code: str  # market-prefixed, e.g. US.NFLX
    name: str | None = None
    stance: str = "watch"  # bullish | bearish | neutral | watch
    support: str | None = None
    resistance: str | None = None
    entry: str | None = None  # the entry the presenter is targeting
    stop: str | None = None
    note: str | None = None


class VideoNoteIn(BaseModel):
    video_id: str
    url: str
    title: str
    source: str | None = None  # e.g. 'youtube' (default) or 'meridian_investing'
    channel: str | None = None
    published: str | None = None  # YYYY-MM-DD
    transcript: str | None = None
    summary: str | None = None
    plans: list[VideoPlan] = []


class VideoNotePatch(BaseModel):
    title: str | None = None
    published: str | None = None
    summary: str | None = None
    plans: list[VideoPlan] | None = None


class VideoNoteOut(BaseModel):
    id: int
    created_at: str
    updated_at: str | None = None
    source: str
    channel: str | None = None
    video_id: str
    url: str
    title: str
    published: str | None = None
    thumbnail: str | None = None  # derived YouTube thumbnail URL — youtube source only
    summary: str | None = None
    # the list leaves the transcript out (it was ~90% of a 4 MB response);
    # `has_transcript` says one exists — GET /video_notes/{id}/transcript reads it
    transcript: str | None = None
    has_transcript: bool = False
    plans: list[VideoPlan] = []
    tickers: list[str] = []  # derived from plan codes


class NewsletterPosition(BaseModel):
    """One named stock in a monthly newsletter — either a position Adam gave
    rationale for, or one row of the Anti-Bubble Value Board watchlist.
    `stance` is deliberately free text (not the Literal VideoPlan uses),
    because this source is never matched into Cross-source consensus and the
    author's own wording varies month to month ("not adding", "accumulating",
    "top performer")."""

    code: str  # market-prefixed, e.g. US.BABA
    name: str | None = None
    group: str | None = None  # optional cluster label, e.g. a sector, for the watchlist
    pct: float | None = None  # contextual: YTD return, or discount-to-fair-value
    stance: str | None = None
    note: str | None = None


class NewsletterNoteIn(BaseModel):
    source: str = "Course Author QMI"
    period: str  # "2026-07" — the upsert key together with `source`
    published: str | None = None  # YYYY-MM-DD
    title: str | None = None  # this month's one-line thesis headline
    summary: str = ""
    portfolio_ytd_pct: float | None = None
    positions: list[NewsletterPosition] = []
    watchlist: list[NewsletterPosition] = []


class NewsletterNotePatch(BaseModel):
    title: str | None = None
    summary: str | None = None
    portfolio_ytd_pct: float | None = None
    positions: list[NewsletterPosition] | None = None
    watchlist: list[NewsletterPosition] | None = None


class NewsletterNoteOut(BaseModel):
    id: int
    created_at: str
    updated_at: str | None = None
    source: str
    period: str
    published: str | None = None
    title: str | None = None
    summary: str = ""
    portfolio_ytd_pct: float | None = None
    positions: list[NewsletterPosition] = []
    watchlist: list[NewsletterPosition] = []


# ---- Lessons (educational videos, e.g. Course Author) --------------------------
# A rich, VISUAL breakdown of a concept/framework video. Every section is
# optional so each lesson uses only what the video actually contains.


class LessonPoint(BaseModel):
    title: str
    detail: str
    icon: str | None = None  # optional leading emoji


class LessonStep(BaseModel):
    label: str
    detail: str | None = None


class LessonFramework(BaseModel):
    """A named, ordered method from the video (e.g. a stock-picking checklist)."""

    title: str
    steps: list[LessonStep] = []


class LessonPrinciple(BaseModel):
    rule: str  # the pithy rule / mental model
    why: str | None = None  # the rationale


class LessonChartPoint(BaseModel):
    x: str | float
    y: float


class LessonSeries(BaseModel):
    name: str
    color: str | None = None  # optional override; else the app palette
    points: list[LessonChartPoint] = []


class LessonChart(BaseModel):
    """A small data chart illustrating a number from the video (e.g. a
    compounding curve). Rendered with the app's Recharts wrappers."""

    title: str
    kind: Literal["line", "area", "bar"] = "line"
    x_label: str | None = None
    y_label: str | None = None
    y_prefix: str | None = None  # e.g. "$"
    y_suffix: str | None = None  # e.g. "%"
    series: list[LessonSeries] = []
    note: str | None = None


class LessonDiagram(BaseModel):
    """A concept / flow / mind-map, authored as Mermaid text; rendered client-
    side (code-split) into an SVG."""

    title: str | None = None
    mermaid: str


class LessonLevel(BaseModel):
    label: str  # e.g. "Support", "Buy zone", "Fair value"
    price: float


class LessonStockIdea(BaseModel):
    code: str  # market-prefixed, e.g. US.NVDA
    name: str | None = None
    bias: Literal["bullish", "bearish", "neutral"] | None = None
    thesis: str
    levels: list[LessonLevel] = []


class LessonGlossaryItem(BaseModel):
    term: str
    definition: str


class LessonRelated(BaseModel):
    """A cross-link to related material — an in-app hash route (e.g.
    "#/learn/indicators", "#/screener") or an external URL — so a lesson can
    point at the app feature or sibling lesson that builds on it."""

    label: str
    href: str
    note: str | None = None  # one-line reason to follow the link


class LessonFormula(BaseModel):
    """A formula card: the calculation, its pass rule, and a worked example."""

    name: str  # e.g. "Debt to EBITDA"
    formula: str  # e.g. "Total Debt ÷ EBITDA"
    rule: str | None = None  # the pass threshold, e.g. "Less than 3"
    note: str | None = None  # caveats / when it doesn't apply
    example: str | None = None  # a worked example from the lesson


class LessonTable(BaseModel):
    """A comparison / decision table (e.g. the moat tiers, which valuation
    method fits which company)."""

    title: str
    columns: list[str] = []
    rows: list[list[str]] = []
    note: str | None = None


class LessonQuizItem(BaseModel):
    """A self-check question: options, the index of the right one, and why."""

    question: str
    options: list[str] = []
    answer: int = 0
    explain: str | None = None


class LessonStat(BaseModel):
    """A headline number, shown as a big tile under the TL;DR ("+27.7%",
    "Portfolio return in 3 years")."""

    value: str
    label: str
    tone: Literal["up", "down", "neutral"] = "neutral"


class LessonJourneyStep(BaseModel):
    """One stop on a journey (a student's story, a year in review): when, what
    happened, and whether it was a setback or a win."""

    when: str = ""
    title: str
    detail: str = ""
    tone: Literal["up", "down", "neutral"] = "neutral"


class LessonContent(BaseModel):
    """The full structured breakdown of one lesson video (or course deck)."""

    tldr: str = ""
    category: str | None = None  # library section, e.g. "Indicators", "Methodology"
    featured: bool = False  # pin to the top of its source (the flagship deep-dive)
    course: str | None = None  # a multi-lesson course this belongs to (ordered by `order`)
    order: int | None = None  # its lesson number within the course
    tags: list[str] = []  # topic chips, e.g. ["mindset", "valuation"]
    key_points: list[LessonPoint] = []
    frameworks: list[LessonFramework] = []
    principles: list[LessonPrinciple] = []
    charts: list[LessonChart] = []
    diagrams: list[LessonDiagram] = []
    stock_ideas: list[LessonStockIdea] = []
    related: list[LessonRelated] = []  # cross-links to app features / sibling lessons
    formulas: list[LessonFormula] = []
    tables: list[LessonTable] = []
    quiz: list[LessonQuizItem] = []
    quotes: list[str] = []
    glossary: list[LessonGlossaryItem] = []
    takeaways: list[str] = []  # action items / what to do next
    stats: list[LessonStat] = []  # 2-4 headline numbers, tiles under the TL;DR
    journey: list[LessonJourneyStep] = []  # a story told in steps (case studies, reviews)
    journey_title: str | None = None  # e.g. "From $30k loss to beating the market"


class LessonIn(BaseModel):
    channel: str = "courseauthor"  # upsert grouping key
    source: str = "Course Author"  # display name
    video_id: str  # the upsert key
    url: str
    title: str
    published: str | None = None  # YYYY-MM-DD
    duration: str | None = None
    thumbnail: str | None = None
    transcript: str | None = None
    content: LessonContent = LessonContent()


class LessonPatch(BaseModel):
    title: str | None = None
    published: str | None = None
    content: LessonContent | None = None


class LessonOut(BaseModel):
    id: int
    created_at: str
    updated_at: str | None = None
    channel: str
    source: str
    video_id: str
    url: str
    title: str
    published: str | None = None
    duration: str | None = None
    thumbnail: str | None = None
    content: LessonContent = LessonContent()


class MailBriefIn(BaseModel):
    gmail_thread_id: str  # the upsert key
    label: str  # raw Gmail sub-label, e.g. "Trading/Simply Wall St"
    category: str  # promo | story | strategy | stock_update | news
    received_at: str  # YYYY-MM-DD
    sender: str | None = None
    subject: str | None = None
    headline: str
    summary: str | None = None
    tickers: list[str] = []
    webinar_at: str | None = None  # ISO datetime, only if a genuine future date was stated
    webinar_status: str | None = None  # upcoming | past
    link: str | None = None
    # Webinar/offer extras (promo). event_key groups the same event across days.
    event_key: str | None = None
    offer_kind: str | None = None  # free | paid | discount
    price: str | None = None  # free text: "Free", "$497", "50% off"
    expires_at: str | None = None  # YYYY-MM-DD registration deadline / offer expiry


class MailBriefPatch(BaseModel):
    category: str | None = None
    headline: str | None = None
    summary: str | None = None
    tickers: list[str] | None = None
    webinar_at: str | None = None
    webinar_status: str | None = None
    link: str | None = None
    event_key: str | None = None
    offer_kind: str | None = None
    price: str | None = None
    expires_at: str | None = None


class MailBriefOut(BaseModel):
    id: int
    created_at: str
    updated_at: str | None = None
    gmail_thread_id: str
    label: str
    category: str
    received_at: str
    sender: str | None = None
    subject: str | None = None
    headline: str
    summary: str | None = None
    tickers: list[str] = []
    webinar_at: str | None = None
    webinar_status: str | None = None
    link: str | None = None
    event_key: str | None = None
    offer_kind: str | None = None
    price: str | None = None
    expires_at: str | None = None


class ConsensusSource(BaseModel):
    """One source's take on a ticker, for the cross-source consensus panel."""

    source: str  # "Discord · Sifu" or a YouTube channel name
    kind: str  # discord | youtube | social
    stance: str | None = None  # bullish|bearish|neutral|watch (videos) | mentioned (discord)
    note: str | None = None
    date: str | None = None
    url: str | None = None


class ConsensusItem(BaseModel):
    """A ticker flagged by >1 source within a tight time window — recent agreement
    across sources makes it a more reliable read (stale, weeks-apart mentions are
    excluded)."""

    code: str  # US.SYM
    symbol: str
    name: str | None = None
    source_count: int
    latest_date: str | None = None  # most recent mention among the sources
    span_days: int = 0  # spread between earliest & latest mention
    sources: list[ConsensusSource] = []


class SourceCallHorizon(BaseModel):
    """How one call turned out over one horizon. `outcome` is the first barrier
    the price touched: hit (the way the source said), miss (the other way), flat
    (neither, within the horizon) or pending (not enough bars yet)."""

    horizon: int  # trading days
    outcome: str  # hit | miss | flat | pending
    resolved_date: str | None = None
    move_pct: float | None = None  # signed so a correct bearish call is positive
    bench_pct: float | None = None  # US.SPY over the same window, same signing
    excess_pct: float | None = None  # move_pct - bench_pct
    # Return at the END of the window (same signing), regardless of an earlier
    # first-touch — reveals a stopped-out call that recovered, or a hit that
    # reversed. None until the window fully elapses.
    terminal_pct: float | None = None
    terminal_date: str | None = None


class SourceCallOut(BaseModel):
    """One stock call a source made, with how it turned out at each horizon."""

    id: int
    source: str
    video_id: str
    url: str | None = None
    code: str  # market-prefixed, e.g. US.NVDA
    symbol: str
    name: str | None = None
    call_date: str  # YYYY-MM-DD
    stance: str  # bullish | bearish | neutral | watch
    note: str | None = None  # the reason the source gave
    entry_date: str | None = None
    entry_price: float | None = None
    atr_pct: float | None = None
    skip_reason: str | None = None  # set = never scoreable (not why it's pending)
    horizons: list[SourceCallHorizon] = []
    # the call's level card (stock-page level chips), when asked for one ticker
    levels: dict[str, str | None] | None = None
    # The level card as numbers (entry / stop / target + the raw text) and how
    # that plan played out as a trade (services/source_levels.py).
    stated_levels: dict | None = None
    level_result: dict | None = None


class SourceScoreCell(BaseModel):
    """One source's record over one horizon. `win_rate` counts hits against
    hits+misses only — a flat call didn't go anywhere, which is a separate fact
    (`flat`) from being pointed the wrong way."""

    horizon: int
    scored: int  # hits + misses (the win-rate denominator)
    hits: int
    misses: int
    flat: int
    pending: int
    win_rate: float | None = None  # 0..1, null below the sample gate
    wilson_lo: float | None = None  # 95% interval — small samples are noisy
    wilson_hi: float | None = None
    beat_market: int = 0  # resolved calls that beat SPY
    beat_market_rate: float | None = None  # 0..1
    avg_excess_pct: float | None = None


class SourceScore(BaseModel):
    """A source's full record: overall per horizon, plus the bullish/bearish
    split (a source can read one side of the market well and the other badly)."""

    source: str
    calls: int  # every call harvested, including watch/neutral
    directional: int  # bullish + bearish
    unique_tickers: int
    first_call: str | None = None
    last_call: str | None = None
    overall: list[SourceScoreCell] = []
    bullish: list[SourceScoreCell] = []
    bearish: list[SourceScoreCell] = []
    # the source's stated levels played as trades (services/source_levels.summarize)
    levels: dict | None = None


class SourceScoreboard(BaseModel):
    horizons: list[int] = []
    min_scored: int  # sample gate below which a source isn't ranked
    collapse_repeats: bool = False
    sources: list[SourceScore] = []
    total_calls: int = 0
    total_scored: int = 0
    last_resolved_at: str | None = None


class SourceCallSyncResult(BaseModel):
    added: int = 0
    updated: int = 0
    total: int = 0


class SourceCallResolveResult(BaseModel):
    evaluated: int = 0  # calls that got at least one horizon decided this run
    skipped: int = 0  # calls marked permanently unscoreable
    pending: int = 0  # still waiting for bars
    errors: list[str] = []
    busy: bool = False  # another sweep was already running; this one no-opped
    cache_only: bool = False  # download quota nearly spent, scored from cache


class NewsItemOut(BaseModel):
    id: int
    published_raw: str | None = None
    published_sort: str | None = None
    source: str | None = None
    title: str
    link: str
    tickers: list[str] = []
    sentiment: str = "neutral"  # good | bad | neutral
    view_count: int = 0
    analysis: str | None = None


class NewsPatch(BaseModel):
    analysis: str | None = None


class BacktestRequest(BaseModel):
    """Replay a strategy over cached candles. Each new code costs one quota'd
    candle download, hence the 30-code cap."""

    codes: list[str] = Field(min_length=1, max_length=30)
    timeframe: Literal["15m", "30m", "60m", "DAY", "WEEK"] = "DAY"
    start_date: str  # 'YYYY-MM-DD' — first date a signal may fire
    end_date: str | None = None  # inclusive; None = latest cached bar
    position_size: float = Field(default=1000.0, gt=0)  # $ deployed per entry
    # Position sizing. 'notional' = deploy position_size per trade (the $ risk
    # floats with the stop distance). 'risk' = size so a full stop loses exactly
    # `risk_dollars` (= 1R); position_size is then just the account base for
    # return %. Target 2R is +2×risk_dollars automatically.
    sizing: Literal["notional", "risk"] = "notional"
    risk_dollars: float = Field(default=50.0, gt=0, le=1_000_000)
    # Stop source. 'strategy' = the formation's own stop; 'atr' = stop sits
    # `stop_atr_mult` × ATR(stop_atr_period) from the entry instead.
    stop_source: Literal["strategy", "atr"] = "strategy"
    stop_atr_mult: float = Field(default=1.5, gt=0, le=20)
    stop_atr_period: int = Field(default=14, ge=2, le=200)
    require_context: bool = True  # only trade context-confirmed (valid) signals
    target_r: float = Field(default=2.0, ge=0.5, le=10)  # take-profit in R
    # What the take-profit target does. 100 = full exit at the target (classic).
    # 0 = no fixed target — the trailing stop / breakeven / initial stop run the
    # trade. Between = scale OUT that % at the target and trail the remainder.
    target_scale_pct: float = Field(default=100.0, ge=0, le=100)
    breakeven: bool = True  # move stop to entry after +1R
    max_hold_bars: int = Field(default=40, ge=1, le=400)  # time stop
    # Bounce only: which side(s) to trade. Force Strike is LONG-only anyway.
    direction: Literal["LONG", "SHORT", "BOTH"] = "BOTH"
    # Bounce only: which EMAs may be bounced off. Empty / None = all of them,
    # which is the default; narrowing it lets one EMA be measured on its own.
    emas: list[Literal["EMA18", "EMA50", "EMA100", "EMA150", "EMA200"]] | None = None
    # Bounce only: also count a "near-EMA" pullback (low comes down to just ABOVE
    # the EMA without piercing it, on a bullish candle making a fresh local low)
    # as a valid setup. Off by default — the standard formations require the
    # shadow to pierce the EMA. Experimental / measurable in isolation.
    include_near: bool = False
    # Bounce only: which CONTEXT filters a signal must pass to be tradable.
    # Empty / None = none of them, i.e. take every valid formation. These are
    # quality screens, not part of the setup, so they are opt-in and measurable
    # one at a time rather than a single hidden "require context" AND.
    bounce_filters: (
        list[
            Literal[
                "STOCH", "MACD", "STRONG_CONFIRM", "SKIP_CHOP", "CHOP_BUFFER",
                "SKIP_ALL_COILS", "REQUIRE_TESTED", "SKIP_EXTENDED", "SKIP_WIDE_STOP",
                # market / quality gates (backtest_service._bounce_gate)
                "MARKET_REGIME", "RS_LEADER", "VOLUME_CONFIRM", "ADX_TREND", "ATR_STOP_FLOOR",
            ]
        ]
        | None
    ) = None
    # SKIP_EXTENDED (Bounce Aggressive): stand aside when the confirmation close
    # is more than this many ATRs past the tested EMA — the move already happened.
    extended_atr: float = Field(default=1.5, gt=0, le=10)

    # ---- candle_reversal only -----------------------------------------------
    # Which candlestick patterns to trade (keys from services/candles). Empty /
    # None = every reversal pattern that matches `direction`.
    candle_patterns: list[str] | None = None
    # Require the pattern's preceding-trend gate (a bullish reversal only after a
    # decline, a bearish one after an advance). Off = trade the shape anywhere.
    candle_require_trend: bool = True
    # ---- optional candlestick EXIT (any strategy) ---------------------------
    # Close an open position when an OPPOSING reversal pattern prints (a bearish
    # pattern for a long, a bullish one for a short). Off by default — it's an
    # extra exit trigger layered on top of the stop / target / trail.
    candle_exit: bool = False
    # Restrict which OPPOSING patterns fire the exit (keys from services/candles);
    # empty / None = every opposing reversal pattern.
    candle_exit_patterns: list[str] | None = None
    # Only arm the pattern exit once the trade has first reached +1R. The case it
    # targets is a runner that ran to a gain and then handed it back into a
    # stop-out, so by default a bearish print can't close a trade that never got
    # there. Off = exit on the pattern whenever it prints.
    candle_exit_after_1r: bool = True

    # ---- trailing stop (any strategy; see services/exits.py) ----------------
    # 'off' keeps the plain target/stop/breakeven exit. 'atr' is the Chandelier
    # Exit and the one that adapts across tickers by itself.
    trail_mode: Literal["off", "atr", "percent", "dollar", "ma", "structure", "r"] = "off"
    trail_atr_mult: float = Field(default=3.0, gt=0, le=10)
    trail_atr_period: int = Field(default=22, ge=2, le=200)
    trail_pct: float = Field(default=8.0, gt=0, le=50)
    trail_dollar: float = Field(default=5.0, gt=0, le=10000)  # flat $ give-back
    trail_ma: int = Field(default=20, ge=2, le=200)
    trail_swing: int = Field(default=5, ge=1, le=20)
    trail_r: float = Field(default=1.0, gt=0, le=10)
    trail_activate_r: float = Field(default=1.0, ge=0, le=10)
    trail_on_close: bool = False

    def trail_config(self) -> "TrailConfig":
        """The exit engine's config — keeps that module free of any web schema."""
        from .services.exits import TrailConfig

        return TrailConfig(
            mode=self.trail_mode,
            atr_mult=self.trail_atr_mult,
            atr_period=self.trail_atr_period,
            percent=self.trail_pct,
            dollar=self.trail_dollar,
            ma_period=self.trail_ma,
            swing_lookback=self.trail_swing,
            r_mult=self.trail_r,
            activate_r=self.trail_activate_r,
            on_close=self.trail_on_close,
        )


class BacktestTrade(BaseModel):
    code: str
    direction: Literal["LONG", "SHORT"] = "LONG"
    entry_date: str
    entry_price: float
    exit_date: str
    exit_price: float
    qty: float  # position_size / entry (fractional allowed in backtest)
    pnl: float  # USD
    pnl_pct: float
    r_multiple: float  # (exit − entry) / risk, sign-adjusted for shorts
    exit_reason: str  # TARGET / STOP / BREAKEVEN / TIME / EOD / NO_FILL
    bars_held: int
    # Risk plan the trade was managed against, so the chart can shade the stop
    # and target zones and the table can state both prices.
    stop_price: float  # the strategy's initial (protective) stop
    target_price: float  # take-profit at target_r × R
    # Where the protective stop actually stood at exit — equals stop_price on a
    # clean STOP, moves to entry on BREAKEVEN, rides up/down under a TRAIL. Lets
    # the chart draw the original stop AND the trailed stop that finally fired.
    exit_stop: float
    peak_price: float  # best (most-favorable) price reached while open — the MFE
    # Only on a TRAIL exit: % the price gave back from its peak to the trailed
    # stop that ended the trade. None otherwise.
    trail_giveback_pct: float | None = None
    # Scale-out: set only when the trade banked a partial at the target and
    # trailed the rest. The % taken, the price, and the date of that first leg.
    scale_out_pct: float | None = None
    scale_price: float | None = None
    scale_date: str | None = None
    # Set only on a PATTERN exit: the candlestick pattern that triggered it
    # (key for linking to Learn, English name for display).
    exit_pattern: str | None = None
    exit_pattern_name: str | None = None
    # The formation that triggered the entry (feeds the annotated chart) —
    # exactly one is set, matching the backtested strategy.
    signal: FsMatch | None = None
    bounce_signal: BounceMatch | None = None
    bfb_signal: BfbMatch | None = None
    tt_signal: ThirtyTurnMatch | None = None


class EquityPoint(BaseModel):
    date: str
    equity: float  # cumulative realized P&L (USD) after this trade's exit


class BacktestByStock(BaseModel):
    code: str
    trades: int
    wins: int
    losses: int
    win_rate: float | None
    net_pnl: float
    return_pct: float
    profit_factor: float | None
    avg_r: float | None
    max_drawdown: float
    annualized_pct: float | None


class BacktestSummary(BaseModel):
    trades: int
    wins: int
    losses: int
    win_rate: float | None
    net_pnl: float  # total USD won/lost
    profit_factor: float | None
    avg_win: float | None
    avg_loss: float | None
    avg_r: float | None  # mean R multiple (expectancy in R)
    max_drawdown: float  # most negative equity dip from a prior peak (USD)
    position_size: float
    return_pct: float  # net_pnl / position_size × 100 (ROI on one working position)
    annualized_pct: float | None  # CAGR over the tested window (None if < ~1 month)


class BacktestResult(BaseModel):
    summary: BacktestSummary
    by_stock: list[BacktestByStock]
    trades: list[BacktestTrade]
    equity_curve: list[EquityPoint]


class PatternExitQuality(BaseModel):
    """How good an idea it would be to EXIT on this pattern, measured over the
    baseline run (no pattern exit) of a given setup. For each trade, once it is
    past +1R, the first bar an opposing reversal prints is a candidate exit; we
    compare exiting there (that bar's close, in R) with the trade's actual
    held-to-end R. GOOD = exiting beats holding (price then decayed to BE/stop);
    BAD = holding beats exiting (price ran on to the target)."""

    key: str
    name_en: str
    direction: str  # the pattern's own direction (bearish = a long's opposing exit)
    signals: int  # trades where this pattern printed as a candidate exit (past +1R)
    good: int
    bad: int
    neutral: int  # within ±0.05R either way — a wash
    good_rate: float | None  # good / (good + bad); None when neither fired
    avg_r_saved: float | None  # mean (exit R − held R) — net R the exit adds on average


# ---- Auto-recorded win-rate stats (every run; see services/backtest_stats) ---
class BacktestStatSetup(BaseModel):
    """One distinct setup (entry + exit + management signature) for a stock, with
    its measured win rate over every run recorded for it."""

    signature: str
    label: str  # compact human summary, e.g. "2R · BE · trail ATR×3 · ctx"
    trades: int
    wins: int
    losses: int
    win_rate: float | None
    avg_r: float | None
    last_run_at: str
    best: bool  # the best-win-rate setup in its (strategy, direction, tf) group
    # The span of ACTUAL trades (first → last entry date) this bucket covers — the
    # honest "over what period" for the win rate. Not the requested backtest window
    # (which isn't stored; the bucket merges re-runs over overlapping ranges).
    first_entry: str | None = None
    last_entry: str | None = None


class BacktestStatByStock(BaseModel):
    """A stock's setups grouped by strategy × direction × timeframe."""

    strategy_id: str
    direction: str  # LONG | SHORT
    timeframe: str
    trades: int
    wins: int
    win_rate: float | None
    best_label: str | None
    best_win_rate: float | None
    first_entry: str | None = None  # earliest / latest actual trade across setups
    last_entry: str | None = None
    setups: list[BacktestStatSetup]


class BacktestStatByStrategy(BaseModel):
    """A strategy's overall measured win rate for one direction, across all
    stocks and setups, plus the best-win-rate stock."""

    strategy_id: str
    direction: str  # LONG | SHORT
    trades: int
    wins: int
    losses: int
    win_rate: float | None
    avg_r: float | None
    stocks: int
    top_code: str | None
    top_win_rate: float | None
    top_trades: int | None


class BacktestStatTopStock(BaseModel):
    """One stock in a strategy's win-rate ranking — feeds the Strategies page's
    live 'Recommended tickers' fallback tier (proven names, when few are printing
    a fresh setup)."""

    code: str
    trades: int
    wins: int
    win_rate: float | None


class BacktestEmaRank(BaseModel):
    """One EMA's pooled win rate + expectancy on a timeframe, from ISOLATED
    per-EMA backtests (emas=[X])."""

    ema: str  # EMA18 | EMA50 | EMA100 | EMA150 | EMA200
    trades: int
    wins: int
    win_rate: float | None
    avg_r: float | None


class BacktestEmaRankingTf(BaseModel):
    """Per-EMA ranking for one timeframe, best expectancy first — the pinned
    'which EMA works best' board on the Strategies page (Bounce family)."""

    timeframe: str
    rows: list[BacktestEmaRank]


class SavedTrade(BaseModel):
    """One trade kept with a saved backtest — the core numbers (enough for the
    ledger table and the stop/target chart) plus a user remark and pin flag for
    later investigation. The heavy formation-signal object is deliberately not
    stored; re-open the live detector if the annotated formation is needed."""

    code: str
    direction: Literal["LONG", "SHORT"] = "LONG"
    entry_date: str
    entry_price: float
    exit_date: str
    exit_price: float
    qty: float
    pnl: float
    pnl_pct: float
    r_multiple: float
    exit_reason: str
    bars_held: int
    stop_price: float
    target_price: float
    exit_stop: float
    peak_price: float
    trail_giveback_pct: float | None = None
    # Scale-out first leg (see BacktestTrade). None when the trade exited whole.
    scale_out_pct: float | None = None
    scale_price: float | None = None
    scale_date: str | None = None
    # PATTERN exit only: the candlestick pattern that triggered the exit.
    exit_pattern: str | None = None
    exit_pattern_name: str | None = None
    # User annotations — the point of saving trades.
    remark: str | None = None
    pinned: bool = False


class SavedTradePatch(BaseModel):
    """Edit one saved trade's annotations. Both optional so a pin toggle and a
    remark edit are independent calls."""

    remark: str | None = None
    pinned: bool | None = None


class SavedBacktestIn(BaseModel):
    """One saved per-ticker backtest result (the run's params + that ticker's
    metrics), so runs can be revisited and compared over time."""

    strategy_id: str
    code: str
    timeframe: str
    start_date: str
    end_date: str | None = None
    position_size: float
    target_r: float
    # How the target behaved (see BacktestRequest.target_scale_pct). 100 = full
    # exit; 0 = no target; between = scale-out %. Defaults to 100 for legacy
    # rows saved before this existed.
    target_scale_pct: float = 100.0
    # Sizing / stop model of the run (see BacktestRequest). Defaults match the
    # classic behaviour so legacy rows read correctly.
    sizing: str = "notional"
    risk_dollars: float = 50.0
    stop_source: str = "strategy"
    stop_atr_mult: float = 1.5
    stop_atr_period: int = 14
    breakeven: bool
    max_hold_bars: int
    require_context: bool
    # Bounce only: which EMAs the run was limited to, comma-joined
    # ("EMA50,EMA200"). None / empty = all of them.
    emas: str | None = None
    # Bounce only: the context filters the run required, comma-joined.
    bounce_filters: str | None = None
    # Bounce only: whether the near-EMA setup was included. Part of the saved-run
    # identity so a near-EMA variant saves as its own row.
    include_near: bool = False
    # Trailing-stop settings of the run, human-readable ("r 1.0R @1R close").
    trail: str | None = None
    # Which side(s) the run traded (LONG/SHORT/BOTH). Only sent by strategies
    # that support both sides; None = long-only strategy / legacy row.
    direction: str | None = None
    # Candlestick EXIT rule of the run — part of the saved-run identity so a
    # candle-exit variant saves as its own row. Patterns comma-joined; None =
    # all opposing. after_1r is canonical True when the exit is off.
    candle_exit: bool = False
    candle_exit_patterns: str | None = None
    candle_exit_after_1r: bool = True
    # candle_reversal ENTRY knobs — part of the saved-run identity: the traded
    # patterns (comma-joined sorted keys; None = every reversal pattern) and the
    # preceding-trend gate. Defaults on other strategies / legacy rows.
    candle_patterns: str | None = None
    candle_require_trend: bool = True
    # The individual trades this ticker took in the run, for later review and
    # remarks. Empty on legacy rows saved before this existed.
    saved_trades: list[SavedTrade] = []
    trades: int
    wins: int
    losses: int
    win_rate: float | None = None
    net_pnl: float
    return_pct: float
    profit_factor: float | None = None
    avg_r: float | None = None
    max_drawdown: float = 0.0
    annualized_pct: float | None = None


class SaveBacktestRequest(BaseModel):
    records: list[SavedBacktestIn] = Field(min_length=1, max_length=60)


class SavedBacktestOut(SavedBacktestIn):
    id: int
    created_at: str


class Alert(BaseModel):
    """One moomoo price reminder."""

    code: str
    # moomoo's own id, and a STRING on purpose: the keys are int64 (e.g.
    # 1763715912130575717) and JSON numbers are IEEE doubles in a browser, so
    # as a number this silently lands on 1763715912130575600 and every edit or
    # delete would address the wrong reminder. Kept as text end to end and
    # converted back to int only at the SDK call.
    key: str | None = None
    name: str | None = None
    reminder_type: str | None = None  # e.g. PRICE_UP, PRICE_DOWN
    freq: str | None = None  # ONCE / ONCE_A_DAY / ALWAYS
    value: float | None = None
    enabled: bool | None = None
    note: str | None = None
    last_price: float | None = None  # latest snapshot price for % distance
    # When the reminder was created. moomoo exposes no such field - this is
    # decoded from the key's millisecond-epoch prefix (see
    # routers.market.created_at_from_key) and is None whenever the key does not
    # fit that shape, so the UI can say nothing rather than guess.
    created_at: str | None = None  # ISO-8601 UTC
    # When a ONCE reminder triggered - also not a moomoo field. Noticed by
    # services/alert_history when an armed reminder turns itself off, so it is
    # the moment that was SEEN; `fired_after` is the last time it was still
    # armed, making the true fire time somewhere in (fired_after, fired_at].
    # None for reminders that were already off before the app started watching.
    fired_at: str | None = None  # ISO-8601 UTC
    fired_after: str | None = None  # ISO-8601 UTC


class AlertIn(BaseModel):
    """A new price reminder."""

    code: str
    reminder_type: str = "PRICE_DOWN"
    freq: str = "ONCE"
    value: float
    note: str | None = None


class AlertPatch(BaseModel):
    """Edit one reminder. Every field is optional; omitted fields are left as
    they are. `enabled` alone maps to the SDK's ENABLE/DISABLE ops rather than
    MODIFY, which is why it is handled separately from the value/note edit."""

    value: float | None = None
    note: str | None = None
    freq: str | None = None
    enabled: bool | None = None
    # Required when anything else changes: the SDK's MODIFY rewrites the
    # reminder wholesale, so the type has to be restated or it is lost.
    reminder_type: str | None = None


class AlertSuggestion(BaseModel):
    """A level worth an alert, drawn from the analyst plans and/or fair value.

    `confluence` means both pointed at the same level — the one case where two
    weak signals are genuinely worth more than either alone.
    """

    code: str
    name: str | None = None
    value: float
    reminder_type: str  # PRICE_UP (resistance) / PRICE_DOWN (support)
    kind: str  # support | resistance | fair_value
    reason: str
    sources: list[str] = []
    last_price: float | None = None
    distance_pct: float | None = None
    confluence: bool = False


class TechCheck(BaseModel):
    key: str  # trend | macd | rsi | stoch | bb | vol
    label: str
    vote: int  # +1 bullish, -1 bearish, 0 neutral / caution
    state: str  # short tile text, e.g. "Uptrend", "Overbought"
    detail: str  # the numbers behind the vote


class TechSignal(BaseModel):
    """One ticker's Technical Signals read (services/tech_signals.py)."""

    code: str
    available: bool  # False = not enough cached daily history
    stale: bool = False  # newest cached bar is too old to trust
    as_of: str | None = None
    verdict: str | None = None  # Strong Bullish … Strong Bearish
    tone: int = 0  # +1 / 0 / -1
    net: int = 0
    bulls: int = 0
    bears: int = 0
    checks: list[TechCheck] = []
    price: float | None = None
    day_pct: float | None = None
    rsi: float | None = None
    macd: float | None = None
    signal: float | None = None
    spark: list[float] = []  # last 60 closes
    spark_sma: list[float | None] = []  # 20-day SMA over the same bars


class AlertSuggestionFeed(BaseModel):
    """The cached shortlist, plus how fresh it is.

    A wrapper rather than a bare list because the list is served from a cache
    that may be rebuilding: the panel has to be able to say "as of 09:14" and
    "building, about a minute" instead of silently showing a stale or empty
    board. See services/suggestion_cache.py for why it is cached at all.
    """

    items: list[AlertSuggestion] = []
    generated_at: str | None = None  # ISO UTC, None before the first build
    building: bool = False  # a rebuild is running right now
    stale: bool = False  # the inputs changed, or it aged past MAX_AGE
    error: str | None = None  # the last rebuild's failure, if it had one


class PnlCurvePoint(BaseModel):
    """One day of the P&L curve (USD base, like the ledger aggregates)."""

    date: str  # 'YYYY-MM-DD'
    realized: float  # cumulative realized P&L up to this date
    unrealized: float  # lots open today, valued at this date's close
    total: float  # realized + unrealized + income
    # total / capital base × 100: net deposits to that date when the cash-flow
    # ledger has them (services/cash_flow_service.py), else BASE_CAPITAL_<account>
    yield_pct: float | None = None
    # cumulative dividends net of withholding tax, minus interest paid (USD)
    income: float = 0.0
    # the capital base this point's yield_pct used (USD)
    base: float | None = None


class ClosedTrade(BaseModel):
    """One FIFO round trip (entry lot matched against an exit fill)."""

    code: str
    name: str | None = None
    qty: float
    direction: Literal["LONG", "SHORT"]
    entry_price: float
    exit_price: float
    entry_time: str | None = None
    exit_time: str | None = None
    pnl: float
    # The orders that opened and closed this round trip - how the Trade Review
    # finds the plan (order_plans) behind it.
    entry_order_id: str | None = None
    exit_order_id: str | None = None


class SymbolStats(BaseModel):
    code: str
    name: str | None = None
    realized_pnl: float
    closed_trades: int
    wins: int
    losses: int
    win_rate: float | None = None
    open_qty: float


class LedgerSummary(BaseModel):
    realized_pnl: float
    # Sum of known fees/charges (real account only; None = no fee data).
    # Closed-trade P&L is already net of these where they exist.
    fees_total: float | None = None
    closed_trades: int
    wins: int
    losses: int
    win_rate: float | None = None
    avg_win: float | None = None
    avg_loss: float | None = None
    profit_factor: float | None = None
    last_sync_utc: str | None = None


class LedgerResponse(BaseModel):
    summary: LedgerSummary
    by_symbol: list[SymbolStats]


# ---- Daily Review tasks ----

TaskCategory = Literal[
    "routine", "signals", "valuation", "backtest", "insight", "learn", "earnings", "alerts", "mail", "news",
    "orders", "trader", "patterns", "activity", "positions",
]


class TaskLine(BaseModel):
    """One row inside a task (a roundup's ticker): a label, a short result,
    a tone for its colour and where tapping it goes."""

    label: str
    text: str | None = None
    tone: Literal["up", "down", "neutral"] = "neutral"
    href: str | None = None


class TaskOut(BaseModel):
    """One Daily-Review item. Derived tasks are rebuilt from app state on every
    fetch; done comes from the ack table. `created_at` is when the underlying
    event happened (for the age display), not when the task row was built."""

    key: str
    category: TaskCategory
    title: str
    detail: str | None = None
    href: str | None = None  # frontend hash route, e.g. '#/signals'
    created_at: str | None = None
    done: bool = False
    items: list[TaskLine] = []


class TasksResponse(BaseModel):
    date: str  # server-local YYYY-MM-DD the list was built for
    open_count: int
    done_count: int
    tasks: list[TaskOut]
    # Titles just auto-completed by this call (dwell) — empty for a plain fetch;
    # lets the UI toast "task completed".
    just_completed: list[str] = []


class TaskComplete(BaseModel):
    key: str
    done: bool = True


class TaskAutoComplete(BaseModel):
    """Dwell auto-complete: the user spent long enough on a page, so its
    read/review tasks are marked done. `page` is a logical page id."""

    page: str


class TaskPush(BaseModel):
    """Frontend-reported task (events only the browser sees, e.g. a background
    backtest finishing). Same key = replace + re-open."""

    key: str
    category: TaskCategory
    title: str
    detail: str | None = None
    href: str | None = None
    # False: refresh the text but keep a ticked-off task done — for reminders the
    # browser re-pushes on every visit (earnings), which must not re-open
    reopen: bool = True
    items: list[TaskLine] = []


# ---- Data cleanup (retention) ----


class CleanupModule(BaseModel):
    """One module's retention status, for the cleanup consent prompt."""

    key: str  # 'mail' | 'insight' | 'news' | 'learn'
    label: str  # human label, e.g. "News"
    period: str  # retention window, e.g. "2 weeks"
    eligible: int  # rows older than the cutoff (would be deleted)
    total: int  # total rows in the module (context)
    cutoff: str  # YYYY-MM-DD; rows strictly before this are eligible
    oldest: str | None = None  # oldest eligible date, for the prompt


class CleanupPreview(BaseModel):
    modules: list[CleanupModule]
    eligible_total: int


class CleanupRunRequest(BaseModel):
    keys: list[str]  # module keys the user approved for cleanup


class CleanupResult(BaseModel):
    deleted: dict[str, int]  # module key -> rows deleted
    files_removed: int  # media folders removed (Discord screenshots)
    total: int  # rows deleted across all modules


# ---- Notes ----

NoteColor = Literal["default", "idea", "warning", "bullish", "bearish"]
NoteLevel = Literal["low", "normal", "important"]  # priority tag, independent of colour


class NoteOut(BaseModel):
    id: int
    created_at: str
    updated_at: str | None = None
    title: str | None = None
    body: str = ""
    quote: str | None = None  # text highlighted on the source page
    source_label: str | None = None  # e.g. 'Insight · Nova Markets'
    source_href: str | None = None  # in-app hash route back to it
    backtest_settings: str | None = None  # copied run-settings block (BACKTEST notes)
    tickers: list[str] = []
    images: list[str] = []  # /api/note_media/<id>/<name> URLs
    color: NoteColor = "default"
    level: NoteLevel = "normal"
    pinned: bool = False


class NoteIn(BaseModel):
    title: str | None = None
    body: str = ""
    quote: str | None = None
    source_label: str | None = None
    source_href: str | None = None
    backtest_settings: str | None = None
    tickers: list[str] = []
    images: list[str] = []  # base64 data URLs (pasted screenshots)
    color: NoteColor = "default"
    level: NoteLevel = "normal"
    pinned: bool = False


class NotePatch(BaseModel):
    title: str | None = None
    body: str | None = None
    quote: str | None = None
    tickers: list[str] | None = None
    images: list[str] | None = None  # replaces the set when given
    color: NoteColor | None = None
    level: NoteLevel | None = None
    pinned: bool | None = None
    # The "From" module. Applied only when the request actually carries them
    # (see the patch handler) so a partial patch — e.g. a pin toggle — never
    # wipes the source. None is a valid value here: it clears the module.
    source_label: str | None = None
    source_href: str | None = None
    backtest_settings: str | None = None


class NoteShareStatus(BaseModel):
    export_ready: bool
    export_dir: str | None = None


class NoteExportResult(BaseModel):
    ok: bool
    dir: str
    written: int
    skipped: int


# ---- earnings calendar ------------------------------------------------------

# verdict: double_beat · single_beat · double_miss · beat · miss · reported · pending
_EarningsVerdict = Literal[
    "double_beat", "single_beat", "double_miss", "beat", "miss", "reported", "pending"
]


class EarningsCalItem(BaseModel):
    """One stock's earnings on the weekly board (upcoming or already reported)."""

    code: str
    symbol: str
    name: str | None = None
    date: str | None = None
    timing: Literal["before", "after", "regular"] = "regular"
    period: str | None = None
    market_cap: float | None = None
    iv: float | None = None
    held: bool = False
    watched: bool = False
    notable: bool = False
    released: bool = False
    eps_actual: float | None = None
    eps_predict: float | None = None
    revenue_actual: float | None = None
    revenue_predict: float | None = None
    eps_surprise_pct: float | None = None
    revenue_surprise_pct: float | None = None
    eps_beat: bool | None = None
    revenue_beat: bool | None = None
    verdict: _EarningsVerdict = "pending"


class EarningsDay(BaseModel):
    date: str
    weekday: str
    before: list[EarningsCalItem] = []
    after: list[EarningsCalItem] = []
    regular: list[EarningsCalItem] = []


class EarningsWeek(BaseModel):
    week_start: str
    week_end: str
    days: list[EarningsDay]
    counts: dict[str, int]


class EarningsReactionPoint(BaseModel):
    period: str | None = None
    date: str | None = None
    reaction_pct: float | None = None


class EarningsLatest(BaseModel):
    date: str | None = None
    period: str | None = None
    eps_actual: float | None = None
    eps_predict: float | None = None
    revenue_actual: float | None = None
    revenue_predict: float | None = None
    eps_beat: bool | None = None
    revenue_beat: bool | None = None
    eps_surprise_pct: float | None = None
    revenue_surprise_pct: float | None = None
    verdict: _EarningsVerdict | None = None
    reaction_pct: float | None = None
    yoy_revenue: float | None = None
    yoy_eps: float | None = None


class EarningsTrackReport(BaseModel):
    date: str | None = None  # None: a quarter moomoo's report list skips (filled from statements)
    period: str | None = None
    pub_type: str | None = None
    eps_actual: float | None = None
    eps_est: float | None = None
    eps_surprise: float | None = None  # fraction; None when the estimate is ~0
    rev_actual: float | None = None
    rev_est: float | None = None
    rev_surprise: float | None = None
    implied_move: float | None = None  # options-implied move, in %
    reaction: float | None = None  # first session after the report, fraction
    basis_gap: bool = False  # GAAP EPS "miss" with revenue in line: likely one-off charges
    source: str | None = None  # "statements": actuals only, from the quarterly statements


class EarningsTally(BaseModel):
    n: int
    beat: int
    met: int
    missed: int
    beat_rate: float | None = None
    avg_surprise: float | None = None
    median_surprise: float | None = None


class EarningsTrackStats(BaseModel):
    eps: EarningsTally
    rev: EarningsTally
    double_beats: int
    both_n: int
    reaction_n: int
    up_after: int
    avg_abs_reaction: float | None = None
    avg_implied_move: float | None = None  # fraction
    beyond_implied: int
    implied_n: int
    beat_but_fell: int
    typical_move: float | None = None  # mean |report-day move|, newest 4 reports
    atr_pct: float | None = None  # ATR(14) / price now
    gap_risk: dict | None = None  # {ratio, down_past, worse_than_1_5r} vs a 1.5xATR stop (measured)
    gap_risk_n: int = 0
    eps_comparable: bool  # False: GAAP actual vs adjusted consensus gaps in 2+ quarters
    basis_gaps: int
    base_eps_beat: float
    base_rev_beat: float


class EarningsEstimatePoint(BaseModel):
    as_of: str
    eps_est: float | None = None
    rev_est: float | None = None


class EarningsNext(BaseModel):
    date: str
    period: str | None = None
    pub_type: str | None = None
    eps_est: float | None = None
    rev_est: float | None = None
    eps_yoy: float | None = None
    rev_yoy: float | None = None
    eps_if_usual: float | None = None  # consensus x (1 + median past surprise)
    rev_if_usual: float | None = None
    # phase 2: revisions of this report's consensus (fraction vs N days ago)
    est_since: str | None = None
    est_points: int = 0
    eps_rev_7d: float | None = None
    eps_rev_30d: float | None = None
    eps_rev_90d: float | None = None
    rev_rev_7d: float | None = None
    rev_rev_30d: float | None = None
    rev_rev_90d: float | None = None
    est_history: list[EarningsEstimatePoint] = []


class EarningsTrack(BaseModel):
    """The stock page's Earnings Track Record (services/earnings_track.py)."""

    code: str
    filling: bool  # a background backfill is running; poll again shortly
    reports: list[EarningsTrackReport] = []
    stats: EarningsTrackStats
    next: EarningsNext | None = None


class EarningsStockDetail(BaseModel):
    code: str
    symbol: str
    name: str | None = None
    next_date: str | None = None
    latest: EarningsLatest | None = None
    highlights: list[str] = []
    history: list[EarningsReactionPoint] = []
    analyst: AnalystConsensus | None = None
    summarize_prompt: str


# ---- candlestick patterns ----------------------------------------------------
# Shared by the Learn reference (schematic diagrams) and the screener scan (real
# OHLC of a detected formation). The detection math lives in services/candles.py;
# the reference prose lives in services/candle_defs.py. Both feed these models.
_CandleDir = Literal["bullish", "bearish"]
_CandleCat = Literal["single", "dual", "triple", "multi"]
_CandleRole = Literal["setup", "signal", "confirm", "context"]


class CandleBar(BaseModel):
    """One candle in a schematic diagram OR one real detected bar."""

    o: float
    h: float
    l: float
    c: float
    label: str | None = None  # short caption under the candle, e.g. "reversal"
    role: _CandleRole | None = None  # tints the candle in the diagram


class CandleGuide(BaseModel):
    """A horizontal reference line on a diagram (support / resistance / the body
    midpoint a piercing must clear, etc.)."""

    kind: Literal["support", "resistance", "neckline", "mid", "ema"]
    price: float
    label: str | None = None


class CandleAnnotation(BaseModel):
    """A callout tied to a candle index, pointing at a key feature."""

    at: int  # index into the diagram's `candles`
    text: str
    part: Literal["upper", "lower", "body", "top", "bottom"] | None = None


class CandleDiagramSpec(BaseModel):
    """A hand-authored schematic of one formation, rendered as SVG client-side."""

    candles: list[CandleBar] = []
    guides: list[CandleGuide] = []
    annotations: list[CandleAnnotation] = []


class CandlePatternDef(BaseModel):
    """One catalogue entry — the teaching content for a pattern, sitting beside
    the detector of the same `key` in services/candles.py."""

    key: str
    name_en: str
    name_zh: str
    aka: list[str] = []  # other names for the same shape
    direction: _CandleDir
    category: _CandleCat
    span: int  # 1 / 2 / 3 candles
    trend: Literal["down", "up"]  # the trend it should appear in
    summary: str
    formation: list[str]  # what the candles look like
    detection: list[str]  # the exact rules the detector enforces
    how_to_spot: list[str]  # reading it on a live chart
    diagram: CandleDiagramSpec
    # How the wicks/tails figure into THIS pattern's rule, so the Learn page can
    # highlight it up front: "key" = shadows define or are required by the shape,
    # "bonus" = not required but they strengthen it, "ignored" = the rule reads
    # the bodies / closes only and wick length doesn't matter.
    shadow_role: Literal["key", "bonus", "ignored"] = "ignored"
    shadow_note: str = ""  # one-line explanation of the role above


class BounceShapeDef(BaseModel):
    """One of the Bounce detector's EMA-test reversal shapes (PIN / TWO_CANDLE /
    TRADE_THROUGH / RECLAIM). Distinct from the candlestick reversal patterns:
    these describe how the reversal candle interacts with the tested EMA line, and
    sit beside `bounce_service._pattern`. Drives the Learn 'EMA Bounce Shapes'
    reference and is linked from the Bounce trade / strategy views."""

    key: str  # routing slug: pin | two_candle | trade_through | reclaim
    detector_key: str  # PIN | TWO_CANDLE | TRADE_THROUGH | RECLAIM (maps from a trade)
    name: str
    summary: str
    formation: list[str]  # what the reversal candle looks like vs the EMA
    detection: list[str]  # the exact rule bounce_service._pattern enforces
    how_to_spot: list[str]  # reading it on a live chart
    documented: bool = True  # in the strategy doc? RECLAIM is our addition
    diagram: CandleDiagramSpec  # the EMA guide is a `kind="ema"` line


class BounceShapeStat(BaseModel):
    """One shape's realised win rate across the user's saved backtests."""

    key: str  # pin | two_candle | trade_through | reclaim
    trades: int
    wins: int
    win_rate: float | None = None  # % (None when no saved trades)
    avg_r: float | None = None


class BounceShapeStats(BaseModel):
    from_runs: int  # how many saved backtest rows contributed
    total_trades: int
    shapes: list[BounceShapeStat]  # one per key, in canonical order


class CandlePatternHit(BaseModel):
    """A detected occurrence, with the real bars so the UI can draw it."""

    key: str
    name_en: str
    direction: _CandleDir
    category: _CandleCat
    span: int
    date: str
    trend: str = ""
    strong: bool = False
    contexts: list[str] = []
    bars: list[CandleBar] = []


class CandleScanRequest(BaseModel):
    """Screen a set of tickers for whichever patterns are printing right now."""

    codes: list[str] = []
    timeframe: Literal["DAY", "WEEK"] = "DAY"
    keys: list[str] = []  # empty = all patterns
    require_trend: bool = True
    within: int = Field(default=3, ge=1, le=20)  # last N bars count as "current"


class CandleScanRow(BaseModel):
    code: str
    name: str | None = None
    hits: list[CandlePatternHit] = []


class ScanBar(BaseModel):
    """One OHLC bar sent by the Chart Scan page — the exact bars a chart drew."""

    date: str
    o: float
    h: float
    l: float
    c: float


class CandleScanBarsRequest(BaseModel):
    """Detect every candlestick pattern across a supplied bar series (Chart
    Scan) — pure over the given bars, no cache/network, so the matches are the
    same rule-exact ones the backtest and Learn pages use."""

    bars: list[ScanBar] = []
    keys: list[str] = []  # empty = all patterns
    require_trend: bool = True


class CandleScanBarHit(BaseModel):
    """One pattern match, anchored to the bar it ends on so the UI can place an
    annotation over the exact candle(s)."""

    key: str
    name_en: str
    direction: _CandleDir
    category: _CandleCat
    span: int
    end_index: int  # index in the supplied bars of the LAST candle of the formation
    date: str
    trend: str = ""
    strong: bool = False


# ---- Chart drawings ---------------------------------------------------------


class ChartDrawingIn(BaseModel):
    """A drawing to save, anchored to data rather than pixels.

    `hline` uses `price` alone and so holds on every timeframe. `trendline`
    also needs the two bar dates and the second price.
    """

    code: str
    kind: str = "hline"
    # Every new line gets a cross alert unless the caller says not to
    # (horizontal: a moomoo price alert; trend line: the app-side check).
    auto_alert: bool = True
    price: float  # hline: the level. trendline: the price at the date1 end.
    price2: float | None = None
    date1: str | None = None
    date2: str | None = None
    color: str = "#fab219"
    style: str = "dashed"  # solid | dashed | dotted
    label: str | None = None
    # an Insight line: {source: full channel name, date: the call's date,
    # level: entry | support | ...} - so the chart can say when it was
    # called and flag it once the source moves on (services/drawing_origin.py)
    origin: dict | None = None


class ChartDrawingPatch(BaseModel):
    price: float | None = None
    # A trend line's ends are moved by dragging their handles, one at a time.
    price2: float | None = None
    date1: str | None = None
    date2: str | None = None
    color: str | None = None
    style: str | None = None
    label: str | None = None


class ChartDrawingOut(BaseModel):
    id: int
    created_at: str
    updated_at: str | None = None
    code: str
    kind: str
    price: float
    price2: float | None = None
    date1: str | None = None
    date2: str | None = None
    color: str
    style: str
    label: str | None = None
    # what the automatic alert on a NEW line did, e.g. "≤ 120.00", or why
    # it didn't (create response only)
    auto_alert: str | None = None
    # trend lines only: the app-side cross alert (services/trendline_alerts.py)
    # {dir: above|below, armed_at, armed_price, fired_at?, fired_price?}
    alert: dict | None = None
    # Insight lines: where the level came from, and whether the same source
    # has since contradicted it ({kind: contradicted | superseded, date,
    # stance, note}) - services/drawing_origin.py
    origin: dict | None = None
    stale: dict | None = None


# --- Stock valuation (Course Author ValueSource import) -------------------------
# Buckets are ValueSource's own five-way rating, ordered cheap → expensive.
ValuationBucket = Literal[
    "highlyUndervalued",
    "undervalued",
    "fairlyValued",
    "overvalued",
    "highlyOvervalued",
]


class ValuationHistoryPoint(BaseModel):
    """One stock's fair-value read as of one import."""

    imported_at: str  # ISO UTC
    price: float | None = None
    oracle_value: float | None = None
    discount_pct: float | None = None  # - = below fair value (cheap)
    bucket: str | None = None


class ValuationCrossing(BaseModel):
    """A stock whose ValueSource rating moved INTO undervalued between the two
    latest imports (it wasn't undervalued last time, it is now)."""

    code: str
    symbol: str
    name: str | None = None
    sector: str | None = None
    moat: str | None = None
    price: float | None = None
    oracle_value: float | None = None
    discount_pct: float | None = None  # now (- = below fair value)
    prev_discount_pct: float | None = None  # at the previous import
    bucket: str | None = None
    prev_bucket: str | None = None
    tracked: bool = False  # on your watchlists / positions (the QMI scan list)


class ValuationCrossings(BaseModel):
    latest_import: str | None = None
    previous_import: str | None = None  # None until there are two imports
    items: list[ValuationCrossing] = []


class ValuationQuality(BaseModel):
    predictability: str | None = None
    profitability: str | None = None
    growth: str | None = None
    financial_strength: str | None = None
    moat: str | None = None
    valuation: str | None = None
    high_count: int = 0  # core ranks (all but moat / valuation) that are HIGH, of 4
    high_quality: bool = False  # >= 3 HIGH, none LOW / NEGATIVE, narrow or wide moat
    f_score: float | None = None  # Piotroski F, 0-9
    z_score: float | None = None  # Altman Z (> 3 safe, < 1.8 distress)
    captured_at: str | None = None


class ValuationOut(BaseModel):
    symbol: str
    code: str
    company_name: str | None = None
    sector: str | None = None
    price: float | None = None
    oracle_value: float | None = None
    discount_pct: float | None = None  # - = undervalued, + = overvalued
    # `price` / `discount_pct` / `bucket` are re-priced against the latest
    # daily close when it is newer than ValueSource's own price (reprice());
    # ValueSource's figures at its date stay here, and price_date says which
    oracle_price: float | None = None
    oracle_discount_pct: float | None = None
    price_date: str | None = None
    moat: str | None = None
    bucket: str | None = None
    market_cap: float | None = None
    change: float | None = None
    perf_1w: float | None = None
    perf_1m: float | None = None
    perf_3m: float | None = None
    perf_6m: float | None = None
    perf_ytd: float | None = None
    perf_1y: float | None = None
    imported_at: str | None = None
    # when this fair value is from: the weekly export's import time, or a
    # single-stock lookup's ValueSource closing date
    as_of: str | None = None
    source: str | None = None  # 'index' (weekly S&P 500 export) | 'single'
    # the same stock at the PREVIOUS import (stock_valuation_history); None
    # when there is only one import or the stock wasn't in the last one
    prev_oracle_value: float | None = None
    prev_discount_pct: float | None = None
    prev_imported_at: str | None = None
    # ValueSource's QRANK ranks + Piotroski F / Altman Z, only for stocks the
    # capture extension has seen (valuesource_details.quality_from)
    quality: ValuationQuality | None = None


class ValuationBucketCount(BaseModel):
    bucket: str
    count: int


class SectorValuation(BaseModel):
    sector: str
    count: int
    avg_discount_pct: float  # mean of discount_pct across the sector
    undervalued: int  # discount_pct < -10
    overvalued: int  # discount_pct > +10


class ValuationSummary(BaseModel):
    total: int
    imported_at: str | None = None
    age_days: int | None = None  # whole days since imported_at (None if empty)
    buckets: list[ValuationBucketCount]
    sectors: list[SectorValuation]
    # The flagship idea list: cheapest wide-moat names.
    top_ideas: list[ValuationOut]


class ValuationSinglesImport(BaseModel):
    """data/valuation/singlestock.txt as-is: raw ValueSource single-stock
    responses pasted one after another (POSTed by insight.py valuation-single)."""

    text: str


class ValuationSinglesResult(BaseModel):
    imported: int
    symbols: list[str]
    duplicates: int  # older copies of a symbol dropped from the file
    compact: str  # the file rewritten: one entry per symbol, A-Z


class CaptureItem(BaseModel):
    url: str
    body: dict


class ValuationCapture(BaseModel):
    """ValueSource API responses captured as a stock page loaded (the browser
    extension in tools/valuesource-capture, or a HAR file)."""

    items: list[CaptureItem]


class ValuationCaptureResult(BaseModel):
    kept: int  # responses that were one of the four used
    symbols: list[str]  # the stocks they belong to
    imported: int  # single-stock fair values now stored
    # The Value Radar page's stock-heatmap response (the whole S&P 500 export):
    # rows imported into the index table, or why it was refused (a partial or
    # filtered list never replaces the table).
    index_imported: int | None = None
    index_skipped: str | None = None


class ValuationImport(BaseModel):
    """The raw ValueSource export (POSTed by scripts/insight.py valuation).

    Accepts the file as-is: a list with one object holding `stockHeatmap`
    (per-stock rows) and `stockHeatmapTable` (the moat/bucket lookup).
    """

    payload: list[dict] = Field(default_factory=list)


class ValuationImportResult(BaseModel):
    imported: int
    imported_at: str


# ---- Trade Review (roadmap T5) ----


class ReviewTrade(ClosedTrade):
    """A closed round trip joined to the plan of its entry order."""

    hold_days: int | None = None
    r: float | None = None  # realized R (needs a planned stop)
    # target | stop | past_stop | early | no_plan
    adherence: str = "no_plan"
    slippage_pct: float | None = None  # fill vs planned entry; + = worse
    mae: float | None = None  # worst move against, in excursion_unit (<= 0)
    mfe: float | None = None  # best move for, in excursion_unit (>= 0)
    excursion_unit: str = "%"  # "R" when a stop was planned
    source: str | None = None
    strategy_id: str | None = None
    stop: float | None = None
    target: float | None = None
    note: str | None = None
    tags: list[str] = []
    weekday: str | None = None


class ReviewGroup(BaseModel):
    key: str
    trades: int
    wins: int
    win_rate: float | None = None
    total_pnl: float
    avg_pnl: float | None = None
    avg_r: float | None = None
    total_r: float | None = None
    r_trades: int = 0  # how many carried a planned stop (R is known)
    backtest_win_rate: float | None = None  # measured, same strategy (by_strategy)


class ReviewPoint(BaseModel):
    date: str
    cum_pnl: float
    cum_r: float


class TradeReview(BaseModel):
    account: str
    summary: ReviewGroup
    planned_trades: int
    followed_plan: int  # exited at the planned target or stop
    by_strategy: list[ReviewGroup]
    by_source: list[ReviewGroup]
    by_tag: list[ReviewGroup]
    by_weekday: list[ReviewGroup]
    by_hold: list[ReviewGroup]
    by_adherence: list[ReviewGroup]
    curve: list[ReviewPoint]
    trades: list[ReviewTrade]
