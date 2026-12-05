"""The Chart Scan `/patterns/scan_bars` endpoint — detect every pattern across a
supplied OHLC series, anchored to end_index so the UI can annotate the candle.

The detector itself is covered by test_candles.py; here we lock the router's
thin mapping (find_all → CandleScanBarHit) and the end_index anchoring the
annotation overlay depends on."""
from app.routers.patterns import scan_bars
from app.schemas import CandleScanBarsRequest, ScanBar


def _bar(date: str, o: float, h: float, l: float, c: float) -> ScanBar:
    return ScanBar(date=date, o=o, h=h, l=l, c=c)


# An uptrend that ends in a bearish engulfing (a big red bar swallowing the
# prior small green body) — the canonical bearish reversal.
_UPTREND_THEN_ENGULF = [
    _bar("2026-01-01", 10.0, 11.0, 9.8, 10.8),
    _bar("2026-01-02", 10.8, 12.0, 10.7, 11.8),
    _bar("2026-01-03", 11.8, 13.0, 11.7, 12.8),
    _bar("2026-01-04", 12.8, 14.0, 12.7, 13.8),
    _bar("2026-01-05", 13.8, 15.0, 13.7, 14.8),
    _bar("2026-01-06", 14.8, 15.2, 14.7, 15.0),  # small green
    _bar("2026-01-07", 15.3, 15.4, 14.0, 14.2),  # big red — engulfs bar 5
]


def test_scan_bars_anchors_bearish_engulfing_at_last_bar():
    hits = scan_bars(CandleScanBarsRequest(bars=_UPTREND_THEN_ENGULF))
    eng = [h for h in hits if h.key == "bearish_engulfing"]
    assert len(eng) == 1, [h.key for h in hits]
    h = eng[0]
    assert h.end_index == 6  # the engulfing candle — last bar in the series
    assert h.direction == "bearish"
    assert h.span == 2  # two-candle formation
    assert h.name_en == "Bearish Engulfing"
    assert h.date == "2026-01-07"


def test_scan_bars_keys_restrict_to_selected_patterns():
    hits = scan_bars(
        CandleScanBarsRequest(bars=_UPTREND_THEN_ENGULF, keys=["bearish_engulfing"])
    )
    assert {h.key for h in hits} == {"bearish_engulfing"}


def test_scan_bars_empty_series_returns_nothing():
    assert scan_bars(CandleScanBarsRequest(bars=[])) == []
