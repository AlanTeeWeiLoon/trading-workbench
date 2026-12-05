"""Themes & concepts — moomoo's plate tags made usable.

moomoo tags a stock with ~40 plates (NVDA: 40), a mix of three things:
  * real THEMES — AI Chip, Data Center, Physical AI, Robotics …
  * BASKETS — famous portfolios (ARK, Pelosi, Duan Yongping, Norway's fund)
    and market lists (BATMMAAN, Fed Rate Cut Beneficiaries, WallStreetBets)
  * broker clutter — "HK券商美股定投", "Regular Savings Plan", "moomoo jp"
classify() sorts them; clean_name() tidies the label ("AI glasses concept
stocks" → "AI Glasses"); near-duplicates merge on the cleaned name.

A stock's themes are ranked MOST SPECIFIC FIRST, by how few members a theme
has — "AI Chip" says more about NVDA than "Artificial Intelligence". Member
counts come from plate_members() (cached a week); unknown ones are filled by
a paced background thread (moomoo allows ~10 plate reads / 30 s), so a fresh
stock's order settles on the next visit.
"""
from __future__ import annotations
from .share_class import fold

import logging
import math
import re
import threading
import time

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import StockValuation
from ..moomoo_client import HeatMapPlateType, Market, MoomooError

log = logging.getLogger("themes")

# Famous portfolios + market baskets: who holds it / which list it's on, not
# what the business does.
_BASKET = re.compile(
    r"portfolio|chicang|pension|batmmaan|star tech|ark etfs|wallstreetbets|fed rate cut|"
    r"dividend aristocrats|top retailers|santa rally|black friday|singles' day|"
    r"top 10 s&p|china's terrific",
    re.I,
)
# Lists that are neither: a daily movers list.
_HIDDEN = re.compile(r"top gainers|top-traded|popular us|savings plan|fractional|moomoo", re.I)

# Faded fads / one-off events: small (so "specific") but rarely why a stock
# trades today — ranked after the live themes.
_DATED = re.compile(
    r"metaverse|blockchain|non-fungible|remote work|room-temp|mpox|infectious|red sea|"
    r"virtual reality|wireless charging|facial recognition|online education",
    re.I,
)

# Merge pairs moomoo files under two names.
_SYNONYM = {"intelligent driving": "autonomous driving"}

_ACRONYM = {"ai", "pc", "cpu", "ev", "eth", "sol", "spacex", "oled", "saas", "cro", "esg", "msci",
            "nft", "5g", "3d", "car-t", "us", "ark", "etfs", "batmmaan"}
_SMALL = {"of", "by", "and", "the", "in", "for", "to", "a"}


def classify(name: str, ptype: str) -> str | None:
    """'theme' | 'basket' | None (hidden)."""
    if not name.isascii() or _HIDDEN.search(name):
        return None
    if _BASKET.search(name):
        return "basket"
    return "theme" if ptype == "CONCEPT" else None


# Names whose "concept stocks" suffix IS the meaning (stripped, "China" alone
# reads as the country).
_KEEP_SUFFIX = {"china concept stocks"}


def clean_name(name: str) -> str:
    if name.strip().lower() in _KEEP_SUFFIX:
        return name.strip().title()
    n = re.sub(r"\s+(concept stocks?|concept|stocks?)$", "", name.strip(), flags=re.I)
    n = re.sub(r"^(.*?)\s+chicang gainian$", r"\1 Portfolio", n, flags=re.I)
    words = []
    for i, w in enumerate(n.split()):
        lw = w.lower()
        if i and lw in _SMALL:
            words.append(lw)
        elif lw in _ACRONYM:
            words.append(w.upper() if lw not in ("spacex", "etfs") else w)
        elif w.isupper() or any(ch.isupper() for ch in w[1:]):
            words.append(w)  # already styled: "NVIDIA", "DeepSeek"
        else:
            words.append(w[:1].upper() + w[1:])
    return " ".join(words)


