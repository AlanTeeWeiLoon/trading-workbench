"""Position Analyzer: one read per held stock. Is it trending up or down? Is it
a long-term holding or a speculative one? Hold, sell, add or review, and the
proof for each.

Every suggestion comes from a FIXED RULE whose effect was measured on the
app's own cached history. The numbers shown next to a rule are those
measurements (MEASURED below; re-run scratchpad trendstudy*.py / flowstudy.py
to refresh them). Reads that were tested and showed no edge are labelled
Background and never change the action.

  Type       Long-Term: profitable over the last 4 quarters with a wide moat,
             or a narrow moat and under 50% volatility (the samples the two
             rules were measured on). Index ETFs too.
             Any other ETF (moomoo's basic info says ETF) is Long-Term too,
             unless its name says leveraged / inverse (2x, 3x, Bull, Bear,
             Ultra, Inverse...).
             Speculative: anything else (no moat, losing money, narrow moat but
             volatile, leveraged ETF, no data). The user can override it.
  Trend      daily close vs the 50- and 200-day SMAs and their slopes
             Uptrend / Pullback / Recovering / Downtrend / Sideways
  Action
    SELL     Speculative and the close is below a FALLING 200-day SMA. A risk
             rule: on volatile stocks it cut the typical worst drop, but holding
             through earned more (MEASURED["spec_exit"]). Shown as such.
    WATCH    Speculative and below a falling 50-day: the early warning. The
             exit level (the 200-day) is named.
    REVIEW   Long-Term but revenue (1%+) AND net income (10%+) both fell vs a year ago: the
             reason to own it may be breaking; check before holding on.
    ADD      Long-Term and the Signal Summary verdict is READY on a LONG setup
             (a fresh fill of a strategy with a proven backtest edge).
    HOLD     everything else. A Long-Term stock in a downtrend is a HOLD:
             selling quality on trend breaks lost return (MEASURED["core_hold"]).

Big money: moomoo's daily capital flow (main = super + big orders), 20 days
summed and divided by the 20 days' turnover. MEASURED["flow"] decides whether
it's allowed to move anything; it's evidence either way.

Cache-first: cached daily bars (held codes already counted in the 30-day
history quota get their missing tail fetched once a day), saved financials,
fair values, earnings history, Signal Summary, saved money flow (refreshed once
a day; flow calls don't touch the history quota). The snapshot is saved in
`position_reviews`, one row per (account, code), so the Daily Review and the
push loop read SQLite only.
"""
from __future__ import annotations

import json
import logging
import math
import re
import statistics
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import delete, select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import AppSetting, Candle, PositionReview

log = logging.getLogger("position_analyzer")

OVERRIDE_KEY = "position_analyzer.kind_overrides"
INDEX_ETFS = {"US.SPY", "US.VOO", "US.IVV", "US.VTI", "US.QQQ", "US.QQQM", "US.DIA", "US.IWM", "US.VT", "US.VXUS",
              "US.SCHD", "US.VUG", "US.VIG", "US.RSP", "US.SPLG", "SG.ES3"}
LEVERAGED_ETFS = {"US.TQQQ", "US.SQQQ", "US.SOXL", "US.SOXS", "US.UPRO", "US.SPXL", "US.SPXU", "US.TNA", "US.TZA",
                  "US.LABU", "US.LABD", "US.NVDL", "US.TSLL", "US.CONL", "US.MSTU", "US.FNGU", "US.TECL", "US.YINN"}
# a leveraged / inverse fund names itself: "2x Long NOW", "Bull 3x", "UltraPro Short", "-1x"
LEVERAGED_NAME = re.compile(r"(?<![\w.])-?\d(?:\.\d+)?x\b|\bultra|\bbull\b|\bbear\b|\binverse\b|\bleveraged\b", re.I)
CHEAP = -10.0       # % vs fair value that counts as cheap (same as Watchlist Health)
HIGH_VOL = 0.50     # 1-year annualised volatility that makes a stock "volatile"
FLOW_DAYS = 20
SPARK_BARS = 126  # ~6 months on the card chart
FLOW_REFRESH_S = 20 * 3600
BAR_REFRESH_DAYS = 25  # only refresh bars of codes already inside the 30-day quota window
ACTIONS = ("SELL", "WATCH", "REVIEW", "ADD", "HOLD", "NO_DATA")
ALERT_ACTIONS = ("SELL", "REVIEW", "ADD")

