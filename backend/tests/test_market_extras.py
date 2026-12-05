"""On-demand moomoo data checks: each kind is compacted from the SDK's shape,
saved one row per code x kind (overwritten, never growing), and a failed check
keeps the last saved answer."""
import pandas as pd
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import MarketExtra
from app.moomoo_client import MoomooError
from app.services import market_extras as X


class FakeClient:
    def __init__(self, fail=()):
        self.fail = set(fail)
        self.calls = []

    def extra(self, method, *args, **kwargs):
        self.calls.append(method)
        if method in self.fail:
            raise MoomooError("rate limited")
        if method == "get_research_morningstar_report":
            return ({"rating_type": "QUALITATIVE", "star_rating": 4, "fair_value": 310.0,
                     "fair_value_content": {"context": "FV text", "update_time_str": "2026-08-26"},
                     "economic_moat_label": "Wide", "uncertainty_label": "Very High",
                     "bull_say": [{"context": "AI demand"}], "bear_say": [{"context": ""}],
                     "analyst_note_title": {"context": "Note", "update_time_str": "2026-09-03"},
                     "analyst_note_content": {"context": "  body  "}},)
        if method == "get_short_interest":
            return (pd.DataFrame([{"timestamp_str": "2026-09-30", "shares_short": 10, "short_percent": 1.3,
                                   "days_to_cover": 2.8, "close_price": 228.0}]), pd.DataFrame())
        if method == "get_daily_short_volume":
            return (pd.DataFrame([{"timestamp_str": "2026-10-09", "total_shares_short": 5, "short_percent": 8.1,
                                   "volume": 60, "daily_trade_avg_ratio": 10.2}]), pd.DataFrame())
        if method == "get_research_rating_summary":
            page = kwargs.get("next_key")
            inst = {"institution_info": {"institution_en_name": "UBS" if not page else "Citi"},
                    "rating_item_list": [
                        {"recommendation_date": 2, "recommendation_date_str": "2026-10-09", "rating": "BUY", "target_price": 300.0},
                        {"recommendation_date": 1, "recommendation_date_str": "2026-08-28", "rating": "BUY", "target_price": 280.0},
                    ]}
            return ({"next_key": "-1" if page else "20", "inst_rating_summary_list": [inst]},)
        if method == "get_fed_watch_target_rate":
            return (pd.DataFrame([
                {"meeting_date": "2026-12-09", "target_range": "4.00-4.25%", "probability": 67.6},
                {"meeting_date": "2026-10-28", "target_range": "3.75-4.00%", "probability": 82.3},
                {"meeting_date": "2026-10-28", "target_range": "3.50-3.75%", "probability": 0.1},
            ]),)
        if method == "get_economic_calendar":
            return (pd.DataFrame([
                {"title": "CPI", "timestamp": 2.0, "star": "HIGH", "previous": "3.1%", "consensus": "", "actual": ""},
                {"title": "Redbook", "timestamp": 1.0, "star": "LOW", "previous": "8%", "consensus": "", "actual": ""},
            ]), None, False)
        raise AssertionError(method)


@pytest.fixture()
def db(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'x.db'}")
    Base.metadata.create_all(engine)
    sf = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(X, "SessionLocal", sf)
    return sf


def test_stock_kinds_are_compacted_and_saved(db):
    out = X.check(FakeClient(), "US.NVDA", ("morningstar", "short", "ratings"))
    m = out["morningstar"]["data"]
    assert (m["stars"], m["fair_value"], m["moat"], m["type"]) == (4, 310.0, "Wide", "qualitative")
    assert m["bull"] == ["AI demand"] and m["bear"] == []  # blank points dropped
    assert m["note"] == "body"
    s = out["short"]["data"]
    assert s["interest"][0]["days_to_cover"] == 2.8 and s["volume"][0]["pct"] == 8.1
    firms = out["ratings"]["data"]["firms"]  # both pages, latest call per firm, with the prior target
    assert {f["firm"] for f in firms} == {"UBS", "Citi"}
    assert firms[0]["target"] == 300.0 and firms[0]["prev_target"] == 280.0
    assert "_errors" not in out
    # saved() answers from SQLite alone
    assert set(X.saved("US.NVDA", X.STOCK_KINDS)) == {"morningstar", "short", "ratings"}


def test_a_recent_answer_is_served_from_the_database(db):
    X.check(FakeClient(), "US.NVDA", ("short",))
    c = FakeClient()
    out = X.check(c, "US.NVDA", ("short",))
    assert c.calls == []  # moomoo not called: saved within MIN_REFRESH_S
    assert out["_up_to_date"] == ["short"] and 0 < out["_next_in"]["short"] <= 3600
    assert out["short"]["data"]["interest"][0]["pct"] == 1.3


def test_a_recheck_overwrites_and_a_failure_keeps_the_last_answer(db, monkeypatch):
    monkeypatch.setattr(X, "MIN_REFRESH_S", {})  # no refresh floor in this test
    X.check(FakeClient(), "US.NVDA", ("short",))
    first = X.saved("US.NVDA", ("short",))["short"]["fetched_at"]
    X.check(FakeClient(), "US.NVDA", ("short",))
    with db() as s:
        assert s.query(MarketExtra).count() == 1  # one row per code x kind
    out = X.check(FakeClient(fail={"get_short_interest"}), "US.NVDA", ("short",))
    assert out["_errors"]["short"] == "rate limited"
    assert out["short"]["fetched_at"] >= first  # the saved answer is still served


def test_macro_groups_fed_odds_and_keeps_medium_plus_events(db):
    out = X.check(FakeClient(), X.MARKET, ("macro",))
    m = out["macro"]["data"]
    assert [f["date"] for f in m["fed"]] == ["2026-10-28", "2026-12-09"]  # meetings in date order
    assert m["fed"][0]["odds"] == [{"range": "3.75-4.00%", "prob": 82.3}]  # sub-0.5% noise dropped
    assert [e["title"] for e in m["events"]] == ["CPI"]  # low-impact events dropped


def test_only_whitelisted_calls_reach_the_sdk():
    from app.moomoo_client import MoomooClient

    c = MoomooClient()
    with pytest.raises(MoomooError):
        c.extra("place_order")
