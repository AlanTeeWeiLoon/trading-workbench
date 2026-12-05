"""QMI 7-Step check: the course author's Quality Momentum Investing formula (course
Lesson 7) run against the app's own data.

  Great Business  1 consistent growth   2 positive growth   3 moat
                  4 profitable + efficient                   5 conservative debt
  Great Price     6 price below / near intrinsic value
  Great Entry     7 dip in an uptrend / support of a consolidation / reversal

Data: moomoo's financial statements (income, balance sheet, cash flow and key
metrics, ~10 fiscal years), the ValueSource import (Adam's own fair value and
moat rating, S&P 500), and the cached daily bars. Every check reports PASS /
FAIL / N/A (the rule doesn't apply to this kind of company, per the course) /
NO DATA, with the numbers, so nothing is a black box.

Where the course is a judgement call, the rule here is explicit and agreed
with the user (2026-10-07): "consistent" = up in at least 4 of the last 5
years AND higher than 5 years ago. The technical thresholds (how close to a
moving average counts as a dip, etc.) are this module's and are shown on
every check. Moat outside the S&P 500 is an evidence estimate the user can
override. This is a checklist, not a measured signal: it does not move the
Signal Summary.

Statements change once a quarter, so the parsed years are kept in SQLite
(`qmi_snapshots`) under the Financials refresh rule; results in `qmi_results`.
Network work never runs inside a DB session.
"""
from __future__ import annotations
from .share_class import fold

import json
import logging
import math
import threading
import time
from datetime import date, datetime, timedelta

from ..db.database import SessionLocal, with_write_retry
from ..db.models import QmiOverride, QmiResult, QmiSnapshot
from ..moomoo_client import MoomooClient, MoomooError
from . import buyzone_service, financials_cache

log = logging.getLogger("qmi")

INCOME, BALANCE, CASHFLOW, METRICS = 1, 2, 3, 4
FT_ANNUAL = 7

PASS, FAIL, NA, NODATA = "pass", "fail", "na", "nodata"
MANUAL = "manual"  # the course rule needs data moomoo doesn't have: check it yourself (doesn't block)
OCF_SLACK = 2  # operating cash flow: up in 3 of 5 years (sales / profit: 4 of 5)
RECEIVABLES_DRIFT = 0.20  # receivables ÷ sales may rise up to 20% vs 5 years ago

# Course thresholds (Lesson 4 / 7)
ROE_MIN = 12.0
ROIC_MIN = 12.0
CURRENT_MIN = 1.0
DEBT_EBITDA_MAX = 3.0
DEBT_SERVICE_MAX = 30.0
REIT_GEARING_MAX = 45.0
MARGIN_DRIFT_PP = 2.0  # margins "steady": no more than 2 points lower than 5 years ago
NEAR_VALUE = 1.05  # "below or near" intrinsic value: up to 5% above it
PEG_FAIR, PEG_OK = 1.0, 1.5  # Lesson 5: undervalued < 1; "I would still invest under 1.5"
PSG_FAIR = 0.30
# Step 7 (this module's thresholds, shown on the check)
DIP_BAND = 0.03  # within 3% of the 50 / 150 MA = a dip to MA support
EXTENDED = 0.08  # more than 8% above the 50 MA = the highs of the uptrend
SLOPE_BARS = 20  # MA slope measured over ~a month
CROSS_BARS = 30  # a 50/150 cross this recent counts as a reversal
SUPPORT_BAND = 0.03  # within 3% of the 60-day low = at support of a range
SHARP_DROP = -0.20  # the downtrend exception: down 20%+ in ~3 months …
WEEKLY_SUPPORT = 0.05  # … and within 5% of the long weekly MA
BAR_DAYS = 1400  # daily bars the check reads (= the chart's own range: no extra quota)
LONG_TREND_BARS = 756  # ~3 years: the "rising long-term chart" moat clue

_scan_lock = threading.Lock()
_scan: dict = {"running": False, "done": 0, "total": 0, "current": None, "started_at": None,
               "finished_at": None, "errors": 0}


# ---------------------------------------------------------------- statements

def _f(v) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(x) or math.isinf(x) else x


_FIELDS = {
    INCOME: {
        "revenue": ["Total Revenue as Reported", "Total Operating Revenue", "Total Revenue"],
        "gross_profit": ["Gross Profit"],
        "operating_profit": ["Operating Profit", "Operating Income"],
        "net_income": ["Net Income to Common Stockholders", "Net Profit"],
        "interest_expense": ["Non-Operating Interest Expense", "Interest Expense"],
        "eps_basic": ["Basic EPS"],
        "dps": ["Dividend Per Share"],
    },
    BALANCE: {
        "total_assets": ["Total Assets"],
        "current_assets": ["Total Current Assets"],
        "current_liabilities": ["Total Current Liabilities"],
        "receivables": ["Accounts Receivable", "-Accounts Receivable", "Receivables"],
        "inventory": ["Inventory"],
        "cash": ["Cash and Cash Equivalents & Short-Term Investments", "Cash and Cash Equivalents"],
        "short_debt": ["Short-Term Debt and Capital Lease Obligation", "-Current Debt", "Current Debt"],
        "long_debt": ["Long Term Debt and Capital Lease Obligation", "-Long Term Debt", "Long Term Debt"],
        "equity": ["Stockholders' Equity", "Total Equity"],
    },
    CASHFLOW: {
        "ocf": ["Operating Cash Flow", "Net cash flow from continuing operations"],
        "fcf": ["Free Cash Flow"],
        "capex": ["Net PPE Purchase and Sale"],
        "dna": ["Depreciation & Depletion & Amortization", "Depreciation and Amortization"],
    },
    METRICS: {
        "gross_margin": ["Gross Margin"],
        "operating_margin": ["Operating Margin"],
        "ebitda_margin": ["EBITDA Margin"],
        "roe": ["ROE"],
        "roic": ["ROIC"],
        "roe_5y": ["5-Year ROE Average"],
        "roic_5y": ["5-Years ROIC Average", "5-Year ROIC Average"],
        "current_ratio": ["Current Ratio"],
        "ccc": ["Cash Conversion Cycle (D)"],
        "interest_coverage": ["Interest Coverage"],
        "rev_cagr_3y": ["Revenue CAGR (3Y)"],
        "rev_cagr_5y": ["Revenue CAGR (5Y)"],
        "ni_cagr_3y": ["Net Income CAGR (3Y)"],
        "ni_cagr_5y": ["Net Income CAGR (5Y)"],
    },
}


