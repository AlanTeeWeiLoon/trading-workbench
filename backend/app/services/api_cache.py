"""Restart-proof store behind MoomooClient._cached(..., persist=True).

The client's in-memory cache is emptied by every backend restart (and a dev
--reload restarts often), so slow-changing reads - analyst targets, sector /
industry, earnings history and calendars - were re-asked from moomoo, through
the 4 s history pacing, again and again. Values are pickled exactly as the SDK
wrapper returned them (no JSON round-trip, so no number or NaN changes), with an
absolute expiry; the client still decides each TTL. Expired rows are pruned on
write. Every call is soft: if SQLite is unavailable the client just behaves as
before (memory only).
"""
from __future__ import annotations

import logging
import pickle
import time
from typing import Any

log = logging.getLogger("api_cache")

_MISS = object()


def load(key: str) -> tuple[Any, float] | None:
    """(value, expires_at epoch) when a live row exists, else None."""
    try:
        from ..db.database import SessionLocal
        from ..db.models import ApiCacheEntry

        with SessionLocal() as s:
            row = s.get(ApiCacheEntry, key)
            if row is None or row.expires_at <= time.time():
                return None
            return pickle.loads(row.value), row.expires_at
    except Exception as exc:  # noqa: BLE001 - the cache must never break a read
        log.debug("api cache load %s failed: %s", key, exc)
        return None


def save(key: str, value: Any, expires_at: float) -> None:
    try:
        from sqlalchemy import delete

        from ..db.database import SessionLocal, with_write_retry
        from ..db.models import ApiCacheEntry

        blob = pickle.dumps(value)

        def go():
            with SessionLocal() as s:
                row = s.get(ApiCacheEntry, key)
                if row is None:
                    row = ApiCacheEntry(key=key)
                    s.add(row)
                row.value = blob
                row.expires_at = expires_at
                row.stored_at = time.time()
                # keep the table small: drop what expired more than a day ago
                s.execute(delete(ApiCacheEntry).where(ApiCacheEntry.expires_at < time.time() - 86_400))
                s.commit()

        with_write_retry(go)
    except Exception as exc:  # noqa: BLE001
        log.debug("api cache save %s failed: %s", key, exc)
