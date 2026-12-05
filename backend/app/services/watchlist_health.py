"""Watchlist Health: keep the moomoo watchlists a short, staged funnel.

The agreed structure (2026-11-05) is five STAGE lists, one stage per stock:

  Inbox           new ideas; decide within 7 days (promote or delete)
  Wait for Price  businesses worth owning, priced too high; alert at the buy price
  Wait for Turn   good and cheap, trend still down; wait for the turn
  Ready           good, >=10% below fair value, trend turned up
  Trade Setups    short-term swings; expire after 21 days

Every stock gets checked for the rules that keep the funnel honest:

  held        you own it: Positions already tracks it, take it off
  duplicate   on more than one list: one stock, one stage
  legacy      on a list outside the five stages (left from the old setup)
  no alert    a waiting stock with no trigger (moomoo price alert, EMA/SMA
              bell or trend-line bell) - nothing will tell you when to act
  stale       too long in one stage (Inbox 7d, Trade Setups 21d, others 60d)
  stage fit   the data says it belongs in another stage (discount gone, trend
              turned, discount opened up) - a suggestion, never automatic
  over cap    a list longer than its cap

Reads only cached / local data: the watchlist snapshot the page already
loaded, the price-alert list (2-min cache), saved fair values and the
cache-only Chart Signals read. Nothing here downloads candles.
"""
from __future__ import annotations

import logging
from datetime import date

from sqlalchemy import delete, select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import ChartDrawing, MaAlert, WatchlistMembership
from . import tech_signals, valuation_service
from .trendline_alerts import alert_of

log = logging.getLogger("watchlist_health")

# name, cap, max days in the stage before it's flagged, needs a trigger alert
STAGES: list[dict] = [
    {"name": "Inbox", "cap": 15, "max_days": 7, "needs_alert": False,
     "blurb": "New ideas. Decide within a week: promote or delete."},
    {"name": "Wait for Price", "cap": 12, "max_days": 60, "needs_alert": True,
     "blurb": "Worth owning, priced too high. Alert at the price you'd buy."},
    {"name": "Wait for Turn", "cap": 12, "max_days": 60, "needs_alert": True,
     "blurb": "Good and cheap, trend still down. Wait for the turn."},
    {"name": "Ready", "cap": 8, "max_days": 60, "needs_alert": True,
     "blurb": "Good, 10%+ below fair value, trend turned up. Plan the entry."},
    {"name": "Trade Setups", "cap": 8, "max_days": 21, "needs_alert": False,
     "blurb": "Short-term swings. Gone after 3 weeks if nothing triggers."},
]
STAGE_NAMES = [s["name"] for s in STAGES]
_BY = {s["name"]: s for s in STAGES}
CHEAP = -10.0  # % vs fair value that counts as "cheap"
BULL = {"Bullish", "Strong Bullish"}
BEAR = {"Bearish", "Strong Bearish"}


def _sync_memberships(groups: list[dict], today: str) -> dict[tuple[str, str], str]:
    """Mirror the live (group, code) pairs; returns pair -> first_seen."""
    live = {(g["name"], i["code"]) for g in groups if not g.get("error") for i in g.get("items") or [] if i.get("code")}
    out: dict[tuple[str, str], str] = {}

    def go():
        with SessionLocal() as s:
            rows = {(r.group_name, r.code): r for r in s.execute(select(WatchlistMembership)).scalars()}
            ok_groups = {g["name"] for g in groups if not g.get("error")}
            for pair, r in rows.items():
                if pair in live:
                    out[pair] = r.first_seen
                elif pair[0] in ok_groups:  # only forget pairs of groups we actually read
                    s.delete(r)
            for pair in live - set(rows):
                s.add(WatchlistMembership(group_name=pair[0], code=pair[1], first_seen=today))
                out[pair] = today
            s.commit()

    with_write_retry(go)
    return out


def _app_alert_codes() -> set[str]:
    with SessionLocal() as s:
        codes = {c for (c,) in s.execute(select(MaAlert.code).where(MaAlert.fired_at.is_(None)))}
        for row in s.execute(select(ChartDrawing).where(ChartDrawing.kind == "trendline")).scalars():
            a = alert_of(row)
            if a and a.get("armed_at") and not a.get("fired_at"):
                codes.add(row.code)
    return codes


def stage_fit(stage: str, disc: float | None, verdict: str | None) -> tuple[str, str] | None:
    """(better stage, why) when the data says the stock has moved on."""
    if disc is None:
        return None
    bull, bear = verdict in BULL, verdict in BEAR
    if stage == "Ready":
        if disc > CHEAP:
            return "Wait for Price", f"only {disc:+.0f}% vs fair value now: the discount is gone"
        if bear:
            return "Wait for Turn", f"trend turned {verdict}: wait for it to turn back up"
    elif stage == "Wait for Turn":
        if disc <= CHEAP and bull:
            return "Ready", f"{disc:+.0f}% vs fair value and the trend turned {verdict}"
        if disc > -5:
            return "Wait for Price", f"{disc:+.0f}% vs fair value: no longer cheap"
    elif stage == "Wait for Price":
        if disc <= CHEAP:
            return ("Ready", f"{disc:+.0f}% vs fair value and trending {verdict}") if bull else \
                   ("Wait for Turn", f"reached {disc:+.0f}% vs fair value: now wait for the turn")
    return None