def _pick(items: dict, names: list[str]) -> float | None:
    for n in names:
        it = items.get(n)
        if it is not None and _f(it.get("data")) is not None:
            return _f(it.get("data"))
    return None


def parse_statements(reports: dict[int, list[dict]]) -> list[dict]:
    """{statement_type: report_list} -> one dict per fiscal year, OLDEST first."""
    years: dict[str, dict] = {}
    for st, reps in reports.items():
        for r in reps or []:
            p = r.get("period_text")
            if not p:
                continue
            items = {(i.get("display_name") or "").strip(): i for i in r.get("item_list", [])}
            row = years.setdefault(p, {"period": p})
            for key, names in _FIELDS[st].items():
                v = _pick(items, names)
                if v is not None:
                    row[key] = v
    return [years[p] for p in sorted(years)]


def fetch_years(client: MoomooClient, code: str) -> tuple[list[dict], bool]:
    """(parsed years, complete). `complete` is False when any call failed, so a
    moomoo hiccup is never saved as "this company has no statements"."""
    reports: dict[int, list[dict]] = {}
    complete = True
    for st in (INCOME, BALANCE, CASHFLOW, METRICS):
        try:
            data = client.financials(code, st, FT_ANNUAL, num=10)
            reports[st] = data.get("report_list", []) if isinstance(data, dict) else []
        except MoomooError as exc:
            log.info("qmi statements %s type %s: %s", code, st, exc)
            reports[st] = []
            complete = False
    return parse_statements(reports), complete


def _store_snapshot(code: str, years: list[dict]) -> str:
    stamp = datetime.now().isoformat(timespec="seconds")

    def go():
        with SessionLocal() as s:
            row = s.get(QmiSnapshot, code) or QmiSnapshot(code=code)
            row.payload = json.dumps(years)
            row.fetched_at = stamp
            s.merge(row)
            s.commit()

    with_write_retry(go)
    return stamp


def load_years(client: MoomooClient, code: str, allow_fetch: bool = True) -> tuple[list[dict], str | None]:
    """Parsed fiscal years from SQLite when fresh (the Financials refresh rule:
    weekly, twice a day in the week after a report), else from moomoo."""
    now = datetime.now()
    with SessionLocal() as s:
        row = s.get(QmiSnapshot, code)
        cached = (json.loads(row.payload), row.fetched_at) if row else None
        last = financials_cache._last_report(s, code, now.date()) if row else None
    if cached:
        years, stamp = cached
        if not allow_fetch or financials_cache.is_fresh(datetime.fromisoformat(stamp), now, last, empty=not years):
            return years, stamp
    if not allow_fetch:
        return [], None
    years, complete = fetch_years(client, code)
    if complete:
        return years, _store_snapshot(code, years)
    if cached:
        return cached  # a failed fetch keeps the copy we have
    return years, None  # not saved: the next check asks moomoo again


# ---------------------------------------------------------------- helpers

def _series(years: list[dict], key: str) -> list[float | None]:
    return [y.get(key) for y in years]


def consistent(values: list[float | None], span: int = 5, slack: int = 1) -> tuple[bool | None, str]:
    """Up in at least `span - slack` of the last `span` years AND above `span`
    years ago (the agreed reading of "consistently increasing": 4 of 5).
    Operating cash flow gets slack 2 (3 of 5): it is lumpier than sales or
    profit (working capital, tax timing) — loosened at the user's request."""
    v = [x for x in values if x is not None]
    if len(v) < span + 1:
        if len(v) >= 4:  # shorter history: same idea over what exists
            span = len(v) - 1
        else:
            return None, "not enough years"
    last = v[-(span + 1):]
    ups = sum(1 for a, b in zip(last, last[1:]) if b > a)
    need = span - slack
    ok = ups >= need and last[-1] > last[0]
    return ok, f"up {ups} of {span} years, {_chg(last[0], last[-1])} over {span}y"


def _chg(a: float | None, b: float | None) -> str:
    if a is None or b is None or a == 0:
        return "n/a"
    pct = (b / a - 1) * 100 if a > 0 else None
    return f"{pct:+.0f}%" if pct is not None else ("now positive" if b > 0 else "still negative")


def _money(v: float | None) -> str:
    if v is None:
        return "—"
    a = abs(v)
    for div, suf in ((1e12, "T"), (1e9, "B"), (1e6, "M")):
        if a >= div:
            return f"{'-' if v < 0 else ''}${a / div:.2f}{suf}"
    return f"{'-' if v < 0 else ''}${a:,.0f}"


