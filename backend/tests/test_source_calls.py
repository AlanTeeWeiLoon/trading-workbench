"""Source Accuracy scoring — the barrier rule, the harvest, and the aggregates.

The rule under test: anchor at the OPEN of the session after the call, barriers
at ATR_BARRIER_K x ATR(14)% x sqrt(H) either side, first touch wins, a bar spanning both is a
MISS, and neither touched by bar H is FLAT.
"""
import json
from datetime import date, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import SourceCall, VideoNote  # noqa: F401 — registers the tables
from app.services import source_calls_service as scs
from app.services.force_strike_service import Bar


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'calls.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _d(i: int) -> str:
    """Bar i's date — weekday-agnostic, only ordering matters to the walker."""
    return (date(2026, 1, 1) + timedelta(days=i)).isoformat()


def _flat_bars(n: int, price: float = 100.0, rng: float = 1.0) -> list[Bar]:
    """A calm series: every bar spans `rng` around `price`, so ATR is ~rng and
    nothing ever reaches a barrier. Tests then move only the bars they care
    about, which keeps each case's intent obvious."""
    return [Bar(_d(i), price, price + rng / 2, price - rng / 2, price) for i in range(n)]


def _evaluate(bars, call_i, stance):
    return scs.evaluate_call(bars, _d(call_i), stance)


# ------------------------------------------------------------------ the rule


def test_anchor_is_next_session_open_not_the_call_day():
    """These sources publish after the close, so scoring from the call day's own
    close would be look-ahead. The anchor must be the NEXT bar's open."""
    bars = _flat_bars(40)
    bars[20] = Bar(_d(20), 123.0, 124.0, 122.0, 123.5)  # the session after the call
    res = _evaluate(bars, 19, "bullish")
    assert res["entry_date"] == _d(20)
    assert res["entry_price"] == 123.0


def test_bullish_hit_when_upper_touched_first():
    bars = _flat_bars(40)
    width = None
    res = _evaluate(bars, 19, "bullish")
    width = scs.ATR_BARRIER_K * res["atr_pct"] / 100 * (5 ** 0.5)
    # Push bar 22 above the 5-day upper barrier.
    up = 100.0 * (1 + width) + 0.5
    bars[22] = Bar(_d(22), 100.0, up, 99.5, up)
    res = _evaluate(bars, 19, "bullish")
    assert res["horizons"]["5"]["o"] == "hit"
    assert res["horizons"]["5"]["d"] == _d(22)


def test_bullish_miss_when_lower_touched_first():
    bars = _flat_bars(40)
    width = scs.ATR_BARRIER_K * _evaluate(bars, 19, "bullish")["atr_pct"] / 100 * (5 ** 0.5)
    dn = 100.0 * (1 - width) - 0.5
    bars[21] = Bar(_d(21), 100.0, 100.5, dn, dn)
    res = _evaluate(bars, 19, "bullish")
    assert res["horizons"]["5"]["o"] == "miss"


def test_bearish_mirrors_bullish():
    """A drop is a HIT for a bearish call, and move_pct is signed so that being
    right always reads positive."""
    bars = _flat_bars(40)
    width = scs.ATR_BARRIER_K * _evaluate(bars, 19, "bearish")["atr_pct"] / 100 * (5 ** 0.5)
    dn = 100.0 * (1 - width) - 0.5
    bars[21] = Bar(_d(21), 100.0, 100.5, dn, dn)
    res = _evaluate(bars, 19, "bearish")
    assert res["horizons"]["5"]["o"] == "hit"
    assert res["horizons"]["5"]["mv"] > 0  # price fell, the bearish call gained


