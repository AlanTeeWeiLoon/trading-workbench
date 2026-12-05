"""Retention cleanup — the cutoff boundary, module scoping, and media removal.

Pure SQLite, no moomoo. Fixtures straddle each module's cutoff so the tests lock
what is (and isn't) eligible, that Newsletters/Notes are never touched, and that
a deleted Discord digest takes its screenshot folder with it.
"""
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import (
    DiscordNote,
    Lesson,
    MailBrief,
    NewsItem,
    NewsletterNote,
    VideoNote,
)
from app.services import cleanup_service, media_store

TODAY = date.today()
NOW = datetime.now(timezone.utc)


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")  # in-memory
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


@pytest.fixture(autouse=True)
def any_day(monkeypatch):
    """The window tests run on the real date, which may be a weekend: switch the
    weekday-only rule off here (test_insight_rests_on_weekends covers it)."""
    monkeypatch.setattr(cleanup_service, "_WEEKDAY_ONLY", set())


@pytest.fixture()
def media_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(media_store, "media_root", lambda name: tmp_path / name)
    return tmp_path


def _d(days: int) -> str:
    """ISO date `days` days before today (negative = future)."""
    return (TODAY - timedelta(days=days)).isoformat()


# ---- boundary: exactly-at vs just-past the cutoff ---------------------------


def test_month_cutoff_is_calendar_correct():
    # 31 Mar minus 1 month clamps into February, not an invalid 31 Feb.
    assert cleanup_service._months_ago(date(2026, 3, 31), 1) == date(2026, 2, 28)
    assert cleanup_service._months_ago(date(2026, 1, 15), 6) == date(2025, 7, 15)


def test_news_two_week_boundary(session):
    session.add_all(
        [
            NewsItem(fetched_at=_d(20), title="old", link="a", published_sort=_d(20)),
            NewsItem(fetched_at=_d(13), title="fresh", link="b", published_sort=_d(13)),
        ]
    )
    session.commit()
    pv = cleanup_service.preview(session)
    news = next(m for m in pv.modules if m.key == "news")
    assert news.eligible == 1 and news.total == 2
    assert news.period == "2 weeks"


def test_run_deletes_only_eligible_and_reports_counts(session):
    session.add_all(
        [
            NewsItem(fetched_at=_d(30), title="old", link="a", published_sort=_d(30)),
            NewsItem(fetched_at=_d(2), title="fresh", link="b", published_sort=_d(2)),
        ]
    )
    session.commit()
    res = cleanup_service.run(session, ["news"])
    assert res.deleted["news"] == 1 and res.total == 1
    left = [r.title for r in session.execute(select(NewsItem)).scalars()]
    assert left == ["fresh"]


# ---- insight groups discord + videos, but never newsletters ----------------


def test_insight_covers_discord_and_videos_not_newsletters(session):
    session.add(DiscordNote(created_at=NOW.isoformat(), note_date=_d(40), raw_text="x"))
    session.add(
        VideoNote(
            created_at=_d(40), source="youtube", channel="Nova Markets",
            video_id="v1", url="u", title="t", published=_d(40),
        )
    )
    # A newsletter older than any window — must survive.
    session.add(
        NewsletterNote(created_at=_d(400), period="2025-01", summary="keep me")
    )
    session.commit()

    pv = cleanup_service.preview(session)
    insight = next(m for m in pv.modules if m.key == "insight")
    assert insight.eligible == 2  # discord + video, not the newsletter

    cleanup_service.run(session, ["insight"])
    assert session.execute(select(DiscordNote)).scalars().first() is None
    assert session.execute(select(VideoNote)).scalars().first() is None
    # Newsletter untouched — no module targets it.
    assert session.execute(select(NewsletterNote)).scalars().first().summary == "keep me"


