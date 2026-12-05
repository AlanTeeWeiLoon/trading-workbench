"""Stock Activity: everything new about ONE stock, in one feed.

The stock page's 🔔 reads this. It gathers what the app already has saved
about the ticker (no moomoo calls, so no quota and it's instant) from every
module and orders it newest first:

  alert      a price alert of yours fired                 (alert_states)
  insight    a followed source called it                  (source_calls)
  social     a TrendFeed post on it                     (social_posts)
  news       a headline tagged with it                    (news_items)
  order      your order placed / filled / cancelled       (orders, order_plans)
  exit       an app-managed exit fired or was held off    (managed_exits)
  fairvalue  ValueSource's fair value or bucket changed   (stock_valuation_history)
  signal     a setup you track: tracked, traded, result   (trade_chances)
  setup      a strategy setup appeared / resolved         (setup_evidence)
  earnings   it reported (EPS vs estimate, the reaction)  (earnings_results)
  mentor       Mentor opened / closed it                      (trader_trades)
  note       one of your notes mentions it                (notes)
  lens       you asked Lens about it                      (ai_assessments)
  qmi        its QMI verdict was logged                   (qmi_verdict_log)
  mail       a trading email named it                     (mail_briefs)

Each item: {id, kind, at (UTC ISO), title, detail, tone, href}. "Seen" is one
timestamp per ticker in app_settings (`stock_activity_seen`), so the phone and
the PC share what's been read.
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from ..db.models import AppSetting
from . import strategy_toggle

log = logging.getLogger("stock_activity")

SEEN_KEY = "stock_activity_seen"
_NY = ZoneInfo("America/New_York")

KINDS = ["alert", "insight", "social", "news", "order", "exit", "fairvalue", "signal", "setup",
         "earnings", "mentor", "note", "lens", "qmi", "mail"]

STRATEGY = {
    "bullish_force_strike": "Force Strike", "bearish_force_strike": "Bearish Force Strike",
    "bounce_basic": "Bounce Basic", "bounce_aggressive": "Bounce Aggressive", "bfb": "Breakout From Base",
    "breakout_from_base": "Breakout From Base", "thirty_turn": "Thirty Turn", "bounce": "Bounce Strategy",
}
# a fired reminder, in words ("Price ≥ 150.00")
ALERT_WHAT = {
    "PRICE_UP": "Price ≥", "PRICE_DOWN": "Price ≤", "BID_PRICE_UP": "Bid ≥", "ASK_PRICE_DOWN": "Ask ≤",
    "CHANGE_RATE_UP": "Day change ≥", "CHANGE_RATE_DOWN": "Day change ≤",
    "FIVE_MIN_CHANGE_RATE_UP": "5-min change ≥", "FIVE_MIN_CHANGE_RATE_DOWN": "5-min change ≤",
}
PRICE_TYPES = {"PRICE_UP", "PRICE_DOWN", "BID_PRICE_UP", "ASK_PRICE_DOWN"}
BUCKET = {
    "highlyUndervalued": "Highly Undervalued", "undervalued": "Undervalued", "fairlyValued": "Fairly Valued",
    "overvalued": "Overvalued", "highlyOvervalued": "Highly Overvalued",
}


def _utc(s: str | None, ny: bool = False) -> str | None:
    """An ISO UTC stamp from what a table holds: an aware ISO string, a naive
    one (New York for moomoo order times, else UTC), or a bare date."""
    if not s:
        return None
    s = str(s).strip().replace("Z", "+00:00")
    try:
        d = datetime.fromisoformat(s if len(s) > 10 else s + "T12:00:00")
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=_NY if ny else timezone.utc)
    return d.astimezone(timezone.utc).isoformat()


def _rows(session: Session, sql: str, **kw) -> list[dict]:
    return [dict(r._mapping) for r in session.execute(text(sql), kw)]


def _sym(code: str) -> str:
    return code.split(".", 1)[-1]


def _money(v) -> str:
    try:
        return f"{float(v):,.2f}"
    except (TypeError, ValueError):
        return "?"


def feed(session: Session, code: str, days: int = 30) -> list[dict]:
    since_dt = datetime.now(timezone.utc) - timedelta(days=days)
    since = since_dt.isoformat()
    since_day = since[:10]
    sym = _sym(code)
    like = f'%"{sym}"%'
    like_code = f'%"{code}"%'
    out: list[dict] = []

    def add(kind: str, key, at: str | None, title: str, detail: str = "", tone: str = "neutral", href: str | None = None):
        if at and at >= since:
            out.append({"id": f"{kind}:{key}", "kind": kind, "at": at, "title": title, "detail": detail,
                        "tone": tone, "href": href})

    # alerts that fired
    for r in _rows(session, """select key, freq, fired_at, fired_after, reminder_type, value, note from alert_states
                               where code=:c and fired_at is not null""", c=code):
        t, v = (r["reminder_type"] or "").upper(), r["value"]
        what = ALERT_WHAT.get(t)
        if what and v is not None:
            pct = t.endswith(("RATE_UP", "RATE_DOWN"))
            title = f"Alert hit: {what} {v:g}%" if pct else f"Alert hit: {what} {_money(v)}"
        else:
            title = "Price alert fired"
        bits = []
        if r["note"]:
            bits.append(r["note"])
        if r["freq"] == "ONCE":
            bits.append("once-only, now off")
        item_level = v if t in PRICE_TYPES else None
        out_len = len(out)
        add("alert", r["key"], _utc(r["fired_at"]), title, " · ".join(bits), "down" if t.endswith("DOWN") else "up", None)
        if len(out) > out_len and item_level is not None:
            out[-1]["level"] = item_level  # the stock chart draws it on tap

    # trend-line alerts (app-side: services/trendline_alerts.py) that fired
    for r in _rows(session, """select id, label, extra_json from chart_drawings
                               where code=:c and kind='trendline' and extra_json like '%fired_at%'""", c=code):
        try:
            a = (json.loads(r["extra_json"]) or {}).get("alert") or {}
        except ValueError:
            continue
        if not a.get("fired_at"):
            continue
        up = a.get("dir") == "above"
        title = f"Trend line {'broken up' if up else 'broken down'}: price {'≥' if up else '≤'} {_money(a.get('line_at_fire'))}"
        bits = [f"Line: {r['label']}" if r["label"] else "your trend line", "once-only, now off"]
        n = len(out)
        add("alert", f"tl{r['id']}:{a['fired_at']}", _utc(a["fired_at"]), title, " · ".join(bits), "up" if up else "down", None)
        if len(out) > n and a.get("line_at_fire") is not None:
            out[-1]["level"] = a["line_at_fire"]

    # EMA / SMA alerts (app-side: services/ma_alerts.py) that fired
    for r in _rows(session, """select id, kind, period, dir, fired_at, fired_price, line_at_fire from ma_alerts
                               where code=:c and fired_at is not null""", c=code):
        up = r["dir"] == "above"
        line = f"{r['period']} {(r['kind'] or '').upper()}"
        title = f"Crossed {'above' if up else 'below'} the {line}: price {'≥' if up else '≤'} {_money(r['line_at_fire'])}"
        n = len(out)
        add("alert", f"ma{r['id']}:{r['fired_at']}", _utc(r["fired_at"]), title,
            f"Line: {line} · once-only, now off", "up" if up else "down", None)
        if len(out) > n and r["line_at_fire"] is not None:
            out[-1]["level"] = r["line_at_fire"]

    # followed sources' calls (videos, Mentor, TrendFeed all log here)
    for r in _rows(session, """select id, source, url, call_date, stance, note, created_at from source_calls
                               where code=:c and created_at >= :s""", c=code, s=since):
        stance = (r["stance"] or "").lower()
        tone = "up" if stance == "bullish" else "down" if stance == "bearish" else "neutral"
        n = len(out)
        add("insight", r["id"], _utc(r["created_at"]), f"{r['source']}: {stance.title() or 'Mentioned'}",
            (r["note"] or "")[:180], tone, "#/insight")
        if len(out) > n and r["call_date"]:
            out[-1]["date"] = str(r["call_date"])[:10]  # the video's day, not when it was saved

    # TrendFeed posts naming it (their source_calls row covers scored ones; this adds the read)
    for r in _rows(session, """select code as pid, posted_at, category, summary, plans_json from social_posts
                               where plans_json like :l and posted_at >= :s""", l=like_code, s=since):
        add("social", r["pid"], _utc(r["posted_at"]), f"TrendFeed · {(r['category'] or 'post').title()}",
            (r["summary"] or "")[:180], "neutral", "#/insight/trendfeed")

    # news
    for r in _rows(session, """select id, published_sort, source, title, link, sentiment from news_items
                               where tickers_json like :l and published_sort >= :d""", l=like, d=since_day):
        tone = {"good": "up", "bad": "down"}.get(r["sentiment"] or "", "neutral")
        add("news", r["id"], _utc(r["published_sort"]), r["title"] or "Headline", r["source"] or "", tone, r["link"])

    # your orders (times are New York)
    plans = {r["order_id"]: r for r in _rows(session, "select order_id, source, strategy_id, stop, target from order_plans where code=:c", c=code)}
    for r in _rows(session, """select order_id, account, trd_side, order_type, order_status, qty, price, dealt_qty,
                               dealt_avg_price, create_time, updated_time from orders where code=:c""", c=code):
        at = _utc(r["updated_time"] or r["create_time"], ny=True)
        side = "Buy" if str(r["trd_side"]).startswith("BUY") else "Sell"
        st = str(r["order_status"] or "")
        dealt = float(r["dealt_qty"] or 0)
        acct = "Real" if r["account"] == "real" else "Paper"
        if dealt > 0:
            title = f"{side} filled · {int(dealt)} @ {_money(r['dealt_avg_price'])}"
            tone = "up" if side == "Buy" else "down"
        elif "CANCEL" in st:
            title, tone = f"{side} order cancelled · {int(r['qty'] or 0)}", "neutral"
        elif "FAIL" in st or "DISABLED" in st:
            title, tone = f"{side} order failed · {int(r['qty'] or 0)}", "warn"
        else:
            px = "at market" if r["order_type"] == "MARKET" else f"@ {_money(r['price'])}"
            title, tone = f"{side} order working · {int(r['qty'] or 0)} {px}", "neutral"
        p = plans.get(str(r["order_id"]))
        detail = acct
        if p and p.get("strategy_id"):
            detail += f" · {STRATEGY.get(p['strategy_id'], p['strategy_id'])}"
        if p and (p.get("stop") or p.get("target")):
            detail += f" · SL {_money(p['stop'])} TP {_money(p['target'])}"
        add("order", r["order_id"], at, title, detail, tone, "#/account")

    # app-managed exits
    for r in _rows(session, """select id, status, fired_reason, fired_at, fired_price, last_error, updated_at, stop, target
                               from managed_exits where code=:c""", c=code):
        if r["status"] == "fired":
            add("exit", r["id"], _utc(r["fired_at"]), f"Managed exit: {r['fired_reason'] or 'fired'}",
                f"Sold at market ~{_money(r['fired_price'])}", "warn", "#/account")
        elif r["status"] == "error" and r["last_error"]:
            add("exit", r["id"], _utc(r["updated_at"]), "Managed exit needs attention", r["last_error"][:180], "warn", "#/account")

    # fair value: only when the value or its bucket changed
    hist = _rows(session, """select imported_at, price, oracle_value, discount_pct, bucket from stock_valuation_history
                             where code=:c order by imported_at""", c=code)
    for prev, cur in zip(hist, hist[1:]):
        changed_v = prev["oracle_value"] != cur["oracle_value"]
        changed_b = prev["bucket"] != cur["bucket"]
        if not (changed_v or changed_b):
            continue
        bits = []
        if changed_v:
            bits.append(f"{_money(prev['oracle_value'])} → {_money(cur['oracle_value'])}")
        if changed_b:
            bits.append(f"{BUCKET.get(prev['bucket'], prev['bucket'] or '?')} → {BUCKET.get(cur['bucket'], cur['bucket'] or '?')}")
        up = (cur["oracle_value"] or 0) > (prev["oracle_value"] or 0) if changed_v else (cur["discount_pct"] or 0) < (prev["discount_pct"] or 0)
        add("fairvalue", cur["imported_at"], _utc(cur["imported_at"]), "Fair value updated",
            " · ".join(bits) + f" · now {cur['discount_pct']:+.1f}% vs price" if cur["discount_pct"] is not None else " · ".join(bits),
            "up" if up else "down", "#/valuation")

    # tracked setups (Signals) — a switched-off Bounce variant is left out
    bounce_on = strategy_toggle.active_bounce(session)
    for r in _rows(session, """select id, strategy_id, timeframe, status, created_at, updated_at, outcome, result,
                               result_r, result_date, dismissed from trade_chances where code=:c""", c=code):
        if not strategy_toggle.is_on(r["strategy_id"], active=bounce_on):
            continue  # switched off in Preferences → Strategies
        name = f"{STRATEGY.get(r['strategy_id'], r['strategy_id'])} · {'Daily' if r['timeframe'] == 'DAY' else 'Weekly'}"
        href = f"#/signals/{code}/{r['strategy_id']}-{r['timeframe']}"  # opens on this setup
        add("signal", f"{r['id']}:new", _utc(r["created_at"]), f"Tracking {name}", f"Stage {r['status']}", "neutral", href)
        if r["result"]:
            rr = f" ({r['result_r']:+.2f}R)" if r["result_r"] is not None else ""
            add("signal", f"{r['id']}:res", _utc(r["result_date"] or r["updated_at"]), f"{name}: {r['result']}{rr}", "",
                "up" if (r["result_r"] or 0) > 0 else "down", href)
        elif r["outcome"] == "traded" and r["updated_at"] != r["created_at"]:
            add("signal", f"{r['id']}:trd", _utc(r["updated_at"]), f"{name}: traded", "", "neutral", href)

    # strategy setups the scanner saw
    for r in _rows(session, """select id, strategy_id, timeframe, direction, first_seen, stage_seen, entry, stop, target,
                               status, result, result_r, result_date from setup_evidence where code=:c""", c=code):
        if not strategy_toggle.is_on(r["strategy_id"], active=bounce_on):
            continue
        name = f"{STRATEGY.get(r['strategy_id'], r['strategy_id'])} · {'Daily' if r['timeframe'] == 'DAY' else 'Weekly'}"
        href = f"#/signals/{code}/{r['strategy_id']}-{r['timeframe']}"  # opens on this setup
        lv = f"Entry {_money(r['entry'])} · SL {_money(r['stop'])} · TP {_money(r['target'])}" if r["entry"] else ""
        add("setup", f"{r['id']}:seen", _utc(r["first_seen"]), f"Setup: {name} ({(r['stage_seen'] or '').title()})", lv,
            "up" if r["direction"] != "short" else "down", href)
        if r["result"]:
            rr = f" ({r['result_r']:+.2f}R)" if r["result_r"] is not None else ""
            add("setup", f"{r['id']}:res", _utc(r["result_date"]), f"Setup {r['result']}: {name}{rr}", "",
                "up" if (r["result_r"] or 0) > 0 else "down", href)

    # earnings reports
    for r in _rows(session, """select id, report_date, period, eps_actual, eps_est, reaction_pct from earnings_results
                               where code=:c and report_date >= :d""", c=code, d=since_day):
        beat = r["eps_actual"] is not None and r["eps_est"] is not None and r["eps_actual"] >= r["eps_est"]
        react = f" · reaction {r['reaction_pct'] * 100:+.1f}%" if r["reaction_pct"] is not None else ""
        add("earnings", r["id"], _utc(r["report_date"]), f"Reported {r['period'] or ''}".strip(),
            f"EPS {r['eps_actual']} vs est {r['eps_est']}{react}", "up" if beat else "down", f"#/earnings/{code}")

    # Mentor's trades
    for r in _rows(session, """select id, entry_date, entry_price, qty, exit_date, exit_price, status, pnl from trader_trades
                               where code=:c and trader='mentor'""", c=code):
        add("mentor", f"{r['id']}:in", _utc(r["entry_date"]), f"Mentor bought {r['qty'] or ''} @ {_money(r['entry_price'])}".replace("  ", " "),
            "", "up", "#/insight/mentor")
        if r["exit_date"]:
            add("mentor", f"{r['id']}:out", _utc(r["exit_date"]), f"Mentor sold @ {_money(r['exit_price'])}",
                f"{r['status'] or ''}".title(), "up" if r["status"] == "win" else "down", "#/insight/mentor")

    # your notes
    for r in _rows(session, "select id, updated_at, title, body from notes where tickers_json like :l", l=like):
        add("note", r["id"], _utc(r["updated_at"]), f"Note: {r['title'] or 'Untitled'}", (r["body"] or "")[:160], "neutral", "#/notes")

    # Lens answers
    for r in _rows(session, "select id, question, finished_at, status from ai_assessments where code=:c and removed=0", c=code):
        add("lens", r["id"], _utc(r["finished_at"]), "You asked Lens", (r["question"] or "")[:160], "neutral", None)

    # QMI verdicts
    for r in _rows(session, "select id, verdict, logged_on, price from qmi_verdict_log where code=:c", c=code):
        v = (r["verdict"] or "").replace("_", " ")
        add("qmi", r["id"], _utc(r["logged_on"]), f"QMI verdict: {v.title()}", f"at {_money(r['price'])}",
            "up" if "great" in v and "not" not in v else "neutral", "#/qmi")

    # trading emails
    for r in _rows(session, "select id, received_at, subject, headline from mail_briefs where tickers_json like :l", l=like_code):
        add("mail", r["id"], _utc(r["received_at"]), r["headline"] or r["subject"] or "Email", r["subject"] or "", "neutral", "#/mail")

    out.sort(key=lambda x: x["at"], reverse=True)
    return out


UPCOMING_DAYS = 60


def _mdy(v) -> str | None:
    """'11/12/2026' or '11/12/2026 00:00:00' or '2026-11-12' -> '2026-11-12'."""
    t = str(v or "").strip()[:10]
    if len(t) == 10 and t[2] == "/" and t[5] == "/":
        return f"{t[6:10]}-{t[0:2]}-{t[3:5]}"
    return t if len(t) == 10 and t[4] == "-" else None


def upcoming(session: Session, code: str, today: date | None = None) -> list[dict]:
    """What's coming up for this stock in the next 60 days: its next earnings
    report and its next ex-dividend date. Saved data only (the earnings record,
    the Business & Dividends check, ValueSource's capture)."""
    today = today or date.today()
    lo, hi = today.isoformat(), (today + timedelta(days=UPCOMING_DAYS)).isoformat()
    out: list[dict] = []
    try:
        from .earnings_track import track

        nxt = track(None, code, fetch=False).get("next") or {}
        d = (nxt.get("date") or "")[:10]
        if lo <= d <= hi:
            bits = [nxt.get("period") or ""]
            if nxt.get("eps_est") is not None:
                bits.append(f"EPS est {nxt['eps_est']:.2f}")
            out.append({"kind": "earnings", "date": d, "title": "Earnings report", "detail": " · ".join(b for b in bits if b)})
    except Exception as exc:  # noqa: BLE001 - no record: nothing to show
        log.info("upcoming earnings %s: %s", code, exc)
    divs: dict[str, str] = {}
    for r in _rows(session, "select payload_json from market_extras where code = :c and kind = 'business'", c=code):
        try:
            data = json.loads(r["payload_json"] or "{}")
        except ValueError:
            continue
        for dv in (data.get("data") or data).get("dividends") or []:
            ex = _mdy(dv.get("ex_date"))
            if ex and lo <= ex <= hi:
                pay = _mdy(dv.get("pay_date"))
                what = str(dv.get("statement") or "").replace("Cash Dividend:", "").strip()
                divs[ex] = " · ".join(x for x in (what, f"paid {pay}" if pay else "") if x)
    for r in _rows(session, "select data_json from valuesource_details where symbol = :s", s=_sym(code)):
        try:
            m = (json.loads(r["data_json"] or "{}").get("metrics") or {})
        except ValueError:
            continue
        ex = _mdy((m.get("Ex-Dividend Date") or {}).get("v"))
        if ex and lo <= ex <= hi and ex not in divs:
            pay = _mdy((m.get("Dividend Pay Date") or {}).get("v"))
            divs[ex] = f"paid {pay}" if pay else ""
    for ex, detail in divs.items():
        out.append({"kind": "dividend", "date": ex, "title": "Ex-dividend", "detail": detail})
    return sorted(out, key=lambda x: x["date"])


def batch(session: Session, codes: list[str], days: int = 7, kinds: list[str] | None = None, limit: int = 60) -> dict:
    """The feed across many tickers (the Dashboard's What's New, the
    Watchlist's unread dots, the activity reminder): every code's items
    merged newest first, tagged with their code, plus an unread count per
    code (items after that code's "seen" mark). Saved data only."""
    want = set(kinds or KINDS)
    seen = seen_map(session)
    merged: list[dict] = []
    unread: dict[str, int] = {}
    for code in dict.fromkeys(codes):
        items = [i for i in feed(session, code, days) if i["kind"] in want]
        mark = seen.get(code)
        n = 0
        for i in items:
            i["code"] = code
            i["unread"] = mark is None or i["at"] > mark
            n += i["unread"]
        if n:
            unread[code] = n
        merged += items
    merged.sort(key=lambda x: x["at"], reverse=True)
    return {"days": days, "unread": unread, "total": len(merged), "items": merged[:limit]}


def mark_seen_many(session: Session, codes: list[str]) -> str:
    """Mark several tickers read at once (What's New's Mark All Read)."""
    m = seen_map(session)
    at = datetime.now(timezone.utc).isoformat()
    for c in codes:
        m[c] = at
    payload = json.dumps(m)
    row = session.get(AppSetting, SEEN_KEY)
    if row is None:
        session.add(AppSetting(key=SEEN_KEY, value=payload, updated_at=at))
    else:
        row.value, row.updated_at = payload, at
    session.commit()
    return at


def seen_map(session: Session) -> dict:
    row = session.get(AppSetting, SEEN_KEY)
    try:
        return json.loads(row.value) if row else {}
    except ValueError:
        return {}


def mark_seen(session: Session, code: str, at: str | None = None) -> str:
    m = seen_map(session)
    m[code] = at or datetime.now(timezone.utc).isoformat()
    payload = json.dumps(m)
    now = datetime.now(timezone.utc).isoformat()
    row = session.get(AppSetting, SEEN_KEY)
    if row is None:
        session.add(AppSetting(key=SEEN_KEY, value=payload, updated_at=now))
    else:
        row.value, row.updated_at = payload, now
    session.commit()
    return m[code]