def _check(label: str, status: str, value: str, rule: str) -> dict:
    return {"label": label, "status": status, "value": value, "rule": rule}


def _roll(checks: list[dict]) -> str:
    """A step passes when every applicable check passes."""
    st = [c["status"] for c in checks]
    if any(s == FAIL for s in st):
        return FAIL
    if any(s == NODATA for s in st):
        return NODATA
    if st and all(s in (NA, MANUAL) for s in st):
        return MANUAL if MANUAL in st else NA
    return PASS


# ---------------------------------------------------------------- company type

_TYPE_WORDS = [
    ("bank", ("bank",)),
    ("reit", ("reit", "real estate investment")),
    ("insurance", ("insurance", "insurer", "reinsurance")),
    ("financial", ("asset management", "capital markets", "brokerage", "investment banking", "financial exchange")),
    ("property", ("real estate development", "homebuilding", "residential construction", "real estate")),
    ("commodity", ("oil", "gas", "coal", "mining", "metals", "steel", "aluminum", "gold", "silver", "copper",
                   "chemicals", "agricultural", "uranium", "energy")),
    ("utility", ("utilit", "electric", "water")),
]


_SECTOR_TYPE = {"real estate": "reit", "utilities": "utility", "energy": "commodity", "materials": "commodity"}


def classify(industry: str | None, years: list[dict], sector: str | None = None) -> str:
    """The company type that decides which course rules apply. moomoo's
    industry first; the ValueSource (GICS) sector when moomoo has none."""
    ind = (industry or "").lower()
    if not ind and sector:
        t = _SECTOR_TYPE.get(sector.lower())
        if t:
            return t
    for t, words in _TYPE_WORDS:
        if any(w in ind for w in words):
            return t
    last = years[-1] if years else {}
    ni, rg = last.get("net_income"), last.get("revenue")
    prev_rev = years[-2].get("revenue") if len(years) >= 2 else None
    if ni is not None and ni < 0 and rg and prev_rev and prev_rev > 0 and rg / prev_rev - 1 > 0.25:
        return "spec_growth"  # fast sales growth, still losing money
    return "normal"


TYPE_LABEL = {
    "normal": "Operating company", "bank": "Bank", "reit": "REIT", "insurance": "Insurer",
    "financial": "Financial (broker / asset manager)", "property": "Property developer",
    "commodity": "Commodity / energy", "utility": "Utility", "spec_growth": "Speculative growth",
}


# ------------------------------------------------- ValueSource's QRANK ranks
# Adam's course is built on ValueSource's criteria, so a stock opened there
# (the capture extension, valuesource_details) also gets the matching QRANK
# rank as a check in each Great Business step. High passes, Low / Negative
# fails, Medium is a judgement call (MANUAL: shown, doesn't block); for step 2
# only Negative fails, as the rule there is just "growing".

QRANK_STEP = {
    1: ("PREDICTABILITY_RANK", "Predictability"),
    2: ("GROWTH_RANK", "Growth"),
    4: ("PROFITABILITY_RANK", "Profitability"),
    5: ("FINANCIAL_STRENGTH_RANK", "Financial Strength"),
}
_SUB = {
    "REVENUE_RANK": "revenue", "OPERATING_INCOME_RANK": "operating income", "CFO_RANK": "cash flow",
    "ROE_RANK": "ROE", "ROIC_RANK": "ROIC", "GPM_RANK": "gross margin", "OPM_RANK": "operating margin",
    "ESTIMATES_GROWTH_RANK": "estimates", "HISTORICAL_GROWTH_RANK": "history",
    "DEBT_RANK": "debt", "EFFICIENCY_RANK": "efficiency",
}


def _word(v: str | None) -> str:
    return (v or "").replace("_", " ").title()


def qrank_check(step: int, ranks: list[dict] | None) -> dict | None:
    """The QRANK rank check for one step, or None when the stock wasn't captured."""
    if not ranks or step not in QRANK_STEP:
        return None
    key, name = QRANK_STEP[step]
    r = next((x for x in ranks if isinstance(x, dict) and x.get("name") == key), None)
    if r is None or not r.get("value"):
        return None
    v = str(r["value"]).upper()
    if step == 2:
        status = FAIL if v == "NEGATIVE" else PASS if v in ("HIGH", "MEDIUM") else MANUAL
        rule = "ValueSource rank: High / Medium pass, Low is your call, Negative fails"
    else:
        status = PASS if v == "HIGH" else FAIL if v in ("LOW", "NEGATIVE") else MANUAL
        rule = "ValueSource rank: High passes, Medium is your call, Low fails"
    subs = [f"{_SUB.get(d.get('name'), _word(d.get('name')).lower())} {_word(d.get('value'))}"
            for d in r.get("details") or [] if isinstance(d, dict) and d.get("value")]
    value = _word(v) + (f" · {', '.join(subs)}" if subs else "")
    return _check(f"{name} rank (ValueSource)", status, value, rule)


def qrank_moat(ranks: list[dict] | None) -> str | None:
    r = next((x for x in ranks or [] if isinstance(x, dict) and x.get("name") == "MOAT_RANK"), None)
    return str(r["value"]) if r and r.get("value") else None


# ---------------------------------------------------------------- the 7 steps

