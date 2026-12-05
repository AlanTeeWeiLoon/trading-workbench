"""Leveraged twins: a blurred pick that is a 2× / 3× ETF on a name he holds.

Mentor sometimes buys a single-stock leveraged ETF beside the stock itself (on
2026-10-08 he opened NOW 700 @ 138.94 and NOWL 5,000 @ 7.50 in the same story).
The decoder's screen is moomoo's STOCK screener — an ETF has no market cap and
never fails or passes it, it simply isn't there — so a twin can only be found
from what it does: it moves about 2-3× the underlying, story after story.

  underlyings()  names whose price we know at each story: the rows he shows in
                 the clear (the story anchors), his other picks (revealed, or a
                 lead of 50%+), and his open logged trades.
  twins()        for each underlying with a known leveraged ETF, the fit of this
                 pick's story-to-story moves against it: beta (through the
                 origin, on log moves) and the correlation. A beta of 1.5-3.6
                 with a correlation of 0.7+ over 2+ moves (and enough movement
                 to read) is a match.

The ETF list is curated (moomoo has no leveraged-ETF plate); the router keeps
only ETFs whose live price sits near his cost before any bar is downloaded.
"""
from __future__ import annotations

import json
import math

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import TraderPending, TraderTrade
from .kline_service import read_cached

# Single-stock leveraged LONG ETFs: underlying → [(ETF, multiple)]. Unknown or
# delisted tickers are harmless: they fail the live-price check and drop out.
LEVERAGED: dict[str, list[tuple[str, int]]] = {
    "NVDA": [("NVDL", 2), ("NVDU", 2), ("NVDX", 2)],
    "TSLA": [("TSLL", 2), ("TSLT", 2)],
    "AMD": [("AMDL", 2)],
    "PLTR": [("PLTU", 2), ("PTIR", 2)],
    "NOW": [("NOWL", 2)],
    "META": [("METU", 2), ("FBL", 2)],
    "AMZN": [("AMZU", 2)],
    "AAPL": [("AAPU", 2)],
    "MSFT": [("MSFU", 2)],
    "GOOGL": [("GGLL", 2)],
    "AVGO": [("AVL", 2)],
    "MU": [("MUU", 2)],
    "TSM": [("TSMX", 2)],
    "NFLX": [("NFXL", 2)],
    "COIN": [("CONL", 2)],
    "MSTR": [("MSTU", 2), ("MSTX", 2)],
    "HOOD": [("HOOG", 2)],
    "SMCI": [("SMCX", 2)],
    "UBER": [("UBRL", 2)],
    "ARM": [("ARMG", 2)],
    "CRWD": [("CRWL", 2)],
    "PANW": [("PALU", 2)],
    "SHOP": [("SHPU", 2)],
    "RKLB": [("RKLX", 2)],
    "IONQ": [("IONX", 2)],
    "OKLO": [("OKLL", 2)],
    "SOFI": [("SOFX", 2)],
    "BABA": [("BABX", 2)],
    "LLY": [("ELIL", 2)],
}
ETF_TO_UNDERLYING = {etf: (u, m) for u, xs in LEVERAGED.items() for etf, m in xs}

BETA_RANGE = (1.5, 3.6)
MIN_CORR = 0.7
MISMATCH_BETA = (1.0, 4.5)  # outside this, it clearly isn't a 2-3x twin
MISMATCH_CORR = 0.3
MIN_MOVES = 2
MIN_UNDER_MOVE = 1.5  # % of total absolute underlying movement needed to read a beta
MATCH_BOOST = 25.0  # likelihood multiplier for a co-moving twin
MISMATCH_CUT = 0.2  # … and for one whose moves clearly disagree
TWIN_SCORE = 55  # prior score (the decoder's 0-100 scale) for an ETF twin
LEAD_MIN = 0.5  # another pick's lead counts as known at 50%+

_sym = lambda code: code.split(".", 1)[-1].upper()  # noqa: E731


def _key(o: dict, story_date: str) -> str:
    """One story → one key, shared by every pick it shows."""
    return f"{','.join(o['sessions']) or story_date}|{o.get('posted_at') or 'first'}"


def _closes(session: Session, code: str, start: str) -> dict[str, float]:
    return {str(r.time_key)[:10]: r.close for r in read_cached(session, code, start, "K_DAY")}


