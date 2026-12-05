"""On-demand moomoo data checks: what moomoo knows beyond price and statements.

Per stock (each a stock-page panel that shows the saved answer and fetches only
on its Check button, the on-demand rule):

  morningstar  star rating, fair value, moat, uncertainty, capital allocation,
               bull / bear points, the latest analyst note
  short        short interest (twice-monthly) + daily short volume
  flow         daily money in / out by order size (main = big + super), and
               today's split
  ratings      each firm's latest rating and price target
  valuation    P/E now vs its own 1-year range and its sector, forward P/E
  business     revenue by segment, dividend history, company facts

Market-wide (code MARKET, the Dashboard):

  macro        FedWatch odds per meeting + the next two weeks' US economic events
  lists        pre-market / after-hours / top gainers & losers / most discussed /
               sector heat map / analyst upgrades & downgrades

None of these calls spends the history-download quota (that is only for
candles); each has its own per-30-second rate limit, which a person pressing
Check never comes near. Network calls run with no DB session open, then one
short write saves the compacted answer (the lock lesson).
"""
from __future__ import annotations

import json
import logging
import math
import threading
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

import pandas as pd
from sqlalchemy import select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import MarketExtra
# SDK enums come through the client: it is the only module allowed to import moomoo.
from ..moomoo_client import (
    HeatMapPlateType,
    Market,
    MoomooClient,
    MoomooError,
    PeriodType,
    RankSortDir,
    RatingChangeType,
)

log = logging.getLogger("market_extras")

MARKET = "MARKET"
STOCK_KINDS = ("morningstar", "short", "flow", "ratings", "valuation", "business")
MARKET_KINDS = ("macro", "lists")

# The newest a saved answer can be and still be re-fetched: a refresh inside this
# window is answered from the database (moomoo isn't called) - the data can't
# have moved yet, and it stops repeated clicks / tabs hammering the API.
MIN_REFRESH_S: dict[str, int] = {
    "morningstar": 6 * 3600,  # star ratings move daily at most, fair values rarely
    "business": 24 * 3600,  # segments quarterly, dividends quarterly
    "ratings": 3600,
    "valuation": 3600,
    "short": 3600,  # short interest twice a month, short volume once a day
    "flow": 15 * 60,
    "macro": 30 * 60,
    "lists": 5 * 60,
}

