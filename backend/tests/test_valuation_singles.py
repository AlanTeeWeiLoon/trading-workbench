"""Single-stock fair values (data/valuation/singlestock.txt): pasted raw
ValueSource responses, de-duplicated newest-per-symbol, and merged with the
weekly S&P 500 export by date (services/valuation_service.py)."""
import json

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import StockValuation, StockValuationSingle  # noqa: F401 - registers the tables
from app.services import valuation_service as V


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'val.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def quote(sym, price, pp, closing, dp=None):
    return json.dumps({"message": "GET Request successful.", "result": {
        "symbol": sym, "price": price, "ppValue": pp, "companyName": f"{sym} Co",
        "closingDate": closing, "discountPremiumPercent": dp}}, indent=4)


def intrinsic(value, price, dp):
    return json.dumps({"message": "GET Request successful.", "result": {
        "intrinsicGuid": "0", "intrinsicValue": value, "stockPrice": price, "discountandPremium": dp}}, indent=4)


def test_pairs_intrinsic_with_the_quote_before_it_and_keeps_the_newest():
    text = "\n\n".join([
        quote("TSM", 400.0, 350.0, "10/01/2026 20:00:02", 14.3),
        intrinsic(351.0, 400.0, 13.9),
        quote("PLTR", 30.0, 20.0, "10/10/2026 20:00:00"),  # no intrinsic, no dp: computed
        quote("TSM", 422.25, 372.99, "10/15/2026 20:00:02", 13.21),
        intrinsic(372.99, 422.25, 13.21),
    ])
    out, dups = V.parse_singles(text)
    assert dups == 1 and set(out) == {"TSM", "PLTR"}
    assert out["TSM"]["oracle_value"] == 372.99 and out["TSM"]["as_of"] == "2026-10-15T20:00:02"
    assert out["PLTR"]["discount_pct"] == 50.0
    # an older copy pasted LATER still loses to the newer closing date
    out2, _ = V.parse_singles(text + "\n\n" + quote("TSM", 400.0, 350.0, "10/01/2026 20:00:02"))
    assert out2["TSM"]["oracle_value"] == 372.99


def test_compacted_file_reparses_to_the_same_entries():
    text = "\n".join([quote("B", 10.0, 9.0, "10/02/2026 20:00:00"), quote("A", 5.0, 6.0, "10/02/2026 20:00:00"),
                      intrinsic(6.5, 5.0, -23.1), quote("B", 11.0, 9.5, "10/03/2026 20:00:00")])
    entries, _ = V.parse_singles(text)
    again, dups = V.parse_singles(V.compact_singles(entries))
    assert dups == 0 and {k: v["oracle_value"] for k, v in again.items()} == {"A": 6.5, "B": 9.5}


def test_lookup_uses_the_newer_of_export_and_single(tmp_path):
    sf = _sf(tmp_path)
    with sf() as s:
        s.add(StockValuation(symbol="TSM", code="US.TSM", price=400.0, oracle_value=300.0, discount_pct=33.0,
                             moat="WIDE", sector="Technology", bucket="overvalued", imported_at="2026-10-10T01:00:00+00:00"))
        s.commit()
        V.import_singles(s, quote("TSM", 422.25, 372.99, "10/15/2026 20:00:02", 13.21)
                         + quote("RKLB", 20.0, 25.0, "10/15/2026 20:00:02", -20.0))
        tsm = V.get_for_code(s, "US.TSM")
        assert tsm.source == "single" and tsm.oracle_value == 372.99 and tsm.moat == "WIDE"
        assert tsm.as_of.startswith("2026-10-15")
        assert V.get_for_code(s, "US.RKLB").bucket == "undervalued"  # not in the S&P export at all
        # a newer weekly export overtakes the older lookup
        s.get(StockValuation, "TSM").imported_at = "2026-10-20T01:00:00+00:00"
        s.commit()
        assert V.get_for_code(s, "US.TSM").source == "index"


def test_fair_value_list_includes_lookups(tmp_path):
    sf = _sf(tmp_path)
    with sf() as s:
        s.add(StockValuation(symbol="NVDA", code="US.NVDA", price=200.0, oracle_value=300.0, discount_pct=-33.0,
                             sector="Technology", market_cap=5e6, imported_at="2026-10-10T01:00:00+00:00"))
        s.commit()
        V.import_singles(s, quote("NVDA", 210.0, 320.0, "10/15/2026 20:00:00", -34.4)
                         + quote("TSM", 422.25, 372.99, "10/15/2026 20:00:02", 13.21))
        rows = {r.symbol: r for r in V.list_valuations(s)}
        assert rows["NVDA"].oracle_value == 320.0 and rows["NVDA"].sector == "Technology" and rows["NVDA"].source == "single"
        assert rows["TSM"].sector == V.SINGLE_SECTOR and rows["TSM"].source == "single"