def entry_stage(disc: float | None, verdict: str | None, moat: str | None,
                chart_ready: bool) -> tuple[str, str] | None:
    """Where a NEW idea belongs, by the same rules stage_fit moves stocks
    with (Watchlist Ideas, 2026-11-14). None = no clear stage yet: the Inbox."""
    if chart_ready:
        return "Trade Setups", "a strategy setup just filled: a short-term swing"
    if disc is None:
        return None
    if disc <= CHEAP:
        if verdict in BULL:
            return "Ready", f"{disc:+.0f}% vs fair value and the trend is {verdict}"
        return "Wait for Turn", f"{disc:+.0f}% vs fair value, trend not up yet ({verdict or 'no read'})"
    if moat in ("WIDE", "NARROW"):
        return "Wait for Price", f"{moat.lower()} moat but {disc:+.0f}% vs fair value: wait for a better price"
    return None


def build(client) -> dict:
    today = date.today()
    groups = client.watchlists()  # 10-min cache; the page has usually just loaded it
    seen = _sync_memberships(groups, today.isoformat())
    names = [g["name"] for g in groups]

    held: set[str] = set()
    for acct in ("paper", "real"):
        try:
            held |= {p.get("code") for p in client.positions(acct) if float(p.get("qty") or 0) > 0}
        except Exception as exc:  # noqa: BLE001 - no real account / not unlocked
            log.info("health positions %s: %s", acct, exc)
    alert_codes = _app_alert_codes()
    try:
        alert_codes |= {r.get("code") for r in client.price_reminders() if r.get("enable", r.get("enabled", True))}
    except Exception as exc:  # noqa: BLE001
        log.info("health alerts: %s", exc)

    member: dict[str, list[str]] = {}
    names_of: dict[str, str] = {}
    for g in groups:
        for i in g.get("items") or []:
            member.setdefault(i["code"], []).append(g["name"])
            names_of[i["code"]] = i.get("name") or ""
    codes = sorted(member)
    with SessionLocal() as s:
        vals = valuation_service.get_for_codes(s, codes)
        sigs = {}
        for c in codes:
            try:
                t = tech_signals.read(client, s, c, fetch=False)
                sigs[c] = t.get("verdict") if t.get("available") else None
            except Exception:  # noqa: BLE001
                sigs[c] = None

    items = []
    for c in codes:
        lists = member[c]
        v = vals.get(c)
        disc = v.discount_pct if v else None
        verdict = sigs.get(c)
        flags: list[dict] = []
        stage_lists = [n for n in lists if n in _BY]
        if c in held:
            flags.append({"kind": "held", "text": "You hold it: Positions already tracks it"})
        if len(lists) > 1:
            flags.append({"kind": "duplicate", "text": f"On {len(lists)} lists: keep it in one stage"})
        legacy = [n for n in lists if n not in _BY]
        if legacy:
            flags.append({"kind": "legacy", "text": f"On an old list ({', '.join(legacy)}): move it into a stage or remove it"})
        days = {}
        for n in stage_lists:
            st = _BY[n]
            first = seen.get((n, c))
            d = (today - date.fromisoformat(first)).days if first else 0
            days[n] = d
            if st["needs_alert"] and c not in alert_codes and c not in held:
                flags.append({"kind": "no_alert", "text": "set the price (or line) that would make you act"})
            if d > st["max_days"]:
                flags.append({"kind": "stale", "text": f"{d} days in {n} (limit {st['max_days']}): decide or remove"})
            fit = stage_fit(n, disc, verdict)
            if fit:
                flags.append({"kind": "stage", "to": fit[0], "from": n, "text": f"Move to {fit[0]}: {fit[1]}"})
        items.append({
            "code": c, "name": names_of.get(c), "lists": lists, "held": c in held,
            "has_alert": c in alert_codes, "discount": disc, "moat": v.moat if v else None,
            "verdict": verdict, "days": days, "flags": flags,
        })

    stages = []
    for st in STAGES:
        g = next((g for g in groups if g["name"] == st["name"]), None)
        n = len(g.get("items") or []) if g else 0
        stages.append({**st, "exists": g is not None, "count": n, "over": max(0, n - st["cap"])})
    legacy_lists = [{"name": g["name"], "count": len(g.get("items") or [])} for g in groups if g["name"] not in _BY]

    flagged = [i for i in items if i["flags"]]
    total = len(items) or 1
    over = sum(s["over"] for s in stages)
    # 100 = every stock clean and every list within its cap
    score = round(100 * (1 - len(flagged) / total) - min(20, over * 2)) if items else 100
    counts: dict[str, int] = {}
    for i in items:
        for f in {f["kind"] for f in i["flags"]}:
            counts[f] = counts.get(f, 0) + 1
    return {
        "score": max(0, score), "stocks": len(items), "entries": sum(len(i["lists"]) for i in items),
        "flagged": len(flagged), "counts": counts, "stages": stages, "legacy_lists": legacy_lists,
        "stages_ready": all(s["exists"] for s in stages), "items": items, "groups": names,
    }
