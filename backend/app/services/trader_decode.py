"""Decode a blurred pick: which US stock is the position a trader is hiding?

Mentor blurs a new name until it moves ±5% from his cost, so while it's blurred
the price sits within ~5% of cost, and the story shows the price at that
moment. Candidates come from ONE moomoo server-side screen (no history quota):
the price band, a real company size, and the shape of his entries measured on
42 disclosed trades (services/trader_service.py) — an EMA uptrend, 3-55% under
the 52-week high, a 5-day range of 6%+. Each candidate is then scored on the rest of his pattern:

  price match   how close it trades to the price the story showed (fresh story)
  traded cost   the cached daily bars show it traded at his cost in the 5
                sessions up to the story (only when bars are cached — never a
                download; an uncached name is "unchecked", a cached one that
                never touched his cost is all but ruled out)
  EMA30 zone    price -3%..+8% of EMA30 (he buys the turn off EMA30)
  near EMA20    0-6% above EMA20 (never chased)
  volatile      a 5-day range of 12%+ (his names move 4%+ a day)
  up today      a green day (his Turn-Up Day rule, the one that separated wins)
  sweet spot    7-35% under the 52-week high
  his sector    in a sector his recent posts call strong (his Journal)

A clear leader that meets most of it becomes a Suggested Setup, framed with his
own measured numbers: stop ~5% under his cost, first target ~+11% (his median
win). It's his pattern, not advice.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import TraderPending
from .kline_service import read_cached

MAX_CANDIDATES = 12
_WEIGHTS = {"price_match": 30, "traded_cost": 25, "ema30_zone": 15, "near_ema20": 10,
            "volatile": 10, "up_today": 5, "sweet_spot": 5}
CHECK_LABELS = {
    "price_match": "Story Price",
    "traded_cost": "Traded At His Cost",
    "ema30_zone": "EMA30 Zone",
    "near_ema20": "Near EMA20",
    "volatile": "Volatile",
    "up_today": "Up Today",
    "sweet_spot": "Below the High",
    "his_sector": "His Sector",
}
# His Sector: a candidate in a sector his recent posts favour (healthcare in
# his October recap). A nudge, not a verdict: worth less than his entry shape.
SECTOR_POINTS = 10
SECTOR_TOP = 8  # candidates whose industry is read (one plate call each)
SECTOR_AFTER_DAYS = 7  # a post this soon after the pick's story still counts
SUGGEST_MIN = 70  # score a leader needs for a Suggested Setup
SUGGEST_LEAD = 10  # ... and its lead over #2


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def screen_spec(cost: float, last: float | None) -> dict:
    lo = min(cost, last or cost) * 0.95
    hi = max(cost, last or cost) * 1.05
    return {
        "market": "US",
        "num": 200,
        "filters": [
            {"family": "simple", "field": "CUR_PRICE", "min": round(lo, 2), "max": round(hi, 2)},
            {"family": "simple", "field": "MARKET_VAL", "min": 150_000_000},
            {"family": "simple", "field": "CUR_PRICE_TO_HIGHEST52_WEEKS_RATIO", "min": -55, "max": -3},
            {"family": "indicator", "field1": "EMA20", "field2": "EMA60", "relation": "MORE", "ktype": "K_DAY"},
            {"family": "indicator", "field1": "EMA60", "field2": "EMA120", "relation": "MORE", "ktype": "K_DAY"},
            {"family": "indicator", "field1": "EMA30", "field2": "VALUE", "relation": "MORE", "value": 0, "ktype": "K_DAY"},
            # a 5-day range under 6% is a utility / a bank, never one of his names
            {"family": "accumulate", "field": "AMPLITUDE", "days": 5, "min": 6, "max": 1000},
            {"family": "accumulate", "field": "CHANGE_RATE", "days": 1, "min": -100, "max": 100},
        ],
    }


def _otc(code: str, v: dict) -> bool:
    """OTC ADRs / foreign ordinaries (5-letter ...Y / ...F) and untraded rows —
    not what he buys, and they flood the price band."""
    sym = code.split(".", 1)[-1]
    return (len(sym) == 5 and sym[-1] in "YF") or not v.get("amplitude")


def _traded_cost(session: Session, code: str, cost: float, story: str) -> bool | None:
    """True/False from cached bars (5 sessions up to the story), None if uncached."""
    start = (date.fromisoformat(story) - timedelta(days=14)).isoformat()
    rows = [r for r in read_cached(session, code, start, "K_DAY") if str(r.time_key)[:10] <= story]
    if not rows:
        return None
    if str(rows[-1].time_key)[:10] < (date.fromisoformat(story) - timedelta(days=5)).isoformat():
        return None  # the cache stops before the window — can't tell
    return any(r.low * 0.995 <= cost <= r.high * 1.005 for r in rows[-5:])


def score(row: dict, p: TraderPending, traded: bool | None, story_age: int) -> dict:
    v = row["values"]
    price = v.get("cur_price") or 0.0
    e20, e30 = v.get("ema20") or 0.0, v.get("ema30") or 0.0
    off = v.get("cur_price_to_highest52_weeks_ratio")
    amp, chg = v.get("amplitude") or 0.0, v.get("change_rate") or 0.0
    pct = lambda a, b: (a / b - 1) * 100 if b else 0.0  # noqa: E731
    checks: dict[str, dict] = {}
    pts = 0.0
    # Story price: only a fresh story pins today's price; older ones drift.
    if p.last_price:
        gap = abs(pct(price, p.last_price))
        tol = 1.0 + 1.5 * min(story_age, 5)
        frac = max(0.0, 1 - gap / tol)
        pts += _WEIGHTS["price_match"] * frac
        checks["price_match"] = {"ok": gap <= tol / 2, "value": f"{pct(price, p.last_price):+.1f}% vs story {p.last_price:g}"}
    if traded is True:
        pts += _WEIGHTS["traded_cost"]
        checks["traded_cost"] = {"ok": True, "value": f"traded at {p.cost:g} by {p.story_date}"}
    elif traded is False:
        pts -= 30
        checks["traded_cost"] = {"ok": False, "value": f"never at {p.cost:g} in the 5 sessions up to the story"}
    else:
        checks["traded_cost"] = {"ok": None, "value": "no saved bars — unchecked"}
    for key, ok, val in (
        ("ema30_zone", -3 <= pct(price, e30) <= 8, f"{pct(price, e30):+.1f}% vs EMA30"),
        ("near_ema20", 0 <= pct(price, e20) <= 6, f"{pct(price, e20):+.1f}% vs EMA20"),
        ("volatile", amp >= 12, f"5-day range {amp:.0f}%"),
        ("up_today", chg > 0, f"{chg:+.1f}% today"),
        ("sweet_spot", off is not None and -35 <= off <= -7, f"{off:.0f}% from the 52w high" if off is not None else "—"),
    ):
        if ok:
            pts += _WEIGHTS[key]
        checks[key] = {"ok": ok, "value": val}
    return {
        "code": row["code"], "name": row.get("name"), "price": price,
        "score": max(0, round(pts)), "checks": checks,
        "met": sum(1 for c in checks.values() if c["ok"]),
        "of": len(checks),
    }


PATTERN_MIN_BARS = 200  # a real 52-week high and a settled EMA30 need about a year of bars


def bar_values(rows: list) -> dict | None:
    """The screen's fields rebuilt from saved daily bars (as of the last bar)."""
    if len(rows) < PATTERN_MIN_BARS:
        return None

    def ema(n: int) -> float:
        k, e = 2 / (n + 1), rows[0].close
        for r in rows[1:]:
            e = r.close * k + e * (1 - k)
        return e

    last, week = rows[-1], rows[-5:]
    hi52 = max(r.high for r in rows[-252:])
    return {
        "cur_price": last.close, "ema20": ema(20), "ema30": ema(30),
        "cur_price_to_highest52_weeks_ratio": (last.close / hi52 - 1) * 100,
        "amplitude": (max(r.high for r in week) - min(r.low for r in week)) / rows[-6].close * 100,
        "change_rate": (last.close / rows[-2].close - 1) * 100,
    }


