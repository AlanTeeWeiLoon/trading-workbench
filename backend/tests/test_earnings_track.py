"""Earnings Track Record: report de-duplication, the beat tally, the next-report
lookup and the 'if it beats by its usual margin' projection."""
from datetime import date

from app.db.models import EarningsResult
from app.services import earnings_track as et


def _row(d, period, ea, ee, ra, re_, move=None, rx=None):
    return EarningsResult(
        code="US.X", report_date=d, period=period, eps_actual=ea, eps_est=ee,
        rev_actual=ra, rev_est=re_, implied_move=move, reaction_pct=rx,
    )


def test_report_events_dedupes_and_drops_future():
    hist = [
        {"pub_trading_day_str": "2026-09-30", "period_text": "2026/Q4", "predict_vola_ratio_newest": 7.2, "option_iv_crush": 5.6},
        {"pub_trading_day_str": "2026-09-30", "period_text": "2026/Q4", "predict_vola_ratio_newest": 7.2},
        {"pub_trading_day_str": "2026-06-24", "period_text": "2026/Q3", "predict_vola_ratio_newest": float("nan")},
        {"pub_trading_day_str": "2026-12-17", "period_text": "2027/Q1"},
    ]
    ev = et.report_events(hist, "2026-10-06")
    assert [e["date"] for e in ev] == ["2026-09-30", "2026-06-24"]
    assert ev[0]["period"] == "2026Q4" and ev[0]["implied_move"] == 7.2
    assert ev[1]["implied_move"] is None  # NaN is dropped


def test_calendar_numbers_picks_the_code():
    rows = [
        {"security": "US.Y", "eps_actual": 1},
        {"security": "US.X", "period_text": "2026Q4", "eps_actual": 2.0, "eps_predict": 1.5,
         "revenue_actual": 110.0, "revenue_predict": 100.0},
    ]
    n = et.calendar_numbers(rows, "US.X")
    assert n["eps_actual"] == 2.0 and n["rev_est"] == 100.0 and n["period"] == "2026Q4"
    assert et.calendar_numbers(rows, "US.Z") is None


def test_summarize_tally_reaction_and_projection():
    rows = [
        _row("2026-09-30", "2026Q4", 1.10, 1.00, 105, 100, move=8.0, rx=-0.05),  # double beat, fell
        _row("2026-06-24", "2026Q3", 1.00, 1.00, 99, 100, move=6.0, rx=0.07),  # met EPS, missed rev, beyond implied
        _row("2026-03-18", "2026Q2", 0.90, 1.00, 102, 100, move=5.0, rx=0.02),  # missed EPS
        _row("2025-12-17", "2026Q1", 1.20, 1.00, 110, 100),
        _row("2025-09-23", "2025Q4", 0.80, 0.70, 90, 85),  # the year-ago quarter for 2026Q4
    ]
    nxt = {"date": "2026-12-17", "period": "2026Q4", "pub_type": "AFTER", "eps_est": 1.0, "rev_est": 100.0}
    out = et.summarize("US.X", rows, nxt, filling=False)
    eps, rev = out["stats"]["eps"], out["stats"]["rev"]
    assert (eps["beat"], eps["met"], eps["missed"], eps["n"]) == (3, 1, 1, 5)
    assert (rev["beat"], rev["missed"]) == (4, 1)
    assert out["stats"]["double_beats"] == 3
    assert out["stats"]["beat_but_fell"] == 1
    assert out["stats"]["beyond_implied"] == 1 and out["stats"]["implied_n"] == 3
    assert out["reports"][0]["date"] == "2026-09-30"
    # wrong period -> no year-ago; this "2026Q4" next maps to the 2025Q4 row
    n = out["next"]
    assert abs(n["eps_yoy"] - (1.0 / 0.80 - 1)) < 1e-9
    # median EPS surprise of +10%, +0%, -10%, +20%, +14.3% -> +10%
    assert abs(n["eps_if_usual"] - 1.10) < 1e-9


def test_projection_needs_four_reports():
    rows = [_row("2026-09-30", "2026Q4", 1.1, 1.0, 105, 100)]
    out = et.summarize("US.X", rows, {"date": "2026-12-17", "eps_est": 1.0, "rev_est": 100.0}, filling=True)
    assert out["next"]["eps_if_usual"] is None and out["filling"] is True


