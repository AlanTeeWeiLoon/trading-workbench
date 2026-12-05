"""Fair Value: big week-on-week moves that don't cross into undervalued."""
from datetime import date

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import StockValuation, StockValuationHistory, QmiResult
from app.services import tasks_service as T
from app.services import valuation_service as V


@pytest.fixture()
def db_session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def _h(code, at, fv, disc, bucket):
    return StockValuationHistory(code=code, imported_at=at, oracle_value=fv, discount_pct=disc, bucket=bucket, price=fv * (1 + disc / 100))


def test_revision_and_relative_gap_move(db_session):
    s = db_session
    a, b = "2026-10-22T00:00:00+00:00", "2026-10-29T00:00:00+00:00"
    s.add_all([
        _h("US.REV", a, 100, -5, "fairlyValued"), _h("US.REV", b, 120, -5, "fairlyValued"),  # fair value +20%
        _h("US.GAP", a, 100, 0, "fairlyValued"), _h("US.GAP", b, 100, 9, "fairlyValued"),  # +9%: under 15%
        _h("US.BIG", a, 100, 100, "overvalued"), _h("US.BIG", b, 100, 140, "overvalued"),  # 2.0 -> 2.4 = +20%
        _h("US.HYP", a, 100, 969, "overvalued"), _h("US.HYP", b, 100, 860, "overvalued"),  # -10%: noise
        _h("US.X", a, 100, 0, "fairlyValued"), _h("US.X", b, 100, -30, "undervalued"),  # a crossing: skipped
    ])
    for c in ("US.REV", "US.GAP", "US.BIG", "US.HYP", "US.X"):
        s.add(StockValuation(symbol=c[3:], code=c, oracle_value=100, discount_pct=0, imported_at=b))
    s.add(QmiResult(code="US.BIG", result_json="{}", checked_at="x", verdict="watchlist"))
    s.commit()
    m = V.gap_moves(s)
    assert [i["symbol"] for i in m["revised"]] == ["REV"]
    assert [i["symbol"] for i in m["gap"]] == ["BIG"]
    tasks = T._valuation_move_tasks(s, date(2026, 10, 29))
    assert len(tasks) == 1 and "BIG" in tasks[0].title  # only your names raise it
