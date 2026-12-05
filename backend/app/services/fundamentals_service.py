"""Shape moomoo's premium fundamentals into the stock page's cards.

Everything here is READ-ONLY market data — financial statements, the earnings
calendar and sell-side consensus. The heavy lifting (and caching) lives in the
client; this module just maps the raw SDK shapes into the small, chart-ready
structures the frontend consumes, and degrades gracefully when a section has no
data (ETFs, thin names) rather than failing the whole page.
"""
from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from ..moomoo_client import MoomooClient, MoomooError

_NY = ZoneInfo("America/New_York")

# statement_type
INCOME, BALANCE, CASHFLOW, METRICS = 1, 2, 3, 4
# financial_type: annual (fiscal-year) vs. consecutive single quarters
FT_ANNUAL, FT_QUARTER = 7, 9

# Curated chart series: canonical key -> (statement_type, SDK display name).
# One value metric per series so the chart keeps a single axis (no dual scales).
_METRIC_FIELDS: dict[str, tuple[int, str]] = {
    "revenue": (INCOME, "Total Revenue as Reported"),
    "gross_profit": (INCOME, "Gross Profit"),
    "net_income": (INCOME, "Net Profit"),
    "eps": (INCOME, "Diluted EPS"),
    "ocf": (CASHFLOW, "Operating Cash Flow"),
    "fcf": (CASHFLOW, "Free Cash Flow"),
}


def _f(v) -> float | None:
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


def _items_by_name(report: dict) -> dict[str, dict]:
    return {i.get("display_name"): i for i in report.get("item_list", [])}


def financial_series(client: MoomooClient, code: str, basis: str) -> dict:
    """Revenue / profit / cash-flow series (with YoY growth) for the chart.

    basis: 'year' -> last ~10 fiscal years · 'quarter' -> last ~12 quarters.
    Periods are returned oldest-first so the bar chart reads left→right in time.
    """
    ft = FT_ANNUAL if basis == "year" else FT_QUARTER
    num = 10 if basis == "year" else 12

    reports_by_type: dict[int, list[dict]] = {}
    currency: str | None = None
    for st in {st for st, _ in _METRIC_FIELDS.values()}:
        try:
            data = client.financials(code, st, ft, num=num)
        except MoomooError:
            reports_by_type[st] = []
            continue
        reps = data.get("report_list", []) if isinstance(data, dict) else []
        reports_by_type[st] = reps
        if reps and not currency:
            currency = reps[0].get("currency_code") or None

    # Income statement is the most complete report, so it defines the period axis.
    base = reports_by_type.get(INCOME, [])
    periods = [r.get("period_text") for r in base][::-1]  # oldest → newest

    metrics: dict[str, list[dict]] = {}
    for key, (st, field) in _METRIC_FIELDS.items():
        by_period = {
            r.get("period_text"): _items_by_name(r).get(field)
            for r in reports_by_type.get(st, [])
        }
        metrics[key] = [
            {
                "period": p,
                "value": _f((by_period.get(p) or {}).get("data")),
                "yoy": _f((by_period.get(p) or {}).get("yoy")),
            }
            for p in periods
        ]

    return drop_bad_periods({"basis": basis, "periods": periods, "currency": currency, "metrics": metrics})


# moomoo occasionally ships a broken report: TSM's 2026/Q3 came in ~3,000x too
# big on every income line (revenue TWD 3,896T after 1.27T the quarter before).
# Real revenue moves step by step - even a young company taking off (ASTS:
# 1.2M -> 14.7M -> 54.3M) grows ~13x a quarter at most - so a quarter 50x away
# from the quarters beside it (both of them; the one it has at either end) is a
# broken report, and that period leaves every series.
_BAD_STEP = 50.0


def _off(v: float, n: float | None) -> bool:
    return bool(n) and n > 0 and (v > n * _BAD_STEP or v < n / _BAD_STEP)


def drop_bad_periods(data: dict) -> dict:
    rev = [(r["period"], r.get("value")) for r in (data.get("metrics") or {}).get("revenue", [])]
    pos = [(p, v) for p, v in rev if v and v > 0]
    bad = set()
    for i, (p, v) in enumerate(pos):
        prev = pos[i - 1][1] if i > 0 else None
        nxt = pos[i + 1][1] if i + 1 < len(pos) else None
        sides = [n for n in (prev, nxt) if n]
        if sides and all(_off(v, n) for n in sides):
            bad.add(p)
    if not bad:
        return data
    return {
        **data,
        "periods": [p for p in data.get("periods", []) if p not in bad],
        "metrics": {k: [r for r in rows if r.get("period") not in bad] for k, rows in data["metrics"].items()},
    }


def _earnings_dates(client: MoomooClient, code: str, today: str) -> tuple[str | None, list[str]]:
    """(next release date, past release dates newest first) from the earnings
    price history. Split on the DATE, not moomoo's is_current flag: the flag
    can sit on the last report while the next one is already listed (MSFT
    showed its 2026-10-28 report as the 'last report', with no actuals)."""
    try:
        recs = client.earnings_history(code)
    except MoomooError:
        return None, []
    dates = {r.get("pub_trading_day_str") for r in recs if r.get("pub_trading_day_str")}
    upcoming = sorted(d for d in dates if d >= today)
    past = sorted((d for d in dates if d < today), reverse=True)
    return (upcoming[0] if upcoming else None, past)


def _beat_row(client: MoomooClient, code: str, day: str) -> dict | None:
    """That day's calendar row for `code` as an EarningsBeat, or None when the
    row is missing or carries no actual yet."""
    for r in client.earnings_calendar_on(day):
        if str(r.get("security")) != code:
            continue
        ea, ep = _f(r.get("eps_actual")), _f(r.get("eps_predict"))
        ra, rp = _f(r.get("revenue_actual")), _f(r.get("revenue_predict"))
        if ea is None and ra is None:
            return None
        return {
            "date": day,
            "period": r.get("period_text") or None,
            "eps_actual": ea,
            "eps_predict": ep,
            "revenue_actual": ra,
            "revenue_predict": rp,
            "eps_beat": (ea > ep) if ea is not None and ep is not None else None,
            "revenue_beat": (ra > rp) if ra is not None and rp is not None else None,
        }
    return None


def earnings_info(client: MoomooClient, code: str, today: str | None = None) -> dict:
    """Next earnings date, last-quarter beat (EPS + revenue actual vs. estimate)
    and sell-side consensus — each section independently optional. `last` is
    the newest past report that has actuals (up to 3 back), so a report whose
    numbers aren't in yet never blanks the card."""
    today = today or datetime.now(_NY).date().isoformat()
    next_date, past = _earnings_dates(client, code, today)
    out: dict = {"code": code, "next_date": next_date, "last": None, "analyst": None}

    for day in past[:3]:
        try:
            out["last"] = _beat_row(client, code, day)
        except MoomooError:
            break
        if out["last"]:
            break

    try:
        c = client.analyst_consensus(code)
        if c:
            out["analyst"] = {
                "target_high": _f(c.get("highest")),
                "target_avg": _f(c.get("average")),
                "target_low": _f(c.get("lowest")),
                "rating": _f(c.get("rating")),
                "total": int(c["total"]) if c.get("total") is not None else None,
                "buy": _f(c.get("buy")),
                "hold": _f(c.get("hold")),
                "sell": _f(c.get("sell")),
            }
    except MoomooError:
        pass

    return out
