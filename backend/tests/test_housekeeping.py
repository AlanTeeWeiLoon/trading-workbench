"""Housekeeping: leftover STT audio, orphan transcripts / social images, stale
intraday series and old candle sync stamps. Pure SQLite + a temp folder."""
import json
import os
import time
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.database import Base
from app.db.models import Candle, Lesson, SocialPost, VideoNote
from app.services import housekeeping as H
from app.services import kline_service

NOW = time.time()
DAY = 86400


@pytest.fixture()
def maker(monkeypatch, tmp_path):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    mk = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(H, "SessionLocal", mk)
    monkeypatch.setattr(H, "TRANSCRIPT_DIR", tmp_path / "transcripts")
    monkeypatch.setattr(H, "SOCIAL_DIR", tmp_path / "social")
    (tmp_path / "transcripts").mkdir()
    (tmp_path / "social" / "trendfeed").mkdir(parents=True)
    return mk


def _file(path, age_days, size=10):
    path.write_bytes(b"x" * size)
    t = NOW - age_days * DAY
    os.utime(path, (t, t))
    return path


def test_audio_older_than_a_day_goes(maker):
    d = H.TRANSCRIPT_DIR
    old = _file(d / "abc.pcm", 2, 2_000_000)
    live = _file(d / "def.pcm", 0.1)
    keep = _file(d / "abc.txt", 30)
    assert H.purge_stt_audio(NOW) == 2.0
    assert not old.exists() and live.exists() and keep.exists()


def test_orphan_transcripts_need_no_owner_and_14_days(maker):
    d = H.TRANSCRIPT_DIR
    with maker() as s:
        s.add(VideoNote(created_at="2026-11-01", updated_at="2026-11-01", source="youtube", channel="x", video_id="-keep1", url="u", title="t"))
        s.add(Lesson(created_at="2026-11-01", updated_at="2026-11-01", channel="c", source="s", video_id="lesson2", url="u", title="t", content_json="{}"))
        s.commit()
        owned = _file(d / "-keep1.txt", 60)
        lesson = _file(d / "lesson2.zh-Hans.json3", 60)
        orphan = _file(d / "gone3.txt", 60)
        fresh = _file(d / "new4.txt", 2)  # fetched, not published yet
        assert H.purge_orphan_transcripts(s, NOW) == 1
    assert owned.exists() and lesson.exists() and fresh.exists() and not orphan.exists()


def test_orphan_social_images(maker):
    d = H.SOCIAL_DIR / "trendfeed"
    with maker() as s:
        s.add(SocialPost(created_at="2026-11-01", updated_at="2026-11-01", code="p1", source="trendfeed", platform="threads", url="u",
                         posted_at="2026-11-01T00:00:00+00:00", posted_date="2026-11-01",
                         images_json=json.dumps([{"file": "p1_0.jpg"}])))
        s.commit()
        used = _file(d / "p1_0.jpg", 30)
        orphan = _file(d / "zz_0.jpg", 30)
        assert H.purge_orphan_social_images(s, NOW) == 1
    assert used.exists() and not orphan.exists()


def _bars(s, code, period, days, synced):
    base = datetime(2026, 11, 13)
    for i in range(days):
        tk = (base - timedelta(days=days - 1 - i)).strftime("%Y-%m-%d 00:00:00")
        s.add(Candle(code=code, period=period, time_key=tk, open=1, high=1, low=1,
                     close=1, volume=1, synced_at=synced))


