"""Story updates for blurred picks: dating a story, matching rows, the odds."""
import json
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import Candle, TraderPending, TraderStoryObs
from app.services import trader_story as S

SGT = ZoneInfo("Asia/Singapore")


@pytest.fixture()
def maker():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


# ---- dating a story ------------------------------------------------------------

def test_hours_old_story_after_the_close_is_that_days_session():
    # Screenshot at 7:41 SGT Tue Oct 13, posted "3h" before = 16:41 NY Mon Oct 12.
    now = datetime(2026, 10, 13, 8, 0, tzinfo=SGT)
    posted, sessions = S.sessions_for("3h", "7:41", now)
    assert sessions == ["2026-10-12"]
    assert posted is not None


def test_days_old_story_can_span_two_sessions_and_skips_the_weekend():
    # "2 days ago" at 10:04 SGT Tue Oct 13 → posted Sat 10:04 .. Sun 10:04 SGT,
    # i.e. after Friday's close either way.
    now = datetime(2026, 10, 13, 10, 30, tzinfo=SGT)
    posted, sessions = S.sessions_for("2 days ago", "10:04", now)
    assert sessions == ["2026-10-09"]
    assert posted is None  # a day-granular age has no exact time


def test_a_twelve_hour_clock_reads_as_the_latest_time_not_after_now():
    now = datetime(2026, 10, 13, 20, 0, tzinfo=SGT)
    assert S._shot_time("7:41", now).hour == 19
    assert S._shot_time("7:41", datetime(2026, 10, 13, 8, 0, tzinfo=SGT)).hour == 7


def test_pre_open_story_is_the_previous_session():
    # 08:00 NY Tue → Monday's price.
    now = datetime(2026, 10, 13, 20, 0, tzinfo=SGT)  # = 08:00 NY
    _, sessions = S.sessions_for("1m", None, now)
    assert sessions == ["2026-10-12"]


# ---- one sighting vs one candidate ----------------------------------------------

def test_bar_check_inside_near_close_and_outside():
    bars = {"2026-10-12": (138.0, 141.5, 140.2)}
    assert S._bar_check(bars, ["2026-10-12"], 140.03)[0] is True
    ok, _, lik = S._bar_check(bars, ["2026-10-12"], 142.9)  # after-hours, 1.9% over close
    assert ok is False and lik < 0.1
    ok, _, lik = S._bar_check({"2026-10-12": (100.0, 105.0, 104.0)}, ["2026-10-12"], 105.4)
    assert ok is True  # within 0.5% of the high
    assert S._bar_check({}, ["2026-10-12"], 140.0)[0] is None


def test_a_holiday_uses_the_bar_before():
    bars = {"2026-10-09": (138.0, 142.0, 141.0)}
    assert S._bar_check(bars, ["2026-10-12"], 141.07)[0] is True


# ---- rows → picks, then the odds ---------------------------------------------------

def _pick(s, **kw):
    base = dict(trader="mentor", story_date="2026-10-08", qty=700, cost=138.94, last_price=139.5,
                status="open", created_at="2026-10-09T00:00:00")
    base.update(kw)
    p = TraderPending(**base)
    s.add(p)
    s.flush()
    return p


def _bars(s, code, rows):
    for d, lo, hi, c in rows:
        s.add(Candle(code=code, period="K_DAY", time_key=f"{d} 00:00:00", open=c, high=hi, low=lo, close=c, volume=1))


READ = {"rows": [
    {"ticker": None, "blurred": True, "qty": 700, "cost": 138.94, "price": 140.03, "pnl_pct": 0.78},
    {"ticker": None, "blurred": True, "qty": 300, "cost": 55.10, "price": 56.0, "pnl_pct": 1.6},
    {"ticker": "PLSE", "blurred": False, "qty": 500, "cost": 25.5, "price": 52.45, "pnl_pct": 105.69},
]}