def test_same_bar_touching_both_barriers_is_a_miss():
    """The pessimistic tie-break: a wide bar that reaches both levels must never
    be scored a win, or every volatile day would flatter the source."""
    bars = _flat_bars(40)
    width = scs.ATR_BARRIER_K * _evaluate(bars, 19, "bullish")["atr_pct"] / 100 * (5 ** 0.5)
    up, dn = 100.0 * (1 + width) + 1, 100.0 * (1 - width) - 1
    bars[21] = Bar(_d(21), 100.0, up, dn, 100.0)
    assert _evaluate(bars, 19, "bullish")["horizons"]["5"]["o"] == "miss"
    assert _evaluate(bars, 19, "bearish")["horizons"]["5"]["o"] == "miss"


def test_flat_when_neither_barrier_is_reached():
    res = _evaluate(_flat_bars(60), 19, "bullish")
    assert res["horizons"]["5"]["o"] == "flat"
    assert res["horizons"]["21"]["o"] == "flat"


def test_terminal_return_is_recorded_at_the_window_end():
    """A bullish call stopped out early (miss) that then recovers by the horizon
    end: the outcome stays a first-touch MISS, but the terminal return shows where
    it actually finished, so the recovery isn't hidden."""
    bars = _flat_bars(40)
    width = scs.ATR_BARRIER_K * _evaluate(bars, 19, "bullish")["atr_pct"] / 100 * (5 ** 0.5)
    dn = 100.0 * (1 - width) - 0.5
    bars[21] = Bar(_d(21), 100.0, 100.5, dn, dn)  # trips the 5d lower barrier → miss
    bars[24] = Bar(_d(24), 108.0, 108.0, 107.0, 108.0)  # +8% at the 5d window end
    h5 = _evaluate(bars, 19, "bullish")["horizons"]["5"]
    assert h5["o"] == "miss"
    assert h5["mv"] < 0  # the move at the stop
    assert h5["tv"] == 8.0  # but it ended the window up +8%
    assert h5["td"] == _d(24)


def test_terminal_return_is_absent_until_the_window_elapses():
    """Decided early but the window hasn't fully elapsed yet — the terminal return
    is genuinely still in the future, so it's left off (and the row keeps getting
    re-scored until it can be filled)."""
    bars = _flat_bars(23)  # only bars 20..22 after the call; 5d end (24) not reached
    width = scs.ATR_BARRIER_K * _evaluate(bars, 19, "bullish")["atr_pct"] / 100 * (5 ** 0.5)
    dn = 100.0 * (1 - width) - 0.5
    bars[21] = Bar(_d(21), 100.0, 100.5, dn, dn)
    h5 = _evaluate(bars, 19, "bullish")["horizons"]["5"]
    assert h5["o"] == "miss"
    assert "tv" not in h5

    # A call decided but missing a terminal is still "pending" for re-scoring.
    class _Row:
        outcomes_json = json.dumps(
            {"5": {"o": "miss", "mv": -1.6}, "10": {"o": "hit", "tv": 2.0}, "21": {"o": "flat", "tv": 0.0}}
        )

    assert scs._pending_horizons(_Row()) is True
    class _Done:
        outcomes_json = json.dumps(
            {"5": {"o": "miss", "tv": -1.6}, "10": {"o": "hit", "tv": 2.0}, "21": {"o": "flat", "tv": 0.0}}
        )

    assert scs._pending_horizons(_Done()) is False


def test_pending_until_the_horizon_has_elapsed():
    """Only 3 bars exist after the call, so 5/10/21 can't be decided yet — and
    saying 'pending' rather than guessing is the whole point."""
    res = _evaluate(_flat_bars(24), 19, "bullish")
    assert res["horizons"]["5"]["o"] == "pending"
    assert res["horizons"]["21"]["o"] == "pending"


def test_barrier_scales_with_volatility_and_horizon():
    """A longer horizon gets a wider barrier (sqrt of time), so a 21-day call
    isn't scored on the same move a 5-day call is."""
    calm = _flat_bars(60, rng=1.0)
    wild = _flat_bars(60, rng=4.0)
    assert _evaluate(wild, 19, "bullish")["atr_pct"] > _evaluate(calm, 19, "bullish")["atr_pct"]

    # Same series, same move: decisive over 5 days, not yet over 21.
    bars = _flat_bars(60)
    w5 = scs.ATR_BARRIER_K * _evaluate(bars, 19, "bullish")["atr_pct"] / 100 * (5 ** 0.5)
    up = 100.0 * (1 + w5) + 0.1
    bars[22] = Bar(_d(22), 100.0, up, 99.5, up)
    res = _evaluate(bars, 19, "bullish")
    assert res["horizons"]["5"]["o"] == "hit"
    assert res["horizons"]["21"]["o"] == "flat"