def test_stale_intraday_and_old_stamps(maker):
    now = datetime(2026, 11, 14, tzinfo=timezone.utc)
    stale = (now - timedelta(days=120)).isoformat()
    fresh = (now - timedelta(days=3)).isoformat()
    with maker() as s:
        _bars(s, "US.OLD", "K_60M", 5, stale)
        _bars(s, "US.NEW", "K_60M", 5, fresh)
        _bars(s, "US.DAY", "K_DAY", 5, stale)  # daily history is never dropped
        _bars(s, "US.ONE", "K_1M_ALL", 3, None)  # story_clock's, left alone
        s.commit()
        series = H._series(s)
    assert H.purge_stale_intraday(series, now) == (1, 5)
    with maker() as s:
        series = H._series(s)
    assert H.clear_old_stamps(series) == 8  # 4 old bars each of NEW and DAY
    with maker() as s:
        left = dict(((c, p), n) for c, p, _t, _s, n in H._series(s))
        assert ("US.OLD", "K_60M") not in left
        assert left[("US.NEW", "K_60M")] == 1 and left[("US.DAY", "K_DAY")] == 1
        newest = s.query(Candle).filter_by(code="US.DAY").order_by(Candle.time_key.desc()).first()
        assert newest.synced_at == stale  # the forming-bar check still has it


def test_writer_stamps_only_the_newest_bar(maker):
    from datetime import date

    class Fake:
        def history_kline(self, code, start, end, period="K_DAY", extended_time=False):
            d0 = date.today() - timedelta(days=2)
            return [{"time_key": f"{(d0 + timedelta(days=i)).isoformat()} 10:00:00", "open": 1.0,
                     "high": 1.0, "low": 1.0, "close": 1.0, "volume": 1, "turnover": 1.0}
                    for i in range(3)]

    kline_service._history_floor.clear()
    kline_service._last_attempt.clear()
    with maker() as s:
        start = (date.today() - timedelta(days=2)).isoformat()
        kline_service.get_candles(Fake(), s, "US.ABC", start, period="K_15M")
        rows = s.query(Candle).filter_by(code="US.ABC").order_by(Candle.time_key).all()
        assert [r.synced_at is not None for r in rows] == [False, False, True]
    kline_service._history_floor.clear()
    kline_service._last_attempt.clear()


def test_old_mentor_screenshots_go_but_their_data_stays(maker, monkeypatch, tmp_path):
    from app.db.models import TraderPending, TraderStory
    from app.services import media_store

    monkeypatch.setattr(media_store, "media_root", lambda name: tmp_path / name)
    today = datetime(2026, 11, 18, tzinfo=timezone.utc)
    with maker() as s:
        s.add(TraderStory(id=1, trader="mentor", story_date="2026-04-01", read_json='{"rows": [{"cost": 9}]}',
                          image="0.png", images_json='["0.png"]', image_hash="h1", created_at="2026-04-01"))
        s.add(TraderStory(id=2, trader="mentor", story_date="2026-10-01", read_json="{}",
                          image="0.png", images_json='["0.png"]', created_at="2026-10-01"))
        s.add(TraderPending(id=7, trader="mentor", story_date="2026-04-01", cost=10, status="revealed",
                            images_json='["0.png"]', created_at="x"))
        s.add(TraderPending(id=8, trader="mentor", story_date="2026-04-01", cost=11, status="open",
                            images_json='["0.png"]', created_at="x"))
        s.commit()
    for folder, i in (("trader_stories", 1), ("trader_stories", 2), ("trader_media", 7), ("trader_media", 8)):
        (tmp_path / folder / str(i)).mkdir(parents=True)
        (tmp_path / folder / str(i) / "0.png").write_bytes(b"x")

    assert H.purge_old_mentor_images(today) == 2
    assert not (tmp_path / "trader_stories" / "1").exists() and (tmp_path / "trader_stories" / "2").exists()
    assert not (tmp_path / "trader_media" / "7").exists()
    assert (tmp_path / "trader_media" / "8").exists()  # a pick still open keeps its screenshots
    with maker() as s:
        old = s.get(TraderStory, 1)
        assert (old.image, old.images_json, old.image_hash) == (None, "[]", "h1")
        assert "cost" in old.read_json  # the data read from it stays
    assert H.purge_old_mentor_images(today) == 0  # nothing left to do
