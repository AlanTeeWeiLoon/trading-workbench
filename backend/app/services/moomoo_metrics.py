"""moomoo's own figures for the Profile's Key Metrics, for stocks ValueSource
hasn't captured yet (or metrics it lacks).

Keyed by the SAME names ValueSource uses ('Gross Profit Margin', 'Revenue
(TTM)' ...), so the frontend just reads ValueSource first and this second.

Sources, all cheap:
  * key-metrics statement (get_financials_statements type 4): margins, ROA,
    ROIC, current / quick ratio, interest coverage (latest quarter = TTM), and
    the 5-year revenue / FCF CAGR (latest fiscal year). Kept a week.
  * the stored quarterly statements (financials_cache - the Financials chart's
    copy): revenue / net income / FCF TTM, 1-year revenue + EPS growth, and
    P/S, P/FCF, FCF yield against today's market cap.
  * the snapshot: shares outstanding, dividend / share, earnings yield, payout.
  * the balance sheet (latest quarter) + income / cash-flow statements (last 4
    quarters): total debt, cash, equity and EBITDA (operating profit + D&A) ->
    Debt / EBITDA, Debt / Equity, Enterprise Value, Cash & ST investments.
  * cached daily candles only (never fetched - the history quota): 1M / YTD /
    1Y return and 30-day average volume.
Network reads never run inside a DB session (the lock lesson).
"""
from __future__ import annotations

import logging
from datetime import date, timedelta

from ..db.database import SessionLocal
from ..moomoo_client import MoomooClient, MoomooError
from . import financials_cache, kline_service

log = logging.getLogger("moomoo_metrics")

KEY_METRICS = 4
FT_QUARTER, FT_ANNUAL = 9, 7
WEEK = 7 * 86_400.0

# moomoo key-metrics display name -> ValueSource metric name (value is %, unless noted)
_TTM = {
    "Gross Margin": ("Gross Profit Margin", True),
    "Operating Margin": ("Operating Profit Margin (TTM)", True),
    "Net Margin": ("Net Profit Margin (TTM)", True),
    "ROA": ("Return on Assets (TTM)", True),
    "ROIC": ("Return on Invested Capital (TTM)", True),
    "Current Ratio": ("Current Ratio", False),
    "Quick Ratio": ("Quick Ratio", False),
    "Interest Coverage": ("Interest Coverage", False),
}
_ANNUAL = {
    "Revenue CAGR (5Y)": ("5-year Revenue Growth Rate", True),
    "FCF CAGR (5Y)": ("5-year Free Cash Flow Growth Rate", True),
}


def _f(v) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x else None  # NaN -> None


def _key_metrics(client: MoomooClient, code: str, ft: int) -> dict[str, float]:
    def fetch() -> dict[str, float]:
        data = client.financials(code, KEY_METRICS, ft, num=1)
        reps = data.get("report_list", []) if isinstance(data, dict) else []
        if not reps:
            return {}
        out = {}
        for i in reps[0].get("item_list", []):
            v = _f(i.get("data"))
            if v is not None and i.get("display_name"):
                out[str(i["display_name"])] = v
        return out

    try:
        return client._cached(f"keymetrics:{code}:{ft}", WEEK, fetch, persist=True)
    except MoomooError as exc:
        log.info("key metrics %s skipped: %s", code, exc)
        return {}


INCOME, BALANCE, CASHFLOW = 1, 2, 3


def _lines(client: MoomooClient, code: str, statement: int, num: int) -> list[dict[str, float]]:
    """[{display name: value}] per reported quarter, newest first."""
    try:
        data = client.financials(code, statement, FT_QUARTER, num=num)
    except MoomooError as exc:
        log.info("statement %s/%s skipped: %s", code, statement, exc)
        return []
    out = []
    for r in (data.get("report_list", []) if isinstance(data, dict) else [])[:num]:
        row = {}
        for i in r.get("item_list", []):
            v = _f(i.get("data"))
            if v is not None and i.get("display_name"):
                row[str(i["display_name"])] = v
        out.append(row)
    return out


def balance_figures(client: MoomooClient, code: str) -> dict[str, float | None]:
    """Total debt, cash and equity (latest quarter) and EBITDA (last 4 quarters)."""
    bal = _lines(client, code, BALANCE, 1)
    b = bal[0] if bal else {}
    st, lt = b.get("Short-Term Debt and Capital Lease Obligation"), b.get("Long Term Debt and Capital Lease Obligation")
    debt = (st or 0) + (lt or 0) if (st is not None or lt is not None) else None
    inc, cf = _lines(client, code, INCOME, 4), _lines(client, code, CASHFLOW, 4)
    ebitda = None
    if len(inc) == 4 and len(cf) == 4:
        op = [q.get("Operating Profit") for q in inc]
        da = [q.get("Depreciation & Depletion & Amortization") for q in cf]
        if all(v is not None for v in op):
            ebitda = sum(op) + sum(v or 0 for v in da)  # type: ignore[arg-type]
    return {"debt": debt, "cash": b.get("Cash and Cash Equivalents & Short-Term Investments"),
            "equity": b.get("Total Equity"), "ebitda": ebitda}


def _ttm(series: list[dict], back: int = 0) -> float | None:
    """Sum of 4 quarters ending `back` quarters before the newest."""
    vals = [p.get("value") for p in series]
    end = len(vals) - back
    window = vals[max(0, end - 4) : end]
    if len(window) < 4 or any(v is None for v in window):
        return None
    return float(sum(window))


