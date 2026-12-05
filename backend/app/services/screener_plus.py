"""Screener extras — what moomoo's server-side screener can't do on its own.

  * EXTRA conditions (family "extra"): dividend yield, dividend growth vs the
    last fiscal year, and % vs ValueSource fair value. moomoo's StockFilter has
    no dividend field, so these are applied AFTER the market scan: the normal
    conditions pick the candidates (top MAX_CANDIDATES by the sort, market cap
    when the sort is itself an extra), then one market-snapshot pass — a quote,
    NOT a history download, so no 300/30-day quota — supplies the dividend data.
  * The "fair_value" UNIVERSE: the ~500 stocks in the ValueSource table priced
    live, so "under fair value" uses today's price rather than the export's.
  * Every result gets the fair-value columns joined on (pure SQLite).
  * setups(): which result codes are a Thirty Turn / Bounce setup right now,
    read from SAVED candles only — a code with no cache is reported, never
    downloaded (each download would cost history quota).
"""
from __future__ import annotations

import logging
import math
import re
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import StockValuation
from . import bounce_service, strategy_toggle, thirty_turn_service
from .force_strike_service import bars_from_rows, is_stale
from .kline_service import drop_unsettled, read_cached

log = logging.getLogger("screener_plus")

# extra field -> result column
EXTRA_FIELDS = {"DIV_YIELD": "div_yield", "DIV_GROWTH": "div_growth", "FAIR_DISCOUNT": "fair_discount"}
_DIV = {"DIV_YIELD", "DIV_GROWTH"}
MAX_CANDIDATES = 1000
_PAGE = 200
MAX_SETUP_CODES = 300


def _num(v) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _fair_map(session: Session, codes: list[str] | None = None) -> dict[str, float]:
    q = select(StockValuation.code, StockValuation.oracle_value)
    if codes is not None:
        q = q.where(StockValuation.code.in_(codes))
    return {c: v for c, v in session.execute(q).all() if v}


def _attach_fair(rows: list[dict], fair: dict[str, float]) -> None:
    for r in rows:
        fv = fair.get(r["code"])
        if not fv:
            continue
        r["values"]["fair_value"] = round(fv, 2)
        px = r["values"].get("cur_price")
        if px:
            r["values"]["fair_discount"] = round((px / fv - 1) * 100, 1)


# OTC ADRs / foreign ordinaries (5-letter ...Y / ...F): moomoo won't quote them
# ("US OTC market quote is not available"), and each one in a snapshot chunk
# forces a bisect — 65 s for one dividend screen before this skip. They can't
# show a yield, so they simply fail the dividend condition.
_OTC = re.compile(r"^US\.[A-Z]{4}[YF]$")


def _attach_dividends(client, rows: list[dict]) -> None:
    quotes = client.quotes([r["code"] for r in rows if not _OTC.match(r["code"])])
    for r in rows:
        q = quotes.get(r["code"]) or {}
        y = _num(q.get("dividend_ratio_ttm"))
        if not y:  # REITs / trusts report their yield in the fund block
            y = _num(q.get("trust_dividend_yield"))
        if y:
            r["values"]["div_yield"] = round(y, 2)
        ttm, lfy = _num(q.get("dividend_ttm")), _num(q.get("dividend_lfy"))
        if ttm:
            r["values"]["div_ttm"] = round(ttm, 3)
        if ttm and lfy:
            r["values"]["div_growth"] = round((ttm / lfy - 1) * 100, 1)


def _passes(r: dict, extras: list[dict]) -> bool:
    for f in extras:
        v = r["values"].get(EXTRA_FIELDS.get(str(f.get("field")), ""))
        if v is None:
            return False
        if f.get("min") is not None and v < f["min"]:
            return False
        if f.get("max") is not None and v > f["max"]:
            return False
    return True


# Conditions the fair-value universe can check from a snapshot (the rest are
# moomoo-scan-only and are ignored there).
_SNAP = {"CUR_PRICE": "cur_price", "MARKET_VAL": "market_val", "CHANGE_RATE": "change_rate"}


def _fair_universe(client, session: Session, base: list[dict], codes: list[str] | None = None) -> tuple[list[dict], list[str]]:
    """A fixed code list priced live: the ValueSource table, or (`codes`) one
    theme's members. Snapshot-checkable conditions apply; the rest are ignored."""
    if codes is None:
        codes = sorted(_fair_map(session))
    quotes = client.quotes(codes)
    rows: list[dict] = []
    names = dict(session.execute(select(StockValuation.code, StockValuation.company_name)).all())
    for code in codes:
        q = quotes.get(code)
        px = _num((q or {}).get("last_price"))
        if not px:
            continue
        prev = _num(q.get("prev_close_price"))
        vals = {"cur_price": px, "market_val": _num(q.get("total_market_val"))}
        if prev:
            vals["change_rate"] = round((px / prev - 1) * 100, 2)
        rows.append({"code": code, "name": q.get("name") or names.get(code), "values": {k: v for k, v in vals.items() if v is not None}})
    ignored: list[str] = []
    keep: list[dict] = []
    for f in base:
        col = _SNAP.get(str(f.get("field"))) if f.get("family") in ("simple", "accumulate") and (f.get("days") or 1) == 1 else None
        if col is None:
            ignored.append(str(f.get("field") or f.get("field1")))
        else:
            keep.append({**f, "_col": col})
    rows = [
        r for r in rows
        if all(
            (v := r["values"].get(f["_col"])) is not None
            and (f.get("min") is None or v >= f["min"])
            and (f.get("max") is None or v <= f["max"])
            for f in keep
        )
    ]
    return rows, ignored