def _key(name: str) -> str:
    k = clean_name(name).lower()
    return _SYNONYM.get(k, k)


# ---------------------------------------------------------------- sizes

_size_lock = threading.Lock()
_pending: set[str] = set()
_worker: threading.Thread | None = None
PACE_S = 3.2


def _known_size(client, plate_code: str) -> int | None:
    hit = client._cache.get(f"platemem:{plate_code}")
    if hit and hit[0] > time.monotonic():
        return len(hit[1])
    from . import api_cache

    stored = api_cache.load(f"platemem:{plate_code}")
    if stored is not None:
        value, expires_at = stored
        client._cache[f"platemem:{plate_code}"] = (time.monotonic() + max(0.0, expires_at - time.time()), value)
        return len(value)
    return None


def _fill(client) -> None:
    global _worker
    while True:
        with _size_lock:
            if not _pending:
                _worker = None
                return
            code = _pending.pop()
        try:
            client.plate_members(code)
        except MoomooError as exc:
            log.info("plate size %s skipped: %s", code, exc)
        time.sleep(PACE_S)


def _sizes_left() -> dict:
    return {"note": f"{len(_pending)} theme(s) left"}


from . import activity as _activity  # noqa: E402

_activity.probe("theme-sizes", _sizes_left)


def queue_sizes(client, codes: list[str]) -> None:
    """Fetch the member lists of `codes` in the background, paced."""
    global _worker
    with _size_lock:
        _pending.update(codes)
        if _worker is None and _pending:
            _worker = threading.Thread(target=_fill, args=(client,), daemon=True, name="theme-sizes")
            _worker.start()


# ---------------------------------------------------------------- per stock

def stock_themes(client, code: str) -> dict:
    """{'themes': [...], 'baskets': [...]} — each {code, name, size}; themes
    most specific first, near-duplicates merged."""
    themes: dict[str, dict] = {}
    baskets: dict[str, dict] = {}
    unknown: list[str] = []
    for p in client.owner_plates(code):
        kind = classify(p["name"], p["type"])
        if kind is None:
            continue
        bucket = themes if kind == "theme" else baskets
        k = _key(p["name"])
        size = _known_size(client, p["code"])
        if size is None:
            unknown.append(p["code"])
        tag = {"code": p["code"], "name": clean_name(p["name"]), "size": size}
        prev = bucket.get(k)
        # of two near-duplicates keep the one with the known (smaller) size
        if prev is None or (size is not None and (prev["size"] is None or size < prev["size"])):
            bucket[k] = tag
    if unknown:
        queue_sizes(client, unknown)
    # Once explained (theme_why_service), the AI's read of how central each
    # theme is leads the order: core, partial, loose — then specificity.
    from .theme_why_service import saved as saved_why

    why = saved_why(code)
    for t in [*themes.values(), *baskets.values()]:
        w = why.get(t["code"])
        t["why"], t["relevance"] = (w["why"], w["relevance"]) if w else (None, None)
    rank = {"core": 0, "partial": 1, "loose": 2}
    order = lambda t: (  # noqa: E731
        rank.get(t["relevance"] or "", 1),
        bool(_DATED.search(t["name"])),
        t["size"] is None,
        t["size"] or 0,
        t["name"],
    )
    return {
        "themes": sorted(themes.values(), key=order),
        "baskets": sorted(baskets.values(), key=lambda t: t["name"]),
    }


# ---------------------------------------------------------------- catalogue

def catalogue(client) -> list[dict]:
    """Every US theme + basket — [{code, name, kind, size}] (for search and
    the theme index). Sizes known so far; the rest are queued."""
    out: dict[str, dict] = {}
    unknown: list[str] = []
    for p in client.concept_plates():
        kind = classify(p["name"], "CONCEPT")
        if kind is None:
            continue
        k = _key(p["name"])
        if k in out:
            continue
        size = _known_size(client, p["code"])
        if size is None:
            unknown.append(p["code"])
        out[k] = {"code": p["code"], "name": clean_name(p["name"]), "kind": kind, "size": size}
    if unknown:
        queue_sizes(client, unknown)
    return sorted(out.values(), key=lambda t: t["name"].lower())


