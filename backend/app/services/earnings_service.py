"""Earnings calendar + per-stock earnings detail, shaped for the weekly board.

All data is READ-ONLY moomoo market data:
  * `get_earnings_calendar` — one call per week (the API caps a query at 7 days),
    optionally scoped server-side to the account's WATCHLIST / POSITION lists, or
    to a market-cap floor (the "notable" mega-cap slice — an unfiltered US week is
    the whole market, ~1200 rows).
  * `get_financials_earnings_price_move` — per-day OHLC around each of the last
    ~10 reports, from which we derive the post-earnings price reaction.
  * `get_financials_statements` — YoY growth context for the latest quarter.

The heavy lifting + caching lives in the client; this module maps raw SDK shapes
into the small structures the frontend consumes and computes the beat/miss
verdict and the "key points" bullets. It degrades gracefully (ADRs / thin names
with no estimates) rather than failing the whole board.
"""
from __future__ import annotations
from .share_class import fold

from datetime import date, datetime, timedelta

from ..moomoo_client import MoomooClient, MoomooError
from .fundamentals_service import _earnings_dates, _f, financial_series

# The "notable" slice: US names at/above this cap that report the same week, on
# top of the user's own lists. Capped so a peak week stays readable.
NOTABLE_CAP_MIN = 50_000_000_000.0
NOTABLE_LIMIT = 40

_WEEKDAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _sym(code: str) -> str:
    return (code.split(".")[-1] if code else code).upper()


def _pct(actual: float | None, predict: float | None) -> float | None:
    """Surprise as a fraction: (actual − estimate) / |estimate|."""
    if actual is None or predict is None or predict == 0:
        return None
    return (actual - predict) / abs(predict)


def _verdict(eps_beat: bool | None, rev_beat: bool | None, released: bool) -> str:
    """double_beat · single_beat (one of each) · double_miss · beat / miss (only
    one metric known) · reported (released, no estimates) · pending (upcoming)."""
    if not released:
        return "pending"
    known = [b for b in (eps_beat, rev_beat) if b is not None]
    if not known:
        return "reported"
    if len(known) == 2:
        if all(known):
            return "double_beat"
        if not any(known):
            return "double_miss"
        return "single_beat"
    return "beat" if known[0] else "miss"


def _row_item(r: dict, held: set[str], watched: set[str]) -> dict | None:
    code = str(r.get("security") or "")
    if not code:
        return None
    ea, ep = _f(r.get("eps_actual")), _f(r.get("eps_predict"))
    ra, rp = _f(r.get("revenue_actual")), _f(r.get("revenue_predict"))
    released = ea is not None or ra is not None
    eps_beat = (ea > ep) if ea is not None and ep is not None else None
    rev_beat = (ra > rp) if ra is not None and rp is not None else None
    pub = str(r.get("pub_type") or "REGULAR").upper()
    timing = "before" if pub == "BEFORE" else "after" if pub == "AFTER" else "regular"
    sym = _sym(code)
    return {
        "code": code,
        "symbol": sym,
        "name": r.get("name") or sym,
        "date": r.get("earnings_date"),
        "timing": timing,
        "period": r.get("period_text") or None,
        "market_cap": _f(r.get("market_cap")),
        "iv": _f(r.get("iv")),
        "held": sym in held,
        "watched": sym in watched,
        "notable": False,  # set by caller for names only in the notable slice
        "released": released,
        "eps_actual": ea,
        "eps_predict": ep,
        "revenue_actual": ra,
        "revenue_predict": rp,
        "eps_surprise_pct": _pct(ea, ep),
        "revenue_surprise_pct": _pct(ra, rp),
        "eps_beat": eps_beat,
        "revenue_beat": rev_beat,
        "verdict": _verdict(eps_beat, rev_beat, released),
    }


