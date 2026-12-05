"""Compare page: how each company's key numbers moved over ten years.

moomoo keeps 40 consecutive quarters of the income statement, the cash-flow
statement and its "key metrics" statement (TTM margins, ROE / ROIC, liquidity
and leverage). One load per ticker (`load`, three paced statement calls - NOT
the 300-stock price-history quota) is saved in `financial_snapshots` under
basis 'hist40' and only re-read when it ages out, like the stock page's
financials. Everything after that is SQLite-only (`series`).

P/E, P/S and P/B come first from moomoo's OWN daily history
(get_valuation_detail, ten years), saved by the stock page's Valuation History
check (market_extras, kind 'valuation', `by[...].long`). Where that isn't saved
yet, P/E and P/S (and always P/FCF, P/CF) are rebuilt per week from the saved
weekly closes and the trailing four quarters known BY THAT WEEK: a quarter
counts from REPORT_LAG days after its period end (about when results come
out), never before, so the line can't use numbers nobody had yet. Every
weekly point is dated the Friday of its week, so the two sources line up.
  P/E   = price / TTM diluted EPS              (no value while TTM EPS <= 0)
  P/S   = price x shares / TTM revenue         (shares = net income / EPS)
  P/FCF = price x shares / TTM free cash flow  (no value while TTM FCF <= 0)
  P/CF  = price x shares / TTM operating cash flow
Business ratios (margins, returns, growth, liquidity, leverage) step once a
quarter at the same report date.
"""
from __future__ import annotations

import json
import logging
import statistics
from datetime import date, datetime, timedelta

from sqlalchemy.orm import Session

from ..db.database import SessionLocal, with_write_retry
from ..db.models import FinancialSnapshot
from ..moomoo_client import MoomooClient, MoomooError
from .compare_service import _weekly
from .kline_service import drop_unsettled, read_cached

log = logging.getLogger("metric_history")

BASIS = "hist40"
QUARTERS = 40
REPORT_LAG = 35  # days from period end until the quarter's numbers are public
MAX_AGE_DAYS = 45  # re-read after this (a new quarter may be out)
PE_CAP = 300.0  # a REBUILT P/E above this is a near-zero-earnings artefact, not a level
MOOMOO_CAP = 1000.0  # moomoo's own P/E is real (TSLA 429), only absurd ones dropped
MOOMOO_VAL = {"pe": "PE", "ps": "PS", "pb": "PB"}

# statement type -> {our key: moomoo display name}
_FIELDS: dict[int, dict[str, str]] = {
    1: {"rev": "Total Revenue as Reported", "ni": "Net Profit", "eps": "Diluted EPS"},
    3: {"fcf": "Free Cash Flow", "ocf": "Operating Cash Flow"},
    4: {
        "gm": "Gross Margin",
        "om": "Operating Margin",
        "nm": "Net Margin",
        "roe": "ROE",
        "roic": "ROIC",
        "roa": "ROA",
        "cr": "Current Ratio",
        "de": "Long-Term Debt to Equity Ratio",
        "fcfm": "FCF to Sales",
    },
}

# metric id -> (label, unit, kind): kind 'val' = weekly from price, 'q' = quarterly
METRICS: dict[str, tuple[str, str, str]] = {
    "pe": ("P/E (TTM)", "x", "val"),
    "ps": ("P/S (TTM)", "x", "val"),
    "pb": ("P/B", "x", "val"),
    "pfcf": ("P/FCF (TTM)", "x", "val"),
    "pocf": ("P/CF (TTM)", "x", "val"),
    "rev_g": ("Revenue Growth (TTM, YoY)", "%", "q"),
    "eps_g": ("EPS Growth (TTM, YoY)", "%", "q"),
    "gm": ("Gross Margin (TTM)", "%", "q"),
    "om": ("Operating Margin (TTM)", "%", "q"),
    "nm": ("Net Margin (TTM)", "%", "q"),
    "fcfm": ("FCF Margin (TTM)", "%", "q"),
    "roe": ("ROE", "%", "q"),
    "roic": ("ROIC", "%", "q"),
    "cr": ("Current Ratio", "x", "q"),
    "de": ("Long-Term Debt / Equity", "%", "q"),
}


def _f(v) -> float | None:
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