# (code, kind) pairs being fetched right now: the panels load themselves when
# their copy is old, so two tabs (or the phone and the PC) can ask at once -
# the second skips the fetch and gets the saved answer instead of a 2nd call.
_inflight: set[tuple[str, str]] = set()
_inflight_lock = threading.Lock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _num(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def _rows(df: Any) -> list[dict]:
    if not isinstance(df, pd.DataFrame) or df.empty:
        return []
    return [{k: (None if isinstance(v, float) and math.isnan(v) else v) for k, v in r.items()} for r in df.to_dict("records")]


def _text(block: Any) -> str | None:
    """The `context` of a Morningstar content block, or None when blank."""
    t = block.get("context") if isinstance(block, dict) else None
    return (t.strip() or None) if isinstance(t, str) else None


def _na(v: Any) -> Any:
    return None if v in ("N/A", "", None) else v


# ---------------------------------------------------------------- per stock


def _morningstar(c: MoomooClient, code: str) -> dict:
    (d,) = c.extra("get_research_morningstar_report", code)
    d = d if isinstance(d, dict) else {}
    if not d.get("star_rating") and not d.get("fair_value"):
        return {"empty": True}
    return {
        "type": (d.get("rating_type") or "").lower() or None,  # qualitative = analyst-covered, quantitative = model
        "stars": d.get("star_rating"),
        "stars_date": d.get("star_update_time_str"),
        "fair_value": _num(d.get("fair_value")),
        "fair_value_date": (d.get("fair_value_content") or {}).get("update_time_str"),
        "moat": _na(d.get("economic_moat_label")),
        "uncertainty": _na(d.get("uncertainty_label")),
        "capital_allocation": _na(d.get("capital_allocation_label")),
        "financial_health": _na(d.get("financial_health_label")),
        "bull": [b.get("context") for b in d.get("bull_say") or [] if b.get("context")],
        "bear": [b.get("context") for b in d.get("bear_say") or [] if b.get("context")],
        "note_title": _text(d.get("analyst_note_title")),
        "note": _text(d.get("analyst_note_content")),
        "note_date": (d.get("analyst_note_title") or {}).get("update_time_str"),
        "thesis": _text(d.get("investment_thesis_content")) or _text(d.get("valuation_content")),
        "moat_text": _text(d.get("economic_moat_content")),
        "fair_value_text": _text(d.get("fair_value_content")),
        "pdf_url": d.get("pdf_url"),
    }


def _short(c: MoomooClient, code: str) -> dict:
    si_us, _si_hk = c.extra("get_short_interest", code, num=12)
    sv_us, _sv_hk = c.extra("get_daily_short_volume", code, num=20)
    interest = [
        {"date": r["timestamp_str"], "shares": _num(r.get("shares_short")), "pct": _num(r.get("short_percent")),
         "days_to_cover": _num(r.get("days_to_cover")), "close": _num(r.get("close_price"))}
        for r in _rows(si_us)
    ]
    volume = [
        {"date": r["timestamp_str"], "shares": _num(r.get("total_shares_short")), "pct": _num(r.get("short_percent")),
         "volume": _num(r.get("volume")), "avg_pct": _num(r.get("daily_trade_avg_ratio"))}
        for r in _rows(sv_us)
    ]
    if not interest and not volume:
        return {"empty": True}
    return {"interest": interest, "volume": volume}  # newest first


def _flow(c: MoomooClient, code: str) -> dict:
    # No start date: moomoo answers its full daily history, ~1 year (250 days);
    # an explicit start older than a year comes back EMPTY. The year feeds the
    # panel's cumulative Big Money vs Retail lines; the tiles use the last 20.
    (df,) = c.extra("get_capital_flow", code, period_type=PeriodType.DAY)
    days = [
        {"date": str(r["capital_flow_item_time"])[:10], "net": _num(r.get("in_flow")), "main": _num(r.get("main_in_flow")),
         "super": _num(r.get("super_in_flow")), "big": _num(r.get("big_in_flow")),
         "mid": _num(r.get("mid_in_flow")), "small": _num(r.get("sml_in_flow"))}
        for r in _rows(df)
    ][-260:]
    (dist,) = c.extra("get_capital_distribution", code)
    d = (_rows(dist) or [{}])[0]
    today = None
    if d:
        today = {
            "as_of": d.get("update_time"),
            **{f"{side}_{size}": _num(d.get(f"capital_{side}_{size}")) for side in ("in", "out") for size in ("super", "big", "mid", "small")},
        }
    if not days and not today:
        return {"empty": True}
    return {"days": days, "today": today}  # oldest first


def _ratings(c: MoomooClient, code: str) -> dict:
    insts: list[dict] = []
    key = None
    for _ in range(2):  # 20 firms a page (the call's maximum); two pages covers the active ones
        (d,) = c.extra("get_research_rating_summary", code, num=20, **({"next_key": key} if key else {}))
        insts += (d or {}).get("inst_rating_summary_list") or []
        key = (d or {}).get("next_key")
        if not key or key == "-1":
            break
    firms = []
    for inst in insts:
        info = inst.get("institution_info") or {}
        items = sorted(inst.get("rating_item_list") or [], key=lambda x: x.get("recommendation_date") or 0, reverse=True)
        if not items:
            continue
        last = items[0]
        prev = next((i for i in items[1:] if i.get("target_price") != last.get("target_price") or i.get("rating") != last.get("rating")), None)
        firms.append({
            "firm": info.get("institution_en_name") or info.get("institution_name"),
            "rating": last.get("rating"),
            "target": _num(last.get("target_price")),
            "date": last.get("recommendation_date_str"),
            "prev_rating": prev.get("rating") if prev else None,
            "prev_target": _num(prev.get("target_price")) if prev else None,
            "url": last.get("rating_url"),
        })
    firms.sort(key=lambda f: f["date"] or "", reverse=True)
    return {"firms": firms} if firms else {"empty": True}


_VAL_TYPES = ("PE", "PS", "PB")


def _valuation_parse(d: dict | None, fallback: str = "PE") -> dict:
    t = (d or {}).get("trend") or {}
    if not t.get("current_value") and not t.get("historical_items"):
        return {"empty": True}
    hist = t.get("historical_items") or []
    step = max(1, len(hist) // 120)  # ~120 points is plenty for a sparkline
    plate = (d or {}).get("plate_distribution") or {}
    growth = (d or {}).get("profit_growth_rate") or {}
    return {
        "metric": (d or {}).get("valuation_type") or fallback,
        "current": _num(t.get("current_value")),
        "average": _num(t.get("average_value")),
        "low_band": _num(t.get("avg_minus_1_stddev")),
        "high_band": _num(t.get("avg_plus_1_stddev")),
        "percentile": _num(t.get("valuation_percentile")),
        "forward": _num(t.get("forward_value")),
        "history": [{"d": h.get("time_str"), "v": _num(h.get("value")), "sector": _num(h.get("plate_value"))} for h in hist[::step]],
        "sector": plate.get("plate_name"),
        "sector_average": _num(plate.get("plate_average_value")),
        "sector_rank": plate.get("plate_ranking"),
        "sector_count": plate.get("plate_stock_item_count"),
        "growth_verdict": growth.get("conclusion_detailed"),
        "as_of": (d or {}).get("last_update_time_str"),
    }


def _valuation(c: MoomooClient, code: str) -> dict:
    """moomoo's own pick (P/E for steady earners, P/S for thin / uneven profits,
    P/B for banks) at the top level — the panel's default — plus all three in
    `by`, so the user can switch metric without another Check; each also
    carries `long`, its ten-year history (three more calls, no history quota)."""
    (d,) = c.extra("get_valuation_detail", code)
    out = _valuation_parse(d)
    if out.get("empty"):
        return out
    by = {out["metric"]: {k: v for k, v in out.items()}}
    for vt in _VAL_TYPES:
        if vt in by:
            continue
        try:
            (dd,) = c.extra("get_valuation_detail", code, valuation_type=vt)
        except MoomooError:
            continue
        one = _valuation_parse(dd, vt)
        if not one.get("empty"):
            by[vt] = one
    # Ten years of each, beside the past year above (that year's average,
    # band and percentile stay as they were: the bank fair-value lines read
    # them). Weekly points (every 5th trading day), the whole decade's own
    # average / ±1 SD band / percentile, for the Valuation History chart.
    for vt, one in by.items():
        try:
            (dd,) = c.extra("get_valuation_detail", code, valuation_type=vt, interval_type="YEAR_10")
        except MoomooError:
            continue
        one["long"] = _valuation_long(dd)
    out["by"] = by
    return out


def _valuation_long(d: dict | None) -> dict | None:
    t = (d or {}).get("trend") or {}
    hist = t.get("historical_items") or []
    if not hist:
        return None
    pts = hist[::5]
    if pts[-1] is not hist[-1]:
        pts.append(hist[-1])
    r = lambda v: None if v is None else round(v, 3)  # noqa: E731
    return {
        "average": _num(t.get("average_value")),
        "low_band": _num(t.get("avg_minus_1_stddev")),
        "high_band": _num(t.get("avg_plus_1_stddev")),
        "percentile": _num(t.get("valuation_percentile")),
        "history": [{"d": h.get("time_str"), "v": r(_num(h.get("value"))), "sector": r(_num(h.get("plate_value")))} for h in pts],
    }


def _business(c: MoomooClient, code: str) -> dict:
    out: dict[str, Any] = {}
    try:
        (rev,) = c.extra("get_financials_revenue_breakdown", code)
        groups = []
        for g in (rev or {}).get("breakdown_list") or []:
            items = [{"name": i.get("name"), "revenue": _num(i.get("main_oper_income")), "pct": _num(i.get("ratio"))} for i in g.get("item_list") or []]
            if items:
                groups.append({"type": (g.get("type") or "").lower(), "items": items})
        if groups:
            out["revenue"] = {"period": rev.get("period"), "currency": rev.get("currency_code"), "groups": groups}
    except MoomooError as exc:  # an ETF / an unlisted breakdown: show the rest
        log.info("revenue breakdown %s: %s", code, exc)
    try:
        (div,) = c.extra("get_corporate_actions_dividends", code)
        out["dividends"] = [
            {"ex_date": x.get("ex_date"), "pay_date": x.get("dividend_payable_date"), "statement": x.get("statement")}
            for x in ((div or {}).get("dividend_list") or [])[:12]
        ]
    except MoomooError as exc:
        log.info("dividends %s: %s", code, exc)
    try:
        (prof,) = c.extra("get_company_profile", code)
        out["profile"] = [{"name": r["name"], "value": str(r["value"]).strip()} for r in _rows(prof) if str(r.get("value") or "").strip()]
    except MoomooError as exc:
        log.info("profile %s: %s", code, exc)
    return out or {"empty": True}


# ---------------------------------------------------------------- market-wide


def _macro(c: MoomooClient, _code: str) -> dict:
    (fed,) = c.extra("get_fed_watch_target_rate")
    meetings: dict[str, list] = {}
    for r in _rows(fed):
        meetings.setdefault(r["meeting_date"], []).append({"range": r["target_range"], "prob": _num(r.get("probability"))})
    fed_out = [
        {"date": d, "odds": sorted([o for o in odds if (o["prob"] or 0) >= 0.5], key=lambda o: -(o["prob"] or 0))}
        for d, odds in sorted(meetings.items())
    ][:6]
    today = date.today()
    events: list[dict] = []
    page = None
    for _ in range(3):  # 100 a page; two weeks of medium+ US events fit in one or two
        df, page, more = c.extra(
            "get_economic_calendar", today.isoformat(), (today + timedelta(days=14)).isoformat(),
            market_list=[Market.US], count=100, **({"next_page": page} if page else {}),
        )
        events += _rows(df)
        if not more or not page:
            break
    ev = [
        {"title": r["title"], "ts": _num(r.get("timestamp")), "importance": (r.get("star") or "").lower(),
         "previous": _na(r.get("previous")), "consensus": _na(r.get("consensus")), "actual": _na(r.get("actual"))}
        for r in events if (r.get("star") or "").upper() in ("HIGH", "MEDIUM")
    ]
    ev.sort(key=lambda e: e["ts"] or 0)
    return {"fed": fed_out, "events": ev}


def _rank_rows(res: tuple) -> list[dict]:
    """The rank calls answer (all_count, DataFrame) inside their data slot."""
    data = res[0]
    df = data[1] if isinstance(data, tuple) else data
    return _rows(df)


def _lists(c: MoomooClient, _code: str) -> dict:
    out: dict[str, Any] = {}

    def keep(key: str, fn: Callable[[], list[dict]]) -> None:
        try:
            out[key] = fn()
        except MoomooError as exc:  # one list failing (e.g. out of session) keeps the others
            log.info("market list %s: %s", key, exc)
            out[key] = []

    def movers(rows: list[dict], px: str, chg: str, vol: str) -> list[dict]:
        return [
            {"code": r["security"], "name": r.get("name"), "price": _num(r.get(px)), "change": _num(r.get(chg)),
             "turnover": _num(r.get(vol)), "cap": _num(r.get("market_cap"))}
            for r in rows if not str(r["security"]).startswith("US.TEST")
        ]

    # Liquid names only: a $3 stock trading $20k pre-market tops every raw list.
    keep("pre_market", lambda: [m for m in movers(_rank_rows(c.extra("get_us_pre_market_rank", count=60)), "pre_market_price", "pre_market_change_ratio", "pre_market_turnover") if (m["turnover"] or 0) >= 2e6][:15])
    keep("after_hours", lambda: [m for m in movers(_rank_rows(c.extra("get_us_after_hours_rank", count=60)), "after_hours_price", "after_hours_change_ratio", "after_hours_turnover") if (m["turnover"] or 0) >= 2e6][:15])
    for key, sd in (("gainers", RankSortDir.DESCENDING), ("losers", RankSortDir.ASCENDING)):
        keep(key, lambda sd=sd: [m for m in movers(_rank_rows(c.extra("get_top_movers_rank", Market.US, sort_dir=sd, count=80)), "cur_price", "change_ratio", "turnover") if (m["cap"] or 0) >= 1e9 and (m["turnover"] or 0) >= 1e7][:15])
    keep("hot", lambda: [
        {"code": r["security"], "name": r.get("name"), "heat": _num(r.get("average_heat")),
         "news": _na(r.get("news_title")), "news_url": _na(r.get("news_url"))}
        for r in _rank_rows(c.extra("get_hot_list", Market.US, count=15))
    ])

    def sectors() -> list[dict]:
        df, *_ = c.extra("get_heat_map_data", Market.US, count=200, plate_type=HeatMapPlateType.INDUSTRY)
        return [
            {"name": r.get("plate_name"), "change": _num(r.get("change_rate")), "up": r.get("rise_count"), "down": r.get("fall_count"),
             "leader": _na(r.get("leader_stock")), "cap": _num(r.get("market_val"))}
            for r in _rows(df) if (_num(r.get("market_val")) or 0) >= 5e10
        ]
    keep("sectors", sectors)

    def changes() -> list[dict]:
        rows = []
        for ct in (RatingChangeType.UPGRADE, RatingChangeType.DOWNGRADE):
            df, *_ = c.extra("get_rating_change", Market.US, change_type=ct, count=20)
            rows += [
                {"code": r["security"], "name": r.get("name"), "firm": r.get("institution_name"), "type": (r.get("change_type") or "").lower(),
                 "rating": r.get("rating"), "prev_rating": r.get("last_rating"), "target": _num(r.get("target_price")),
                 "prev_target": _num(r.get("last_target_price")), "date": r.get("recommendation_date")}
                for r in _rows(df)
            ]
        rows.sort(key=lambda r: r["date"] or "", reverse=True)
        return rows
    keep("rating_changes", changes)
    return out


FETCHERS: dict[str, Callable[[MoomooClient, str], dict]] = {
    "morningstar": _morningstar,
    "short": _short,
    "flow": _flow,
    "ratings": _ratings,
    "valuation": _valuation,
    "business": _business,
    "macro": _macro,
    "lists": _lists,
}


# ---------------------------------------------------------------- store


def saved(code: str, kinds: tuple[str, ...]) -> dict:
    """{kind: {data, fetched_at}} for what's saved - no moomoo call."""
    with SessionLocal() as s:
        rows = s.execute(select(MarketExtra).where(MarketExtra.code == code, MarketExtra.kind.in_(kinds))).scalars().all()
        return {r.kind: {"data": json.loads(r.payload_json), "fetched_at": r.fetched_at} for r in rows}


def _age_s(fetched_at: str) -> float:
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(fetched_at)).total_seconds()
    except (TypeError, ValueError):
        return float("inf")


def _outdated_shape(kind: str, data: dict) -> bool:
    """A saved copy from before a section learned more (the valuation's
    ten-year `long` history, 2026-11-14) is re-fetched however recent it is."""
    if kind == "valuation" and data and not data.get("empty"):
        return not any((v or {}).get("long") for v in (data.get("by") or {}).values())
    return False


def check(client: MoomooClient, code: str, kinds: tuple[str, ...]) -> dict:
    """Fetch each kind fresh (no DB session open), save, return the saved view
    plus per-kind errors. A kind that fails keeps its last saved answer. A kind
    saved within MIN_REFRESH_S is not re-fetched: it's listed in `_up_to_date`
    with the seconds until it may be (`_next_in`)."""
    got: dict[str, dict] = {}
    errors: dict[str, str] = {}
    have = saved(code, kinds)
    up_to_date: dict[str, int] = {}
    for k in kinds:
        if k in have and not _outdated_shape(k, have[k]["data"]):
            wait = MIN_REFRESH_S.get(k, 0) - _age_s(have[k]["fetched_at"])
            if wait > 0:
                up_to_date[k] = int(wait)
    kinds = tuple(k for k in kinds if k not in up_to_date)
    with _inflight_lock:
        mine = [k for k in kinds if (code, k) not in _inflight]
        _inflight.update((code, k) for k in mine)
    try:
        for kind in mine:
            try:
                got[kind] = FETCHERS[kind](client, code)
            except (MoomooError, KeyError, TypeError, ValueError) as exc:
                log.warning("extras %s %s failed: %s", code, kind, exc)
                errors[kind] = str(exc)[:200]
    finally:
        with _inflight_lock:
            _inflight.difference_update((code, k) for k in mine)
    if got:
        stamp = _now()

        def write() -> None:
            with SessionLocal() as s:
                for kind, data in got.items():
                    row = s.get(MarketExtra, (code, kind))
                    if row is None:
                        row = MarketExtra(code=code, kind=kind)
                        s.add(row)
                    row.payload_json = json.dumps(data, separators=(",", ":"), default=str)
                    row.fetched_at = stamp
                s.commit()

        with_write_retry(write)
    out = saved(code, tuple(have) + kinds) if got or not up_to_date else have
    if errors:
        out["_errors"] = errors
    if up_to_date:
        out["_up_to_date"] = list(up_to_date)
        out["_next_in"] = up_to_date
    return out