def test_rows_match_by_shares_and_cost_and_unknown_blurred_rows_become_picks(maker):
    with maker() as s:
        p = _pick(s)
        out = S.apply_rows(s, "mentor", READ, ["2026-10-12"], None, lambda pk: None)
        s.commit()
        assert out["matched"] == [p.id]
        assert len(out["new"]) == 1 and out["known"] == ["PLSE"]
        new = s.get(TraderPending, out["new"][0])
        assert (new.qty, new.cost, new.last_price, new.story_date) == (300, 55.10, 56.0, "2026-10-12")
        # The same screenshot twice adds nothing.
        again = S.apply_rows(s, "mentor", READ, ["2026-10-12"], None, lambda pk: None)
        assert again["matched"] == [] and again["new"] == []


def test_a_story_that_shows_the_ticker_reveals_it(maker):
    with maker() as s:
        p = _pick(s)
        read = {"rows": [{"ticker": "NOW", "blurred": False, "qty": 700, "cost": 138.94, "price": 146.0, "pnl_pct": 5.1}]}
        out = S.apply_rows(s, "mentor", read, ["2026-10-14"], None, lambda pk: None)
        assert out["revealed"][0]["code"] == "US.NOW"
        assert p.status == "revealed"
        ev = S.evidence(s, p)
        assert ev["status"] == "confirmed" and ev["other_prob"] == 0.0


def test_each_story_shifts_the_odds_to_the_name_that_held_every_price(maker):
    with maker() as s:
        p = _pick(s, result_json=json.dumps({"candidates": [
            {"code": "US.AAA", "name": "A", "score": 68},  # the decoder's favourite
            {"code": "US.BBB", "name": "B", "score": 46},
        ]}))
        # AAA never traded at the story prices after the first day; BBB did.
        _bars(s, "US.AAA", [("2026-10-08", 138, 140, 139.4), ("2026-10-09", 143, 147, 146), ("2026-10-12", 144, 148, 147)])
        _bars(s, "US.BBB", [("2026-10-08", 138, 140, 139.6), ("2026-10-09", 139, 142, 141.1), ("2026-10-12", 139, 141, 140.1)])
        before = S.evidence(s, p)
        assert before["candidates"][0]["code"] == "US.AAA"
        for sess, px in (("2026-10-09", 141.07), ("2026-10-12", 140.03)):
            s.add(TraderStoryObs(pending_id=p.id, sessions_json=json.dumps([sess]), price=px, blurred=True,
                                 created_at="x"))
        s.flush()
        after = S.evidence(s, p)
        lead = after["candidates"][0]
        assert lead["code"] == "US.BBB" and lead["matched"] == 3
        assert lead["prob"] > 0.8 and after["status"] != "confirmed"
        assert after["other_prob"] > 0  # never 100% until a story shows the name


def test_a_name_with_no_price_data_is_unchecked_and_never_leads(maker):
    with maker() as s:
        p = _pick(s, result_json=json.dumps({"candidates": [
            {"code": "US.OTCX", "name": "No Quote", "score": 90},  # top prior, but no bars at all
            {"code": "US.BBB", "name": "B", "score": 40},
        ]}))
        _bars(s, "US.BBB", [("2026-10-08", 138, 140, 139.6)])
        ev = S.evidence(s, p)
        assert [c["code"] for c in ev["candidates"]] == ["US.BBB", "US.OTCX"]
        assert ev["candidates"][1]["unchecked"] and not ev["candidates"][0]["unchecked"]


def test_age_parsing():
    assert S._age("3h")[0].total_seconds() == 3 * 3600
    assert S._age("2 days ago")[1].days == 3
    assert S._age("45m")[0].total_seconds() == 45 * 60
    assert S._age("") is None


