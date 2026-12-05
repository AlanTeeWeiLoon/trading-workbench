"""Screener extras: post-scan dividend / fair-value conditions, the fair-value
universe, the fair-value columns, and the cache-only setup check."""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import StockValuation
from app.services import screener_plus as P


def _session(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'sp.db'}")
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine, expire_on_commit=False)()
    for sym, fv in (("AAA", 100.0), ("BBB", 50.0)):
        s.add(StockValuation(symbol=sym, code=f"US.{sym}", company_name=sym, oracle_value=fv, imported_at="2026-10-01T00:00:00"))
    s.commit()
    return s


class FakeClient:
    def __init__(self, rows, quotes):
        self.rows, self.quote_map, self.filter_calls, self.quoted = rows, quotes, [], []

    def stock_filter(self, spec):
        self.filter_calls.append(spec)
        b, n = spec.get("begin", 0), spec.get("num", 50)
        page = self.rows[b : b + n]
        return {"all_count": len(self.rows), "last_page": b + n >= len(self.rows),
                "rows": [{**r, "values": dict(r["values"])} for r in page]}

    def quotes(self, codes):
        self.quoted += codes
        return {c: self.quote_map[c] for c in codes if c in self.quote_map}


def _row(code, px):
    return {"code": code, "name": code, "values": {"cur_price": px, "market_val": 1e11}}


def test_plain_spec_passes_through_with_fair_columns(tmp_path):
    s = _session(tmp_path)
    c = FakeClient([_row("US.AAA", 80.0), _row("US.ZZZ", 10.0)], {})
    out = P.run(c, s, {"market": "US", "filters": [{"family": "simple", "field": "CUR_PRICE", "min": 1}], "begin": 0, "num": 50})
    vals = {r["code"]: r["values"] for r in out["rows"]}
    assert vals["US.AAA"]["fair_value"] == 100.0 and vals["US.AAA"]["fair_discount"] == -20.0
    assert "fair_value" not in vals["US.ZZZ"]
    assert c.quoted == []  # no snapshot for a plain screen
    # the moomoo result (which the client caches) was not mutated
    assert "fair_value" not in c.rows[0]["values"]


def test_dividend_condition_filters_after_scan_and_skips_otc(tmp_path):
    s = _session(tmp_path)
    rows = [_row("US.AAA", 80.0), _row("US.CCC", 20.0), _row("US.ABCDY", 5.0)]
    quotes = {
        "US.AAA": {"dividend_ratio_ttm": 5.0, "dividend_ttm": 4.0, "dividend_lfy": 3.2},
        "US.CCC": {"dividend_ratio_ttm": 1.0},
    }
    c = FakeClient(rows, quotes)
    out = P.run(c, s, {"market": "US", "filters": [
        {"family": "simple", "field": "MARKET_VAL", "min": 1e9},
        {"family": "extra", "field": "DIV_YIELD", "min": 3},
    ], "sort_field": "DIV_YIELD", "sort_dir": "DESC"})
    assert [r["code"] for r in out["rows"]] == ["US.AAA"]
    assert out["rows"][0]["values"]["div_growth"] == 25.0
    assert out["scanned"] == 3 and out["last_page"] is True
    assert "US.ABCDY" not in c.quoted  # OTC never sent to the snapshot
    # extra-only sort -> candidates fetched by market cap
    assert c.filter_calls[0]["sort_field"] == "MARKET_VAL"
    assert all(f["family"] != "extra" for f in c.filter_calls[0]["filters"])


def test_reit_yield_falls_back_to_trust_block(tmp_path):
    s = _session(tmp_path)
    c = FakeClient([_row("US.O", 60.0)], {"US.O": {"dividend_ratio_ttm": float("nan"), "trust_dividend_yield": 5.9}})
    out = P.run(c, s, {"market": "US", "filters": [{"family": "extra", "field": "DIV_YIELD", "min": 4}]})
    assert out["rows"][0]["values"]["div_yield"] == 5.9


def test_fair_value_universe_uses_live_prices(tmp_path):
    s = _session(tmp_path)
    quotes = {
        "US.AAA": {"last_price": 70.0, "prev_close_price": 70.0, "total_market_val": 5e10, "name": "Aaa"},
        "US.BBB": {"last_price": 49.0, "prev_close_price": 50.0, "total_market_val": 5e9, "name": "Bbb"},
    }
    c = FakeClient([], quotes)
    out = P.run(c, s, {"market": "US", "universe": "fair_value", "filters": [
        {"family": "extra", "field": "FAIR_DISCOUNT", "max": -15},
        {"family": "financial", "field": "RETURN_ON_EQUITY_RATE", "min": 10},
    ], "sort_field": "FAIR_DISCOUNT", "sort_dir": "ASC"})
    assert [r["code"] for r in out["rows"]] == ["US.AAA"]  # -30% vs BBB -2%
    assert out["rows"][0]["values"]["fair_discount"] == -30.0
    assert out["ignored"] == ["RETURN_ON_EQUITY_RATE"]
    assert c.filter_calls == []  # no market scan


def test_setups_report_codes_without_saved_candles(tmp_path):
    s = _session(tmp_path)
    out = P.setups(s, ["US.AAA", "US.BBB"])
    assert out["checked"] == 2 and out["no_data"] == ["US.AAA", "US.BBB"] and out["hits"] == []
