"""Stock valuation store — the course author's ValueSource fair-value model.

Reference data the user exports from ValueSource roughly once a week and imports
whole (see scripts/insight.py valuation). Not a moomoo cache: every import
REPLACES the table, and `imported_at` is the freshness clock the Daily-Review
reminder reads. This module is pure SQLite — it never touches the moomoo SDK, so
it costs no API quota.

`discount_pct` follows ValueSource's convention: NEGATIVE = price below fair
value (undervalued), POSITIVE = above (overvalued).
"""
from __future__ import annotations
from .share_class import fold

import json
import re
from datetime import datetime, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..config import DB_FILE

from ..db.models import StockValuation, StockValuationHistory, StockValuationSingle, QmiResult
from ..schemas import (
    ValuationQuality,
    SectorValuation,
    ValuationCrossing,
    ValuationCrossings,
    ValuationHistoryPoint,
    ValuationBucketCount,
    ValuationOut,
    ValuationSummary,
)

# ValueSource's five-way rating, ordered cheap → expensive. Also the thresholds
# used to classify a stock the export didn't put in a bucket (a fallback only —
# the export's own `moatValue` table is authoritative when present).
BUCKET_ORDER = [
    "highlyUndervalued",
    "undervalued",
    "fairlyValued",
    "overvalued",
    "highlyOvervalued",
]

# Cheap ≤ these upper bounds on discount_pct (%). Derived from the export's own
# bucket boundaries: ≤-30 / -30..-10 / -10..+10 / +10..+30 / ≥+30.
_UNDERVALUED = -10.0
_OVERVALUED = 10.0


def _bucket_from_discount(dp: float | None) -> str | None:
    if dp is None:
        return None
    if dp <= -30:
        return "highlyUndervalued"
    if dp <= -10:
        return "undervalued"
    if dp < 10:
        return "fairlyValued"
    if dp < 30:
        return "overvalued"
    return "highlyOvervalued"


def _num(v) -> float | None:
    try:
        return float(v) if v is not None else None
    except (TypeError, ValueError):
        return None


def import_payload(session: Session, payload: list[dict]) -> tuple[int, str]:
    """Replace the valuation table from a raw ValueSource export.

    The export is a list with one object holding `stockHeatmap` (per-stock rows)
    and `stockHeatmapTable` (bucket → [{symbols, moatValue}]). Returns
    (rows imported, imported_at ISO).
    """
    obj = (payload or [{}])[0] if isinstance(payload, list) else payload
    # Tolerate the raw ValueSource API envelope: the export is sometimes saved as
    # the whole response {message, result:[{stockHeatmap, stockHeatmapTable}]}
    # rather than the inner object alone — unwrap result[0] when that's the shape.
    if "stockHeatmap" not in obj and isinstance(obj.get("result"), list) and obj["result"]:
        obj = obj["result"][0]
    heatmap = obj.get("stockHeatmap") or []
    table = obj.get("stockHeatmapTable") or {}

    # Build symbol → (bucket, moat) from the lookup table.
    sym_bucket: dict[str, str] = {}
    sym_moat: dict[str, str] = {}
    for bucket, rows in table.items():
        for r in rows or []:
            sym = r.get("symbols")
            if not sym:
                continue
            sym_bucket[sym] = bucket
            if r.get("moatValue"):
                sym_moat[sym] = r["moatValue"]

    imported_at = datetime.now(timezone.utc).isoformat()
    session.execute(delete(StockValuation))
    # The history keeps every import - but one per day: re-importing the same
    # export (or a corrected one) the same day replaces that day's snapshot.
    session.execute(
        delete(StockValuationHistory).where(
            StockValuationHistory.imported_at >= imported_at[:10]
        )
    )

    n = 0
    for row in heatmap:
        sym = row.get("name")
        if not sym:
            continue
        dp = _num(row.get("discountPremiumPercent"))
        session.add(
            StockValuation(
                symbol=sym,
                code=f"US.{sym}",
                company_name=row.get("companyName"),
                sector=row.get("parent"),
                price=_num(row.get("price")),
                oracle_value=_num(row.get("oracleValue")),
                discount_pct=dp,
                moat=sym_moat.get(sym),
                bucket=sym_bucket.get(sym) or _bucket_from_discount(dp),
                market_cap=_num(row.get("value")),
                change=_num(row.get("change")),
                perf_1w=_num(row.get("performance1w")),
                perf_1m=_num(row.get("performance1m")),
                perf_3m=_num(row.get("performance3m")),
                perf_6m=_num(row.get("performance6m")),
                perf_ytd=_num(row.get("performanceYtd")),
                perf_1y=_num(row.get("performance1y")),
                imported_at=imported_at,
            )
        )
        session.add(
            StockValuationHistory(
                code=f"US.{sym}",
                imported_at=imported_at,
                price=_num(row.get("price")),
                oracle_value=_num(row.get("oracleValue")),
                discount_pct=dp,
                bucket=sym_bucket.get(sym) or _bucket_from_discount(dp),
            )
        )
        n += 1
    session.commit()
    return n, imported_at


