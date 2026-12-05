"""Daily Review tasks — derivation and ack semantics (pure SQLite, no moomoo)."""
import json
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import (
    CachedOrder,
    NewsItem,
    NewsletterNote,
    PushedTask,
    TaskAck,
    TradeChance,
    VideoNote,
)
from app.routers import tasks as tasks_router
from app.services.tasks_service import ack_stamp, build_tasks

NOW = datetime.now(timezone.utc)


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")  # in-memory
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


def workdays_ago(n: int) -> date:
    """A date `n` working days before today."""
    d = date.today()
    while n > 0:
        d -= timedelta(days=1)
        if d.weekday() < 5:
            n -= 1
    return d


def keys(session):
    return {t.key: t for t in build_tasks(session).tasks}


def test_fresh_news_makes_a_daily_task(session):
    session.add(
        NewsItem(fetched_at=NOW.isoformat(), title="t", link="l", sentiment="neutral")
    )
    session.commit()
    t = keys(session)[f"news:{date.today().isoformat()}"]
    assert t.category == "news" and not t.done

    # stale news (3 days old) -> no task
    session.query(NewsItem).delete()
    session.add(
        NewsItem(
            fetched_at=(NOW - timedelta(days=3)).isoformat(),
            title="t2",
            link="l2",
            sentiment="neutral",
        )
    )
    session.commit()
    assert not [k for k in keys(session) if k.startswith("news:")]


def test_ack_today_shows_done_ack_yesterday_hides(session):
    session.add(
        NewsItem(fetched_at=NOW.isoformat(), title="t", link="l", sentiment="neutral")
    )
    key = f"news:{date.today().isoformat()}"
    session.add(TaskAck(key=key, completed_at=ack_stamp()))
    session.commit()
    assert keys(session)[key].done

    session.get(TaskAck, key).completed_at = (
        datetime.now() - timedelta(days=1)
    ).isoformat()
    session.commit()
    assert key not in keys(session)


def test_ack_uses_the_same_clock_as_the_task_key(session):
    """Regression: task keys come from date.today() (local) while acks used to
    be stamped in UTC. Every day between local and UTC midnight — 00:00–08:00
    in Singapore — a just-completed task read as 'acked yesterday' and vanished
    instead of showing as done."""
    session.add(
        NewsItem(fetched_at=NOW.isoformat(), title="t", link="l", sentiment="neutral")
    )
    session.commit()
    key = f"news:{date.today().isoformat()}"
    # Exactly what the router writes on a completion.
    session.add(TaskAck(key=key, completed_at=ack_stamp()))
    session.commit()
    task = keys(session).get(key)
    assert task is not None, "a task completed now must stay visible today"
    assert task.done


def test_video_new_becomes_video_sum_when_summarized(session):
    v = VideoNote(
        created_at=NOW.isoformat(),
        video_id="abc",
        url="u",
        title="T",
        channel="Chan",
    )
    session.add(v)
    session.commit()
    k = keys(session)
    assert "video-new:abc" in k and "video-sum:abc" not in k

    v.summary = "done"
    v.updated_at = NOW.isoformat()
    session.commit()
    k = keys(session)
    assert "video-new:abc" not in k and "video-sum:abc" in k

    # old summaries age out of the review list
    v.updated_at = (NOW - timedelta(days=10)).isoformat()
    v.created_at = v.updated_at
    session.commit()
    assert "video-sum:abc" not in keys(session)


def test_newsletter_makes_a_review_task_that_ages_out(session):
    n = NewsletterNote(
        created_at=NOW.isoformat(),
        updated_at=NOW.isoformat(),
        source="Course Author QMI",
        period="2026-07",
        title="Rotation into Anti-Bubble sectors",
    )
    session.add(n)
    session.commit()
    k = keys(session)
    assert f"newsletter-review:{n.id}" in k
    assert k[f"newsletter-review:{n.id}"].category == "insight"

    # a monthly source gets a longer review window than a daily video (5d)
    n.updated_at = (NOW - timedelta(days=7)).isoformat()
    session.commit()
    assert f"newsletter-review:{n.id}" in keys(session)

    # but it does age out eventually
    n.updated_at = (NOW - timedelta(days=11)).isoformat()
    session.commit()
    assert f"newsletter-review:{n.id}" not in keys(session)


def _chance(**over) -> TradeChance:
    base = dict(
        created_at=NOW.isoformat(),
        strategy_id="bullish_force_strike",
        code="US.TEST",
        timeframe="DAY",
        status="TRIGGERED",
        dismissed=False,
        last_checked=date.today().isoformat(),
    )
    base.update(over)
    return TradeChance(**base)


