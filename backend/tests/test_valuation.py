"""Stock valuation store — import shape, per-code lookup, and the summary
rollup (buckets, sectors, cheap-wide-moat ideas).

The import mirrors the real ValueSource export: a 1-element list holding
`stockHeatmap` (per-stock rows) and `stockHeatmapTable` (bucket → moat lookup).
"""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import StockValuation  # noqa: F401 — registers the table
from app.services import valuation_service as V


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'val.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _row(name, sector, price, oracle, dp, **extra):
    r = {
        "id": f"{name}-US",
        "name": name,
        "parent": sector,
        "companyName": f"{name} Inc",
        "price": price,
        "oracleValue": oracle,
        "discountPremiumPercent": dp,
        "value": 10000.0,
        "change": 0.0,
    }
    r.update(extra)
    return r


def _payload():
    heatmap = [
        _row("ZTS", "Healthcare", 76.17, 158.38, -51.9),   # cheap wide-moat
        _row("NKE", "Consumer Cyclical", 38.24, 79.03, -51.6),  # cheap wide-moat
        _row("RTX", "Industrials", 200.78, 194.45, 3.26),  # fair, narrow
        _row("FAST", "Industrials", 48.75, 34.03, 43.26),  # highly overvalued
        _row("AES", "Utilities", 14.80, 19.26, -23.16),    # undervalued, no moat
    ]
    table = {
        "highlyUndervalued": [
            {"symbols": "ZTS", "moatValue": "WIDE"},
            {"symbols": "NKE", "moatValue": "WIDE"},
        ],
        "undervalued": [{"symbols": "AES", "moatValue": "NO_MOAT"}],
        "fairlyValued": [{"symbols": "RTX", "moatValue": "NARROW"}],
        "overvalued": [],
        "highlyOvervalued": [{"symbols": "FAST", "moatValue": "NARROW"}],
    }
    return [{"stockHeatmap": heatmap, "stockHeatmapTable": table}]


