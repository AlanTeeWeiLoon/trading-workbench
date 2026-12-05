"""The funding record: moomoo cash-flow rows classified on read, net deposits
and income for the growth curve (services/cash_flow_service.py)."""
from types import SimpleNamespace as R

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import CashFlow, CashFlowSync
from app.services import cash_flow_service as CF


def row(t, amount, remark=None, cur="USD"):
    return R(cashflow_type=t, amount=amount, remark=remark, currency=cur)


@pytest.mark.parametrize(
    "r, k",
    [
        # real rows from a FUTUSG account (Dec 2024 / Oct 2026)
        (row("Others", 500.0, "PAYNOW2412111750339988504120241211175034", "SGD"), "deposit"),
        (row("Others", 3000.0, "DDIIRGPC352221426fppwx720", "SGD"), "deposit"),
        (row("Currency Exchange", 2211.93, "TRANSFER FROM UNIVERSAL SECURITIES ACCOUNT (SGD -> USD 1.35628)"), "fx"),
        (row("Cash Dividend", 4.51, "NVIDIA CORPORATION COM(NVDA) dividend, USD 0.25 per share"), "dividend"),
        (row("NRA Withholding Tax", -1.35, "NRA withholding tax - NVIDIA ..."), "tax"),
        (row("Dividend Tax", -3.98, "UNH 6.00000000 SHARES WITHHOLDING TAX -0.663 USD PER SHARE - TAX"), "tax"),
        (row("Fund Dividend", 0.62, "Fund Cash Dividend", "SGD"), "dividend"),
        (row("Others", -7.26, "Interest In Sep."), "interest"),
        (row("Coupon", 20.0, "Cash Voucher", "SGD"), "coupon"),
        (row("Fund Subscription", -500.0, "Fund Subscription#Fullerton SGD Cash Fund", "SGD"), "fund_sub"),
        (row("Money Transfers", -100.0), "transfer"),
        (row("Others", -317.5, None), "trade"),  # a buy settling: no reference
        (row("Others", -10.0, "14f5c4", "SGD"), "other"),
    ],
)
def test_rows_are_classified_by_type_and_remark(r, k):
    assert CF.kind(r) == k


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def _add(s, i, day, t, amount, remark=None, cur="USD"):
    s.add(CashFlow(account="real", cashflow_id=str(i), clearing_date=day, currency=cur, cashflow_type=t,
                   amount=amount, remark=remark))


def test_net_deposits_use_that_days_exchange_rate_and_income_nets_tax_and_interest(session):
    _add(session, 1, "2024-12-17", "Others", 3000.0, "DDIIRGPC352221426", "SGD")
    _add(session, 2, "2024-12-17", "Currency Exchange", 2211.93, "TRANSFER FROM ... (SGD -> USD 1.35628)")
    _add(session, 3, "2024-12-19", "Others", 5500.0, "DDIIRGPC354223801", "SGD")  # no FX that day
    _add(session, 4, "2026-10-01", "Cash Dividend", 4.51, "NVIDIA (NVDA) dividend")
    _add(session, 5, "2026-10-01", "NRA Withholding Tax", -1.35, "tax")
    _add(session, 6, "2026-10-01", "Others", -7.26, "Interest In Sep.")
    _add(session, 7, "2026-10-02", "Others", -300.0, None)  # a trade: not income, not a deposit
    session.commit()
    dep = CF.net_deposits_usd(session, "real", usd_sgd=1.30)
    assert dep[0] == ("2024-12-17", round(3000 / 1.35628, 2))
    assert dep[1][1] == pytest.approx(3000 / 1.35628 + 5500 / 1.30, abs=0.01)
    assert CF.income_by_day(session, "real") == {"2026-10-01": pytest.approx(4.51 - 1.35 - 7.26)}
    sm = CF.summary(session, "real", 1.30)
    assert sm["dividends_by_stock"] == [{"name": "NVDA", "usd": 4.51}]
    assert all(r["kind"] != "trade" for r in sm["recent"])


class FakeClient:
    def __init__(self, book):
        self.book, self.calls = book, []

    def cash_flow(self, account, day):
        self.calls.append(day)
        return self.book.get(day, [])


def test_sync_walks_dates_and_resumes(session, monkeypatch):
    monkeypatch.setattr(CF, "PACE_S", 0)
    factory = lambda: session  # noqa: E731
    session.close = lambda: None  # the same session stands in for each `with`
    session.merge(CashFlowSync(account="real", synced_through="2026-10-01", first_date="2026-09-01"))
    session.commit()
    c = FakeClient({"2026-10-02": [{"cashflow_id": 9, "clearing_date": "2026-10-02", "currency": "USD",
                                   "cashflow_type": "Cash Dividend", "cashflow_amount": 1.0, "cashflow_remark": "X (AAA)"}]})
    n = CF.sync(c, factory, "real", until="2026-10-03")
    assert c.calls[-2:] == ["2026-10-02", "2026-10-03"] and n == len(c.calls)
    assert session.get(CashFlowSync, "real").synced_through == "2026-10-03"
    assert session.get(CashFlow, ("real", "9")).amount == 1.0


@pytest.mark.parametrize(
    "remark, name",
    [
        ("NVDA 11.04000000 SHARES DIVIDENDS 0.00999999 USD PER SHARE", "NVDA"),
        ("<SG D05> Cash Dividend @ 0.60 Per Share", "D05"),
        ("D05 CASH DIVIDEND @ SGD 0.6 & 0.15 PER SHARE", "D05"),
        ("NVIDIA CORPORATION COM(NVDA) dividend, USD 0.25 per share", "NVDA"),
        ("Fund Cash Dividend", "Money-Market Fund"),
    ],
)
def test_dividend_names_from_each_remark_format(remark, name):
    assert CF.dividend_name(remark) == name