# What the rules are based on. Measured 2026-11-06 on the app's cached daily
# history (QFQ bars, 2016-2026), signals at the close, acted on the next close.
# Survivor bias: only stocks still listed (and cached) are in the sample, which
# flatters "hold" - a stock that went to zero never shows up.
MEASURED = {
    "spec_exit": {
        "sample": "70 volatile stocks (1y volatility > 50%), 2016-2026",
        "rule": "Sell when the close is below a falling 200-day SMA, buy back when it is above a rising one",
        "dd_rule": -60, "dd_hold": -72, "cagr_rule": 23.8, "cagr_hold": 29.9, "exits_per_year": 0.8,
        "text": ("On 70 volatile stocks (2016-2026) this exit cut the typical worst drop from -72% to -60%, "
                 "but holding through earned more (23.8% vs 29.9% a year, median). It is a risk-control "
                 "rule: it limits how much a speculative position can lose, it doesn't add return."),
    },
    "core_hold": {
        "sample": "46 wide-moat stocks, 2016-2026",
        "rule": "Hold through trend breaks vs sell below a falling 50-day and buy back above a rising one",
        "cagr_rule": 11.3, "cagr_hold": 20.0, "hold_won_pct": 85,
        "text": ("On 46 wide-moat stocks (2016-2026), selling on every trend break and buying back later "
                 "earned 11.3% a year vs 20.0% for holding; holding won on 85% of them. Dips in quality "
                 "stocks usually recover, and trend exits sell near the low."),
    },
    "after_break": {
        "text": ("After a quality stock first broke its 50-day, the next 60 days averaged +7.1% "
                 "(wide moat) vs +5.8% on any day: no sign that a break predicts more downside."),
    },
}
# Measured 2026-11-06: 127 stocks x 1 year of daily flow (5,892 readings, every
# 5th day). The 20-day big-money ratio's quintiles were followed by +2.0%,
# +2.6%, +2.2%, +3.2%, +1.4% over the next 20 days (+6.7% .. +10.0% over 60);
# correlation with the next 20 days -0.004. No edge either way, so it's shown
# as proof but never moves an action.
FLOW_MEASURED: dict = {
    "edge": False, "cut": 0.5, "lean": {},
    "text": ("Tested on 127 stocks over the last year (5,892 readings): stocks with the heaviest big-money "
             "buying did no better over the next 20 or 60 days than those with the heaviest selling "
             "(+1.4% vs +2.0% over 20 days). Shown for context; it doesn't change the action."),
}


# ---------------------------------------------------------------- pure reads

def _sma(xs: list[float], n: int, end: int | None = None) -> float | None:
    end = len(xs) if end is None else end
    return sum(xs[end - n:end]) / n if end >= n else None


def _r4(v: float | None) -> float | None:
    return None if v is None else round(v, 4)


def trend_read(closes: list[float], dates: list[str] | None = None) -> dict | None:
    """Trend state from daily closes (oldest first). None under 220 bars.
    `spark`: the last SPARK_BARS closes with both SMAs, for the card's chart."""
    if len(closes) < 220:
        return None
    c = closes[-1]
    s50, s200 = _sma(closes, 50), _sma(closes, 200)
    s50_ago, s200_ago = _sma(closes, 50, len(closes) - 10), _sma(closes, 200, len(closes) - 20)
    s50_up, s200_up = s50 > s50_ago, s200 > s200_ago
    if c > s50 > s200 and s50_up:
        state = "Uptrend"
    elif c < s200 and not s200_up and c < s50:
        state = "Downtrend"  # below a falling 200-day (and the 50-day): the long trend is down
    elif s50 > s200 and c < s50:
        state = "Pullback"
    elif s50 < s200 and c > s50:
        state = "Recovering"
    else:
        state = "Sideways"
    rets = [closes[i] / closes[i - 1] - 1 for i in range(len(closes) - 251, len(closes)) if closes[i - 1]]
    vol = statistics.pstdev(rets) * math.sqrt(252) if len(rets) > 100 else None
    hi = max(closes[-252:])
    return {
        "state": state,
        "direction": "up" if state in ("Uptrend", "Recovering") else "down" if state in ("Downtrend", "Pullback") else "flat",
        "close": c, "sma50": s50, "sma200": s200, "sma50_up": s50_up, "sma200_up": s200_up,
        "exit_hit": c < s200 and not s200_up,
        "warn": c < s50 and not s50_up,
        "vol": vol, "off_high": (c / hi - 1) * 100 if hi else None,
        "ret_3m": (c / closes[-64] - 1) * 100 if len(closes) > 64 and closes[-64] else None,
        "spark": [
            {"d": dates[i] if dates else None, "c": round(closes[i], 4),
             "s50": _r4(_sma(closes, 50, i + 1)), "s200": _r4(_sma(closes, 200, i + 1))}
            for i in range(len(closes) - SPARK_BARS, len(closes))
        ],
    }