def step1(years: list[dict], kind: str) -> list[dict]:
    out = []
    ok, txt = consistent(_series(years, "revenue"))
    out.append(_check("Sales revenue rising", NODATA if ok is None else PASS if ok else FAIL, txt,
                      "up in 4 of the last 5 years and above 5 years ago"))
    ok, txt = consistent(_series(years, "net_income"))
    label = "Net income rising"
    if ok is False:  # course: if net income isn't consistent, look at operating income
        ok2, txt2 = consistent(_series(years, "operating_profit"))
        if ok2:
            ok, txt, label = ok2, txt2 + " (operating income, as net income was lumpy)", "Operating income rising"
    out.append(_check(label, NODATA if ok is None else PASS if ok else FAIL, txt, "same rule"))
    if kind in ("bank", "property", "commodity"):
        out.append(_check("Operating cash flow rising", NA, "not expected for this company type",
                          "doesn't apply to banks, property developers, commodity companies"))
    else:
        ok, txt = consistent(_series(years, "ocf"), slack=OCF_SLACK)
        out.append(_check("Operating cash flow rising", NODATA if ok is None else PASS if ok else FAIL, txt,
                          "up in 3 of the last 5 years and above 5 years ago (cash flow is lumpier)"))
    for key, name in (("gross_margin", "Gross margin steady"), ("operating_margin", "Operating margin steady")):
        m = [x for x in _series(years, key) if x is not None]
        if kind == "bank":
            out.append(_check(name, NA, "banks report no gross / operating margin", "—"))
            continue
        if len(m) < 3:
            out.append(_check(name, NODATA, "not enough years", f"no more than {MARGIN_DRIFT_PP:.0f} pts below 5 years ago"))
            continue
        base = m[-6] if len(m) >= 6 else m[0]
        drift = m[-1] - base
        out.append(_check(name, PASS if drift >= -MARGIN_DRIFT_PP else FAIL,
                          f"{m[-1]:.1f}% now vs {base:.1f}% ({drift:+.1f} pts)",
                          f"no more than {MARGIN_DRIFT_PP:.0f} pts below 5 years ago"))
    return out


def step2(years: list[dict], forward: dict | None) -> list[dict]:
    out = []
    fwd = (forward or {}).get("rev_yoy")
    fwd_eps = (forward or {}).get("eps_yoy")
    if fwd is not None or fwd_eps is not None:
        g = fwd if fwd is not None else fwd_eps
        what = "revenue" if fwd is not None else "EPS"
        out.append(_check(f"Next report: consensus {what} growth", PASS if g > 0 else FAIL,
                          f"{g * 100:+.1f}% vs a year ago", "above 0"))
    last = years[-1] if years else {}
    c3 = last.get("rev_cagr_3y")
    n3 = last.get("ni_cagr_3y")
    if c3 is not None:
        out.append(_check("Revenue growth, 3-year rate", PASS if c3 > 0 else FAIL, f"{c3:+.1f}% a year", "above 0"))
    if n3 is not None:
        out.append(_check("Net income growth, 3-year rate", PASS if n3 > 0 else FAIL, f"{n3:+.1f}% a year", "above 0"))
    if not out:
        out.append(_check("Growth rate", NODATA, "no growth data", "above 0"))
    return out


def step3(years: list[dict], oracle_moat: str | None, override: str | None, long_trend: float | None) -> list[dict]:
    if override:
        m = override.lower()
        return [_check("Economic moat (your rating)", PASS if m in ("wide", "narrow") else FAIL, m.title(),
                       "wide or narrow moat")]
    if oracle_moat:
        m = oracle_moat.lower().replace("_moat", "").replace("_", " ").strip()
        return [_check("Economic moat (ValueSource)", PASS if m in ("wide", "narrow") else FAIL, f"{m.title()} Moat",
                       "wide or narrow moat")]
    # Evidence estimate: the measurable signs of a moat the course names
    last = years[-1] if years else {}
    roic5 = last.get("roic_5y") or last.get("roic")
    gm = [x for x in _series(years, "gross_margin") if x is not None]
    steady = len(gm) >= 3 and gm[-1] >= (gm[-6] if len(gm) >= 6 else gm[0]) - MARGIN_DRIFT_PP
    if roic5 is None:
        return [_check("Economic moat (estimate)", NODATA, "no ROIC data", "wide or narrow moat")]
    if roic5 >= 15 and steady and (long_trend is None or long_trend > 0):
        est = "Wide"
    elif roic5 >= 10 and (steady or not gm):
        est = "Narrow"
    else:
        est = "None"
    bits = [f"5-yr ROIC {roic5:.1f}%", f"margins {'steady' if steady else 'slipping' if gm else 'n/a'}"]
    if long_trend is not None:
        bits.append(f"3-yr price {long_trend * 100:+.0f}%")
    return [_check("Economic moat (estimate)", PASS if est != "None" else FAIL, f"{est} · " + ", ".join(bits),
                   "wide or narrow; estimate = ROIC ≥15% + steady margins + rising 3-yr chart (wide), ROIC ≥10% (narrow)")]