def test_no_score_before_atr_is_warm():
    """Fewer than ATR_PERIOD bars of history means no defensible barrier."""
    assert _evaluate(_flat_bars(6), 2, "bullish") is None


def test_benchmark_excess_is_move_minus_spy():
    bars = _flat_bars(60)
    spy = _flat_bars(60)
    spy[24] = Bar(_d(24), 100.0, 101.0, 99.0, 101.0)  # +1% by the 5-day mark
    res = scs.evaluate_call(bars, _d(19), "bullish", spy)
    rec = res["horizons"]["5"]
    assert rec["bm"] == 1.0
    assert rec["ex"] == round(rec["mv"] - rec["bm"], 2)


# --------------------------------------------------------------- harvesting


def _note(session, video_id, day, channel, plans):
    session.add(
        VideoNote(
            created_at=day,
            source="youtube",
            channel=channel,
            video_id=video_id,
            url=f"https://x/{video_id}",
            title="t",
            published=day,
            plans_json=json.dumps(plans),
        )
    )
    session.commit()


def test_sync_harvests_plans_and_is_idempotent(tmp_path):
    sf = _sf(tmp_path)
    with sf() as s:
        _note(s, "v1", "2026-08-01", "Nova Markets", [
            {"code": "US.NVDA", "stance": "bullish", "note": "why"},
            {"code": "US.MU", "stance": "watch", "note": "later"},
        ])
        assert scs.sync_calls(s)["added"] == 2
        again = scs.sync_calls(s)
        assert (again["added"], again["updated"], again["total"]) == (0, 0, 2)


def test_resummarizing_updates_in_place_and_keeps_the_outcome(tmp_path):
    """A re-summarization replaces the whole plans list, so rows are keyed on
    (video_id, code). An already-scored call must keep its outcome rather than
    being reset — the record is the point."""
    sf = _sf(tmp_path)
    with sf() as s:
        _note(s, "v1", "2026-08-01", "Nova Markets", [{"code": "US.NVDA", "stance": "bullish"}])
        scs.sync_calls(s)
        row = s.query(SourceCall).one()
        row.outcomes_json = json.dumps({"5": {"o": "hit", "d": "2026-08-08", "mv": 4.0}})
        s.commit()

        note = s.query(VideoNote).one()
        note.plans_json = json.dumps([{"code": "US.NVDA", "stance": "bearish", "note": "flipped"}])
        s.commit()
        assert scs.sync_calls(s)["updated"] == 1

        row = s.query(SourceCall).one()
        assert (row.stance, row.note) == ("bearish", "flipped")
        assert json.loads(row.outcomes_json)["5"]["o"] == "hit"


def test_unscoreable_calls_are_labelled_not_dropped(tmp_path):
    """watch/neutral stances and index pseudo-tickers still appear in the ledger
    with a reason, so nothing looks silently missing."""
    sf = _sf(tmp_path)
    with sf() as s:
        _note(s, "v1", "2026-08-01", "Ridge Markets", [
            {"code": "US.SPX", "stance": "bearish"},
            {"code": "KR.000660", "stance": "bullish"},
            {"code": "US.NVDA", "stance": "watch"},
        ])
        scs.sync_calls(s)
        res = scs.resolve_calls(None, s)
        assert res["skipped"] == 3
        reasons = {r.symbol: r.skip_reason for r in s.query(SourceCall)}
        assert reasons == {
            "SPX": "index, not tradeable",
            "000660": "not a US listing",
            "NVDA": "not directional",
        }


