from sqlalchemy import Boolean, Float, Index, Integer, LargeBinary, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base


class CachedOrder(Base):
    """One row per order returned by history_order_list_query (all statuses).

    `account` is 'paper' or 'real'. Fills are derived from dealt_qty /
    dealt_avg_price (the paper env exposes no deal records at all).
    """

    __tablename__ = "orders"

    order_id: Mapped[str] = mapped_column(String, primary_key=True)
    account: Mapped[str] = mapped_column(String, primary_key=True)  # 'paper' | 'real'
    code: Mapped[str] = mapped_column(String, index=True)
    stock_name: Mapped[str | None] = mapped_column(String, nullable=True)
    trd_side: Mapped[str] = mapped_column(String)
    order_type: Mapped[str | None] = mapped_column(String, nullable=True)
    order_status: Mapped[str | None] = mapped_column(String, nullable=True)
    qty: Mapped[float | None] = mapped_column(Float, nullable=True)
    price: Mapped[float | None] = mapped_column(Float, nullable=True)
    dealt_qty: Mapped[float | None] = mapped_column(Float, nullable=True)
    dealt_avg_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    create_time: Mapped[str | None] = mapped_column(String, nullable=True)
    updated_time: Mapped[str | None] = mapped_column(String, nullable=True)
    synced_at: Mapped[str | None] = mapped_column(String, nullable=True)
    # Total fees/charges for the order (real accounts only; NULL = not yet
    # fetched — the paper env exposes no fees at all).
    fee: Mapped[float | None] = mapped_column(Float, nullable=True)
    # A stop order's trigger (moomoo aux_price; `price` is 0 for a stop-market)
    # and a trailing stop's trail (type RATIO = %, AMOUNT = $) - where the stop
    # sat, for the Trade Lessons stop-distance study.
    aux_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    trail_type: Mapped[str | None] = mapped_column(String, nullable=True)
    trail_value: Mapped[float | None] = mapped_column(Float, nullable=True)


Index(
    "ix_orders_account_code_time",
    CachedOrder.account,
    CachedOrder.code,
    CachedOrder.updated_time,
)


class SyncState(Base):
    __tablename__ = "sync_state"

    account: Mapped[str] = mapped_column(String, primary_key=True)  # 'paper' | 'real'
    last_sync_utc: Mapped[str | None] = mapped_column(String, nullable=True)
    window_start_utc: Mapped[str | None] = mapped_column(String, nullable=True)


class ScreenerPreset(Base):
    """A saved screener: name + the filter spec as JSON."""

    __tablename__ = "screener_presets"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String, unique=True)
    spec: Mapped[str] = mapped_column(String)  # ScreenerSpec as JSON
    created_at: Mapped[str | None] = mapped_column(String, nullable=True)


