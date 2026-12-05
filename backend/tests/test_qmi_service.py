from app.services import qmi_service as v


def years(n=6, **series):
    """n fiscal years, oldest first; each kwarg is a list or a constant."""
    out = []
    for i in range(n):
        row = {"period": f"{2020 + i}/FY"}
        for k, val in series.items():
            row[k] = val[i] if isinstance(val, list) else val
        out.append(row)
    return out


def status(checks, label_part):
    return next(c["status"] for c in checks if label_part in c["label"])


def test_consistent_is_four_of_five_up_and_above_five_years_ago():
    assert v.consistent([1, 2, 3, 4, 5, 6])[0] is True
    assert v.consistent([1, 2, 3, 2.5, 4, 5])[0] is True  # one down year is fine
    assert v.consistent([1, 2, 1.5, 3, 2.8, 4])[0] is False  # two down years
    assert v.consistent([5, 6, 7, 8, 9, 4])[0] is False  # ends below 5 years ago
    assert v.consistent([1, 2])[0] is None
    # operating cash flow allows a second down year (3 of 5)
    assert v.consistent([1, 2, 1.5, 3, 2.8, 4], slack=2)[0] is True
    assert v.consistent([1, 0.8, 1.5, 1.2, 1.1, 2], slack=2)[0] is False  # only 2 up years


def test_step1_falls_back_to_operating_income_and_skips_ocf_for_banks():
    y = years(revenue=[1, 2, 3, 4, 5, 6], net_income=[5, 1, 6, 2, 7, 3], operating_profit=[1, 2, 3, 4, 5, 6],
              ocf=[1, 2, 3, 4, 5, 6], gross_margin=50, operating_margin=30)
    c = v.step1(y, "normal")
    assert status(c, "Operating income") == v.PASS
    b = v.step1(y, "bank")
    assert status(b, "Operating cash flow") == v.NA
    assert status(b, "Gross margin") == v.NA


def test_margin_drift_rule():
    y = years(revenue=1, gross_margin=[50, 50, 49, 49, 48.5, 48.1], operating_margin=[30, 29, 28, 27, 26, 25])
    c = v.step1(y, "normal")
    assert status(c, "Gross margin") == v.PASS  # -1.9 pts
    assert status(c, "Operating margin") == v.FAIL  # -5 pts


def test_receivables_share_of_sales():
    ok = years(revenue=[100, 120, 140, 160, 180, 200], receivables=[20, 25, 29, 33, 38, 43])
    assert status(v.step4(ok, "normal"), "receivables") == v.PASS  # 20% -> 21.5% of sales
    bad = years(revenue=[100, 101, 102, 104, 106, 108], receivables=[10, 20, 30, 45, 55, 67])
    assert status(v.step4(bad, "normal"), "receivables") == v.FAIL


def test_step4_negative_equity_and_bank_roic():
    y = years(roe_5y=-50, roic_5y=30, equity=-1e9)
    c = v.step4(y, "normal")
    assert status(c, "Return on equity") == v.NA
    assert status(v.step4(years(roe_5y=15), "bank"), "invested capital") == v.NA


def test_step5_ratios_and_company_types():
    y = years(current_ratio=1.5, short_debt=1e9, long_debt=2e9, operating_profit=2e9, dna=1e9,
              interest_expense=1e8, ocf=2e9, total_assets=10e9)
    c = v.step5(y, "normal")
    assert all(x["status"] == v.PASS for x in c)  # CR 1.5, D/EBITDA 1.0, servicing 5%
    assert v.step5(y, "reit")[0]["status"] == v.PASS  # gearing 30%
    assert v.step5(y, "bank")[0]["status"] == v.MANUAL
    assert v.step5(y, "property")[0]["status"] == v.NA
    heavy = years(current_ratio=0.8, short_debt=5e9, long_debt=5e9, operating_profit=2e9, dna=0,
                  interest_expense=9e8, ocf=2e9)
    assert [x["status"] for x in v.step5(heavy, "normal")] == [v.FAIL, v.FAIL, v.FAIL]