def test_unchecked_names_get_bars_only_when_nobody_fits():
    from app.services.trader_story import unchecked_if_no_fit

    ev = {"candidates": [
        {"code": "US.IOT", "matched": 3, "missed": 1},
        {"code": "US.TEVA", "matched": 0, "missed": 0, "unchecked": True},
    ]}
    assert unchecked_if_no_fit(ev) == ["US.TEVA"]  # every checked name misses a story
    ev["candidates"][0]["missed"] = 0
    assert unchecked_if_no_fit(ev) == []  # a full fit exists: save the quota


def test_bar_check_premarket_gap_to_next_open():
    # posted before the next open: a pre-market print between the close and
    # the gapped next open counts (PNTG 2026-11-04 close 44.04 -> 11-05 open 41.49)
    bars = {"2026-11-04": (42.23, 44.239, 44.04), "2026-11-05": (39.07, 42.18, 39.16)}
    opens = {"2026-11-04": 42.23, "2026-11-05": 41.49}
    assert S._bar_check(bars, ["2026-11-04"], 41.72)[0] is False
    ok, detail, lik = S._bar_check(bars, ["2026-11-04"], 41.72, opens)
    assert ok is True and "pre-market" in detail and lik == 0.8
    assert S._bar_check(bars, ["2026-11-04"], 38.0, opens)[0] is False


# ---- timed stories: closeness, not pass / fail -----------------------------------

def test_the_story_a_pick_came_from_is_counted_once(maker):
    """A pick found from a story upload is saved as its own last_price AND as
    that story's row: one sighting, not two."""
    with maker() as s:
        p = _pick(s)
        s.add(TraderStoryObs(pending_id=p.id, sessions_json=json.dumps(["2026-10-08"]), price=139.5, blurred=True,
                             posted_at="2026-10-09T10:00:00+00:00", created_at="x"))
        s.add(TraderStoryObs(pending_id=p.id, sessions_json=json.dumps(["2026-10-09"]), price=141.07, blurred=True,
                             created_at="x"))
        s.flush()
        obs = S.observations(s, p)
        assert [(o["price"], o["first"]) for o in obs] == [(139.5, True), (141.07, False)]
        assert obs[0]["posted_at"]  # the story row won: it knows when it was posted
        # a pick logged by hand (no story row at its price) keeps its own first sighting
        q = _pick(s, cost=55.1, last_price=56.0)
        assert [o["first"] for o in S.observations(s, q)] == [True]


def test_timed_support_weighs_closeness_and_a_loose_clock():
    exact = {"ok": True, "near": False, "off": 0.0, "spread": 0.0}
    assert S._timed_lr(exact, 42.0) == S.TIMED_LR_MAX  # one minute, to the cent: as strong as a story gets
    loose = {**exact, "spread": 1.5}  # the candidate ranged $1.50 across the clock minutes
    assert S._timed_lr(loose, 42.0) == pytest.approx(1 / S.OTHER_LIK)  # no better than "inside the day's range"
    two = S._timed_lr({"ok": False, "near": True, "off": -0.02, "spread": 0.0}, 42.0)
    nine = S._timed_lr({"ok": False, "near": True, "off": -0.09, "spread": 0.0}, 42.0)
    far = S._timed_lr({"ok": False, "near": False, "off": 0.60, "spread": 0.0}, 42.0)
    assert S.TIMED_LR_MAX > two > nine > 1 > far  # 2 cents off supports it, 60 cents counts against
    assert far < 0.1