def seed_history(session: Session) -> int:
    """Copy the live table into the history once, when the history is empty -
    so the series starts with the import already loaded rather than the next
    one. Returns rows written (0 when there was nothing to do)."""
    if session.execute(select(StockValuationHistory.code).limit(1)).first() is not None:
        return 0
    rows = session.execute(select(StockValuation)).scalars().all()
    for v in rows:
        session.add(
            StockValuationHistory(
                code=v.code,
                imported_at=v.imported_at,
                price=v.price,
                oracle_value=v.oracle_value,
                discount_pct=v.discount_pct,
                bucket=v.bucket,
            )
        )
    session.commit()
    return len(rows)


def history_for_code(session: Session, code: str) -> list[ValuationHistoryPoint]:
    """One stock's fair-value reads over time, oldest first. 'US.NVDA' or 'NVDA'."""
    full = code if "." in code else f"US.{code.upper()}"
    rows = session.execute(
        select(StockValuationHistory)
        .where(StockValuationHistory.code == full)
        .order_by(StockValuationHistory.imported_at)
    ).scalars().all()
    return [
        ValuationHistoryPoint(
            imported_at=r.imported_at,
            price=r.price,
            oracle_value=r.oracle_value,
            discount_pct=r.discount_pct,
            bucket=r.bucket,
        )
        for r in rows
    ]


_CHEAP = {"highlyUndervalued", "undervalued"}


def _is_cheap(bucket: str | None, discount_pct: float | None) -> bool:
    """ValueSource's own rating when stored, else the same thresholds."""
    return (bucket or _bucket_from_discount(discount_pct)) in _CHEAP


def newly_undervalued(session: Session) -> ValuationCrossings:
    """Stocks that crossed INTO undervalued between the two latest imports: not
    undervalued at the previous import, undervalued now (ValueSource's rating,
    i.e. 10%+ below fair value). Wide-moat names first, then the deepest gap.
    A stock missing from the previous import isn't a crossing (no 'before').
    `tracked` marks the watchlist / position names - read from the QMI scan's
    list (SQLite), since the watchlists themselves are a live moomoo read."""
    imports = session.execute(
        select(StockValuationHistory.imported_at)
        .distinct()
        .order_by(StockValuationHistory.imported_at.desc())
        .limit(2)
    ).scalars().all()
    if len(imports) < 2:
        return ValuationCrossings(latest_import=imports[0] if imports else None)
    cur_at, prev_at = imports
    rows = session.execute(
        select(StockValuationHistory).where(StockValuationHistory.imported_at.in_([cur_at, prev_at]))
    ).scalars().all()
    prev = {r.code: r for r in rows if r.imported_at == prev_at}
    live = {v.code: v for v in session.execute(select(StockValuation)).scalars()}
    tracked = set(session.execute(select(QmiResult.code)).scalars())
    items: list[ValuationCrossing] = []
    for r in rows:
        if r.imported_at != cur_at:
            continue
        p = prev.get(r.code)
        if p is None or not _is_cheap(r.bucket, r.discount_pct) or _is_cheap(p.bucket, p.discount_pct):
            continue
        v = live.get(r.code)
        items.append(
            ValuationCrossing(
                code=r.code,
                symbol=r.code.split(".", 1)[-1],
                name=v.company_name if v else None,
                sector=v.sector if v else None,
                moat=v.moat if v else None,
                price=r.price,
                oracle_value=r.oracle_value,
                discount_pct=r.discount_pct,
                prev_discount_pct=p.discount_pct,
                bucket=r.bucket or _bucket_from_discount(r.discount_pct),
                prev_bucket=p.bucket or _bucket_from_discount(p.discount_pct),
                tracked=r.code in tracked,
            )
        )
    items.sort(key=lambda c: (not c.tracked, c.moat != "WIDE", c.discount_pct if c.discount_pct is not None else 0))
    return ValuationCrossings(latest_import=cur_at, previous_import=prev_at, items=items)


