"""Measuring the Buy Zone: verdict changes are logged once, scored from cached
bars vs SPY at 1 / 3 / 6 months, and rolled up per verdict."""
import json
from datetime import date, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import Candle, QmiResult, QmiVerdictLog
from app.services import buyzone_service as B


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'bz.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _res(verdict, day="2026-01-05", price=100.0, iv=125.0):
    return {"verdict": verdict, "checked_at": f"{day}T09:00:00", "price": price,
            "valuation": {"value": iv}, "trend": "uptrend_dip"}


def _bars(s, code, start, closes):
    d = date.fromisoformat(start)
    for c in closes:
        while d.weekday() >= 5:
            d += timedelta(days=1)
        s.add(Candle(code=code, period="K_DAY", time_key=f"{d} 00:00:00", open=c, high=c, low=c, close=c, volume=1))
        d += timedelta(days=1)


def test_only_a_changed_verdict_is_a_new_call(tmp_path):
    with _sf(tmp_path)() as s:
        assert B.log_verdict(s, "US.A", _res("watchlist"))
        s.flush()
        assert not B.log_verdict(s, "US.A", _res("watchlist", "2026-01-06"))  # same verdict, re-checked
        assert B.log_verdict(s, "US.A", _res("buy_zone", "2026-01-07"))
        s.flush()
        assert not B.log_verdict(s, "US.B", _res("incomplete"))  # not a call
        rows = s.query(QmiVerdictLog).order_by(QmiVerdictLog.id).all()
        assert [(r.verdict, r.logged_on) for r in rows] == [("watchlist", "2026-01-05"), ("buy_zone", "2026-01-07")]
        assert rows[1].value_gap == -20.0  # 100 vs 125


def test_scored_vs_spy_at_each_horizon(tmp_path):
    with _sf(tmp_path)() as s:
        B.log_verdict(s, "US.A", _res("buy_zone"))
        # stock +1 per bar from 100; SPY +0.5 per bar from 100
        _bars(s, "US.A", "2026-01-05", [100 + i for i in range(130)])
        _bars(s, "US.SPY", "2026-01-05", [100 + i * 0.5 for i in range(130)])
        s.flush()
        B.score_open(s)
        r = s.query(QmiVerdictLog).one()
        assert r.base_date == "2026-01-05" and r.base_close == 100 and r.spy_base == 100
        assert (r.r1m, r.x1m) == (21.0, 10.5)  # bar 21: 121 vs SPY 110.5
        assert (r.r3m, r.x3m) == (63.0, 31.5)
        assert (r.r6m, r.x6m) == (126.0, 63.0)
        assert r.status == "done"


def test_open_until_the_bars_reach_the_horizon(tmp_path):
    with _sf(tmp_path)() as s:
        B.log_verdict(s, "US.A", _res("buy_zone"))
        _bars(s, "US.A", "2026-01-05", [100 + i for i in range(30)])
        _bars(s, "US.SPY", "2026-01-05", [100.0] * 30)
        s.flush()
        B.score_open(s)
        r = s.query(QmiVerdictLog).one()
        assert r.r1m == 21.0 and r.r3m is None and r.status == "open"


def test_report_syncs_stored_results_and_shows_buy_zone_so_far(tmp_path):
    with _sf(tmp_path)() as s:
        s.add(QmiResult(code="US.A", checked_at="2026-01-05T09:00:00", verdict="buy_zone",
                        result_json=json.dumps(_res("buy_zone"))))
        s.add(QmiResult(code="US.B", checked_at="2026-01-05T09:00:00", verdict="not_great",
                        result_json=json.dumps(_res("not_great"))))
        _bars(s, "US.A", "2026-01-05", [100, 104, 110])
        _bars(s, "US.B", "2026-01-05", [50, 50, 50])
        _bars(s, "US.SPY", "2026-01-05", [100, 101, 102])
        s.flush()
        out = B.report(s)
        assert out["total"] == 2 and out["status"] == "collecting"
        g = {x["verdict"]: x for x in out["groups"]}
        assert g["buy_zone"]["calls"] == 1 and g["not_great"]["calls"] == 1
        [call] = out["buy_zone_calls"]
        assert (call["code"], call["bars"], call["ret_now"], call["excess_now"]) == ("US.A", 2, 10.0, 8.0)
        # a second report doesn't double-log
        assert B.report(s)["total"] == 2


def test_status_needs_enough_calls_on_both_sides():
    bz = [5.0 + (i % 3) for i in range(30)]
    rest = [0.0 + (i % 3) for i in range(30)]
    assert B._status(bz[:29], rest) == "collecting"
    assert B._status(bz, rest) == "helps"
    assert B._status(rest, bz) == "backwards"