def test_lumen_videos_get_a_two_month_window(session):
    # A sparse stock-PICK channel: kept 2 months, not the 1-month default. A
    # 45-day-old Lumen Money video survives while a same-age daily-source video goes.
    session.add_all(
        [
            VideoNote(
                created_at=_d(45), source="youtube", channel="Lumen Money",
                video_id="ll1", url="u", title="pick", published=_d(45),
            ),
            VideoNote(
                created_at=_d(45), source="youtube", channel="Nova Markets",
                video_id="na1", url="u", title="daily", published=_d(45),
            ),
        ]
    )
    session.commit()
    pv = cleanup_service.preview(session)
    insight = next(m for m in pv.modules if m.key == "insight")
    assert insight.eligible == 1  # only the daily-source video
    cleanup_service.run(session, ["insight"])
    left = [r.channel for r in session.execute(select(VideoNote)).scalars()]
    assert left == ["Lumen Money"]


def test_insight_video_aged_by_created_at_not_published(session):
    # A freshly-added backfill of an OLD video (published 40d ago, added today)
    # must not be swept — insight ages by created_at, like Learn.
    session.add(
        VideoNote(
            created_at=_d(0), source="youtube", channel="Ridge Markets",
            video_id="bf1", url="u", title="backfill", published=_d(40),
        )
    )
    session.commit()
    res = cleanup_service.run(session, ["insight"])
    assert res.deleted["insight"] == 0
    assert session.execute(select(VideoNote)).scalars().first().video_id == "bf1"


def test_recent_insight_is_kept(session):
    session.add(
        VideoNote(
            created_at=_d(5), source="youtube", channel="Ridge Markets",
            video_id="v2", url="u", title="t", published=_d(5),
        )
    )
    session.commit()
    res = cleanup_service.run(session, ["insight"])
    assert res.deleted["insight"] == 0
    assert session.execute(select(VideoNote)).scalars().first().video_id == "v2"


# ---- media: a deleted Discord digest loses its screenshots ------------------


def test_deleting_discord_drops_its_media_folder(session, media_dir):
    note = DiscordNote(
        created_at=NOW.isoformat(), note_date=_d(45), raw_text="x",
        images_json='["0.png"]',
    )
    session.add(note)
    session.commit()
    folder = media_dir / "discord_media" / str(note.id)
    folder.mkdir(parents=True)
    (folder / "0.png").write_bytes(b"\x89PNG")

    res = cleanup_service.run(session, ["insight"])
    assert res.files_removed == 1
    assert not folder.exists()


# ---- mail + learn windows --------------------------------------------------


def test_mail_one_month_window(session):
    session.add_all(
        [
            MailBrief(created_at=NOW.isoformat(), gmail_thread_id="t1", label="L",
                      category="news", received_at=_d(40), headline="old"),
            MailBrief(created_at=NOW.isoformat(), gmail_thread_id="t2", label="L",
                      category="news", received_at=_d(10), headline="new"),
        ]
    )
    session.commit()
    cleanup_service.run(session, ["mail"])
    left = [r.headline for r in session.execute(select(MailBrief)).scalars()]
    assert left == ["new"]


def test_learn_six_month_window_by_created_at(session):
    session.add_all(
        [
            Lesson(created_at=_d(200), video_id="l1", url="u", title="old"),
            Lesson(created_at=_d(100), video_id="l2", url="u", title="kept"),
        ]
    )
    session.commit()
    pv = cleanup_service.preview(session)
    learn = next(m for m in pv.modules if m.key == "learn")
    assert learn.eligible == 1 and learn.period == "6 months"
    cleanup_service.run(session, ["learn"])
    left = [r.title for r in session.execute(select(Lesson)).scalars()]
    assert left == ["kept"]


def test_run_ignores_unknown_module_key(session):
    res = cleanup_service.run(session, ["bogus"])
    assert res.total == 0 and res.deleted == {}


def test_fair_value_history_keeps_two_years(session):
    from app.db.models import StockValuationHistory

    for code, days in [("US.OLD", 800), ("US.OLD2", 731), ("US.NEW", 700), ("US.NOW", 0)]:
        session.add(StockValuationHistory(code=code, imported_at=_d(days) + "T03:00:00+00:00"))
    session.commit()
    mod = next(m for m in cleanup_service.preview(session).modules if m.key == "valuation_history")
    assert (mod.eligible, mod.total) == (2, 4)
    res = cleanup_service.run(session, ["valuation_history"])
    assert res.deleted["valuation_history"] == 2
    left = sorted(r.code for r in session.query(StockValuationHistory).all())
    assert left == ["US.NEW", "US.NOW"]