def flow_read(days: list[dict], turnover: dict[str, float]) -> dict | None:
    """Big-money read: the last 20 days' main (super + big order) net flow over
    the same days' turnover, and the 60-day version for the bigger picture."""
    rows = [d for d in days if d.get("main") is not None and turnover.get(d["date"])]
    if len(rows) < FLOW_DAYS:
        return None

    def ratio(n: int) -> float | None:
        win = rows[-n:]
        if len(win) < n:
            return None
        tov = sum(turnover[d["date"]] for d in win)
        return sum(d["main"] for d in win) / tov * 100 if tov else None

    r20, r60 = ratio(FLOW_DAYS), ratio(60)
    small20 = None
    win = rows[-FLOW_DAYS:]
    tov = sum(turnover[d["date"]] for d in win)
    if tov and all(d.get("small") is not None for d in win):
        small20 = sum(d["small"] for d in win) / tov * 100
    cut = FLOW_MEASURED.get("cut", 0.3)
    label = "Buying" if r20 >= cut else "Selling" if r20 <= -cut else "Neutral"
    return {"ratio20": r20, "ratio60": r60, "small20": small20, "label": label, "as_of": rows[-1]["date"],
            "main20": sum(d["main"] for d in win)}


def holding_kind(code: str, moat: str | None, ni4: float | None, fcf4: float | None, vol: float | None,
                 override: str | None = None, etf_name: str | None = None) -> tuple[str, list[str]]:
    """("long" | "spec", reasons). `etf_name` = the fund's name when moomoo
    says the code is an ETF."""
    if override in ("long", "spec"):
        return override, ["You set this yourself"]
    if code in INDEX_ETFS:
        return "long", ["Broad index ETF"]
    if code in LEVERAGED_ETFS:
        return "spec", ["Leveraged ETF: decays when held, built for short trades"]
    if etf_name is not None:
        if LEVERAGED_NAME.search(etf_name):
            return "spec", [f"Leveraged / inverse ETF ({etf_name}): decays when held, built for short trades"]
        return "long", [f"ETF ({etf_name}): a basket, so there's no single company's moat or profit to judge"]
    why_not = []
    if moat not in ("WIDE", "NARROW"):
        why_not.append("No moat" if moat == "NO_MOAT" else "No moat rating on file")
    if ni4 is None:
        why_not.append("No profit data on file")
    elif ni4 <= 0:
        why_not.append("Lost money over the last 4 quarters")
    if moat == "NARROW" and vol is not None and vol > HIGH_VOL:
        why_not.append(f"Narrow moat and volatile ({vol * 100:.0f}% a year)")
    if why_not:
        return "spec", why_not
    why = [f"{moat.title()} moat", "Profitable over the last 4 quarters"]
    if fcf4 is not None:
        why.append("Positive free cash flow" if fcf4 > 0 else "Free cash flow negative: heavy spending, watch it")
    if vol is not None and vol > HIGH_VOL:
        why.append(f"Volatile ({vol * 100:.0f}% a year): expect deep dips")
    return "long", why


def _money(v: float | None) -> str:
    if v is None:
        return "-"
    a = abs(v)
    s = f"{a / 1e9:.2f}B" if a >= 1e9 else f"{a / 1e6:.1f}M" if a >= 1e6 else f"{a:,.0f}"
    return ("-" if v < 0 else "+") + "$" + s


def _px(v: float | None) -> str:
    return "-" if v is None else f"${v:,.2f}"