def step4(years: list[dict], kind: str) -> list[dict]:
    out = []
    last = years[-1] if years else {}
    roe = last.get("roe_5y") if last.get("roe_5y") is not None else last.get("roe")
    eq = last.get("equity")
    if eq is not None and eq < 0:
        out.append(_check("Return on equity", NA, "negative shareholders' equity (e.g. buybacks)",
                          f"≥ {ROE_MIN:.0f}% (5-yr average)"))
    elif roe is None:
        out.append(_check("Return on equity", NODATA, "—", f"≥ {ROE_MIN:.0f}% (5-yr average)"))
    else:
        out.append(_check("Return on equity", PASS if roe >= ROE_MIN else FAIL, f"{roe:.1f}% (5-yr avg)",
                          f"≥ {ROE_MIN:.0f}%"))
    if kind in ("bank", "insurance", "utility"):
        out.append(_check("Return on invested capital", NA, "doesn't apply to banks, insurers, regulated utilities", "—"))
    else:
        roic = last.get("roic_5y") if last.get("roic_5y") is not None else last.get("roic")
        out.append(_check("Return on invested capital", NODATA if roic is None else PASS if roic >= ROIC_MIN else FAIL,
                          "—" if roic is None else f"{roic:.1f}% (5-yr avg)", f"≥ {ROIC_MIN:.0f}%"))
    rev, rec = _series(years, "revenue"), _series(years, "receivables")
    pairs = [(a, b) for a, b in zip(rev, rec) if a and b]
    if kind in ("bank", "insurance", "financial") or len(pairs) < 3:
        out.append(_check("Sales growing at least as fast as receivables", NA if kind in ("bank", "insurance", "financial") else NODATA,
                          "—" if len(pairs) < 3 else "n/a for financials", "revenue growth ≥ receivables growth (5 yr)"))
    else:
        # Course: receivables must not outgrow sales (its red flag: sales +8.5%,
        # receivables +575%). Read as receivables' SHARE of sales, so a small
        # wobble on a big base isn't a red flag.
        a, b = pairs[-6] if len(pairs) >= 6 else pairs[0], pairs[-1]
        rg, cg = b[0] / a[0] - 1, b[1] / a[1] - 1
        share0, share1 = a[1] / a[0], b[1] / b[0]
        drift = share1 / share0 - 1
        out.append(_check("Sales growing at least as fast as receivables", PASS if drift <= RECEIVABLES_DRIFT else FAIL,
                          f"sales {rg * 100:+.0f}% vs receivables {cg * 100:+.0f}% · receivables {share0 * 100:.0f}% → {share1 * 100:.0f}% of sales",
                          f"receivables' share of sales up no more than {RECEIVABLES_DRIFT * 100:.0f}% (5 yr)"))
    inv, ta = last.get("inventory"), last.get("total_assets")
    ccc = [x for x in _series(years, "ccc") if x is not None]
    if not inv or not ta or inv / ta < 0.02 or len(ccc) < 3:
        out.append(_check("Cash conversion cycle steady or falling", NA, "little physical inventory" if (not inv or not ta or inv / ta < 0.02) else "—",
                          "only for companies with physical inventory"))
    else:
        base = ccc[-6] if len(ccc) >= 6 else ccc[0]
        ok = ccc[-1] <= base + max(5.0, abs(base) * 0.10)
        out.append(_check("Cash conversion cycle steady or falling", PASS if ok else FAIL,
                          f"{ccc[-1]:.0f} days now vs {base:.0f}", "not rising (5 yr)"))
    return out


def step5(years: list[dict], kind: str) -> list[dict]:
    last = years[-1] if years else {}
    if kind in ("property", "commodity"):
        return [_check("Debt ratios", NA, "highly leveraged by nature", "don't apply to property developers / commodity companies")]
    if kind == "bank":
        return [_check("Common Equity Tier 1 ratio", MANUAL, "not in moomoo's data: check the bank's report", "> 10% (and NPL < 5%)")]
    debt = (last.get("short_debt") or 0) + (last.get("long_debt") or 0)
    if kind == "reit":
        ta = last.get("total_assets")
        if not ta:
            return [_check("Gearing", NODATA, "—", f"≤ {REIT_GEARING_MAX:.0f}%")]
        g = debt / ta * 100
        return [_check("Gearing (debt ÷ assets)", PASS if g <= REIT_GEARING_MAX else FAIL, f"{g:.1f}%",
                       f"≤ {REIT_GEARING_MAX:.0f}% (below 40% is safer)")]
    out = []
    cr = last.get("current_ratio")
    if cr is None and last.get("current_assets") and last.get("current_liabilities"):
        cr = last["current_assets"] / last["current_liabilities"]
    out.append(_check("Current ratio", NODATA if cr is None else PASS if cr > CURRENT_MIN else FAIL,
                      "—" if cr is None else f"{cr:.2f}", "> 1 (low can be fine when deferred revenue sits in current liabilities)"))
    ebitda = None
    if last.get("operating_profit") is not None and last.get("dna") is not None:
        ebitda = last["operating_profit"] + last["dna"]
    elif last.get("ebitda_margin") is not None and last.get("revenue"):
        ebitda = last["ebitda_margin"] / 100 * last["revenue"]
    if ebitda is None:
        out.append(_check("Debt to EBITDA", NODATA, "—", f"< {DEBT_EBITDA_MAX:.0f}"))
    elif ebitda <= 0:
        out.append(_check("Debt to EBITDA", FAIL if debt > 0 else PASS, f"EBITDA {_money(ebitda)}", f"< {DEBT_EBITDA_MAX:.0f}"))
    else:
        r = debt / ebitda
        out.append(_check("Debt to EBITDA", PASS if r < DEBT_EBITDA_MAX else FAIL, f"{r:.2f} ({_money(debt)} debt)",
                          f"< {DEBT_EBITDA_MAX:.0f}"))
    ie, ocf = last.get("interest_expense"), last.get("ocf")
    if ocf is None:
        out.append(_check("Debt servicing ratio", NODATA, "—", f"< {DEBT_SERVICE_MAX:.0f}%"))
    elif ocf <= 0:
        out.append(_check("Debt servicing ratio", FAIL, "operating cash flow negative", f"< {DEBT_SERVICE_MAX:.0f}%"))
    else:
        pct = abs(ie or 0) / ocf * 100
        out.append(_check("Debt servicing ratio", PASS if pct < DEBT_SERVICE_MAX else FAIL,
                          f"{pct:.1f}% (interest ÷ operating cash flow)", f"< {DEBT_SERVICE_MAX:.0f}%"))
    return out