# Big week-on-week moves that DON'T cross into undervalued (that has its own
# reminder). Measured on the 2026-09-30 → 10-29 imports: fair values move only
# when ValueSource revises them in a batch (29 names moved 10%+ on 10-08, none
# since), while the gap moves with price: price / fair value moving 15%+
# (relative) within one rating.
FV_REVISION_PCT = 10.0
GAP_MOVE_PCT = 15.0


def gap_moves(session: Session) -> dict:
    """{latest_import, revised: [...], gap: [...]} between the two latest
    imports, each item {code, symbol, moat, tracked, fv, prev_fv, fv_chg,
    disc, prev_disc, gap_chg}. `revised` = the fair value itself moved 10%+;
    `gap` = price vs fair value moved 15%+ (relative) with the rating unchanged.
    Stocks that crossed into undervalued are left to that reminder."""
    imports = session.execute(
        select(StockValuationHistory.imported_at).distinct()
        .order_by(StockValuationHistory.imported_at.desc()).limit(2)
    ).scalars().all()
    if len(imports) < 2:
        return {"latest_import": imports[0] if imports else None, "revised": [], "gap": []}
    cur_at, prev_at = imports
    rows = session.execute(
        select(StockValuationHistory).where(StockValuationHistory.imported_at.in_([cur_at, prev_at]))
    ).scalars().all()
    prev = {r.code: r for r in rows if r.imported_at == prev_at}
    live = {v.code: v for v in session.execute(select(StockValuation)).scalars()}
    tracked = set(session.execute(select(QmiResult.code)).scalars())
    revised, gap = [], []
    for r in rows:
        p = prev.get(r.code)
        if r.imported_at != cur_at or p is None:
            continue
        if _is_cheap(r.bucket, r.discount_pct) and not _is_cheap(p.bucket, p.discount_pct):
            continue  # a crossing: newly_undervalued's reminder covers it
        v = live.get(r.code)
        item = {
            "code": r.code, "symbol": r.code.split(".", 1)[-1], "moat": v.moat if v else None,
            "tracked": r.code in tracked, "fv": r.oracle_value, "prev_fv": p.oracle_value,
            "fv_chg": (r.oracle_value / p.oracle_value - 1) * 100 if r.oracle_value and p.oracle_value else None,
            "disc": r.discount_pct, "prev_disc": p.discount_pct,
            # relative move of price / fair value (1 + disc), so a +969% -> +860%
            # premium (an 11% move) isn't read as a 109-point jump
            "gap_chg": ((1 + r.discount_pct / 100) / (1 + p.discount_pct / 100) - 1) * 100
            if r.discount_pct is not None and p.discount_pct is not None and p.discount_pct > -100 else None,
        }
        if item["fv_chg"] is not None and abs(item["fv_chg"]) >= FV_REVISION_PCT:
            revised.append(item)
        elif item["gap_chg"] is not None and abs(item["gap_chg"]) >= GAP_MOVE_PCT and (r.bucket or "") == (p.bucket or ""):
            gap.append(item)
    key = lambda i: (not i["tracked"], -abs(i["fv_chg"] if i in revised else i["gap_chg"]))  # noqa: E731
    revised.sort(key=key)
    gap.sort(key=key)
    return {"latest_import": cur_at, "revised": revised, "gap": gap}