def _ev(group: str, label: str, value: str, lean: str = "neutral", measured: bool = False, note: str = "") -> dict:
    """One proof row. lean: sell | hold | buy | neutral (which way it points)."""
    return {"group": group, "label": label, "value": value, "lean": lean, "measured": measured, "note": note}


def decide(raw: dict) -> dict:
    """The action and every proof row. Pure: `raw` is what gather() collected."""
    code = raw["code"]
    t = raw.get("trend")
    ev: list[dict] = []
    if not t:
        return {"code": code, "action": "NO_DATA", "kind": None, "trend": None,
                "headline": ("No daily chart cached for this stock yet: open its stock page once and the next read will cover it"
                             if not raw.get("bars_as_of") else "Under a year of daily history: too short for a 200-day trend"),
                "evidence": [], "rule": None, "kind_why": []}
    kind, kind_why = holding_kind(code, raw.get("moat"), raw.get("ni4"), raw.get("fcf4"), t.get("vol"),
                                  raw.get("override"), raw.get("etf_name"))

    # --- trend proof
    s50_txt = f"{_px(t['sma50'])} ({'rising' if t['sma50_up'] else 'falling'})"
    s200_txt = f"{_px(t['sma200'])} ({'rising' if t['sma200_up'] else 'falling'})"
    trend_lean = "hold" if t["direction"] == "up" else "sell" if t["exit_hit"] else "neutral"
    # the row a rule acts on carries that rule's measurement: the trend decides a
    # speculative holding (the exit rule), the holding type a long-term one
    ev.append(_ev("Trend", "Trend", t["state"], trend_lean, kind == "spec",
                  f"Close {_px(t['close'])} · 50-day {s50_txt} · 200-day {s200_txt}"))
    if t.get("off_high") is not None:
        ev.append(_ev("Trend", "From 1-year high", f"{t['off_high']:+.1f}%", "neutral"))
    if t.get("vol") is not None:
        ev.append(_ev("Trend", "Volatility", f"{t['vol'] * 100:.0f}% a year", "neutral", False,
                      "Volatile (over 50%): 30-50% drops are normal for it" if t["vol"] > HIGH_VOL else "Calm to moderate (under 50%)"))
    if raw.get("bars_as_of") and (raw.get("today", date.today()) - date.fromisoformat(raw["bars_as_of"])).days > 5:
        ev.append(_ev("Trend", "Price data", f"Last bar {raw['bars_as_of']}", "neutral", False,
                      "Older than 5 days: open the stock page once to refresh its chart"))

    # --- type proof
    ev.append(_ev("Type", "Holding type", "Long-Term" if kind == "long" else "Speculative",
                  "hold" if kind == "long" else "neutral", kind == "long", " · ".join(kind_why)))

    # --- fundamentals
    rev, ni = raw.get("rev_yoy"), raw.get("ni_yoy")
    # shrinking, not flat: revenue down 1%+ AND net income down 10%+ vs a year ago
    broken = rev is not None and ni is not None and rev <= -1 and ni <= -10
    if rev is not None:
        ev.append(_ev("Fundamentals", "Revenue vs a year ago", f"{rev:+.1f}% ({raw.get('fin_period') or 'latest'})",
                      "hold" if rev > 0 else "sell" if broken else "neutral"))
    if ni is not None:
        ev.append(_ev("Fundamentals", "Net income vs a year ago", f"{ni:+.1f}%",
                      "hold" if ni > 0 else "sell" if broken else "neutral"))
    if raw.get("ni4") is not None:
        ev.append(_ev("Fundamentals", "Net income, last 4 quarters", _money(raw["ni4"]),
                      "hold" if raw["ni4"] > 0 else "neutral"))
    if raw.get("fcf4") is not None:
        ev.append(_ev("Fundamentals", "Free cash flow, last 4 quarters", _money(raw["fcf4"]),
                      "hold" if raw["fcf4"] > 0 else "neutral"))
    if raw.get("eps_beat"):
        b, n = raw["eps_beat"]
        ev.append(_ev("Fundamentals", "EPS beat consensus", f"{b} of last {n}",
                      "hold" if b / n >= 0.6 else "neutral", False,
                      "" if raw.get("eps_comparable", True) else "GAAP actual vs adjusted consensus: beats look worse than they were"))

    # --- valuation
    disc = raw.get("discount")
    if disc is not None:
        lean = "buy" if disc <= CHEAP else "neutral"
        ev.append(_ev("Valuation", "Price vs fair value", f"{disc:+.1f}%", lean, False,
                      f"ValueSource fair value {_px(raw.get('fair_value'))}" + (f" · {raw['moat'].replace('_', ' ').title()}" if raw.get("moat") else "")))

    # --- big money
    f = raw.get("flow")
    if f:
        lean = "neutral"
        if FLOW_MEASURED.get("edge"):
            lean = FLOW_MEASURED["lean"].get(f["label"], "neutral")
        ev.append(_ev("Big Money", "Big money, last 20 days", f["label"], lean, bool(FLOW_MEASURED.get("edge")),
                      f"Main orders net {_money(f['main20'])} = {f['ratio20']:+.2f}% of turnover"
                      + (f" · 60 days {f['ratio60']:+.2f}%" if f.get("ratio60") is not None else "")
                      + (f" · retail {f['small20']:+.2f}%" if f.get("small20") is not None else "")
                      + f" · to {f['as_of']}"))
    else:
        ev.append(_ev("Big Money", "Big money", "No flow data", "neutral", False, "moomoo has no capital flow for this code"))

    # --- insight + setups (Signal Summary)
    for rd in raw.get("source_reads") or []:
        lean = ("buy" if rd["tone"] == "pro" else "sell" if rd["tone"] == "con" else "neutral") if rd["measured"] else "neutral"
        ev.append(_ev("Insight", rd["label"], rd["value"], lean, rd["measured"], rd["note"]))
    verdict = raw.get("verdict")
    setup = raw.get("setup")
    if verdict:
        txt = verdict.replace("_", " ").title()
        ev.append(_ev("Setup", "Signal Summary", txt, "buy" if verdict == "READY" and setup and setup.get("direction") == "LONG" else "neutral",
                      verdict == "READY", raw.get("verdict_headline") or ""))
    if raw.get("indicator"):
        ev.append(_ev("Setup", "Indicator Read", raw["indicator"], "neutral", False,
                      "6-indicator vote: no edge on its own when measured, so it's context only"))

    # --- earnings ahead
    nxt = raw.get("next_report")
    if nxt:
        try:
            days = (date.fromisoformat(nxt[:10]) - raw.get("today", date.today())).days
        except ValueError:
            days = None
        if days is not None and 0 <= days <= 21:
            ev.append(_ev("Earnings", "Next earnings", f"in {days} day{'s' if days != 1 else ''} ({nxt[:10]})", "neutral",
                          False, "A report can gap the price past any level"))

    # --- the rule
    exit_lvl = t["sma200"]
    if kind == "spec":
        if t["exit_hit"]:
            action = "SELL"
            headline = f"Closed below its falling 200-day ({_px(exit_lvl)}): the speculative exit rule says sell"
        elif t["warn"]:
            action = "WATCH"
            headline = f"Below a falling 50-day. Exit if it closes below {_px(exit_lvl)} while the 200-day keeps falling"
        else:
            action = "HOLD"
            headline = (f"Trend intact. Exit level: a close below the 200-day ({_px(exit_lvl)}) once it turns down"
                        if t["close"] > exit_lvl else
                        f"Below the 200-day ({_px(exit_lvl)}) but it is still rising: no exit yet")
        rule = {"key": "spec_exit", **MEASURED["spec_exit"]}
    else:
        if broken:
            action = "REVIEW"
            headline = "Revenue and net income both fell vs a year ago: check the long-term reason still holds"
        elif verdict == "READY" and setup and setup.get("direction") == "LONG" and (disc is None or disc <= 0):
            action = "ADD"
            headline = f"{setup.get('strategy')} fired with a proven backtest edge" + (
                f" and it's {disc:+.0f}% vs fair value" if disc is not None else "")
        else:
            action = "HOLD"
            if verdict == "READY" and setup and setup.get("direction") == "LONG":
                headline = (f"{setup.get('strategy')} fired, but it's {disc:+.0f}% above fair value: "
                            "hold what you have, don't add at this price")
            elif t["direction"] == "down":
                headline = f"{t['state']} on the chart, but it's a long-term holding: quality dips usually recover"
            else:
                headline = f"{t['state']} and the business is sound: keep holding"
        rule = {"key": "core_hold", **MEASURED["core_hold"]}
    lean_counts = {k: sum(1 for e in ev if e["lean"] == k) for k in ("sell", "hold", "buy")}
    nxt_days = None
    if nxt:
        try:
            nxt_days = (date.fromisoformat(nxt[:10]) - raw.get("today", date.today())).days
        except ValueError:
            pass
    facts = {k: raw.get(k) for k in ("rev_yoy", "ni_yoy", "ni4", "fcf4", "fin_period", "discount", "fair_value", "moat",
                                     "eps_comparable", "verdict", "verdict_headline", "indicator", "next_report")}
    facts.update(eps_beat=list(raw["eps_beat"]) if raw.get("eps_beat") else None, flow=f, next_days=nxt_days,
                 sources=raw.get("source_reads") or [], setup=setup, broken=broken)
    return {"code": code, "action": action, "kind": kind, "kind_why": kind_why, "trend": t, "headline": headline,
            "facts": facts,
            "exit_level": exit_lvl if kind == "spec" else None, "evidence": ev, "rule": rule, "leans": lean_counts,
            "flow_rule": FLOW_MEASURED}


