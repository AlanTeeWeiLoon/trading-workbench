"""Signals phase 3: scoring a filled signal, following it, and the record."""

from datetime import date, timedelta
from types import SimpleNamespace

from app.routers.trade_chances import _follow, _record_result
from app.services.signal_outcome import record_rows as _record_rows
from app.services.force_strike_service import Bar
from app.services.signal_outcome import HORIZON, score

D0 = date(2025, 1, 1)


def _bars(ohlc):
    return [Bar((D0 + timedelta(days=i)).isoformat(), o, h, l, c) for i, (o, h, l, c) in enumerate(ohlc)]


FLAT = (100, 101, 99, 100)


def test_target_first_scores_plus_target_r():
    bars = _bars([FLAT, (100, 106, 99.5, 105)])
    r = score(bars, 1, 0, True, 100, 98, 105, "DAY")  # risk 2, target 2.5R
    assert r == {"result": "target", "result_r": 2.5, "result_date": bars[1].d}


def test_stop_first_scores_minus_one():
    bars = _bars([FLAT, (100, 101, 97, 98)])
    assert score(bars, 1, 0, True, 100, 98, 105, "DAY")["result"] == "stop"
    assert score(bars, 1, 0, True, 100, 98, 105, "DAY")["result_r"] == -1.0


def test_both_on_one_bar_is_the_stop():
    bars = _bars([FLAT, (100, 110, 90, 100)])
    assert score(bars, 1, 0, True, 100, 98, 105, "DAY")["result"] == "stop"


def test_open_inside_the_horizon():
    bars = _bars([FLAT] * 10)
    assert score(bars, 1, 0, True, 100, 98, 105, "DAY")["result"] is None


def test_timeout_scored_at_the_horizon_bar_close():
    h = HORIZON["DAY"]
    bars = _bars([FLAT] * h + [(100, 101.5, 99.5, 101)] + [(100, 120, 99, 119)] * 5)
    r = score(bars, 1, 0, True, 100, 98, 105, "DAY")
    # the later target hit (after the horizon) doesn't count
    assert r["result"] == "timeout" and r["result_r"] == 0.5
    assert r["result_date"] == bars[h].d


def test_short_mirror():
    bars = _bars([FLAT, (100, 100.5, 94, 95)])  # entry 100, stop 102, target 95
    r = score(bars, 1, 0, False, 100, 102, 95, "DAY")
    assert r["result"] == "target" and r["result_r"] == 2.5


def test_stop_order_fill_bar_can_stop_out():
    bars = _bars([FLAT, (102, 103, 97, 98)])  # filled at 102 on bar 1, same bar hits 98
    assert score(bars, 1, 1, True, 102, 98, 112, "DAY")["result"] == "stop"


# ---- following + the record -------------------------------------------------

_ids = iter(range(1, 10_000))


def _row(**kw):
    i = next(_ids)
    base = dict(id=i, code="US.X", anchor_mother_date=f"2026-01-{i % 28 + 1:02d}", dismissed=False,
                result=None, result_r=None, result_date=None, status="TRIGGERED", outcome=None,
                strategy_id="bounce", pinned=False)
    base.update(kw)
    return SimpleNamespace(**base)


def test_follow_rules():
    assert _follow(_row())  # active
    assert _follow(_row(dismissed=True, outcome="traded"))  # traded, not scored yet
    assert _follow(_row(dismissed=True, outcome="removed"))  # dismissed after it filled
    assert not _follow(_row(dismissed=True, outcome="traded", result="stop"))  # decided
    assert not _follow(_row(dismissed=True, outcome="removed", status="ARMED"))  # never filled


def test_result_is_frozen_once_decided():
    row = _row()
    _record_result(row, SimpleNamespace(result="stop", result_r=-1.0, result_date="2026-01-02"))
    _record_result(row, SimpleNamespace(result="target", result_r=2.5, result_date="2026-02-01"))
    assert (row.result, row.result_r) == ("stop", -1.0)


def test_record_rows_win_rate_and_avg_r():
    rows = [
        _row(result="target", result_r=2.5),
        _row(result="stop", result_r=-1.0),
        _row(result="timeout", result_r=0.4),
        _row(),  # open
        _row(strategy_id="breakout_from_base", result="stop", result_r=-1.0),
    ]
    rec = {r.strategy_id: r for r in _record_rows(rows)}
    b = rec["bounce"]
    assert (b.signals, b.open, b.resolved) == (4, 1, 3)
    assert (b.wins, b.losses, b.targets, b.stops, b.timeouts) == (2, 1, 1, 1, 1)
    assert b.win_rate == round(2 / 3, 4) and b.avg_r == round(1.9 / 3, 2) and b.total_r == 1.9
    assert rec["breakout_from_base"].win_rate == 0.0


def test_record_counts_the_same_signal_once():
    traded = _row(code="US.AAPL", anchor_mother_date="2026-10-02", dismissed=True, outcome="traded")
    again = _row(code="US.AAPL", anchor_mother_date="2026-10-02")  # tracked a second time
    rec = _record_rows([traded, again])
    assert rec[0].signals == 1
