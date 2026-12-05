"""Read Evidence (Signal Summary phase 3): the ledger records a live setup
once with its reads, scores it from cached bars, and promotes a read only
when its effect clears the bar. Pure SQLite."""
from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import BacktestStat, SetupEvidence, StockValuation, TradeChance
from app.schemas import SetupState, SignalPlan
from app.services import evidence_service as E
from app.services import signal_summary as S

TODAY = date.today()


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


def _tracked(s, code="US.X", stage="TRIGGERED"):
    plan = SignalPlan(strategy_id="bounce_basic", direction="LONG", signal_date="2026-10-01", entry=100,
                      planned_entry=100, stop=95, target=112.5, entry_mode="stop", label="Pin bar", valid=True,
                      fill_date="2026-10-02")
    st = SetupState(code=code, timeframe="DAY", stage=stage, note="", as_of=TODAY.isoformat(), plan=plan,
                    bars_since_exe=0, last_close=101)
    s.add(TradeChance(created_at="2026-10-01", strategy_id="bounce_basic", code=code, timeframe="DAY",
                      status=stage, state_json=st.model_dump_json(), anchor_mother_date="2026-10-01"))


def _stat(s):
    s.add(BacktestStat(signature="sig", strategy_id="bounce_basic", code="US.A", timeframe="DAY", direction="LONG",
                       settings_json="{}", trades_json="{}", trades=300, wins=100, losses=200, win_rate=0.33,
                       avg_r=0.3, first_run_at="2026-10-01", last_run_at="2026-10-01"))


def _ev(s, i, r, **reads):
    s.add(SetupEvidence(code=f"US.E{i}", strategy_id="bounce_basic", timeframe="DAY", direction="LONG",
                        anchor_date="2026-09-01", first_seen="2026-09-01", stage_seen="TRIGGERED",
                        status="scored", result_r=r, result="target" if r > 0 else "stop", **reads))


def test_summary_records_a_live_setup_once_with_its_reads(session):
    _tracked(session)
    _stat(session)
    session.add(StockValuation(symbol="X", code="US.X", discount_pct=-20.0, bucket="undervalued",
                               imported_at="2026-10-01"))
    session.commit()
    S.build(session, "US.X", next_earnings=(TODAY + timedelta(days=4)).isoformat())
    session.commit()
    S.build_many(session, ["US.X"])
    session.commit()
    (row,) = session.execute(select(SetupEvidence)).scalars().all()
    assert (row.anchor_date, row.stage_seen, row.entry, row.stop) == ("2026-10-01", "TRIGGERED", 100, 95)
    assert (row.fair_discount, row.days_to_earnings, row.channels, row.status) == (-20.0, 4, "none", "open")
    assert E.classify(row, "fair_value") == "fav" and E.classify(row, "earnings") == "bad"


def test_status_needs_both_sides_then_a_clear_gap(session):
    for i in range(29):
        _ev(session, i, 1.0, fair_discount=-20.0)
        _ev(session, 100 + i, -1.0, fair_discount=25.0)
    session.commit()
    assert E.effects(session)["fair_value"][0] == "collecting"
    _ev(session, 50, 1.0, fair_discount=-20.0)
    _ev(session, 150, -1.0, fair_discount=25.0)
    session.commit()
    status, buckets = E.effects(session)["fair_value"]
    assert status == "helps"
    fav = next(b for b in buckets if b.key == "fav")
    assert (fav.n, fav.avg_r, fav.win_rate) == (30, 1.0, 1.0)


def test_mixed_results_are_no_effect():
    fav = [1.0, -1.0] * 20
    bad = [1.0, -1.0] * 20
    assert E._status(fav, bad) == "no_effect"
    assert E._status(bad, [2.0] * 40) == "backwards"


def test_a_promoted_read_against_the_setup_becomes_a_blocker(session):
    for i in range(30):
        _ev(session, i, 1.0, fair_discount=-20.0)
        _ev(session, 100 + i, -1.0, fair_discount=25.0)
    _tracked(session)
    _stat(session)
    session.add(StockValuation(symbol="X", code="US.X", discount_pct=40.0, bucket="highlyOvervalued",
                               imported_at="2026-10-01"))
    session.commit()
    out = S.build(session, "US.X")
    assert out.verdict == "CAUTION"
    assert any("Fair Value argues against it" in b for b in out.blockers)
    fv = next(r for r in out.reads if r.key == "fair_value")
    assert fv.measured and "proven on tracked setups" in fv.note


def test_score_open_resolves_fails_and_waits(session, monkeypatch):
    def row(code, first_seen):
        session.add(SetupEvidence(code=code, strategy_id="bounce_basic", timeframe="DAY", direction="LONG",
                                  anchor_date="2026-09-01", first_seen=first_seen, stage_seen="ARMED"))
    row("US.WIN", TODAY.isoformat())
    row("US.GONE", TODAY.isoformat())
    row("US.OLD", (TODAY - timedelta(days=45)).isoformat())
    row("US.WAIT", TODAY.isoformat())
    session.commit()
    monkeypatch.setattr(E, "read_cached", lambda *a, **k: [])
    monkeypatch.setattr(E, "drop_unsettled", lambda rows: rows)
    monkeypatch.setattr(E, "bars_from_rows", lambda rows, tf: [object()] * 60)
    stages = {"US.WIN": "TRIGGERED", "US.GONE": "FAILED", "US.OLD": "ARMED", "US.WAIT": "ARMED"}

    def fake_eval(bars, code, tf, sid, anchor):
        extra = {"result": "target", "result_r": 2.5, "result_date": "2026-10-03"} if code == "US.WIN" else {}
        return SetupState(code=code, timeframe=tf, stage=stages[code], note="", **extra)

    monkeypatch.setattr(E, "evaluate_plan_setup", fake_eval)
    assert E.score_open(session, TODAY) == 1
    got = {r.code: (r.status, r.result_r) for r in session.execute(select(SetupEvidence)).scalars()}
    assert got == {"US.WIN": ("scored", 2.5), "US.GONE": ("failed", None), "US.OLD": ("failed", None),
                   "US.WAIT": ("open", None)}
    assert E.score_open(session, TODAY) == 0  # checked once a day


def test_report_counts(session):
    _ev(session, 1, 1.0)
    session.add(SetupEvidence(code="US.O", strategy_id="bounce", timeframe="DAY", direction="LONG",
                              anchor_date="2026-09-01", first_seen="2026-08-30", stage_seen="ARMED"))
    session.commit()
    rep = E.report(session)
    assert (rep.total, rep.scored, rep.open, rep.since, rep.min_n) == (2, 1, 1, "2026-08-30", 30)
    assert {r.read for r in rep.reads} == {"indicators", "fair_value", "channels", "earnings"}
