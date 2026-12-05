"""Theme momentum (week move from saved daily levels), exposure by theme and
theme peers (services/themes_service.py)."""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.services import themes_service as T


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def row(code, price, chg=0.0):
    return {"code": code, "price": price, "change_pct": chg}


def test_week_move_compares_with_the_level_a_week_back(session):
    T.save_daily(session, [row("A", 100.0), row("B", 50.0)], day="2026-10-05")
    T.save_daily(session, [row("A", 104.0)], day="2026-10-08")
    T.save_daily(session, [row("A", 110.0), row("B", 55.0), row("C", 10.0)], day="2026-10-15")
    T.save_daily(session, [row("A", 121.0)], day="2026-10-15")  # same day: updated, not duplicated
    out = T.week_moves(session, ["A", "B", "C"], today="2026-10-15")
    assert out["A"] == pytest.approx(16.35)  # vs 10-08, the newest day ≥ 7 days back (121 / 104)
    assert out["B"] == pytest.approx(10.0)
    assert "C" not in out  # one day saved: no week yet


def test_week_move_falls_back_to_four_plus_days(session):
    T.save_daily(session, [row("A", 100.0)], day="2026-10-10")
    T.save_daily(session, [row("A", 90.0)], day="2026-10-15")
    assert T.week_moves(session, ["A"], today="2026-10-15") == {"A": pytest.approx(-10.0)}
    T.save_daily(session, [row("B", 100.0)], day="2026-10-13")
    T.save_daily(session, [row("B", 90.0)], day="2026-10-15")
    assert "B" not in T.week_moves(session, ["B"], today="2026-10-15")  # 2 days: too short


class FakeClient:
    def __init__(self, positions, plates, members=None):
        self._positions, self._cache = positions, {}
        for code, pl in plates.items():
            self._cache[f"plates:{code}"] = (float("inf"), pl)
        for code, ms in (members or {}).items():
            self._cache[f"platemem:{code}"] = (float("inf"), ms)

    def positions(self, account):
        return self._positions

    def owner_plates(self, code):
        hit = self._cache.get(f"plates:{code}")
        return hit[1] if hit else []


def _pl(code, name, t="CONCEPT"):
    return {"code": code, "name": name, "type": t}


def test_exposure_weights_each_theme_by_value_and_queues_unknown(monkeypatch):
    queued = []
    monkeypatch.setattr(T, "queue_plates", lambda c, codes: queued.extend(codes))
    monkeypatch.setattr(T, "_peek", lambda c, key: (c._cache.get(key) or (0, None))[1])
    c = FakeClient(
        [{"code": "US.NVDA", "qty": 10, "market_val": 600.0},
         {"code": "US.AMD", "qty": 5, "market_val": 400.0},
         {"code": "US.NEW", "qty": 1, "market_val": 1000.0},
         {"code": "US.GONE", "qty": 0, "market_val": 0.0}],
        {"US.NVDA": [_pl("P1", "AI Chip"), _pl("P2", "Robotics"), _pl("X", "ARK Portfolio"), _pl("Y", "moomoo jp", "OTHER")],
         "US.AMD": [_pl("P1", "AI Chip")]},
    )
    out = T.exposure(c, "real")
    assert out["positions"] == 3 and out["pending"] == ["US.NEW"] and queued == ["US.NEW"]
    assert out["covered_pct"] == 50.0
    assert [(t["name"], t["pct"], t["stocks"]) for t in out["themes"]] == [
        ("AI Chip", 50.0, ["US.NVDA", "US.AMD"]),
        ("Robotics", 30.0, ["US.NVDA"]),
    ]


def test_peers_rank_by_shared_themes(monkeypatch):
    monkeypatch.setattr(T, "queue_sizes", lambda c, codes: None)
    monkeypatch.setattr(T, "_peek", lambda c, key: (c._cache.get(key) or (0, None))[1])
    monkeypatch.setattr(
        T, "stock_themes",
        lambda c, code: {"themes": [{"code": "P1", "name": "AI Chip"}, {"code": "P2", "name": "Robotics"},
                                    {"code": "P3", "name": "Data Center"}], "baskets": []},
    )
    c = FakeClient([], {}, {
        "P1": [{"code": "US.NVDA"}, {"code": "US.AMD", "name": "AMD"}, {"code": "US.TSLA"}],
        "P2": [{"code": "US.NVDA"}, {"code": "US.TSLA"}, {"code": "US.AMD", "name": "AMD"}],
        "P3": [{"code": "US.AMD", "name": "AMD"}, {"code": "US.ORCL"}],
    })
    out = T.peers(c, "US.NVDA")
    assert [(p["code"], p["count"]) for p in out] == [("US.AMD", 3), ("US.TSLA", 2)]  # ORCL shares 1: left out
    assert out[0]["shared"] == ["AI Chip", "Robotics", "Data Center"]