def step6(years: list[dict], kind: str, price: float | None, oracle: float | None,
          pe: float | None, shares: float | None) -> tuple[list[dict], dict]:
    """Price vs intrinsic value, by the method the course matches to the company type."""
    val = {"method": None, "value": None, "source": None}
    if not price:
        return [_check("Price vs intrinsic value", NODATA, "no price", "below or near fair value")], val
    if oracle:
        val.update(method="DCF (ValueSource)", value=oracle, source="ValueSource")
        return [_value_check(price, oracle, "ValueSource fair value")], val
    last = years[-1] if years else {}
    if kind in ("bank", "reit") and shares and last.get("equity"):
        bvps = last["equity"] / shares
        if bvps > 0:
            fair_pb = 1.3 if kind == "bank" else 1.2
            iv = fair_pb * bvps
            val.update(method=f"Price to Book (fair {fair_pb}×)", value=iv, source="app")
            return [_check("Price to Book", PASS if price <= iv * NEAR_VALUE else FAIL,
                           f"P/B {price / bvps:.2f} · fair ≈ ${iv:,.2f}",
                           "banks fair at 1.2-1.4× book; REITs ≤ 1.2× NAV")], val
    if kind == "spec_growth" and shares and last.get("revenue"):
        rev_g = None
        if len(years) >= 2 and years[-2].get("revenue"):
            rev_g = (last["revenue"] / years[-2]["revenue"] - 1) * 100
        ps = price * shares / last["revenue"]
        if rev_g and rev_g > 0:
            psg = ps / rev_g
            iv = price * PSG_FAIR / psg
            val.update(method="Price to Sales Growth", value=iv, source="app")
            return [_check("Price to Sales Growth (PSG)", PASS if psg <= PSG_FAIR else FAIL,
                           f"PSG {psg:.2f} (P/S {ps:.1f} ÷ {rev_g:.0f}% growth)", "≤ 0.30 (under 0.20 = undervalued)")], val
    growth = last.get("ni_cagr_5y") if last.get("ni_cagr_5y") is not None else last.get("ni_cagr_3y")
    if pe and pe > 0 and growth and growth > 0:
        peg = pe / growth
        iv = price * PEG_FAIR / peg
        val.update(method="PEG (screen)", value=iv, source="app")
        status = PASS if peg <= PEG_OK else FAIL
        note = "undervalued" if peg <= PEG_FAIR else "acceptable (< 1.5)" if peg <= PEG_OK else "expensive"
        return [_check("PEG ratio (P/E ÷ earnings growth)", status,
                       f"PEG {peg:.2f} ({note}) · P/E {pe:.1f} ÷ {growth:.1f}% growth",
                       "< 1 undervalued, Adam still invests < 1.5")], val
    return [_check("Price vs intrinsic value", NODATA, "no ValueSource value and no positive earnings growth",
                   "below or near fair value")], val


def _value_check(price: float, iv: float, label: str) -> dict:
    gap = (price / iv - 1) * 100
    return _check(f"Price vs {label}", PASS if price <= iv * NEAR_VALUE else FAIL,
                  f"${price:,.2f} vs ${iv:,.2f} ({abs(gap):.1f}% {'below' if gap < 0 else 'above'})",
                  "below, or within 5% above, fair value")


def _sma(xs: list[float], n: int, end: int | None = None) -> float | None:
    end = len(xs) if end is None else end
    if end < n:
        return None
    return sum(xs[end - n:end]) / n


