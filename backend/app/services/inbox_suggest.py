"""Watchlist Ideas: stocks worth a look TODAY, and the stage list each fits.

The Inbox stage (watchlist_health) is where new ideas wait up to 7 days for a
decision. This fills it: once a day it collects the stocks the app already has
a reason to care about, drops every one already on a watchlist or held, and
ranks the rest by how many independent hints agree. Agreed with the owner
2026-11-14; four hint kinds, all read from local / cached data:

  consensus   2+ Insight sources named it in the last CONSENSUS_DAYS days,
              mostly not bearish (the Insight consensus panel's own rows)
  source      a fresh bullish call (last SOURCE_DAYS days) from a source whose
              MEASURED bullish win rate clears the bar (Source Accuracy):
              >= MIN_WIN_RATE at some horizon, with a positive average excess
              over SPY and at least source_calls_service.MIN_SCORED calls
  chart       Signal Summary says READY on a long setup (a measured strategy
              fill inside its entry window). Cache-only: only stocks whose
              daily bars are already fresh are checked, nothing is downloaded
  value       crossed into undervalued at the latest fair-value import
  theme       leads one of today's hottest themes (moomoo heat map, one call)

Score: consensus 3 (+1 with 3+ sources), source 2, chart 2, value 1, theme 1.
None of this is a buy signal. It says the stock is worth a look, and why.

The result is stored in AppSetting `inbox.suggestions`, so the Daily Review
(tasks_service, pure SQLite) and the Watchlist page read it without work.
Dismissed codes live in `inbox.dismissed` ({code: date}) and stay hidden for
DISMISS_DAYS; older entries are dropped on the next write.
"""
from __future__ import annotations
from .share_class import fold

import json
import logging
import threading
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import AppSetting, Candle, SourceCall

log = logging.getLogger("inbox_suggest")

KEY = "inbox.suggestions"
DISMISS_KEY = "inbox.dismissed"
CONSENSUS_DAYS = 4
SOURCE_DAYS = 2
MIN_WIN_RATE = 0.55
FRESH_BAR_DAYS = 7
DISMISS_DAYS = 30
MAX_ITEMS = 12
HOT_THEMES = 3
STALE_HOURS = 4

WEIGHT = {"consensus": 3, "source": 2, "chart": 2, "value": 1, "theme": 1}

_build_lock = threading.Lock()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _sym(code: str) -> str:
    return code.split(".", 1)[-1]


# ---- storage -------------------------------------------------------------


def _get(session, key: str, default):
    row = session.get(AppSetting, key)
    if row is None:
        return default
    try:
        return json.loads(row.value)
    except ValueError:
        return default


def _put(key: str, value) -> None:
    def go():
        with SessionLocal() as s:
            row = s.get(AppSetting, key)
            raw = json.dumps(value, ensure_ascii=False)
            stamp = _now().isoformat()
            if row is None:
                s.add(AppSetting(key=key, value=raw, updated_at=stamp))
            else:
                row.value, row.updated_at = raw, stamp
            s.commit()

    with_write_retry(go)


def dismissed(session, today: date | None = None) -> dict[str, str]:
    today = today or date.today()
    cut = (today - timedelta(days=DISMISS_DAYS)).isoformat()
    return {c: d for c, d in _get(session, DISMISS_KEY, {}).items() if d >= cut}


def dismiss(code: str) -> None:
    with SessionLocal() as s:
        cur = dismissed(s)
    cur[code] = date.today().isoformat()
    _put(DISMISS_KEY, cur)


def stored(session) -> dict | None:
    return _get(session, KEY, None)


def visible(session, exclude: set[str] | None = None) -> list[dict]:
    """The stored list minus dismissed codes and `exclude` (e.g. codes added
    to a watchlist since the build)."""
    data = stored(session) or {}
    gone = set(dismissed(session)) | (exclude or set())
    return fold([i for i in data.get("items", []) if i["code"] not in gone])


def is_stale(data: dict | None) -> bool:
    if not data or not data.get("built_at"):
        return True
    built = datetime.fromisoformat(data["built_at"])
    return data.get("day") != date.today().isoformat() or _now() - built > timedelta(hours=STALE_HOURS)


# ---- the hints -----------------------------------------------------------


def _consensus_hints(today: date) -> list[tuple[str, dict]]:
    from ..routers.insight import consensus

    cut = (today - timedelta(days=CONSENSUS_DAYS)).isoformat()
    out = []
    for it in consensus():
        if not it.latest_date or it.latest_date < cut or it.source_count < 2:
            continue
        stances = [s.stance for s in it.sources]
        if stances.count("bearish") * 2 >= len(stances):
            continue  # mostly bearish: not an Inbox idea
        names = [s.source for s in it.sources]
        n = it.source_count
        out.append((it.code, {
            "kind": "consensus", "weight": WEIGHT["consensus"] + (1 if n >= 3 else 0),
            "text": f"{n} sources in {max(1, it.span_days + 1)} day{'s' if it.span_days else ''}: {', '.join(names[:4])}"
                    + (f" +{len(names) - 4}" if len(names) > 4 else ""),
            "date": it.latest_date, "name": it.name,
        }))
    return out


