"""Position Analyzer: trend states, holding type, the action rules, big money."""
from datetime import date

from app.services import position_analyzer as PA


def _ramp(n, start, step):
    return [start + i * step for i in range(n)]


def _trend(**kw):
    t = {"state": "Uptrend", "direction": "up", "close": 100.0, "sma50": 95.0, "sma200": 90.0, "sma50_up": True,
         "sma200_up": True, "exit_hit": False, "warn": False, "vol": 0.3, "off_high": -2.0}
    t.update(kw)
    return t


def _raw(**kw):
    r = {"code": "US.X", "today": date(2026, 11, 6), "trend": _trend(), "moat": "WIDE", "ni4": 10e9, "fcf4": 8e9,
         "rev_yoy": 12.0, "ni_yoy": 20.0, "discount": -15.0, "verdict": "NO_SETUP", "setup": None, "source_reads": []}
    r.update(kw)
    return r


def test_trend_states():
    up = PA.trend_read(_ramp(300, 50, 0.5))
    assert up["state"] == "Uptrend" and up["direction"] == "up" and not up["exit_hit"]
    down = PA.trend_read(_ramp(300, 200, -0.5))
    assert down["state"] == "Downtrend" and down["exit_hit"] and down["warn"]
    # a long rise, then a sharp drop under the 50-day: still above a rising 200-day
    pull = PA.trend_read(_ramp(280, 50, 0.5) + _ramp(20, 189, -1.5))
    assert pull["state"] == "Pullback" and not pull["exit_hit"]
    assert PA.trend_read(_ramp(100, 50, 1)) is None  # too short for a 200-day


def test_holding_kind():
    assert PA.holding_kind("US.X", "WIDE", 1e9, 1e9, 0.3)[0] == "long"
    assert PA.holding_kind("US.X", "NARROW", -1e9, 1e9, 0.3)[0] == "spec"  # losing money
    kind, why = PA.holding_kind("US.X", None, 1e9, None, 0.3)
    assert kind == "spec" and "No moat rating on file" in why
    assert PA.holding_kind("US.SPY", None, None, None, 0.2)[0] == "long"
    assert PA.holding_kind("US.SOXL", "WIDE", 1e9, 1e9, 0.9)[0] == "spec"
    assert PA.holding_kind("US.X", "WIDE", 1e9, -1e9, 0.9)[0] == "long"  # heavy capex isn't speculative
    assert PA.holding_kind("US.X", "NARROW", 1e9, 1e9, 0.7)[0] == "spec"  # narrow moat + volatile
    # any ETF moomoo names: a plain basket is long-term, a leveraged / inverse one speculative
    assert PA.holding_kind("US.SOFR", None, None, None, 0.1, etf_name="AMPLIFY SAMSUNG SOFR ETF")[0] == "long"
    assert PA.holding_kind("US.GLD", None, None, None, 0.2, etf_name="SPDR Gold ETF")[0] == "long"
    for name in ("GraniteShares 2x Long NOW Daily ETF", "Direxion Daily Semiconductor Bull 3x Shares ETF",
                 "ProShares UltraPro Short QQQ ETF", "Tradr 1.5X Long NVDA ETF", "-1x Short VIX Futures ETF"):
        assert PA.holding_kind("US.Y", None, None, None, 0.9, etf_name=name)[0] == "spec", name
    assert PA.holding_kind("US.SOFR", None, None, None, 0.1, override="spec", etf_name="X ETF")[0] == "spec"
    assert PA.holding_kind("US.X", "WIDE", 1e9, 1e9, 0.3, override="spec") == ("spec", ["You set this yourself"])


def test_speculative_sell_watch_hold():
    spec = dict(moat=None, ni4=-1e8)
    d = PA.decide(_raw(**spec, trend=_trend(state="Downtrend", direction="down", close=80, exit_hit=True, warn=True)))
    assert d["action"] == "SELL" and d["kind"] == "spec" and d["rule"]["key"] == "spec_exit"
    d = PA.decide(_raw(**spec, trend=_trend(state="Pullback", direction="down", close=92, warn=True)))
    assert d["action"] == "WATCH" and "$90.00" in d["headline"]
    assert PA.decide(_raw(**spec))["action"] == "HOLD"


