"""Monthly newsletter sources (e.g. the course author's QMI Newsletter) — upsert by
(source, period), never fed into Cross-source consensus."""
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.routers import newsletters as router
from app.schemas import NewsletterNoteIn, NewsletterNotePatch, NewsletterPosition


@pytest.fixture()
def session(monkeypatch):
    engine = create_engine("sqlite://")  # in-memory
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:

        class _Maker:
            def __call__(self):
                return s

        # The router opens `with SessionLocal() as session: ...`, which calls
        # close() on exit — keep the in-memory session alive across calls.
        monkeypatch.setattr(router, "SessionLocal", _Maker())
        monkeypatch.setattr(type(s), "close", lambda self: None)
        yield s


def _note(**over) -> NewsletterNoteIn:
    base = dict(
        source="Course Author QMI",
        period="2026-07",
        published="2026-07-06",
        title="Rotation into Anti-Bubble sectors",
        summary="## Thesis\nRotation out of AI capex into anti-bubble value names.",
        portfolio_ytd_pct=16.86,
        positions=[
            NewsletterPosition(code="US.BABA", pct=-32.0, stance="not adding", note="wary of China"),
        ],
        watchlist=[
            NewsletterPosition(code="US.CPRT", group="Consumer", pct=46.0, stance="wide moat"),
        ],
    )
    base.update(over)
    return NewsletterNoteIn(**base)


def test_upsert_creates_then_updates_same_period_without_duplicating(session):
    out1 = router.upsert(_note())
    assert out1.id is not None
    assert len(router.list_notes()) == 1

    out2 = router.upsert(_note(title="Revised headline", portfolio_ytd_pct=17.5))
    assert out2.id == out1.id  # same row, not a second one
    assert len(router.list_notes()) == 1
    assert out2.title == "Revised headline"
    assert out2.portfolio_ytd_pct == 17.5


def test_different_period_is_a_separate_row(session):
    router.upsert(_note(period="2026-07"))
    router.upsert(_note(period="2026-08"))
    rows = router.list_notes()
    assert {r.period for r in rows} == {"2026-07", "2026-08"}
    # newest period first
    assert rows[0].period == "2026-08"


def test_positions_and_watchlist_round_trip(session):
    out = router.upsert(_note())
    assert out.positions == [
        NewsletterPosition(code="US.BABA", pct=-32.0, stance="not adding", note="wary of China")
    ]
    assert out.watchlist[0].group == "Consumer"


def test_malformed_json_degrades_to_empty_list_not_a_crash(session):
    out = router.upsert(_note())
    row = session.get(router.NewsletterNote, out.id)
    row.positions_json = "not json"
    session.commit()
    refreshed = [n for n in router.list_notes() if n.id == out.id][0]
    assert refreshed.positions == []


def test_patch_updates_only_given_fields(session):
    out = router.upsert(_note())
    patched = router.patch(out.id, NewsletterNotePatch(title="New title"))
    assert patched.title == "New title"
    assert patched.summary == out.summary  # untouched


def test_patch_missing_id_raises_404(session):
    with pytest.raises(HTTPException) as exc:
        router.patch(999, NewsletterNotePatch(title="x"))
    assert exc.value.status_code == 404


def test_remove_deletes_and_missing_id_raises_404(session):
    out = router.upsert(_note())
    router.remove(out.id)
    assert router.list_notes() == []
    with pytest.raises(HTTPException):
        router.remove(out.id)
