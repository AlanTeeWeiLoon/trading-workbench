"""Persistent cache for the stock page's Financials chart.

Financial statements change once a quarter, but the moomoo client only kept them
in memory for 6 h, and every backend restart emptied that, so the panel paid 3
paced history calls (about 12 s) again. Now each ticker x basis is stored in
SQLite (`financial_snapshots`, one row overwritten in place) with a refresh rule:

  * normally re-fetch weekly;
  * in the week after an earnings report, re-check every 12 h (moomoo publishes
    the new statements a day or two after the report);
  * a ticker with no statements (an ETF) is re-checked daily.

A stale copy is still served at once and refreshed in a background thread
(stale-while-revalidate); only a ticker never seen before waits for moomoo.
Network calls never run inside a DB session (the lock lesson).
"""
from __future__ import annotations

import json
import logging
import threading
from datetime import date, datetime, timedelta

from sqlalchemy import func, select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import EarningsEstimate, EarningsResult, FinancialSnapshot
from ..moomoo_client import MoomooClient
from .fundamentals_service import drop_bad_periods, financial_series

log = logging.getLogger("financials_cache")

WEEK = timedelta(days=7)
AFTER_REPORT = timedelta(days=7)  # the window after a report that is re-checked often
AFTER_REPORT_TTL = timedelta(hours=12)
EMPTY_TTL = timedelta(days=1)

_lock = threading.Lock()
_running: set[tuple[str, str]] = set()


def is_fresh(fetched_at: datetime, now: datetime, last_report: date | None, empty: bool) -> bool:
    """The refresh rule (see the module doc)."""
    age = now - fetched_at
    if empty:
        return age < EMPTY_TTL
    if last_report is not None and fetched_at.date() <= last_report + AFTER_REPORT:
        # Fetched before the report or in the week after it: the new quarter may
        # not be in yet, so look again twice a day until a week has passed.
        return age < AFTER_REPORT_TTL
    return age < WEEK


def _last_report(session, code: str, today: date) -> date | None:
    """The newest earnings report on or before today that the app knows of."""
    iso = today.isoformat()
    a = session.scalar(
        select(func.max(EarningsResult.report_date)).where(EarningsResult.code == code, EarningsResult.report_date <= iso)
    )
    b = session.scalar(
        select(func.max(EarningsEstimate.report_date)).where(
            EarningsEstimate.code == code, EarningsEstimate.report_date <= iso
        )
    )
    best = max(d for d in (a, b, "") if d is not None)
    return date.fromisoformat(best) if best else None


def _store(code: str, basis: str, payload: dict) -> str:
    stamp = datetime.now().isoformat(timespec="seconds")

    def go():
        with SessionLocal() as s:
            row = s.get(FinancialSnapshot, (code, basis))
            if row is None:
                row = FinancialSnapshot(code=code, basis=basis)
                s.add(row)
            row.payload = json.dumps(payload)
            row.fetched_at = stamp
            s.commit()

    with_write_retry(go)
    return stamp


def _refresh_bg(client: MoomooClient, code: str, basis: str) -> bool:
    key = (code, basis)
    with _lock:
        if key in _running:
            return True
        _running.add(key)

    def run():
        try:
            data = financial_series(client, code, basis)
            # A failed fetch comes back empty: keep the copy we have rather than
            # overwrite good statements with nothing.
            if data.get("periods"):
                _store(code, basis, data)
        except Exception:  # noqa: BLE001 - a background refresh must not crash the app
            log.exception("financials refresh %s %s failed", code, basis)
        finally:
            with _lock:
                _running.discard(key)

    threading.Thread(target=run, name=f"financials-{code}-{basis}", daemon=True).start()
    return True


def stored(code: str, basis: str) -> dict | None:
    """The saved series for one ticker x basis, or None - never asks moomoo."""
    with SessionLocal() as s:
        row = s.get(FinancialSnapshot, (code, basis))
        return drop_bad_periods(json.loads(row.payload)) if row else None


def get(client: MoomooClient, code: str, basis: str, now: datetime | None = None) -> dict:
    """The chart's series for one ticker x basis, from SQLite when it can be."""
    now = now or datetime.now()
    with SessionLocal() as s:
        row = s.get(FinancialSnapshot, (code, basis))
        cached = (drop_bad_periods(json.loads(row.payload)), datetime.fromisoformat(row.fetched_at)) if row else None
        last = _last_report(s, code, now.date()) if row else None
    if cached:
        data, fetched = cached
        fresh = is_fresh(fetched, now, last, empty=not data.get("periods"))
        refreshing = False if fresh else _refresh_bg(client, code, basis)
        return {**data, "fetched_at": fetched.isoformat(timespec="seconds"), "refreshing": refreshing}
    # Never seen: this one visit waits for moomoo.
    data = financial_series(client, code, basis)
    stamp = _store(code, basis, data)
    return {**data, "fetched_at": stamp, "refreshing": False}