def accurate_sources(session) -> dict[str, dict]:
    """source -> its best measured bullish cell that clears the bar."""
    from . import source_calls_service as S

    good: dict[str, dict] = {}
    for src in S.scoreboard(session)["sources"]:
        best = None
        for c in src["bullish"]:
            if (c["scored"] >= S.MIN_SCORED and c["win_rate"] is not None and c["win_rate"] >= MIN_WIN_RATE
                    and (c["avg_excess_pct"] or 0) > 0 and (best is None or c["win_rate"] > best["win_rate"])):
                best = c
        if best:
            good[src["source"]] = best
    return good


def _source_hints(session, today: date) -> list[tuple[str, dict]]:
    good = accurate_sources(session)
    if not good:
        return []
    cut = (today - timedelta(days=SOURCE_DAYS)).isoformat()
    rows = session.execute(
        select(SourceCall).where(SourceCall.call_date >= cut, SourceCall.stance == "bullish",
                                 SourceCall.source.in_(list(good)))
        .order_by(SourceCall.call_date.desc())
    ).scalars()
    out, seen = [], set()
    for r in rows:
        if (r.code, r.source) in seen:
            continue
        seen.add((r.code, r.source))
        c = good[r.source]
        out.append((r.code, {
            "kind": "source", "weight": WEIGHT["source"],
            "text": f"{r.source} bullish ({r.call_date[5:]}): their bullish calls won "
                    f"{round(c['win_rate'] * 100)}% at {c['horizon']} days (n={c['scored']})",
            "date": r.call_date, "url": r.url, "name": r.name,
        }))
    return out


def _fresh_codes(session, today: date) -> list[str]:
    cut = (today - timedelta(days=FRESH_BAR_DAYS)).isoformat()
    rows = session.execute(
        select(Candle.code, func.max(Candle.time_key)).where(Candle.period == "K_DAY").group_by(Candle.code)
    ).all()
    return [c for c, tk in rows if tk and tk[:10] >= cut and c.startswith("US.")]


def _chart_hints(session, codes: list[str], today: date) -> list[tuple[str, dict]]:
    from . import signal_summary as SS

    ctx = SS._Ctx(session)
    out = []
    for code in codes:
        try:
            res = SS.build(session, code, None, today, ctx=ctx, with_reads=False, record=False)
        except Exception as exc:  # noqa: BLE001 - one bad series never sinks the list
            log.info("inbox chart %s: %s", code, exc)
            continue
        if res.verdict == "READY" and res.setup is not None and res.setup.direction == "LONG":
            out.append((code, {
                "kind": "chart", "weight": WEIGHT["chart"], "text": res.headline,
                "date": res.setup.signal_date,
            }))
    return out


def _value_hints(session, today: date) -> list[tuple[str, dict]]:
    from . import valuation_service

    cr = valuation_service.newly_undervalued(session)
    if not cr.latest_import or cr.latest_import[:10] < (today - timedelta(days=10)).isoformat():
        return []
    out = []
    for it in cr.items:
        moat = f", {it.moat.lower()} moat" if it.moat else ""
        out.append((it.code, {
            "kind": "value", "weight": WEIGHT["value"],
            "text": f"Turned undervalued: {abs(it.discount_pct or 0):.0f}% below fair value"
                    f" (was {abs(it.prev_discount_pct or 0):.0f}%{moat})",
            "date": cr.latest_import[:10], "name": it.name,
        }))
    return out


def _theme_hints(client, session) -> list[tuple[str, dict]]:
    from . import themes_service

    rows = [t for t in themes_service.momentum(client, session)
            if t.get("leader") and (t.get("week_pct") or 0) >= 3 and (t.get("change_pct") or 0) > 0
            and t.get("up", 0) > t.get("down", 0)]
    rows.sort(key=lambda t: -(t.get("week_pct") or 0))
    out = []
    for t in rows[:HOT_THEMES]:
        out.append((t["leader"], {
            "kind": "theme", "weight": WEIGHT["theme"],
            "text": f"Leads the hot {t['name']} theme: {t['change_pct']:+.1f}% today, {t['week_pct']:+.1f}% this week",
            "date": date.today().isoformat(),
        }))
    return out


# ---- build ---------------------------------------------------------------


def _excluded(client) -> set[str]:
    codes: set[str] = set()
    for g in client.watchlists():
        codes |= {i["code"] for i in g.get("items") or []}
    for acct in ("paper", "real"):
        try:
            codes |= {p.get("code") for p in client.positions(acct) if float(p.get("qty") or 0) > 0}
        except Exception as exc:  # noqa: BLE001 - no real account / not unlocked
            log.info("inbox positions %s: %s", acct, exc)
    return codes


