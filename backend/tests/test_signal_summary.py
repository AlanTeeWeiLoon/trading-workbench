"""Signal Summary: one verdict per ticker from the live setup, its measured
edge and the blockers. Pure SQLite."""
from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import BacktestStat, StockValuation, TradeChance
from app.schemas import SetupState, SignalPlan
from app.services import signal_summary as S

TODAY = date.today()


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


def _stat(s, code, trades, avg_r, sid="bounce_basic", tf="DAY"):
    s.add(BacktestStat(signature=f"sig-{code}", strategy_id=sid, code=code, timeframe=tf, direction="LONG",
                       settings_json="{}", trades_json="{}", trades=trades, wins=trades // 3,
                       losses=trades - trades // 3, win_rate=round((trades // 3) / trades, 4), avg_r=avg_r,
                       first_run_at="2026-10-01", last_run_at="2026-10-01"))


def _tracked(s, stage="TRIGGERED", bars_since=0, valid=True, as_of=None, hit=None):
    plan = SignalPlan(strategy_id="bounce_basic", direction="LONG", signal_date="2026-10-01", entry=100,
                      planned_entry=100, stop=95, target=112.5, entry_mode="stop", label="Pin bar off the 50 EMA",
                      valid=valid, fill_date="2026-10-02" if stage == "TRIGGERED" else None)
    st = SetupState(code="US.X", timeframe="DAY", stage=stage, note="", as_of=as_of or TODAY.isoformat(),
                    plan=plan, bars_since_exe=bars_since if stage == "TRIGGERED" else None, hit=hit, last_close=101)
    s.add(TradeChance(created_at="2026-10-01", strategy_id="bounce_basic", code="US.X", timeframe="DAY",
                      status=stage, state_json=st.model_dump_json(), anchor_mother_date="2026-10-01"))


def test_fresh_fill_with_proven_edge_is_ready(session):
    _tracked(session)
    _stat(session, "US.A", 300, 0.3)
    _stat(session, "US.X", 40, 0.4)
    session.commit()
    out = S.build(session, "US.X")
    assert out.verdict == "READY" and out.blockers == []
    assert out.setup.tracked and out.setup.entry == 100
    assert (out.edge.status, out.edge.all_trades, out.edge.code_trades) == ("proven", 340, 40)
    assert out.edge.code_avg_r == 0.4


def test_earnings_inside_ten_days_blocks(session):
    _tracked(session)
    _stat(session, "US.A", 300, 0.3)
    session.commit()
    out = S.build(session, "US.X", next_earnings=(TODAY + timedelta(days=5)).isoformat())
    assert out.verdict == "CAUTION" and out.headline.startswith("Earnings in 5 days")
    far = S.build(session, "US.X", next_earnings=(TODAY + timedelta(days=30)).isoformat())
    assert far.verdict == "READY"


def test_unproven_edge_late_fill_and_missed_filter_are_blockers(session):
    _tracked(session, bars_since=5, valid=False)
    _stat(session, "US.A", 20, 0.5)  # too few trades to count
    session.commit()
    out = S.build(session, "US.X")
    assert out.verdict == "CAUTION"
    assert len(out.blockers) == 3
    assert "isn't proven" in out.blockers[0] and "filter missed" in out.blockers[1] and "5 bars ago" in out.blockers[2]


def test_armed_is_wait_and_resolved_is_no_setup(session):
    _tracked(session, stage="ARMED")
    _stat(session, "US.A", 300, 0.3)
    session.commit()
    out = S.build(session, "US.X")
    assert out.verdict == "WAIT" and "breaks 100.00" in out.headline

    session.query(TradeChance).delete()
    _tracked(session, hit="target")
    session.commit()
    assert S.build(session, "US.X").verdict == "NO_SETUP"


def test_edge_status_thresholds():
    assert S.edge_status(99, 0.5) == "unproven"
    assert S.edge_status(100, -0.01) == "negative"
    assert S.edge_status(100, 0.1) == "weak"
    assert S.edge_status(100, 0.3) == "proven"


def test_decide_without_a_setup():
    assert S.decide(None, []) == ("NO_SETUP", "No strategy setup on this ticker right now")


def test_fair_value_is_background_only(session):
    _tracked(session)
    _stat(session, "US.A", 300, 0.3)
    session.add(StockValuation(symbol="X", code="US.X", discount_pct=25.0, bucket="overvalued",
                                imported_at="2026-10-01"))
    session.commit()
    out = S.build(session, "US.X")
    fv = next(r for r in out.reads if r.key == "fair_value")
    assert (fv.tone, fv.measured, fv.value) == ("con", False, "25% overvalued")
    assert out.verdict == "READY"  # unmeasured reads never move the verdict


def test_batch_has_no_reads_and_one_row_per_ticker(session):
    _tracked(session)
    _stat(session, "US.A", 300, 0.3)
    session.add(StockValuation(symbol="X", code="US.X", discount_pct=25.0, bucket="overvalued",
                               imported_at="2026-10-01"))
    session.commit()
    out = S.build_many(session, ["US.X", "US.Y", "US.X"],
                       earnings={"US.X": (TODAY + timedelta(days=3)).isoformat()})
    assert [o.code for o in out] == ["US.X", "US.Y"]
    assert out[0].verdict == "CAUTION" and out[0].reads == []  # earnings map applied, reads skipped
    assert out[1].verdict == "NO_SETUP"


def test_upcoming_earnings_keeps_the_soonest_and_soft_fails():
    class Client:
        def earnings_calendar_range(self, begin, end):
            return [{"security": "US.X", "earnings_date": end}, {"security": "US.X", "earnings_date": begin}]

    out = S.upcoming_earnings(Client(), TODAY)
    assert out == {"US.X": TODAY.isoformat()}

    class Broken:
        def earnings_calendar_range(self, begin, end):
            raise RuntimeError("OpenD down")

    assert S.upcoming_earnings(Broken(), TODAY) == {}


def test_a_losing_short_edge_blocks_and_the_vote_reads_no_effect(session):
    plan = SignalPlan(strategy_id="bounce_basic", direction="SHORT", signal_date="2026-10-01", entry=100,
                      planned_entry=100, stop=105, target=87.5, entry_mode="stop", label="Pin bar", valid=True,
                      fill_date="2026-10-02")
    st = SetupState(code="US.X", timeframe="DAY", stage="TRIGGERED", note="", as_of=TODAY.isoformat(), plan=plan,
                    bars_since_exe=0, last_close=99)
    session.add(TradeChance(created_at="2026-10-01", strategy_id="bounce_basic", code="US.X", timeframe="DAY",
                            status="TRIGGERED", state_json=st.model_dump_json(), anchor_mother_date="2026-10-01"))
    session.add(BacktestStat(signature="s", strategy_id="bounce_basic", code="US.A", timeframe="DAY", direction="SHORT",
                             settings_json="{}", trades_json="{}", trades=500, wins=100, losses=400, win_rate=0.2,
                             avg_r=-0.12, first_run_at="2026-10-01", last_run_at="2026-10-01"))
    session.commit()
    out = S.build(session, "US.X")
    assert out.verdict == "CAUTION" and out.edge.status == "negative"
    assert "loses money in the backtest (-0.12R a trade)" in out.blockers[0]