def test_step6_prefers_valuesource_then_peg_psg_pb():
    y = years(ni_cagr_5y=20, equity=50e9, revenue=[1e9, 1e9, 1e9, 1e9, 1e9, 2e9])
    c, val = v.step6(y, "normal", price=100, oracle=110, pe=30, shares=1e9)
    assert c[0]["status"] == v.PASS and val["source"] == "ValueSource"
    c, val = v.step6(y, "normal", price=100, oracle=None, pe=25, shares=1e9)  # PEG 1.25
    assert c[0]["status"] == v.PASS and "PEG" in val["method"]
    c, _ = v.step6(y, "normal", price=100, oracle=None, pe=40, shares=1e9)  # PEG 2.0
    assert c[0]["status"] == v.FAIL
    c, val = v.step6(y, "bank", price=60, oracle=None, pe=10, shares=1e9)  # BVPS 50, fair 65
    assert c[0]["status"] == v.PASS and "Book" in val["method"]
    c, val = v.step6(y, "spec_growth", price=10, oracle=None, pe=None, shares=1e9)  # P/S 5, growth 100% -> PSG .05
    assert c[0]["status"] == v.PASS and "Sales Growth" in val["method"]


def _uptrend(n=300, step=0.5):
    return [100 + i * step for i in range(n)]


def test_step7_trend_states():
    up = _uptrend()
    # far above the 50 MA -> the highs of the uptrend
    c, state = v.step7(up[:-1] + [up[-1] * 1.15])
    assert state == "uptrend_extended" and c[0]["status"] == v.FAIL
    # pulled back to the 50 MA -> a dip
    dip = up[:-5] + [up[-30]] * 5
    c, state = v.step7(dip)
    assert state == "uptrend_dip" and c[0]["status"] == v.PASS
    down = [400 - i * 0.8 for i in range(300)]
    c, state = v.step7(down)
    assert state == "downtrend" and c[0]["status"] == v.FAIL
    assert v.step7([1.0] * 50)[1] == "unknown"


def test_verdict_ladder():
    def steps(**st):
        return [{"n": n, "status": st.get(f"s{n}", v.PASS)} for n in range(1, 8)]

    assert v.verdict(steps())[0] == "buy_zone"
    assert v.verdict(steps(s7=v.FAIL))[0] == "great_price"
    assert v.verdict(steps(s6=v.FAIL))[0] == "watchlist"
    assert v.verdict(steps(s3=v.FAIL))[0] == "not_great"
    assert v.verdict(steps(s5=v.MANUAL))[0] == "buy_zone"  # a bank's CET1 doesn't block
    assert v.verdict(steps(s4=v.NODATA))[0] == "incomplete"


def test_classify_uses_industry_then_sector_then_numbers():
    assert v.classify("Banks - Diversified", []) == "bank"
    assert v.classify("REIT - Retail", []) == "reit"
    assert v.classify(None, [], "Real Estate") == "reit"
    spec = years(2, net_income=[-5, -3], revenue=[100, 150])
    assert v.classify("Software", spec) == "spec_growth"
    assert v.classify("Software - Infrastructure", years(2, net_income=5, revenue=[100, 110])) == "normal"


def test_parse_statements_merges_types_oldest_first():
    rep = lambda p, items: {"period_text": p, "item_list": [{"display_name": k, "data": val} for k, val in items.items()]}
    out = v.parse_statements({
        v.INCOME: [rep("2025/FY", {"Total Revenue as Reported": 200, "Net Profit": 20}),
                   rep("2024/FY", {"Total Revenue as Reported": 100, "Net Profit": 10})],
        v.METRICS: [rep("2025/FY", {"ROIC": 15.5})],
    })
    assert [y["period"] for y in out] == ["2024/FY", "2025/FY"]
    assert out[1]["revenue"] == 200 and out[1]["roic"] == 15.5 and "roic" not in out[0]
