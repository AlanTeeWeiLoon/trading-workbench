"""Social sources (TrendFeed on Threads): import keeps the assistant's read,
classify validates, and only setup / signal posts become Source Accuracy calls."""
import json

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import SocialPost, SourceCall
from app.services import social_service as S
from app.services.source_calls_service import sync_calls


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'social.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _raw(code, ts, text="", reply=False):
    return {"code": code, "taken_at": ts, "text": text, "url": f"https://www.threads.com/@x/post/{code}",
            "images": [], "media_type": 1, "is_reply": reply}


# 2026-10-08 02:15 UTC = 2026-10-07 22:15 New York
TS = 1791425700


def test_import_dates_by_new_york_and_skips_replies(tmp_path):
    with _sf(tmp_path)() as s:
        res = S.import_posts(s, "TrendFeed", [_raw("A1", TS, "CEG breakout"), _raw("R1", TS, reply=True)], {})
        s.commit()
        assert res == {"added": 1, "updated": 0}
        row = s.get(SocialPost, "A1")
        assert row.posted_date == "2026-10-07" and row.category is None
        assert [p.code for p in S.pending(s)] == ["A1"]


def test_reimport_keeps_the_assistants_read(tmp_path):
    with _sf(tmp_path)() as s:
        S.import_posts(s, "TrendFeed", [_raw("A1", TS, "old")], {})
        S.classify(s, [{"code": "A1", "category": "setup", "summary": "CEG 突破",
                        "plans": [{"code": "CEG", "stance": "Bullish", "entry": "290.43"}]}])
        S.import_posts(s, "TrendFeed", [_raw("A1", TS, "edited caption")], {})
        s.commit()
        row = s.get(SocialPost, "A1")
        assert row.text == "edited caption" and row.category == "setup" and row.summary == "CEG 突破"
        plan = json.loads(row.plans_json)[0]
        assert plan["code"] == "US.CEG" and plan["stance"] == "bullish"
        assert S.pending(s) == []


def test_classify_rejects_unknown_codes_and_categories(tmp_path):
    with _sf(tmp_path)() as s:
        S.import_posts(s, "TrendFeed", [_raw("A1", TS)], {})
        res = S.classify(s, [{"code": "A1", "category": "rumour"}, {"code": "ZZ", "category": "meme"}])
        assert res == {"classified": 0, "rejected": ["A1", "ZZ"]}


def test_only_setup_and_signal_posts_become_calls(tmp_path):
    with _sf(tmp_path)() as s:
        S.import_posts(s, "TrendFeed", [_raw("A1", TS), _raw("A2", TS), _raw("A3", TS)], {})
        S.classify(s, [
            {"code": "A1", "category": "setup", "plans": [{"code": "US.NVDA", "stance": "bullish"}]},
            {"code": "A2", "category": "signal", "plans": [{"code": "US.BULL", "stance": "bullish"}]},
            {"code": "A3", "category": "promo", "plans": [{"code": "US.SSO", "stance": "bullish"}]},
        ])
        s.commit()
        sync_calls(s)
        calls = s.execute(select(SourceCall)).scalars().all()
        assert sorted((c.symbol, c.source, c.video_id, c.call_date) for c in calls) == [
            ("BULL", "TrendFeed", "social:A2", "2026-10-07"),
            ("NVDA", "TrendFeed", "social:A1", "2026-10-07"),
        ]


def test_image_path_refuses_anything_but_a_plain_file_name():
    assert S.image_path("trendfeed", "../cache.db") is None
    assert S.image_path("trendfeed", "a/b.jpg") is None


def test_cleanup_drops_posts_older_than_45_days_with_their_images_but_keeps_calls(tmp_path, monkeypatch):
    from datetime import date

    from app.services import cleanup_service as C

    monkeypatch.setattr(S, "IMAGE_ROOT", tmp_path / "social")
    folder = tmp_path / "social" / "trendfeed"
    folder.mkdir(parents=True)
    (folder / "OLD_0.jpg").write_bytes(b"x")
    (folder / "NEW_0.jpg").write_bytes(b"x")
    with _sf(tmp_path)() as s:
        S.import_posts(s, "TrendFeed", [_raw("OLD", TS), _raw("NEW", TS)], {
            "OLD": [{"file": "OLD_0.jpg"}], "NEW": [{"file": "NEW_0.jpg"}]})
        s.get(SocialPost, "OLD").posted_date = "2026-08-01"
        S.classify(s, [{"code": "OLD", "category": "setup", "plans": [{"code": "US.CEG", "stance": "bullish"}]}])
        s.commit()
        sync_calls(s)
        today = date(2026, 10, 8)  # cutoff 2026-08-24
        prev = {m.key: m for m in C.preview(s, today).modules}["social"]
        assert (prev.eligible, prev.total, prev.period) == (1, 2, "45 days")
        res = C.run(s, ["social"], today)
        assert res.deleted["social"] == 1 and res.files_removed == 1
        assert s.get(SocialPost, "OLD") is None and s.get(SocialPost, "NEW") is not None
        assert not (folder / "OLD_0.jpg").exists() and (folder / "NEW_0.jpg").exists()
        # the track record outlives the post
        assert [c.symbol for c in s.execute(select(SourceCall)).scalars()] == ["CEG"]
