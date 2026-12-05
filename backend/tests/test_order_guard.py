"""Firewall layer 2 behavior: the order path can only reach the paper account.

Uses a stub trade context to capture exactly what would hit the SDK.
"""
import pandas as pd
import pytest
from moomoo import RET_OK

from app.moomoo_client import MoomooClient, MoomooError


class StubTrdCtx:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []

    def place_order(self, **kwargs):
        self.calls.append(("place_order", kwargs))
        return RET_OK, pd.DataFrame(
            [{"order_id": "9001", "order_status": "SUBMITTED"}]
        )

    def modify_order(self, *args, **kwargs):
        self.calls.append(("modify_order", {"args": args, **kwargs}))
        return RET_OK, pd.DataFrame([{"order_id": args[1]}])

    def acctradinginfo_query(self, **kwargs):
        self.calls.append(("acctradinginfo_query", kwargs))
        return RET_OK, pd.DataFrame([{"max_cash_buy": 10.0, "max_position_sell": 0.0}])


def make_client(paper: int = 0, real: int | None = None) -> MoomooClient:
    client = MoomooClient()
    client._trd_ctx = StubTrdCtx()  # type: ignore[assignment]
    if paper:
        client.pin_accounts(paper, real)
    return client


def test_place_order_targets_paper_env_and_paper_account():
    client = make_client(paper=222, real=111)
    client.place_order(code="US.AAPL", side="BUY", qty=1, order_type="LIMIT", price=50)
    name, kwargs = client._trd_ctx.calls[0]  # type: ignore[attr-defined]
    assert name == "place_order"
    assert kwargs["trd_env"] == "SIMULATE"
    assert kwargs["acc_id"] == 222  # the paper pin, never the live one


def test_cancel_targets_paper_env_and_paper_account():
    client = make_client(paper=222, real=111)
    client.cancel_order("9001")
    name, kwargs = client._trd_ctx.calls[0]  # type: ignore[attr-defined]
    assert name == "modify_order"
    assert kwargs["trd_env"] == "SIMULATE"
    assert kwargs["acc_id"] == 222


def test_orders_refused_without_pinned_paper_account():
    client = make_client()  # nothing pinned
    with pytest.raises(MoomooError):
        client.place_order(
            code="US.AAPL", side="BUY", qty=1, order_type="LIMIT", price=50
        )
    assert client._trd_ctx.calls == []  # type: ignore[attr-defined]


def test_real_reads_refused_when_no_live_account_attached():
    client = make_client(paper=222, real=None)
    with pytest.raises(MoomooError):
        client.positions("real")


def test_unknown_account_key_refused():
    client = make_client(paper=222, real=111)
    with pytest.raises(MoomooError):
        client.positions("margin")


def test_modify_targets_paper_env_and_paper_account():
    from moomoo import ModifyOrderOp

    client = make_client(paper=222, real=111)
    client.modify_order("9001", 5, 51.5)
    name, kwargs = client._trd_ctx.calls[0]  # type: ignore[attr-defined]
    assert name == "modify_order"
    assert kwargs["args"][0] == ModifyOrderOp.NORMAL  # a modify, never enable/delete
    assert kwargs["args"][2:4] == (5.0, 51.5)
    assert kwargs["trd_env"] == "SIMULATE"
    assert kwargs["acc_id"] == 222


def test_modify_refused_without_pinned_paper_account():
    client = make_client()
    with pytest.raises(MoomooError):
        client.modify_order("9001", 5, 51.5)
    assert client._trd_ctx.calls == []  # type: ignore[attr-defined]


def test_max_qty_reads_the_paper_account():
    client = make_client(paper=222, real=111)
    out = client.max_trade_qty("US.AAPL", 100.0)
    name, kwargs = client._trd_ctx.calls[0]  # type: ignore[attr-defined]
    assert name == "acctradinginfo_query"
    assert kwargs["trd_env"] == "SIMULATE" and kwargs["acc_id"] == 222
    assert out["max_cash_buy"] == 10.0