def test_near_misses_at_the_timed_minute_keep_the_right_name_in_front(maker):
    """TEVA, 2026-11-10: a few cents off at the pinned minute used to score
    BELOW "another stock" on every story, so six screenshots left it at 0.5%."""
    with maker() as s:
        p = _pick(s, story_date="2026-11-02", cost=41.58, qty=1000, last_price=None, result_json=json.dumps(
            {"candidates": [{"code": "US.TEVA", "name": "Teva", "score": 50},
                            {"code": "US.ZZZ", "name": "Z", "score": 60}]}))
        stories = [("2026-11-02", 40.63, 692.10, 40.61, 41.50), ("2026-11-05", 41.80, 675.00, 41.80, 42.90),
                   ("2026-11-09", 42.80, 691.73, 42.77, 41.60)]
        for d, px, voo, teva, zzz in stories:
            for code, v in (("US.VOO", voo), ("US.TEVA", teva), ("US.ZZZ", zzz)):
                s.add(Candle(code=code, period="K_1M_ALL", time_key=f"{d} 19:30:00", open=v, high=v, low=v, close=v,
                             volume=200))
            s.add(TraderStoryObs(pending_id=p.id, sessions_json=json.dumps([d]), price=px, blurred=True, created_at="x",
                                 anchors_json=json.dumps([{"code": "US.VOO", "price": voo}])))
        s.flush()
        ev = S.evidence(s, p)
        lead = ev["candidates"][0]
        assert lead["code"] == "US.TEVA" and lead["matched"] == 3 and lead["missed"] == 0
        assert [k["near"] for k in lead["checks"]] == [False, False, True]  # 2 cents is inside 0.05%; 3 cents is "near"
        assert all(k["timed"] for k in lead["checks"])
        assert lead["prob"] > 0.95 and ev["status"] == "near_certain"
        assert ev["candidates"][1]["missed"] == 3


# ---- pattern checks for a name the screen dropped --------------------------------


def _calm_year(s, code, n=260):
    """A calm stock grinding up to its 52-week high: 5 cents a day, 60-cent bars."""
    from datetime import date, timedelta

    d, days = date(2025, 10, 1), []
    while len(days) < n:
        if d.weekday() < 5:
            days.append(d.isoformat())
        d += timedelta(days=1)
    _bars(s, code, [(day, 30 + 0.05 * i - 0.3, 30 + 0.05 * i + 0.3, 30 + 0.05 * i) for i, day in enumerate(days)])
    return days[-1], 30 + 0.05 * (n - 1)


def test_pattern_checks_are_rebuilt_from_saved_bars(maker):
    from app.services import trader_decode as D

    with maker() as s:
        last, close = _calm_year(s, "US.CALM")
        _bars(s, "US.NEW", [("2026-09-29", 9, 11, 10)])
        p = TraderPending(trader="mentor", story_date=last, cost=close, qty=1000, last_price=close, status="open")
        s.flush()
        pat = D.pattern_from_bars(s, p, "US.CALM", "Calm")
        assert pat["asof"] == last and "price_match" not in pat["checks"]
        ok = {k: v["ok"] for k, v in pat["checks"].items()}
        # on its EMAs and at his cost, but too calm and too near its high for his usual pick
        assert ok == {"traded_cost": True, "ema30_zone": True, "near_ema20": True, "volatile": False,
                      "up_today": True, "sweet_spot": False}
        assert (pat["met"], pat["of"]) == (4, 6)
        assert D.pattern_from_bars(s, p, "US.NEW") is None  # under a year of bars: no 52-week high to measure


def test_a_leader_the_screen_dropped_keeps_its_pattern_checks(maker):
    with maker() as s:
        last, close = _calm_year(s, "US.CALM")
        _bars(s, "US.LIST", [(last, close - 1, close + 1, close)])
        p = TraderPending(
            trader="mentor", story_date=last, cost=close, qty=1000, last_price=close, status="open", created_at="x", updated_at="x",
            evidence_json=json.dumps({"pool": [{"code": "US.CALM", "name": "Calm", "score": 80}]}),
            result_json=json.dumps({"candidates": [{"code": "US.LIST", "name": "Listed", "score": 60, "checks": {}}]}))
        s.add(p)
        s.flush()
        by = {c["code"]: c for c in S.evidence(s, p)["candidates"]}
        assert by["US.CALM"]["pattern"]["checks"]["sweet_spot"]["ok"] is False
        assert "pattern" not in by["US.LIST"]  # today's screen already carries its checks
