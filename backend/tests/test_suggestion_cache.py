"""The Suggested Alerts cache: when it rebuilds, and what it never does.

The panel asked the server to build this shortlist on every page visit. Building
it is a watchlist sweep plus a quote on every followed stock - about a minute -
against a 20 s read timeout in the browser, so the panel showed "signal timed
out" while the server carried on working, and the poll then asked for all of it
again against a moomoo quota the whole app shares.

Three properties hold that fix together, and each has a test here:

  * deciding whether to rebuild must be CHEAP - DB only, never a moomoo call,
    or the check costs what the rebuild costs;
  * a rebuild fires when the INPUTS change (a new video note, a new fair-value
    import), not on a timer, with a time backstop only because the distances
    are priced against a live quote;
  * a failed rebuild must clear its in-flight marker, or the panel says
    "building" forever.
"""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import AlertSuggestionCache, StockValuation, VideoNote
from app.services import suggestion_cache as cache


@pytest.fixture()
def session(monkeypatch):
    engine = create_engine("sqlite://")  # in-memory
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:

        class _Maker:
            def __call__(self):
                return s

        # The service opens `with SessionLocal() as session: ...`, which calls
        # close() on exit - keep the in-memory session alive across calls.
        monkeypatch.setattr(cache, "SessionLocal", _Maker())
        monkeypatch.setattr(type(s), "close", lambda self: None)
        yield s


def add_note(session, video_id: str, published: str, updated: str):
    session.add(
        VideoNote(
            created_at=updated,
            updated_at=updated,
            video_id=video_id,
            url="https://example/" + video_id,
            title="t",
            published=published,
        )
    )
    session.commit()


def today(offset_days: int = 0) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=offset_days)).date().isoformat()


# --- the fingerprint ------------------------------------------------------


def test_the_fingerprint_is_database_only(session):
    """No client is passed in, and none is needed. This is checked on EVERY
    request; if it cost a moomoo call the cache would save nothing."""
    assert cache.fingerprint(session, 21)  # does not raise, needs no client


def test_a_new_video_note_changes_the_fingerprint(session):
    before = cache.fingerprint(session, 21)
    add_note(session, "abc", today(1), "2026-10-01T00:00:00")
    assert cache.fingerprint(session, 21) != before


def test_re_summarizing_a_video_changes_the_fingerprint(session):
    """Notes upsert by video_id, so a corrected summary doesn't add a row -
    the count is unchanged and only updated_at moves. If the fingerprint read
    the count alone, a fixed level would never reach the suggestions."""
    add_note(session, "abc", today(1), "2026-10-01T00:00:00")
    before = cache.fingerprint(session, 21)
    row = session.query(VideoNote).filter_by(video_id="abc").one()
    row.updated_at = "2026-10-01T09:30:00"
    session.commit()
    assert cache.fingerprint(session, 21) != before


def test_a_note_outside_the_window_does_not_change_it(session):
    """The shortlist only reads notes within `days`, so a note older than that
    must not trigger a rebuild that would produce the identical list."""
    add_note(session, "recent", today(1), "2026-10-01T00:00:00")
    before = cache.fingerprint(session, 21)
    add_note(session, "ancient", today(400), "2025-01-01T00:00:00")
    assert cache.fingerprint(session, 21) == before


def test_a_fair_value_import_changes_the_fingerprint(session):
    before = cache.fingerprint(session, 21)
    session.add(
        StockValuation(symbol="NVDA", code="US.NVDA", imported_at="2026-10-01T00:00:00")
    )
    session.commit()
    assert cache.fingerprint(session, 21) != before


def test_different_windows_are_different_entries(session):
    assert cache.fingerprint(session, 21) != cache.fingerprint(session, 60)


# --- staleness ------------------------------------------------------------


def iso(minutes_ago: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).isoformat()


def test_never_built_is_stale():
    assert cache._is_stale(None, "f", "f") is True


def test_changed_inputs_are_stale():
    assert cache._is_stale(iso(1), "old", "new") is True


def test_unchanged_inputs_are_not_rebuilt_just_because_time_passed():
    """The whole point: a day of page visits costs one rebuild, not one each."""
    assert cache._is_stale(iso(60), "f", "f") is False


