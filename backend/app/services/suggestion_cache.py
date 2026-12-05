"""The Suggested Alerts shortlist, computed once and kept.

Building it is expensive in a way the page could not absorb: a reminder sweep,
a watchlist sweep (a ~40 s multi-call), and a quote on every followed stock.
That is about a minute on a cold cache against a 20 s read timeout in the
browser, so the panel showed "signal timed out" while the server went on
working — and the ten-minute poll then asked for the whole thing again, against
a moomoo quota every other module shares. The page was paying full price for a
list that had not changed.

Because it mostly has not. The levels come from two places that change on the
user's own cadence: the day's video notes, and the weekly fair-value import. So
the cache is keyed on a FINGERPRINT of exactly those inputs — rebuild when the
levels actually change, not on a timer — with a time backstop only because the
DISTANCES are priced against a live quote and do drift between rebuilds.

The rebuild runs in the background and never holds a session across the network
calls: the in-flight marker is written and committed first, the moomoo work
happens with nothing open, and the result lands in a second short transaction.
Holding a lock or an open write transaction across a fetch is the bug that has
bitten this app twice (the kline global lock, the source_calls write txn), and
its tell is always the same — reads fine, writes time out.
"""

from __future__ import annotations

import json
import logging
import threading
from dataclasses import asdict
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.database import SessionLocal
from ..db.models import AlertSuggestionCache, StockValuation, VideoNote
from ..moomoo_client import MoomooError
from . import alert_suggestions

log = logging.getLogger("suggestions")

# Even an unchanged set of levels is re-priced this often, because the distance
# to each one is measured against a live quote. Long enough that a day of page
# visits costs one rebuild rather than one per visit.
MAX_AGE = timedelta(hours=4)

# Never two rebuilds of the same window at once. In-process is sufficient: the
# backend refuses to start a second instance (one shared moomoo login).
_running: set[int] = set()
_lock = threading.Lock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def fingerprint(session: Session, days: int) -> str:
    """The inputs the shortlist is built from, as a short string.

    Checked on EVERY request, so it is deliberately DB-only: if deciding
    whether a refresh is needed cost a moomoo call, it would cost what the
    refresh costs and the cache would be pointless.
    """
    since = (date.today() - timedelta(days=days)).isoformat()
    newest, count = session.execute(
        select(
            func.max(func.coalesce(VideoNote.updated_at, VideoNote.created_at)),
            func.count(),
        ).where(VideoNote.published >= since)
    ).one()
    imported = session.execute(select(func.max(StockValuation.imported_at))).scalar()
    return f"{days}|{newest or '-'}|{count}|{imported or '-'}"


def snapshot(session: Session, days: int) -> dict:
    """Everything the endpoint needs, read inside one short session."""
    row = session.get(AlertSuggestionCache, days)
    want = fingerprint(session, days)
    if row is None:
        return {
            "items": [],
            "generated_at": None,
            "error": None,
            "building": False,
            "stale": True,
            "want": want,
        }
    try:
        items = json.loads(row.payload_json or "[]")
    except ValueError:
        items = []
    return {
        "items": items,
        "generated_at": row.generated_at,
        "error": row.error,
        "building": row.building_since is not None,
        "stale": _is_stale(row.generated_at, row.fingerprint, want),
        "want": want,
    }


def _is_stale(generated_at: str | None, had: str | None, want: str) -> bool:
    if not generated_at:
        return True
    if had != want:
        return True
    try:
        age = datetime.now(timezone.utc) - datetime.fromisoformat(generated_at)
    except ValueError:
        return True
    return age > MAX_AGE


def claim(days: int) -> bool:
    """True if this caller now owns the rebuild for `days`."""
    with _lock:
        if days in _running:
            return False
        _running.add(days)
        return True


def strike(session: Session, code: str, value: float) -> int:
    """Drop a level that just got an alert from every cached window.

    DB only. The alternative - a rebuild - would cost a quote on every followed
    stock to remove one row; leaving it would offer a level you already set
    until the cache next aged out. "The same level" uses the build's own
    CONFLUENCE ratio, so an alert at 119.80 retires a suggestion of 120.
    Returns how many suggestions were removed.
    """
    removed = 0
    for row in session.query(AlertSuggestionCache).all():
        try:
            items = json.loads(row.payload_json or "[]")
        except ValueError:
            continue
        keep = [
            it
            for it in items
            if not (
                it.get("code") == code
                and it.get("value")
                and abs(float(it["value"]) - value) / float(it["value"])
                <= alert_suggestions.CONFLUENCE
            )
        ]
        if len(keep) != len(items):
            removed += len(items) - len(keep)
            row.payload_json = json.dumps(keep)
    if removed:
        session.commit()
    return removed


def _write(days: int, **fields) -> None:
    """One short transaction. Never called with a network call in flight."""
    with SessionLocal() as session:
        row = session.get(AlertSuggestionCache, days)
        if row is None:
            row = AlertSuggestionCache(days=days)
            session.add(row)
        for k, v in fields.items():
            setattr(row, k, v)
        session.commit()


def followed(client) -> tuple[set[str], set[tuple[str, float]]]:
    """Stocks the user already follows, and the levels already covered.

    Scoped to alerts + watchlists on purpose: suggesting levels across the whole
    S&P 500 would be a screener, not a suggestion, and it would spend a quote on
    every one of them.
    """
    codes: set[str] = set()
    existing: set[tuple[str, float]] = set()
    try:
        for r in client.price_reminders():
            code = str(r.get("code") or "")
            if not code:
                continue
            codes.add(code)
            try:
                value = float(r.get("value"))
            except (TypeError, ValueError):
                value = 0.0
            if value > 0:
                existing.add((code, value))
    except MoomooError as exc:
        log.warning("suggestions: reminders unavailable (%s)", exc)
    # Watchlists widen this to stocks you follow but have NO alert on yet, which
    # is the most useful half. A failure here only narrows the shortlist, so it
    # is logged rather than raised.
    try:
        for group in client.watchlists():
            for item in group.get("items", []) or []:
                code = item.get("code") if isinstance(item, dict) else getattr(item, "code", None)
                if code:
                    codes.add(str(code))
    except (MoomooError, AttributeError, TypeError) as exc:
        log.warning("suggestions: watchlists unavailable (%s)", exc)
    return codes, existing


def rebuild(client, days: int, want: str) -> None:
    """The expensive half, run as a background task.

    Swallows its exceptions on purpose — it has no caller to raise to, and a
    background task that dies silently would leave the panel building forever.
    The failure is stored and shown on the card instead.
    """
    try:
        _write(days, building_since=_now())
        codes, existing = followed(client)
        quotes: dict[str, float] = {}
        if codes:
            quotes = {c: p for c, p in client.snapshots(sorted(codes)).items() if p}
        since = (date.today() - timedelta(days=days)).isoformat()
        with SessionLocal() as session:
            rows = alert_suggestions.build(session, quotes, since=since, existing=existing)
        payload = json.dumps([asdict(r) for r in rows])
        _write(
            days,
            payload_json=payload,
            fingerprint=want,
            generated_at=_now(),
            building_since=None,
            error=None,
        )
        log.info("suggestions rebuilt: %d levels over %d stocks", len(rows), len(quotes))
    except Exception as exc:  # noqa: BLE001 - see the docstring
        log.warning("suggestions rebuild failed: %s", exc)
        _write(days, building_since=None, error=str(exc)[:400])
    finally:
        with _lock:
            _running.discard(days)