def _to_out(v: StockValuation) -> ValuationOut:
    return ValuationOut(
        symbol=v.symbol,
        code=v.code,
        company_name=v.company_name,
        sector=v.sector,
        price=v.price,
        oracle_value=v.oracle_value,
        discount_pct=v.discount_pct,
        moat=v.moat,
        bucket=v.bucket,
        market_cap=v.market_cap,
        change=v.change,
        perf_1w=v.perf_1w,
        perf_1m=v.perf_1m,
        perf_3m=v.perf_3m,
        perf_6m=v.perf_6m,
        perf_ytd=v.perf_ytd,
        perf_1y=v.perf_1y,
        imported_at=v.imported_at,
        as_of=v.imported_at,
        source="index",
    )


# ---- single-stock lookups (data/valuation/singlestock.txt) ---------------------

def _closing(s: str | None) -> str | None:
    """ValueSource's '10/15/2026 20:00:02' -> '2026-10-15T20:00:02'."""
    if not s:
        return None
    try:
        return datetime.strptime(str(s).strip(), "%m/%d/%Y %H:%M:%S").isoformat()
    except ValueError:
        return None


_MOAT = {"WIDE": "WIDE", "NARROW": "NARROW", "NONE": "NO_MOAT", "NO_MOAT": "NO_MOAT", "NO": "NO_MOAT"}


def _kind(r: dict) -> str | None:
    """Which ValueSource response a `result` is."""
    if "ppValue" in r:
        return "quote"  # stock-detail/overview/public/<guid>
    if "intrinsicValue" in r or "discountandPremium" in r:
        return "intrinsic"  # stock-detail-intrinsic/get-pp-automation/<guid>
    if "qrankRank" in r:
        return "qrank"  # stock-detail/qrank6/<id>: the moat and the other ranks
    if r.get("symbol") and ("sector" in r or "industry" in r):
        return "profile"  # stock-detail/<SYMBOL>
    return None


