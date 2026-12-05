"""Candle cache fetch policy — the history-floor guard that stops a warm-up
start (earlier than the source actually provides) from re-downloading on every
request. Pure SQLite + a fake client; no moomoo.
"""
from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.services import kline_service


@pytest.fixture()
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)
    with maker() as s:
        yield s


@pytest.fixture(autouse=True)
def _reset_state():
    # Module-level caches persist across calls in-process — clear them per test.
    kline_service._history_floor.clear()
    kline_service._last_attempt.clear()
    yield
    kline_service._history_floor.clear()
    kline_service._last_attempt.clear()


class FakeClient:
    """Returns intraday bars only back to `floor_days` ago, no matter how far
    back it's asked — mimicking moomoo's capped intraday history."""

    def __init__(self, floor_days: int):
        self.floor_days = floor_days
        self.calls: list[str] = []

    def history_kline(self, code, start, end, period="K_DAY", extended_time=False):
        self.calls.append(start)
        first = date.today() - timedelta(days=self.floor_days)
        last = date.today()
        out = []
        d = first
        while d <= last:
            out.append(
                {
                    "time_key": f"{d.isoformat()} 10:00:00",
                    "open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0,
                    "volume": 1, "turnover": 1.0,
                }
            )
            d += timedelta(days=1)
        return out


def test_backfill_beyond_available_history_does_not_refetch(session):
    """A start earlier than the source's floor must fetch once, then serve from
    cache — not re-download on every call (the 'switching is always slow' bug)."""
    client = FakeClient(floor_days=60)
    start = (date.today() - timedelta(days=74)).isoformat()  # warm-up beyond floor

    kline_service.get_candles(client, session, "US.NVDA", start, period="K_15M")
    assert client.calls == [start]  # cold: one deep backfill from the warm-up start

    # Same request again (rapid switch): floor pinned + cooldown → no new download.
    kline_service.get_candles(client, session, "US.NVDA", start, period="K_15M")
    assert len(client.calls) == 1  # still one — served from cache

    # After the cooldown, an intraday chart refreshes its TAIL (a short overlap
    # from the newest bar) — it must NOT re-backfill the futile deep window again.
    kline_service._last_attempt.clear()
    kline_service.get_candles(client, session, "US.NVDA", start, period="K_15M")
    assert len(client.calls) == 2
    assert client.calls[1] > start  # a recent tail, not another 74-day backfill


def test_extended_uses_a_separate_cache_namespace(session):
    """Regular and extended intraday bars never share a period, so one can't
    satisfy the other's request."""
    client = FakeClient(floor_days=60)
    start = (date.today() - timedelta(days=30)).isoformat()

    kline_service.get_candles(client, session, "US.NVDA", start, period="K_15M")
    n_regular = len(client.calls)
    # Extended is a cold cache of its own → triggers its own fetch.
    kline_service.get_candles(
        client, session, "US.NVDA", start, period="K_15M", extended=True
    )
    assert len(client.calls) == n_regular + 1
    # Stored under the _ETH namespace, distinct from the regular rows.
    reg = kline_service.read_cached(session, "US.NVDA", start, "K_15M")
    eth = kline_service.read_cached(session, "US.NVDA", start, "K_15M_ETH")
    assert len(reg) > 0 and len(eth) > 0


# ---- forming (mid-session) bars -------------------------------------------------

def _candle(day: str, synced: str | None):
    from app.db.models import Candle

    return Candle(code="US.X", period="K_DAY", time_key=f"{day} 00:00:00", open=1, high=1, low=1,
                  close=1, volume=1, synced_at=synced)


def test_drop_unsettled_removes_a_mid_session_last_bar():
    rows = [_candle("2026-10-01", "2026-10-02T01:00:00+00:00"),
            _candle("2026-10-02", "2026-10-02T17:30:00+00:00")]  # synced during the US session
    assert [r.time_key[:10] for r in kline_service.drop_unsettled(rows)] == ["2026-10-01"]


def test_drop_unsettled_keeps_a_settled_or_legacy_bar():
    settled = [_candle("2026-10-02", "2026-10-03T00:30:00+00:00")]
    legacy = [_candle("2026-10-02", None)]
    assert len(kline_service.drop_unsettled(settled)) == 1
    assert len(kline_service.drop_unsettled(legacy)) == 1
    assert kline_service.drop_unsettled([]) == []


def test_settle_time_follows_the_market():
    from datetime import datetime, timezone

    assert kline_service.settles_at("2026-10-02", "US.AAPL") == datetime(2026, 10, 2, 21, 15, tzinfo=timezone.utc)
    assert kline_service.settles_at("2026-10-02", "HK.00700") == datetime(2026, 10, 2, 8, 30, tzinfo=timezone.utc)
    assert kline_service.settles_at("2026-10-02", "XX.FOO") == datetime(2026, 10, 3, tzinfo=timezone.utc)
    # a US bar synced right after the close is final
    after_close = [_candle("2026-10-02", "2026-10-02T21:30:00+00:00")]
    assert len(kline_service.drop_unsettled(after_close)) == 1


@pytest.mark.parametrize("module", ["bounce_service", "force_strike_service", "bfb_service"])
def test_strategy_scans_ignore_a_forming_bar(module, monkeypatch):
    """The funnels / screener scans read settled bars only, like the Signals
    tracker: a mid-session last bar must never reach the detector."""
    import importlib

    svc = importlib.import_module(f"app.services.{module}")
    rows = [_candle("2026-10-01", "2026-10-02T01:00:00+00:00"),
            _candle("2026-10-02", "2026-10-02T17:30:00+00:00")]
    seen: list[str] = []
    monkeypatch.setattr(svc, "get_candles", lambda *a, **k: rows)
    monkeypatch.setattr(svc, "is_stale", lambda *a, **k: False)
    monkeypatch.setattr(svc, "detect", lambda bars, *a, **k: seen.append(bars[-1].d))
    svc.scan(None, None, ["US.X"], "DAY")
    assert seen == ["2026-10-01"]
