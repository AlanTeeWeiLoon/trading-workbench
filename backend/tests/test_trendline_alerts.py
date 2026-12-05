"""Trend-line alerts: projecting a drawn line to today, and the cross rule."""
from types import SimpleNamespace as NS

from app.services import trendline_alerts as TA

DATES = ["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23"]


def _line(p1, d1, p2, d2):
    return NS(kind="trendline", price=p1, price2=p2, date1=d1, date2=d2)


def test_bar_index_uses_saved_bars_then_weekdays():
    assert TA.bar_index("2026-10-21", DATES) == 2
    assert TA.bar_index("2026-10-26", DATES) == 5  # Monday after the last bar (Fri)
    assert TA.bar_index("2026-10-28", DATES) == 7


def test_line_is_projected_in_bar_index():
    ln = _line(100.0, "2026-10-19", 104.0, "2026-10-23")  # +1 a bar
    assert TA.line_price(ln, DATES, "2026-10-21") == 102.0
    assert TA.line_price(ln, DATES, "2026-10-27") == 106.0  # 2 weekdays on
    assert TA.line_price(NS(kind="hline", price=1, price2=None, date1=None, date2=None), DATES, "2026-10-27") is None


def test_cross_rule():
    assert TA.crossed({"dir": "above"}, 101.0, 100.0)
    assert not TA.crossed({"dir": "above"}, 99.0, 100.0)
    assert TA.crossed({"dir": "below"}, 99.0, 100.0)


def test_state_round_trips_in_extra_json():
    row = NS(kind="trendline", extra_json=None, updated_at=None)
    TA._set_alert(row, {"dir": "below", "armed_at": "x"})
    assert TA.alert_of(row) == {"dir": "below", "armed_at": "x"}
    TA.disarm(row)
    assert row.extra_json is None and TA.alert_of(row) is None