def run(client, session: Session, spec: dict) -> dict:
    """A screen with extras / a universe; plain specs pass straight through to
    moomoo (paging intact) with the fair-value columns joined on."""
    filters = spec.get("filters") or []
    extras = [f for f in filters if f.get("family") == "extra"]
    base = [f for f in filters if f.get("family") != "extra"]
    universe = spec.get("universe") or "market"
    sort_field = spec.get("sort_field")
    sort_extra = sort_field in EXTRA_FIELDS

    if universe == "market" and not extras and not sort_extra:
        out = client.stock_filter({**spec, "filters": base})
        rows = [{**r, "values": dict(r["values"])} for r in out["rows"]]  # never mutate moomoo's cache
        _attach_fair(rows, _fair_map(session, [r["code"] for r in rows if r.get("code")]))
        return {**out, "rows": rows}

    ignored: list[str] = []
    capped = False
    if universe == "fair_value":
        rows, ignored = _fair_universe(client, session, base)
    elif universe.startswith("theme:"):
        members = [m["code"] for m in client.plate_members(universe[6:])]
        rows, ignored = _fair_universe(client, session, base, members)
    else:
        if not base:  # extras alone: scan the biggest companies
            base = [{"family": "simple", "field": "MARKET_VAL", "min": 0}]
        cand_sort = ("MARKET_VAL", "DESC") if (sort_extra or not sort_field) else (sort_field, spec.get("sort_dir") or "DESC")
        rows = []
        begin = 0
        while begin < MAX_CANDIDATES:
            page = client.stock_filter(
                {"market": spec.get("market") or "US", "filters": base, "begin": begin, "num": _PAGE,
                 "sort_field": cand_sort[0], "sort_dir": cand_sort[1]}
            )
            rows += [{**r, "values": dict(r["values"])} for r in page["rows"] if r.get("code")]
            begin += _PAGE
            if page["last_page"]:
                break
        else:
            capped = True
    scanned = len(rows)
    if rows:
        _attach_fair(rows, _fair_map(session, [r["code"] for r in rows]))
        if any(f.get("field") in _DIV for f in extras) or sort_field in _DIV:
            _attach_dividends(client, rows)
    rows = [r for r in rows if _passes(r, extras)]
    if sort_extra:
        col = EXTRA_FIELDS[sort_field]
        asc = spec.get("sort_dir") == "ASC"
        have = sorted((r for r in rows if col in r["values"]), key=lambda r: r["values"][col], reverse=not asc)
        rows = have + [r for r in rows if col not in r["values"]]
    return {"all_count": len(rows), "last_page": True, "rows": rows, "scanned": scanned, "capped": capped, "ignored": ignored}


def setups(session: Session, codes: list[str]) -> dict:
    """Thirty Turn + Bounce setups printing now, from saved daily candles only."""
    start = (date.today() - timedelta(days=1400)).isoformat()
    hits: list[dict] = []
    no_data: list[str] = []
    stale: list[str] = []
    bounce_on = strategy_toggle.active_bounce(session)  # the one Bounce variant switched on, or None
    for code in codes[:MAX_SETUP_CODES]:
        bars = bars_from_rows(drop_unsettled(read_cached(session, code, start)), "DAY")
        if len(bars) < 60:
            no_data.append(code)
            continue
        if is_stale(bars[-1].d, "DAY"):
            stale.append(code)
            continue
        try:
            tt = thirty_turn_service.detect(bars, code, "DAY")
            if tt is not None:
                hits.append({
                    "code": code, "strategy": "thirty_turn", "direction": "LONG", "date": tt.signal_date,
                    "entry": tt.entry, "stop": tt.stop, "target": tt.target, "valid": tt.valid,
                    "detail": f"Turned up off EMA30 · {tt.off_high_pct:.0f}% under the 52w high",
                })
            b = bounce_service.detect(bars, code, "DAY", require_stack=bounce_on == "bounce") if bounce_on else None
            if b is not None:
                hits.append({
                    "code": code, "strategy": "bounce", "direction": b.direction, "date": b.confirm_date,
                    "entry": b.entry, "stop": b.stop, "target": b.target, "valid": b.valid,
                    "detail": f"{b.pattern.replace('_', ' ').title()} off {b.ema}",
                })
        except Exception as exc:  # one bad series must not sink the batch
            log.warning("setup check [%s] failed: %s", code, exc)
    return {"checked": min(len(codes), MAX_SETUP_CODES), "no_data": no_data, "stale": stale, "hits": hits}