def step7(closes: list[float]) -> tuple[list[dict], str]:
    """Trend state from daily closes with the 50/150/200-day SMAs (Lesson 6/7)."""
    rule = "dip in an uptrend, support of a range, or a 50/150 reversal"
    if len(closes) < 220:
        return [_check("Chart entry", NODATA, f"{len(closes)} daily bars cached (need 220)", rule)], "unknown"
    p = closes[-1]
    s50, s150, s200 = _sma(closes, 50), _sma(closes, 150), _sma(closes, 200)
    s50p, s150p, s200p = (_sma(closes, n, len(closes) - SLOPE_BARS) for n in (50, 150, 200))
    up50, up150, up200 = s50 >= s50p, s150 >= s150p, s200 >= s200p
    uptrend = (s50 > s150 and up150) or (p > s200 and up200)
    downtrend = (s50 < s150 and not up150) or (p < s200 and not up200)
    # a recent 50-over-150 cross with both rising = reversal into a new uptrend
    crossed = False
    for k in range(1, CROSS_BARS + 1):
        a, b = _sma(closes, 50, len(closes) - k), _sma(closes, 150, len(closes) - k)
        if a is not None and b is not None and a <= b:
            crossed = s50 > s150
            break
    ma_txt = f"price {p:,.2f} · 50 MA {s50:,.2f} · 150 MA {s150:,.2f} · 200 MA {s200:,.2f} ({'rising' if up200 else 'falling'})"
    if crossed and up50 and up150:
        return [_check("Reversal into a new uptrend", PASS, "50 MA just crossed above the 150 MA, both rising · " + ma_txt, rule)], "reversal"
    if uptrend:
        near = min(abs(p / s50 - 1), abs(p / s150 - 1))
        if p > s50 * (1 + EXTENDED):
            return [_check("Dip in an uptrend", FAIL, f"{(p / s50 - 1) * 100:.1f}% above the 50 MA: the highs of the uptrend, wait for a dip · " + ma_txt,
                           f"within {DIP_BAND * 100:.0f}% of the 50 or 150 MA (not >{EXTENDED * 100:.0f}% above the 50)")], "uptrend_extended"
        if near <= DIP_BAND or (s150 <= p <= s50):
            return [_check("Dip in an uptrend", PASS, "pulled back to moving-average support · " + ma_txt,
                           f"within {DIP_BAND * 100:.0f}% of the 50 or 150 MA")], "uptrend_dip"
        return [_check("Dip in an uptrend", FAIL, "uptrend, but not at MA support yet · " + ma_txt,
                       f"within {DIP_BAND * 100:.0f}% of the 50 or 150 MA")], "uptrend"
    if downtrend:
        # the exception: a sharp drop landing on long-term (weekly 200 MA) support
        drop = p / max(closes[-63:]) - 1 if len(closes) >= 63 else 0
        weekly = closes[::-5][::-1]  # ~weekly closes
        wn = 200 if len(weekly) >= 200 else 150 if len(weekly) >= 150 else 100
        w200 = _sma(weekly, wn)
        if drop <= SHARP_DROP and w200 and abs(p / w200 - 1) <= WEEKLY_SUPPORT:
            return [_check("Downtrend exception", PASS, f"down {drop * 100:.0f}% in 3 months onto the {wn}-week MA ({w200:,.2f}) · " + ma_txt,
                           "sharp drop to strong weekly / monthly support")], "downtrend_exception"
        return [_check("Not in a downtrend", FAIL, "confirmed downtrend: avoid buying or adding · " + ma_txt, rule)], "downtrend"
    low60 = min(closes[-60:])
    if p <= low60 * (1 + SUPPORT_BAND):
        return [_check("Support of a consolidation", PASS, f"at the 60-day low ({low60:,.2f}) of a sideways range · " + ma_txt,
                       f"within {SUPPORT_BAND * 100:.0f}% of the range low")], "range_support"
    return [_check("Support of a consolidation", FAIL, "sideways, mid-range · " + ma_txt,
                   f"within {SUPPORT_BAND * 100:.0f}% of the range low")], "range"


# ---------------------------------------------------------------- the check

STEP_TITLES = {
    1: "Consistent growth in sales, profit and cash flow",
    2: "Positive growth rate",
    3: "Sustainable competitive advantage (moat)",
    4: "Profitable and operationally efficient",
    5: "Conservative debt",
    6: "Price below or near intrinsic value",
    7: "Dip in an uptrend, support, or reversal",
}
GROUP = {1: "business", 2: "business", 3: "business", 4: "business", 5: "business", 6: "price", 7: "entry"}


def verdict(steps: list[dict]) -> tuple[str, str]:
    by = {s["n"]: s["status"] for s in steps}
    biz = [by[n] for n in range(1, 6)]
    good = all(s in (PASS, NA, MANUAL) for s in biz)
    if not good:
        fails = [n for n in range(1, 6) if by[n] == FAIL]
        if fails:
            return "not_great", f"Not a great business yet (step {', '.join(map(str, fails))})"
        return "incomplete", "Missing data for steps " + ", ".join(str(n) for n in range(1, 6) if by[n] == NODATA)
    if by[6] in (PASS, NA, MANUAL) and by[7] == PASS:
        return "buy_zone", "Buy zone: great business, great price, great entry"
    if by[6] in (PASS, NA, MANUAL):
        return "great_price", "Great business at a great price: wait for the chart entry (step 7)"
    return "watchlist", "Great business: watchlist until the price comes to value (step 6)"


def evaluate(code: str, years: list[dict], kind: str, *, forward=None, oracle=None, oracle_moat=None,
             override=None, price=None, pe=None, shares=None, closes=None, qrank=None) -> dict:
    """Pure: the 7 steps from already-gathered inputs. `qrank` = the captured
    ValueSource ranks (valuesource_details), or None."""
    closes = closes or []
    oracle_moat = qrank_moat(qrank) or oracle_moat  # the captured rank is the fresher read
    long_trend = (closes[-1] / closes[-LONG_TREND_BARS] - 1) if len(closes) >= LONG_TREND_BARS and closes[-LONG_TREND_BARS] else None
    checks = {
        1: step1(years, kind),
        2: step2(years, forward),
        3: step3(years, oracle_moat, override, long_trend),
        4: step4(years, kind),
        5: step5(years, kind),
    }
    for n in QRANK_STEP:
        c = qrank_check(n, qrank)
        if c is not None:
            checks[n].append(c)
    checks[6], val = step6(years, kind, price, oracle, pe, shares)
    checks[7], trend = step7(closes)
    steps = [{"n": n, "title": STEP_TITLES[n], "group": GROUP[n], "status": _roll(checks[n]), "checks": checks[n]}
             for n in range(1, 8)]
    v, headline = verdict(steps)
    return {
        "code": code, "kind": kind, "kind_label": TYPE_LABEL.get(kind, kind), "verdict": v, "headline": headline,
        "steps": steps, "valuation": val, "trend": trend, "price": price, "qrank": bool(qrank),
        "years": [y.get("period") for y in years],
        "series": {k: _series(years, k) for k in ("revenue", "net_income", "ocf")},
    }


