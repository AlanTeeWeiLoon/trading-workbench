from app.services.fundamentals_service import drop_bad_periods


def _data(vals):
    periods = [f"P{i}" for i in range(len(vals))]
    return periods, {
        "periods": periods,
        "metrics": {
            "revenue": [{"period": p, "value": v} for p, v in zip(periods, vals)],
            "eps": [{"period": p, "value": 1.0} for p in periods],
        },
    }


def test_drop_bad_periods_removes_a_corrupt_quarter():
    """TSM's 2026/Q3 arrived ~3,000x too big on every line: that period goes."""
    periods, data = _data([1.0e12, 1.1e12, 1.2e12, 1.3e12, 3.9e15])
    out = drop_bad_periods(data)
    assert out["periods"] == periods[:4]
    assert [r["period"] for r in out["metrics"]["eps"]] == periods[:4]


def test_drop_bad_periods_keeps_a_normal_series():
    periods, data = _data([1.0e12, 1.1e12, 1.2e12, 1.3e12, 2.0e12])
    assert drop_bad_periods(data)["periods"] == periods


def test_drop_bad_periods_keeps_a_young_company_taking_off():
    """ASTS: ~1M a quarter, then 14.7M, 54.3M - real growth, kept."""
    periods, data = _data([0.5e6, 0.9e6, 1.1e6, 1.9e6, 0.7e6, 1.2e6, 14.7e6, 54.3e6, 14.7e6, 31.5e6])
    assert drop_bad_periods(data)["periods"] == periods


def test_drop_bad_periods_catches_a_broken_middle_quarter():
    periods, data = _data([1.0e12, 1.1e12, 3.9e15, 1.3e12, 1.4e12])
    assert drop_bad_periods(data)["periods"] == [p for p in periods if p != "P2"]