def parse_singles(text: str) -> tuple[dict[str, dict], int]:
    """Every ValueSource single-stock response in the file, newest per symbol.

    Four responses are understood, pasted / captured one after another:
      quote      {symbol, price, ppValue, closingDate, ...}  - starts an entry
      intrinsic  {intrinsicValue, stockPrice, discountandPremium} - no symbol,
                 so it belongs to the quote right before it
      profile    {symbol, sector, industry, ...}
      qrank       {symbol, qrankRank: [{name, value}, ...]} - MOAT_RANK etc.
    The fair value is `intrinsicValue` when present, else `ppValue`. A symbol
    quoted again keeps the copy with the later closing date (a tie: the later
    one in the file); profile / QRANK are taken latest-in-file. Returns
    ({symbol: entry}, duplicate quotes dropped)."""
    dec = json.JSONDecoder()
    i, n = 0, len(text)
    out: dict[str, dict] = {}
    extra: dict[str, dict[str, dict]] = {}  # symbol -> {'profile'|'qrank': raw obj}
    seen = 0
    cur: dict | None = None

    def keep(e: dict | None) -> None:
        nonlocal seen
        if not e:
            return
        seen += 1
        old = out.get(e["symbol"])
        if old is None or (e.get("as_of") or "") >= (old.get("as_of") or ""):
            out[e["symbol"]] = e

    while i < n:
        while i < n and text[i] != "{":
            i += 1
        if i >= n:
            break
        try:
            obj, i = dec.raw_decode(text, i)
        except ValueError:
            i += 1
            continue
        r = obj.get("result") if isinstance(obj, dict) else None
        k = _kind(r) if isinstance(r, dict) else None
        if k == "quote" and r.get("symbol"):
            keep(cur)
            cur = {
                "symbol": str(r["symbol"]).strip().upper(),
                "company_name": r.get("companyName"),
                "price": _num(r.get("price")),
                "oracle_value": _num(r.get("ppValue")),
                "discount_pct": _num(r.get("discountPremiumPercent")),
                "as_of": _closing(r.get("closingDate")),
                "raw": [obj],
            }
        elif k == "intrinsic" and cur is not None:
            if _num(r.get("intrinsicValue")) is not None:
                cur["oracle_value"] = _num(r.get("intrinsicValue"))
            if _num(r.get("discountandPremium")) is not None:
                cur["discount_pct"] = _num(r.get("discountandPremium"))
            if cur["price"] is None:
                cur["price"] = _num(r.get("stockPrice"))
            cur["raw"].append(obj)
        elif k in ("profile", "qrank") and r.get("symbol"):
            extra.setdefault(str(r["symbol"]).strip().upper(), {})[k] = obj
    keep(cur)
    for sym, ex in extra.items():
        e = out.setdefault(sym, {"symbol": sym, "company_name": None, "price": None, "oracle_value": None,
                                 "discount_pct": None, "as_of": None, "raw": []})
        e["extra"] = ex
        prof = (ex.get("profile") or {}).get("result") or {}
        e["sector"], e["industry"] = prof.get("sector"), prof.get("industry")
        e["company_name"] = e["company_name"] or prof.get("companyName")
        ranks = [{"name": x.get("name"), "value": x.get("value")}
                 for x in ((ex.get("qrank") or {}).get("result") or {}).get("qrankRank") or [] if isinstance(x, dict)]
        e["ranks"] = ranks or None
        moat = next((x["value"] for x in ranks if x["name"] == "MOAT_RANK"), None)
        e["moat"] = _MOAT.get(str(moat).upper()) if moat else None
    for e in out.values():
        if e["discount_pct"] is None and e["price"] and e["oracle_value"]:
            e["discount_pct"] = round((e["price"] / e["oracle_value"] - 1) * 100, 2)
    return out, seen - sum(1 for e in out.values() if e["raw"])


def compact_singles(entries: dict[str, dict]) -> str:
    """The file rewritten: each symbol's newest responses once, A-Z, in the
    same pasted-JSON form (so new responses can keep being appended)."""
    blocks = []
    for sym in sorted(entries):
        e = entries[sym]
        objs = list(e["raw"]) + [e["extra"][k] for k in ("profile", "qrank") if k in (e.get("extra") or {})]
        blocks += [json.dumps(obj, indent=4, ensure_ascii=False) for obj in objs]
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def import_singles(session: Session, text: str) -> tuple[int, list[str], int, str]:
    """Replace the single-stock table from the whole file. Returns (imported,
    symbols, duplicates dropped, de-duplicated file text)."""
    entries, dups = parse_singles(text)
    now = datetime.now(timezone.utc).isoformat()
    session.execute(delete(StockValuationSingle))
    for e in entries.values():
        if e["oracle_value"] is None:
            continue
        session.add(StockValuationSingle(
            symbol=e["symbol"], code=f"US.{e['symbol']}", company_name=e["company_name"],
            price=e["price"], oracle_value=e["oracle_value"], discount_pct=e["discount_pct"],
            as_of=e["as_of"], imported_at=now, sector=e.get("sector"), industry=e.get("industry"),
            moat=e.get("moat"), ranks_json=json.dumps(e["ranks"]) if e.get("ranks") else None,
        ))
    session.commit()
    syms = sorted(s for s, e in entries.items() if e["oracle_value"] is not None)
    return len(syms), syms, dups, compact_singles(entries)


SINGLE_SECTOR = "Single Lookups"  # the Fair Value page group for non-S&P lookups


def _single_out(s: StockValuationSingle) -> ValuationOut:
    return ValuationOut(
        symbol=s.symbol, code=s.code, company_name=s.company_name, price=s.price,
        oracle_value=s.oracle_value, discount_pct=s.discount_pct,
        bucket=_bucket_from_discount(s.discount_pct), imported_at=s.imported_at,
        as_of=s.as_of or s.imported_at, source="single", sector=s.sector, moat=s.moat,
    )