def _num(v) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f else None


def detail(client, session: Session, plate_code: str, name: str | None = None) -> dict:
    """One theme: its members priced live, with the Fair Value rating and
    performance from the weekly ValueSource import where the stock is covered."""
    members = client.plate_members(plate_code)  # raises MoomooError
    if not name:
        name = next((p["name"] for p in client.concept_plates() if p["code"] == plate_code), plate_code)
    codes = [m["code"] for m in members]
    quotes = client.quotes(codes) if codes else {}
    fv = {
        v.code: v
        for v in session.scalars(select(StockValuation).where(StockValuation.code.in_(codes)))
    } if codes else {}
    rows: list[dict] = []
    for m in members:
        q = quotes.get(m["code"]) or {}
        px, prev = _num(q.get("last_price")), _num(q.get("prev_close_price"))
        v = fv.get(m["code"])
        lo, hi = _num(q.get("lowest52weeks_price")), _num(q.get("highest52weeks_price"))
        rows.append({
            "code": m["code"],
            "name": q.get("name") or m["name"] or None,
            "price": px,
            "change_pct": round((px / prev - 1) * 100, 2) if px and prev else None,
            "market_val": _num(q.get("total_market_val")),
            "pe_ttm": _num(q.get("pe_ttm_ratio")),
            "range52_pos": round((px - lo) / (hi - lo), 3) if px and lo is not None and hi and hi > lo else None,
            "fair_value": v.oracle_value if v else None,
            "fair_discount": round((px / v.oracle_value - 1) * 100, 1) if v and v.oracle_value and px else None,
            "fair_bucket": v.bucket if v else None,
            "perf_ytd": v.perf_ytd if v else None,
            "sector": v.sector if v else None,
        })
    moves = [r["change_pct"] for r in rows if r["change_pct"] is not None]
    try:
        h = heat_of(client, plate_code)
        week = week_moves(session, [plate_code]).get(plate_code)
    except MoomooError:
        h, week = None, None
    return {
        "description": (h or {}).get("description"),
        "rank": (h or {}).get("rank"),
        "rank_of": (h or {}).get("of"),
        "week_pct": week,
        "code": plate_code,
        "name": clean_name(name),
        "size": len(rows),
        "avg_change_pct": round(sum(moves) / len(moves), 2) if moves else None,
        "up": sum(1 for x in moves if x > 0),
        "down": sum(1 for x in moves if x < 0),
        "members": fold(rows),
    }


# ---------------------------------------------------------------- momentum

def _peek(client, key: str):
    """A cached value WITHOUT fetching (memory, then the persisted copy)."""
    hit = client._cache.get(key)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    from . import api_cache

    stored = api_cache.load(key)
    if stored is None:
        return None
    value, expires_at = stored
    client._cache[key] = (time.monotonic() + max(0.0, expires_at - time.time()), value)
    return value


def heat(client) -> list[dict]:
    """moomoo's concept heat map (today): plate, name, change, breadth,
    leader and its description. Cached 5 min."""

    def fetch() -> list[dict]:
        df, *_ = client.extra("get_heat_map_data", Market.US, count=200, plate_type=HeatMapPlateType.CONCEPT)
        out = []
        for r in df.to_dict("records") if df is not None else []:
            desc = str(r.get("description") or "").strip()
            out.append({
                "code": str(r.get("plate")),
                "name": str(r.get("plate_name") or ""),
                "price": _num(r.get("cur_price")),
                "change_pct": _num(r.get("change_rate")),
                "up": int(r.get("rise_count") or 0),
                "down": int(r.get("fall_count") or 0),
                "leader": r.get("leader_stock") or None,
                "description": None if desc in ("", "N/A") else desc,
            })
        return out

    return client._cached("theme_heat", 300.0, fetch)


