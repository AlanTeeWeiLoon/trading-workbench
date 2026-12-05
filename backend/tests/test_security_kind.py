"""What kind of security a quote is - the stock page drops financials,
earnings, analysts and the moat estimate for anything that isn't a stock.

moomoo's snapshot carries `trust_valid` (True for SPY/SMH, False for NVDA,
checked against the live API 2026-10-03), and its fund fields are NaN on a
stock - which must not leak into JSON.
"""
import numpy as np

from app.routers.market import _fin, _kind, _to_quote


def test_a_fund_is_an_etf():
    assert _kind("US.SMH", {"trust_valid": True}) == "etf"


def test_pandas_hands_back_numpy_bools_not_python_ones():
    """`is True` is false for np.True_ - the check has to survive that."""
    assert _kind("US.SPY", {"trust_valid": np.True_}) == "etf"
    assert _kind("US.NVDA", {"trust_valid": np.False_}) == "stock"


def test_a_company_is_a_stock():
    assert _kind("US.NVDA", {"trust_valid": False}) == "stock"
    assert _kind("US.NVDA", {}) == "stock"


def test_a_moomoo_index_code_is_an_index():
    assert _kind("US..SPX", {}) == "index"


def test_nan_fund_fields_become_null_not_invalid_json():
    assert _fin(float("nan")) is None
    assert _fin(np.nan) is None
    assert _fin("609.0") == 609.0


def test_the_quote_carries_the_fund_block():
    q = _to_quote(
        "US.SMH",
        {
            "last_price": 630.6,
            "trust_valid": True,
            "trust_aum": 75749877616.482,
            "trust_netAssetValue": 609.0,
            "trust_premium": 3.546,
            "trust_dividend_yield": 0.18,
            "trust_outstanding_units": 123091874.0,
            "trust_assetClass": "N/A",
        },
    )
    assert q.kind == "etf"
    assert q.etf_nav == 609.0 and q.etf_premium_pct == 3.546
    assert q.etf_asset_class is None, "moomoo's 'N/A' is not an asset class"


def test_a_stock_quote_has_no_fund_block():
    q = _to_quote("US.NVDA", {"last_price": 233.95, "trust_valid": False, "trust_aum": float("nan")})
    assert q.kind == "stock"
    assert q.etf_aum is None
