"""Daily candle cache — accurate-not-realtime market data.

Historical K-line downloads are quota'd per 30 days on the moomoo API, so
candles live permanently in SQLite: the first request for a code backfills
the range, later requests only fetch the missing tail (with a small overlap).
A per-code cooldown stops weekends/holidays from causing repeated fetch
attempts when no new candle exists yet.

Foundation for: benchmark comparison (Analytics), backtests and signals.

Prices are stored RAW (moomoo AuType.NONE: what actually traded) and served
adjusted for SPLITS ONLY (services/splits.split_only), which is how the moomoo
app chart draws them. Raw rows never go stale; the old forward-adjusted (QFQ)
cache also took dividends out, so a high-yield stock's old bars and long EMAs
sat below the moomoo chart (KO -4.4% over two years, MRP's live EMA150 -2.3%).
"""
from __future__ import annotations

import logging
import threading
import time
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.database import with_write_retry
from ..db.models import Candle
from . import splits

log = logging.getLogger("kline")

# Fetching is serialized PER (code, period), never globally: a slow OpenD
# download for one ticker must not block cache reads or other tickers' fetches.
# (A single global lock here was the cause of app-wide freezes — one slow scan
# fetch stalled every candle request, incl. instant cache-only ones.) Cache
# READS take no lock at all: SQLite WAL handles concurrent readers, and a read
# racing a commit just sees the pre-commit snapshot, which is fine here.
_LOCKS: dict[tuple[str, str], threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()
_last_attempt: dict[tuple[str, str], float] = {}
# Earliest bar date a source could actually provide, per (code, store). Intraday
# history is capped on moomoo (e.g. 15m only goes back ~2 months), so once a
# backfill can't reach the requested start we record that floor and stop
# re-downloading the same window on every timeframe switch. Without this a
# warm-up start that predates the available history makes `needs_backfill` true
# forever — bypassing the cooldown and re-hitting OpenD on every request.
_history_floor: dict[tuple[str, str], str] = {}
ATTEMPT_COOLDOWN = 3600.0  # seconds between fetch attempts per (code, period)
# Intraday bars form through the session, so their tail is refreshed far more
# often than daily — every ~5 min — to track the live chart closely without a
# realtime subscription. Daily bars only change once a day.
INTRADAY_COOLDOWN = 300.0
OVERLAP_DAYS = 5
INTRADAY_OVERLAP_DAYS = 2  # a short refresh only needs a small overlap


def _code_lock(code: str, period: str) -> threading.Lock:
    key = (code, period)
    with _LOCKS_GUARD:
        lk = _LOCKS.get(key)
        if lk is None:
            lk = _LOCKS[key] = threading.Lock()
        return lk

# UI timeframe -> stored moomoo KLType. Weekly is resampled from the daily
# cache (see force_strike_service.bars_from_rows), so it stores as K_DAY.
_TF_PERIOD = {
    "15m": "K_15M",
    "30m": "K_30M",
    "60m": "K_60M",
    "1h": "K_60M",
    "DAY": "K_DAY",
    "WEEK": "K_DAY",
}


def period_for(timeframe: str) -> str:
    return _TF_PERIOD.get(timeframe, "K_DAY")


# Extended-hours (pre/after) bars live under a separate stored period so they
# NEVER mix with the regular-session cache the detectors/backtests read. This is
# a display-only cache for the stock-page chart's "Extended hours" toggle.
_ETH_SUFFIX = "_ETH"


def store_period(period: str, extended: bool = False) -> str:
    return f"{period}{_ETH_SUFFIX}" if extended else period


def _f(v) -> float | None:
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


def read_cached(
    session: Session, code: str, start: str, period: str = "K_DAY"
) -> list[Candle]:
    """Cached bars from `start`, split-adjusted (see the module note)."""
    return splits.split_only(code, read_raw(session, code, start, period))


def read_raw(
    session: Session, code: str, start: str, period: str = "K_DAY"
) -> list[Candle]:
    """The stored rows exactly as traded (no split adjustment)."""
    return (
        session.execute(
            select(Candle)
            .where(Candle.code == code, Candle.period == period, Candle.time_key >= start)
            .order_by(Candle.time_key)
        )
        .scalars()
        .all()
    )


# When each market's regular session is over, as UTC (hour, minute) on the
# bar's own date, with a little slack for the final print. US closes 20:00 UTC
# in summer / 21:00 in winter, so 21:15 covers both. Unknown markets wait for
# the next UTC midnight.
_SETTLE_UTC = {"US": (21, 15), "HK": (8, 30), "SG": (9, 30), "SH": (7, 30), "SZ": (7, 30)}


def settles_at(time_key: str, code: str = "") -> datetime:
    """When a DAILY/WEEKLY bar keyed `time_key` for `code` is final. A bar
    synced before this moment may be a mid-session snapshot."""
    d = datetime.strptime(str(time_key)[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
    hm = _SETTLE_UTC.get(code.split(".", 1)[0])
    if hm is None:
        return d + timedelta(days=1)
    return d + timedelta(hours=hm[0], minutes=hm[1])


def _unsettled(c: Candle) -> bool:
    if not c.synced_at:
        return False  # legacy rows: no sync time recorded, assume final
    try:
        synced = datetime.fromisoformat(c.synced_at)
    except ValueError:
        return False
    if synced.tzinfo is None:
        synced = synced.replace(tzinfo=timezone.utc)
    return synced < settles_at(c.time_key, c.code or "")


def drop_unsettled(rows: list[Candle]) -> list[Candle]:
    """Daily rows minus a trailing bar that was synced mid-session (still
    forming). Signal reads use this: a confirmation candle that hasn't closed
    isn't a signal — it can vanish when the bar settles (CRWV 2026-10-02 read
    91.18 mid-session and 89.62 at the close, and its Bounce signal went with
    it). Display paths keep the forming bar."""
    if rows and _unsettled(rows[-1]):
        return rows[:-1]
    return rows


def get_candles(
    client,
    session: Session,
    code: str,
    start: str,
    period: str = "K_DAY",
    cache_only: bool = False,
    extended: bool = False,
) -> list[Candle]:
    """Serve candles from cache, fetching only what's missing.

    `cache_only=True` skips the network path entirely — the live setup scans use
    it so a scan can NEVER trigger a slow OpenD download (which would hold the
    quote/position lock and freeze the Dashboard/Account). The fetch, when it does
    run, is serialized per-code; the read is lock-free.

    `extended=True` serves US pre/after-hours bars from a separate cache
    namespace (display-only; never read by detectors or backtests)."""
    store = store_period(period, extended)
    if not cache_only:
        with _code_lock(code, store):
            _maybe_fetch(client, session, code, start, period, store, extended)
    return read_cached(session, code, start, store)


def _maybe_fetch(
    client,
    session: Session,
    code: str,
    start: str,
    period: str,
    store: str | None = None,
    extended: bool = False,
) -> None:
    store = store or period
    min_k = session.execute(
        select(func.min(Candle.time_key)).where(
            Candle.code == code, Candle.period == store
        )
    ).scalar()
    max_k = session.execute(
        select(func.max(Candle.time_key)).where(
            Candle.code == code, Candle.period == store
        )
    ).scalar()

    today = date.today().isoformat()
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    key = (code, store)
    needs_backfill = min_k is None or start < min_k[:10]
    # If we already reached this source's history floor, the requested start
    # predates data that simply doesn't exist — don't keep re-downloading it.
    floor = _history_floor.get(key)
    if needs_backfill and min_k is not None and floor is not None and min_k[:10] <= floor:
        needs_backfill = False
    # Intraday bars keep forming through the session, so their tail is refreshed
    # whenever the cooldown allows (a quick overlap fetch) rather than only when
    # the cache is a full day stale — otherwise a chart pinned to the floor would
    # freeze mid-session. Daily/weekly only refresh once yesterday's bar exists.
    parts = store.split("_")  # 'K_15M' -> ['K','15M']; 'K_15M_ETH' -> [...,'ETH']
    is_intraday = len(parts) > 1 and parts[1] in ("15M", "30M", "60M")
    needs_tail = max_k is not None and (is_intraday or max_k[:10] < yesterday)
    # A daily/weekly tail synced mid-session (a forming bar) must be refetched
    # once it has settled — otherwise the partial bar sits in the cache until
    # the date is older than yesterday, and every cache-only reader sees it.
    if not needs_tail and max_k is not None and not is_intraday:
        last = session.execute(
            select(Candle).where(
                Candle.code == code, Candle.period == store, Candle.time_key == max_k
            )
        ).scalar_one_or_none()
        if last is not None and _unsettled(last) and datetime.now(timezone.utc) >= settles_at(max_k, code):
            needs_tail = True

    if not needs_backfill and not needs_tail:
        return

    # Cooldown: markets close on weekends/holidays; don't hammer the API
    # retrying a tail fetch that can't produce a new candle yet.
    now = time.monotonic()
    cooldown = INTRADAY_COOLDOWN if is_intraday else ATTEMPT_COOLDOWN
    if not needs_backfill and now - _last_attempt.get(key, -1e9) < cooldown:
        return
    _last_attempt[key] = now
    backfilling = needs_backfill

    if needs_backfill:
        fetch_start = start
    else:
        overlap = INTRADAY_OVERLAP_DAYS if is_intraday else OVERLAP_DAYS
        fetch_start = (
            datetime.strptime(max_k[:10], "%Y-%m-%d").date() - timedelta(days=overlap)
        ).isoformat()

    rows = client.history_kline(
        code, fetch_start, today, period=period, extended_time=extended
    )
    # Raw bars need the split list to be served split-adjusted; a new split
    # must be known the day its first post-split bar lands. get_rehab costs no
    # history quota, and a failed read keeps the last good list.
    try:
        splits.refresh(client, [code], max_age_s=86_400)
    except Exception as exc:  # noqa: BLE001 - never block the candle fetch
        log.info("split refresh %s failed: %s", code, exc)
    synced = datetime.now(timezone.utc).isoformat()
    # Only the batch's newest bar carries the sync stamp: it is the only one that
    # can still be forming (drop_unsettled reads the last bar). Older bars are
    # final, and a blank stamp means final. A stamp on every row was 17% of the
    # price data (housekeeping.clear_old_stamps blanks the old ones).
    newest = max((str(r.get("time_key")) for r in rows if r.get("time_key")), default=None)
    # no_autoflush: merge() issues a SELECT per row, and an autoflush there would
    # write the pending merges mid-loop — many tiny write transactions that
    # collide with the background sync loops under WAL. Stage them all, then
    # commit ONCE, retrying the transient "database is locked" a reader-upgrade
    # can hit instantly (the busy_timeout doesn't cover that case).
    with session.no_autoflush:
        for r in rows:
            tk = r.get("time_key")
            if not tk:
                continue
            session.merge(
                Candle(
                    code=code,
                    period=store,
                    time_key=str(tk),
                    open=_f(r.get("open")),
                    high=_f(r.get("high")),
                    low=_f(r.get("low")),
                    close=_f(r.get("close")),
                    volume=_f(r.get("volume")),
                    turnover=_f(r.get("turnover")),
                    synced_at=synced if str(tk) == newest else None,
                )
            )
    with_write_retry(session.commit)
    # If this was a backfill and the earliest bar we now hold is still later than
    # the start we asked for, the source has no more history that far back — pin
    # the floor so later requests for the same (or an earlier) start are served
    # from cache instead of re-downloading a window that can never grow.
    if backfilling:
        earliest = min(
            (str(r["time_key"]) for r in rows if r.get("time_key")),
            default=min_k,
        )
        earliest_day = earliest[:10] if earliest else None
        if earliest_day and earliest_day > start:
            _history_floor[key] = earliest_day
    log.info(
        "kline cache [%s %s]: %d candles upserted (from %s)",
        code, store, len(rows), fetch_start,
    )