# ---- capture: the browser extension / a HAR posts the page's API responses --

SINGLES_FILE = DB_FILE.parent / "valuation" / "singlestock.txt"
# The four ValueSource calls a stock page makes that we use, in file order
# (the intrinsic value must follow its quote).
_CAPTURE = [
    ("quote", re.compile(r"/api/stock-detail/overview/public/[0-9a-f-]+$", re.I)),
    ("intrinsic", re.compile(r"/api/stock-detail-intrinsic/get-pp-automation/[0-9a-f-]+$", re.I)),
    ("profile", re.compile(r"/api/stock-detail/[A-Za-z.\-]{1,10}$")),
    ("qrank", re.compile(r"/api/stock-detail/qrank6/\d+$", re.I)),
]


INDEX_FILE = DB_FILE.parent / "valuation" / "valuesource_export.txt"
_HEATMAP = re.compile(r"/api/stock-heatmap$", re.I)
# A heatmap capture replaces the whole table, so a short list (the radar page
# filtered to one sector, a truncated response) must never get through: it
# needs at least this many rows AND 90% of what's loaded now.
_INDEX_MIN_ROWS = 400


def _heatmap_rows(body: dict) -> list | None:
    obj = body
    if isinstance(obj.get("result"), list) and obj["result"] and isinstance(obj["result"][0], dict):
        obj = obj["result"][0]
    rows = obj.get("stockHeatmap")
    return rows if isinstance(rows, list) else None


def capture_index(session: Session, url: str, body: dict, path=None) -> tuple[int | None, str | None]:
    """The Value Radar page's stock-heatmap response is the same JSON as the
    weekly export file: save it over valuesource_export.txt and replace the table
    (as `insight.py valuation` does). Returns (imported, skipped_reason)."""
    rows = _heatmap_rows(body)
    if rows is None:
        return None, "not a stock-heatmap response"
    have = session.query(StockValuation).count()
    need = max(_INDEX_MIN_ROWS, int(have * 0.9))
    if len(rows) < need:
        return None, f"only {len(rows)} stocks (need {need}): clear the radar's filters and reload"
    path = path or INDEX_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(body, ensure_ascii=False), encoding="utf-8")
    n, _ = import_payload(session, [body])
    return n, None


def capture(session: Session, items: list[tuple[str, dict]], path=None) -> tuple[int, list[str], int]:
    """Append the useful responses to singlestock.txt (quote, intrinsic,
    profile, QRANK order) and re-import the whole file, de-duplicated - the
    same path as a hand-pasted response. Returns (kept, symbols, imported)."""
    path = path or SINGLES_FILE
    picked: list[tuple[int, dict]] = []
    syms: list[str] = []
    for url, body in items:
        u = url.split("?", 1)[0]
        for rank, (kind, rx) in enumerate(_CAPTURE):
            if rx.search(u) and isinstance(body, dict) and isinstance(body.get("result"), dict):
                if _kind(body["result"]) != kind:
                    break
                picked.append((rank, body))
                sym = body["result"].get("symbol")
                if sym and str(sym).upper() not in syms:
                    syms.append(str(sym).upper())
                break
    from . import valuesource_details as SD

    detail_syms, used = SD.store(session, items)  # ranks, metrics, revenue mix
    syms += [s for s in detail_syms if s not in syms]
    if not picked:
        return used, syms, 0
    picked.sort(key=lambda x: x[0])
    path.parent.mkdir(parents=True, exist_ok=True)
    old = path.read_text(encoding="utf-8") if path.exists() else ""
    add = "\n\n".join(json.dumps(b, indent=4, ensure_ascii=False) for _, b in picked)
    n, _, _, compact = import_singles(session, (old.rstrip() + "\n\n" if old.strip() else "") + add)
    path.write_text(compact, encoding="utf-8")
    return len(picked) + used, syms, n