def test_import_and_lookup(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        n, at = V.import_payload(s, _payload())
        assert n == 5
        assert at  # a timestamp was stamped

        zts = V.get_for_code(s, "US.ZTS")
        assert zts is not None
        assert zts.symbol == "ZTS" and zts.code == "US.ZTS"
        assert zts.moat == "WIDE"
        assert zts.bucket == "highlyUndervalued"
        assert zts.discount_pct == -51.9

        # bare symbol also resolves
        assert V.get_for_code(s, "NKE").symbol == "NKE"
        # unknown ticker → None
        assert V.get_for_code(s, "US.NVDA") is None


def test_import_unwraps_api_envelope(tmp_path):
    """The export is sometimes saved as the whole ValueSource API response
    {message, result:[{stockHeatmap, ...}]} rather than the inner object — the
    importer unwraps result[0] instead of importing 0 rows."""
    Session = _sf(tmp_path)
    enveloped = [{"message": "GET Request successful.", "result": _payload()}]
    with Session() as s:
        n, _ = V.import_payload(s, enveloped)
        assert n == 5
        assert V.get_for_code(s, "US.ZTS").moat == "WIDE"


def test_import_replaces(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        V.import_payload(s, _payload())
        # A second import with a single different stock wipes the first batch.
        small = [{"stockHeatmap": [_row("AAPL", "Technology", 200, 180, 11.1)],
                  "stockHeatmapTable": {"overvalued": [{"symbols": "AAPL", "moatValue": "WIDE"}]}}]
        n, _ = V.import_payload(s, small)
        assert n == 1
        assert V.get_for_code(s, "ZTS") is None
        assert V.get_for_code(s, "AAPL").bucket == "overvalued"


def test_bucket_fallback_from_discount(tmp_path):
    """A stock missing from the moat/bucket table is still classified from its
    discount_pct (the fallback ladder)."""
    Session = _sf(tmp_path)
    payload = [{"stockHeatmap": [_row("XOM", "Energy", 50, 100, -40.0)],
                "stockHeatmapTable": {}}]
    with Session() as s:
        V.import_payload(s, payload)
        v = V.get_for_code(s, "XOM")
        assert v.bucket == "highlyUndervalued"  # -40% ≤ -30
        assert v.moat is None


def test_summary_rollup(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        V.import_payload(s, _payload())
        summ = V.summary(s)
        assert summ.total == 5
        assert summ.age_days == 0

        counts = {b.bucket: b.count for b in summ.buckets}
        assert counts["highlyUndervalued"] == 2
        assert counts["fairlyValued"] == 1
        assert counts["highlyOvervalued"] == 1
        # buckets come back in the canonical cheap→expensive order
        assert [b.bucket for b in summ.buckets] == V.BUCKET_ORDER

        # Industrials holds RTX (+3.26) and FAST (+43.26) → avg positive.
        ind = next(x for x in summ.sectors if x.sector == "Industrials")
        assert ind.count == 2
        assert ind.avg_discount_pct > 0
        assert ind.overvalued == 1  # only FAST is > +10

        # top ideas = cheapest wide-moat undervalued names, cheapest first.
        syms = [i.symbol for i in summ.top_ideas]
        assert syms == ["ZTS", "NKE"]  # AES excluded (NO_MOAT), FAST/RTX not cheap


def test_latest_import_at_empty(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        assert V.latest_import_at(s) is None
        V.import_payload(s, _payload())
        assert V.latest_import_at(s) is not None


def test_history_keeps_every_import_one_per_day(tmp_path, monkeypatch):
    from datetime import datetime, timezone

    from app.db.models import StockValuationHistory

    Session = _sf(tmp_path)
    days = iter([
        datetime(2026, 9, 27, 3, tzinfo=timezone.utc),
        datetime(2026, 10, 4, 3, tzinfo=timezone.utc),
        datetime(2026, 10, 4, 9, tzinfo=timezone.utc),  # same-day re-import
    ])

    class _Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return next(days)

    monkeypatch.setattr(V, "datetime", _Clock)
    with Session() as s:
        V.import_payload(s, _payload())
        later = _payload()
        later[0]["stockHeatmap"][0]["discountPremiumPercent"] = -40.0  # ZTS got pricier
        V.import_payload(s, later)
        V.import_payload(s, later)
        hist = V.history_for_code(s, "US.ZTS")
        assert [h.imported_at[:10] for h in hist] == ["2026-09-27", "2026-10-04"]
        assert [h.discount_pct for h in hist] == [-51.9, -40.0]
        assert V.history_for_code(s, "ZTS") == hist  # bare symbol works too
        assert s.query(StockValuationHistory).count() == 10  # 5 stocks x 2 days


def test_seed_history_copies_the_live_table_once(tmp_path):
    from app.db.models import StockValuationHistory

    Session = _sf(tmp_path)
    with Session() as s:
        V.import_payload(s, _payload())
        s.query(StockValuationHistory).delete()  # as if loaded before history existed
        s.commit()
        assert V.seed_history(s) == 5
        assert V.seed_history(s) == 0  # one-off
        assert len(V.history_for_code(s, "US.NKE")) == 1


def _two_imports(tmp_path, monkeypatch, mutate):
    """Two imports a week apart; `mutate(payload)` edits the second one."""
    from datetime import datetime, timezone

    Session = _sf(tmp_path)
    days = iter([datetime(2026, 9, 27, 3, tzinfo=timezone.utc), datetime(2026, 10, 4, 3, tzinfo=timezone.utc)])

    class _Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return next(days)

    monkeypatch.setattr(V, "datetime", _Clock)
    with Session() as s:
        V.import_payload(s, _payload())
        later = _payload()
        mutate(later)
        V.import_payload(s, later)
    return Session


def _rtx_turns_cheap(p):
    # RTX: fair (+3.26%) -> 15% below fair value; drop it from the fair bucket
    # list so the rating comes from the discount (undervalued)
    for r in p[0]["stockHeatmap"]:
        if r["name"] == "RTX":
            r["discountPremiumPercent"] = -15.0
    p[0]["stockHeatmapTable"]["fairlyValued"] = []
    # a stock that's new in this import has no 'before', so it's no crossing
    p[0]["stockHeatmap"].append(_row("NEW", "Technology", 10.0, 20.0, -50.0))


def test_newly_undervalued_needs_two_imports(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        V.import_payload(s, _payload())
        x = V.newly_undervalued(s)
        assert x.previous_import is None and x.items == []


def test_newly_undervalued_lists_only_the_crossings(tmp_path, monkeypatch):
    from app.db.models import QmiResult

    Session = _two_imports(tmp_path, monkeypatch, _rtx_turns_cheap)
    with Session() as s:
        x = V.newly_undervalued(s)
        # ZTS / NKE / AES were already cheap, FAST is still rich, NEW has no
        # previous read: only RTX crossed
        assert [c.symbol for c in x.items] == ["RTX"]
        c = x.items[0]
        assert (c.prev_bucket, c.bucket) == ("fairlyValued", "undervalued")
        assert (c.prev_discount_pct, c.discount_pct) == (3.26, -15.0)
        assert c.tracked is False
        assert x.latest_import[:10] == "2026-10-04" and x.previous_import[:10] == "2026-09-27"

        # on the QMI scan list (watchlists / positions) -> tracked, and the task
        # leads with it
        s.add(QmiResult(code="US.RTX", checked_at="2026-10-04", verdict="watchlist", result_json="{}"))
        s.commit()
        assert V.newly_undervalued(s).items[0].tracked is True

        from datetime import date

        from app.services import tasks_service as T

        tasks = T._valuation_cross_tasks(s, date(2026, 10, 5))
        assert len(tasks) == 1
        t = tasks[0]
        assert t.key == "valuation-cross:2026-10-04"
        assert t.category == "valuation" and t.href == "#/valuation/new"
        assert t.title == "RTX turned undervalued (yours)"
        assert t.items[0].label == "RTX" and t.items[0].text.startswith("-15% vs fair value") and "Yours" in t.items[0].text
        assert t.items[0].href == "#/stock/US.RTX/paper"


def test_no_crossing_task_without_crossings(tmp_path, monkeypatch):
    from datetime import date

    from app.services import tasks_service as T

    Session = _two_imports(tmp_path, monkeypatch, lambda p: None)
    with Session() as s:
        assert V.newly_undervalued(s).items == []
        assert T._valuation_cross_tasks(s, date(2026, 10, 5)) == []


def test_list_carries_each_stocks_previous_fair_value(tmp_path, monkeypatch):
    def revalue(p):
        for r in p[0]["stockHeatmap"]:
            if r["name"] == "ZTS":
                r["oracleValue"] = 170.0
        _rtx_turns_cheap(p)

    Session = _two_imports(tmp_path, monkeypatch, revalue)
    with Session() as s:
        rows = {v.symbol: v for v in V.list_valuations(s)}
        z = rows["ZTS"]
        assert (z.prev_oracle_value, z.oracle_value) == (158.38, 170.0)
        assert z.prev_discount_pct == -51.9 and z.prev_imported_at[:10] == "2026-09-27"
        # new in this import: nothing to compare with
        assert rows["NEW"].prev_oracle_value is None


def test_list_has_no_previous_with_one_import(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        V.import_payload(s, _payload())
        assert all(v.prev_oracle_value is None for v in V.list_valuations(s))


def _big(n, prefix="S"):
    """An enveloped stock-heatmap response with n stocks (the Value Radar API)."""
    rows = [_row(f"{prefix}{i}", "Technology", 10.0, 12.0, -16.7) for i in range(n)]
    return {"message": "GET Request successful.",
            "result": [{"stockHeatmap": rows, "stockHeatmapTable": {}}]}


def test_capture_index_writes_file_and_imports(tmp_path):
    """The extension's heatmap capture saves the raw response over the export
    file and replaces the table, the same as `insight.py valuation`."""
    import json
    Session = _sf(tmp_path)
    f = tmp_path / "valuesource_export.txt"
    with Session() as s:
        n, skip = V.capture_index(s, "https://api.valuesource.com/api/stock-heatmap", _big(502), path=f)
        assert (n, skip) == (502, None)
        assert json.loads(f.read_text(encoding="utf-8"))["result"][0]["stockHeatmap"][0]["name"] == "S0"
        assert V.get_for_code(s, "S0") is not None


def test_capture_index_refuses_partial_list(tmp_path):
    """A filtered / truncated radar list never wipes the table or the file."""
    Session = _sf(tmp_path)
    f = tmp_path / "valuesource_export.txt"
    with Session() as s:
        V.capture_index(s, "u", _big(502), path=f)
        before = f.read_text(encoding="utf-8")
        # under the absolute floor
        n, skip = V.capture_index(s, "u", _big(89, "T"), path=f)
        assert n is None and "only 89" in skip
        # over the floor but well under 90% of what's loaded
        n, skip = V.capture_index(s, "u", _big(420, "T"), path=f)
        assert n is None and "need 451" in skip
        assert f.read_text(encoding="utf-8") == before
        assert V.get_for_code(s, "S0") is not None and V.get_for_code(s, "T0") is None
        # not a heatmap at all
        assert V.capture_index(s, "u", {"result": {"symbol": "X"}}, path=f) == (None, "not a stock-heatmap response")
