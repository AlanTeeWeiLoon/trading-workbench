from app.services import earnings_digest as D


FACTS = {
    "eps": {"label": "EPS vs consensus", "value": "1.25 vs 1.10 (+13.6% surprise)"},
    "reaction": {"label": "Stock move", "value": "+6.2%"},
    "news1": {"label": "Headline", "value": "Company raises full-year outlook"},
}


def test_clean_drops_unbacked_numbers_and_orders_topics():
    raw = {
        "headline": "EPS 1.25 beat the 1.10 estimate",
        "tone": "bullish",
        "guidance": "raised",
        "points": [
            {"topic": "Reaction", "text": "Shares rose 6.2% on the print."},
            {"topic": "Results", "text": "EPS of 1.25 beat by 13.6%. Revenue grew 48% too."},
            {"topic": "Hype", "text": "To the moon."},
            {"topic": "Guidance", "text": "Revenue guided to 9.9B."},
        ],
    }
    out, removed = D.clean(raw, FACTS, [])
    assert [p["topic"] for p in out["points"]] == ["Results", "Reaction"]
    assert out["points"][0]["text"] == "EPS of 1.25 beat by 13.6%."  # the invented 48% sentence is gone
    assert removed == 2  # 48% sentence + the 9.9B guidance point
    assert out["headline"] == "EPS 1.25 beat the 1.10 estimate"
    assert out["tone"] == "bullish" and out["guidance"] == "raised"


def test_clean_falls_back_on_bad_enums():
    out, _ = D.clean({"headline": "x", "tone": "euphoric", "guidance": "maybe", "points": []}, FACTS, [])
    assert out["tone"] == "mixed" and out["guidance"] == "unknown"


def test_prompt_lists_every_fact_with_its_id():
    p = D.prompt_for(FACTS)
    assert "[eps] EPS vs consensus: 1.25 vs 1.10" in p and "[news1]" in p


def test_key_points_kept_only_until_the_next_report(monkeypatch):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.db.database import Base
    from app.db.models import EarningsDigest

    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng)
    Session = sessionmaker(eng)
    monkeypatch.setattr(D, "SessionLocal", Session)
    with Session() as s:
        s.add_all([
            EarningsDigest(code="US.TSLA", report_date="2026-07-22", status="done", created_at="a"),
            EarningsDigest(code="US.TSLA", report_date="2026-10-21", status="done", created_at="b"),
            EarningsDigest(code="US.NFLX", report_date="2026-07-17", status="done", created_at="c"),
        ])
        s.commit()
    # a newer digest finished: older ones for the stock go
    D._supersede(2, "US.TSLA")
    # the board saw NFLX report again on Oct 20
    assert D.prune_before("US.NFLX", "2026-10-20") == 1
    with Session() as s:
        left = [(r.code, r.report_date) for r in s.query(EarningsDigest)]
    assert left == [("US.TSLA", "2026-10-21")]
