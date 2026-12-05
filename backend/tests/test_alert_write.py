"""Price-reminder writes: the one thing this app sends back to moomoo.

Two things these lock down. First the int64 key, which is the quiet one: the
keys look like 1763715912130575717, JSON numbers are IEEE doubles in a browser,
and as a number that lands on ...600 — so every edit and delete would address
a DIFFERENT reminder than the one on screen, silently. It is a string the whole
way out and only becomes an int at the SDK call.

Second, that a reminder write cannot reach a trade context. A reminder carries
no account, env or quantity and lives on the quote context; the order firewall
is unaffected, and these tests fail if that ever stops being true.

Uses a stub quote context, so nothing touches OpenD.
"""
from datetime import datetime, timezone
from types import SimpleNamespace

import pandas as pd
import pytest
from fastapi import HTTPException
from moomoo import RET_ERROR, RET_OK

from app.moomoo_client import MoomooClient, MoomooError
from app.routers.market import (
    create_alert,
    duplicate_alert,
    created_at_from_key,
    delete_alert,
    update_alert,
)
from app.schemas import AlertIn, AlertPatch

# A real key from the live account — deliberately not a round number, because
# the rounding this guards against only shows up past 2^53.
BIG_KEY = "1763715912130575717"


class StubQuoteCtx:
    def __init__(self, fail: str | None = None) -> None:
        self.calls: list[dict] = []
        self.fail = fail

    def set_price_reminder(self, **kwargs):
        self.calls.append(kwargs)
        if self.fail:
            return RET_ERROR, self.fail
        return RET_OK, int(BIG_KEY)

    def get_market_snapshot(self, codes):
        return RET_OK, pd.DataFrame([{"code": c, "last_price": 100.0} for c in codes])


def make_client(fail: str | None = None) -> MoomooClient:
    client = MoomooClient()
    client._quote_ctx = StubQuoteCtx(fail)  # type: ignore[assignment]
    return client


# --- client ---------------------------------------------------------------


def test_add_sends_type_freq_value_and_returns_a_string_key():
    client = make_client()
    key = client.set_price_reminder(
        code="US.NVDA", op="ADD", reminder_type="PRICE_DOWN", freq="ONCE", value=170.5
    )
    assert key == BIG_KEY, "int64 key must survive as text, not as a float"
    assert isinstance(key, str)
    sent = client._quote_ctx.calls[0]  # type: ignore[attr-defined]
    assert sent["code"] == "US.NVDA"
    assert sent["value"] == 170.5
    assert "key" not in sent, "ADD must not send a key"


def test_delete_sends_only_the_key():
    client = make_client()
    client.set_price_reminder(code="US.NVDA", op="DEL", key=int(BIG_KEY))
    sent = client._quote_ctx.calls[0]  # type: ignore[attr-defined]
    assert sent["key"] == int(BIG_KEY)
    # The SDK ignores these for DEL; sending them anyway is how you end up
    # debugging an error the API never raised.
    for ignored in ("reminder_type", "reminder_freq", "value", "note"):
        assert ignored not in sent


def test_edit_or_delete_without_a_key_is_refused():
    client = make_client()
    for op in ("DEL", "MODIFY", "ENABLE", "DISABLE"):
        with pytest.raises(MoomooError, match="key"):
            client.set_price_reminder(code="US.NVDA", op=op)


def test_unknown_op_is_refused_before_the_sdk():
    client = make_client()
    with pytest.raises(MoomooError, match="unsupported"):
        client.set_price_reminder(code="US.NVDA", op="DEL_ALL", key=1)
    assert client._quote_ctx.calls == []  # type: ignore[attr-defined]


def test_a_write_drops_the_cached_list():
    """Without this the page re-renders from the copy taken before the edit."""
    client = make_client()
    client._cache["price_reminders"] = (float("inf"), [{"code": "US.OLD"}])
    client.set_price_reminder(
        code="US.NVDA", op="ADD", reminder_type="PRICE_UP", freq="ONCE", value=5
    )
    assert "price_reminders" not in client._cache


def test_reminder_writes_never_touch_a_trade_context():
    """The order firewall covers orders; this covers everything else."""
    client = make_client()
    client._trd_ctx = None  # type: ignore[assignment]
    client.set_price_reminder(
        code="US.NVDA", op="ADD", reminder_type="PRICE_UP", freq="ONCE", value=5
    )
    assert len(client._quote_ctx.calls) == 1  # type: ignore[attr-defined]


# --- router ---------------------------------------------------------------
#
# Called directly rather than over HTTP: nothing else in this suite spins up a
# TestClient (which would pull in httpx), and these endpoints are thin enough
# that the validation IS the behaviour worth testing.


class StubRequest:
    """Only what the endpoints actually read off a Request."""

    def __init__(self, client: MoomooClient, **params: str) -> None:
        self.app = SimpleNamespace(state=SimpleNamespace(client=client))
        self.query_params = params


def test_post_creates_and_returns_the_key_as_text():
    client = make_client()
    out = create_alert(
        AlertIn(code="US.NVDA", reminder_type="PRICE_DOWN", freq="ONCE", value=170.5),
        StubRequest(client),
    )
    assert out.key == BIG_KEY
    assert isinstance(out.key, str), "a JSON number here would round the key"
    # And the serialised form keeps every digit.
    assert BIG_KEY in out.model_dump_json()