def week_calendar(
    client: MoomooClient,
    start: str,
    *,
    lists: list[str] | None = None,
    notable: bool = True,
) -> dict:
    """Assemble one week (Mon start) grouped by day and BEFORE/AFTER timing.

    `lists` selects the account scopes to include (watchlist / position). When
    `notable` is set, mega-cap names reporting the same week are merged in and
    tagged `notable` so the board still shows the marquee prints."""
    d0 = datetime.strptime(start, "%Y-%m-%d").date()
    end = d0 + timedelta(days=6)
    end_s = end.isoformat()

    # held in EITHER account: the real one is read-only, but a stock you own
    # there is still yours (its post-earnings review gets its own task)
    held = {
        _sym(p["code"])
        for acct in ("paper", "real")
        for p in _safe(lambda acct=acct: client.positions(acct))
        if p.get("code")
    }

    list_types = [t.upper() for t in (lists or ["WATCHLIST", "POSITION"])]
    mine_rows = _safe(
        lambda: client.earnings_calendar_range(start, end_s, list_types=list_types)
    ) if list_types else []
    watched = {_sym(str(r.get("security"))) for r in mine_rows if r.get("security")}

    by_code: dict[str, dict] = {}
    for r in mine_rows:
        it = _row_item(r, held, watched)
        if it:
            by_code[it["code"]] = it

    if notable:
        notable_rows = _safe(
            lambda: client.earnings_calendar_range(
                start, end_s, min_market_cap=NOTABLE_CAP_MIN
            )
        )
        notable_rows.sort(key=lambda r: _f(r.get("market_cap")) or 0, reverse=True)
        added = 0
        for r in notable_rows:
            if added >= NOTABLE_LIMIT:
                break
            code = str(r.get("security") or "")
            if not code or code in by_code:
                continue
            it = _row_item(r, held, watched)
            if it:
                it["notable"] = True
                by_code[code] = it
                added += 1

    # Bucket into the 7 dates, each split into before / after / regular. Within a
    # bucket, sort by market cap desc so the biggest prints lead.
    days = []
    released = upcoming = 0
    for i in range(7):
        dd = (d0 + timedelta(days=i)).isoformat()
        groups: dict[str, list[dict]] = {"before": [], "after": [], "regular": []}
        for it in by_code.values():
            if it["date"] == dd:
                groups[it["timing"]].append(it)
                if it["released"]:
                    released += 1
                else:
                    upcoming += 1
        groups = {k: fold(v, keep=lambda it: bool(it.get("held") or it.get("watched"))) for k, v in groups.items()}
        for g in groups.values():
            g.sort(key=lambda it: it.get("market_cap") or 0, reverse=True)
        days.append({"date": dd, "weekday": _WEEKDAY[i], **groups})

    total = len(by_code)
    return {
        "week_start": start,
        "week_end": end_s,
        "days": days,
        "counts": {
            "total": total,
            "released": released,
            "upcoming": upcoming,
            "mine": sum(1 for it in by_code.values() if it["watched"] or it["held"]),
            "notable": sum(1 for it in by_code.values() if it["notable"]),
        },
    }


def _reaction_by_period(client: MoomooClient, code: str) -> dict[str, dict]:
    """Post-earnings price reaction per report period, from the F10 price-move
    series. Reaction = the return of the first full session that reflects the
    news (the report day for a BEFORE print, the next day for AFTER). Keyed by
    the report date string (pub_trading_day_str)."""
    try:
        rows = client.earnings_price_move(code, period_count=12)
    except MoomooError:
        return {}
    # group rows by report (pub date); each has day_offset + close/last_close
    periods: dict[str, dict] = {}
    for r in rows:
        pub = r.get("pub_trading_day_str")
        if not pub:
            continue
        p = periods.setdefault(
            pub,
            {"period": r.get("period_text"), "pub_type": r.get("pub_type"), "rows": {}},
        )
        off = r.get("day_offset")
        if off is not None:
            p["rows"][int(off)] = r
    out: dict[str, dict] = {}
    for pub, p in periods.items():
        rows_by_off = p["rows"]
        # AFTER-close (pub_type 2) reacts next session; else the report day.
        target = 1 if str(p.get("pub_type")) in ("2", "AFTER", "AFTER_MARKET") else 0
        row = rows_by_off.get(target)
        if row is None:  # fall back to the first available non-negative offset
            for o in sorted(k for k in rows_by_off if k >= 0):
                row = rows_by_off[o]
                break
        reaction = None
        if row is not None:
            c, lc = _f(row.get("close_price")), _f(row.get("last_close_price"))
            if c is not None and lc:
                reaction = (c - lc) / lc
        out[pub] = {"period": p.get("period"), "date": pub, "reaction_pct": reaction}
    return out


def _latest_quarter_yoy(client: MoomooClient, code: str) -> dict:
    """YoY revenue / EPS growth for the most recent reported quarter."""
    try:
        s = financial_series(client, code, "quarter")
    except MoomooError:
        return {}
    out = {}
    for key in ("revenue", "eps"):
        series = s.get("metrics", {}).get(key) or []
        for pt in reversed(series):  # newest first
            if pt.get("yoy") is not None:
                out[f"yoy_{key}"] = pt["yoy"]
                break
    return out


_VERDICT_WORD = {
    "double_beat": "Double beat",
    "single_beat": "Single beat (one beat, one miss)",
    "double_miss": "Double miss",
    "beat": "Beat",
    "miss": "Miss",
    "reported": "Reported",
    "pending": "Upcoming",
}