def test_missing_candles_stays_retryable_not_permanently_skipped(tmp_path, monkeypatch):
    """A ticker whose candles simply haven't been downloaded yet must stay
    PENDING, not be stamped with a skip_reason — resolve never revisits a
    skipped row, so treating "no bars yet" as a verdict would silently
    disqualify a perfectly scoreable call for good."""
    sf = _sf(tmp_path)
    with sf() as s:
        _note(s, "v1", _d(19), "Nova Markets", [{"code": "US.GOOG", "stance": "bullish"}])
        scs.sync_calls(s)

        monkeypatch.setattr(scs, "_load_bars", lambda *a, **k: ([], False))  # cold cache
        first = scs.resolve_calls(None, s)
        assert first["skipped"] == 0
        assert first["pending"] == 1
        row = s.query(SourceCall).one()
        assert row.skip_reason is None  # still eligible

        # Once the bars arrive, the same call scores normally.
        bars = _flat_bars(60)
        monkeypatch.setattr(scs, "_load_bars", lambda *a, **k: (bars, True))
        scs.resolve_calls(None, s)
        row = s.query(SourceCall).one()
        assert row.outcomes_json is not None
        assert json.loads(row.outcomes_json)["5"]["o"] == "flat"


def test_codes_moomoo_never_prices_are_retired(tmp_path, monkeypatch):
    """A call moomoo still has no prices for 45+ days on (a code it doesn't
    list: SKHYNIX, FIGMA) gets a skip reason on a LIVE read, so it stops
    nagging as unscored. A fresh one, or a cache-only read, stays pending."""
    sf = _sf(tmp_path)
    with sf() as s:
        ago = lambda n: (date.today() - timedelta(days=n)).isoformat()
        _note(s, "v1", ago(60), "Atlas Markets", [{"code": "US.SKHYNIX", "stance": "bullish"}])
        _note(s, "v2", ago(20), "Atlas Markets", [{"code": "US.SKHYNIX", "stance": "bearish"}])
        scs.sync_calls(s)
        monkeypatch.setattr(scs, "_load_bars", lambda *a, **k: ([], False))
        scs.resolve_calls(None, s)
        assert all(r.skip_reason is None for r in s.query(SourceCall))  # cache only: no verdict
        monkeypatch.setattr(scs, "_load_bars", lambda *a, **k: ([], True))
        scs.resolve_calls(None, s)
        by_age = sorted(s.query(SourceCall), key=lambda r: r.call_date)
        assert by_age[0].skip_reason == "no price data"
        assert by_age[1].skip_reason is None  # still inside its window


def test_index_symbols_include_nasdaq_composite_and_sox(tmp_path):
    sf = _sf(tmp_path)
    with sf() as s:
        _note(s, "v1", "2026-08-01", "Harbor Stocks", [
            {"code": "US.IXIC", "stance": "bearish"},
            {"code": "US.SOX", "stance": "bullish"},
        ])
        scs.sync_calls(s)
        scs.resolve_calls(None, s)
        assert {r.skip_reason for r in s.query(SourceCall)} == {"index, not tradeable"}


# --------------------------------------------------------------- aggregation


def _scored(session, source, code, stance, day, outcome, excess=None):
    rec = {"o": outcome, "d": day, "mv": 1.0}
    if excess is not None:
        rec["ex"] = excess
    session.add(
        SourceCall(
            created_at=day, source=source, video_id=f"{source}{code}{day}", code=code,
            symbol=code.split(".")[-1], call_date=day, stance=stance,
            outcomes_json=json.dumps({"5": rec}),
        )
    )