def _put(out: dict, name: str, v: float | None, pct: bool) -> None:
    if v is not None:
        out[name] = {"v": round(v, 4), "pct": pct}


def _returns(code: str) -> dict:
    out: dict = {}
    today = date.today()
    with SessionLocal() as s:
        bars = kline_service.drop_unsettled(
            kline_service.read_cached(s, code, (today - timedelta(days=400)).isoformat())
        )
    closes = [(b.time_key[:10], b.close) for b in bars if b.close]
    if len(closes) < 2:
        return out
    # a stale cache would give a wrong "return": only when the last bar is recent
    if date.fromisoformat(closes[-1][0]) < today - timedelta(days=5):
        return out
    last = closes[-1][1]

    def since(day: date) -> float | None:
        prior = [c for d, c in closes if d <= day.isoformat()]
        return (last / prior[-1] - 1) * 100 if prior else None

    if date.fromisoformat(closes[0][0]) <= today - timedelta(days=30):
        _put(out, "1-month Performance", since(today - timedelta(days=30)), True)
    if date.fromisoformat(closes[0][0]) <= date(today.year - 1, 12, 31):
        _put(out, "Year to Date (YTD) Performance", since(date(today.year - 1, 12, 31)), True)
    if date.fromisoformat(closes[0][0]) <= today - timedelta(days=365):
        _put(out, "1-year Performance", since(today - timedelta(days=365)), True)
    vols = [b.volume for b in bars[-30:] if b.volume]
    if len(vols) >= 20:
        _put(out, "30-Day Average Volume", sum(vols) / len(vols) / 1e6, False)  # millions, like ValueSource
    return out


def get(client: MoomooClient, code: str) -> dict:
    """{metric name: {v, pct}} from moomoo - only what it actually has."""
    out: dict = {}
    try:
        out.update(_returns(code))
    except Exception:  # noqa: BLE001 - one missing part never fails the rest
        log.exception("returns %s", code)

    q: dict = {}
    try:
        q = client.quotes([code]).get(code) or {}
    except MoomooError as exc:
        log.info("quote %s skipped: %s", code, exc)
    if q.get("trust_valid") is True:  # an ETF: no company figures
        return out
    price, eps, mcap = _f(q.get("last_price")), _f(q.get("earning_per_share")), _f(q.get("total_market_val"))
    dps = _f(q.get("dividend_ttm"))
    _put(out, "Shares Outstanding (Diluted Average)", (_f(q.get("outstanding_shares")) or 0) / 1e6 or None, False)
    if dps:
        _put(out, "Dividend Per Share (Current)", dps, False)
        if eps and eps > 0:
            _put(out, "Dividend Payout Ratio", dps / eps * 100, True)
    if price and eps is not None:
        _put(out, "Earnings Yield", eps / price * 100, True)

    for name, (so, pct) in _TTM.items():
        _put(out, so, _key_metrics(client, code, FT_QUARTER).get(name), pct)
    for name, (so, pct) in _ANNUAL.items():
        _put(out, so, _key_metrics(client, code, FT_ANNUAL).get(name), pct)

    try:
        fin = financials_cache.get(client, code, "quarter")
    except MoomooError as exc:
        log.info("financials %s skipped: %s", code, exc)
        fin = {}
    m = fin.get("metrics") or {}
    if (fin.get("currency") or "USD") != "USD":
        return out  # reported in another currency (TSM: TWD) - no $ figures or USD ratios
    rev, rev_prev = _ttm(m.get("revenue", [])), _ttm(m.get("revenue", []), 4)
    ni = _ttm(m.get("net_income", []))
    fcf = _ttm(m.get("fcf", []))
    e, e_prev = _ttm(m.get("eps", [])), _ttm(m.get("eps", []), 4)
    _put(out, "Revenue (TTM)", rev / 1e6 if rev is not None else None, False)
    _put(out, "Net Income (TTM)", ni / 1e6 if ni is not None else None, False)
    _put(out, "Free Cash Flow (TTM)", fcf / 1e6 if fcf is not None else None, False)
    if rev and rev_prev and rev_prev > 0:
        _put(out, "1-year Revenue Growth Rate", (rev / rev_prev - 1) * 100, True)
    if e is not None and e_prev and e_prev > 0:
        _put(out, "1-year EPS Growth Rate", (e / e_prev - 1) * 100, True)
    try:
        bf = balance_figures(client, code)
    except Exception:  # noqa: BLE001 - one missing part never fails the rest
        log.exception("balance %s", code)
        bf = {}
    debt, cash, eq, ebitda = bf.get("debt"), bf.get("cash"), bf.get("equity"), bf.get("ebitda")
    if debt is not None and ebitda and ebitda > 0:
        _put(out, "Total Debt / EBITDA (TTM)", debt / ebitda, False)
    if debt is not None and eq and eq > 0:
        _put(out, "Total Debt / Equity", debt / eq, False)
    if cash is not None:
        _put(out, "Cash, Equivalents & ST Investments (MRQ)", cash / 1e6, False)
    if mcap and debt is not None and cash is not None:
        _put(out, "Enterprise Value", (mcap + debt - cash) / 1e6, False)
    if mcap:
        if rev and rev > 0:
            _put(out, "Price to Sales (PS) Ratio", mcap / rev, False)
        if fcf and fcf > 0:
            _put(out, "Price to Free Cash Flow Ratio (TTM)", mcap / fcf, False)
        if fcf is not None:
            _put(out, "Free Cash Flow Yield (TTM)", fcf / mcap * 100, True)
    return out
