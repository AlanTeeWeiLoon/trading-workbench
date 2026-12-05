"""Inbox Ideas: slot sharing across hint kinds, dismissals, and the daily
Daily Review task (pure SQLite)."""
import json
from datetime import date

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.database import Base
from app.db.models import AppSetting, WatchlistMembership
from app.services import inbox_suggest as I
from app.services import tasks_service


@pytest.fixture()
def maker(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    mk = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(I, "SessionLocal", mk)
    return mk


class FakeClient:
    def watchlists(self):
        return [{"name": "Inbox", "items": [{"code": "US.ONLIST"}]}]

    def positions(self, acct):
        return [{"code": "US.HELD", "qty": 5}]


def _h(kind, text="t", d="2026-11-13"):
    return {"kind": kind, "weight": I.WEIGHT[kind], "text": text, "date": d}


def test_build_shares_slots_and_skips_listed_and_held(maker, monkeypatch):
    many = [(f"US.C{i}", _h("consensus", f"c{i}")) for i in range(15)]
    monkeypatch.setattr(I, "_consensus_hints", lambda today: many + [("US.ONLIST", _h("consensus"))])
    monkeypatch.setattr(I, "_source_hints", lambda s, today: [("US.C0", _h("source")), ("US.HELD", _h("source"))])
    monkeypatch.setattr(I, "_value_hints", lambda s, today: [("US.CHEAP", _h("value"))])
    monkeypatch.setattr(I, "_theme_hints", lambda c, s: [("US.HOT", _h("theme"))])
    monkeypatch.setattr(I, "_fresh_codes", lambda s, today: [])
    data = I.build(FakeClient())
    codes = [i["code"] for i in data["items"]]
    assert codes[0] == "US.C0"  # two kinds agree: first
    assert data["items"][0]["score"] == 5
    assert "US.CHEAP" in codes and "US.HOT" in codes  # not crowded out
    assert "US.ONLIST" not in codes and "US.HELD" not in codes
    assert len(codes) == I.MAX_ITEMS


def test_dismiss_hides_and_task_lists_the_rest(maker, monkeypatch):
    today = date.today().isoformat()
    items = [{"code": c, "symbol": c[3:], "name": None, "score": 3, "kinds": ["consensus"],
              "reasons": [_h("consensus", f"why {c}")], "latest": today} for c in ("US.AAA", "US.BBB", "US.CCC")]
    with maker() as s:
        s.add(AppSetting(key=I.KEY, value=json.dumps({"day": today, "built_at": "x", "items": items})))
        # BBB went on a list after the build; an OLD mirror row must not hide CCC
        s.add(WatchlistMembership(group_name="Inbox", code="US.BBB", first_seen=today))
        s.add(WatchlistMembership(group_name="Ready", code="US.CCC", first_seen="2026-01-01"))
        s.commit()
    I.dismiss("US.AAA")
    with maker() as s:
        assert [i["code"] for i in I.visible(s)] == ["US.BBB", "US.CCC"]
        tasks = tasks_service._inbox_tasks(s, date.today())
    assert len(tasks) == 1 and [x.label for x in tasks[0].items] == ["CCC"]
    assert tasks[0].href == "#/watchlist/ideas"


def test_entry_stage_follows_the_health_rules():
    from app.services.watchlist_health import entry_stage

    assert entry_stage(-25, "Bearish", None, True)[0] == "Trade Setups"  # a fresh fill wins
    assert entry_stage(-15, "Bullish", None, False)[0] == "Ready"
    assert entry_stage(-15, "Bearish", None, False)[0] == "Wait for Turn"
    assert entry_stage(-15, None, None, False)[0] == "Wait for Turn"
    assert entry_stage(5, "Bullish", "WIDE", False)[0] == "Wait for Price"
    assert entry_stage(5, "Bullish", None, False) is None  # no moat, not cheap: Inbox
    assert entry_stage(None, "Bullish", "WIDE", False) is None  # no fair value: Inbox