def test_but_the_prices_do_age_out():
    """The levels don't move; the DISTANCE to them does, because it is measured
    against a live quote. So there is a time backstop even when nothing in the
    inputs changed."""
    past = cache.MAX_AGE.total_seconds() / 60 + 1
    assert cache._is_stale(iso(past), "f", "f") is True


def test_an_unreadable_timestamp_is_stale_not_a_crash():
    assert cache._is_stale("not a date", "f", "f") is True


# --- the in-flight guard --------------------------------------------------


def test_only_one_rebuild_of_a_window_at_a_time():
    """Two visitors landing on the page together must not both start a sweep
    of every followed stock - the moomoo quota is shared."""
    try:
        assert cache.claim(21) is True
        assert cache.claim(21) is False, "the second caller must not get it"
        assert cache.claim(60) is True, "a different window is a different job"
    finally:
        cache._running.discard(21)
        cache._running.discard(60)


# --- rebuild --------------------------------------------------------------


class StubClient:
    """Enough of the moomoo client for a rebuild, with no network anywhere."""

    def __init__(self, boom: str | None = None) -> None:
        self.boom = boom

    def price_reminders(self):
        if self.boom:
            raise RuntimeError(self.boom)
        return [{"code": "US.NVDA", "value": 100.0}]

    def watchlists(self):
        return []

    def snapshots(self, codes):
        return {c: 100.0 for c in codes}


def test_a_rebuild_stores_the_list_and_clears_the_marker(session):
    cache.rebuild(StubClient(), 21, "fp-1")
    row = session.get(AlertSuggestionCache, 21)
    assert row is not None
    assert row.fingerprint == "fp-1"
    assert row.generated_at is not None
    assert row.building_since is None, "a finished build must not look in-flight"
    assert row.error is None
    assert cache.claim(21) is True, "the job must be released"
    cache._running.discard(21)


def test_a_failed_rebuild_reports_itself_instead_of_building_forever(session):
    """It runs as a background task, so it has no caller to raise to. If it
    died silently the panel would sit on 'building' until a restart."""
    cache.rebuild(StubClient(boom="OpenD is gone"), 21, "fp-1")
    row = session.get(AlertSuggestionCache, 21)
    assert row.building_since is None
    assert row.error and "OpenD is gone" in row.error
    assert cache.claim(21) is True, "a failure must release the job too"
    cache._running.discard(21)


def test_the_snapshot_is_what_the_endpoint_answers_with(session):
    cache.rebuild(StubClient(), 21, cache.fingerprint(session, 21))
    state = cache.snapshot(session, 21)
    assert state["stale"] is False
    assert state["building"] is False
    assert state["generated_at"] is not None
    assert isinstance(state["items"], list)
    cache._running.discard(21)


def test_a_snapshot_before_the_first_build_asks_for_one(session):
    state = cache.snapshot(session, 99)
    assert state["items"] == []
    assert state["stale"] is True, "nothing stored yet - the page must kick a build off"
    assert state["building"] is False


# --- an added alert retires its suggestion ---------------------------------


def test_setting_an_alert_strikes_that_level_from_the_cache(session):
    """Without this, a level you just armed from the panel came back on the
    next visit and stayed until the cache aged out - offering an alert you
    already have. Struck in the DB rather than by a rebuild, which would cost a
    quote on every followed stock to remove one row."""
    import json

    session.add(
        AlertSuggestionCache(
            days=21,
            payload_json=json.dumps(
                [
                    {"code": "US.NVDA", "value": 120.0},
                    {"code": "US.NVDA", "value": 150.0},
                    {"code": "US.AMD", "value": 120.0},
                ]
            ),
        )
    )
    session.commit()
    # 119.80 is within CONFLUENCE of 120 - the same level, typed a hair off.
    assert cache.strike(session, "US.NVDA", 119.8) == 1
    left = json.loads(session.get(AlertSuggestionCache, 21).payload_json)
    assert {"code": "US.NVDA", "value": 150.0} in left, "a different level stays"
    assert {"code": "US.AMD", "value": 120.0} in left, "the same price on another stock stays"
    assert len(left) == 2


def test_striking_a_level_nobody_suggested_changes_nothing(session):
    assert cache.strike(session, "US.NVDA", 120.0) == 0
