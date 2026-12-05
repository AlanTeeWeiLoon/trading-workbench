"""When a price alert fired.

moomoo's reminder list says whether each reminder is enabled, never when it
triggered - so 150-odd spent ONCE reminders sat under "Paused" with no way to
tell last week's trigger from one switched off in March. A ONCE reminder turns
itself off when it fires, so the fix is to watch for that flip: remember each
key's last-seen state (db.models.AlertState) and stamp the moment an armed
ONCE reminder is first seen disabled. The dashboard's own DISABLE is marked
beforehand (`mark_app_toggle`) so pausing from the app never reads as a fire.

Pure SQLite. Callers fetch the reminder list FIRST and only then open the
session - never a DB transaction held across the moomoo round-trip (see
live-scans lock fix).
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..db.models import AlertState

# A key unseen this long is a deleted reminder; its row goes.
FORGET_AFTER = timedelta(days=30)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def observe(session: Session, rows: list[dict], now: datetime | None = None) -> None:
    """Fold one reminder-list read into the stored states, stamping fires.

    An empty list is ignored outright: it is far more likely a failed read than
    every reminder deleted at once, and treating it as data would leave no
    "armed" baseline to detect the next fire against."""
    if not rows:
        return
    now = now or _now()
    stamp = now.isoformat()
    states = {s.key: s for s in session.scalars(select(AlertState)).all()}
    for r in rows:
        key = str(r.get("key") or "")
        code = str(r.get("code") or "")
        if not key or not code:
            continue
        raw = r.get("enable")
        enabled = bool(raw) if raw is not None else None
        freq = str(r.get("reminder_freq") or "").upper() or None
        rtype = str(r.get("reminder_type") or "").upper() or None
        try:
            value = float(r["value"]) if r.get("value") not in (None, "") else None
        except (TypeError, ValueError):
            value = None
        note = str(r.get("note") or "").strip() or None
        st = states.get(key)
        if st is None:
            # First sight: a baseline only. A reminder already disabled now
            # fired (or was paused) at some unknown time - no date is better
            # than a wrong one.
            st = AlertState(
                key=key, code=code, freq=freq, enabled=enabled, disabled_by_app=False,
                first_seen_at=stamp, last_seen_at=stamp,
                enabled_seen_at=stamp if enabled else None,
                reminder_type=rtype, value=value, note=note,
            )
            session.add(st)
            states[key] = st
            continue
        if st.enabled and enabled is False and freq == "ONCE" and not st.disabled_by_app:
            st.fired_at = stamp
            st.fired_after = st.enabled_seen_at
        if enabled:
            st.enabled_seen_at = stamp
            st.disabled_by_app = False
        st.enabled = enabled
        st.freq = freq
        st.reminder_type, st.value, st.note = rtype, value, note
        st.code = code
        st.last_seen_at = stamp
    session.execute(
        delete(AlertState).where(AlertState.last_seen_at < (now - FORGET_AFTER).isoformat())
    )
    session.commit()


def mark_app_toggle(session: Session, key: str, code: str, enabled: bool) -> None:
    """The dashboard is about to enable / disable this reminder itself, so the
    next observed flip is the user's doing, not a trigger."""
    st = session.get(AlertState, str(key))
    if st is None:
        return  # never observed: there is no "armed" baseline to misread
    st.disabled_by_app = not enabled
    session.commit()


def fired(session: Session) -> dict[str, tuple[str, str | None]]:
    """key -> (fired_at, fired_after) for every reminder with a recorded fire."""
    return {
        s.key: (s.fired_at, s.fired_after)
        for s in session.scalars(select(AlertState).where(AlertState.fired_at.is_not(None))).all()
    }