def test_post_rejects_an_unsupported_type_and_a_free_price():
    client = make_client()
    with pytest.raises(HTTPException) as bad_type:
        create_alert(AlertIn(code="US.NVDA", reminder_type="TURNOVER_UP", value=1), StubRequest(client))
    assert bad_type.value.status_code == 400
    with pytest.raises(HTTPException) as free:
        create_alert(AlertIn(code="US.NVDA", reminder_type="PRICE_UP", value=0), StubRequest(client))
    assert free.value.status_code == 400
    assert client._quote_ctx.calls == []  # type: ignore[attr-defined]


def test_patch_needs_the_code_and_the_type():
    client = make_client()
    with pytest.raises(HTTPException) as no_code:
        update_alert(BIG_KEY, AlertPatch(value=1), StubRequest(client))
    assert no_code.value.status_code == 400
    with pytest.raises(HTTPException) as no_type:
        update_alert(BIG_KEY, AlertPatch(value=1), StubRequest(client, code="US.NVDA"))
    assert no_type.value.status_code == 400
    assert client._quote_ctx.calls == []  # type: ignore[attr-defined]


def test_patch_edits_then_enables_in_that_order():
    """A MODIFY carries the old enabled state, so it must not run last."""
    client = make_client()
    update_alert(
        BIG_KEY,
        AlertPatch(value=180, reminder_type="PRICE_UP", enabled=True),
        StubRequest(client, code="US.NVDA"),
    )
    ops = [str(c["op"]).upper() for c in client._quote_ctx.calls]  # type: ignore[attr-defined]
    assert len(ops) == 2
    assert "MODIFY" in ops[0]
    assert "ENABLE" in ops[1]


def test_patch_enable_only_does_not_modify():
    client = make_client()
    update_alert(BIG_KEY, AlertPatch(enabled=False), StubRequest(client, code="US.NVDA"))
    calls = client._quote_ctx.calls  # type: ignore[attr-defined]
    assert len(calls) == 1
    assert "DISABLE" in str(calls[0]["op"]).upper()


def test_delete_passes_the_full_key_unrounded():
    client = make_client()
    delete_alert(BIG_KEY, StubRequest(client, code="US.NVDA"))
    assert client._quote_ctx.calls[0]["key"] == int(BIG_KEY)  # type: ignore[attr-defined]


def test_delete_needs_the_code():
    client = make_client()
    with pytest.raises(HTTPException):
        delete_alert(BIG_KEY, StubRequest(client))


def test_hitting_moomoos_per_stock_limit_reads_as_a_user_error():
    """A 502 would read as "the dashboard broke" rather than "you're at 10"."""
    client = make_client(fail="the reminder count exceed the limit")
    with pytest.raises(HTTPException) as exc:
        create_alert(AlertIn(code="US.NVDA", reminder_type="PRICE_UP", value=5), StubRequest(client))
    assert exc.value.status_code == 400


def test_a_genuine_sdk_failure_is_still_a_502():
    client = make_client(fail="quote context disconnected")
    with pytest.raises(HTTPException) as exc:
        create_alert(AlertIn(code="US.NVDA", reminder_type="PRICE_UP", value=5), StubRequest(client))
    assert exc.value.status_code == 502


# --- when the alert was set, read out of the key -------------------------
#
# moomoo returns no created-at for a reminder. The key is a snowflake int64, so
# the date is decoded from its millisecond-epoch prefix - an inference about an
# undocumented id format, which is exactly the kind of thing that needs a net
# under it. The rule these lock in: a key that doesn't fit the shape reports
# NOTHING. A blank is honest; a confident wrong date is not.


def test_a_real_key_decodes_to_the_day_it_was_set():
    """BIG_KEY is a live reminder; its prefix is 2025-11-21T09:05:12Z."""
    got = created_at_from_key(BIG_KEY)
    assert got is not None
    assert got.startswith("2025-11-21T09:05:12")
    assert got.endswith("+00:00"), "UTC, so the browser can localise it"


def test_every_live_key_decodes_into_the_past():
    """Sampled from the 171 reminders on the account - the property that made
    this trustworthy enough to show. If any key decoded to the future, the
    prefix would not be a timestamp and the whole feature would be a guess."""
    now = datetime.now(timezone.utc)
    for key in (
        "1790776392711006391",
        "1763715912130575717",
        "1780758915069904674",
        "1780584183161776434",
        "1756654136372407015",
    ):
        got = created_at_from_key(key)
        assert got is not None, key
        assert datetime.fromisoformat(got) < now, key


@pytest.mark.parametrize(
    "key",
    [
        None,
        "",
        "0",
        "17637159121305757",  # 17 digits - not the id shape
        "17637159121305757170",  # 20 digits
        "1763715912130575abc",
        "-763715912130575717",
        "9999999999999999999",  # 19 digits, but decodes to 2286 - the future
        "1000000000000000000",  # 19 digits, but 2001 - before reminders existed
    ],
)
def test_anything_that_is_not_that_shape_reports_nothing(key):
    assert created_at_from_key(key) is None


def test_the_create_response_carries_the_date_it_just_got():
    """So a freshly added alert reads "set today" without waiting for a refetch."""
    client = make_client()
    out = create_alert(
        AlertIn(code="US.NVDA", reminder_type="PRICE_UP", value=5), StubRequest(client)
    )
    assert out.created_at == created_at_from_key(BIG_KEY)


def test_one_alert_per_price():
    rows = [{"code": "US.NVDA", "value": 180.0, "enable": True}, {"code": "US.AMD", "value": 150.0}]
    assert duplicate_alert(rows, "US.NVDA", 180.0) is rows[0]
    assert duplicate_alert(rows, "us.nvda", 180.1) is rows[0]  # within 0.1%
    assert duplicate_alert(rows, "US.NVDA", 182.0) is None
    assert duplicate_alert(rows, "US.TSM", 150.0) is None  # other ticker
