"""Raw candles are served split-adjusted only (the moomoo app chart's basis)."""
from app.db.models import Candle
from app.services import splits


def _bar(day, close, vol=100.0):
    return Candle(code="US.X", period="K_DAY", time_key=f"{day} 00:00:00",
                  open=close, high=close, low=close, close=close, volume=vol, turnover=1.0, synced_at=None)


def test_split_only_divides_pre_split_bars(monkeypatch):
    monkeypatch.setattr(splits, "cached", lambda code: [("2024-06-10", 10.0)])
    rows = [_bar("2024-06-07", 1200.0), _bar("2024-06-10", 121.0)]
    out = splits.split_only("US.X", rows)
    assert out[0].close == 120.0 and out[0].volume == 1000.0  # pre-split: ÷10 price, ×10 volume
    assert out[1] is rows[1]  # the ex-date bar is already post-split
    assert rows[0].close == 1200.0  # stored raw row untouched


def test_split_only_leaves_dividend_stocks_raw(monkeypatch):
    monkeypatch.setattr(splits, "cached", lambda code: [])
    rows = [_bar("2024-12-18", 62.85)]
    assert splits.split_only("US.KO", rows) is rows


def test_split_before_history_changes_nothing(monkeypatch):
    monkeypatch.setattr(splits, "cached", lambda code: [("2020-01-02", 4.0)])
    rows = [_bar("2024-01-02", 50.0)]
    assert splits.split_only("US.X", rows) is rows