def test_ask_questions_sixty_day_window_takes_the_transcript(session, tmp_path, monkeypatch):
    from app.db.models import AiAssessment
    from app.services import ask_service

    old_sid = "11111111-1111-1111-1111-111111111111"
    monkeypatch.setattr(ask_service.Path, "home", lambda: tmp_path)
    d = tmp_path / ".claude" / "projects" / "C--x-backend-data-ask-sessions"
    d.mkdir(parents=True)
    (d / f"{old_sid}.jsonl").write_text("{}")
    session.add_all([
        AiAssessment(code="US.A", question="old", status="done", created_at=_d(61) + "T10:00:00", session_id=old_sid),
        AiAssessment(code="US.A", question="edge", status="done", created_at=_d(60) + "T10:00:00"),
        AiAssessment(code="US.A", question="running", status="thinking", created_at=_d(90) + "T10:00:00"),
    ])
    session.commit()
    res = cleanup_service.run(session, ["ask"])
    left = sorted(r.question for r in session.execute(select(AiAssessment)).scalars())
    assert left == ["edge", "running"]  # 60 days kept; an in-flight one never deleted
    assert res.deleted["ask"] == 1 and res.files_removed == 1
    assert not (d / f"{old_sid}.jsonl").exists()


def test_course_lessons_are_never_aged_out(session):
    import json as _json
    old = (TODAY - timedelta(days=400)).isoformat()
    session.add_all([
        Lesson(created_at=old, channel="courseauthor", source="Course Author", video_id="qmi-07", url="",
               title="course", content_json=_json.dumps({"course": "Quality Momentum Investing", "order": 7})),
        Lesson(created_at=old, channel="courseauthor", source="Course Author", video_id="yt1", url="u",
               title="video", content_json="{}"),
    ])
    session.commit()
    cleanup_service.run(session, ["learn"])
    assert [r.title for r in session.execute(select(Lesson)).scalars()] == ["course"]


def test_theme_explanations_keep_ninety_days(session):
    from app.db.models import ThemeExplanation

    for code, days in [("US.OLD", 120), ("US.EDGE", 91), ("US.NEW", 30)]:
        session.add(ThemeExplanation(code=code, plate_code="US.LIST1", theme="AI", why="x", relevance="core",
                                     created_at=_d(days) + "T03:00:00+00:00"))
    session.commit()
    mod = next(m for m in cleanup_service.preview(session).modules if m.key == "theme_why")
    assert (mod.eligible, mod.total) == (2, 3)
    assert cleanup_service.run(session, ["theme_why"]).deleted["theme_why"] == 2
    assert [r.code for r in session.query(ThemeExplanation).all()] == ["US.NEW"]


def test_insight_rests_on_weekends(session, monkeypatch):
    """Insight is only offered on a trading day (Mon-Fri); other modules aren't."""
    monkeypatch.setattr(cleanup_service, "_WEEKDAY_ONLY", {"insight"})
    sat, mon = date(2026, 10, 24), date(2026, 10, 26)
    session.add(DiscordNote(created_at=NOW.isoformat(), note_date="2026-08-01", raw_text="x"))
    session.add(NewsItem(title="old", link="u", fetched_at="2026-08-01", published_sort="2026-08-01"))
    session.commit()

    by = lambda pv: {m.key: m.eligible for m in pv.modules}
    assert by(cleanup_service.preview(session, sat))["insight"] == 0
    assert by(cleanup_service.preview(session, sat))["news"] == 1
    cleanup_service.run(session, ["insight"], sat)  # a stale weekend click does nothing
    assert session.execute(select(DiscordNote)).scalars().first() is not None

    assert by(cleanup_service.preview(session, mon))["insight"] == 1
    cleanup_service.run(session, ["insight"], mon)
    assert session.execute(select(DiscordNote)).scalars().first() is None