class _Client:
    def __init__(self, weeks):
        self.weeks = weeks
        self.calls = []

    def earnings_calendar_range(self, begin, end):
        self.calls.append(begin)
        return self.weeks.get(begin, [])

    def earnings_calendar_on(self, d):
        self.calls.append(d)
        return self.weeks.get(d, [])


def test_find_next_scans_the_usual_cadence_weeks():
    # last report 2026-09-30; week 11 starts 2026-12-16
    row = {"security": "US.X", "earnings_date": "2026-12-17", "period_text": "2027Q1",
           "eps_predict": 9.5, "revenue_predict": 60e9, "pub_type": "AFTER"}
    c = _Client({"2026-12-16": [row]})
    n = et.find_next(c, "US.X", [], "2026-09-30", date(2026, 10, 6))
    assert n["date"] == "2026-12-17" and n["eps_est"] == 9.5 and n["period"] == "2027Q1"


def test_find_next_prefers_a_listed_future_date():
    row = {"security": "US.X", "earnings_date": "2026-11-05", "eps_predict": 2.0}
    c = _Client({"2026-11-05": [row]})
    hist = [{"pub_trading_day_str": "2026-11-05"}, {"pub_trading_day_str": "2026-08-05"}]
    n = et.find_next(c, "US.X", hist, "2026-08-05", date(2026, 10, 6))
    assert n["date"] == "2026-11-05" and c.calls == ["2026-11-05"]


def test_gaap_vs_adjusted_gaps_flag_the_eps_record():
    # PEP-like: GAAP EPS far under an adjusted consensus while revenue is in line
    rows = [
        _row("2025-10-09", "2025Q3", 1.90, 2.27, 239.4, 238.4),
        _row("2025-07-17", "2025Q2", 0.92, 2.03, 227.3, 223.0),
        _row("2025-04-24", "2025Q1", 1.48, 1.49, 179.2, 177.3),
        _row("2025-02-04", "2024Q4", 1.96, 1.94, 277.8, 278.9),
    ]
    out = et.summarize("US.X", rows, {"date": "2026-01-01", "eps_est": 2.0, "rev_est": 250.0}, filling=False)
    assert out["stats"]["basis_gaps"] == 2 and out["stats"]["eps_comparable"] is False
    assert [r["basis_gap"] for r in out["reports"]] == [True, True, False, False]
    assert out["next"]["eps_if_usual"] is None  # projection withheld
    assert out["next"]["eps_yoy"] is None
    assert out["next"]["rev_if_usual"] is not None
    # a real miss WITH a revenue miss is not a basis gap
    assert not et.basis_gap(_row("d", "p", 0.8, 1.0, 95, 100))


# ---- phase 2: estimate revisions --------------------------------------------

import pytest  # noqa: E402
from sqlalchemy import create_engine, select  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.db.database import Base  # noqa: E402
from app.db.models import EarningsEstimate  # noqa: E402