def test_stale_triggered_signal_nags_and_rescopes_daily(session):
    old = workdays_ago(4)
    session.add(
        _chance(
            created_at=f"{old.isoformat()}T00:00:00+00:00",
            state_json=json.dumps({"match": {"exe_date": old.isoformat()}}),
        )
    )
    session.commit()
    key = f"chance-decide:1:{date.today().isoformat()}"
    assert keys(session)[key].category == "signals"
    # opens the Signals page on that one setup
    assert keys(session)[key].href == "#/signals/US.TEST/bullish_force_strike-DAY"

    # fresh trigger (yesterday-ish) -> no nag
    session.query(TradeChance).delete()
    session.add(_chance(created_at=NOW.isoformat()))
    session.commit()
    assert not [k for k in keys(session) if k.startswith("chance-decide:")]


def test_actionable_age_counts_from_tracking_start_not_old_exe(session):
    # EXE bar long ago, but the user only started tracking it today.
    session.add(
        _chance(
            state_json=json.dumps(
                {"match": {"exe_date": workdays_ago(20).isoformat()}}
            )
        )
    )
    session.commit()
    assert not [k for k in keys(session) if k.startswith("chance-decide:")]


def test_unverified_setups_make_verify_task(session):
    session.add(_chance(status="WATCHING", last_checked="2000-01-01"))
    session.commit()
    assert f"signals-verify:{date.today().isoformat()}" in keys(session)

    # dismissed rows don't count
    session.query(TradeChance).delete()
    session.add(_chance(status="WATCHING", last_checked="2000-01-01", dismissed=True))
    session.commit()
    assert not [k for k in keys(session) if k.startswith("signals-verify:")]


def test_stale_open_paper_order(session):
    old = workdays_ago(3)
    session.add(
        CachedOrder(
            order_id="o1",
            account="paper",
            code="US.NVDA",
            trd_side="BUY",
            order_status="SUBMITTED",
            qty=10,
            price=5.0,
            create_time=f"{old.isoformat()} 10:00:00",
        )
    )
    # filled + real-account rows never nag
    session.add(
        CachedOrder(
            order_id="o2",
            account="paper",
            code="US.AMD",
            trd_side="BUY",
            order_status="FILLED_ALL",
            create_time=f"{old.isoformat()} 10:00:00",
        )
    )
    session.add(
        CachedOrder(
            order_id="o3",
            account="real",
            code="US.TSLA",
            trd_side="BUY",
            order_status="SUBMITTED",
            create_time=f"{old.isoformat()} 10:00:00",
        )
    )
    session.commit()
    order_keys = [k for k in keys(session) if k.startswith("order-stale:")]
    assert order_keys == [f"order-stale:o1:{date.today().isoformat()}"]


def test_push_replaces_and_reopens(session, monkeypatch):
    class _Maker:
        def __call__(self):
            return session

    # Route the router's SessionLocal at our in-memory session. The session is
    # shared, so stop the router from closing it between calls.
    monkeypatch.setattr(tasks_router, "SessionLocal", _Maker())
    monkeypatch.setattr(type(session), "close", lambda self: None)

    from app.schemas import TaskComplete, TaskPush

    resp = tasks_router.push(
        TaskPush(key="backtest:bounce", category="backtest", title="Review run")
    )
    assert any(t.key == "backtest:bounce" and not t.done for t in resp.tasks)

    resp = tasks_router.complete(TaskComplete(key="backtest:bounce", done=True))
    assert any(t.key == "backtest:bounce" and t.done for t in resp.tasks)

    # a new run on the same strategy re-opens the task
    resp = tasks_router.push(
        TaskPush(key="backtest:bounce", category="backtest", title="Review run 2")
    )
    row = [t for t in resp.tasks if t.key == "backtest:bounce"]
    assert row and not row[0].done and row[0].title == "Review run 2"
    assert session.get(PushedTask, "backtest:bounce").title == "Review run 2"