class AppSetting(Base):
    """A generic key → JSON-value store for small cross-page user settings that
    aren't big enough to warrant their own table (e.g. the shared candlestick
    exit-pattern set, editable from both Backtest and Learn)."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[str] = mapped_column(String)  # JSON
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)


class SavedBacktest(Base):
    """A backtest result the user chose to keep — one row per ticker per run,
    with the run parameters so it can be compared later."""

    __tablename__ = "saved_backtests"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    strategy_id: Mapped[str] = mapped_column(String, index=True)
    code: Mapped[str] = mapped_column(String, index=True)
    timeframe: Mapped[str] = mapped_column(String)
    start_date: Mapped[str] = mapped_column(String)
    end_date: Mapped[str | None] = mapped_column(String, nullable=True)
    position_size: Mapped[float] = mapped_column(Float)
    target_r: Mapped[float] = mapped_column(Float)
    # Target behaviour: 100 = full exit, 0 = no target, between = scale-out %.
    target_scale_pct: Mapped[float] = mapped_column(Float, default=100.0)
    # Sizing / stop model of the run.
    sizing: Mapped[str] = mapped_column(String, default="notional")
    risk_dollars: Mapped[float] = mapped_column(Float, default=50.0)
    stop_source: Mapped[str] = mapped_column(String, default="strategy")
    stop_atr_mult: Mapped[float] = mapped_column(Float, default=1.5)
    stop_atr_period: Mapped[int] = mapped_column(Integer, default=14)
    breakeven: Mapped[bool] = mapped_column(Boolean)
    max_hold_bars: Mapped[int] = mapped_column(Integer)
    require_context: Mapped[bool] = mapped_column(Boolean)
    # Bounce only: the EMA scope of the run, comma-joined; NULL = all EMAs.
    emas: Mapped[str | None] = mapped_column(String, nullable=True)
    # Bounce only: the context filters the run required; NULL = none.
    bounce_filters: Mapped[str | None] = mapped_column(String, nullable=True)
    # Bounce only: whether the near-EMA setup was included in the run.
    include_near: Mapped[bool] = mapped_column(Boolean, default=False)
    # Trailing-stop settings of the run; NULL = no trailing stop.
    trail: Mapped[str | None] = mapped_column(String, nullable=True)
    # Which side(s) the run traded (LONG/SHORT/BOTH). Only strategies that
    # support both sides (e.g. Bounce) vary this; NULL = legacy / long-only.
    direction: Mapped[str | None] = mapped_column(String, nullable=True)
    # Candlestick EXIT rule of the run — part of the setup identity so a
    # candle-exit variant saves as its own row (not merged into the plain run).
    # NULL/false on legacy rows saved before this existed.
    candle_exit: Mapped[bool] = mapped_column(Boolean, default=False)
    # Comma-joined selected exit patterns; NULL = all opposing patterns.
    candle_exit_patterns: Mapped[str | None] = mapped_column(String, nullable=True)
    # Whether the candle exit only arms after +1R (canonical True when off).
    candle_exit_after_1r: Mapped[bool] = mapped_column(Boolean, default=True)
    # candle_reversal ENTRY knobs — part of the setup identity (a different
    # pattern pick trades differently). Comma-joined sorted keys; NULL = every
    # reversal pattern. NULL / True on rows saved before these existed.
    candle_patterns: Mapped[str | None] = mapped_column(String, nullable=True)
    candle_require_trend: Mapped[bool] = mapped_column(Boolean, default=True)
    # JSON list of this ticker's trades (schemas.SavedTrade) with remarks/pins,
    # kept for later review. NULL on legacy rows saved before this existed.
    trades_json: Mapped[str | None] = mapped_column(String, nullable=True)
    trades: Mapped[int] = mapped_column(Integer)
    wins: Mapped[int] = mapped_column(Integer)
    losses: Mapped[int] = mapped_column(Integer)
    win_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    net_pnl: Mapped[float] = mapped_column(Float)
    return_pct: Mapped[float] = mapped_column(Float)
    profit_factor: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_r: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_drawdown: Mapped[float] = mapped_column(Float, default=0.0)
    annualized_pct: Mapped[float | None] = mapped_column(Float, nullable=True)


class BacktestStat(Base):
    """Auto-recorded win-rate stats for EVERY backtest run, so the numbers are
    unbiased — unlike SavedBacktest, which the user curates (saving mostly
    profitable / remark-worthy runs). One row per SETUP × code × direction, where
    a "setup" is the run's entry + exit + management rules (position SIZING is
    excluded — it only scales P&L, never flips a win/loss). Trades are keyed by
    entry_date so an overlapping / longer re-run updates rather than double-counts.
    """

    __tablename__ = "backtest_stats"
    __table_args__ = (
        UniqueConstraint("signature", "code", "direction", name="uq_backtest_stat_bucket"),
        Index("ix_backtest_stat_strategy_dir", "strategy_id", "direction"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    # Canonical hash of the bucketing settings (strategy, timeframe, direction,
    # entry rules, exit/management rules). Two runs share a row iff this matches.
    signature: Mapped[str] = mapped_column(String, index=True)
    strategy_id: Mapped[str] = mapped_column(String, index=True)
    code: Mapped[str] = mapped_column(String, index=True)
    timeframe: Mapped[str] = mapped_column(String)
    direction: Mapped[str] = mapped_column(String)  # LONG | SHORT
    # Human-readable dict of the bucket's defining settings (JSON) — drives the
    # "which setup" label in the UI and makes the signature inspectable.
    settings_json: Mapped[str] = mapped_column(String)
    # {entry_date: {"w": 0/1, "l": 0/1, "r": float}} — the deduped trade ledger
    # this row's aggregates are recomputed from on every run.
    trades_json: Mapped[str] = mapped_column(String, default="{}")
    trades: Mapped[int] = mapped_column(Integer, default=0)
    wins: Mapped[int] = mapped_column(Integer, default=0)
    losses: Mapped[int] = mapped_column(Integer, default=0)
    win_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_r: Mapped[float | None] = mapped_column(Float, nullable=True)
    first_run_at: Mapped[str] = mapped_column(String)
    last_run_at: Mapped[str] = mapped_column(String)


class PatternExitStat(Base):
    """Accumulating per-pattern EXIT win-rate, recorded on EVERY backtest run —
    the exit-rule analogue of BacktestStat. Each time a trade, once past +1R,
    would meet an opposing reversal, we compare exiting on it vs holding to the
    trade's real end: GOOD = exiting beats holding (price gave back to
    breakeven/stop), BAD = holding wins (price reaches the target). One row per
    (pattern, strategy, timeframe, code); signals are keyed by the trade's
    entry_date so an overlapping / longer re-run updates instead of double-counts.
    Aggregated across every row, this is the pattern's lifetime good-exit rate.
    """

    __tablename__ = "pattern_exit_stats"
    __table_args__ = (
        UniqueConstraint(
            "pattern_key", "strategy_id", "timeframe", "code", name="uq_pattern_exit_bucket"
        ),
        Index("ix_pattern_exit_key", "pattern_key"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    pattern_key: Mapped[str] = mapped_column(String, index=True)
    direction: Mapped[str] = mapped_column(String)  # the pattern's own dir (bullish|bearish)
    strategy_id: Mapped[str] = mapped_column(String, index=True)
    timeframe: Mapped[str] = mapped_column(String)
    code: Mapped[str] = mapped_column(String, index=True)
    # {entry_date: {"o": "g"|"b"|"n", "d": delta_R}} — the deduped signal ledger
    # this row's tallies are recomputed from on every run.
    signals_json: Mapped[str] = mapped_column(String, default="{}")
    signals: Mapped[int] = mapped_column(Integer, default=0)
    good: Mapped[int] = mapped_column(Integer, default=0)
    bad: Mapped[int] = mapped_column(Integer, default=0)
    neutral: Mapped[int] = mapped_column(Integer, default=0)
    r_saved_sum: Mapped[float] = mapped_column(Float, default=0.0)
    good_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_r_saved: Mapped[float | None] = mapped_column(Float, nullable=True)
    first_run_at: Mapped[str] = mapped_column(String)
    last_run_at: Mapped[str] = mapped_column(String)


class TradeChance(Base):
    """A Force Strike setup the user is tracking to maturity (the Trade Chances
    panel). The current stage is re-derived from fresh bars on each verify and
    cached as `state_json` (a schemas.SetupState); `status` denormalizes the
    stage for cheap filtering. The `anchor_*` fields lock re-evaluation to the
    SAME formation as new bars append."""

    __tablename__ = "trade_chances"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    strategy_id: Mapped[str] = mapped_column(String, index=True, default="bullish_force_strike")
    code: Mapped[str] = mapped_column(String, index=True)
    timeframe: Mapped[str] = mapped_column(String)  # DAY | WEEK
    context_key: Mapped[str | None] = mapped_column(String, nullable=True)  # funnel context
    # Anchor: which formation this chance tracks (lock re-eval to the same coil).
    anchor_mother_date: Mapped[str | None] = mapped_column(String, nullable=True)
    anchor_mother_low: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String, index=True)  # SetupStage
    last_checked: Mapped[str | None] = mapped_column(String, nullable=True)
    state_json: Mapped[str | None] = mapped_column(String, nullable=True)  # SetupState JSON
    note: Mapped[str | None] = mapped_column(String, nullable=True)  # user note
    dismissed: Mapped[bool] = mapped_column(Boolean, default=False)  # archived → History
    # Why it's in History: removed | traded | failed | expired (None while active).
    outcome: Mapped[str | None] = mapped_column(String, nullable=True)
    # Scored result of a FILLED signal (target / stop / timeout) and its R,
    # frozen once decided. Followed even after it leaves the live list.
    result: Mapped[str | None] = mapped_column(String, nullable=True)
    result_r: Mapped[float | None] = mapped_column(Float, nullable=True)
    result_date: Mapped[str | None] = mapped_column(String, nullable=True)
    # Restored from History: verify won't auto-retire it again.
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)


class SetupEvidence(Base):
    """The Signal Summary's evidence ledger (phase 3). Every live setup the
    summary sees (armed or filled) is written ONCE, with the supporting reads as
    they stood that day - the indicator vote, the fair-value discount, recent
    channel calls, days to earnings - and later scored target / stop / timeout
    in R from the cached bars (signal_tracker / force_strike evaluators,
    anchored). `services/evidence_service.py` rolls it up per read, and a read
    only starts to move the verdict once its effect is measurable here.
    Point-in-time by construction: none of these reads has usable history, so
    this is the only honest way to test them."""

    __tablename__ = "setup_evidence"
    __table_args__ = (
        UniqueConstraint("code", "strategy_id", "timeframe", "anchor_date", name="uq_setup_evidence"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String, index=True)
    strategy_id: Mapped[str] = mapped_column(String, index=True)
    timeframe: Mapped[str] = mapped_column(String)  # DAY | WEEK
    direction: Mapped[str] = mapped_column(String)  # LONG | SHORT
    # Bounce / BFB: the signal bar. Force Strike: the mother bar (+ its low).
    anchor_date: Mapped[str] = mapped_column(String)
    anchor_low: Mapped[float | None] = mapped_column(Float, nullable=True)
    first_seen: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD
    stage_seen: Mapped[str] = mapped_column(String)  # ARMED | TRIGGERED
    entry: Mapped[float | None] = mapped_column(Float, nullable=True)
    stop: Mapped[float | None] = mapped_column(Float, nullable=True)
    target: Mapped[float | None] = mapped_column(Float, nullable=True)
    # The reads that day.
    vote_tone: Mapped[int | None] = mapped_column(Integer, nullable=True)  # -1 / 0 / 1
    fair_discount: Mapped[float | None] = mapped_column(Float, nullable=True)  # + = overvalued
    channels: Mapped[str] = mapped_column(String, default="none")  # agree | oppose | mixed | none
    proven_agree: Mapped[bool] = mapped_column(Boolean, default=False)
    proven_oppose: Mapped[bool] = mapped_column(Boolean, default=False)
    days_to_earnings: Mapped[int | None] = mapped_column(Integer, nullable=True)  # None = none within 14 d / unknown
    # The outcome: open -> scored (result + R) | failed (never filled / signal gone).
    status: Mapped[str] = mapped_column(String, index=True, default="open")
    result: Mapped[str | None] = mapped_column(String, nullable=True)  # target | stop | timeout
    result_r: Mapped[float | None] = mapped_column(Float, nullable=True)
    result_date: Mapped[str | None] = mapped_column(String, nullable=True)
    checked_at: Mapped[str | None] = mapped_column(String, nullable=True)


class DiscordNote(Base):
    """A day's worth of Discord channel messages the user pasted in (the app has
    no access to Discord — read-only third-party servers can't be bot-read, so
    ingestion is manual). `highlights_json` caches the no-AI extraction (tickers
    / links / keywords); `summary` is filled in by the assistant on request."""

    __tablename__ = "discord_notes"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    note_date: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD
    channel_label: Mapped[str | None] = mapped_column(String, nullable=True)
    raw_text: Mapped[str] = mapped_column(String)
    summary: Mapped[str | None] = mapped_column(String, nullable=True)
    highlights_json: Mapped[str | None] = mapped_column(String, nullable=True)
    images_json: Mapped[str | None] = mapped_column(String, nullable=True)  # saved filenames


class VideoNote(Base):
    """An assistant-summarized finance YouTube video (e.g. Nova Markets). The app
    has no YouTube access; the assistant fetches the public auto-captions with
    its own tooling, writes a summary (kept in the video's own language) plus
    structured trade plans (support / resistance / entry levels per ticker), and
    stores them here. `plans_json` is a list of schemas.VideoPlan. Deduped on
    `video_id` (re-summarizing updates the row)."""

    __tablename__ = "video_notes"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    source: Mapped[str] = mapped_column(String, default="youtube")
    channel: Mapped[str | None] = mapped_column(String, nullable=True)
    video_id: Mapped[str] = mapped_column(String, unique=True, index=True)
    url: Mapped[str] = mapped_column(String)
    title: Mapped[str] = mapped_column(String)
    published: Mapped[str | None] = mapped_column(String, index=True, nullable=True)  # YYYY-MM-DD
    transcript: Mapped[str | None] = mapped_column(String, nullable=True)
    summary: Mapped[str | None] = mapped_column(String, nullable=True)
    plans_json: Mapped[str | None] = mapped_column(String, nullable=True)  # list[VideoPlan]


class SocialPost(Base):
    """One post from a social-media Insight source (TrendFeed on Threads first).

    Unlike the one-video-a-day sources, these accounts post many times a day,
    mostly a chart image with a setup. `services/social_service.py` imports what
    the PUBLIC profile shows (scripts/threads_fetch.mjs — logged out, so about
    the last day), saves each image under data/social/<source>/, and the
    assistant then reads each image and fills in the category, the tickers with
    their stance + levels (`plans_json`, the VideoPlan shape) and a short note.
    Setup / signal posts with a directional stance feed Source Accuracy via
    source_calls (video_id = "social:<code>").

    category: setup | signal | news | view | list | education | promo | meme
    (None = imported, not read yet)."""

    __tablename__ = "social_posts"

    code: Mapped[str] = mapped_column(String, primary_key=True)  # the platform's post code
    source: Mapped[str] = mapped_column(String, index=True)  # display name, e.g. TrendFeed
    platform: Mapped[str] = mapped_column(String, default="threads")
    url: Mapped[str] = mapped_column(String)
    posted_at: Mapped[str] = mapped_column(String, index=True)  # ISO UTC
    posted_date: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD, New York
    text: Mapped[str | None] = mapped_column(String, nullable=True)  # the caption, as posted
    alt: Mapped[str | None] = mapped_column(String, nullable=True)  # platform alt text
    media_type: Mapped[int | None] = mapped_column(Integer, nullable=True)  # 1 image, 2 video, 8 carousel
    images_json: Mapped[str | None] = mapped_column(String, nullable=True)  # [{file, width, height}]
    like_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    category: Mapped[str | None] = mapped_column(String, index=True, nullable=True)
    summary: Mapped[str | None] = mapped_column(String, nullable=True)  # the assistant's note
    plans_json: Mapped[str | None] = mapped_column(String, nullable=True)  # list[VideoPlan]
    created_at: Mapped[str] = mapped_column(String, index=True)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    classified_at: Mapped[str | None] = mapped_column(String, nullable=True)


class TraderTrade(Base):
    """One real trade a followed trader disclosed (Mentor Academy's Instagram
    stories first): he posts his moomoo holdings, blurring a new name until it
    moves ±5% from cost. The owner supplies the screenshots; the assistant logs each
    position here. `services/trader_service.py` measures every entry against the
    trader's rules from cached daily bars, and the win rate comes from the rows
    with a known outcome.

    status: open | win | loss | closed (closed = exit seen, price not shown).
    Dates are US session dates; `date_estimated` marks an entry inferred from the
    first story it appears in (the latest bar before it whose range holds the
    cost), not one he stated."""

    __tablename__ = "trader_trades"
    # He re-buys the same name at the same price (NNE @ 37.00 on 2025-07-24 and
    # 08-05), so the entry date is part of the key.
    __table_args__ = (UniqueConstraint("trader", "code", "entry_price", "entry_date", name="uq_trader_trade"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trader: Mapped[str] = mapped_column(String, index=True)  # slug, e.g. "mentor"
    code: Mapped[str] = mapped_column(String, index=True)  # US.ONDS
    name: Mapped[str | None] = mapped_column(String, nullable=True)
    entry_date: Mapped[str] = mapped_column(String, index=True)
    date_estimated: Mapped[bool] = mapped_column(Boolean, default=True)
    entry_price: Mapped[float] = mapped_column(Float)  # average cost
    qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    stop_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    exit_date: Mapped[str | None] = mapped_column(String, nullable=True)
    exit_price: Mapped[float | None] = mapped_column(Float, nullable=True)  # first / main exit
    exit_reason: Mapped[str | None] = mapped_column(String, nullable=True)  # stop | trail | target | lock | unknown
    status: Mapped[str] = mapped_column(String, default="open")
    pnl: Mapped[float | None] = mapped_column(Float, nullable=True)  # realized $ he reported
    revealed_date: Mapped[str | None] = mapped_column(String, nullable=True)  # when he un-blurred it
    note: Mapped[str | None] = mapped_column(String, nullable=True)  # the story trail, in his words
    # Exit watch (services/trader_watch.py): what his latest stories say about
    # an open trade - sold (caption) | trimmed | maybe_sold (missing) | None.
    watch_state: Mapped[str | None] = mapped_column(String, nullable=True)
    watch_note: Mapped[str | None] = mapped_column(String, nullable=True)
    watch_at: Mapped[str | None] = mapped_column(String, nullable=True)
    missing: Mapped[int | None] = mapped_column(Integer, nullable=True)  # full stories in a row without it
    last_seen: Mapped[str | None] = mapped_column(String, nullable=True)  # session of the last story showing it
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)


class TraderPending(Base):
    """A new position a followed trader posted with the name BLURRED (Mentor hides
    a new stock until it moves ±5% from cost). The owner logs what the story shows —
    shares, cost, the price at the time — and `services/trader_decode.py` ranks
    the US stocks it could be against his measured pattern (moomoo's server-side
    screener, no history quota). When he reveals it, the ticker is recorded and
    the decoder's rank for it is kept, so its hit rate is measured too.

    status: open | revealed | dropped. Kept forever (owner, 2026-10-09)."""

    __tablename__ = "trader_pending"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trader: Mapped[str] = mapped_column(String, index=True)
    story_date: Mapped[str] = mapped_column(String)  # the story's date (his post)
    qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cost: Mapped[float] = mapped_column(Float)
    last_price: Mapped[float | None] = mapped_column(Float, nullable=True)  # the price the story showed
    note: Mapped[str | None] = mapped_column(String, nullable=True)
    images_json: Mapped[str | None] = mapped_column(String, nullable=True)  # story screenshots under data/trader_media/<id>/
    # The first story's visible names + prices, [{code, price}] — the story
    # clock that times the screenshot (services/story_clock.py).
    anchors_json: Mapped[str | None] = mapped_column(String, nullable=True)
    status: Mapped[str] = mapped_column(String, default="open")
    revealed_code: Mapped[str | None] = mapped_column(String, nullable=True)
    revealed_rank: Mapped[int | None] = mapped_column(Integer, nullable=True)  # decoder rank of the real one (None = not listed)
    result_json: Mapped[str | None] = mapped_column(String, nullable=True)  # the last decode
    decoded_at: Mapped[str | None] = mapped_column(String, nullable=True)
    # The candidates' odds from every story so far (services/trader_story.py),
    # plus the pool of every name the decoder has listed for this pick.
    evidence_json: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)


class TraderStoryObs(Base):
    """One sighting of a blurred position in a later story: the price his
    holdings screen showed, and which US session(s) that price belongs to. A
    candidate stock whose daily bar never held that price is all but ruled out,
    so every story narrows the field (services/trader_story.py). Read from the
    screenshot by Claude (or typed). Kept with its pick (forever, like
    trader_pending)."""

    __tablename__ = "trader_story_obs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    pending_id: Mapped[int] = mapped_column(Integer, index=True)
    posted_at: Mapped[str | None] = mapped_column(String, nullable=True)  # best estimate, UTC
    sessions_json: Mapped[str] = mapped_column(String)  # the US session date(s) the price can belong to
    price: Mapped[float] = mapped_column(Float)
    pnl_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    blurred: Mapped[bool] = mapped_column(Boolean, default=True)
    name: Mapped[str | None] = mapped_column(String, nullable=True)  # the ticker, once a story shows it
    image: Mapped[str | None] = mapped_column(String, nullable=True)  # file under trader_media/<pending_id>/
    # The same story's visible names + prices, [{code, price}] (the clock).
    anchors_json: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[str] = mapped_column(String)


class TraderStory(Base):
    """Every holdings story the owner uploads for a followed trader, kept with its
    screenshot (data/trader_stories/<id>/) and Claude's read of the rows, so
    what he holds is tracked story by story, not only the blurred picks. His
    moves (opened / added / trimmed / gone) are derived at read time by
    comparing each story with the one before it (services/trader_storylog.py),
    so an old story uploaded late slots into place. Kept forever, like his
    trades (owner, 2026-10-22)."""

    __tablename__ = "trader_stories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trader: Mapped[str] = mapped_column(String, index=True)
    story_date: Mapped[str | None] = mapped_column(String, nullable=True)  # the day he posted it (uploader's time zone)
    taken_at: Mapped[str | None] = mapped_column(String, nullable=True)  # when the screenshot was taken (its metadata)
    session: Mapped[str | None] = mapped_column(String, nullable=True, index=True)  # latest US session the prices can be from
    sessions_json: Mapped[str] = mapped_column(String, default="[]")
    posted_at: Mapped[str | None] = mapped_column(String, nullable=True)  # best estimate, UTC
    read_json: Mapped[str] = mapped_column(String)  # {posted_ago, clock, caption, rows:[...]}
    result_json: Mapped[str | None] = mapped_column(String, nullable=True)  # what the upload changed (picks, exits)
    image: Mapped[str | None] = mapped_column(String, nullable=True)  # file under trader_stories/<id>/
    image_hash: Mapped[str | None] = mapped_column(String, nullable=True, index=True)  # same screenshot twice = one entry
    # What the upload is (services/trader_journal.py): holdings | trade_review |
    # monthly_recap | market_view | other. Only holdings feed the Story Log
    # grid; the rest are his Journal.
    kind: Mapped[str | None] = mapped_column(String, nullable=True)
    journal_json: Mapped[str | None] = mapped_column(String, nullable=True)  # what the reader pulled out of a post
    # The same post screenshotted twice (scrolled) has a different image but the
    # same caption: this key merges them into one entry.
    caption_key: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    images_json: Mapped[str | None] = mapped_column(String, nullable=True)  # every screenshot of a merged entry
    created_at: Mapped[str] = mapped_column(String)


class NewsletterNote(Base):
    """A monthly portfolio-letter source (e.g. the course author's QMI Newsletter) — a
    macro thesis plus named position calls and a scored watchlist, at a monthly
    cadence rather than the daily/weekly rhythm of Discord or video sources.
    The app has no email access of its own; the user saves the PDF and the
    assistant reads and posts it. Deliberately NOT fed into Cross-source
    consensus (see routers/insight.py) — a monthly thesis isn't the same
    signal as two fast sources agreeing within days. `positions_json` /
    `watchlist_json` are lists of schemas.NewsletterPosition. Deduped on
    (source, period)."""

    __tablename__ = "newsletters"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    source: Mapped[str] = mapped_column(String, default="Course Author QMI")
    period: Mapped[str] = mapped_column(String, index=True)  # "2026-07"
    published: Mapped[str | None] = mapped_column(String, nullable=True)  # YYYY-MM-DD
    title: Mapped[str | None] = mapped_column(String, nullable=True)
    summary: Mapped[str] = mapped_column(String, default="")
    portfolio_ytd_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    positions_json: Mapped[str | None] = mapped_column(String, nullable=True)
    watchlist_json: Mapped[str | None] = mapped_column(String, nullable=True)


Index(
    "ix_newsletters_source_period",
    NewsletterNote.source,
    NewsletterNote.period,
    unique=True,
)


class SourceCall(Base):
    """One directional stock call an Insight source made, snapshotted so it can
    be scored later. Harvested from VideoNote.plans_json — but kept in its OWN
    table because the digests it comes from are purged after a month by the
    retention cleanup, and a 21-day call would be deleted around the time it
    resolves. This table IS the track record: never auto-pruned, so the sample
    keeps growing while the source notes come and go.

    Keyed on (video_id, code) because plan entries carry no id of their own and
    POST /api/video_notes replaces the whole plans list when a video is
    re-summarized — this is the only stable identity available. Rows are updated
    in place and never deleted on re-sync.

    `outcomes_json` is {horizon: {"o": hit|miss|flat|pending, "d": resolved date,
    "mv": move %, "bm": benchmark %, "ex": excess %}} — the same compact ledger
    idiom as BacktestStat.trades_json, so re-evaluation updates one blob rather
    than needing a column per horizon.
    """

    __tablename__ = "source_calls"
    __table_args__ = (
        UniqueConstraint("video_id", "code", name="uq_source_call"),
        Index("ix_source_call_source_date", "source", "call_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    source: Mapped[str] = mapped_column(String, index=True)  # channel, e.g. Nova Markets
    video_id: Mapped[str] = mapped_column(String, index=True)
    url: Mapped[str | None] = mapped_column(String, nullable=True)
    code: Mapped[str] = mapped_column(String, index=True)  # US.NVDA
    symbol: Mapped[str] = mapped_column(String)  # NVDA
    name: Mapped[str | None] = mapped_column(String, nullable=True)
    call_date: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD
    stance: Mapped[str] = mapped_column(String)  # bullish | bearish | neutral | watch
    note: Mapped[str | None] = mapped_column(String, nullable=True)  # the stated reason
    # The anchor: the open of the first session AFTER call_date. Scoring from the
    # call day's own close would be look-ahead — these sources all publish after
    # the US close, discussing the session that already happened.
    entry_date: Mapped[str | None] = mapped_column(String, nullable=True)
    entry_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    atr_pct: Mapped[float | None] = mapped_column(Float, nullable=True)  # barrier width basis
    # Why this call is not scoreable at all (vs. merely not resolved yet).
    skip_reason: Mapped[str | None] = mapped_column(String, nullable=True)
    outcomes_json: Mapped[str | None] = mapped_column(String, nullable=True)
    resolved_at: Mapped[str | None] = mapped_column(String, nullable=True)
    # The level card the source gave (entry / stop / target, first numbers of
    # the free text, plus the raw text), snapshotted from the note like the
    # call itself, and how that plan played out (services/source_levels.py).
    levels_json: Mapped[str | None] = mapped_column(String, nullable=True)
    level_json: Mapped[str | None] = mapped_column(String, nullable=True)


class Lesson(Base):
    """An assistant-authored LESSON from an educational finance channel (e.g.
    Course Author) — a concept/framework video rather than a daily trade recap.
    The app has no YouTube access; the assistant fetches the public captions,
    then writes a rich STRUCTURED breakdown (key points, frameworks, rules,
    quotes, data charts, concept diagrams, occasional stock ideas) kept in
    `content_json` (schemas.LessonContent). Rendered on the Learn page as a
    visual lesson, not a wall of text. Deduped on `video_id`."""

    __tablename__ = "lessons"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    channel: Mapped[str] = mapped_column(String, default="courseauthor", index=True)  # key
    source: Mapped[str] = mapped_column(String, default="Course Author")  # display name
    video_id: Mapped[str] = mapped_column(String, unique=True, index=True)
    url: Mapped[str] = mapped_column(String)
    title: Mapped[str] = mapped_column(String)
    published: Mapped[str | None] = mapped_column(String, index=True, nullable=True)  # YYYY-MM-DD
    duration: Mapped[str | None] = mapped_column(String, nullable=True)
    thumbnail: Mapped[str | None] = mapped_column(String, nullable=True)
    tldr: Mapped[str] = mapped_column(String, default="")
    transcript: Mapped[str | None] = mapped_column(String, nullable=True)
    content_json: Mapped[str | None] = mapped_column(String, nullable=True)  # LessonContent


class MailBrief(Base):
    """One classified entry from the daily trading/investing Gmail digest (the
    Mail Digest module — a standalone sidebar page, not an Insight source). The
    app has no Gmail access of its own; the assistant reads the relevant labels
    on request, classifies each thread, and posts a batch here. Deduped on
    `gmail_thread_id` (re-classifying a thread updates the row instead of
    duplicating it). `category` is a real enum (unlike NewsletterNote's free-text
    stance) because the whole point of this feature is grouping/filtering by it:
    "promo" | "story" | "strategy" | "stock_update" | "news". `tickers_json` is a
    list[str] of ticker codes (stock_update category)."""

    __tablename__ = "mail_briefs"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    gmail_thread_id: Mapped[str] = mapped_column(String, unique=True, index=True)
    label: Mapped[str] = mapped_column(String, index=True)  # e.g. "Trading/Simply Wall St"
    category: Mapped[str] = mapped_column(String, index=True)
    received_at: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD
    sender: Mapped[str | None] = mapped_column(String, nullable=True)
    subject: Mapped[str | None] = mapped_column(String, nullable=True)
    headline: Mapped[str] = mapped_column(String)
    summary: Mapped[str | None] = mapped_column(String, nullable=True)
    tickers_json: Mapped[str | None] = mapped_column(String, nullable=True)
    webinar_at: Mapped[str | None] = mapped_column(String, nullable=True)  # ISO datetime
    webinar_status: Mapped[str | None] = mapped_column(String, nullable=True)  # upcoming | past
    link: Mapped[str | None] = mapped_column(String, nullable=True)
    # Webinar / offer extras (category == "promo"). `event_key` is a stable slug
    # the assistant assigns so the SAME webinar or offer, emailed daily, collapses
    # into ONE card instead of repeating every day. `offer_kind` = free | paid |
    # discount; `price` is free text ("Free", "$497", "50% off"); `expires_at` is
    # the registration deadline / offer expiry (YYYY-MM-DD).
    event_key: Mapped[str | None] = mapped_column(String, index=True, nullable=True)
    offer_kind: Mapped[str | None] = mapped_column(String, nullable=True)
    price: Mapped[str | None] = mapped_column(String, nullable=True)
    expires_at: Mapped[str | None] = mapped_column(String, nullable=True)


class NewsItem(Base):
    """A cached financial-news headline (moomoo Qot_GetSearchNews), refreshed
    every ~12h. Reputable-source-filtered on ingest; `tickers_json` = affected
    symbols, `sentiment` = a headline heuristic, `analysis` = optional assistant
    note. Deduped on `link`."""

    __tablename__ = "news_items"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    fetched_at: Mapped[str] = mapped_column(String)
    published_raw: Mapped[str | None] = mapped_column(String, nullable=True)
    published_sort: Mapped[str | None] = mapped_column(String, index=True)  # ISO for ordering
    source: Mapped[str | None] = mapped_column(String, nullable=True)
    title: Mapped[str] = mapped_column(String)
    link: Mapped[str] = mapped_column(String, unique=True, index=True)
    tickers_json: Mapped[str | None] = mapped_column(String, nullable=True)
    sentiment: Mapped[str] = mapped_column(String, default="neutral")  # good|bad|neutral
    view_count: Mapped[int] = mapped_column(Integer, default=0)
    analysis: Mapped[str | None] = mapped_column(String, nullable=True)


class Note(Base):
    """A free-form note the user captured anywhere in the app.

    `quote` holds text highlighted on a page (News headline, Insight summary,
    a Discord line…) and `source_label` / `source_href` remember where it came
    from, so a note always links back to its context. `body` is the user's own
    comment. Pasted screenshots live in `note_media/<id>/`, `tickers_json` is
    the symbols the note is about (auto-detected, user-editable), and `color`
    tags it on the board.
    """

    __tablename__ = "notes"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String, index=True)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    title: Mapped[str | None] = mapped_column(String, nullable=True)
    body: Mapped[str] = mapped_column(String, default="")
    quote: Mapped[str | None] = mapped_column(String, nullable=True)
    source_label: Mapped[str | None] = mapped_column(String, nullable=True)
    source_href: Mapped[str | None] = mapped_column(String, nullable=True)
    # Optional structured extra for BACKTEST-filed notes: the copied run
    # settings block (ticker / timeframe / range / strategy + exit & risk lines),
    # kept verbatim so a note can reproduce/verify the exact setup. NULL = none.
    backtest_settings: Mapped[str | None] = mapped_column(String, nullable=True)
    tickers_json: Mapped[str | None] = mapped_column(String, nullable=True)
    images_json: Mapped[str | None] = mapped_column(String, nullable=True)
    color: Mapped[str] = mapped_column(String, default="default")
    # Priority tag, independent of colour: low | normal | important.
    level: Mapped[str] = mapped_column(String, default="normal", index=True)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, index=True)


class TaskAck(Base):
    """A Daily-Review task the user marked completed. `key` is the stable task
    key (date-scoped keys like 'news:2026-07-19' naturally re-appear the next
    day; content keys like 'video-sum:<id>' stay done forever)."""

    __tablename__ = "task_acks"

    key: Mapped[str] = mapped_column(String, primary_key=True)
    completed_at: Mapped[str] = mapped_column(String)  # ISO UTC


class PushedTask(Base):
    """A Daily-Review task pushed by the frontend for events only it can see
    (e.g. a background backtest run finishing). Re-pushing the same key
    refreshes the row and clears its ack, so the task re-opens."""

    __tablename__ = "pushed_tasks"

    key: Mapped[str] = mapped_column(String, primary_key=True)
    created_at: Mapped[str] = mapped_column(String)
    category: Mapped[str] = mapped_column(String)
    title: Mapped[str] = mapped_column(String)
    detail: Mapped[str | None] = mapped_column(String, nullable=True)
    href: Mapped[str | None] = mapped_column(String, nullable=True)
    # JSON list of TaskLine — a roundup's rows (one per ticker), each tappable
    items_json: Mapped[str | None] = mapped_column(String, nullable=True)


class ChartDrawing(Base):
    """One thing the user drew on a chart: a horizontal price level or a trend
    line between two bars.

    Anchored to DATA — a price, plus a bar date for each end of a trend line —
    never to a pixel or a bar index. That is the rule every charting platform
    converges on (TradingView, ChartIQ), because a pixel moves the instant you
    zoom and a bar index shifts the instant new bars arrive.

    An `hline` needs only `price`, which makes it timeframe-INDEPENDENT: a
    level at 180 is the same level on the daily and the 5-minute. A `trendline`
    additionally pins (`date1`,`price`) → (`date2`,`price2`); those dates are
    matched to the NEAREST bar when drawn on another timeframe, so a daily
    trend line still lands sensibly on the 60-minute chart.

    Keyed by `code` only (not code+timeframe) for the same reason. `kind` stays
    open-ended so later shapes (rays, boxes, Fibonacci) can reuse the same two
    anchors, with anything extra in `extra_json` rather than a column per shape.

    NEVER auto-pruned (confirmed with the user): this is the user's own work,
    like a note, not a rebuildable cache. It is deleted only when they delete
    the line.
    """

    __tablename__ = "chart_drawings"
    __table_args__ = (Index("ix_chart_drawing_code", "code"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    code: Mapped[str] = mapped_column(String, index=True)  # US.NVDA
    kind: Mapped[str] = mapped_column(String, default="hline")
    # hline: the level. trendline: the price at the `date1` end.
    price: Mapped[float] = mapped_column(Float)
    price2: Mapped[float | None] = mapped_column(Float, nullable=True)
    date1: Mapped[str | None] = mapped_column(String, nullable=True)
    date2: Mapped[str | None] = mapped_column(String, nullable=True)
    color: Mapped[str] = mapped_column(String, default="#fab219")
    style: Mapped[str] = mapped_column(String, default="dashed")  # solid|dashed|dotted
    label: Mapped[str | None] = mapped_column(String, nullable=True)
    # Room for later shapes' extra anchors without a schema change.
    extra_json: Mapped[str | None] = mapped_column(String, nullable=True)


class Candle(Base):
    """K-line cache, one row per (code, period, bar). Historical downloads are
    quota'd per 30 days on the moomoo API, so candles are stored permanently
    and only the missing tail is ever fetched. `period` is the moomoo KLType
    name (K_DAY, K_15M, K_30M, K_60M …) so multiple timeframes coexist without
    colliding on time_key."""

    __tablename__ = "candles"

    code: Mapped[str] = mapped_column(String, primary_key=True)
    period: Mapped[str] = mapped_column(String, primary_key=True, default="K_DAY")
    time_key: Mapped[str] = mapped_column(String, primary_key=True)  # 'YYYY-MM-DD HH:MM:SS'
    open: Mapped[float | None] = mapped_column(Float, nullable=True)
    high: Mapped[float | None] = mapped_column(Float, nullable=True)
    low: Mapped[float | None] = mapped_column(Float, nullable=True)
    close: Mapped[float | None] = mapped_column(Float, nullable=True)
    volume: Mapped[float | None] = mapped_column(Float, nullable=True)
    turnover: Mapped[float | None] = mapped_column(Float, nullable=True)
    synced_at: Mapped[str | None] = mapped_column(String, nullable=True)


class AlertSuggestionCache(Base):
    """The computed Suggested Alerts shortlist, so the page doesn't rebuild it.

    Building the list is a reminder sweep, a watchlist sweep and a quote on
    every followed stock - about a minute cold, well past the frontend's 20 s
    read timeout. The panel showed "signal timed out" while the server went on
    working, and the poll then asked for all of it again against a moomoo quota
    the whole app shares.

    One row per `days` window; it replaces itself, so it never grows and needs
    no retention policy. `fingerprint` is the INPUTS it was built from - the
    newest video note in the window and the fair-value import's stamp - so a
    rebuild happens when the levels change rather than on a timer.
    `building_since` is the in-flight marker, written and committed BEFORE the
    network work starts and never held across it. See
    services/suggestion_cache.py.
    """

    __tablename__ = "alert_suggestion_cache"

    days: Mapped[int] = mapped_column(Integer, primary_key=True)
    payload_json: Mapped[str] = mapped_column(String, default="[]")
    fingerprint: Mapped[str] = mapped_column(String, default="")
    generated_at: Mapped[str | None] = mapped_column(String, nullable=True)  # ISO UTC
    building_since: Mapped[str | None] = mapped_column(String, nullable=True)  # ISO UTC
    error: Mapped[str | None] = mapped_column(String, nullable=True)


class AlertState(Base):
    """What each moomoo price reminder looked like when last seen, so the app can
    date when it FIRED - moomoo returns no such timestamp.

    A ONCE reminder switches itself off when it triggers, so a key seen enabled
    and then disabled - without the dashboard having switched it off
    (`disabled_by_app`) - is recorded as fired at the moment that was noticed,
    with `fired_after` the last time it was still seen armed: the honest window
    is (fired_after, fired_at]. Watched every 5 min by the alert-watch thread
    and on every Alerts read (services/alert_history.py).

    The one false positive is a reminder switched off by hand in the moomoo
    app itself; the dashboard can't tell that from a trigger. Reminders that
    already sat disabled when first seen get no date at all.

    One row per reminder; self-cleaning - a key not seen for 30 days (the
    reminder was deleted) is dropped, so it needs no retention policy.
    """

    __tablename__ = "alert_states"

    key: Mapped[str] = mapped_column(String, primary_key=True)  # moomoo int64 id, as text
    code: Mapped[str] = mapped_column(String, index=True)
    freq: Mapped[str | None] = mapped_column(String, nullable=True)  # ONCE / ONCE_A_DAY / ALWAYS
    enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    disabled_by_app: Mapped[bool] = mapped_column(Boolean, default=False)
    first_seen_at: Mapped[str] = mapped_column(String)  # ISO UTC
    last_seen_at: Mapped[str] = mapped_column(String, index=True)  # ISO UTC
    enabled_seen_at: Mapped[str | None] = mapped_column(String, nullable=True)  # last seen armed
    fired_at: Mapped[str | None] = mapped_column(String, nullable=True)  # ISO UTC
    fired_after: Mapped[str | None] = mapped_column(String, nullable=True)  # ISO UTC
    # what the reminder watches, copied on every read so a fired one can say
    # WHAT hit (Stock Activity): PRICE_UP / PRICE_DOWN / ..., the level, its note
    reminder_type: Mapped[str | None] = mapped_column(String, nullable=True)
    value: Mapped[float | None] = mapped_column(Float, nullable=True)
    note: Mapped[str | None] = mapped_column(String, nullable=True)


class StockValuation(Base):
    """One S&P 500 stock's fair-value read from the course author's ValueSource model,
    imported from a weekly JSON export (see scripts/insight.py valuation).

    Not a moomoo cache — this is user-supplied reference data refreshed on the
    user's own cadence, so the whole table is replaced on each import and
    `imported_at` (same value for every row of a batch) is the freshness clock
    the Daily-Review reminder reads. `discount_pct` is the model's
    price-vs-fair-value gap (NEGATIVE = trades below fair value = undervalued);
    `bucket` is ValueSource's own five-way rating, stored verbatim rather than
    re-derived. `code` is the moomoo-style 'US.<symbol>' so the rest of the app
    can join valuations onto a ticker; `symbol` is the bare 'NVDA'.
    """

    __tablename__ = "stock_valuations"
    __table_args__ = (
        Index("ix_valuation_code", "code"),
        Index("ix_valuation_bucket", "bucket"),
    )

    symbol: Mapped[str] = mapped_column(String, primary_key=True)  # 'CTAS'
    code: Mapped[str] = mapped_column(String, index=True)  # 'US.CTAS'
    company_name: Mapped[str | None] = mapped_column(String, nullable=True)
    sector: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    price: Mapped[float | None] = mapped_column(Float, nullable=True)
    oracle_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    # + = premium / overvalued, - = discount / undervalued.
    discount_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    moat: Mapped[str | None] = mapped_column(String, nullable=True)  # WIDE|NARROW|NO_MOAT
    # ValueSource's own rating: highlyUndervalued|undervalued|fairlyValued|
    # overvalued|highlyOvervalued.
    bucket: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    market_cap: Mapped[float | None] = mapped_column(Float, nullable=True)  # $M
    change: Mapped[float | None] = mapped_column(Float, nullable=True)  # day %
    perf_1w: Mapped[float | None] = mapped_column(Float, nullable=True)
    perf_1m: Mapped[float | None] = mapped_column(Float, nullable=True)
    perf_3m: Mapped[float | None] = mapped_column(Float, nullable=True)
    perf_6m: Mapped[float | None] = mapped_column(Float, nullable=True)
    perf_ytd: Mapped[float | None] = mapped_column(Float, nullable=True)
    perf_1y: Mapped[float | None] = mapped_column(Float, nullable=True)
    imported_at: Mapped[str] = mapped_column(String, index=True)  # ISO UTC


class StockValuationSingle(Base):
    """A fair value looked up ONE stock at a time on ValueSource (it covers
    every US stock, while the weekly export is only the S&P 500).

    The user appends each raw response to data/valuation/singlestock.txt;
    `insight.py valuation-single` de-duplicates that file (newest per symbol)
    and REPLACES this table from it - the file is the source of truth. Kept
    apart from `stock_valuations`, which the weekly import wipes. A read
    (valuation_service.get_for_code) uses whichever of the two is newer.
    `as_of` is ValueSource's own closing date for the value (ET).
    """

    __tablename__ = "stock_valuation_singles"

    symbol: Mapped[str] = mapped_column(String, primary_key=True)  # 'TSM'
    code: Mapped[str] = mapped_column(String, index=True)  # 'US.TSM'
    company_name: Mapped[str | None] = mapped_column(String, nullable=True)
    price: Mapped[float | None] = mapped_column(Float, nullable=True)
    oracle_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    discount_pct: Mapped[float | None] = mapped_column(Float, nullable=True)  # + = premium
    as_of: Mapped[str | None] = mapped_column(String, nullable=True)  # 'YYYY-MM-DDTHH:MM:SS' ET
    imported_at: Mapped[str] = mapped_column(String)  # ISO UTC
    # from the stock's profile + QRANK ranks responses (when captured)
    sector: Mapped[str | None] = mapped_column(String, nullable=True)
    industry: Mapped[str | None] = mapped_column(String, nullable=True)
    moat: Mapped[str | None] = mapped_column(String, nullable=True)  # WIDE|NARROW|NO_MOAT
    ranks_json: Mapped[str | None] = mapped_column(String, nullable=True)  # [{name, value}]


class ValueSourceDetail(Base):
    """One stock's ValueSource details beyond the fair value - QRANK ranks with
    sub-ranks, every overview metric, revenue by segment / region - captured by
    the browser extension (services/valuesource_details.py). Latest copy per
    stock only: re-opening the page replaces it, so nothing accumulates."""

    __tablename__ = "valuesource_details"

    symbol: Mapped[str] = mapped_column(String, primary_key=True)  # 'TSM'
    captured_at: Mapped[str] = mapped_column(String)  # ISO UTC
    data_json: Mapped[str] = mapped_column(String)  # {ranks, metrics, segments, regions}


class StockValuationHistory(Base):
    """One stock's fair-value read AS OF one import - the time series that
    `stock_valuations` (replaced wholesale each week) can't keep.

    Written by valuation_service.import_payload alongside the replace, one row
    per stock per import; a second import on the same UTC day replaces that
    day's snapshot rather than doubling it. Seeded once from the live table
    when it first appears (init_db), so history starts at the import that was
    loaded when this shipped. Only the fields that tell the story over time are
    kept: price, fair value, the gap and the rating. ~500 rows a week, trimmed
    to 2 years by the retention cleanup (cleanup_service, confirmed 2026-10-04).
    """

    __tablename__ = "stock_valuation_history"

    code: Mapped[str] = mapped_column(String, primary_key=True)  # 'US.CTAS'
    imported_at: Mapped[str] = mapped_column(String, primary_key=True)  # ISO UTC
    price: Mapped[float | None] = mapped_column(Float, nullable=True)
    oracle_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    discount_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    bucket: Mapped[str | None] = mapped_column(String, nullable=True)


class OrderPlan(Base):
    """The trade journal: the plan behind each paper order, captured AT
    placement - where it came from (a signal, the stock page, a position...),
    the intended entry / stop / target, the dollars at risk and a note.

    moomoo keeps the order but not the reasoning, and the plan can't be
    reconstructed afterwards, so every order the app places writes one row
    (routers/orders.place_order). The Trade Review joins a closed round trip
    (ledger_service, by entry order id) back to it for realized R and plan
    adherence. The user's own record - kept indefinitely, like notes.
    """

    __tablename__ = "order_plans"

    order_id: Mapped[str] = mapped_column(String, primary_key=True)
    created_at: Mapped[str] = mapped_column(String, index=True)  # ISO UTC
    code: Mapped[str] = mapped_column(String, index=True)
    side: Mapped[str] = mapped_column(String)  # BUY | SELL
    qty: Mapped[float] = mapped_column(Float)
    order_type: Mapped[str] = mapped_column(String)  # LIMIT | MARKET
    limit_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    # signal | stock | chart | position | suggestion | alert | insight | api
    source: Mapped[str] = mapped_column(String, index=True, default="api")
    source_ref: Mapped[str | None] = mapped_column(String, nullable=True)  # e.g. trade_chance id
    strategy_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    timeframe: Mapped[str | None] = mapped_column(String, nullable=True)
    entry: Mapped[float | None] = mapped_column(Float, nullable=True)
    stop: Mapped[float | None] = mapped_column(Float, nullable=True)
    target: Mapped[float | None] = mapped_column(Float, nullable=True)
    risk_usd: Mapped[float | None] = mapped_column(Float, nullable=True)  # $ lost if stopped
    note: Mapped[str | None] = mapped_column(String, nullable=True)
    tags_json: Mapped[str | None] = mapped_column(String, nullable=True)  # ["breakout", ...]


class ManagedExit(Base):
    """An app-managed stop / target for one paper position - the bracket the
    paper account can't hold (it takes LIMIT / MARKET only). The exit-watch
    thread (services/exit_service.py) sends a MARKET exit when the last price
    crosses a level, after claiming the row (active -> firing) so it fires once.

    status: active | firing | fired | done (position closed some other way) |
    cancelled | error (3 failed sends). `seen_position` flips once the position
    exists, so an exit set with an unfilled entry waits (and expires after 3
    days) instead of reading "no position" as "closed". One active row per code.
    Small and the user's own record - not pruned.
    """

    __tablename__ = "managed_exits"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String, index=True)
    long: Mapped[bool] = mapped_column(Boolean, default=True)
    qty: Mapped[float | None] = mapped_column(Float, nullable=True)  # None = whole position
    entry: Mapped[float | None] = mapped_column(Float, nullable=True)
    stop: Mapped[float | None] = mapped_column(Float, nullable=True)
    initial_stop: Mapped[float | None] = mapped_column(Float, nullable=True)  # for R
    target: Mapped[float | None] = mapped_column(Float, nullable=True)
    breakeven_at_r: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Trailing stop: "pct" (trail_value % below the best price) or "amount"
    # ($ below it - e.g. a multiple of ATR, computed when set). `high_water` is
    # the best price seen since (the lowest, for a short).
    trail_type: Mapped[str | None] = mapped_column(String, nullable=True)
    trail_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    high_water: Mapped[float | None] = mapped_column(Float, nullable=True)
    # "r" trails trail_value x R (R = entry - initial stop) - the backtest's
    # measured best (TRAILING_STOP_STUDY.md: 1R, closes only, from +1R).
    # trail_activate_r: don't trail until the best price is that many R in
    # favour. trail_on_close: the best price and the trail's trigger use the
    # day's CLOSE only (checked in the last minutes of the session), so an
    # intraday spike can't wick the trade out; the initial / breakeven stop
    # still fires intraday.
    trail_activate_r: Mapped[float | None] = mapped_column(Float, nullable=True)
    trail_on_close: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # Time exit: on or after this New York date, close at market (the
    # strategy rule "max hold N bars").
    time_exit_date: Mapped[str | None] = mapped_column(String, nullable=True)
    status: Mapped[str] = mapped_column(String, index=True, default="active")
    seen_position: Mapped[bool] = mapped_column(Boolean, default=False)
    fired_reason: Mapped[str | None] = mapped_column(String, nullable=True)  # stop | target
    fired_at: Mapped[str | None] = mapped_column(String, nullable=True)
    fired_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    exit_order_id: Mapped[str | None] = mapped_column(String, nullable=True)
    last_error: Mapped[str | None] = mapped_column(String, nullable=True)
    errors: Mapped[int] = mapped_column(Integer, default=0)
    source_order_id: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[str] = mapped_column(String)
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)


class EarningsResult(Base):
    """One past earnings report vs the market's consensus (the stock page's
    Earnings Track Record). Filled once per report by services/earnings_track.py
    using the moomoo earnings calendar (actual vs consensus EPS / revenue), the
    price history (options-implied move, IV crush) and the price-move series
    (the reaction). A past report never changes, so rows are kept for good and
    re-fetching only happens for a report stored without numbers."""

    __tablename__ = "earnings_results"
    __table_args__ = (UniqueConstraint("code", "report_date", name="uq_earnings_result"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String, index=True)
    report_date: Mapped[str] = mapped_column(String)  # YYYY-MM-DD
    period: Mapped[str | None] = mapped_column(String, nullable=True)  # fiscal, e.g. 2026Q4
    pub_type: Mapped[str | None] = mapped_column(String, nullable=True)  # BEFORE_MARKET | AFTER_MARKET
    eps_actual: Mapped[float | None] = mapped_column(Float, nullable=True)
    eps_est: Mapped[float | None] = mapped_column(Float, nullable=True)
    rev_actual: Mapped[float | None] = mapped_column(Float, nullable=True)
    rev_est: Mapped[float | None] = mapped_column(Float, nullable=True)
    implied_move: Mapped[float | None] = mapped_column(Float, nullable=True)  # options-implied, in %
    iv_crush: Mapped[float | None] = mapped_column(Float, nullable=True)
    reaction_pct: Mapped[float | None] = mapped_column(Float, nullable=True)  # first session after, fraction
    fetched_at: Mapped[str | None] = mapped_column(String, nullable=True)


class EarningsEstimate(Base):
    """The consensus for an UPCOMING report, as it stood on one day (Earnings
    Track Record phase 2). moomoo only ever shows today's consensus, so the only
    way to see estimate revisions ("EPS estimate raised 4% in 30 days") is to
    write it down daily: services/earnings_track.record_estimates, fed by a daily
    sweep of the watchlist + holdings calendar and by every next-report lookup.
    One row per (ticker, fiscal period, day); a small, never-pruned ledger."""

    __tablename__ = "earnings_estimates"
    __table_args__ = (UniqueConstraint("code", "period", "as_of", name="uq_earnings_estimate"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String, index=True)
    period: Mapped[str] = mapped_column(String)  # fiscal, e.g. 2027Q1
    report_date: Mapped[str | None] = mapped_column(String, nullable=True)
    as_of: Mapped[str] = mapped_column(String)  # YYYY-MM-DD the consensus was read
    eps_est: Mapped[float | None] = mapped_column(Float, nullable=True)
    rev_est: Mapped[float | None] = mapped_column(Float, nullable=True)


class FinancialSnapshot(Base):
    """The stock page's Financials chart series, cached per ticker x basis
    (services/financials_cache.py). Statements change once a quarter, so this
    replaces the client's 6 h in-memory cache that every restart emptied. One
    row per ticker x basis, overwritten in place; re-downloadable, so safe to
    clear."""

    __tablename__ = "financial_snapshots"

    code: Mapped[str] = mapped_column(String, primary_key=True)
    basis: Mapped[str] = mapped_column(String, primary_key=True)  # year | quarter
    payload: Mapped[str] = mapped_column(String)  # the FinancialSeries JSON
    fetched_at: Mapped[str] = mapped_column(String)  # ISO, local time


class ApiCacheEntry(Base):
    """Restart-proof copy of slow-changing moomoo reads (services/api_cache.py,
    via MoomooClient._cached(persist=True)): analyst targets, sector/industry,
    earnings history / price moves / calendars, statements. Pickled exactly as
    returned, with an absolute expiry set by the client's per-call TTL; expired
    rows are pruned on write. Pure cache - safe to clear."""

    __tablename__ = "api_cache"

    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[bytes] = mapped_column(LargeBinary)
    expires_at: Mapped[float] = mapped_column(Float, index=True)  # epoch seconds
    stored_at: Mapped[float] = mapped_column(Float)


class EarningsDigest(Base):
    """Claude's key points on one stock's latest earnings report
    (services/earnings_digest.py): results, guidance, reaction and what the
    followed sources said, from public data only and number-checked. One per
    stock per report date; re-running replaces it."""

    __tablename__ = "earnings_digests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String, index=True)
    report_date: Mapped[str | None] = mapped_column(String, nullable=True)
    period: Mapped[str | None] = mapped_column(String, nullable=True)
    status: Mapped[str] = mapped_column(String)  # queued | gathering | thinking | done | error
    created_at: Mapped[str] = mapped_column(String, index=True)
    finished_at: Mapped[str | None] = mapped_column(String, nullable=True)
    model: Mapped[str | None] = mapped_column(String, nullable=True)
    facts_json: Mapped[str | None] = mapped_column(String, nullable=True)
    answer_json: Mapped[str | None] = mapped_column(String, nullable=True)
    removed: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(String, nullable=True)


class AiAssessment(Base):
    """One question asked about a stock and Claude's Core Assessment answer
    (services/ask_service.py). Answered through the user's own Claude
    subscription with no tools; `facts_json` holds the public market facts the
    answer was allowed to cite (the card shows THOSE values, never typed ones)."""

    __tablename__ = "ai_assessments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String, index=True)
    question: Mapped[str] = mapped_column(String)
    status: Mapped[str] = mapped_column(String)  # gathering | thinking | checking | done | error
    created_at: Mapped[str] = mapped_column(String, index=True)
    finished_at: Mapped[str | None] = mapped_column(String, nullable=True)
    duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    model: Mapped[str | None] = mapped_column(String, nullable=True)
    facts_json: Mapped[str | None] = mapped_column(String, nullable=True)
    answer_json: Mapped[str | None] = mapped_column(String, nullable=True)
    removed: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(String, nullable=True)
    session_id: Mapped[str | None] = mapped_column(String, nullable=True)  # the Claude Code session


class QmiSnapshot(Base):
    """Parsed annual statements for the QMI 7-step check (services/qmi_service.py):
    ~10 fiscal years of income, balance sheet, cash flow and key metrics from
    moomoo, one row per ticker overwritten in place, refreshed under the
    Financials rule. Re-downloadable — safe to clear."""

    __tablename__ = "qmi_snapshots"

    code: Mapped[str] = mapped_column(String, primary_key=True)
    fetched_at: Mapped[str] = mapped_column(String)
    payload: Mapped[str] = mapped_column(String)  # JSON list of years, oldest first


class QmiResult(Base):
    """The latest QMI 7-step result per ticker (the scanner table reads these)."""

    __tablename__ = "qmi_results"

    code: Mapped[str] = mapped_column(String, primary_key=True)
    checked_at: Mapped[str] = mapped_column(String, index=True)
    verdict: Mapped[str] = mapped_column(String, index=True)
    result_json: Mapped[str] = mapped_column(String)


class QmiVerdictLog(Base):
    """Buy Zone measurement: every time a ticker's QMI verdict CHANGES (or is
    first seen) a row is written with the price read that day, then scored from
    the cached daily bars: the stock's return 1 / 3 / 6 months (21 / 63 / 126
    bars) after the first close on or after `logged_on`, and the same window's
    SPY return, so the excess is what the verdict added over just holding the
    index. `services/buyzone_service.py` rolls it up per verdict; Buy Zone only
    earns a say in the Signal Summary once it measurably beats the others.
    Point-in-time by construction (the verdict uses today's fair value and
    statements, which have no usable history to backtest)."""

    __tablename__ = "qmi_verdict_log"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String, index=True)
    verdict: Mapped[str] = mapped_column(String, index=True)
    logged_on: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD (local)
    price: Mapped[float | None] = mapped_column(Float, nullable=True)  # the check's quote
    value_gap: Mapped[float | None] = mapped_column(Float, nullable=True)  # % vs intrinsic value, - = below
    trend: Mapped[str | None] = mapped_column(String, nullable=True)  # step 7's read
    # Filled when the first settled close on / after logged_on is cached.
    base_date: Mapped[str | None] = mapped_column(String, nullable=True)
    base_close: Mapped[float | None] = mapped_column(Float, nullable=True)
    spy_base: Mapped[float | None] = mapped_column(Float, nullable=True)
    # % returns; x* = stock minus SPY over the same bars.
    r1m: Mapped[float | None] = mapped_column(Float, nullable=True)
    r3m: Mapped[float | None] = mapped_column(Float, nullable=True)
    r6m: Mapped[float | None] = mapped_column(Float, nullable=True)
    x1m: Mapped[float | None] = mapped_column(Float, nullable=True)
    x3m: Mapped[float | None] = mapped_column(Float, nullable=True)
    x6m: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String, index=True, default="open")  # open | done


class QmiOverride(Base):
    """The user's own moat rating for a ticker (Step 3), overriding the estimate."""

    __tablename__ = "qmi_overrides"

    code: Mapped[str] = mapped_column(String, primary_key=True)
    moat: Mapped[str] = mapped_column(String)  # wide | narrow | none
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)


