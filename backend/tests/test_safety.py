"""Firewall layer 3 behavior: startup account selection.

Orders need a SIMULATE pin (mandatory); the live account is optional and
read-only. Any ambiguity or misconfiguration must abort the process.
"""
import pandas as pd
import pytest

from app.safety import select_accounts

LIVE = "REAL"  # the SDK's string for the live environment (test data only)
SIM = "SIMULATE"


class StubClient:
    def __init__(self, df: pd.DataFrame) -> None:
        self._df = df

    def get_acc_list(self) -> pd.DataFrame:
        return self._df


def _df(rows):
    return pd.DataFrame(rows, columns=["acc_id", "trd_env", "acc_type"])


def test_aborts_when_only_live_accounts():
    client = StubClient(_df([[111, LIVE, "MARGIN"]]))
    with pytest.raises(SystemExit):
        select_accounts(client)


def test_aborts_when_no_accounts_at_all():
    client = StubClient(_df([]))
    with pytest.raises(SystemExit):
        select_accounts(client)


def test_aborts_when_preferred_paper_acc_is_live():
    client = StubClient(_df([[111, LIVE, "MARGIN"], [222, SIM, "CASH"]]))
    with pytest.raises(SystemExit):
        select_accounts(client, paper_pref=111)


def test_paper_only_returns_no_live_account():
    client = StubClient(_df([[222, SIM, "CASH"]]))
    assert select_accounts(client) == (222, None)


def test_attaches_first_live_account_read_only():
    client = StubClient(
        _df([[111, LIVE, "MARGIN"], [222, SIM, "CASH"], [333, LIVE, "MARGIN"]])
    )
    assert select_accounts(client) == (222, 111)


def test_respects_preferred_live_account():
    client = StubClient(
        _df([[111, LIVE, "MARGIN"], [222, SIM, "CASH"], [333, LIVE, "MARGIN"]])
    )
    assert select_accounts(client, real_pref=333) == (222, 333)


def test_aborts_when_preferred_live_acc_is_not_live():
    client = StubClient(_df([[111, LIVE, "MARGIN"], [222, SIM, "CASH"]]))
    with pytest.raises(SystemExit):
        select_accounts(client, real_pref=222)  # points at the paper account


def test_allow_real_false_never_attaches_live():
    client = StubClient(_df([[111, LIVE, "MARGIN"], [222, SIM, "CASH"]]))
    assert select_accounts(client, allow_real=False) == (222, None)


def test_respects_preferred_paper_account():
    client = StubClient(_df([[222, SIM, "CASH"], [333, SIM, "MARGIN"]]))
    assert select_accounts(client, paper_pref=333) == (333, None)
