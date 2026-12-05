"""Key Metrics fallback: debt, cash, equity and EBITDA from moomoo statements."""
from app.services import moomoo_metrics as M


class _Client:
    def __init__(self, reports):
        self.reports = reports

    def financials(self, code, statement, ft, num=12):
        rows = self.reports[statement][:num]
        return {"report_list": [{"item_list": [{"display_name": k, "data": v} for k, v in r.items()]} for r in rows]}


def test_balance_figures_debt_cash_equity_ebitda():
    c = _Client({
        2: [{"Short-Term Debt and Capital Lease Obligation": 10.0, "Long Term Debt and Capital Lease Obligation": 90.0,
             "Cash and Cash Equivalents & Short-Term Investments": 40.0, "Total Equity": 200.0}],
        1: [{"Operating Profit": 20.0}] * 4,
        3: [{"Depreciation & Depletion & Amortization": 5.0}] * 4,
    })
    f = M.balance_figures(c, "US.X")
    assert f == {"debt": 100.0, "cash": 40.0, "equity": 200.0, "ebitda": 100.0}


def test_balance_figures_missing_lines_stay_none():
    c = _Client({2: [{}], 1: [{"Operating Profit": 1.0}] * 3, 3: []})
    f = M.balance_figures(c, "US.BANK")
    assert f["debt"] is None and f["ebitda"] is None
