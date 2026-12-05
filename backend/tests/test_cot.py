"""COT positioning: release schedule, COT Index, incremental refresh, reads."""
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import CotReport
from app.services import cot_service as C


@pytest.fixture
def sf(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'cot.db'}")
    Base.metadata.create_all(engine)
    S = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(C, "SessionLocal", S)
    monkeypatch.setattr(C, "_last_try", 0.0)
    monkeypatch.setattr(C, "_running", False)
    return S


def test_expected_latest_follows_the_friday_release():
    ny = lambda y, m, d, h, mi: datetime(y, m, d, h, mi, tzinfo=C.NY).astimezone(timezone.utc)  # noqa: E731
    assert C.expected_latest(ny(2026, 11, 5, 12, 0)) == "2026-10-27"  # Thursday: last Friday's report
    assert C.expected_latest(ny(2026, 11, 6, 15, 0)) == "2026-10-27"  # Friday before 3:30 pm
    assert C.expected_latest(ny(2026, 11, 6, 15, 31)) == "2026-11-03"  # Friday after release
    assert C.expected_latest(ny(2026, 11, 8, 9, 0)) == "2026-11-03"  # weekend


def test_cot_index_ranks_against_its_own_range():
    vals = list(range(100))  # rising: today is the top of the range
    assert C.cot_index(vals) == 100.0
    assert C.cot_index(vals[::-1]) == 0.0
    assert C.cot_index([1.0] * 30) == 50.0
    assert C.cot_index([1.0] * 10) is None  # under half a year: no read


def _row(key, d, comm, small, large=0.0):
    return {"report_date": d, "open_interest": 1000.0, "comm_long": max(comm, 0), "comm_short": max(-comm, 0),
            "noncomm_long": max(large, 0), "noncomm_short": max(-large, 0),
            "nonrept_long": max(small, 0), "nonrept_short": max(-small, 0)}


def test_refresh_is_incremental_and_reads_flag_extremes(sf, monkeypatch):
    start = date.today() - timedelta(weeks=60)
    weeks = [(start + timedelta(weeks=i)).isoformat() for i in range(60)]
    asked = []

    def fake_fetch(code, since):
        asked.append(since)
        # NQ: commercials slide to their lowest net of the window, retail mid-range
        return [_row("NQ", d, comm=-i * 100.0, small=((i + 5) % 10) * 10.0) for i, d in enumerate(weeks) if d > since] if code == "209742" else []

    monkeypatch.setattr(C, "_fetch", fake_fetch)
    assert C.refresh(force=True) == 60
    assert C.refresh(force=True) == 0  # second pass asks only for newer weeks
    assert asked[len(C.MARKETS):][list(C.MARKETS).index("NQ")] == weeks[-1]

    s = C.summary()
    nq = next(m for m in s["markets"] if m["key"] == "NQ")
    assert nq["comm"]["net"] == -5900.0 and nq["comm"]["index"] == 0.0 and nq["comm"]["extreme"] == "low"
    assert nq["comm"]["change"] == -100.0
    assert nq["small"]["extreme"] is None

    d = C.detail("NQ", years=1)
    assert d["series"][-1]["comm"] == -5900.0 and d["series"][-1]["comm_idx"] == 0.0
    assert d["has_price"] is False  # no cached QQQ candles: no price pane
    assert C.detail("XX") is None


def test_not_due_means_no_network(sf, monkeypatch):
    with sf() as s:
        for k in C.MARKETS:
            s.add(CotReport(market=k, report_date=C.expected_latest()))
        s.commit()
    monkeypatch.setattr(C, "_fetch", lambda *a: pytest.fail("fetched although up to date"))
    assert C.refresh() == 0
    assert C.refresh_in_background() is False
