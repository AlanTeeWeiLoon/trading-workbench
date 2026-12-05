"""Followed-trader trades (Mentor's Instagram): each entry is measured against his
rules from bars, the win rate counts only known outcomes, and import upserts."""
from datetime import date, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import TraderTrade
from app.services import trader_service as T


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'trader.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _bars():
    """300 bars of a steady uptrend (+0.5%/day, 8% daily range), then a 5-bar
    dip into EMA30 and a quiet +5% turn-up bar at index 305."""
    out, d, px = [], date(2025, 1, 1), 10.0
    for i in range(306):
        if 300 <= i < 305:
            px *= 0.985
        elif i == 305:
            px *= 1.05
        else:
            px *= 1.005
        out.append({"d": (d + timedelta(days=i)).isoformat(), "o": px * 0.99, "h": px * 1.04,
                    "l": px * 0.96, "c": px, "v": 500.0 if i == 305 else 1000.0})
    c = [b["c"] for b in out]
    for key, n in (("e20", 20), ("e30", 30), ("e50", 50), ("e150", 150)):
        for b, e in zip(out, T._ema(c, n)):
            b[key] = e
    return out


def test_measure_reads_his_rules_on_the_entry_bar():
    bars = _bars()
    entry = bars[305]
    t = TraderTrade(trader="mentor", code="US.X", entry_date=entry["d"], entry_price=entry["c"], qty=int(60000 / entry["c"]))
    m = T.measure(bars, t)
    r = m["rules"]
    assert all(v["ok"] for v in r.values()), r  # the textbook setup meets every rule
    assert r["ema30_touch"]["value"].startswith("5-day low -")
    # a chased entry (cost far above EMA20) and an oversized position fail their rules
    t2 = TraderTrade(trader="mentor", code="US.X", entry_date=entry["d"], entry_price=entry["c"] * 1.2, qty=10_000)
    r2 = T.measure(bars, t2)["rules"]
    assert not r2["near_ema20"]["ok"] and not r2["size"]["ok"]
    assert m["score"] == 9 and m["peak_pct"] >= 0


def test_measure_needs_history_before_the_entry():
    bars = _bars()
    t = TraderTrade(trader="mentor", code="US.X", entry_date=bars[10]["d"], entry_price=bars[10]["c"])
    assert T.measure(bars, t) is None
    t.entry_date = "1999-01-01"
    assert T.measure(bars, t) is None


def test_win_rate_counts_only_known_outcomes():
    rows = [
        {"status": "win", "result_pct": 30.0, "measured": None},
        {"status": "win", "result_pct": 10.0, "measured": None},
        {"status": "loss", "result_pct": -5.0, "measured": None},
        {"status": "closed", "result_pct": None, "measured": None},
        {"status": "open", "result_pct": None, "measured": None},
    ]
    s = T.summary(rows)
    assert (s["wins"], s["losses"], s["known"], s["open"]) == (2, 1, 3, 2)
    assert s["win_rate"] == 67 and s["avg_win_pct"] == 20.0 and s["avg_loss_pct"] == -5.0 and s["payoff"] == 4.0


def test_upsert_keys_on_ticker_cost_and_date(tmp_path):
    with _sf(tmp_path)() as s:
        item = {"code": "ONDS", "entry_price": 8.96, "entry_date": "2025-12-30", "qty": 6000, "status": "open"}
        assert T.upsert(s, "mentor", [item]) == {"added": 1, "updated": 0}
        assert T.upsert(s, "mentor", [{**item, "status": "win", "exit_price": 11.79}]) == {"added": 0, "updated": 1}
        # the same name at the same price on another day is a new trade
        assert T.upsert(s, "mentor", [{**item, "entry_date": "2026-02-02"}]) == {"added": 1, "updated": 0}
        row = s.query(TraderTrade).filter_by(entry_date="2025-12-30").one()
        assert row.code == "US.ONDS" and row.status == "win" and row.exit_price == 11.79
        out = T.to_out(row, None)
        assert out["result_pct"] == 31.6 and out["size"] == 53760


def test_trades_become_source_accuracy_calls(tmp_path):
    from app.db.models import SourceCall
    from app.services.source_calls_service import sync_calls

    with _sf(tmp_path)() as s:
        T.upsert(s, "mentor", [{"code": "ONDS", "name": "Ondas", "entry_price": 8.96, "entry_date": "2025-12-30", "qty": 6000}])
        assert sync_calls(s)["added"] == 1
        c = s.query(SourceCall).one()
        assert (c.source, c.code, c.stance, c.call_date) == ("Mentor Academy", "US.ONDS", "bullish", "2025-12-30")
        assert c.video_id.startswith("trader:") and c.note == "Bought 6,000 @ 8.96 · still holding"
        assert sync_calls(s)["added"] == 0  # idempotent