class MarketExtra(Base):
    """The last answer of each on-demand moomoo data check (services/market_extras.py):
    per stock - Morningstar, short interest, money flow, analyst ratings, valuation
    history, business & dividends; market-wide (code "MARKET") - Fed odds +
    economic calendar, market lists. One row per code x kind, overwritten in place
    by the next Check, so it never grows past (stocks checked x 6) - no pruning."""

    __tablename__ = "market_extras"

    code: Mapped[str] = mapped_column(String, primary_key=True)
    kind: Mapped[str] = mapped_column(String, primary_key=True)
    payload_json: Mapped[str] = mapped_column(String)
    fetched_at: Mapped[str] = mapped_column(String)  # ISO UTC


class CashFlow(Base):
    """One cash movement on a broker account, as moomoo's cash-flow ledger
    books it (services/cash_flow_service.py): deposits, currency exchanges,
    dividends + withholding tax, interest, vouchers, fund subscriptions and
    trade settlements. Stored raw; what each row MEANS (deposit, dividend…)
    is decided when it's read, so a better rule reclassifies history. Kept
    for good — it's the account's funding record."""

    __tablename__ = "cash_flows"

    account: Mapped[str] = mapped_column(String, primary_key=True)
    cashflow_id: Mapped[str] = mapped_column(String, primary_key=True)
    clearing_date: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD
    settlement_date: Mapped[str | None] = mapped_column(String, nullable=True)
    currency: Mapped[str] = mapped_column(String)
    cashflow_type: Mapped[str] = mapped_column(String)
    direction: Mapped[str | None] = mapped_column(String, nullable=True)  # IN | OUT
    amount: Mapped[float] = mapped_column(Float)  # signed, in `currency`
    remark: Mapped[str | None] = mapped_column(String, nullable=True)


