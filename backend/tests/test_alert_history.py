"""Dating alert fires from the reminder list's enable flag (moomoo gives no
fire timestamp). Pure SQLite."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import AlertState
from app.services import alert_history

T0 = datetime(2026, 10, 5, 14, 0, tzinfo=timezone.utc)


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


def _row(key="1763715912130575717", enable=True, freq="ONCE", code="US.AAPL"):
    return {"key": key, "code": code, "enable": enable, "reminder_freq": freq}


def test_once_reminder_turning_itself_off_is_a_fire(session):
    alert_history.observe(session, [_row(enable=True)], T0)
    alert_history.observe(session, [_row(enable=True)], T0 + timedelta(minutes=5))
    alert_history.observe(session, [_row(enable=False)], T0 + timedelta(minutes=10))
    fires = alert_history.fired(session)
    at, after = fires["1763715912130575717"]
    assert at == (T0 + timedelta(minutes=10)).isoformat()
    assert after == (T0 + timedelta(minutes=5)).isoformat()  # last seen still armed


def test_already_off_when_first_seen_gets_no_date(session):
    alert_history.observe(session, [_row(enable=False)], T0)
    alert_history.observe(session, [_row(enable=False)], T0 + timedelta(minutes=5))
    assert alert_history.fired(session) == {}


def test_pausing_from_the_app_is_not_a_fire(session):
    alert_history.observe(session, [_row(enable=True)], T0)
    alert_history.mark_app_toggle(session, "1763715912130575717", "US.AAPL", False)
    alert_history.observe(session, [_row(enable=False)], T0 + timedelta(minutes=5))
    assert alert_history.fired(session) == {}
    # re-armed from the app, then it really fires
    alert_history.mark_app_toggle(session, "1763715912130575717", "US.AAPL", True)
    alert_history.observe(session, [_row(enable=True)], T0 + timedelta(minutes=10))
    alert_history.observe(session, [_row(enable=False)], T0 + timedelta(minutes=15))
    assert "1763715912130575717" in alert_history.fired(session)


def test_repeating_reminders_are_never_dated(session):
    # ALWAYS / ONCE_A_DAY stay enabled when they trigger; a flip is a pause.
    alert_history.observe(session, [_row(enable=True, freq="ALWAYS")], T0)
    alert_history.observe(session, [_row(enable=False, freq="ALWAYS")], T0 + timedelta(minutes=5))
    assert alert_history.fired(session) == {}


def test_empty_read_is_ignored_and_deleted_reminders_are_forgotten(session):
    alert_history.observe(session, [_row(key="A" * 19), _row(key="B" * 19)], T0)
    alert_history.observe(session, [], T0 + timedelta(days=40))  # failed read: no-op
    assert session.query(AlertState).count() == 2
    alert_history.observe(session, [_row(key="A" * 19)], T0 + timedelta(days=40))
    assert [s.key for s in session.query(AlertState).all()] == ["A" * 19]