def underlyings(session: Session, p: TraderPending, obs: list[dict]) -> dict[str, dict[str, float]]:
    """{underlying code: {story key: price}} for names with a leveraged ETF.
    Prices come from the same story (anchors, other picks' rows) when shown,
    else the session's daily close (stories are mostly after hours)."""
    from .trader_story import observations  # cycle-free at call time

    series: dict[str, dict[str, float]] = {}

    def put(code: str, key: str, price: float | None) -> None:
        if price and _sym(code) in LEVERAGED:
            series.setdefault(f"US.{_sym(code)}", {})[key] = float(price)

    for o in obs:
        for a in o.get("anchors") or []:
            put(a["code"], _key(o, p.story_date), a.get("price"))
    # His other picks: the revealed name, or a strong lead, priced at each story.
    others = session.execute(
        select(TraderPending).where(TraderPending.trader == p.trader, TraderPending.id != p.id,
                                    TraderPending.status.in_(("open", "revealed")))
    ).scalars().all()
    for q in others:
        code = q.revealed_code if q.status == "revealed" else None
        if not code and q.evidence_json:
            try:
                ev = json.loads(q.evidence_json)
                lead = next((c for c in ev.get("candidates") or [] if not c.get("unchecked")), None)
                if lead and lead.get("prob", 0) >= LEAD_MIN:
                    code = lead["code"]
            except (ValueError, TypeError):
                pass
        if not code:
            continue
        for o in observations(session, q):
            put(code, _key(o, q.story_date), o["price"])
    # Open logged trades: priced from cached daily closes.
    start = min((d for o in obs for d in o["sessions"]), default=p.story_date)
    held = session.execute(
        select(TraderTrade.code).where(TraderTrade.trader == p.trader, TraderTrade.status == "open")
    ).scalars().all()
    for code in set(held) | set(series):
        closes = _closes(session, f"US.{_sym(code)}", start) if _sym(code) in LEVERAGED else {}
        for o in obs:
            k = _key(o, p.story_date)
            d = o["sessions"][0] if o["sessions"] else p.story_date
            if d in closes and k not in series.get(f"US.{_sym(code)}", {}):
                put(code, k, closes[d])
    return series


def fit(xs: list[float], us: list[float]) -> dict | None:
    """Beta / correlation of log moves (pick vs underlying), or None if too few."""
    if len(xs) < MIN_MOVES + 1:
        return None
    rx = [math.log(b / a) * 100 for a, b in zip(xs, xs[1:])]
    ru = [math.log(b / a) * 100 for a, b in zip(us, us[1:])]
    suu = sum(u * u for u in ru)
    if suu == 0:
        return None
    beta = sum(x * u for x, u in zip(rx, ru)) / suu
    mx, mu = sum(rx) / len(rx), sum(ru) / len(ru)
    vx = sum((x - mx) ** 2 for x in rx)
    vu = sum((u - mu) ** 2 for u in ru)
    corr = sum((x - mx) * (u - mu) for x, u in zip(rx, ru)) / math.sqrt(vx * vu) if vx and vu else 0.0
    return {"beta": round(beta, 2), "corr": round(corr, 2), "moves": len(rx),
            "under_move": round(sum(abs(u) for u in ru), 1)}


def twins(session: Session, p: TraderPending, obs: list[dict]) -> list[dict]:
    """Every leveraged ETF of a known underlying, with its co-movement verdict:
    status match | mismatch | unread (too few / too small moves)."""
    out = []
    mine = {_key(o, p.story_date): o["price"] for o in obs if o.get("price")}
    for ucode, ser in underlyings(session, p, obs).items():
        keys = [k for k in mine if k in ser]
        f = fit([mine[k] for k in keys], [ser[k] for k in keys])
        for etf, mult in LEVERAGED[_sym(ucode)]:
            if f and f["moves"] >= MIN_MOVES and f["under_move"] >= MIN_UNDER_MOVE:
                ok = BETA_RANGE[0] <= f["beta"] <= BETA_RANGE[1] and f["corr"] >= MIN_CORR
                # only a clear disagreement counts against it; a borderline fit
                # on a few stories (beta 1.48 after 3) stays unread
                bad = f["beta"] < MISMATCH_BETA[0] or f["beta"] > MISMATCH_BETA[1] or f["corr"] < MISMATCH_CORR
                status = "match" if ok else "mismatch" if bad else "unread"
            else:
                status = "unread"
            out.append({"code": f"US.{etf}", "name": f"{etf} · {mult}× {_sym(ucode)}", "underlying": ucode,
                        "mult": mult, "fit": f, "status": status})
    return out


def detail(t: dict) -> str:
    f = t["fit"]
    u = _sym(t["underlying"])
    if not f:
        return f"{t['mult']}× ETF on {u} (one of his names) — not enough stories yet to compare moves"
    return (f"moves {f['beta']:g}× {u} across {f['moves']} story moves (corr {f['corr']:g})"
            + (" — tracks like a leveraged twin" if t["status"] == "match"
               else " — doesn't move like a leveraged twin" if t["status"] == "mismatch" else " — too little movement to judge"))