@pytest.fixture()
def db(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(et, "SessionLocal", maker)
    return maker


def _est(as_of, eps, rev, period="2027Q1"):
    return EarningsEstimate(code="US.X", period=period, report_date="2026-12-17", as_of=as_of, eps_est=eps, rev_est=rev)


def test_revisions_compare_with_the_reading_n_days_back():
    ests = [_est("2026-08-01", 2.00, 100.0), _est("2026-09-01", 2.10, 101.0), _est("2026-09-30", 2.20, 103.0), _est("2026-10-06", 2.31, 103.0)]
    r = et.revisions(ests, date(2026, 10, 6))
    assert abs(r["eps_rev_7d"] - (2.31 / 2.10 - 1)) < 1e-9  # newest reading <= Sep 29 is Sep 1
    assert abs(r["eps_rev_30d"] - (2.31 / 2.10 - 1)) < 1e-9
    assert r["eps_rev_90d"] is None  # nothing on file 90+ days back yet
    assert r["est_since"] == "2026-08-01" and r["est_points"] == 4
    assert len(r["est_history"]) == 4


def test_revisions_are_none_until_the_ledger_is_old_enough():
    r = et.revisions([_est("2026-10-05", 2.0, 100.0), _est("2026-10-06", 2.1, 100.0)], date(2026, 10, 6))
    assert r["eps_rev_7d"] is None and r["eps_rev_30d"] is None and r["est_points"] == 2


def test_record_estimates_one_row_per_day(db):
    item = {"code": "US.X", "period": "2027Q1", "date": "2026-12-17", "eps_est": 2.0, "rev_est": 100.0}
    et.record_estimates([item], date(2026, 10, 6))
    et.record_estimates([{**item, "eps_est": 2.1}], date(2026, 10, 6))  # same day: overwrite
    et.record_estimates([{**item, "eps_est": 2.2}], date(2026, 10, 7))
    et.record_estimates([{**item, "period": None}], date(2026, 10, 7))  # skipped
    with db() as s:
        rows = s.scalars(select(EarningsEstimate).order_by(EarningsEstimate.as_of)).all()
    assert [(r.as_of, r.eps_est) for r in rows] == [("2026-10-06", 2.1), ("2026-10-07", 2.2)]


def test_sweep_skips_reported_rows(db):
    class C:
        def earnings_calendar_range(self, begin, end, list_types=None):
            assert list_types == ["WATCHLIST", "POSITION"]
            if begin != "2026-10-05":
                return []
            return [
                {"security": "US.A", "earnings_date": "2026-10-08", "period_text": "2026Q3", "eps_predict": 2.27, "revenue_predict": 25e9},
                {"security": "US.B", "earnings_date": "2026-10-06", "period_text": "2026Q3", "eps_actual": 1.0, "eps_predict": 0.9},
                {"security": "US.C", "earnings_date": "2026-10-05", "period_text": "2026Q3", "eps_predict": 0.5},  # in the past
            ]

    assert et.sweep_estimates(C(), date(2026, 10, 6), weeks=2) == 1
    with db() as s:
        assert [r.code for r in s.scalars(select(EarningsEstimate)).all()] == ["US.A"]


# ---- phase 3: measured report-day gap risk ----------------------------------


def test_typical_move_needs_three_reports_and_uses_the_newest_four():
    assert et.typical_move([0.05, -0.03, None]) is None
    assert abs(et.typical_move([0.10, -0.02, 0.03, -0.05, 0.50]) - 0.05) < 1e-9


def test_gap_risk_rises_with_move_over_stop():
    low = et.gap_risk(0.02, 0.06)  # ratio 0.33
    high = et.gap_risk(0.12, 0.06)  # ratio 2.0
    assert low["down_past"] < high["down_past"] and low["worse_than_1_5r"] < high["worse_than_1_5r"]
    assert abs(high["ratio"] - 2.0) < 1e-9
    assert et.gap_risk(None, 0.05) is None and et.gap_risk(0.05, 0) is None


def test_earnings_blocker_adds_the_measured_gap_risk():
    from app.schemas import SummaryEdge, SummarySetup
    from app.services.signal_summary import blockers_for

    s = SummarySetup.model_construct(
        strategy="Bounce", strategy_id="bounce", timeframe="DAY", direction="LONG", stage="ARMED",
        entry=100.0, stop=95.0, valid=True, bars_since=None, as_of=None,
    )
    edge = SummaryEdge.model_construct(status="proven", all_trades=500, all_avg_r=0.3)
    plain = blockers_for(s, edge, "2026-10-10", date(2026, 10, 6))
    rich = blockers_for(s, edge, "2026-10-10", date(2026, 10, 6), typical_move=0.08)
    assert plain[0].startswith("Earnings in 4 days") and "report-day move" not in plain[0]
    assert "±8.0%, 1.6× this stop" in rich[0] and "22% of reports" in rich[0]


def test_fill_gaps_adds_statement_quarters_between_listed_reports():
    from app.services.earnings_track import fill_gaps

    rep = lambda per, d: {"date": d, "period": per, "eps_actual": 1.0, "rev_actual": 1.0}  # noqa: E731
    reports = [rep("2026Q3", "2026-11-12"), rep("2025Q3", "2025-11-13"), rep("2025Q2", "2025-08-14")]
    fin = {"metrics": {
        "eps": [{"period": p, "value": 0.2} for p in ("2025/Q2", "2025/Q3", "2025/Q4", "2026/Q1", "2026/Q2")],
        "revenue": [{"period": "2026/Q2", "value": 5.5e9}],
    }}
    out = fill_gaps(reports, fin)
    assert [r["period"] for r in out] == ["2026Q3", "2026Q2", "2026Q1", "2025Q4", "2025Q3", "2025Q2"]
    q2 = out[1]
    assert q2["date"] is None and q2["source"] == "statements" and q2["rev_actual"] == 5.5e9 and q2["eps_est"] is None
    # nothing outside the listed range, and no statements = unchanged
    assert fill_gaps(reports, {"metrics": {"eps": [{"period": "2027/Q1", "value": 1}]}}) == reports
    assert fill_gaps(reports, None) == reports