def pattern_from_bars(session: Session, p: TraderPending, code: str, name: str | None = None) -> dict | None:
    """His pattern checks for a name today's screen does not list, from its
    saved daily bars (never a download). The screen drops a stock the day it
    sits within 3% of its 52-week high or its 5-day range falls under 6%, so a
    leader the stories picked out can lose its checks: this keeps them on the
    card. None when under a year of bars is saved."""
    start = (date.fromisoformat(p.story_date) - timedelta(days=420)).isoformat()
    rows = read_cached(session, code, start, "K_DAY")
    v = bar_values(rows)
    if v is None:
        return None
    out = score({"code": code, "name": name, "values": v}, p, _traded_cost(session, code, p.cost, p.story_date), 0)
    out["checks"].pop("price_match", None)  # the stories test the price, far more closely
    out["met"] = sum(1 for c in out["checks"].values() if c["ok"])
    out["of"] = len(out["checks"])
    out["asof"] = str(rows[-1].time_key)[:10]
    return out


def _sector_boost(client, session: Session, p: TraderPending, cands: list[dict]) -> list[str]:
    """His Sector: the sectors his recent posts call strong (Journal market
    views / recaps, as of the pick's story). A candidate whose moomoo industry
    plates fall in one of them gets SECTOR_POINTS. The plates are read for the
    leading candidates only (cached a week). Returns the sectors used."""
    from . import trader_journal as J

    # a view posted a few days after the buy still explains it ("I've been
    # looking at healthcare charts these past days")
    asof = date.fromisoformat(p.story_date) + timedelta(days=SECTOR_AFTER_DAYS)
    try:
        stories = J.load_stories(session, p.trader)
    except Exception:  # noqa: BLE001 - the nudge must never break a decode
        return []
    items = [e for e in J.entries(stories) if e["date"] and e["date"] <= asof.isoformat()]
    sectors = [s["sector"] for s in J.hot_sectors(items, asof)["sectors"]]
    if not sectors:
        return []
    for c in cands:
        try:
            hit = J.sector_match(client.owner_plates(c["code"]), sectors)
        except Exception:  # noqa: BLE001 - a throttled plate read just leaves it unchecked
            c["checks"]["his_sector"] = {"ok": None, "value": "industry not read"}
            continue
        if hit:
            c["score"] += SECTOR_POINTS
            c["met"] += 1
        c["of"] += 1
        c["checks"]["his_sector"] = {"ok": bool(hit), "value": f"in {hit}" if hit else f"not in {', '.join(sectors)}"}
    return sectors


