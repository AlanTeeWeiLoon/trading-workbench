"""Stock valuation — the course author's ValueSource fair-value data.

Read endpoints drive the Fair Value page and the per-ticker cross-references
(stock page, watchlist, source calls). The import endpoint is how the weekly
export gets loaded (POSTed by scripts/insight.py valuation). Pure SQLite — no
moomoo SDK, so it costs no API quota.
"""
from fastapi import APIRouter, Query

from ..db.database import SessionLocal
from ..schemas import (
    ValuationCrossings,
    ValuationHistoryPoint,
    ValuationImport,
    ValuationImportResult,
    ValuationOut,
    ValuationCapture,
    ValuationCaptureResult,
    ValuationSinglesImport,
    ValuationSinglesResult,
    ValuationSummary,
)
from ..services import valuation_service as V
from ..services.share_class import fold

router = APIRouter()


@router.get("/valuation", response_model=list[ValuationOut])
def list_valuations() -> list[ValuationOut]:
    """Every stored valuation (cheapest first). ~500 rows — the page filters and
    sorts client-side, and the treemap needs the whole set anyway."""
    with SessionLocal() as session:
        return fold(V.list_valuations(session))


@router.get("/valuation/summary", response_model=ValuationSummary)
def valuation_summary() -> ValuationSummary:
    """Market-wide read: bucket spread, per-sector rollup, freshness, and the
    flagship cheap-wide-moat idea list."""
    with SessionLocal() as session:
        return V.summary(session)


@router.get("/valuation/crossings", response_model=ValuationCrossings)
def valuation_crossings() -> ValuationCrossings:
    """Stocks that crossed into undervalued since the previous import (the Fair
    Value page's Newly Undervalued band and the Daily Review alert)."""
    with SessionLocal() as session:
        return V.newly_undervalued(session)


@router.get("/valuation/lookup", response_model=dict[str, ValuationOut])
def valuation_lookup(codes: str = Query(..., description="comma-separated codes")):
    """Batch per-ticker lookup for cross-references, keyed by the code passed in.
    Accepts 'US.NVDA' or bare 'NVDA'."""
    wanted = [c.strip() for c in codes.split(",") if c.strip()]
    with SessionLocal() as session:
        return V.get_for_codes(session, wanted)


@router.get("/oracle/compare")
def oracle_compare() -> list[dict]:
    """Every stock opened on ValueSource, side by side (Fair Value → Quality
    Compare): QRANK ranks, Piotroski F, Altman Z, margins vs 5-year average,
    growth, P/E, PEG. Saved data only."""
    from ..services import valuesource_details as SD

    with SessionLocal() as session:
        return SD.compare_rows(session)


@router.get("/valuation/{code}/quality")
def valuation_quality(code: str) -> dict | None:
    """ValueSource's QRANK ranks, overview metrics and revenue mix for one stock,
    as last captured by the browser extension (None if never opened there)."""
    from ..services import valuesource_details as SD

    with SessionLocal() as session:
        return SD.get(session, code)


@router.get("/valuation/{code}/history", response_model=list[ValuationHistoryPoint])
def valuation_history(code: str) -> list[ValuationHistoryPoint]:
    """One stock's fair-value reads, one per weekly import, oldest first - the
    series the replace-on-import table can't keep. 'US.NVDA' or bare 'NVDA'."""
    with SessionLocal() as session:
        return V.history_for_code(session, code)


@router.get("/valuation/{code}", response_model=ValuationOut | None)
def valuation_for_code(code: str) -> ValuationOut | None:
    """One stock's valuation (stock-page chip). 'US.NVDA' or bare 'NVDA'."""
    with SessionLocal() as session:
        return V.get_for_code(session, code)


@router.post("/valuation/singles/import", response_model=ValuationSinglesResult)
def import_valuation_singles(body: ValuationSinglesImport) -> ValuationSinglesResult:
    """Replace the single-stock fair values from data/valuation/singlestock.txt
    (raw ValueSource responses, appended). Returns the de-duplicated file text
    for the caller to write back."""
    with SessionLocal() as session:
        n, syms, dups, compact = V.import_singles(session, body.text)
    return ValuationSinglesResult(imported=n, symbols=syms, duplicates=dups, compact=compact)


@router.post("/valuation/singles/capture", response_model=ValuationCaptureResult)
def capture_valuation_singles(body: ValuationCapture) -> ValuationCaptureResult:
    """ValueSource API responses captured while a stock page loaded (the
    tools/valuesource-capture browser extension, or insight.py reading a HAR):
    appended to data/valuation/singlestock.txt and imported."""
    is_heat = [bool(V._HEATMAP.search(i.url.split("?", 1)[0])) for i in body.items]
    heat = [i for i, h in zip(body.items, is_heat) if h]
    rest = [(i.url, i.body) for i, h in zip(body.items, is_heat) if not h]
    with SessionLocal() as session:
        idx_n, idx_skip = (None, None)
        if heat:  # the Value Radar page: the whole S&P 500 export
            idx_n, idx_skip = V.capture_index(session, heat[-1].url, heat[-1].body)
        kept, syms, n = V.capture(session, rest) if rest else (0, [], 0)
    return ValuationCaptureResult(
        kept=kept + (1 if idx_n else 0), symbols=syms, imported=n,
        index_imported=idx_n, index_skipped=idx_skip,
    )


@router.post("/valuation/import", response_model=ValuationImportResult)
def import_valuation(body: ValuationImport) -> ValuationImportResult:
    """Replace the whole valuation table from a raw ValueSource export."""
    with SessionLocal() as session:
        n, at = V.import_payload(session, body.payload)
    return ValuationImportResult(imported=n, imported_at=at)
