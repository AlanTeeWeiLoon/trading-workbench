"""Watchlist Health: stage-fit rules, the per-stock checks, staleness tracking."""
from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import WatchlistMembership
from app.schemas import ValuationOut
from app.services import tasks_service
from app.services import watchlist_health as W


def test_stage_fit():
    assert W.stage_fit("Ready", -4.0, "Bullish")[0] == "Wait for Price"  # discount gone
    assert W.stage_fit("Ready", -20.0, "Bearish")[0] == "Wait for Turn"  # trend broke
    assert W.stage_fit("Ready", -20.0, "Bullish") is None
    assert W.stage_fit("Wait for Turn", -25.0, "Strong Bullish")[0] == "Ready"  # turned up
    assert W.stage_fit("Wait for Turn", -2.0, "Bearish")[0] == "Wait for Price"
    assert W.stage_fit("Wait for Price", -12.0, "Bearish")[0] == "Wait for Turn"
    assert W.stage_fit("Wait for Price", -12.0, "Bullish")[0] == "Ready"
    assert W.stage_fit("Wait for Price", 20.0, "Bullish") is None
    assert W.stage_fit("Inbox", -50.0, "Bullish") is None  # the Inbox is decided by hand
    assert W.stage_fit("Ready", None, "Bullish") is None  # no fair value: no opinion


@pytest.fixture
def sf(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'wl.db'}")
    Base.metadata.create_all(engine)
    S = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(W, "SessionLocal", S)
    return S


class _Client:
    def __init__(self, groups):
        self.groups = groups

    def watchlists(self):
        return self.groups

    def positions(self, acct):
        return [{"code": "US.MSFT", "qty": 5}] if acct == "real" else []

    def price_reminders(self):
        return [{"code": "US.LLY", "enable": True}, {"code": "US.NOW", "enable": False}]


def _g(name, *codes):
    return {"name": name, "items": [{"code": c, "name": c[3:]} for c in codes]}


def test_build_flags_each_rule(sf, monkeypatch):
    disc = {"US.LLY": -20.0, "US.NOW": -45.0, "US.MA": 20.0}
    monkeypatch.setattr(W.valuation_service, "get_for_codes",
                        lambda s, codes: {c: ValuationOut(symbol=c[3:], code=c, discount_pct=disc[c], moat="WIDE") for c in codes if c in disc})
    verdict = {"US.LLY": "Strong Bullish", "US.NOW": "Strong Bullish", "US.MA": "Bullish"}
    monkeypatch.setattr(W.tech_signals, "read", lambda c, s, code, fetch=False: {"available": code in verdict, "verdict": verdict.get(code)})
    groups = [_g("Ready", "US.LLY"), _g("Wait for Turn", "US.NOW"), _g("Wait for Price", "US.MA", "US.MSFT"),
              _g("Inbox"), _g("Trade Setups"), _g("Valued", "US.MA")]
    out = W.build(_Client(groups))
    by = {i["code"]: {f["kind"] for f in i["flags"]} for i in out["items"]}
    assert by["US.LLY"] == set()  # in Ready, cheap, bullish, has an alert: clean
    assert by["US.NOW"] == {"no_alert", "stage"}  # disabled alert doesn't count; turned up -> Ready
    assert next(f for i in out["items"] if i["code"] == "US.NOW" for f in i["flags"] if f["kind"] == "stage")["to"] == "Ready"
    assert by["US.MA"] == {"duplicate", "legacy", "no_alert"}
    assert "held" in by["US.MSFT"] and "no_alert" not in by["US.MSFT"]
    assert out["stages_ready"] and out["legacy_lists"] == [{"name": "Valued", "count": 1}]
    assert out["flagged"] == 3 and 0 <= out["score"] < 100


def test_stale_after_the_stage_limit_and_pairs_mirror_the_lists(sf, monkeypatch):
    monkeypatch.setattr(W.valuation_service, "get_for_codes", lambda s, codes: {})
    monkeypatch.setattr(W.tech_signals, "read", lambda *a, **k: {"available": False})
    old = (date.today() - timedelta(days=9)).isoformat()
    with sf() as s:
        s.add(WatchlistMembership(group_name="Inbox", code="US.IBM", first_seen=old))
        s.add(WatchlistMembership(group_name="Inbox", code="US.GONE", first_seen=old))
        s.commit()
    out = W.build(_Client([_g("Inbox", "US.IBM", "US.NEW")] + [_g(n) for n in W.STAGE_NAMES[1:]]))
    by = {i["code"]: {f["kind"] for f in i["flags"]} for i in out["items"]}
    assert by["US.IBM"] == {"stale"} and by["US.NEW"] == set()
    with sf() as s:
        assert {r.code for r in s.query(WatchlistMembership)} == {"US.IBM", "US.NEW"}  # GONE forgotten


def test_weekly_review_task_on_weekends_only(sf):
    sat = date(2026, 11, 7)
    with sf() as s:
        s.add(WatchlistMembership(group_name="Inbox", code="US.IBM", first_seen=(sat - timedelta(days=10)).isoformat()))
        s.commit()
        assert tasks_service._watchlist_tasks(s, date(2026, 11, 5)) == []
        t = tasks_service._watchlist_tasks(s, sat)[0]
    assert t.key == "watchlist-review:2026-W45" and t.href == "#/watchlist/health"
    assert "1 in the Inbox" in t.detail and "1 past" in t.detail
