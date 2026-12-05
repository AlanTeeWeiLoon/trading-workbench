"""Core Assessment score: the stock page's three lenses scored by FIXED RULES
from data the app already has, so the same inputs always give the same score
and every point can be traced to an input ("how this score was built").

Each input maps its value to a sub-score in [-1, +1]. A lens score is
50 + 50 x sum(sub-scores) / max(inputs, MIN_INPUTS) (0-100, 50 = neutral): an
input with no data is left out, a lens with none is "No Data", and a lens with
fewer than MIN_INPUTS inputs is pulled toward neutral so one stat can't decide
it. Each input's `points` is its share, so 50 + sum(points) = the score.

These scores DESCRIBE the stock; they are not measured to predict returns. The
Signal Summary stays the app's measured verdict (see signal-summary rules), and
Claude, when asked, explains this score instead of inventing its own.

`gather` does the I/O (cache-first: cached bars, cached statements, SQLite);
`compute` is pure, for tests.
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime, timedelta

from sqlalchemy import select

from ..db.database import SessionLocal
from ..db.models import NewsItem

log = logging.getLogger("core_score")

LENS_TITLES = {"technicals": "Technicals", "fundamentals": "Fundamentals", "catalysts": "Catalysts"}
NEWS_DAYS = 7
MIN_INPUTS = 3


def _clamp(x: float, lo: float = -1.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, x))


def _sma(xs: list[float], n: int) -> float | None:
    return sum(xs[-n:]) / n if len(xs) >= n else None


def label_for(score: float | None) -> str:
    if score is None:
        return "No Data"
    if score >= 70:
        return "Strong"
    if score >= 58:
        return "Constructive"
    if score > 42:
        return "Neutral"
    if score > 30:
        return "Weak"
    return "Negative"


def stance_for(lenses: list[dict]) -> tuple[str, float | None]:
    scored = [l["score"] for l in lenses if l["score"] is not None]
    if not scored:
        return "Neutral", None
    avg = sum(scored) / len(scored)
    if max(scored) >= 62 and min(scored) <= 38:
        return "Mixed", avg  # lenses pulling hard in opposite directions
    if avg >= 65:
        return "Bullish", avg
    if avg >= 56:
        return "Leaning Bullish", avg
    if avg > 44:
        return "Neutral", avg
    if avg > 35:
        return "Leaning Bearish", avg
    return "Bearish", avg


def _pct(v: float | None, dp: int = 1, sign: bool = True) -> str:
    return "—" if v is None else (f"{v:+.{dp}f}%" if sign else f"{v:.{dp}f}%")


# ---------------------------------------------------------------- the rules

def _technicals(r: dict) -> list[dict]:
    out = []
    t = r.get("tech")
    if t:
        n = max(1, t["checks"])
        out.append({"key": "vote", "label": "Chart Signals vote",
                    "value": f"{t['bulls']} bullish / {t['bears']} bearish of {n}",
                    "sub": _clamp(t["net"] / 4), "rule": "net votes ÷ 4 (±4 = full)"})
    price, s50, s200 = r.get("price"), r.get("sma50"), r.get("sma200")
    if price and s50 and s200:
        if price > s50 > s200:
            sub, v = 1.0, "above the 50- and 200-day, 50 over 200"
        elif price < s50 < s200:
            sub, v = -1.0, "below the 50- and 200-day, 50 under 200"
        elif price > s200:
            sub, v = 0.25, "above the 200-day, not a clean uptrend"
        else:
            sub, v = -0.25, "below the 200-day, not a clean downtrend"
        out.append({"key": "trend", "label": "Trend", "value": v, "sub": sub,
                    "rule": "price vs 50/200-day averages"})
    rsi = r.get("rsi")
    if rsi is not None:
        if rsi >= 70:
            sub, v = 0.0, "overbought — strong but stretched"
        elif rsi >= 55:
            sub, v = 0.5, "firm"
        elif rsi > 45:
            sub, v = 0.0, "neutral"
        elif rsi > 30:
            sub, v = -0.5, "soft"
        else:
            sub, v = 0.0, "oversold — weak but stretched"
        out.append({"key": "rsi", "label": "RSI(14)", "value": f"{rsi:.1f} ({v})", "sub": sub,
                    "rule": "55-70 +½, 30-45 −½, extremes 0"})
    ret = r.get("ret_1m")
    if ret is not None:
        out.append({"key": "mom", "label": "1-month return", "value": _pct(ret), "sub": _clamp(ret / 10),
                    "rule": "±10% = full"})
    v = r.get("verdict")
    if v:
        d = 1 if r.get("setup_dir", "LONG") == "LONG" else -1
        base = {"READY": 1.0, "WAIT": 0.25, "CAUTION": -0.25}.get(v)
        if base is not None:
            side = "long" if d == 1 else "short"
            out.append({"key": "verdict", "label": "Signal Summary", "value": f"{v.replace('_', ' ')} ({side} setup)",
                        "sub": base * d, "rule": "READY +1, WAIT +¼, CAUTION −¼ (flipped for a short)"})
    return out


def _fundamentals(r: dict) -> list[dict]:
    out = []
    if r.get("rev_yoy") is not None:
        out.append({"key": "rev", "label": f"Revenue YoY {r.get('fin_period') or ''}".strip(), "value": _pct(r["rev_yoy"]),
                    "sub": _clamp(r["rev_yoy"] / 20), "rule": "±20% = full"})
    if r.get("ni_yoy") is not None:
        out.append({"key": "ni", "label": "Net income YoY", "value": _pct(r["ni_yoy"]),
                    "sub": _clamp(r["ni_yoy"] / 25), "rule": "±25% = full"})
    if r.get("fcf") is not None:
        pos = r["fcf"] > 0
        out.append({"key": "fcf", "label": "Free cash flow", "value": "positive" if pos else "negative",
                    "sub": 0.5 if pos else -1.0, "rule": "positive +½, negative −1"})
    rb = r.get("rev_beat")
    if rb and rb[1]:
        rate = rb[0] / rb[1]
        out.append({"key": "rev_beats", "label": "Revenue beat record", "value": f"{rb[0]} of {rb[1]} (S&P norm 70%)",
                    "sub": _clamp((rate - 0.70) / 0.30), "rule": "vs the S&P 70% norm"})
    eb = r.get("eps_beat")
    if eb and eb[1] and r.get("eps_comparable", True):
        rate = eb[0] / eb[1]
        out.append({"key": "eps_beats", "label": "EPS beat record", "value": f"{eb[0]} of {eb[1]} (S&P norm 78%)",
                    "sub": _clamp((rate - 0.78) / 0.22), "rule": "vs the S&P 78% norm"})
    price, fv = r.get("price"), r.get("fair_value")
    if price and fv:
        gap = (price / fv - 1) * 100
        out.append({"key": "fv", "label": "Price vs fair value",
                    "value": f"{abs(gap):.1f}% {'below' if gap < 0 else 'above'} (fair value {fv:,.2f})",
                    "sub": _clamp(-gap / 30), "rule": "30% below = full, 30% above = −full"})
    roe = r.get("roe")
    if roe is not None:
        sub = 0.5 if roe >= 20 else 0.25 if roe >= 10 else 0.0 if roe >= 0 else -0.5
        out.append({"key": "roe", "label": "Return on equity", "value": _pct(roe, sign=False), "sub": sub,
                    "rule": "≥20% +½, 10-20% +¼, negative −½"})
    return out


def _catalysts(r: dict) -> list[dict]:
    out = []
    calls = r.get("calls") or []
    if calls:
        w_bull = sum(c["weight"] for c in calls if c["stance"] == "bullish")
        w_bear = sum(c["weight"] for c in calls if c["stance"] == "bearish")
        total = w_bull + w_bear
        bulls = sum(1 for c in calls if c["stance"] == "bullish")
        sub = (w_bull - w_bear) / total * min(1.0, len(calls) / 3) if total else 0.0
        out.append({"key": "calls", "label": "Video-source calls",
                    "value": f"{bulls} bullish / {len(calls) - bulls} bearish",
                    "sub": _clamp(sub), "rule": "proven sources ×2, below-coin-flip ×½; under 3 calls scaled down"})
    news = r.get("news")
    if news and news["n"] >= 3:
        out.append({"key": "news", "label": f"News tone, {NEWS_DAYS} days",
                    "value": f"{news['good']} good / {news['bad']} bad of {news['n']}",
                    "sub": _clamp((news["good"] - news["bad"]) / news["n"] * 2), "rule": "(good − bad) ÷ count, ×2"})
    rev = r.get("eps_rev_30d")
    if rev is not None:
        out.append({"key": "revisions", "label": "EPS estimate, 30-day change", "value": _pct(rev * 100),
                    "sub": _clamp(rev / 0.05), "rule": "±5% = full"})
    up = r.get("up_after")
    if up and up[1] >= 4:
        out.append({"key": "reactions", "label": "Rose the day after reports", "value": f"{up[0]} of {up[1]}",
                    "sub": _clamp((up[0] / up[1] - 0.5) * 2), "rule": "vs a 50% coin flip"})
    return out


def compute(raw: dict, today: date | None = None) -> dict:
    today = today or date.today()
    lenses = []
    for key, fn in (("technicals", _technicals), ("fundamentals", _fundamentals), ("catalysts", _catalysts)):
        inputs = fn(raw)
        if inputs:
            n = max(len(inputs), MIN_INPUTS)
            for i in inputs:
                i["points"] = round(50 * i["sub"] / n, 1)
            score = round(max(0.0, min(100.0, 50 + 50 * sum(i["sub"] for i in inputs) / n)))
        else:
            score = None
        lenses.append({"key": key, "title": LENS_TITLES[key], "score": score, "label": label_for(score),
                       "inputs": inputs, "thin": 0 < len(inputs) < MIN_INPUTS})
    stance, avg = stance_for(lenses)
    watch = []
    if raw.get("next_report"):
        days = (date.fromisoformat(raw["next_report"][:10]) - today).days
        if 0 <= days <= 14:
            watch.append(f"Earnings in {days} day{'s' if days != 1 else ''} ({raw['next_report'][:10]})")
    if raw.get("earnings_loading"):
        watch.append("Earnings history still loading — catalysts will fill in shortly")
    return {
        "code": raw.get("code"),
        "as_of": datetime.now().isoformat(timespec="seconds"),
        "score": None if avg is None else round(avg),
        "stance": stance,
        "lenses": lenses,
        "watch": watch,
    }


# ---------------------------------------------------------------- the data

def _news_tone(code: str, today: date) -> dict | None:
    sym = code.split(".")[-1].upper()
    since = (today - timedelta(days=NEWS_DAYS)).isoformat()
    with SessionLocal() as s:
        rows = s.execute(
            select(NewsItem.tickers_json, NewsItem.sentiment).where(NewsItem.published_sort >= since)
        ).all()
    good = bad = n = 0
    for tk, sent in rows:
        try:
            tags = [str(t).upper() for t in json.loads(tk or "[]")]
        except (ValueError, TypeError):
            continue
        if sym in tags:
            n += 1
            good += sent == "good"
            bad += sent == "bad"
    return {"n": n, "good": good, "bad": bad} if n else None


def gather(client, code: str, today: date | None = None) -> dict:
    """Raw inputs for `compute`. Cache-first: no history quota is spent."""
    from ..routers.market import _to_quote
    from . import financials_cache, kline_service, signal_summary, tech_signals, valuation_service
    from .earnings_track import track

    today = today or date.today()
    r: dict = {"code": code}
    try:
        q = _to_quote(code, client.quotes([code]).get(code, {}))
        r.update(price=q.last_price, roe=q.roe)
    except Exception as exc:  # noqa: BLE001
        log.info("core score quote %s: %s", code, exc)
    with SessionLocal() as s:
        try:
            start = (today - timedelta(days=420)).isoformat()
            rows = kline_service.get_candles(client, s, code, start, "K_DAY", cache_only=True)
            closes = [b.close for b in rows if b.close]
            r["sma50"], r["sma200"] = _sma(closes, 50), _sma(closes, 200)
            if len(closes) > 21 and closes[-22]:
                r["ret_1m"] = (closes[-1] / closes[-22] - 1) * 100
            if not r.get("price") and closes:
                r["price"] = closes[-1]
        except Exception as exc:  # noqa: BLE001
            log.info("core score candles %s: %s", code, exc)
        try:
            t = tech_signals.read(client, s, code)
            if t.get("available"):
                r["tech"] = {"net": t["net"], "bulls": t["bulls"], "bears": t["bears"], "checks": len(t.get("checks") or [])}
                r["rsi"] = t.get("rsi")
        except Exception as exc:  # noqa: BLE001
            log.info("core score tech %s: %s", code, exc)
        try:
            v = valuation_service.get_for_code(s, code)
            if v is not None and v.oracle_value:
                r["fair_value"] = float(v.oracle_value)
        except Exception as exc:  # noqa: BLE001
            log.info("core score valuation %s: %s", code, exc)
    try:
        fin = financials_cache.get(client, code, "quarter")
        m = fin.get("metrics") or {}
        if m.get("revenue"):
            r["rev_yoy"], r["fin_period"] = m["revenue"][-1].get("yoy"), m["revenue"][-1].get("period")
        if m.get("net_income"):
            r["ni_yoy"] = m["net_income"][-1].get("yoy")
        if m.get("fcf"):
            r["fcf"] = m["fcf"][-1].get("value")
    except Exception as exc:  # noqa: BLE001
        log.info("core score financials %s: %s", code, exc)
    try:
        tr = track(client, code, fetch=False)  # saved only: the score never triggers a backfill
        st = tr.get("stats") or {}
        eps, rv = st.get("eps") or {}, st.get("rev") or {}
        if rv.get("n"):
            r["rev_beat"] = (rv["beat"], rv["n"])
        if eps.get("n"):
            r["eps_beat"] = (eps["beat"], eps["n"])
        r["eps_comparable"] = st.get("eps_comparable", True) is not False
        if st.get("reaction_n"):
            r["up_after"] = (st.get("up_after") or 0, st["reaction_n"])
        n = tr.get("next") or {}
        r["next_report"] = n.get("date")
        r["eps_rev_30d"] = n.get("eps_rev_30d")
        # `filling` is also set by a routine re-check; only "loading" with no history yet
        r["earnings_loading"] = bool(tr.get("filling")) and not tr.get("reports")
    except Exception as exc:  # noqa: BLE001
        log.info("core score earnings %s: %s", code, exc)
    with SessionLocal() as s:
        try:
            ss = signal_summary.build(s, code, next_earnings=r.get("next_report"), record=False)
            r["verdict"] = ss.verdict
            r["setup_dir"] = ss.setup.direction if ss.setup else "LONG"
            calls = []
            for rd in ss.reads:
                if not rd.key.startswith("source"):
                    continue
                stance = "bullish" if rd.value.lower().startswith("bullish") else "bearish"
                weight = 2.0 if rd.measured else 0.5 if "below a coin flip" in (rd.note or "") else 1.0
                calls.append({"source": rd.label, "stance": stance, "weight": weight})
            r["calls"] = calls
        except Exception as exc:  # noqa: BLE001
            log.info("core score summary %s: %s", code, exc)
    try:
        r["news"] = _news_tone(code, today)
    except Exception as exc:  # noqa: BLE001
        log.info("core score news %s: %s", code, exc)
    return r


def build(client, code: str) -> dict:
    return compute(gather(client, code))


def prompt_block(score: dict) -> str:
    """The score as text for Claude to explain (it does not re-score)."""
    lines = [f"Overall: {score['score']} - {score['stance']}"]
    for l in score["lenses"]:
        lines.append(f"\n{l['title']}: {l['score'] if l['score'] is not None else 'no data'} ({l['label']})")
        for i in l["inputs"]:
            lines.append(f"  - {i['label']}: {i['value']} -> {i['points']:+.1f} points")
    for w in score.get("watch") or []:
        lines.append(f"Watch: {w}")
    return "\n".join(lines)