def test_push_without_reopen_and_stock_dwell(session, monkeypatch):
    class _Maker:
        def __call__(self):
            return session

    monkeypatch.setattr(tasks_router, "SessionLocal", _Maker())
    monkeypatch.setattr(type(session), "close", lambda self: None)
    from app.schemas import TaskComplete, TaskPush
    from app.services.tasks_service import auto_complete_page

    # dated today: these keys expire 5 days on (_PUSHED_EXPIRY_DAYS)
    key = f"earnings-review:US.NFLX:{date.today().isoformat()}"
    other = f"earnings-review:US.TSLA:{date.today().isoformat()}"
    for k in (key, other):
        tasks_router.push(TaskPush(key=k, category="earnings", title="Review", reopen=False))
    tasks_router.complete(TaskComplete(key=key, done=True))
    # the browser re-pushes on its next visit: stays done, text refreshed
    resp = tasks_router.push(TaskPush(key=key, category="earnings", title="Review 2", reopen=False))
    row = [t for t in resp.tasks if t.key == key][0]
    assert row.done and row.title == "Review 2"

    # reading the TSLA page clears only TSLA's review
    resp = auto_complete_page(session, "stock:US.TSLA")
    assert resp.just_completed == ["Review"]
    assert [t for t in resp.tasks if t.key == other][0].done
    assert auto_complete_page(session, "stock:US.AAPL").just_completed == []


def test_dated_earnings_reminders_expire():
    from app.services.tasks_service import _pushed_expired
    today = date(2026, 10, 23)
    assert not _pushed_expired("earnings-week:2026-10-19", today)
    assert _pushed_expired("earnings-week:2026-10-12", today)
    assert not _pushed_expired("earnings-review:US.TSLA:2026-10-21", today)
    assert _pushed_expired("earnings-watch:2026-10-15", today)
    assert not _pushed_expired("backtest:bounce", today)
    # "New on your names" is that day's news: today and yesterday only
    assert not _pushed_expired("activity:2026-10-22", today)
    assert _pushed_expired("activity:2026-10-21", today)
    # a near-triggering snapshot only counts on its own day
    assert not _pushed_expired("alerts-near:2026-10-23", today)
    assert _pushed_expired("alerts-near:2026-10-22", today)


# --- Valuation refresh reminder --------------------------------------------
def _add_valuation(session, imported_at: str):
    from app.db.models import StockValuation

    session.add(
        StockValuation(symbol="ZTS", code="US.ZTS", imported_at=imported_at)
    )
    session.commit()


def test_valuation_reminder_when_empty(session):
    """No valuation data loaded → a nudge to import the first export."""
    t = keys(session)[f"valuation-refresh:{date.today().isoformat()}"]
    assert t.category == "routine" and not t.done
    assert "fair-value" in t.title.lower()


def test_valuation_fresh_no_task(session):
    """Data updated today → no reminder."""
    _add_valuation(session, datetime.now(timezone.utc).isoformat())
    assert f"valuation-refresh:{date.today().isoformat()}" not in keys(session)


def test_valuation_stale_makes_a_task(session):
    """Data a week old → the refresh nudge appears."""
    old_dt = datetime.now(timezone.utc) - timedelta(days=8)
    _add_valuation(session, old_dt.isoformat())
    t = keys(session)[f"valuation-refresh:{date.today().isoformat()}"]
    assert t.category == "routine"
    # Derive the age the way the task does — local today vs the stored UTC date —
    # so this stays correct when run across the UTC/local day boundary (SGT is
    # +8, so a UTC timestamp late in the day is already "tomorrow" locally).
    expected_days = (date.today() - old_dt.date()).days
    assert f"{expected_days} days ago" in t.detail


def test_valuation_reminder_ack_hides_for_today(session):
    """Acking the nag hides it today; the date-scoped key re-derives tomorrow."""
    old = (datetime.now(timezone.utc) - timedelta(days=10)).isoformat()
    _add_valuation(session, old)
    key = f"valuation-refresh:{date.today().isoformat()}"
    session.add(TaskAck(key=key, completed_at=ack_stamp()))
    session.commit()
    assert keys(session)[key].done is True


def test_routine_task_clears_once_daily_has_run(session):
    """On a weekday with no new uploads the routine task stays until /daily
    stamps its run (insight.py routine-done), then it clears."""
    from app.db.models import AppSetting
    from app.services import tasks_service

    monday = date(2026, 10, 26)
    assert tasks_service._routine_tasks(session, monday)
    session.add(AppSetting(key=tasks_service.ROUTINE_RAN_KEY, value='"2026-10-25"', updated_at="x"))
    session.commit()
    assert tasks_service._routine_tasks(session, monday)  # yesterday's run doesn't count
    session.get(AppSetting, tasks_service.ROUTINE_RAN_KEY).value = '"2026-10-26"'
    session.commit()
    assert tasks_service._routine_tasks(session, monday) == []