# ---------------------------------------------------------------- gathering

def _overrides(s) -> dict[str, str]:
    row = s.get(AppSetting, OVERRIDE_KEY)
    try:
        return json.loads(row.value) if row else {}
    except ValueError:
        return {}


def set_override(code: str, kind: str | None) -> dict[str, str]:
    def go():
        with SessionLocal() as s:
            cur = _overrides(s)
            if kind in ("long", "spec"):
                cur[code] = kind
            else:
                cur.pop(code, None)
            row = s.get(AppSetting, OVERRIDE_KEY)
            now = datetime.now(timezone.utc).isoformat()
            if row is None:
                s.add(AppSetting(key=OVERRIDE_KEY, value=json.dumps(cur), updated_at=now))
            else:
                row.value, row.updated_at = json.dumps(cur), now
            s.commit()
            return cur

    return with_write_retry(go)


def _refresh_bars(client, code: str, today: date) -> None:
    """Fetch the missing daily tail, only for a code already synced in the last
    BAR_REFRESH_DAYS (it already counts toward the 30-day quota)."""
    from . import kline_service

    with SessionLocal() as s:
        last = s.execute(select(Candle.synced_at).where(Candle.code == code, Candle.period == "K_DAY")
                         .order_by(Candle.time_key.desc()).limit(1)).scalar()
    if not last:
        return
    try:
        if (datetime.now(timezone.utc) - datetime.fromisoformat(last)).days > BAR_REFRESH_DAYS:
            return
    except ValueError:
        return
    with SessionLocal() as s:
        kline_service.get_candles(client, s, code, (today - timedelta(days=30)).isoformat(), "K_DAY")


