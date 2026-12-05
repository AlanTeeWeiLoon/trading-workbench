"""Pull order history from OpenD into the SQLite cache, per account.

Fills are derived from filled orders (dealt_qty / dealt_avg_price): the paper
env exposes no deal records at all, and using the same source for the live
account keeps paper vs real analysis comparable.

Concurrency: a single global lock serializes ALL syncs (both accounts) — the
SDK throttle in MoomooClient.history_orders serializes the requests anyway,
and one writer at a time keeps SQLite happy. A caller that waited on the lock
re-checks staleness and returns immediately if another request already synced.

Backfill: if LEDGER_LOOKBACK_DAYS is raised, the recorded window start no
longer covers the configured range and the next sync refetches the full
range automatically.
"""
from __future__ import annotations

import logging
import threading
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..db.models import CachedOrder, SyncState
from ..moomoo_client import MoomooError

log = logging.getLogger("sync")

STALE_AFTER = timedelta(minutes=10)
WINDOW = timedelta(days=30)
OVERLAP = timedelta(days=7)  # re-fetch recent days to catch status changes
TIME_FMT = "%Y-%m-%d %H:%M:%S"
# If a window comes back this full, the API may have capped the response —
# split the window and re-fetch so no order is silently dropped.
MAX_WINDOW_ROWS = 500

_SYNC_LOCK = threading.Lock()


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _f(v) -> float | None:
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


def _s(v) -> str | None:
    t = str(v or "").strip()
    return None if not t or t.upper() in ("N/A", "NONE", "NAN") else t


def sync_orders(
    client, session: Session, account: str, *, force: bool = False, since: datetime | None = None
) -> None:
    """`since` re-reads every window from that date (a one-off refill, e.g.
    after the archive gained a column) instead of the usual recent overlap."""
    with _SYNC_LOCK:
        _sync_orders_locked(client, session, account, force=force or since is not None, since=since)


FEE_CHUNK = 100  # order ids per order_fee_query call


def sync_fees(client, session: Session) -> None:
    """Fetch total fees for filled REAL orders that don't have one yet.

    Paper orders never get fees (the env exposes none). Runs off the
    request path (background loop); a failed chunk just retries next loop.
    """
    with _SYNC_LOCK:
        rows = (
            session.execute(
                select(CachedOrder).where(
                    CachedOrder.account == "real",
                    CachedOrder.dealt_qty.is_not(None),
                    CachedOrder.dealt_qty > 0,
                    CachedOrder.fee.is_(None),
                )
            )
            .scalars()
            .all()
        )
        if not rows:
            return
        by_id = {r.order_id: r for r in rows}
        ids = list(by_id)
        done = 0
        for i in range(0, len(ids), FEE_CHUNK):
            chunk = ids[i : i + FEE_CHUNK]
            try:
                fees = client.order_fees(chunk)
            except MoomooError as exc:
                log.warning("fee sync: chunk failed (%s) — retrying next loop", exc)
                break
            fee_map: dict[str, float] = {}
            for f in fees:
                amt = _f(f.get("fee_amount"))
                if amt is not None:
                    fee_map[str(f.get("order_id"))] = amt
            for oid in chunk:
                # 0.0 marks "looked up, nothing charged" so it isn't refetched
                by_id[oid].fee = fee_map.get(oid, 0.0)
            session.commit()
            done += len(chunk)
        if done:
            log.info("fee sync: fees stored for %d real orders", done)


def _fetch_window(
    client, account: str, w_start: datetime, w_end: datetime, depth: int = 0
) -> list[dict]:
    rows = client.history_orders(
        account, w_start.strftime(TIME_FMT), w_end.strftime(TIME_FMT)
    )
    if (
        len(rows) >= MAX_WINDOW_ROWS
        and (w_end - w_start) > timedelta(days=1)
        and depth < 6
    ):
        mid = w_start + (w_end - w_start) / 2
        log.info(
            "ledger sync [%s]: window %s..%s returned %d rows — splitting",
            account, w_start.date(), w_end.date(), len(rows),
        )
        return _fetch_window(client, account, w_start, mid, depth + 1) + _fetch_window(
            client, account, mid, w_end, depth + 1
        )
    return rows


def _sync_orders_locked(
    client, session: Session, account: str, *, force: bool, since: datetime | None = None
) -> None:
    state = session.get(SyncState, account)
    if state is None:
        state = SyncState(account=account)
        session.add(state)

    now = _utcnow()
    desired_start = now - timedelta(days=settings.ledger_lookback_days)
    recorded_start = (
        datetime.fromisoformat(state.window_start_utc)
        if state.window_start_utc
        else None
    )
    # Lookback was extended past what the cache covers → refetch everything.
    needs_backfill = (
        recorded_start is not None
        and desired_start < recorded_start - timedelta(days=1)
    )

    if state.last_sync_utc and not force and not needs_backfill:
        last = datetime.fromisoformat(state.last_sync_utc)
        if now - last < STALE_AFTER:
            return

    if needs_backfill or not state.last_sync_utc:
        start = desired_start
    else:
        start = datetime.fromisoformat(state.last_sync_utc) - OVERLAP
    if since is not None:
        start = since if since.tzinfo else since.replace(tzinfo=timezone.utc)

    # Fetch window-by-window, committing progress after each one. A failing
    # window (e.g. the paper env rejecting far-past ranges) is skipped, not
    # fatal — the cache keeps everything ever fetched, so old rows survive
    # regardless of what today's sync can reach.
    fetched = 0
    total_windows = 0
    ok_windows = 0
    last_error: str | None = None
    w_start = start
    while w_start < now:
        w_end = min(w_start + WINDOW, now)
        total_windows += 1
        try:
            rows = _fetch_window(client, account, w_start, w_end)
        except MoomooError as exc:
            last_error = str(exc)
            log.warning(
                "ledger sync [%s]: window %s..%s failed: %s",
                account, w_start.date(), w_end.date(), exc,
            )
            w_start = w_end
            continue
        ok_windows += 1
        for r in rows:
            session.merge(
                CachedOrder(
                    order_id=str(r.get("order_id")),
                    account=account,
                    code=r.get("code") or "",
                    stock_name=r.get("stock_name"),
                    trd_side=str(r.get("trd_side") or ""),
                    order_type=str(r.get("order_type") or ""),
                    order_status=str(r.get("order_status") or ""),
                    qty=_f(r.get("qty")),
                    price=_f(r.get("price")),
                    dealt_qty=_f(r.get("dealt_qty")),
                    dealt_avg_price=_f(r.get("dealt_avg_price")),
                    create_time=r.get("create_time"),
                    updated_time=r.get("updated_time"),
                    synced_at=now.isoformat(),
                    aux_price=_f(r.get("aux_price")),
                    trail_type=_s(r.get("trail_type")),
                    trail_value=_f(r.get("trail_value")),
                )
            )
        session.commit()  # keep this window even if a later one fails
        fetched += len(rows)
        w_start = w_end

    if total_windows and ok_windows == 0:
        session.rollback()
        raise MoomooError(last_error or "no sync window succeeded")

    state.last_sync_utc = now.isoformat()
    if needs_backfill or recorded_start is None or start < recorded_start:
        state.window_start_utc = start.isoformat()
    session.commit()
    log.info(
        "ledger sync [%s]: %d order rows upserted, %d/%d windows ok (since %s%s)",
        account,
        fetched,
        ok_windows,
        total_windows,
        start.date(),
        ", backfill" if needs_backfill else "",
    )