def list_valuations(session: Session) -> list[ValuationOut]:
    """Every stored valuation, cheapest first (most undervalued at the top).
    The dataset is ~500 rows, so it's sent whole and the page filters/sorts
    client-side (instant, and the treemap needs all of it anyway)."""
    from .valuesource_details import quality_all

    rows = session.execute(select(StockValuation)).scalars().all()
    singles = {x.symbol: x for x in session.execute(select(StockValuationSingle)).scalars()}
    quality = quality_all(session)
    prev, prev_at = _previous_import(session)
    out = []
    for v in rows:
        o = _to_out(v)
        s1 = singles.pop(v.symbol, None)
        if s1 is not None and (s1.as_of or s1.imported_at)[:10] >= (v.imported_at or "")[:10]:
            # a newer single-stock lookup: its value, the weekly row's context
            sv = _single_out(s1)
            o.price, o.oracle_value, o.discount_pct = sv.price, sv.oracle_value, sv.discount_pct
            o.bucket, o.as_of, o.source = sv.bucket, sv.as_of, "single"
            o.moat = s1.moat or o.moat
        p = prev.get(v.code)
        if p is not None:
            o.prev_oracle_value, o.prev_discount_pct, o.prev_imported_at = p.oracle_value, p.discount_pct, prev_at
        out.append(o)
    # Lookups for stocks outside the S&P 500 export: no sector / market cap /
    # performance in a single-stock response, so they group under their own
    # heading on the page.
    for s1 in singles.values():
        o = _single_out(s1)
        o.sector = s1.sector or SINGLE_SECTOR
        out.append(o)
    for o in out:
        q = quality.get(o.symbol)
        if q is not None:
            o.quality = ValuationQuality(**q)
    reprice(session, out)
    out.sort(key=lambda v: (v.discount_pct is None, v.discount_pct or 0.0))
    return out


def _previous_import(session: Session) -> tuple[dict, str | None]:
    """code -> history row of the import BEFORE the latest one (the second
    newest distinct imported_at), so each stock's last fair value can sit next
    to today's."""
    imports = session.execute(
        select(StockValuationHistory.imported_at)
        .distinct()
        .order_by(StockValuationHistory.imported_at.desc())
        .limit(2)
    ).scalars().all()
    if len(imports) < 2:
        return {}, None
    prev_at = imports[1]
    rows = session.execute(
        select(StockValuationHistory).where(StockValuationHistory.imported_at == prev_at)
    ).scalars().all()
    return {r.code: r for r in rows}, prev_at


def reprice(session: Session, outs: list[ValuationOut]) -> list[ValuationOut]:
    """Only the FAIR VALUE comes from ValueSource; the gap to it is ours.
    ValueSource's discount is priced at its own date (the weekly export, a
    lookup's closing day), so a week later it can read +6% while the stock
    trades 20% under fair. Each row is re-priced against its newest cached
    daily close when that bar is newer than ValueSource's price: price,
    discount_pct and bucket follow it, and ValueSource's own price / discount
    stay in oracle_price / oracle_discount_pct. Cache-only, one query."""
    from ..db.models import Candle

    codes = [o.code for o in outs if o.oracle_value]
    if not codes:
        return outs
    last: dict[str, tuple[float, str]] = {}
    for i in range(0, len(codes), 400):  # SQLite's parameter limit
        rows = session.execute(
            select(Candle.code, Candle.close, func.max(Candle.time_key))
            .where(Candle.period == "K_DAY", Candle.code.in_(codes[i:i + 400]))
            .group_by(Candle.code)
        ).all()
        last.update({c: (close, tk[:10]) for c, close, tk in rows if close and tk})
    for o in outs:
        hit = last.get(o.code)
        if not hit or not o.oracle_value or o.oracle_value <= 0:
            continue
        close, day = hit
        if day < (o.as_of or o.imported_at or "")[:10]:
            continue  # ValueSource's price is the newer one
        o.oracle_price, o.oracle_discount_pct = o.price, o.discount_pct
        o.price, o.price_date = close, day
        o.discount_pct = round((close / o.oracle_value - 1) * 100, 2)
        o.bucket = _bucket_from_discount(o.discount_pct)
    return outs


