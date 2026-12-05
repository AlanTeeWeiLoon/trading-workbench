import json
import time

from sqlalchemy import create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from ..config import DB_FILE


def with_write_retry(fn, attempts: int = 6, base_delay: float = 0.25):
    """Run a DB-write callable, retrying briefly on SQLite "database is locked".

    Under WAL the busy_timeout waits out an ordinary writer, but a reader that
    then upgrades to a writer while another write holds the lock hits an instant
    SQLITE_BUSY the timeout does NOT cover — a momentary deadlock. A few short
    retries clear it. Only "database is locked" is retried; anything else raises.
    """
    last: Exception | None = None
    for i in range(attempts):
        try:
            return fn()
        except OperationalError as exc:
            if "database is locked" not in str(exc).lower():
                raise
            last = exc
            time.sleep(base_delay * (i + 1))
    assert last is not None
    raise last


class Base(DeclarativeBase):
    pass


DB_FILE.parent.mkdir(parents=True, exist_ok=True)
# timeout=30 → sqlite3 busy handler waits instead of raising "database is locked"
engine = create_engine(
    f"sqlite:///{DB_FILE}",
    connect_args={"check_same_thread": False, "timeout": 30},
)


@event.listens_for(engine, "connect")
def _sqlite_pragmas(dbapi_conn, _record) -> None:
    cur = dbapi_conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL")  # readers don't block the sync writer
    cur.execute("PRAGMA synchronous=NORMAL")
    cur.close()


SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def init_db() -> None:
    from . import models  # noqa: F401  (register tables with Base.metadata)

    # This DB is a disposable cache: if the schema predates the per-account
    # split (no `account` column), rebuild it instead of migrating.
    with engine.connect() as conn:
        cols = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(orders)")]
    if cols and "account" not in cols:
        Base.metadata.drop_all(engine)

    # candles gained a `period` column (multi-timeframe cache). The daily
    # downloads already cached are precious (re-fetching burns API quota), so
    # migrate in place: stash the old table, let create_all() build the new
    # schema, then copy the rows back tagged as K_DAY.
    with engine.connect() as conn:
        ccols = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(candles)")]
    migrating_candles = bool(ccols) and "period" not in ccols
    if migrating_candles:
        with engine.begin() as conn:
            conn.exec_driver_sql("ALTER TABLE candles RENAME TO candles_old")

    Base.metadata.create_all(engine)

    # Additive migrations: the archives are precious, so new columns are
    # ALTERed / backfilled in instead of dropping tables.
    with engine.begin() as conn:
        cols = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(orders)")]
        if cols and "fee" not in cols:
            conn.exec_driver_sql("ALTER TABLE orders ADD COLUMN fee FLOAT")
        for col, typ in (("aux_price", "FLOAT"), ("trail_type", "VARCHAR"), ("trail_value", "FLOAT")):
            if cols and col not in cols:  # stop trigger / trail (Trade Lessons stop study)
                conn.exec_driver_sql(f"ALTER TABLE orders ADD COLUMN {col} {typ}")
        aac = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(ai_assessments)")]
        if aac and "session_id" not in aac:  # Ask answers gained their Claude session
            conn.exec_driver_sql("ALTER TABLE ai_assessments ADD COLUMN session_id VARCHAR")
        tnc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(trade_notes)")]
        if tnc and "setup" not in tnc:  # Trade Lessons: your setup (the Excel journal's Strategy)
            conn.exec_driver_sql("ALTER TABLE trade_notes ADD COLUMN setup VARCHAR")
        tcc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(trade_chances)")]
        if tcc and "outcome" not in tcc:  # History reason (removed/traded/failed/expired)
            conn.exec_driver_sql("ALTER TABLE trade_chances ADD COLUMN outcome VARCHAR")
        if tcc and "result" not in tcc:  # Signals phase 3: scored outcome
            conn.exec_driver_sql("ALTER TABLE trade_chances ADD COLUMN result VARCHAR")
            conn.exec_driver_sql("ALTER TABLE trade_chances ADD COLUMN result_r FLOAT")
            conn.exec_driver_sql("ALTER TABLE trade_chances ADD COLUMN result_date VARCHAR")
            conn.exec_driver_sql("ALTER TABLE trade_chances ADD COLUMN pinned BOOLEAN DEFAULT 0")
        ttc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(trader_trades)")]
        for col, typ in (("watch_state", "VARCHAR"), ("watch_note", "VARCHAR"), ("watch_at", "VARCHAR"),
                         ("missing", "INTEGER"), ("last_seen", "VARCHAR")):
            if ttc and col not in ttc:  # exit watch (2026-10-16)
                conn.exec_driver_sql(f"ALTER TABLE trader_trades ADD COLUMN {col} {typ}")
        tpc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(trader_pending)")]
        if tpc and "images_json" not in tpc:  # Blurred Picks: the story screenshots
            conn.exec_driver_sql("ALTER TABLE trader_pending ADD COLUMN images_json VARCHAR")
        if tpc and "anchors_json" not in tpc:  # the story clock's visible names
            conn.exec_driver_sql("ALTER TABLE trader_pending ADD COLUMN anchors_json VARCHAR")
        asc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(alert_states)")]
        if asc and "reminder_type" not in asc:  # Stock Activity: what a fired alert watched
            conn.exec_driver_sql("ALTER TABLE alert_states ADD COLUMN reminder_type VARCHAR")
            conn.exec_driver_sql("ALTER TABLE alert_states ADD COLUMN value FLOAT")
            conn.exec_driver_sql("ALTER TABLE alert_states ADD COLUMN note VARCHAR")
        tsc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(trader_stories)")]
        if tsc and "story_date" not in tsc:  # Story Log: the story's own date + when it was screenshotted
            conn.exec_driver_sql("ALTER TABLE trader_stories ADD COLUMN story_date VARCHAR")
            conn.exec_driver_sql("ALTER TABLE trader_stories ADD COLUMN taken_at VARCHAR")
        if tsc and "kind" not in tsc:  # Mentor's Journal: posts sorted by kind, merged by caption
            for col in ("kind", "journal_json", "caption_key", "images_json"):
                conn.exec_driver_sql(f"ALTER TABLE trader_stories ADD COLUMN {col} VARCHAR")
        toc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(trader_story_obs)")]
        if toc and "anchors_json" not in toc:
            conn.exec_driver_sql("ALTER TABLE trader_story_obs ADD COLUMN anchors_json VARCHAR")
        svs = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(stock_valuation_singles)")]
        if svs and "moat" not in svs:  # single lookups gained sector / moat / ranks
            for col in ("sector", "industry", "moat", "ranks_json"):
                conn.exec_driver_sql(f"ALTER TABLE stock_valuation_singles ADD COLUMN {col} VARCHAR")
        dnc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(discord_notes)")]
        if dnc and "images_json" not in dnc:  # pasted screenshots
            conn.exec_driver_sql("ALTER TABLE discord_notes ADD COLUMN images_json VARCHAR")
        scc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(source_calls)")]
        for col in ("levels_json", "level_json"):  # stated levels + their outcome
            if scc and col not in scc:
                conn.exec_driver_sql(f"ALTER TABLE source_calls ADD COLUMN {col} VARCHAR")
        sbc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(saved_backtests)")]
        if sbc and "emas" not in sbc:  # bounce EMA scope of the saved run
            conn.exec_driver_sql("ALTER TABLE saved_backtests ADD COLUMN emas VARCHAR")
        if sbc and "bounce_filters" not in sbc:  # bounce context filters
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN bounce_filters VARCHAR"
            )
        if sbc and "include_near" not in sbc:  # bounce near-EMA setup toggle
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN include_near BOOLEAN DEFAULT 0"
            )
        if sbc and "trail" not in sbc:  # trailing-stop settings
            conn.exec_driver_sql("ALTER TABLE saved_backtests ADD COLUMN trail VARCHAR")
        if sbc and "direction" not in sbc:  # long/short side of the saved run
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN direction VARCHAR"
            )
        if sbc and "candle_exit" not in sbc:  # candlestick exit rule of the saved run
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN candle_exit BOOLEAN DEFAULT 0"
            )
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN candle_exit_patterns VARCHAR"
            )
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN candle_exit_after_1r BOOLEAN DEFAULT 1"
            )
        if sbc and "candle_patterns" not in sbc:  # candle_reversal entry knobs
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN candle_patterns VARCHAR"
            )
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN candle_require_trend BOOLEAN DEFAULT 1"
            )
        # Self-heal a migration artifact: adding candle_exit backfills existing
        # rows to 0, but a row saved before the column existed may have run WITH
        # the exit — its trades then carry PATTERN exits. Trust the trades and
        # correct the flag. Idempotent (touches only disagreeing rows), so it also
        # repairs a DB restored from a pre-column backup. The LIKE pre-filters
        # cheaply; the JSON parse confirms it's a real exit_reason, not a substring.
        for _id, _tj in conn.exec_driver_sql(
            "SELECT id, trades_json FROM saved_backtests "
            "WHERE COALESCE(candle_exit, 0) = 0 AND trades_json LIKE '%PATTERN%'"
        ).fetchall():
            try:
                fired = any(t.get("exit_reason") == "PATTERN" for t in json.loads(_tj or "[]"))
            except (json.JSONDecodeError, TypeError):
                fired = False
            if fired:
                conn.exec_driver_sql(
                    "UPDATE saved_backtests SET candle_exit = 1 WHERE id = ?", (_id,)
                )
        if sbc and "trades_json" not in sbc:  # per-trade detail + remarks/pins
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN trades_json VARCHAR"
            )
        if sbc and "target_scale_pct" not in sbc:  # target scale-out %; 100 = full exit
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN target_scale_pct FLOAT DEFAULT 100.0"
            )
        # Risk model / stop source (fixed-risk sizing + ATR stop).
        if sbc and "sizing" not in sbc:
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN sizing VARCHAR DEFAULT 'notional'"
            )
            conn.exec_driver_sql("ALTER TABLE saved_backtests ADD COLUMN risk_dollars FLOAT DEFAULT 50.0")
            conn.exec_driver_sql(
                "ALTER TABLE saved_backtests ADD COLUMN stop_source VARCHAR DEFAULT 'strategy'"
            )
            conn.exec_driver_sql("ALTER TABLE saved_backtests ADD COLUMN stop_atr_mult FLOAT DEFAULT 1.5")
            conn.exec_driver_sql("ALTER TABLE saved_backtests ADD COLUMN stop_atr_period INTEGER DEFAULT 14")
        nc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(notes)")]
        if nc and "backtest_settings" not in nc:  # optional run-settings block
            conn.exec_driver_sql("ALTER TABLE notes ADD COLUMN backtest_settings VARCHAR")
        if nc and "level" not in nc:  # priority tag (low|normal|important)
            conn.exec_driver_sql("ALTER TABLE notes ADD COLUMN level VARCHAR DEFAULT 'normal'")
        # Chart drawings gained the trend line (a second anchor) and a line
        # style. Existing rows are horizontal lines, so the new anchors stay
        # NULL and the style backfills to the dashed look they already had.
        cdc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(chart_drawings)")]
        if cdc and "style" not in cdc:
            conn.exec_driver_sql(
                "ALTER TABLE chart_drawings ADD COLUMN style VARCHAR DEFAULT 'dashed'"
            )
        if cdc and "price2" not in cdc:
            conn.exec_driver_sql("ALTER TABLE chart_drawings ADD COLUMN price2 FLOAT")
            conn.exec_driver_sql("ALTER TABLE chart_drawings ADD COLUMN date1 VARCHAR")
            conn.exec_driver_sql("ALTER TABLE chart_drawings ADD COLUMN date2 VARCHAR")
        mxc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(managed_exits)")]
        for col, typ in (("trail_type", "VARCHAR"), ("trail_value", "FLOAT"), ("high_water", "FLOAT"), ("time_exit_date", "VARCHAR"),
                         ("trail_activate_r", "FLOAT"), ("trail_on_close", "BOOLEAN")):
            if mxc and col not in mxc:  # trailing stop + time exit (2026-10-05)
                conn.exec_driver_sql(f"ALTER TABLE managed_exits ADD COLUMN {col} {typ}")
        tpc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(trader_pending)")]
        if tpc and "evidence_json" not in tpc:  # story-update odds (2026-10-13)
            conn.exec_driver_sql("ALTER TABLE trader_pending ADD COLUMN evidence_json VARCHAR")
        mbc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(mail_briefs)")]
        for col in ("event_key", "offer_kind", "price", "expires_at"):  # webinar/offer extras
            if mbc and col not in mbc:
                conn.exec_driver_sql(f"ALTER TABLE mail_briefs ADD COLUMN {col} VARCHAR")
        ptc = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(pushed_tasks)")]
        if ptc and "items_json" not in ptc:  # a task's tappable lines (2026-10-23)
            conn.exec_driver_sql("ALTER TABLE pushed_tasks ADD COLUMN items_json VARCHAR")
        if migrating_candles:
            conn.exec_driver_sql(
                "INSERT OR IGNORE INTO candles "
                "(code, period, time_key, open, high, low, close, volume, turnover, synced_at) "
                "SELECT code, 'K_DAY', time_key, open, high, low, close, volume, turnover, synced_at "
                "FROM candles_old"
            )
            conn.exec_driver_sql("DROP TABLE candles_old")

    # Fair-value history starts with the import already loaded (one-off: a
    # no-op once the history has any rows). See StockValuationHistory.
    from ..services.valuation_service import seed_history

    with SessionLocal() as session:
        seed_history(session)
