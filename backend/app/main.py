"""FastAPI entrypoint.

Startup order (lifespan):
  1. open the OpenD quote/trade contexts (TCP pre-check, fail fast),
  2. run the safety firewall (select_accounts) — the process dies here
     unless a SIMULATE account can be pinned for orders; a live account is
     optionally attached READ-ONLY for analysis,
  3. init the SQLite cache,
  4. serve.

Run from backend/:  python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
(use `python -m`, not the venv's uvicorn.exe stub, which Smart App Control may
block as unsigned).

Serving beyond localhost is a deliberate, opt-in mode — NOT the default. For the
mobile view we build the frontend (`frontend/dist`) and this process serves it at
`/` (see the StaticFiles mount below), then bind to a reachable host via
`serve.ps1` (LAN for phone testing, or the Tailscale interface for off-network
access). Keep it on a private network (home LAN / Tailscale); do not port-forward
it to the public internet. See docs/ROADMAP.md → "Mobile view".
"""
from __future__ import annotations

import logging
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import DB_FILE, TRD_ENV, settings
from .db.database import SessionLocal, init_db
from .moomoo_client import MoomooClient, MoomooError
from .services import activity as A
from .routers import (
    activity as activity_router,
    ask,
    qmi,
    extras,
    cash_flow,
    backtest_stats,
    backtests,
    chart_drawings,
    cleanup,
    cot,
    discord,
    positions_analysis,
    rankings,
    earnings,
    health,
    insight,
    ledger,
    lessons,
    nav,
    social,
    trader,
    mail_briefs,
    market,
    news,
    newsletters,
    notes,
    orders,
    patterns,
    positions,
    push,
    screener,
    settings as settings_router,
    source_calls,
    stock_activity,
    strategies,
    tasks,
    trade_chances,
    themes,
    tools,
    valuation,
    video_insight,
    watchlists,
)
from .safety import select_accounts
from .services.sync_service import sync_fees, sync_orders

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s"
)
log = logging.getLogger("main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.demo_mode:
        async with _demo_lifespan(app):
            yield
        return
    client = MoomooClient()
    try:
        client.open()
        paper_id, real_id = select_accounts(
            client,
            paper_pref=settings.paper_acc_id,
            real_pref=settings.real_acc_id,
            allow_real=settings.enable_real_readonly,
        )
    except MoomooError as exc:
        log.critical(
            "FIREWALL: could not verify the trading environment (%s) — refusing to start.",
            exc,
        )
        client.close()
        raise SystemExit(1) from exc
    client.pin_accounts(paper_id, real_id)
    init_db()
    app.state.client = client
    # Background sync loop: warms the cache at startup, then re-syncs every
    # 10 minutes. API requests therefore serve straight from SQLite and
    # (almost) never trigger a sync themselves.
    threading.Thread(
        target=_background_sync, args=(client,), daemon=True, name="ledger-sync"
    ).start()
    # Popular-news feed: refresh at startup, then every ~12 hours.
    threading.Thread(
        target=_background_news, args=(client,), daemon=True, name="news-refresh"
    ).start()
    # YouTube watcher: detect new videos on the followed channels (metadata only;
    # summaries stay on-request). Check at startup, then daily.
    threading.Thread(
        target=_background_video_watch, daemon=True, name="video-watch"
    ).start()
    # Retention cleanup: auto-apply the confirmed windows (News/Mail/Insight/Learn)
    # at startup then daily, so stale data trims itself. Same policy as the manual
    # Retention UI; candles and the user's own work are never touched.
    threading.Thread(
        target=_background_cleanup, daemon=True, name="retention-cleanup"
    ).start()
    # Source Accuracy: harvest the Insight sources' stock calls and score the
    # ones whose horizon has elapsed. Daily, and cheap after the first backfill
    # (the tickers are cached by then, so it reads candles rather than fetching).
    threading.Thread(
        target=_background_source_calls, args=(client,), daemon=True, name="source-calls"
    ).start()
    # Earnings estimates (track record phase 2): write down the consensus of
    # every upcoming watchlist / holdings report daily, so revisions show.
    threading.Thread(
        target=_background_earnings_estimates, args=(client,), daemon=True, name="earnings-estimates"
    ).start()
    # Alert watch: date when a price alert FIRES (moomoo gives no timestamp) by
    # noticing an armed ONCE reminder turn itself off. Every 5 minutes.
    threading.Thread(
        target=_background_alert_watch, args=(client,), daemon=True, name="alert-watch"
    ).start()
    # Exit watch: app-managed stop / target exits for paper positions (paper
    # can't hold stop orders). Every 60 s; US regular hours; paper-only orders.
    threading.Thread(
        target=_background_exit_watch, args=(client,), daemon=True, name="exit-watch"
    ).start()
    # TrendFeed (Threads): the logged-out profile shows only ~15 posts, so on
    # a busy day the oldest scroll away before /daily runs. Fetch + import again
    # whenever the last read is 6 h old; /daily still does the classifying.
    threading.Thread(
        target=_background_social_fetch, daemon=True, name="social-fetch"
    ).start()
    # Phone push: alerts / fills / managed exits / bearish calls on your names,
    # sent to the devices that turned notifications on. Every 5 minutes; idle
    # (no moomoo reads) while no device is subscribed.
    threading.Thread(
        target=_background_push, args=(client,), daemon=True, name="push"
    ).start()
    # Position Analyzer: re-read every holding hourly (cache-first), save the
    # snapshot for the Daily Review, push a phone note when an action changes.
    threading.Thread(
        target=_background_position_analyzer, args=(client,), daemon=True, name="position-analyzer"
    ).start()
    # Watchlist ideas: stocks worth a look today (Insight consensus, accurate
    # sources, ready chart setups, fresh discounts, hot themes), rebuilt when
    # the stored list is from an earlier day or 4 h old. Cache-only.
    threading.Thread(
        target=_background_inbox_ideas, args=(client,), daemon=True, name="inbox-ideas"
    ).start()
    log.info(
        "Ready: orders go to the %s environment only; live data is read-only.",
        TRD_ENV,
    )
    yield
    client.close()


@asynccontextmanager
async def _demo_lifespan(app: FastAPI):
    """DEMO_MODE: no OpenD and no broker account. DemoClient serves synthetic
    prices, orders are disabled, and only the loops that need no outside
    service run. Candles for the demo universe are warmed through the normal
    cache path, so scans and backtests see the same data a live run would."""
    from .demo_client import DemoClient

    client = DemoClient()
    init_db()
    app.state.client = client
    threading.Thread(target=_demo_warm, args=(client,), daemon=True, name="demo-warm").start()
    threading.Thread(
        target=_background_position_analyzer, args=(client,), daemon=True, name="position-analyzer"
    ).start()
    log.warning("DEMO MODE: synthetic market data, orders disabled, no broker connection.")
    yield


def _demo_warm(client) -> None:
    from datetime import date, timedelta

    from .demo_client import UNIVERSE
    from .services.kline_service import get_candles

    start = (date.today() - timedelta(days=4000)).isoformat()
    with A.loop("demo-warm"):
        for code in UNIVERSE:
            try:
                with SessionLocal() as session:
                    get_candles(client, session, code, start)
            except Exception as exc:  # noqa: BLE001 - one bad ticker must not stop the rest
                log.warning("demo warm %s failed: %s", code, exc)
    log.info("demo: candles ready for %d tickers", len(UNIVERSE))


SYNC_LOOP_SECONDS = 600  # matches sync_service.STALE_AFTER
ALERT_WATCH_SECONDS = 300
EXIT_WATCH_SECONDS = 60


def _background_exit_watch(client: MoomooClient) -> None:
    """One exit_service.run_once pass a minute. It returns at once when no exit
    is active, the watcher is paused, or the US session is closed."""
    from .services import exit_service

    while True:
        try:
            with A.loop("exit-watch"):
                exit_service.run_once(client, SessionLocal)
        except Exception as exc:  # noqa: BLE001 - a watcher must never die
            log.warning("exit watch failed: %s", exc)
        A.rest("exit-watch", EXIT_WATCH_SECONDS)


def _background_alert_watch(client: MoomooClient) -> None:
    """Read the reminder list and fold it into alert_states. The read happens
    with no DB session open; the write is one short transaction after it."""
    from .services import alert_history, ma_alerts, trendline_alerts

    while True:
        try:
            with A.loop("alert-watch"):
                rows = client.price_reminders()
                with SessionLocal() as session:
                    alert_history.observe(session, rows)
        except Exception as exc:  # noqa: BLE001 - a watcher must never die
            log.warning("alert watch failed: %s", exc)
        try:  # trend lines: moomoo can't alert on a sloped line, so the app checks
            trendline_alerts.run_once(client, SessionLocal)
        except Exception as exc:  # noqa: BLE001
            log.warning("trend-line alert check failed: %s", exc)
        try:  # EMA / SMA lines move daily too: same app-side check
            ma_alerts.run_once(client, SessionLocal)
        except Exception as exc:  # noqa: BLE001
            log.warning("MA alert check failed: %s", exc)
        A.rest("alert-watch", ALERT_WATCH_SECONDS)



def _background_sync(client: MoomooClient) -> None:
    accounts = ["paper"] + (["real"] if client.real_acc_id is not None else [])
    while True:
        for account in accounts:
            try:
                with A.loop("ledger-sync"), SessionLocal() as session:
                    sync_orders(client, session, account)
                    if account == "real":
                        sync_fees(client, session)
                    else:
                        # a signal whose linked paper order filled = a trade taken
                        from .services import journal_service

                        marked = journal_service.mark_filled_signals_traded(session, account)
                        if marked:
                            session.commit()
                            log.info("signals %s marked traded (linked order filled)", marked)
            except Exception as exc:
                log.warning("background sync [%s] failed: %s", account, exc)
        A.rest("ledger-sync", SYNC_LOOP_SECONDS)


NEWS_LOOP_SECONDS = 12 * 3600  # refresh popular news every half day


def _background_news(client: MoomooClient) -> None:
    from .services.news_service import refresh_news

    while True:
        try:
            with A.loop("news-refresh"):
                refresh_news(client)
        except Exception as exc:
            log.warning("background news refresh failed: %s", exc)
        A.rest("news-refresh", NEWS_LOOP_SECONDS)


PUSH_LOOP_SECONDS = 300


def _background_push(client: MoomooClient) -> None:
    from .services import push_service

    A.rest("push", 60)
    while True:
        try:
            with A.loop("push"):
                n = push_service.run_once(client, SessionLocal)
            if n:
                log.info("push: %d notification(s) sent", n)
        except Exception as exc:  # noqa: BLE001 - a watcher must never die
            log.warning("push failed: %s", exc)
        A.rest("push", PUSH_LOOP_SECONDS)


POSITION_ANALYZER_SECONDS = 3600


def _background_position_analyzer(client: MoomooClient) -> None:
    from .services import position_analyzer

    A.rest("position-analyzer", 180)  # let the startup syncs go first
    while True:
        accounts = ["paper"] + (["real"] if client.real_acc_id is not None else [])
        with A.loop("position-analyzer"):
            for account in accounts:
                try:
                    position_analyzer.refresh(client, account)
                except Exception as exc:  # noqa: BLE001 - a watcher must never die
                    log.warning("position analyzer [%s] failed: %s", account, exc)
        A.rest("position-analyzer", POSITION_ANALYZER_SECONDS)


def _background_inbox_ideas(client: MoomooClient) -> None:
    from .services import inbox_suggest

    A.rest("inbox-ideas", 240)  # after the startup syncs
    while True:
        with A.loop("inbox-ideas"):
            try:
                with SessionLocal() as s:
                    stale = inbox_suggest.is_stale(inbox_suggest.stored(s))
                if stale:
                    inbox_suggest.rebuild_async(client)  # one build at a time (its lock)
            except Exception as exc:  # noqa: BLE001 - a watcher must never die
                log.warning("inbox ideas failed: %s", exc)
        A.rest("inbox-ideas", 1800)


SOCIAL_CHECK_SECONDS = 1800  # how often to ask "is a re-fetch due?"
SOCIAL_SOURCES = (("TrendFeed", "trendfeed"),)


def _background_social_fetch() -> None:
    """Re-read each followed Threads profile once its last read is 6 h old.
    The clock lives in a stamp file, so backend reloads don't reset it. The
    fetch runs with no DB session open; the import is one short write."""
    from .db.database import with_write_retry
    from .services import social_service as S

    A.rest("social-fetch", 120)  # let startup settle first
    while True:
        for name, handle in SOCIAL_SOURCES:
            try:
                if not S.fetch_due(name):
                    continue
                A.loop_mark("social-fetch", running=True)
                posts = S.fetch_profile(handle)
                images = S.download_images(name, posts)
                S.mark_fetched(name)

                def go(name=name, posts=posts, images=images):
                    with SessionLocal() as s:
                        res = S.import_posts(s, name, posts, images)
                        s.commit()
                        return res

                res = with_write_retry(go)
                log.info("social fetch %s: %d posts, %d new", name, len(posts), res.get("added", 0))
                A.loop_mark("social-fetch", running=False)
            except Exception as exc:  # noqa: BLE001 - a watcher must never die
                log.warning("social fetch %s failed: %s", name, exc)
                A.loop_mark("social-fetch", running=False, error=str(exc))
        A.rest("social-fetch", SOCIAL_CHECK_SECONDS)


VIDEO_WATCH_LOOP_SECONDS = 24 * 3600  # check followed channels once a day


def _background_video_watch() -> None:
    from .services.video_watch import check_new

    while True:
        try:
            with A.loop("video-watch"):
                added = check_new()
            if added:
                log.info("New video(s) detected: %s", "; ".join(added))
        except Exception as exc:
            log.warning("background video watch failed: %s", exc)
        A.rest("video-watch", VIDEO_WATCH_LOOP_SECONDS)


CLEANUP_LOOP_SECONDS = 24 * 3600  # apply the retention policy once a day


def _background_cleanup() -> None:
    """Auto-apply the retention policy (cleanup_service.MODULES) daily — News 2wk,
    Mail/Insight 1mo, Learn 6mo, Fair Value history 2y. Exactly the windows the manual Retention UI uses;
    the user opted into running them on a schedule. Candles, Notes, saved
    backtests, orders and newsletters are never touched (see cleanup_service)."""
    from .services.cleanup_service import MODULES
    from .services.cleanup_service import run as run_cleanup

    keys = [m.key for m in MODULES]
    while True:
        try:
            with A.loop("retention-cleanup"), SessionLocal() as session:
                res = run_cleanup(session, keys)
            if res.total:
                log.info(
                    "retention cleanup: removed %d rows (%s), %d file(s)",
                    res.total,
                    ", ".join(f"{k}={n}" for k, n in res.deleted.items() if n),
                    res.files_removed,
                )
        except Exception as exc:
            log.warning("background cleanup failed: %s", exc)
        # Housekeeping: leftover STT audio, orphan transcripts / social images,
        # stale intraday series, old candle sync stamps (services/housekeeping).
        # Temporary or re-downloadable only, so no consent prompt.
        try:
            from .services import housekeeping

            with A.loop("retention-cleanup"):
                hk = housekeeping.run()
            if hk.anything:
                log.info(
                    "housekeeping: audio %.1f MB, %d transcript(s), %d image(s), "
                    "%d intraday series (%d rows), %d stamp(s) cleared, %d old Mentor screenshot set(s)",
                    hk.audio_mb, hk.transcripts, hk.social_images,
                    hk.intraday_series, hk.intraday_rows, hk.stamps_cleared, hk.mentor_images,
                )
        except Exception as exc:
            log.warning("housekeeping failed: %s", exc)
        A.rest("retention-cleanup", CLEANUP_LOOP_SECONDS)


SOURCE_CALLS_LOOP_SECONDS = 24 * 3600  # score the sources' calls once a day
_SOURCE_CALLS_MIN_INTERVAL = 20 * 3600


_EARN_EST_MIN_INTERVAL = 20 * 3600


def _background_earnings_estimates(client) -> None:
    """Daily consensus snapshot for upcoming watchlist + holdings reports (13
    paced weekly calendar calls). A stamp file keeps a --reload from re-running
    it; a short delay lets the startup syncs go first."""
    from .services.earnings_track import sweep_estimates

    stamp = DB_FILE.parent / ".earnings_estimates_last"
    A.rest("earnings-estimates", 120)
    while True:
        try:
            fresh = stamp.exists() and (time.time() - stamp.stat().st_mtime) < _EARN_EST_MIN_INTERVAL
            if not fresh:
                with A.loop("earnings-estimates"):
                    n = sweep_estimates(client)
                stamp.touch()
                log.info("earnings estimates: recorded %d upcoming report(s)", n)
        except Exception as exc:
            log.warning("earnings estimate sweep failed: %s", exc)
        A.rest("earnings-estimates", 3600)


def _background_source_calls(client) -> None:
    """Keep the Insight sources' track record up to date.

    Harvest is free (pure SQLite); scoring only costs a moomoo download for a
    ticker not yet cached, and the first backfill is the only run where that is
    common. A stamp file throttles it the way video_watch does, so a dev
    --reload doesn't re-run the whole sweep.
    """
    from .services.source_calls_service import resolve_calls, sync_calls

    stamp = DB_FILE.parent / ".source_calls_last"
    while True:
        try:
            fresh = (
                stamp.exists()
                and (time.time() - stamp.stat().st_mtime) < _SOURCE_CALLS_MIN_INTERVAL
            )
            if not fresh:
                with A.loop("source-calls"), SessionLocal() as session:
                    sync_calls(session)
                    res = resolve_calls(client, session)
                stamp.touch()
                if res["evaluated"]:
                    log.info(
                        "source calls: scored %d, %d horizon(s) still pending",
                        res["evaluated"],
                        res["pending"],
                    )
        except Exception as exc:
            log.warning("background source calls failed: %s", exc)
        A.rest("source-calls", SOURCE_CALLS_LOOP_SECONDS)


app = FastAPI(title="Moomoo Paper-Trading Dashboard", lifespan=lifespan)
# Compress every response over 1 KB: the JSON lists (insight notes, lessons,
# news) shrink ~5-10x, which is most of the wait on a phone over Tailscale.
app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=5)


