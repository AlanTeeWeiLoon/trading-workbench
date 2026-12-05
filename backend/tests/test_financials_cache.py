"""Financials cache: the refresh rule, serve-stale-then-refresh, and a first
visit that waits for moomoo."""
from datetime import date, datetime

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.database import Base
from app.services import financials_cache as fc

NOW = datetime(2026, 10, 6, 12, 0)


def test_weekly_normally():
    assert fc.is_fresh(datetime(2026, 10, 1), NOW, date(2026, 7, 20), empty=False)
    assert not fc.is_fresh(datetime(2026, 9, 28), NOW, date(2026, 7, 20), empty=False)


def test_twice_a_day_in_the_week_after_a_report():
    # report on Oct 2; fetched Oct 5 evening -> only 12 h of freshness
    assert fc.is_fresh(datetime(2026, 10, 6, 6), NOW, date(2026, 10, 2), empty=False)
    assert not fc.is_fresh(datetime(2026, 10, 5, 20), NOW, date(2026, 10, 2), empty=False)
    # fetched BEFORE the report: stale once 12 h old
    assert not fc.is_fresh(datetime(2026, 10, 1), NOW, date(2026, 10, 2), empty=False)


def test_empty_rechecked_daily():
    assert fc.is_fresh(datetime(2026, 10, 6, 1), NOW, None, empty=True)
    assert not fc.is_fresh(datetime(2026, 10, 5, 11), NOW, None, empty=True)


@pytest.fixture()
def db(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    monkeypatch.setattr(fc, "SessionLocal", sessionmaker(bind=engine, expire_on_commit=False))


def test_first_visit_fetches_then_serves_from_sqlite(db, monkeypatch):
    calls = []
    series = {"basis": "quarter", "periods": ["2026/Q2"], "currency": "USD", "metrics": {"revenue": []}}
    monkeypatch.setattr(fc, "financial_series", lambda c, code, basis: calls.append(code) or series)
    started = []
    monkeypatch.setattr(fc, "_refresh_bg", lambda c, code, basis: started.append(code) or True)
    out = fc.get(None, "US.X", "quarter", now=NOW)
    assert out["periods"] == ["2026/Q2"] and calls == ["US.X"] and out["refreshing"] is False
    out2 = fc.get(None, "US.X", "quarter", now=datetime.now())
    assert calls == ["US.X"] and started == [] and out2["refreshing"] is False  # fresh: no moomoo call
    out3 = fc.get(None, "US.X", "quarter", now=datetime(2030, 1, 1))  # long stale
    assert calls == ["US.X"] and started == ["US.X"] and out3["refreshing"] is True and out3["periods"] == ["2026/Q2"]