def check(client: MoomooClient, code: str, allow_fetch: bool = True, scan: bool = False) -> dict:
    """Gather the inputs (cache-first) and run the 7 steps; stores the result.

    `scan` (the watchlist sweep) touches only what the check itself needs:
    statements (paced, cached weekly). It never downloads price bars, which
    spend moomoo's 300-stock / 30-day history quota, and never starts an
    earnings backfill; step 7 uses whatever bars are already cached."""
    from ..routers.market import _to_quote
    from . import kline_service, valuesource_details, valuation_service
    from .earnings_track import track

    years, fetched = load_years(client, code, allow_fetch=allow_fetch)
    price = pe = shares = None
    try:
        q = _to_quote(code, client.quotes([code]).get(code, {}))
        price, pe = q.last_price, q.pe_ttm
        if q.market_val and q.last_price:
            shares = q.market_val / q.last_price
    except Exception as exc:  # noqa: BLE001
        log.info("qmi quote %s: %s", code, exc)
    industry = None
    try:
        industry = client.owner_industry(code).get("industry")
    except Exception:  # noqa: BLE001
        pass
    forward = None
    try:  # saved estimates only: the check never starts an earnings backfill
        forward = (track(client, code, fetch=False) or {}).get("next")
    except Exception:  # noqa: BLE001
        pass
    with SessionLocal() as s:
        v = valuation_service.get_for_code(s, code)
        ov = s.get(QmiOverride, code)
        qrank = (valuesource_details.get(s, code) or {}).get("ranks") or None
        # The same 1400 days the stock chart already loads (its EMA200 warmup):
        # asking further back would download older history and spend a slot
        # of moomoo's 300-stock / 30-day history quota.
        start = (date.today() - timedelta(days=BAR_DAYS)).isoformat()
        try:
            bars = kline_service.get_candles(client, s, code, start, "K_DAY", cache_only=scan or not allow_fetch)
            bars = kline_service.drop_unsettled(bars)  # a forming bar is not a settled read
            closes = [b.close for b in bars if b.close]
        except Exception as exc:  # noqa: BLE001
            log.info("qmi bars %s: %s", code, exc)
            closes = []
    kind = classify(industry, years, v.sector if v is not None else None)
    res = evaluate(
        code, years, kind, forward=forward,
        oracle=float(v.oracle_value) if v is not None and v.oracle_value else None,
        oracle_moat=(v.moat if v is not None else None), override=(ov.moat if ov else None),
        price=price, pe=pe, shares=shares, closes=closes, qrank=qrank,
    )
    res.update(industry=industry, statements_at=fetched, checked_at=datetime.now().isoformat(timespec="seconds"),
               moat_override=(ov.moat if ov else None))
    _store_result(code, res)
    return res


def _store_result(code: str, res: dict) -> None:
    def go():
        with SessionLocal() as s:
            row = s.get(QmiResult, code) or QmiResult(code=code)
            row.result_json = json.dumps(res)
            row.checked_at = res["checked_at"]
            row.verdict = res["verdict"]
            s.merge(row)
            buyzone_service.log_verdict(s, code, res)  # Buy Zone measurement: a changed verdict is a new call
            s.commit()

    with_write_retry(go)


def set_override(code: str, moat: str | None) -> None:
    def go():
        with SessionLocal() as s:
            row = s.get(QmiOverride, code)
            if moat is None:
                if row:
                    s.delete(row)
            else:
                row = row or QmiOverride(code=code)
                row.moat = moat
                row.updated_at = datetime.now().isoformat(timespec="seconds")
                s.merge(row)
            s.commit()

    with_write_retry(go)


# ---------------------------------------------------------------- the scan

def universe(client: MoomooClient) -> list[str]:
    """Watchlists + positions (paper, and the read-only real account if attached)."""
    codes: list[str] = []
    try:
        for g in client.watchlists() or []:
            codes += [it.get("code") for it in g.get("items", []) if it.get("code")]
    except Exception as exc:  # noqa: BLE001
        log.info("qmi universe watchlists: %s", exc)
    for acct in ("paper", "real"):
        try:
            codes += [p.get("code") for p in client.positions(acct) or [] if p.get("code")]
        except Exception:  # noqa: BLE001
            pass
    return [c for c in dict.fromkeys(codes) if c.startswith("US.")]


def scan_status() -> dict:
    return dict(_scan)


def _scan_progress() -> dict:
    return {"done": _scan.get("done"), "total": _scan.get("total") or None, "note": _scan.get("current")}


from . import activity as _activity  # noqa: E402 - after _scan exists

_activity.probe("qmi-scan", _scan_progress)


def start_scan(client: MoomooClient) -> bool:
    with _scan_lock:
        if _scan["running"]:
            return False
        _scan.update(running=True, done=0, total=0, current=None, errors=0,
                     started_at=datetime.now().isoformat(timespec="seconds"), finished_at=None)

    def run():
        try:
            codes = universe(client)
            _scan["total"] = len(codes)
            for code in codes:
                _scan["current"] = code
                try:
                    check(client, code, allow_fetch=True, scan=True)
                except Exception:  # noqa: BLE001 - one bad ticker must not stop the scan
                    log.exception("qmi scan %s failed", code)
                    _scan["errors"] += 1
                _scan["done"] += 1
        finally:
            _scan.update(running=False, current=None, finished_at=datetime.now().isoformat(timespec="seconds"))

    threading.Thread(target=run, name="qmi-scan", daemon=True).start()
    return True


def stored_result(code: str) -> dict | None:
    """The last saved result for one ticker, without re-checking (no moomoo)."""
    with SessionLocal() as s:
        row = s.get(QmiResult, code)
        return json.loads(row.result_json) if row else None


def stored_results() -> list[dict]:
    with SessionLocal() as s:
        rows = s.query(QmiResult).all()
        return fold([json.loads(r.result_json) for r in rows])