@app.exception_handler(Exception)
async def _unhandled_exception(request: Request, exc: Exception) -> JSONResponse:
    # Surface the real reason in the response instead of a bare 500 page,
    # and keep the full traceback in the uvicorn log.
    log.exception("unhandled error on %s", request.url.path)
    return JSONResponse(
        status_code=500, content={"detail": f"{type(exc).__name__}: {exc}"}
    )


for module in (
    health,
    activity_router,
    positions,
    watchlists,
    ledger,
    orders,
    market,
    earnings,
    screener,
    strategies,
    patterns,
    backtests,
    backtest_stats,
    trade_chances,
    discord,
    news,
    newsletters,
    mail_briefs,
    video_insight,
    insight,
    source_calls,
    tasks,
    notes,
    lessons,
    nav,
    social,
    trader,
    chart_drawings,
    valuation,
    cleanup,
    settings_router,
    ask,
    qmi,
    extras,
    cash_flow,
    themes,
    stock_activity,
    tools,
    push,
    cot,
    positions_analysis,
    rankings,
):
    app.include_router(module.router, prefix="/api")

# Serve the built frontend when it exists (the production / mobile mode). The
# routers above own `/api/*`; this mount is registered LAST so it only catches
# everything else — the SPA and its assets. The app uses hash routing (#/…), so
# the server only ever serves `/` and static asset paths — no SPA fallback rule
# is needed. In dev this directory doesn't exist (Vite serves the UI on :5173 and
# proxies /api here), so the mount is simply skipped and nothing changes.
_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if _DIST.is_dir():
    app.mount("/", StaticFiles(directory=_DIST, html=True), name="spa")
    log.info("Serving built frontend from %s", _DIST)
