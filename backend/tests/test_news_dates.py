"""moomoo's news publish_time: 'M/D' from older OpenD, 'YYYY/M/D' from 10.11+.
An unparsed date silently drops every headline as 'not recent' (Oct 2026)."""
from datetime import date, timedelta

from app.services.news_service import _recent, _to_sort


def test_both_publish_time_formats_parse():
    assert _to_sort("2026/10/12") == "2026-10-12T00:00:00"
    assert _to_sort("2026/10/9 14:05") == "2026-10-09T14:05:00"
    assert _to_sort("2026-10-12 09:30:00").startswith("2026-10-12T09:30")


def test_a_yearless_date_ahead_of_today_is_last_year():
    ahead = date.today() + timedelta(days=30)
    out = _to_sort(f"{ahead.month}/{ahead.day}")
    assert out.startswith(str(ahead.year - 1)) and not _recent(out)


def test_recent_window():
    today = date.today()
    assert _recent(today.isoformat() + "T00:00:00")
    assert not _recent((today - timedelta(days=5)).isoformat() + "T00:00:00")
    assert not _recent((today + timedelta(days=10)).isoformat() + "T00:00:00")
