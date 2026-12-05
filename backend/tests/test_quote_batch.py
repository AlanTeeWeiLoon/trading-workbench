"""Snapshot batching: throttles back off, bad codes get remembered, and the
cache is per code.

The bug these cover: a rejected 110-code snapshot used to be SPLIT in half and
retried recursively. When the rejection was moomoo saying "request too
frequent", that answered a rate limit by roughly doubling the request rate, and
the dashboard heat map came back empty or half-filled at random.

Uses a stub quote context so nothing touches OpenD.
"""
import pandas as pd
from moomoo import RET_ERROR, RET_OK

from app.moomoo_client import MoomooClient


class StubQuoteCtx:
    """Records every snapshot call and replays a scripted outcome.

    `fail_with` maps a frozenset of codes -> error string; any call whose codes
    match returns RET_ERROR. Everything else succeeds.
    """

    def __init__(self, fail_with=None, fail_all_times: int = 0, error: str = "boom"):
        self.calls: list[list[str]] = []
        self.fail_with = fail_with or {}
        self.fail_all_times = fail_all_times
        self.error = error

    def get_market_snapshot(self, codes):
        self.calls.append(list(codes))
        if self.fail_all_times > 0:
            self.fail_all_times -= 1
            return RET_ERROR, self.error
        key = frozenset(codes)
        for bad, msg in self.fail_with.items():
            if bad & key:
                return RET_ERROR, msg
        return RET_OK, pd.DataFrame(
            [{"code": c, "last_price": 1.0, "name": c} for c in codes]
        )


def make_client(ctx: StubQuoteCtx) -> MoomooClient:
    client = MoomooClient()
    client._quote_ctx = ctx  # type: ignore[assignment]
    return client


def test_throttle_backs_off_once_and_does_not_split(monkeypatch):
    """A rate limit must never fan out into more requests."""
    slept: list[float] = []
    monkeypatch.setattr("app.moomoo_client.time.sleep", lambda s: slept.append(s))
    # Fails once with a throttle, then succeeds.
    ctx = StubQuoteCtx(fail_all_times=1, error="request is too frequent")
    client = make_client(ctx)

    out = client.quotes(["US.A", "US.B", "US.C", "US.D"])

    assert set(out) == {"US.A", "US.B", "US.C", "US.D"}
    # Exactly two calls: the throttled one and the retry of the SAME codes.
    assert len(ctx.calls) == 2
    assert ctx.calls[0] == ctx.calls[1], "retry must resend the whole chunk, not a half"
    assert slept == [2.0]


def test_persistent_throttle_drops_the_chunk_instead_of_splitting(monkeypatch):
    monkeypatch.setattr("app.moomoo_client.time.sleep", lambda s: None)
    ctx = StubQuoteCtx(fail_all_times=99, error="request is too frequent")
    client = make_client(ctx)

    assert client.quotes(["US.A", "US.B", "US.C", "US.D"]) == {}
    # One attempt + one retry, then give up. Never 2/4/8 bisecting calls.
    assert len(ctx.calls) == 2


def test_unquotable_code_is_isolated_then_remembered():
    ctx = StubQuoteCtx(fail_with={frozenset({"SG.D05"}): "no right to this market"})
    client = make_client(ctx)

    first = client.quotes(["US.A", "US.B", "SG.D05", "US.C"])
    assert set(first) == {"US.A", "US.B", "US.C"}
    assert "SG.D05" in client._quote_deny

    # Next poll: the good codes are cached and the bad one is not retried,
    # so nothing at all goes to the SDK.
    before = len(ctx.calls)
    second = client.quotes(["US.A", "US.B", "SG.D05", "US.C"])
    assert set(second) == {"US.A", "US.B", "US.C"}
    assert len(ctx.calls) == before, "denied code must not be re-requested"


def test_cache_is_per_code_so_accounts_share_overlapping_tickers():
    ctx = StubQuoteCtx()
    client = make_client(ctx)

    client.quotes(["US.NVDA", "US.MSFT", "US.AAPL"])  # "paper" positions
    asked_first = sum(len(c) for c in ctx.calls)

    client.quotes(["US.NVDA", "US.MSFT", "US.AMZN"])  # "real" positions
    newly_asked = [c for call in ctx.calls[1:] for c in call]

    assert asked_first == 3
    # Only the genuinely new code goes out; the two shared names are served
    # from cache. Under the old whole-batch key this refetched all three.
    assert newly_asked == ["US.AMZN"]


def test_chunking_splits_a_large_request():
    ctx = StubQuoteCtx()
    client = make_client(ctx)
    codes = [f"US.S{i}" for i in range(110)]

    out = client.quotes(codes)

    assert len(out) == 110
    assert [len(c) for c in ctx.calls] == [50, 50, 10]


def test_snapshots_shares_the_quotes_path(monkeypatch):
    """snapshots() used to be a SECOND batching path with its own per-batch
    cache and its own bisect-on-failure, so the backoff fix never reached it.
    A throttle then truncated a price sweep to whatever the first chunk held —
    which, on a sorted code list, meant only tickers near the start of the
    alphabet came back."""
    slept: list[float] = []
    monkeypatch.setattr("app.moomoo_client.time.sleep", lambda s: slept.append(s))
    ctx = StubQuoteCtx(fail_all_times=1, error="request is too frequent")
    client = make_client(ctx)

    out = client.snapshots(["US.AAPL", "US.WM", "US.ZM"])

    assert set(out) == {"US.AAPL", "US.WM", "US.ZM"}, "no ticker is lost to the throttle"
    assert out["US.ZM"] == 1.0, "and the price comes through, not just the key"
    assert len(ctx.calls) == 2, "backed off and retried the same chunk — never split"
    assert ctx.calls[0] == ctx.calls[1]


def test_snapshots_is_cached_per_code_like_quotes():
    ctx = StubQuoteCtx()
    client = make_client(ctx)
    client.snapshots(["US.A", "US.B"])
    client.snapshots(["US.B", "US.C"])  # only US.C is new
    assert [c for call in ctx.calls[1:] for c in call] == ["US.C"]