class CashFlowSync(Base):
    """How far each account's cash-flow ledger has been read (one clearing
    date per moomoo call, so the backfill walks forward and resumes here)."""

    __tablename__ = "cash_flow_sync"

    account: Mapped[str] = mapped_column(String, primary_key=True)
    synced_through: Mapped[str | None] = mapped_column(String, nullable=True)  # last date read
    first_date: Mapped[str | None] = mapped_column(String, nullable=True)  # where the walk began
    updated_at: Mapped[str | None] = mapped_column(String, nullable=True)
    last_error: Mapped[str | None] = mapped_column(String, nullable=True)


class ThemeExplanation(Base):
    """Why a stock sits in one moomoo theme — a short AI-written line (headless
    Claude on the user's subscription, services/theme_why_service.py) from the
    company's own description + revenue segments, with how central the theme
    is to the business. One Claude call explains all of a stock's themes; kept
    until regenerated."""

    __tablename__ = "theme_explanations"

    code: Mapped[str] = mapped_column(String, primary_key=True)  # 'US.NVDA'
    plate_code: Mapped[str] = mapped_column(String, primary_key=True)  # 'US.LIST2548'
    theme: Mapped[str] = mapped_column(String)
    why: Mapped[str] = mapped_column(Text)
    relevance: Mapped[str] = mapped_column(String)  # core | partial | loose
    created_at: Mapped[str] = mapped_column(String, index=True)  # ISO UTC