def build(client) -> dict:
    """Collect every hint, merge per stock, rank, store. ~30-60 s (the chart
    check reads each fresh stock's cached bars); call it off the request path."""
    today = date.today()
    skip = _excluded(client)
    hints: list[tuple[str, dict]] = []
    notes: list[str] = []
    with SessionLocal() as s:
        for name, fn in (("consensus", lambda: _consensus_hints(today)),
                         ("source", lambda: _source_hints(s, today)),
                         ("value", lambda: _value_hints(s, today)),
                         ("theme", lambda: _theme_hints(client, s))):
            try:
                hints += fn()
            except Exception as exc:  # noqa: BLE001 - each hint kind is optional
                notes.append(f"{name}: {exc}")
                s.rollback()
        try:
            gone = skip | set(dismissed(s, today))
            hints += _chart_hints(s, [c for c in _fresh_codes(s, today) if c not in gone], today)
        except Exception as exc:  # noqa: BLE001
            notes.append(f"chart: {exc}")
    by: dict[str, dict] = {}
    for code, h in hints:
        if code in skip:
            continue
        it = by.setdefault(code, {"code": code, "symbol": _sym(code), "name": None, "score": 0, "reasons": [], "latest": ""})
        if any(r["kind"] == h["kind"] and r["text"] == h["text"] for r in it["reasons"]):
            continue
        it["name"] = it["name"] or h.pop("name", None)
        h.pop("name", None)
        it["reasons"].append(h)
        it["latest"] = max(it["latest"], h.get("date") or "")
    for it in by.values():
        kinds = {}
        for r in it["reasons"]:  # one kind counts once (its best weight)
            kinds[r["kind"]] = max(kinds.get(r["kind"], 0), r["weight"])
        it["score"] = sum(kinds.values())
        it["kinds"] = sorted(kinds, key=lambda k: -kinds[k])
        it["reasons"].sort(key=lambda r: -r["weight"])
    # most points, then most kinds of hint agreeing, then the newest
    ranked = sorted(by.values(), key=lambda i: (i["score"], len(i["kinds"]), i["latest"]), reverse=True)
    # Share the slots: stocks two or more kinds of hint agree on come first,
    # then the best of each kind in turn, so the many consensus names can't
    # crowd out a ready chart setup, a fresh discount or a hot theme.
    items = [i for i in ranked if len(i["kinds"]) >= 2]
    queues = {k: [i for i in ranked if len(i["kinds"]) == 1 and i["kinds"][0] == k] for k in WEIGHT}
    while len(items) < len(ranked) and any(queues.values()):
        for k in WEIGHT:
            if queues[k]:
                items.append(queues[k].pop(0))
    items = items[:MAX_ITEMS]
    try:
        _add_stages(client, items)
    except Exception as exc:  # noqa: BLE001 - the stage is a hint; the list still stands
        notes.append(f"stage: {exc}")
    counts: dict[str, int] = {}
    for i in by.values():
        for k in i["kinds"]:
            counts[k] = counts.get(k, 0) + 1
    data = {"day": today.isoformat(), "built_at": _now().isoformat(), "items": items,
            "total": len(ranked), "counts": counts, "notes": notes}
    _put(KEY, data)
    for n in notes:
        log.warning("inbox suggest %s", n)
    return data


def _add_stages(client, items: list[dict]) -> None:
    """Which stage list each idea fits straight away (watchlist_health's
    rules): a fresh fill -> Trade Setups; cheap + trend up -> Ready; cheap,
    trend not up -> Wait for Turn; a moat but not cheap -> Wait for Price.
    Fair value is re-priced (valuation_service.reprice); the trend is the
    cache-only Chart Signals read."""
    from . import tech_signals, valuation_service, watchlist_health

    with SessionLocal() as s:
        vals = valuation_service.get_for_codes(s, [i["code"] for i in items])
        for it in items:
            v = vals.get(it["code"])
            verdict = None
            if "chart" not in it["kinds"]:
                try:
                    t = tech_signals.read(client, s, it["code"], fetch=False)
                    verdict = t.get("verdict") if t.get("available") else None
                except Exception:  # noqa: BLE001
                    verdict = None
            fit = watchlist_health.entry_stage(v.discount_pct if v else None, verdict,
                                               v.moat if v else None, "chart" in it["kinds"])
            it["stage"], it["stage_why"] = fit if fit else (None, None)


def rebuild_async(client) -> bool:
    """Start a background rebuild unless one is already running."""
    if not _build_lock.acquire(blocking=False):
        return False

    def run():
        try:
            build(client)
        except Exception as exc:  # noqa: BLE001
            log.warning("inbox suggest build failed: %s", exc)
        finally:
            _build_lock.release()

    threading.Thread(target=run, daemon=True, name="inbox-suggest").start()
    return True


def building() -> bool:
    return _build_lock.locked()
