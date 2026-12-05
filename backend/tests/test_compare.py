from types import SimpleNamespace

from app.services import compare_service


def _row(d: str, c: float):
    return SimpleNamespace(time_key=f"{d} 00:00:00", close=c)


def test_weekly_keeps_each_weeks_last_close_in_order():
    rows = [
        _row("2026-11-02", 10.0),  # Mon, ISO week 45
        _row("2026-11-06", 11.0),  # Fri, week 45 -> kept
        _row("2026-11-09", 12.0),  # Mon, week 46
        _row("2026-11-12", 13.0),  # Thu, week 46 -> kept
        _row("2026-11-13", 0.0),  # no close: skipped
    ]
    assert compare_service._weekly(rows) == [("2026-11-06", 11.0), ("2026-11-12", 13.0)]


def test_weekly_splits_a_week_across_new_year():
    # 2025-12-29 and 2026-01-02 share ISO week 1 of 2026: one point
    rows = [_row("2025-12-29", 5.0), _row("2026-01-02", 6.0), _row("2026-01-05", 7.0)]
    assert compare_service._weekly(rows) == [("2026-01-02", 6.0), ("2026-01-05", 7.0)]


def test_dividends_from_rehab_takes_cash_rows_without_double_counting():
    from app.services import splits

    nan = float("nan")
    rows = [
        {"ex_div_date": "2020-08-31", "per_cash_div": nan, "special_dividend": nan, "split_base": 1, "split_ert": 4},
        {"ex_div_date": "2020-08-07", "per_cash_div": 0.82, "special_dividend": nan},
        {"ex_div_date": "2021-01-04", "per_cash_div": 0.5, "special_dividend": 2.0},  # regular wins
        {"ex_div_date": "2022-01-04", "per_cash_div": nan, "special_dividend": 1.5},
    ]
    assert splits.dividends_from_rehab(rows) == [("2020-08-07", 0.82), ("2021-01-04", 0.5), ("2022-01-04", 1.5)]


def test_total_return_reinvests_at_the_prior_close_in_todays_share_terms():
    # a $1 dividend (paid pre 2-for-1 split) on a $100 raw close = 1% reinvested;
    # the closes are already split-only ($50), so the dividend becomes $0.50
    daily = [("2024-01-01", 50.0), ("2024-01-02", 49.5), ("2024-01-03", 51.0)]
    f = compare_service.total_return(daily, [("2024-01-02", 1.0)], [("2024-06-01", 2.0)])
    assert f["2024-01-01"] == 1.0
    assert abs(f["2024-01-02"] - 1.01) < 1e-9
    assert abs(f["2024-01-03"] - 1.01) < 1e-9
    # a dividend before the first close is skipped (nothing to reinvest at)
    assert compare_service.total_return(daily, [("2023-12-01", 1.0)], [])["2024-01-03"] == 1.0