def _sum4(rows: list[dict] | None) -> float | None:
    vals = [r.get("value") for r in (rows or [])[-4:] if r.get("value") is not None]
    return sum(vals) if len(vals) == 4 else None


def gather(client, code: str, today: date, overrides: dict[str, str], fetch: bool = True) -> dict:
    from . import financials_cache, kline_service, market_extras, signal_summary, tech_signals, valuation_service
    from .earnings_track import track

    raw: dict = {"code": code, "today": today, "override": overrides.get(code)}
    try:
        sec = client.security_type(code) if client is not None else {}
        if sec.get("type") == "ETF":
            raw["etf_name"] = sec.get("name") or code
    except Exception as exc:  # noqa: BLE001 - unknown type: judged as a stock
        log.info("analyzer sectype %s: %s", code, exc)
    if fetch:
        try:
            _refresh_bars(client, code, today)
        except Exception as exc:  # noqa: BLE001
            log.info("analyzer bars %s: %s", code, exc)
    with SessionLocal() as s:
        rows = kline_service.drop_unsettled(
            kline_service.read_cached(s, code, (today - timedelta(days=460)).isoformat(), "K_DAY"))
        rows = [r for r in rows if r.close]
        closes = [r.close for r in rows]
        dates = [r.time_key[:10] for r in rows]
        turnover = {r.time_key[:10]: r.turnover for r in rows if r.turnover}
        raw["trend"] = trend_read(closes, dates)
        raw["bars_as_of"] = rows[-1].time_key[:10] if rows else None
        v = valuation_service.get_for_code(s, code)
        if v is not None:
            raw["discount"], raw["moat"] = v.discount_pct, v.moat
            raw["fair_value"] = float(v.oracle_value) if v.oracle_value else None
        try:
            t = tech_signals.read(client, s, code)
            raw["indicator"] = t.get("verdict") if t.get("available") else None
        except Exception as exc:  # noqa: BLE001
            log.info("analyzer tech %s: %s", code, exc)
    try:
        fin = financials_cache.get(client, code, "quarter")
        m = fin.get("metrics") or {}
        if m.get("revenue"):
            raw["rev_yoy"], raw["fin_period"] = m["revenue"][-1].get("yoy"), m["revenue"][-1].get("period")
        if m.get("net_income"):
            raw["ni_yoy"] = m["net_income"][-1].get("yoy")
        raw["ni4"], raw["fcf4"] = _sum4(m.get("net_income")), _sum4(m.get("fcf"))
    except Exception as exc:  # noqa: BLE001
        log.info("analyzer financials %s: %s", code, exc)
    try:
        tr = track(client, code, fetch=False)
        st = tr.get("stats") or {}
        eps = st.get("eps") or {}
        if eps.get("n"):
            raw["eps_beat"] = (eps["beat"], eps["n"])
        raw["eps_comparable"] = st.get("eps_comparable", True) is not False
        raw["next_report"] = (tr.get("next") or {}).get("date")
    except Exception as exc:  # noqa: BLE001
        log.info("analyzer earnings %s: %s", code, exc)
    with SessionLocal() as s:
        try:
            ss = signal_summary.build(s, code, next_earnings=raw.get("next_report"), record=False)
            raw["verdict"], raw["verdict_headline"] = ss.verdict, ss.headline
            raw["setup"] = ss.setup.model_dump() if ss.setup else None
            raw["source_reads"] = [r.model_dump() for r in ss.reads if r.key.startswith("source")]
        except Exception as exc:  # noqa: BLE001
            log.info("analyzer summary %s: %s", code, exc)
    # big money: refresh once a day (no history quota), else the saved copy
    saved = market_extras.saved(code, ("flow",)).get("flow")
    stale = not saved or (datetime.now(timezone.utc) - datetime.fromisoformat(saved["fetched_at"])).total_seconds() > FLOW_REFRESH_S
    if fetch and stale and code.startswith("US."):
        try:
            market_extras.check(client, code, ("flow",))
            saved = market_extras.saved(code, ("flow",)).get("flow")
        except Exception as exc:  # noqa: BLE001
            log.info("analyzer flow %s: %s", code, exc)
    if saved and not (saved.get("data") or {}).get("empty"):
        raw["flow"] = flow_read(saved["data"].get("days") or [], turnover)
    return raw


