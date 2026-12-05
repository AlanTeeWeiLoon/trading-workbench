"""Story clock: visible names time a screenshot; candidates are then checked to
the cent at those minutes (services/story_clock.py)."""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import Candle
from app.services import story_clock as SC


def _session(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'sc.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)()


def _put(s, code, prices: dict[str, float], vol=100.0):
    for tk, px in prices.items():
        s.add(Candle(code=code, period=SC.PERIOD, time_key=tk, open=px, high=px, low=px, close=px, volume=vol))
    s.commit()


def test_window_spans_after_hours_overnight_and_caps_at_post():
    lo, hi = SC.window(["2026-10-13"], None)
    assert (lo, hi) == ("2026-10-13 04:00:00", "2026-10-14 08:00:00")
    # a Friday story runs over the weekend to Monday morning
    assert SC.window(["2026-10-09"], None)[1] == "2026-10-12 08:00:00"
    # posted 06:33 ET (10:33 UTC) — nothing after the post can be on screen
    assert SC.window(["2026-10-13"], "2026-10-14T10:33:00+00:00")[1] == "2026-10-14 06:33:00"


def test_anchors_pin_the_minute_and_the_right_candidate_matches_to_the_cent(tmp_path):
    s = _session(tmp_path)
    t = lambda hm: f"2026-10-13 {hm}:00"
    # VOO and PLSE only show 714.69 / 48.54 together at 20:00
    _put(s, "US.VOO", {t("19:58"): 714.80, t("19:59"): 714.75, t("20:00"): 714.69, t("20:01"): 714.60})
    _put(s, "US.PLSE", {t("19:58"): 48.54, t("19:59"): 48.60, t("20:00"): 48.54, t("20:01"): 48.40})
    _put(s, "US.NOW", {t("19:58"): 138.70, t("20:00"): 138.44, t("20:01"): 138.30})
    _put(s, "US.FAKE", {t("19:58"): 138.44, t("20:00"): 139.10})
    lo, hi = SC.window(["2026-10-13"], None)
    ck = SC.solve(s, [{"code": "US.VOO", "price": 714.69}, {"code": "US.PLSE", "price": 48.54}], lo, hi)
    assert ck["trusted"] and ck["minutes"] == [t("20:00")] and ck["session"] == "overnight"
    r = SC.check(s, "US.NOW", 138.44, ck, lo, hi)
    assert r["ok"] and abs(r["off"]) < 0.001 and "timed by VOO + PLSE" in r["detail"]
    # the right price at the WRONG minute doesn't count
    r = SC.check(s, "US.FAKE", 138.44, ck, lo, hi)
    assert not r["ok"] and not r["near"] and round(r["off"], 2) == 0.66


def test_quiet_minutes_carry_the_last_trade(tmp_path):
    s = _session(tmp_path)
    t = lambda hm: f"2026-10-12 {hm}:00"
    _put(s, "US.VOO", {t("17:40"): 715.30, t("17:41"): 715.25})
    _put(s, "US.PLSE", {t("17:41"): 52.45})
    _put(s, "US.THIN", {t("16:05"): 7.69})  # last traded at 16:05, nothing since
    lo, hi = SC.window(["2026-10-12"], None)
    ck = SC.solve(s, [{"code": "US.VOO", "price": 715.25}, {"code": "US.PLSE", "price": 52.45}], lo, hi)
    assert ck["trusted"]
    assert SC.check(s, "US.THIN", 7.69, ck, lo, hi)["ok"] is True


def test_no_anchor_data_or_a_poor_fit_is_not_trusted(tmp_path):
    s = _session(tmp_path)
    lo, hi = SC.window(["2026-10-13"], None)
    assert SC.solve(s, [{"code": "US.VOO", "price": 700.0}], lo, hi) is None
    _put(s, "US.VOO", {"2026-10-13 20:00:00": 710.0})
    ck = SC.solve(s, [{"code": "US.VOO", "price": 714.69}], lo, hi)
    assert ck is not None and not ck["trusted"]


def test_a_few_cents_off_is_a_near_miss_not_a_miss(tmp_path):
    """Our feed's after-hours prints differ from his screen by a few cents
    (TEVA 42.2148 here, 42.30 on screen): near, with how loose the clock was."""
    s = _session(tmp_path)
    t = lambda hm: f"2026-10-30 {hm}:00"
    _put(s, "US.VOO", {t("19:56"): 695.60, t("19:57"): 695.77, t("19:58"): 695.60})
    _put(s, "US.TEVA", {t("19:24"): 42.2148})
    _put(s, "US.FAR", {t("19:24"): 42.90})
    lo, hi = SC.window(["2026-10-30"], None)
    ck = SC.solve(s, [{"code": "US.VOO", "price": 695.77}], lo, hi)
    assert ck["minutes"] == [t("19:57")]
    r = SC.check(s, "US.TEVA", 42.30, ck, lo, hi)
    assert not r["ok"] and r["near"] and round(r["off"], 2) == -0.09 and r["spread"] == 0
    assert "within feed noise" in r["detail"]
    far = SC.check(s, "US.FAR", 42.30, ck, lo, hi)
    assert not far["ok"] and not far["near"]


def test_a_minute_that_traded_matches_anywhere_inside_its_range(tmp_path):
    s = _session(tmp_path)
    tk = "2026-11-05 19:24:00"
    _put(s, "US.VOO", {tk: 675.0, "2026-11-05 19:25:00": 676.0})
    s.add(Candle(code="US.TEVA", period=SC.PERIOD, time_key=tk, open=41.11, high=41.85, low=41.11, close=41.11,
                 volume=200))
    s.commit()
    lo, hi = SC.window(["2026-11-05"], None)
    ck = SC.solve(s, [{"code": "US.VOO", "price": 675.0}], lo, hi)
    assert ck["minutes"] == [tk]
    r = SC.check(s, "US.TEVA", 41.80, ck, lo, hi)
    assert r["ok"] and r["off"] == 0 and r["minute"] == tk and round(r["spread"], 2) == 0.74


def test_the_latest_matching_minutes_are_kept(tmp_path):
    """The earliest 30 used to be kept, dropping the ones nearest the post."""
    s = _session(tmp_path)
    _put(s, "US.VOO", {f"2026-11-02 {h:02d}:{m:02d}:00": 692.10 for h in (15, 16, 17) for m in range(60)})
    _put(s, "US.VOO", {"2026-11-02 18:00:00": 700.0})  # then it moved away
    lo, hi = SC.window(["2026-11-02"], None)
    ck = SC.solve(s, [{"code": "US.VOO", "price": 692.10}], lo, hi)
    assert len(ck["minutes"]) == SC.KEEP_MAX
    assert ck["minutes"][0] == "2026-11-02 17:00:00" and ck["at"] == "2026-11-02 17:59:00"
    assert ck["session"] == "after hours"


def test_a_weekend_post_also_checks_the_final_prices(tmp_path):
    """Posted on a Sunday the screen can only show Friday's final price, and
    his app's final sits a few cents from our last bar - while a busy midday
    minute matched the anchor exactly and used to take the clock."""
    s = _session(tmp_path)
    t = lambda hm: f"2026-11-06 {hm}:00"
    _put(s, "US.VOO", {t("13:20"): 677.17, t("13:21"): 676.50, t("20:00"): 677.04})
    _put(s, "US.TEVA", {t("13:20"): 42.47, t("20:00"): 42.75})
    posted = "2026-11-08T07:12:00+00:00"  # Sunday 02:12 ET
    lo, hi = SC.window(["2026-11-06"], posted)
    assert hi == "2026-11-08 02:12:00"
    anchor = [{"code": "US.VOO", "price": 677.17}]
    assert SC.solve(s, anchor, lo, hi)["minutes"] == [t("13:20")]
    ck = SC.solve(s, anchor, lo, hi, posted=True)
    assert ck["minutes"] == [t("13:20"), hi]
    r = SC.check(s, "US.TEVA", 42.75, ck, lo, hi)
    assert r["ok"] and r["minute"] == hi