def get_for_code(session: Session, code: str) -> ValuationOut | None:
    """One stock's valuation, by 'US.NVDA' or bare 'NVDA' — for the stock-page
    chip and the source-call / watchlist cross-references."""
    sym = code.split(".", 1)[-1].upper()
    v = session.get(StockValuation, sym)
    if v is None:
        v = session.execute(
            select(StockValuation).where(StockValuation.code == code)
        ).scalar_one_or_none()
    s = session.get(StockValuationSingle, sym)
    # Two sources: the weekly S&P 500 export and single-stock lookups. The
    # newer one wins (a lookup taken after the last export is fresher; the
    # next export overtakes an older lookup). A weekly row lends its moat and
    # sector when the lookup's value is the one shown.
    if s is not None and (v is None or (s.as_of or s.imported_at)[:10] >= (v.imported_at or "")[:10]):
        out = _single_out(s)
        if v is not None:
            out.moat, out.sector = s.moat or v.moat, v.sector or s.sector
        return reprice(session, [out])[0]
    return reprice(session, [_to_out(v)])[0] if v else None


def get_for_codes(session: Session, codes: list[str]) -> dict[str, ValuationOut]:
    """Batch lookup keyed by the ORIGINAL code string passed in (so callers can
    map results straight back onto their rows)."""
    out: dict[str, ValuationOut] = {}
    for c in codes:
        hit = get_for_code(session, c)
        if hit is not None:
            out[c] = hit
    return out


def latest_import_at(session: Session) -> str | None:
    """When the valuation data was last refreshed (max imported_at), or None if
    nothing is loaded. Drives the weekly Daily-Review reminder."""
    return session.execute(
        select(StockValuation.imported_at)
        .order_by(StockValuation.imported_at.desc())
        .limit(1)
    ).scalar_one_or_none()


def summary(session: Session) -> ValuationSummary:
    rows = session.execute(select(StockValuation)).scalars().all()
    total = len(rows)
    imported_at = max((r.imported_at for r in rows), default=None)

    age_days = None
    if imported_at:
        try:
            dt = datetime.fromisoformat(imported_at)
            age_days = (datetime.now(timezone.utc) - dt).days
        except ValueError:
            age_days = None

    # Bucket counts in the canonical cheap→expensive order.
    bcount: dict[str, int] = {b: 0 for b in BUCKET_ORDER}
    for r in rows:
        if r.bucket in bcount:
            bcount[r.bucket] += 1
    buckets = [ValuationBucketCount(bucket=b, count=bcount[b]) for b in BUCKET_ORDER]

    # Per-sector rollup.
    by_sector: dict[str, list[StockValuation]] = {}
    for r in rows:
        by_sector.setdefault(r.sector or "Unknown", []).append(r)
    sectors: list[SectorValuation] = []
    for sec, items in by_sector.items():
        dps = [i.discount_pct for i in items if i.discount_pct is not None]
        avg = sum(dps) / len(dps) if dps else 0.0
        sectors.append(
            SectorValuation(
                sector=sec,
                count=len(items),
                avg_discount_pct=round(avg, 2),
                undervalued=sum(1 for d in dps if d < _UNDERVALUED),
                overvalued=sum(1 for d in dps if d > _OVERVALUED),
            )
        )
    sectors.sort(key=lambda s: s.avg_discount_pct)  # cheapest sector first

    # Flagship ideas: cheapest WIDE-moat names that are actually undervalued.
    ideas = [
        r
        for r in rows
        if r.moat == "WIDE"
        and r.discount_pct is not None
        and r.discount_pct < _UNDERVALUED
    ]
    ideas.sort(key=lambda r: r.discount_pct or 0.0)

    return ValuationSummary(
        total=total,
        imported_at=imported_at,
        age_days=age_days,
        buckets=buckets,
        sectors=sectors,
        top_ideas=[_to_out(r) for r in fold(ideas)[:12]],
    )