def test_capture_keeps_the_four_responses_in_order_and_reads_the_moat(tmp_path):
    sf = _sf(tmp_path)
    f = tmp_path / "singlestock.txt"
    api = "https://api.valuesource.com/api"
    items = [
        (f"{api}/stock-detail/qrank6/34636", {"result": {"symbol": "TSM", "qrankRank": [
            {"name": "MOAT_RANK", "value": "WIDE"}, {"name": "GROWTH_RANK", "value": "HIGH"}]}}),
        (f"{api}/web/notification/total-number", {"result": {"n": 3}}),
        (f"{api}/stock-detail-intrinsic/get-pp-automation/909e", json.loads(intrinsic(372.99, 422.25, 13.21))),
        (f"{api}/stock-detail/TSM", {"result": {"symbol": "TSM", "sector": "Technology", "industry": "Semiconductors"}}),
        (f"{api}/stock-detail/overview/public/909e", json.loads(quote("TSM", 422.25, 372.99, "10/15/2026 20:00:02", 13.21))),
    ]
    with sf() as s:
        kept, syms, n = V.capture(s, items, path=f)
        assert (kept, syms, n) == (5, ["TSM"], 1)  # QRANK counts twice: fair value file + details
        tsm = V.get_for_code(s, "TSM")
        assert tsm.moat == "WIDE" and tsm.sector == "Technology" and tsm.oracle_value == 372.99
        # the same page captured again doesn't grow the file
        size = len(f.read_text(encoding="utf-8"))
        V.capture(s, items, path=f)
        assert len(f.read_text(encoding="utf-8")) == size


def test_capture_stores_ranks_metrics_and_revenue_mix_by_guid_and_id(tmp_path):
    from app.db.models import ValueSourceDetail  # noqa: F401
    from app.services import valuesource_details as SD

    sf = _sf(tmp_path)
    api = "https://api.valuesource.com/api"
    g = "909e52c6-9c1c-4f20-803b-c1b6eae3de78"
    items = [
        (f"{api}/stock-detail/TSM", {"result": {"id": 34636, "guid": g, "symbol": "TSM", "sector": "Technology"}}),
        (f"{api}/stock-detail/1.1/overview/{g}?section=3", {"result": [
            {"name": "Altman's Z Score", "value": "18.9", "isPercentage": False},
            {"name": "Piotroski F-Score", "value": "9", "isPercentage": False}]}),
        (f"{api}/stock-detail/1.1/overview/financial-ratios/{g}", {"result": [
            {"symbol": "TSM", "name": "Return on Equity (TTM)", "value": "40.06", "isPercentage": True}]}),
        (f"{api}/stock-detail/get-revenue-business-chart?typeOfChart=1&stockId=34636", {"result": [
            {"year": 2025, "label": "Wafer", "revenue": 100.0, "revenuePercent": 86.0, "yearOverYear": "NaN"}]}),
        (f"{api}/stock-detail/get-revenue-business-chart?typeOfChart=2&stockId=34636", {"result": [
            {"year": 2025, "label": "IGNORED", "revenue": 1.0, "revenuePercent": 1.0, "yearOverYear": 0}]}),
        (f"{api}/stock-detail/qrank6/34636", {"result": {"symbol": "TSM", "qrankRank": [
            {"name": "FINANCIAL_STRENGTH_RANK", "value": "HIGH", "details": [{"name": "DEBT_RANK", "value": "GOOD"}]}]}}),
    ]
    with sf() as s:
        syms, used = SD.store(s, items)
        assert syms == ["TSM"] and used == 4
        d = SD.get(s, "US.TSM")
        assert d["metrics"]["Altman's Z Score"]["v"] == 18.9 and d["metrics"]["Return on Equity (TTM)"]["pct"] is True
        assert d["segments"] == [{"year": 2025, "label": "Wafer", "revenue": 100.0, "pct": 86.0, "yoy": None}]
        assert d["ranks"][0]["details"] == [{"name": "DEBT_RANK", "value": "GOOD"}]
        # a later partial capture keeps the metrics it didn't re-send
        SD.store(s, items[:1] + items[2:3])
        assert "Piotroski F-Score" in SD.get(s, "TSM")["metrics"]
