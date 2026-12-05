"""ValueSource stock details beyond the fair value - captured by the browser
extension (tools/valuesource-capture) as a stock page loads, latest copy per
stock (no history, so nothing accumulates).

  ranks     the QRANK ranks with their sub-ranks (qrank6): predictability,
            profitability, growth, moat, financial strength, valuation
  metrics   every named figure from the overview sections + financial ratios
            (Altman Z, Piotroski F, 1/5/10-year growth, margins vs 5-year
            averages, PEG, buyback ratios, ...), as {name: {v, pct}}
  segments  revenue by business segment per year (typeOfChart=1)
  regions   revenue by region per year

The overview / ratio / revenue calls carry no symbol, only the stock's guid or
numeric id; they are tied to a symbol through the quote / profile responses in
the same capture. Pure SQLite.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit

from sqlalchemy.orm import Session

from ..db.models import ValueSourceDetail

_RATIOS = re.compile(r"/api/stock-detail/1\.1/overview/financial-ratios/([0-9a-f-]{36})$", re.I)
_SECTION = re.compile(r"/api/stock-detail/1\.1/overview/([0-9a-f-]{36})$", re.I)
_SEGMENTS = re.compile(r"/api/stock-detail/get-revenue-business-chart$", re.I)
_REGIONS = re.compile(r"/api/stock-detail/get-revenue-geographic-region$", re.I)
_QRANK = re.compile(r"/api/stock-detail/qrank6/(\d+)$", re.I)


def _num(v):
    if v is None or isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f else f  # NaN -> None


def _metric(x: dict) -> tuple[str, dict] | None:
    name = str(x.get("name") or "").strip()
    name = re.sub(r"[^\x20-\x7e]", "", name).strip()  # 'OracleValue�' -> 'OracleValue'
    if not name:
        return None
    raw = x.get("value")
    v = _num(raw)
    return name, {"v": v if v is not None else (str(raw) if raw not in (None, "") else None),
                  "pct": bool(x.get("isPercentage"))}


def _revenue(rows: list) -> list[dict]:
    return [{"year": r.get("year"), "label": r.get("label"), "revenue": _num(r.get("revenue")),
             "pct": _num(r.get("revenuePercent")), "yoy": _num(r.get("yearOverYear"))}
            for r in rows if isinstance(r, dict) and r.get("label")]


def store(session: Session, items: list[tuple[str, dict]]) -> tuple[list[str], int]:
    """Merge the detail responses of one capture into each stock's latest
    record. Returns (symbols updated, responses used)."""
    by_guid: dict[str, str] = {}
    by_id: dict[str, str] = {}
    for _, body in items:
        r = body.get("result") if isinstance(body, dict) else None
        if isinstance(r, dict) and r.get("symbol"):
            sym = str(r["symbol"]).upper()
            if r.get("guid"):
                by_guid[str(r["guid"]).lower()] = sym
            if r.get("id") is not None:
                by_id[str(r["id"])] = sym
    found: dict[str, dict] = {}
    used = 0
    for url, body in items:
        parts = urlsplit(url)
        path, q = parts.path, parse_qs(parts.query)
        r = body.get("result") if isinstance(body, dict) else None
        sym = None
        part: dict = {}
        if (m := _QRANK.search(path)) and isinstance(r, dict) and r.get("qrankRank"):
            sym = str(r.get("symbol") or by_id.get(m.group(1)) or "").upper() or None
            part["ranks"] = [{"name": x.get("name"), "value": x.get("value"),
                              "details": [{"name": d.get("name"), "value": d.get("value")} for d in x.get("details") or []]}
                             for x in r["qrankRank"] if isinstance(x, dict)]
        elif (m := _RATIOS.search(path)) and isinstance(r, list):
            sym = by_guid.get(m.group(1).lower()) or next((str(x["symbol"]).upper() for x in r if isinstance(x, dict) and x.get("symbol")), None)
            part["metrics"] = dict(filter(None, (_metric(x) for x in r if isinstance(x, dict))))
        elif (m := _SECTION.search(path)) and isinstance(r, list):
            sym = by_guid.get(m.group(1).lower())
            part["metrics"] = dict(filter(None, (_metric(x) for x in r if isinstance(x, dict))))
        elif (_SEGMENTS.search(path) or _REGIONS.search(path)) and isinstance(r, list):
            if (q.get("typeOfChart") or ["1"])[0] != "1":
                continue  # type 2 repeats the figures without the year-on-year change
            sym = by_id.get((q.get("stockId") or [""])[0])
            part["segments" if _SEGMENTS.search(path) else "regions"] = _revenue(r)
        if not sym or not part:
            continue
        used += 1
        cur = found.setdefault(sym, {})
        if "metrics" in part:
            cur.setdefault("metrics", {}).update(part.pop("metrics"))
        cur.update(part)
    now = datetime.now(timezone.utc).isoformat()
    for sym, part in found.items():
        row = session.get(ValueSourceDetail, sym)
        data = json.loads(row.data_json) if row and row.data_json else {}
        if "metrics" in part:  # a page shows all sections; keep any not re-sent
            data["metrics"] = {**data.get("metrics", {}), **part.pop("metrics")}
        data.update(part)
        if row is None:
            session.add(ValueSourceDetail(symbol=sym, captured_at=now, data_json=json.dumps(data)))
        else:
            row.captured_at, row.data_json = now, json.dumps(data)
    session.commit()
    return sorted(found), used


def get(session: Session, code: str) -> dict | None:
    """The latest captured details for 'US.TSM' / 'TSM', or None."""
    row = session.get(ValueSourceDetail, code.split(".", 1)[-1].upper())
    if row is None:
        return None
    data = json.loads(row.data_json or "{}")
    return {"symbol": row.symbol, "captured_at": row.captured_at, "ranks": data.get("ranks") or [],
            "metrics": data.get("metrics") or {}, "segments": data.get("segments") or [],
            "regions": data.get("regions") or []}


# The four QRANK ranks that describe the business itself (valuation and moat
# are judged separately). "High quality" = at least 3 of them HIGH, none LOW
# or NEGATIVE, and a narrow or wide moat: Adam's "great business" read.
CORE_RANKS = ("PREDICTABILITY_RANK", "PROFITABILITY_RANK", "GROWTH_RANK", "FINANCIAL_STRENGTH_RANK")
_WEAK = ("LOW", "NEGATIVE")


def quality_from(data: dict) -> dict:
    """The compact quality read of one stock's captured details: each QRANK
    rank, how many core ranks are HIGH, the high-quality verdict, and the
    Piotroski F (0-9) and Altman Z scores."""
    ranks = {str(r.get("name")): r.get("value") for r in data.get("ranks") or [] if isinstance(r, dict)}
    core = [ranks.get(k) for k in CORE_RANKS]
    high = sum(1 for v in core if v == "HIGH")
    moat = ranks.get("MOAT_RANK")
    metrics = data.get("metrics") or {}

    def score(name: str) -> float | None:
        v = (metrics.get(name) or {}).get("v")
        return v if isinstance(v, (int, float)) else None

    return {
        "predictability": ranks.get("PREDICTABILITY_RANK"),
        "profitability": ranks.get("PROFITABILITY_RANK"),
        "growth": ranks.get("GROWTH_RANK"),
        "financial_strength": ranks.get("FINANCIAL_STRENGTH_RANK"),
        "moat": moat,
        "valuation": ranks.get("VALUATION_RANK"),
        "high_count": high,
        "high_quality": high >= 3 and not any(v in _WEAK for v in core) and moat in ("NARROW", "WIDE"),
        "f_score": score("Piotroski F-Score"),
        "z_score": score("Altman's Z Score"),
    }


def quality_all(session: Session) -> dict[str, dict]:
    """symbol -> quality_from(...) for every captured stock."""
    from sqlalchemy import select

    out = {}
    for row in session.execute(select(ValueSourceDetail)).scalars():
        out[row.symbol] = quality_from(json.loads(row.data_json or "{}")) | {"captured_at": row.captured_at}
    return out


# The comparison table's columns: (key, ValueSource metric name).
COMPARE_METRICS = (
    ("gm", "Gross Profit Margin"), ("gm5", "Gross Profit Margin (5-year Average)"),
    ("opm", "Operating Profit Margin (TTM)"), ("opm5", "Operating Profit Margin (5-year Average)"),
    ("roic", "Return on Invested Capital (TTM)"), ("roic5", "Return on Invested Capital (5-year Average)"),
    ("rev5", "5-year Revenue Growth Rate"), ("eps5", "5-year EPS Growth Rate"),
    ("fcf5", "5-year Free Cash Flow Growth Rate"), ("rev_fwd", "Projected Revenue Growth Rate"),
    ("pe", "Price to Earnings (PE) Ratio (TTM)"), ("fpe", "Forward Price to Earnings Ratio (Next Year)"),
    ("peg", "Price to Earnings Growth Ratio (TTM)"), ("de", "Total Debt / Equity"),
)


def compare_rows(session: Session) -> list[dict]:
    """One compact row per captured stock for the side-by-side table: the
    quality read (ranks, high count, F, Z) plus the COMPARE_METRICS."""
    from sqlalchemy import select

    out = []
    for row in session.execute(select(ValueSourceDetail)).scalars():
        data = json.loads(row.data_json or "{}")
        m = data.get("metrics") or {}
        r = {"symbol": row.symbol, "captured_at": row.captured_at, **quality_from(data)}
        for key, name in COMPARE_METRICS:
            v = (m.get(name) or {}).get("v")
            r[key] = v if isinstance(v, (int, float)) else None
        out.append(r)
    out.sort(key=lambda x: (-x["high_count"], x["symbol"]))
    return out