def _us_day() -> str:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    return datetime.now(ZoneInfo("America/New_York")).date().isoformat()


def save_daily(session: Session, rows: list[dict], day: str | None = None) -> None:
    from ..db.models import ThemeDaily

    day = day or _us_day()
    for r in rows:
        if r["price"] is None:
            continue
        row = session.get(ThemeDaily, (r["code"], day))
        if row is None:
            session.add(ThemeDaily(plate_code=r["code"], day=day, price=r["price"], change_pct=r["change_pct"]))
        else:
            row.price, row.change_pct = r["price"], r["change_pct"]
    session.commit()


def week_moves(session: Session, codes: list[str], today: str | None = None) -> dict[str, float]:
    """% move from the level saved about a week ago: the newest saved day at
    least 7 calendar days back; else the oldest saved day if it is 4+ days old."""
    from datetime import date, timedelta

    from ..db.models import ThemeDaily

    t = date.fromisoformat(today or _us_day())
    cut = (t - timedelta(days=7)).isoformat()
    by: dict[str, list] = {}
    for r in session.scalars(select(ThemeDaily).where(ThemeDaily.plate_code.in_(codes))).all():
        by.setdefault(r.plate_code, []).append(r)
    out: dict[str, float] = {}
    for code, rs in by.items():
        rs.sort(key=lambda r: r.day)
        now = rs[-1]
        old = [r for r in rs if r.day <= cut]
        base = old[-1] if old else (rs[0] if (t - date.fromisoformat(rs[0].day)).days >= 4 else None)
        if base is not None and base is not now and base.price:
            out[code] = round((now.price / base.price - 1) * 100, 2)
    return out


def momentum(client, session: Session) -> list[dict]:
    """Every theme / basket on today's heat map with its day and week move,
    breadth and leader; hottest first."""
    rows = heat(client)
    try:
        save_daily(session, rows)
    except Exception as exc:  # noqa: BLE001 - history is a nicety; today still shows
        log.info("theme_daily save skipped: %s", exc)
        session.rollback()
    weeks = week_moves(session, [r["code"] for r in rows])
    out = []
    for r in rows:
        kind = classify(r["name"], "CONCEPT")
        if kind is None:
            continue
        out.append({
            "code": r["code"], "name": clean_name(r["name"]), "kind": kind,
            "change_pct": r["change_pct"], "week_pct": weeks.get(r["code"]),
            "up": r["up"], "down": r["down"], "leader": r["leader"],
            "size": _known_size(client, r["code"]),
        })
    out.sort(key=lambda x: -(x["change_pct"] if x["change_pct"] is not None else -1e9))
    return out


def heat_of(client, plate_code: str) -> dict | None:
    """Today's heat-map row for one theme (description, move, rank), or None."""
    rows = [r for r in heat(client) if classify(r["name"], "CONCEPT")]
    ranked = sorted(rows, key=lambda r: -(r["change_pct"] if r["change_pct"] is not None else -1e9))
    for i, r in enumerate(ranked):
        if r["code"] == plate_code:
            return {**r, "rank": i + 1, "of": len(ranked)}
    return None


# ---------------------------------------------------------------- exposure

_plate_pending: set[str] = set()
_plate_worker: threading.Thread | None = None


def _fill_plates(client) -> None:
    global _plate_worker
    while True:
        with _size_lock:
            if not _plate_pending:
                _plate_worker = None
                return
            code = _plate_pending.pop()
        client.owner_plates(code)  # never raises; caches only a success
        time.sleep(PACE_S)


def queue_plates(client, codes: list[str]) -> None:
    global _plate_worker
    with _size_lock:
        _plate_pending.update(codes)
        if _plate_worker is None and _plate_pending:
            _plate_worker = threading.Thread(target=_fill_plates, args=(client,), daemon=True, name="theme-plates")
            _plate_worker.start()