def test_win_rate_excludes_flat_but_reports_it(tmp_path):
    """A flat call didn't go the wrong way — it went nowhere. Counting it as a
    loss would understate a source that simply makes non-decisive calls, so it
    gets its own column instead."""
    sf = _sf(tmp_path)
    with sf() as s:
        for i, o in enumerate(["hit", "hit", "hit", "miss", "flat", "flat"]):
            _scored(s, "Nova Markets", f"US.A{i}", "bullish", f"2026-08-0{i + 1}", o)
        s.commit()
        cell = scs.scoreboard(s)["sources"][0]["overall"][0]
    assert (cell["hits"], cell["misses"], cell["flat"]) == (3, 1, 2)
    assert cell["scored"] == 4
    assert cell["win_rate"] == 0.75


def test_wilson_interval_widens_on_small_samples():
    """The guard against reading 70% off 12 calls as skill."""
    lo_small, hi_small = scs._wilson(7, 10)
    lo_big, hi_big = scs._wilson(700, 1000)
    assert hi_small - lo_small > 0.4  # 10 calls says almost nothing
    assert hi_big - lo_big < 0.06
    assert scs._wilson(0, 0) == (None, None)


def test_bullish_and_bearish_are_scored_separately(tmp_path):
    """A source can read one side of the market well and the other badly; the
    blended number would hide exactly that."""
    sf = _sf(tmp_path)
    with sf() as s:
        for i in range(4):
            _scored(s, "Meridian", f"US.B{i}", "bullish", f"2026-08-0{i + 1}", "hit")
        for i in range(4):
            _scored(s, "Meridian", f"US.C{i}", "bearish", f"2026-08-0{i + 1}", "miss")
        s.commit()
        src = scs.scoreboard(s)["sources"][0]
    assert src["bullish"][0]["win_rate"] == 1.0
    assert src["bearish"][0]["win_rate"] == 0.0
    assert src["overall"][0]["win_rate"] == 0.5


def test_beat_market_rate_counts_positive_excess(tmp_path):
    sf = _sf(tmp_path)
    with sf() as s:
        _scored(s, "Atlas Markets", "US.D1", "bullish", "2026-08-01", "hit", excess=2.0)
        _scored(s, "Atlas Markets", "US.D2", "bullish", "2026-08-02", "hit", excess=-1.0)
        s.commit()
        cell = scs.scoreboard(s)["sources"][0]["overall"][0]
    assert cell["win_rate"] == 1.0  # both went the right way...
    assert cell["beat_market_rate"] == 0.5  # ...but only one beat just holding SPY
    assert cell["avg_excess_pct"] == 0.5


def test_collapse_repeats_folds_a_restated_view(tmp_path):
    """Naming NVDA bullish four days running is one view repeated, not four
    independent calls — counting each would inflate both the sample and any
    lucky streak."""
    sf = _sf(tmp_path)
    with sf() as s:
        for i in range(1, 5):
            _scored(s, "Nova Markets", "US.NVDA", "bullish", f"2026-08-0{i}", "hit")
        _scored(s, "Nova Markets", "US.NVDA", "bullish", "2026-08-20", "miss")
        s.commit()
        raw = scs.scoreboard(s)["sources"][0]["overall"][0]
        folded = scs.scoreboard(s, collapse_repeats=True)["sources"][0]["overall"][0]
    assert raw["scored"] == 5
    assert folded["scored"] == 2  # the first of the run, plus the later separate call
    assert folded["win_rate"] == 0.5


def test_unknown_stock_answer_retires_the_call(tmp_path, monkeypatch):
    """moomoo's "Unknown stock" is a verdict (FIGMA is not a listing), unlike
    an outage, which stays pending."""
    sf = _sf(tmp_path)
    with sf() as s:
        _note(s, "v1", _d(19), "Meridian", [{"code": "US.FIGMA", "stance": "bullish"}])
        scs.sync_calls(s)

        def unknown(client, session, code, *a, **k):
            if code == "US.FIGMA":
                raise scs.UnknownCode(code)
            return _flat_bars(60), True  # the SPY benchmark is fine

        monkeypatch.setattr(scs, "_load_bars", unknown)
        assert scs.resolve_calls(None, s)["skipped"] == 1
        assert s.query(SourceCall).one().skip_reason == "unknown ticker"