def _to_dict(r: PositionReview) -> dict:
    d = json.loads(r.payload_json)
    d.update(account=r.account, action=r.action, action_since=r.action_since, prev_action=r.prev_action,
             updated_at=r.updated_at)
    return d


def saved_reviews(account: str) -> list[dict]:
    with SessionLocal() as s:
        rows = s.execute(select(PositionReview).where(PositionReview.account == account)).scalars().all()
        return [_to_dict(r) for r in rows]


def run(client, account: str, fetch: bool = True) -> dict:
    """Analyse every open position of one account and save the snapshot.
    Returns {reviews, changed} where changed = codes whose action just moved
    into SELL / REVIEW / ADD."""
    today = date.today()
    positions = [p for p in client.positions(account) if float(p.get("qty") or 0) > 0 and p.get("code")]
    with SessionLocal() as s:
        overrides = _overrides(s)
    out: list[dict] = []
    for p in positions:
        code = p["code"]
        raw: dict = {}
        try:
            raw = gather(client, code, today, overrides, fetch=fetch)
            d = decide(raw)
        except Exception as exc:  # noqa: BLE001 - one bad code must not sink the rest
            log.warning("analyzer %s %s failed: %s", account, code, exc)
            d = {"code": code, "action": "NO_DATA", "headline": f"Couldn't read it: {str(exc)[:120]}", "evidence": []}
        d.update(name=p.get("name"), pl_ratio=p.get("pl_ratio"), price=p.get("current_price"),
                 bars_as_of=raw.get("bars_as_of"))
        out.append(d)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    changed: list[dict] = []

    def write():
        changed.clear()
        with SessionLocal() as s:
            have = {r.code: r for r in s.execute(select(PositionReview).where(PositionReview.account == account)).scalars()}
            live = {d["code"] for d in out}
            for code, r in have.items():
                if code not in live:
                    s.delete(r)  # sold: the review goes with the position
            for d in out:
                r = have.get(d["code"])
                payload = json.dumps({k: v for k, v in d.items() if k != "action"}, default=str)
                if r is None:
                    r = PositionReview(account=account, code=d["code"], action=d["action"], action_since=now,
                                       prev_action=None, payload_json=payload, updated_at=now)
                    s.add(r)
                    if d["action"] in ALERT_ACTIONS:
                        changed.append(d)
                else:
                    if r.action != d["action"]:
                        r.prev_action, r.action, r.action_since = r.action, d["action"], now
                        if d["action"] in ALERT_ACTIONS:
                            changed.append(d)
                    r.payload_json, r.updated_at = payload, now
            s.commit()

    with_write_retry(write)
    return {"reviews": saved_reviews(account), "changed": changed}