def fetch(client: MoomooClient, code: str) -> dict:
    """The 40 quarters, oldest first: {end, period, rev, ni, eps, fcf, gm, ...}.
    Statements are matched on the fiscal period ('2025/Q1'), not the date: the
    three statements can date the same quarter a day apart (NVDA 04-26 vs
    04-27), which split one quarter into two half-empty rows."""
    by_period: dict[str, dict] = {}
    for st, fields in _FIELDS.items():
        try:
            data = client.financials(code, st, 9, num=QUARTERS)
        except MoomooError as exc:
            log.warning("metric history %s type %s: %s", code, st, exc)
            continue
        for rep in data.get("report_list", []) if isinstance(data, dict) else []:
            end = (rep.get("date_time_str") or "")[:10]
            period = rep.get("period_text") or end
            if not end:
                continue
            row = by_period.setdefault(period, {"end": end, "period": period})
            row["end"] = min(row["end"], end)
            items = {i.get("display_name"): i for i in rep.get("item_list", [])}
            for key, name in fields.items():
                row[key] = _f((items.get(name) or {}).get("data"))
    return {"quarters": sorted(by_period.values(), key=lambda r: r["end"])}


def stored(code: str) -> tuple[dict | None, str | None]:
    with SessionLocal() as s:
        row = s.get(FinancialSnapshot, (code, BASIS))
        return (json.loads(row.payload), row.fetched_at) if row else (None, None)


def is_fresh(fetched_at: str | None) -> bool:
    if not fetched_at:
        return False
    try:
        return datetime.now() - datetime.fromisoformat(fetched_at) < timedelta(days=MAX_AGE_DAYS)
    except ValueError:
        return False


def load(client: MoomooClient, code: str, force: bool = False) -> dict:
    """Fetch and save one ticker's history unless a fresh copy is saved."""
    data, at = stored(code)
    # a copy saved before operating cash flow was read is reloaded once
    has_ocf = bool(data) and any("ocf" in q for q in data.get("quarters", []))
    if data and not force and is_fresh(at) and has_ocf:
        return {"code": code, "quarters": len(data["quarters"]), "fetched_at": at, "fetched": False}
    data = fetch(client, code)
    if not data["quarters"]:
        return {"code": code, "quarters": 0, "fetched_at": None, "fetched": True}
    stamp = datetime.now().isoformat(timespec="seconds")

    def go():
        with SessionLocal() as s:
            row = s.get(FinancialSnapshot, (code, BASIS))
            if row is None:
                row = FinancialSnapshot(code=code, basis=BASIS)
                s.add(row)
            row.payload = json.dumps(data)
            row.fetched_at = stamp
            s.commit()

    with_write_retry(go)
    return {"code": code, "quarters": len(data["quarters"]), "fetched_at": stamp, "fetched": True}


# ---- the series ----------------------------------------------------------------


def _ttm(qs: list[dict], i: int, key: str) -> float | None:
    """Sum of `key` over quarters i-3..i (all four needed)."""
    if i < 3:
        return None
    vals = [qs[j].get(key) for j in range(i - 3, i + 1)]
    return sum(vals) if all(v is not None for v in vals) else None


def _shares(q: dict) -> float | None:
    ni, eps = q.get("ni"), q.get("eps")
    if ni is None or not eps or abs(eps) < 1e-6:
        return None
    s = ni / eps
    return s if s > 0 else None


def _known(q: dict) -> str:
    return (date.fromisoformat(q["end"]) + timedelta(days=REPORT_LAG)).isoformat()


def quarterly(qs: list[dict], metric: str) -> list[tuple[str, float]]:
    """A business ratio per quarter, dated when it became public."""
    out: list[tuple[str, float]] = []
    for i, q in enumerate(qs):
        v: float | None
        if metric in ("rev_g", "eps_g"):
            key = "rev" if metric == "rev_g" else "eps"
            now, before = _ttm(qs, i, key), _ttm(qs, i - 4, key) if i >= 7 else None
            v = (now / before - 1) * 100 if now is not None and before and before > 0 else None
        else:
            v = q.get(metric)
        if v is not None:
            out.append((_known(q), round(v, 3)))
    return out