class ThemeDaily(Base):
    """One theme's index level per US trading day, saved whenever the theme
    heat map is read. moomoo's heat map is today-only, so the week's move comes
    from the level saved a week earlier (themes_service.week_moves)."""

    __tablename__ = "theme_daily"

    plate_code: Mapped[str] = mapped_column(String, primary_key=True)  # 'US.LIST2548'
    day: Mapped[str] = mapped_column(String, primary_key=True)  # US/Eastern date
    price: Mapped[float] = mapped_column(Float)
    change_pct: Mapped[float | None] = mapped_column(Float, nullable=True)


class PushSubscription(Base):
    """One device that turned on phone notifications (Web Push). Deleted as
    soon as the push service reports it gone (404 / 410). push_service.py."""

    __tablename__ = "push_subscriptions"

    endpoint: Mapped[str] = mapped_column(String, primary_key=True)
    keys_json: Mapped[str] = mapped_column(String)  # {p256dh, auth}
    kinds: Mapped[str | None] = mapped_column(String, nullable=True)  # 'alert,fill,exit,bearish'
    user_agent: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[str] = mapped_column(String)  # only items after this are pushed
    last_sent_at: Mapped[str | None] = mapped_column(String, nullable=True)
    fails: Mapped[int] = mapped_column(Integer, default=0)



