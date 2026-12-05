"""Insight lines on a chart (services/drawing_origin.py): where each came from
(saved, or inferred once from the label for old lines) and whether the same
source has moved on since. Pure SQLite."""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import ChartDrawing, SourceCall
from app.services import drawing_origin as DO


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine, expire_on_commit=False)() as s:
        yield s


def _call(s, vid, day, stance, levels=None, source="Ridge Markets", code="US.NVDA"):
    s.add(SourceCall(created_at=day, source=source, video_id=vid, code=code, symbol=code[3:], call_date=day,
                     stance=stance, note=f"{stance} on {day}", levels_json=levels))


def _line(s, label, price, created, code="US.NVDA"):
    row = ChartDrawing(created_at=f"{created}T08:00:00+00:00", code=code, kind="hline", price=price, color="#22c55e",
                       style="solid", label=label)
    s.add(row)
    s.commit()
    return row


def test_an_old_line_gets_its_origin_from_the_label_and_the_day_it_was_added(session):
    _call(session, "a", "2026-11-03", "bullish", levels='{"entry": "150"}')
    _call(session, "b", "2026-11-05", "neutral")  # no level card: not the plan the line came from
    session.commit()
    row = _line(session, "Ridge 入场", 150, "2026-11-05")
    DO.backfill(session, [row])
    assert DO.origin_of(row) == {"source": "Ridge Markets", "date": "2026-11-03", "level": "entry", "inferred": True}
    # a hand-drawn line (no source prefix) is left alone
    mine = _line(session, "my level", 140, "2026-11-05")
    DO.backfill(session, [mine])
    assert DO.origin_of(mine) is None


def test_a_bearish_turn_outdates_an_entry_but_only_a_new_plan_touches_a_support(session):
    _call(session, "a", "2026-11-05", "bullish", levels='{"entry": "160"}')
    _call(session, "b", "2026-11-14", "bearish")
    session.commit()
    entry = _line(session, "Ridge 入场", 160, "2026-11-05")
    support = _line(session, "Ridge 支撑", 150, "2026-11-05")
    DO.backfill(session, [entry, support])
    st = DO.staleness(session, [entry, support])
    assert st[entry.id]["kind"] == "contradicted" and st[entry.id]["date"] == "2026-11-14"
    assert support.id not in st  # a bearish view doesn't make a support level wrong

    _call(session, "c", "2026-11-15", "bearish", levels='{"support": "140"}')
    session.commit()
    st = DO.staleness(session, [support])
    assert st[support.id]["kind"] == "superseded" and st[support.id]["date"] == "2026-11-15"


def test_no_newer_call_means_the_line_still_stands(session):
    _call(session, "a", "2026-11-05", "bullish", levels='{"entry": "160"}')
    _call(session, "x", "2026-11-14", "bearish", source="Nova Markets")  # another source's view doesn't count
    session.commit()
    row = _line(session, "Ridge 入场", 160, "2026-11-05")
    DO.backfill(session, [row])
    assert DO.staleness(session, [row]) == {}