def decode(client, session: Session, p: TraderPending, today: date | None = None) -> dict:
    today = today or date.today()
    story_age = max(0, (today - date.fromisoformat(p.story_date)).days)
    spec = screen_spec(p.cost, p.last_price)
    res = client.stock_filter(spec)
    rows = [r for r in (res.get("rows") or []) if not _otc(r["code"], r.get("values") or {})]
    cands = [score(r, p, _traded_cost(session, r["code"], p.cost, p.story_date), story_age) for r in rows]
    cands.sort(key=lambda c: (-c["score"], c["code"]))
    hot = _sector_boost(client, session, p, cands[:SECTOR_TOP])
    cands.sort(key=lambda c: (-c["score"], c["code"]))
    top = cands[:MAX_CANDIDATES]
    suggestion = None
    if top and top[0]["score"] >= SUGGEST_MIN and (len(top) == 1 or top[0]["score"] - top[1]["score"] >= SUGGEST_LEAD):
        c = top[0]
        stop = round(p.cost * 0.95, 2)
        target = round(p.cost * 1.11, 2)
        risk = c["price"] - stop
        suggestion = {
            "code": c["code"], "name": c["name"], "entry": c["price"], "stop": stop, "target": target,
            "rr": round((target - c["price"]) / risk, 1) if risk > 0 else None,
            "why": f"{c['met']} of {c['of']} of his entry checks, {c['score'] - (top[1]['score'] if len(top) > 1 else 0)} points clear of #2",
        }
    out = {
        "decoded_at": _now(),
        "band": [spec["filters"][0]["min"], spec["filters"][0]["max"]],
        "screened": len(rows),
        "size": round(p.cost * p.qty) if p.qty else None,
        "candidates": top,
        "suggestion": suggestion,
        "hot_sectors": hot,
    }
    p.result_json = json.dumps(out, separators=(",", ":"))
    p.decoded_at = out["decoded_at"]
    p.updated_at = out["decoded_at"]
    return out


def to_out(p: TraderPending) -> dict:
    try:
        res = json.loads(p.result_json) if p.result_json else None
    except (ValueError, TypeError):
        res = None
    try:
        ev = json.loads(p.evidence_json) if p.evidence_json else None
    except (ValueError, TypeError):
        ev = None
    return {
        "id": p.id, "trader": p.trader, "story_date": p.story_date, "qty": p.qty, "cost": p.cost,
        "last_price": p.last_price, "note": p.note, "status": p.status,
        "images": [f"/api/trader_media/{p.id}/{n}" for n in (json.loads(p.images_json) if p.images_json else [])],
        "revealed_code": p.revealed_code, "revealed_rank": p.revealed_rank,
        "decoded_at": p.decoded_at, "result": res, "evidence": ev,
    }


def board(session: Session, trader: str) -> dict:
    rows = session.execute(
        select(TraderPending).where(TraderPending.trader == trader).order_by(TraderPending.story_date.desc(), TraderPending.id.desc())
    ).scalars().all()
    revealed = [r for r in rows if r.status == "revealed"]
    return {
        "pending": [to_out(r) for r in rows],
        "accuracy": {
            "revealed": len(revealed),
            "top1": sum(1 for r in revealed if r.revealed_rank == 1),
            "top3": sum(1 for r in revealed if r.revealed_rank is not None and r.revealed_rank <= 3),
        },
    }


def reveal(p: TraderPending, code: str, session: Session | None = None) -> None:
    """Record the revealed name and the decoder's rank for it; with a session,
    also log it in his trade log as an open position (his cost and size, entered
    on the story date - estimated - and revealed today)."""
    code = code.strip().upper()
    code = code if "." in code else f"US.{code}"
    res = to_out(p)["result"] or {}
    ranks = [i + 1 for i, c in enumerate(res.get("candidates") or []) if c["code"] == code]
    p.status = "revealed"
    p.revealed_code = code
    p.revealed_rank = ranks[0] if ranks else None
    p.updated_at = _now()
    if session is not None:
        from . import trader_service as T
        from .trader_twins import ETF_TO_UNDERLYING

        sym = code.split(".", 1)[-1]
        twin = ETF_TO_UNDERLYING.get(sym)
        T.upsert(session, p.trader, [{
            "code": code, "entry_price": p.cost, "entry_date": p.story_date, "date_estimated": True,
            "qty": p.qty, "status": "open", "revealed_date": date.today().isoformat(),
            **({"name": f"{twin[1]}x {twin[0]} ETF"} if twin else {}),
            "note": f"Blurred pick #{p.id} (story {p.story_date}), revealed {date.today().isoformat()}.",
        }], commit=False)
