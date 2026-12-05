from app.services import rankings as rk


def test_quarter_helpers():
    assert rk.prev_q("2027Q1") == "2026Q4"
    assert rk.prev_q("2026Q3") == "2026Q2"
    assert rk.year_ago("2026Q3") == "2025Q3"
    assert rk.last_quarters("2026Q2", 4) == ["2025Q3", "2025Q4", "2026Q1", "2026Q2"]


def test_growth_needs_positive_base():
    assert rk.growth(120, 100) == 0.19999999999999996 or abs(rk.growth(120, 100) - 0.2) < 1e-9
    assert rk.growth(5, -2) is None
    assert rk.growth(None, 10) is None


def test_streak_stops_at_miss_or_missing_data():
    assert rk.streak([True, False, True, True]) == 2
    assert rk.streak([True, None, True]) == 1
    assert rk.streak([False]) == 0


def test_accel_run_counts_positive_speedups():
    assert rk.accel_run([0.05, 0.10, 0.15, 0.20]) == 3
    assert rk.accel_run([0.30, 0.10, 0.15]) == 1
    assert rk.accel_run([-0.5, -0.2, -0.1]) == 0  # less negative is not acceleration


def test_price_read_counts_days_under_falling_200_day():
    closes = [100 + i * 0.1 for i in range(250)] + [120 - i * 0.5 for i in range(60)]
    days = [f"d{i:04d}" for i in range(len(closes))]
    r = rk.price_read(days, closes)
    assert r["below_days"] > 0
    assert r["below_since"] == days[len(closes) - r["below_days"]]
    assert r["from_high"] < 0
    # a rising stock is never on a downtrend board
    up = [100 + i * 0.2 for i in range(300)]
    assert rk.price_read([str(i) for i in range(300)], up)["below_days"] == 0


def test_price_read_needs_history():
    assert rk.price_read(["a"] * 100, [1.0] * 100) is None


def test_one_class_keeps_googl_only_when_both_in_view():
    pool = [{"code": "US.GOOGL"}, {"code": "US.GOOG"}, {"code": "US.MSFT"}]
    assert [s["code"] for s in rk.one_class(pool)] == ["US.GOOGL", "US.MSFT"]
    # a watchlist holding only GOOG still shows it
    assert [s["code"] for s in rk.one_class([{"code": "US.GOOG"}])] == ["US.GOOG"]


def test_verdict_bar():
    assert rk.verdict(200, 20, 0.60, (0.01, 0.05)) == "edge"
    assert rk.verdict(200, 20, 0.60, (-0.01, 0.05)) == "weak"
    assert rk.verdict(200, 20, 0.45, (-0.08, -0.02)) == "none"
    assert rk.verdict(30, 20, 0.70, (0.02, 0.09)) == "thin"


def test_price_state_reads_only_up_to_its_bar():
    closes = [100 + i * 0.1 for i in range(250)] + [120 - i * 0.5 for i in range(60)]
    days = [f"d{i:04d}" for i in range(len(closes))]
    sma = rk.sma200(closes)
    early = rk.price_state(days, closes, sma, 249)  # before the fall
    assert early["below_days"] == 0 and early["from_high"] == 0
    assert rk.price_state(days, closes, sma, len(closes) - 1) == rk.price_read(days, closes)


def test_share_class_fold():
    from app.services.share_class import fold

    rows = [{"code": "US.GOOGL"}, {"code": "US.GOOG"}, {"code": "US.MSFT"}]
    assert [r["code"] for r in fold(rows)] == ["US.GOOGL", "US.MSFT"]
    # a held / watched second class always stays
    rows[1]["held"] = True
    assert len(fold(rows, keep=lambda r: r.get("held"))) == 3
    # peers FOR GOOG: GOOG stays, GOOGL (itself) is no peer
    assert fold(["US.GOOG", "US.GOOGL", "US.META"], subject="US.GOOG") == ["US.GOOG", "US.META"]
    assert fold(["US.GOOGL", "US.GOOG", "US.META"], subject="US.GOOGL") == ["US.GOOGL", "US.META"]
