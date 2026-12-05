"""Lessons list: the brief shape keeps the card fields and drops the bodies."""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.routers import lessons as router
from app.schemas import LessonContent, LessonIn


def test_brief_list_drops_lesson_bodies(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(router, "SessionLocal", maker)
    content = LessonContent(tldr="A long summary", tags=["DCA"], category="Methodology",
                            key_points=[{"title": "Buy the dip", "detail": "in tranches"}])
    router.upsert(LessonIn(video_id="v1", url="https://youtu.be/v1", title="Crash Plan", content=content))

    full = router.list_lessons()
    brief = router.list_lessons(brief=True)
    assert full[0].content.tldr == "A long summary" and full[0].content.key_points
    b = brief[0]
    assert b.title == "Crash Plan" and b.content.category == "Methodology" and b.content.tags == ["DCA"]
    assert not b.content.tldr and not b.content.key_points