def valuation(qs: list[dict], weekly: list[tuple[str, float]], metric: str) -> list[tuple[str, float | None]]:
    """P/E, P/S or P/FCF for each week, from the quarters public by then."""
    # per quarter: (public date, ttm value per share)
    steps: list[tuple[str, float | None]] = []
    for i, q in enumerate(qs):
        per_share: float | None = None
        if metric == "pe":
            per_share = _ttm(qs, i, "eps")
        else:
            total = _ttm(qs, i, {"ps": "rev", "pfcf": "fcf", "pocf": "ocf"}[metric])
            sh = _shares(q) or next((_shares(qs[j]) for j in range(i - 1, -1, -1) if _shares(qs[j])), None)
            per_share = total / sh if total is not None and sh else None
        steps.append((_known(q), per_share))
    out: list[tuple[str, float | None]] = []
    k = -1
    for d, price in weekly:
        while k + 1 < len(steps) and steps[k + 1][0] <= d:
            k += 1
        if k < 0:
            continue
        ps = steps[k][1]
        v = price / ps if ps and ps > 0 else None
        if v is not None and metric == "pe" and v > PE_CAP:
            v = None
        out.append((d, round(v, 2) if v is not None else None))
    return out


def _friday(d: str) -> str:
    y, w, _ = date.fromisoformat(d).isocalendar()
    return date.fromisocalendar(y, w, 5).isoformat()


def _by_week(pts: list[tuple[str, float | None]]) -> list[tuple[str, float | None]]:
    """One point per week, dated its Friday (the last in the week wins)."""
    out: dict[str, float | None] = {}
    for d, v in pts:
        out[_friday(d)] = v
    return sorted(out.items())


def moomoo_history(code: str, metric: str) -> list[tuple[str, float | None]] | None:
    """moomoo's own ten-year P/E / P/S / P/B for one ticker, if saved (no call).
    A multiple at or below 0 (a loss) or absurdly high has no reading."""
    from .market_extras import saved

    row = saved(code, ("valuation",)).get("valuation")
    one = (((row or {}).get("data") or {}).get("by") or {}).get(MOOMOO_VAL[metric]) or {}
    long = one.get("long")
    if not long or not long.get("history"):
        return None
    out = []
    for h in long["history"]:
        v = h.get("v")
        if not h.get("d"):
            continue
        out.append((h["d"], v if v is not None and 0 < v <= MOOMOO_CAP else None))
    return out


def _band(vals: list[float]) -> dict | None:
    if len(vals) < 4:
        return None
    s = sorted(vals)
    q = lambda p: s[min(len(s) - 1, max(0, round(p * (len(s) - 1))))]  # noqa: E731
    return {"lo": q(0.1), "median": statistics.median(s), "hi": q(0.9), "min": s[0], "max": s[-1]}


def series(session: Session, codes: list[str], metric: str, years: float = 10) -> dict:
    """{metric, label, unit, kind, series: {code: [[date, value|null]...]},
    bands: {code: own-5-year range}, now: {code: value}, missing: [codes],
    source: {code: 'moomoo' | 'rebuilt'}, moomoo_missing: [codes]} -
    `moomoo_missing` (P/E, P/S, P/B) = no saved moomoo history: the stock
    page's valuation check would add it; P/E and P/S fall back to the rebuild."""
    label, unit, kind = METRICS[metric]
    since = (date.today() - timedelta(days=round(years * 365.25))).isoformat() if years else "0000"
    five = (date.today() - timedelta(days=round(5 * 365.25))).isoformat()
    out: dict = {"metric": metric, "label": label, "unit": unit, "kind": kind, "series": {}, "bands": {}, "now": {},
                 "missing": [], "source": {}, "moomoo_missing": []}
    for code in codes:
        own = moomoo_history(code, metric) if metric in MOOMOO_VAL else None
        if metric in MOOMOO_VAL and own is None:
            out["moomoo_missing"].append(code)
        if own is not None:
            pts = _by_week(own)
            out["source"][code] = "moomoo"
        elif metric == "pb":
            continue  # no rebuild for P/B (no book value saved): moomoo only
        else:
            data, _ = stored(code)
            qs = (data or {}).get("quarters") or []
            if len(qs) < 5 or (metric == "pocf" and not any("ocf" in q for q in qs)):
                out["missing"].append(code)
                continue
            if kind == "val":
                weekly = _weekly(drop_unsettled(read_cached(session, code, "2000-01-01", "K_DAY")))
                pts = _by_week(valuation(qs, weekly, metric))
                out["source"][code] = "rebuilt"
            else:
                pts = quarterly(qs, metric)
        vals5 = [v for d, v in pts if v is not None and d >= five]
        out["bands"][code] = _band(vals5)
        last = next((v for _, v in reversed(pts) if v is not None), None)
        out["now"][code] = last
        out["series"][code] = [[d, v] for d, v in pts if d >= since]
    return out