def test_long_term_holds_through_a_downtrend_but_reviews_a_broken_business():
    down = _trend(state="Downtrend", direction="down", close=80, exit_hit=True, warn=True)
    d = PA.decide(_raw(trend=down))
    assert d["action"] == "HOLD" and d["rule"]["key"] == "core_hold"
    assert PA.decide(_raw(trend=down, rev_yoy=-3.0, ni_yoy=-20.0))["action"] == "REVIEW"


def test_add_needs_a_measured_ready_setup_and_a_fair_price():
    ready = {"verdict": "READY", "setup": {"direction": "LONG", "strategy": "Bounce"}}
    assert PA.decide(_raw(**ready))["action"] == "ADD"
    d = PA.decide(_raw(**ready, discount=26.0))
    assert d["action"] == "HOLD" and "above fair value" in d["headline"]
    assert PA.decide(_raw(verdict="READY", setup={"direction": "SHORT", "strategy": "x"}))["action"] == "HOLD"


def test_every_read_is_a_proof_row_and_unmeasured_ones_dont_lean():
    reads = [{"label": "Some Channel", "value": "Bearish · 1d ago", "tone": "con", "measured": False, "note": "x"}]
    d = PA.decide(_raw(source_reads=reads, flow={"label": "Selling", "ratio20": -1.0, "ratio60": -0.5,
                                                 "small20": 0.2, "main20": -5e8, "as_of": "2026-11-05"}))
    groups = {e["group"] for e in d["evidence"]}
    assert {"Trend", "Type", "Fundamentals", "Valuation", "Big Money", "Insight", "Setup"} <= groups
    insight = next(e for e in d["evidence"] if e["group"] == "Insight")
    assert insight["lean"] == "neutral" and not insight["measured"]


def test_flow_read():
    days = [{"date": f"2026-10-{i:02d}", "main": 2.0, "small": -1.0} for i in range(1, 31)]
    tov = {d["date"]: 100.0 for d in days}
    f = PA.flow_read(days, tov)
    assert round(f["ratio20"], 2) == 2.0 and f["label"] == "Buying" and f["small20"] == -1.0
    assert PA.flow_read(days[:5], tov) is None


def test_notification_has_no_money():
    msg = PA.message("real", [{"code": "US.COIN", "action": "SELL", "headline": "Closed below its falling 200-day ($250.00)"}])
    assert msg["title"] == "COIN · Sell (Real)" and msg["url"].endswith("/analyzer/real-US.COIN")
    many = PA.message("paper", [{"code": "US.A", "action": "SELL"}, {"code": "US.B", "action": "ADD"}])
    assert "Sell A" in many["body"] and "Add B" in many["body"]


def test_daily_review_task_for_calls_that_need_a_decision(tmp_path):
    import json

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.db.database import Base
    from app.db.models import PositionReview
    from app.services import tasks_service

    engine = create_engine(f"sqlite:///{tmp_path / 'pa.db'}")
    Base.metadata.create_all(engine)
    S = sessionmaker(bind=engine)
    with S() as s:
        for code, action in (("US.COIN", "SELL"), ("US.MSFT", "HOLD"), ("US.KO", "ADD")):
            s.add(PositionReview(account="real", code=code, action=action, action_since="2026-11-06T01:00:00+00:00",
                                 payload_json=json.dumps({"headline": f"{code} why"}), updated_at="x"))
        s.commit()
        tasks = tasks_service._position_tasks(s, date(2026, 11, 6))
    by = {t.title: t for t in tasks}
    assert set(by) == {"Sell COIN? (Real)", "Add KO? (Real)"}
    t = by["Sell COIN? (Real)"]
    assert t.key == "position:real:US.COIN:SELL:2026-11-06" and t.href == "#/account/analyzer/real-US.COIN"
    assert t.category == "positions" and t.detail == "US.COIN why"
