"""Stock-page Earnings card: next vs last report split by date, last = newest with actuals."""
from app.services.fundamentals_service import earnings_info


class FakeClient:
    def __init__(self, history, calendar):
        self.history, self.calendar = history, calendar

    def earnings_history(self, code):
        return self.history

    def earnings_calendar_on(self, day):
        return self.calendar.get(day, [])

    def analyst_consensus(self, code):
        return None


def _row(eps_a, eps_p, rev_a=None, rev_p=None, period="2026Q4"):
    return {"security": "US.MSFT", "period_text": period, "eps_actual": eps_a,
            "eps_predict": eps_p, "revenue_actual": rev_a, "revenue_predict": rev_p}


def test_listed_upcoming_report_is_next_not_last():
    # moomoo flags the PAST report is_current while the next one is listed
    history = [
        {"pub_trading_day_str": "2026-10-28", "is_current": False},
        {"pub_trading_day_str": "2026-07-29", "is_current": True},
    ]
    cal = {"2026-07-29": [_row(3.9, 3.6, 76.4e9, 73.8e9)],
           "2026-10-28": [_row(None, 4.72, None, 90.7e9, "2027Q1")]}
    out = earnings_info(FakeClient(history, cal), "US.MSFT", today="2026-10-08")
    assert out["next_date"] == "2026-10-28"
    assert out["last"]["date"] == "2026-07-29"
    assert out["last"]["eps_beat"] is True and out["last"]["revenue_beat"] is True


def test_last_skips_a_past_report_without_actuals():
    history = [{"pub_trading_day_str": "2026-10-07"}, {"pub_trading_day_str": "2026-07-08"}]
    cal = {"2026-10-07": [_row(None, 1.0)], "2026-07-08": [_row(0.9, 1.0)]}
    out = earnings_info(FakeClient(history, cal), "US.MSFT", today="2026-10-08")
    assert out["next_date"] is None
    assert out["last"]["date"] == "2026-07-08" and out["last"]["eps_beat"] is False
