"""Mail Digest — a standalone module for daily trading/investing Gmail labels,
upserted by gmail_thread_id. Never fed into Cross-source consensus."""
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.routers import mail_briefs as router
from app.schemas import MailBriefIn, MailBriefPatch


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


def _brief(**over) -> MailBriefIn:
    base = dict(
        gmail_thread_id="19f8cab367b518ec",
        label="Trading/Simply Wall St",
        category="stock_update",
        received_at="2026-07-23",
        sender="no-reply@p.simplywall.st",
        subject="AMN: Price target increased by 13% to US$31.86",
        headline="AMN price target raised 13% to $31.86",
        summary="Average of 7 analysts, 6.8% below last close; EPS forecast turns positive next year.",
        tickers=["US.AMN"],
        webinar_at=None,
        webinar_status=None,
        link="https://simplywall.st/stocks/us/healthcare/nyse-amn",
    )
    base.update(over)
    return MailBriefIn(**base)


def test_upsert_creates_then_updates_same_thread_without_duplicating(session):
    out1 = router.upsert(_brief())
    assert out1.id is not None
    assert len(router.list_briefs()) == 1

    out2 = router.upsert(_brief(headline="Revised headline", category="story"))
    assert out2.id == out1.id  # same row, not a second one
    assert len(router.list_briefs()) == 1
    assert out2.headline == "Revised headline"
    assert out2.category == "story"


def test_different_thread_is_a_separate_row(session):
    router.upsert(_brief(gmail_thread_id="thread-a", received_at="2026-07-20"))
    router.upsert(_brief(gmail_thread_id="thread-b", received_at="2026-07-23"))
    rows = router.list_briefs()
    assert {r.gmail_thread_id for r in rows} == {"thread-a", "thread-b"}
    # newest received_at first
    assert rows[0].gmail_thread_id == "thread-b"


def test_tickers_round_trip(session):
    out = router.upsert(_brief(tickers=["US.AMN", "US.UBER"]))
    assert out.tickers == ["US.AMN", "US.UBER"]


def test_malformed_json_degrades_to_empty_list_not_a_crash(session):
    out = router.upsert(_brief())
    row = session.get(router.MailBrief, out.id)
    row.tickers_json = "not json"
    session.commit()
    refreshed = [b for b in router.list_briefs() if b.id == out.id][0]
    assert refreshed.tickers == []


def test_category_and_webinar_fields_round_trip_as_given(session):
    out = router.upsert(
        _brief(
            gmail_thread_id="thread-promo",
            category="promo",
            headline="Financial Freedom Roadmap webinar",
            summary=None,
            tickers=[],
            webinar_at="2026-07-28T20:00:00",
            webinar_status="upcoming",
        )
    )
    assert out.category == "promo"
    assert out.webinar_at == "2026-07-28T20:00:00"
    assert out.webinar_status == "upcoming"
    assert out.summary is None


def test_patch_updates_only_given_fields(session):
    out = router.upsert(_brief())
    patched = router.patch(out.id, MailBriefPatch(category="promo"))
    assert patched.category == "promo"
    assert patched.headline == out.headline  # untouched


def test_patch_missing_id_raises_404(session):
    with pytest.raises(HTTPException) as exc:
        router.patch(999, MailBriefPatch(category="promo"))
    assert exc.value.status_code == 404


def test_remove_deletes_and_missing_id_raises_404(session):
    out = router.upsert(_brief())
    router.remove(out.id)
    assert router.list_briefs() == []
    with pytest.raises(HTTPException):
        router.remove(out.id)