# ---------------------------------------------------------------- refresh + notify

import threading  # noqa: E402

_running: set[str] = set()
_run_lock = threading.Lock()
LABEL = {"SELL": "Sell", "WATCH": "Watch", "REVIEW": "Review", "ADD": "Add", "HOLD": "Hold", "NO_DATA": "No Data"}


def is_running(account: str) -> bool:
    return account in _running


def refresh(client, account: str, notify_changes: bool = True) -> dict | None:
    """One guarded run (a second caller while one is going gets None)."""
    from . import activity as A

    with _run_lock:
        if account in _running:
            return None
        _running.add(account)
    try:
        with A.job(f"position-analyzer-{account}", f"Position Analyzer ({account.title()})"):
            res = run(client, account)
        if notify_changes and res["changed"]:
            try:
                notify(account, res["changed"])
            except Exception as exc:  # noqa: BLE001
                log.warning("analyzer push failed: %s", exc)
        return res
    finally:
        with _run_lock:
            _running.discard(account)


def message(account: str, changed: list[dict]) -> dict:
    """The phone notification for actions that just changed. No money amounts:
    the real account's numbers stay private on the lock screen."""
    acct = "Real" if account == "real" else "Paper"
    url = f"/#/account/analyzer/{account}-{changed[0]['code']}" if len(changed) == 1 else f"/#/account/analyzer/{account}-all"
    if len(changed) == 1:
        d = changed[0]
        sym = d["code"].split(".", 1)[-1]
        return {"title": f"{sym} · {LABEL[d['action']]} ({acct})", "body": d.get("headline", "")[:180], "url": url,
                "tag": f"analyzer|{account}|{d['code']}"}
    parts = [f"{LABEL[d['action']]} {d['code'].split('.', 1)[-1]}" for d in changed]
    return {"title": f"Position Analyzer · {len(changed)} changes ({acct})", "body": ", ".join(parts)[:180],
            "url": url, "tag": f"analyzer|{account}"}


def notify(account: str, changed: list[dict]) -> int:
    from ..db.models import PushSubscription
    from . import push_service

    with SessionLocal() as s:
        subs = [{"endpoint": r.endpoint, "keys": json.loads(r.keys_json or "{}"), "kinds": push_service.to_out(r)["kinds"]}
                for r in s.execute(select(PushSubscription)).scalars()]
    subs = [x for x in subs if "position" in x["kinds"]]
    if not subs:
        return 0
    payload = message(account, changed)
    sent = 0
    gone = []
    for sub in subs:
        st = push_service.send(sub, payload)
        sent += 200 <= st < 300
        if st in (404, 410):
            gone.append(sub["endpoint"])
    if gone:
        def drop():
            with SessionLocal() as s:
                s.execute(delete(PushSubscription).where(PushSubscription.endpoint.in_(gone)))
                s.commit()
        with_write_retry(drop)
    return sent
