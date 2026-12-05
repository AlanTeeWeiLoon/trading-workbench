"""Which strategies are switched ON — the one place every module asks.

The three Bounce variants (Aggressive, Basic, the strict Bounce Strategy) read
as noise when all of them fire on the same ticker, so only ONE may be on at a
time (or none). Default: Bounce Aggressive, the measured best of the three.

Every scan, tracker, display and board that loops over strategies filters
through `is_on` / `only_on`, so turning a variant off removes it everywhere
(Signals, Signal Summary, Activity, Daily Review, chart markers, Strategies,
Backtest picker, scorecards) without touching each detector. Historical rows
stay in the database; they're just not shown while the strategy is off.

Non-Bounce strategies are always on (no switch yet). To add a switch for
another family, give it its own key + default here and use the same helpers.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Iterable

from sqlalchemy.orm import Session

from ..db.database import SessionLocal, with_write_retry
from ..db.models import AppSetting

# Display order = the toggle order in the UI. Labels match lib/strategyToggle.ts.
BOUNCE_FAMILY: tuple[str, ...] = ("bounce_aggressive", "bounce_basic", "bounce")
BOUNCE_LABEL = {
    "bounce_aggressive": "Bounce Aggressive",
    "bounce_basic": "Bounce Basic",
    "bounce": "Bounce Strategy",
}
DEFAULT_BOUNCE = "bounce_aggressive"
KEY = "strategies.bounce_active"  # app_settings: a BOUNCE_FAMILY id, or "" = all off
OFF = ""


def _read(s: Session) -> str | None:
    try:
        row = s.get(AppSetting, KEY)
    except Exception:  # noqa: BLE001 - a missing table (fresh test DB) = the default
        return DEFAULT_BOUNCE
    if row is None:
        return DEFAULT_BOUNCE
    v = (row.value or "").strip().strip('"')
    return v if v in BOUNCE_FAMILY else None


def active_bounce(session: Session | None = None) -> str | None:
    """The one Bounce variant that's on, or None when all are off."""
    if session is not None:
        return _read(session)
    with SessionLocal() as s:
        return _read(s)


def is_on(strategy_id: str | None, session: Session | None = None, active: str | None | bool = False) -> bool:
    """Whether `strategy_id` is switched on. Pass `active` (from one
    `active_bounce()` call) when checking many ids in a loop."""
    if strategy_id not in BOUNCE_FAMILY:
        return True
    cur = active_bounce(session) if active is False else active
    return strategy_id == cur


def only_on(ids: Iterable[str], session: Session | None = None) -> list[str]:
    """`ids` minus the switched-off ones, order kept."""
    cur = active_bounce(session)
    return [i for i in ids if is_on(i, active=cur)]


def off_ids(session: Session | None = None) -> set[str]:
    """The switched-off strategy ids (for SQL `not in` filters)."""
    cur = active_bounce(session)
    return {i for i in BOUNCE_FAMILY if i != cur}


def set_active_bounce(strategy_id: str | None) -> str | None:
    """Turn one Bounce variant on (the others go off), or None = all off."""
    if strategy_id is not None and strategy_id not in BOUNCE_FAMILY:
        raise ValueError(f"not a Bounce strategy: {strategy_id}")
    value = strategy_id or OFF

    def go():
        with SessionLocal() as s:
            row = s.get(AppSetting, KEY)
            now = datetime.now(timezone.utc).isoformat()
            if row is None:
                s.add(AppSetting(key=KEY, value=value, updated_at=now))
            else:
                row.value, row.updated_at = value, now
            s.commit()

    with_write_retry(go)
    return strategy_id


def state(session: Session | None = None) -> dict:
    cur = active_bounce(session)
    return {
        "bounce_active": cur,
        "bounce": [{"id": i, "label": BOUNCE_LABEL[i], "on": i == cur} for i in BOUNCE_FAMILY],
    }