def _highlights(latest: dict) -> list[str]:
    """Reliable auto-bullets computed from the numbers — no LLM."""
    b: list[str] = []
    v = latest.get("verdict")
    if v in _VERDICT_WORD and v not in ("pending", "reported"):
        b.append(f"{_VERDICT_WORD[v]} vs consensus")
    es = _sane_surprise(latest.get("eps_surprise_pct"), latest.get("eps_predict"))
    rs = _sane_surprise(latest.get("revenue_surprise_pct"), latest.get("revenue_predict"))
    if latest.get("eps_actual") is not None and latest.get("eps_predict") is not None:
        b.append(
            f"EPS {latest['eps_actual']:g} vs {latest['eps_predict']:g} est"
            + (f" ({es:+.1%})" if es is not None else "")
        )
    if latest.get("revenue_actual") is not None and latest.get("revenue_predict") is not None:
        b.append(
            f"Revenue {_money(latest['revenue_actual'])} vs {_money(latest['revenue_predict'])} est"
            + (f" ({rs:+.1%})" if rs is not None else "")
        )
    # moomoo's `yoy` is already a percent number (12.07 == +12.07%).
    if latest.get("yoy_revenue") is not None:
        b.append(f"Revenue {latest['yoy_revenue']:+.1f}% YoY")
    if latest.get("yoy_eps") is not None:
        b.append(f"EPS {latest['yoy_eps']:+.1f}% YoY")
    rx = latest.get("reaction_pct")
    if rx is not None:
        b.append(f"Stock {rx:+.1%} on the first session after the report")
    return b


def _sane_surprise(surprise: float | None, estimate: float | None) -> float | None:
    """A surprise % is only meaningful when the estimate isn't near zero — a
    −$0.67 actual vs a +$0.04 estimate is a real miss, but "−1845%" is noise."""
    if surprise is None or estimate is None:
        return None
    if abs(estimate) < 0.1 or abs(surprise) > 3:
        return None
    return surprise


def _money(v: float | None) -> str:
    if v is None:
        return "—"
    a = abs(v)
    if a >= 1e9:
        return f"${v / 1e9:.2f}B"
    if a >= 1e6:
        return f"${v / 1e6:.1f}M"
    return f"${v:,.0f}"


def stock_detail(client: MoomooClient, code: str) -> dict:
    """Latest-quarter verdict + computed highlights + a price-reaction history
    for the drawer, plus a ready-to-run chat prompt for a narrative summary."""
    next_date, _past = _earnings_dates(client, code, date.today().isoformat())
    reactions = _reaction_by_period(client, code)
    yoy = _latest_quarter_yoy(client, code)
    try:
        analyst = _analyst(client, code)
    except MoomooError:
        analyst = None

    # The most recent report that is actually in the past — this can be one
    # quarter fresher than earnings_info's `last` (whose is_current flag lags the
    # day of the print), so the drawer matches what the board shows.
    today = date.today().isoformat()
    past = sorted((d for d in reactions if d and d <= today), reverse=True)

    latest: dict = {}
    name: str | None = None
    if past:
        latest_date = past[0]
        for r in _safe(lambda: client.earnings_calendar_on(latest_date)):
            if str(r.get("security")) != code:
                continue
            name = r.get("name") or None
            ea, ep = _f(r.get("eps_actual")), _f(r.get("eps_predict"))
            ra, rp = _f(r.get("revenue_actual")), _f(r.get("revenue_predict"))
            eps_beat = (ea > ep) if ea is not None and ep is not None else None
            rev_beat = (ra > rp) if ra is not None and rp is not None else None
            latest = {
                "date": latest_date,
                "period": r.get("period_text") or reactions[latest_date].get("period"),
                "eps_actual": ea,
                "eps_predict": ep,
                "revenue_actual": ra,
                "revenue_predict": rp,
                "eps_beat": eps_beat,
                "revenue_beat": rev_beat,
                "eps_surprise_pct": _pct(ea, ep),
                "revenue_surprise_pct": _pct(ra, rp),
                "verdict": _verdict(eps_beat, rev_beat, True),
                "reaction_pct": reactions[latest_date].get("reaction_pct"),
                **yoy,
            }
            break

    # History: newest-first list of past reports with their price reaction.
    history = sorted(reactions.values(), key=lambda x: x["date"] or "", reverse=True)

    period = latest.get("period") or "latest"
    sym = _sym(code)
    prompt = (
        f"Summarize the key points from {sym}'s {period} earnings — "
        "beats/misses, guidance, and what management flagged, in 3-4 concise bullets."
    )

    return {
        "code": code,
        "symbol": sym,
        "name": name,
        "next_date": next_date,
        "latest": latest or None,
        "highlights": _highlights(latest) if latest else [],
        "history": history[:8],
        "analyst": analyst,
        "summarize_prompt": prompt,
    }


def _analyst(client: MoomooClient, code: str) -> dict | None:
    """Sell-side targets + rating for the drawer (None when unavailable)."""
    c = client.analyst_consensus(code)
    if not c:
        return None
    return {
        "target_high": _f(c.get("highest")),
        "target_avg": _f(c.get("average")),
        "target_low": _f(c.get("lowest")),
        "rating": _f(c.get("rating")),
        "total": int(c["total"]) if c.get("total") is not None else None,
        "buy": _f(c.get("buy")),
        "hold": _f(c.get("hold")),
        "sell": _f(c.get("sell")),
    }


def _safe(fn) -> list:
    """Run a client call, swallowing MoomooError into an empty list so one dead
    section never fails the whole board."""
    try:
        out = fn()
        return out if isinstance(out, list) else out
    except MoomooError:
        return []
    except Exception:  # noqa: BLE001 — a data hiccup shouldn't 500 the page
        return []
