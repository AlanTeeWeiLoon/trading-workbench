"""Restart-proof client cache: a persisted read survives a memory wipe, an
expired one is fetched again, values round-trip exactly, and the earnings
calendar TTL depends on whether the day is final."""
import math
import time
from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.db.database as database
from app.db.database import Base
from app.moomoo_client import MoomooClient, _calendar_ttl


@pytest.fixture()
def client(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine, expire_on_commit=False))
    c = MoomooClient.__new__(MoomooClient)
    c._cache = {}
    return c


def test_persisted_value_survives_a_restart(client):
    calls = []
    value = [{"eps": 1.25, "nan": float("nan"), "big": 54229000000.0}]
    produce = lambda: calls.append(1) or value  # noqa: E731
    assert client._cached("k", 3600, produce, persist=True) is value
    client._cache.clear()  # what a backend restart does
    again = client._cached("k", 3600, produce, persist=True)
    assert len(calls) == 1
    assert again[0]["eps"] == 1.25 and again[0]["big"] == 54229000000.0 and math.isnan(again[0]["nan"])


def test_expired_value_is_fetched_again(client):
    calls = []
    client._cached("k", 0.01, lambda: calls.append(1) or "old", persist=True)
    time.sleep(0.05)
    client._cache.clear()
    assert client._cached("k", 60, lambda: calls.append(1) or "new", persist=True) == "new"
    assert len(calls) == 2


def test_memory_only_reads_are_not_persisted(client):
    calls = []
    client._cached("live", 60, lambda: calls.append(1) or 1)
    client._cache.clear()
    client._cached("live", 60, lambda: calls.append(1) or 2)
    assert len(calls) == 2


def test_calendar_ttl_final_days_long_recent_short():
    old = (date.today() - timedelta(days=10)).isoformat()
    recent = (date.today() - timedelta(days=1)).isoformat()
    future = (date.today() + timedelta(days=5)).isoformat()
    assert _calendar_ttl(old) == 30 * 86_400.0
    assert _calendar_ttl(recent) == 21_600.0 and _calendar_ttl(future) == 21_600.0