def exposure(client, account: str) -> dict:
    """Share of the account's stock value in each theme. A holding's themes
    come from its cached plates; uncached ones are fetched in the background
    (paced) and listed as `pending` until then."""
    positions = [p for p in client.positions(account) if (p.get("qty") or 0) > 0]
    total = sum(abs(_num(p.get("market_val")) or 0) for p in positions)
    themes: dict[str, dict] = {}
    pending: list[str] = []
    covered = 0.0
    for p in positions:
        code, val = p["code"], abs(_num(p.get("market_val")) or 0)
        plates = _peek(client, f"plates:{code}")
        if plates is None:
            pending.append(code)
            continue
        covered += val
        seen: set[str] = set()
        for pl in plates:
            if classify(pl["name"], pl["type"]) != "theme":
                continue
            k = _key(pl["name"])
            if k in seen:
                continue
            seen.add(k)
            t = themes.setdefault(k, {"code": pl["code"], "name": clean_name(pl["name"]), "value": 0.0, "stocks": []})
            t["value"] += val
            t["stocks"].append(code)
    if pending:
        queue_plates(client, pending)
    rows = sorted(themes.values(), key=lambda t: -t["value"])
    for t in rows:
        t["pct"] = round(t["value"] / total * 100, 1) if total else 0.0
        t["value"] = round(t["value"], 2)
    return {
        "total_value": round(total, 2),
        "covered_pct": round(covered / total * 100, 1) if total else 0.0,
        "pending": pending,
        "positions": len(positions),
        "themes": rows,
    }


# ---------------------------------------------------------------- peers

def industry_peers(client, code: str, limit: int = 8) -> dict:
    """The stock and the `limit - 1` members of its moomoo INDUSTRY plate
    closest to it in size (market cap), biggest first; micro-caps left out,
    so a giant in a small plate may get only a few. One plate read (a
    week's cache) and one snapshot of the members."""
    industries = {p["code"] for p in client.industry_plates()}
    plates = [p for p in client.owner_plates(code) if p["type"] == "INDUSTRY" or p["code"] in industries]
    if not plates:
        return {"plate": None, "plate_code": None, "size": 0, "codes": [code]}
    plate = plates[0]
    members = fold([m["code"] for m in client.plate_members(plate["code"]) if m["code"].startswith("US.")], subject=code)
    quotes = client.quotes(list(dict.fromkeys([code, *members])))
    cap = {c: _num((quotes.get(c) or {}).get("total_market_val")) for c in [code, *members]}
    mine = cap.get(code)
    # a micro-cap is no peer for a giant: at least $2B and 1% of its size
    floor = max(2e9, (mine or 0) / 100)
    others = [c for c in members if c != code and (cap.get(c) or 0) >= floor]
    if mine:
        others.sort(key=lambda c: abs(math.log(cap[c] / mine)))
    else:
        others.sort(key=lambda c: -cap[c])
    pick = sorted([code, *others[: limit - 1]], key=lambda c: -(cap.get(c) or 0))
    return {"plate": clean_name(plate["name"]), "plate_code": plate["code"], "size": len(members), "codes": pick}


def peers(client, code: str, limit: int = 8) -> list[dict]:
    """The stocks sharing the most themes with `code` (saved member lists
    only; a theme whose members aren't cached yet is skipped and queued)."""
    mine = stock_themes(client, code)["themes"]
    counts: dict[str, dict] = {}
    unknown = []
    for t in mine:
        members = _peek(client, f"platemem:{t['code']}")
        if members is None:
            unknown.append(t["code"])
            continue
        for m in members:
            c = m.get("code")
            if not c or c == code:
                continue
            e = counts.setdefault(c, {"code": c, "name": m.get("name") or None, "shared": []})
            e["shared"].append(t["name"])
    if unknown:
        queue_sizes(client, unknown)
    rows = fold(sorted(counts.values(), key=lambda e: (-len(e["shared"]), e["code"])), subject=code)
    return [{**e, "count": len(e["shared"])} for e in rows if len(e["shared"]) >= 2][:limit]