class MaAlert(Base):
    """An alert on a MOVING average (EMA / SMA): fires when price crosses the
    line. moomoo price alerts are fixed-price, so the app checks these itself
    every alert-watch pass (services/ma_alerts.py), like a trend-line alert.

    Once-only, like a moomoo ONCE alert: firing stamps `fired_at` and the alert
    stays as a record (Stock Activity / phone push read it). The user's own
    setting, never auto-pruned; deleted when they turn the bell off.
    """

    __tablename__ = "ma_alerts"
    __table_args__ = (Index("ix_ma_alert_code", "code"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String)  # US.NVDA
    kind: Mapped[str] = mapped_column(String)  # 'ema' | 'sma'
    period: Mapped[int] = mapped_column(Integer)
    dir: Mapped[str] = mapped_column(String)  # 'above' (fires at/above) | 'below'
    armed_at: Mapped[str] = mapped_column(String)
    armed_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    line_at_arm: Mapped[float | None] = mapped_column(Float, nullable=True)
    fired_at: Mapped[str | None] = mapped_column(String, nullable=True)
    fired_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    line_at_fire: Mapped[float | None] = mapped_column(Float, nullable=True)


class CotReport(Base):
    """One weekly CFTC Commitments of Traders (Legacy, futures-only) row per
    futures market (services/cot_service.py): how many contracts commercials
    (hedgers / dealers), large speculators (funds) and non-reportable small
    traders (retail) hold long and short, as of the Tuesday `report_date`. Public
    data, ~52 rows a year per market (a few KB), refetched incrementally - kept."""

    __tablename__ = "cot_reports"

    market: Mapped[str] = mapped_column(String, primary_key=True)  # our key, e.g. "NQ"
    report_date: Mapped[str] = mapped_column(String, primary_key=True)  # YYYY-MM-DD (Tuesday)
    open_interest: Mapped[float | None] = mapped_column(Float, nullable=True)
    comm_long: Mapped[float] = mapped_column(Float, default=0)
    comm_short: Mapped[float] = mapped_column(Float, default=0)
    noncomm_long: Mapped[float] = mapped_column(Float, default=0)
    noncomm_short: Mapped[float] = mapped_column(Float, default=0)
    nonrept_long: Mapped[float] = mapped_column(Float, default=0)
    nonrept_short: Mapped[float] = mapped_column(Float, default=0)


class WatchlistMembership(Base):
    """When the app first saw a ticker in a moomoo watchlist group
    (services/watchlist_health.py): moomoo gives no "added on" date, so this is
    how Watchlist Health knows a stock has sat in one stage too long. Rows mirror
    the live lists - a pair that disappears is deleted - so it never grows past
    the watchlists themselves."""

    __tablename__ = "watchlist_memberships"

    group_name: Mapped[str] = mapped_column(String, primary_key=True)
    code: Mapped[str] = mapped_column(String, primary_key=True)
    first_seen: Mapped[str] = mapped_column(String)  # YYYY-MM-DD


class PositionReview(Base):
    """The Position Analyzer's latest read of one held stock
    (services/position_analyzer.py): its action (SELL / WATCH / REVIEW / ADD /
    HOLD / NO_DATA), since when, and the full read with its proof rows. One row
    per (account, code); a row is deleted when the position is closed, so the
    table never grows past the holdings. The Daily Review and push loop read it
    (pure SQLite)."""

    __tablename__ = "position_reviews"

    account: Mapped[str] = mapped_column(String, primary_key=True)
    code: Mapped[str] = mapped_column(String, primary_key=True)
    action: Mapped[str] = mapped_column(String)
    action_since: Mapped[str] = mapped_column(String)
    prev_action: Mapped[str | None] = mapped_column(String, nullable=True)
    payload_json: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[str] = mapped_column(String)


class TradeNote(Base):
    """Your own word on one closed position in the Trade Autopsy
    (services/trade_autopsy.py): why you entered (plan / strategy / source /
    news / tip / dip / FOMO / other) and a free note. Keyed by the order id
    that opened the position. Tiny and user-written: never auto-pruned."""

    __tablename__ = "trade_notes"

    account: Mapped[str] = mapped_column(String, primary_key=True)
    position_id: Mapped[str] = mapped_column(String, primary_key=True)
    reason: Mapped[str | None] = mapped_column(String, nullable=True)
    # the setup in your own words ("MACD + 200 EMA + STOCHRSI", "Double Bottom"),
    # the Strategy column of the Excel journal it replaced
    setup: Mapped[str | None] = mapped_column(String, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[str] = mapped_column(String)


class MarketEarnings(Base):
    """One US stock's quarterly report vs consensus, for the Rankings page
    (services/rankings.py): EPS and revenue, actual vs estimate, plus the
    market cap moomoo printed beside it.

    Harvested from the full-market earnings-calendar days the app already
    reads (api_cache `earncal:` / `earnrange:` rows, which expire after a
    month), so the history outlives the cache; Rankings' "Fill History"
    fetches older weeks on purpose. One row per (code, fiscal quarter); an
    upcoming report is stored without actuals and filled in when it lands.
    Trimmed to 5 years by the build (older quarters never reach a board)."""

    __tablename__ = "market_earnings"

    code: Mapped[str] = mapped_column(String, primary_key=True)  # 'US.NVDA'
    period: Mapped[str] = mapped_column(String, primary_key=True)  # fiscal '2027Q2'
    report_date: Mapped[str | None] = mapped_column(String, nullable=True, index=True)  # YYYY-MM-DD
    name: Mapped[str | None] = mapped_column(String, nullable=True)
    eps_actual: Mapped[float | None] = mapped_column(Float, nullable=True)
    eps_est: Mapped[float | None] = mapped_column(Float, nullable=True)
    rev_actual: Mapped[float | None] = mapped_column(Float, nullable=True)
    rev_est: Mapped[float | None] = mapped_column(Float, nullable=True)
    market_cap: Mapped[float | None] = mapped_column(Float, nullable=True)  # USD, as of `price`
    price: Mapped[float | None] = mapped_column(Float, nullable=True)
