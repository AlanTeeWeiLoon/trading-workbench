"""Mentor's Journal: the posts that aren't a holdings screen.

Besides his holdings stories, Mentor posts trade reviews ("the NOW miss cost me
50k MYR, here's why I held"), monthly recaps (return, P&L, the sectors he likes)
and market views. The screenshot reader (trader_story.read_story) labels every
upload with a `kind` and fills `journal` from the caption; this module turns
those into:

  entries()       the Journal, newest first, one entry per post (a post
                  screenshotted twice, scrolled, is one entry: same caption)
  reflections()   each trade review linked to the logged trade it's about
  recaps()        his monthly recaps in order, so his return reads as a trend
  hot_sectors()   the sectors his latest views favour (feeds the decoder)
  earnings_habit() did holding through earnings work for him? His own trades,
                  split by whether a report fell inside the hold

Everything is read from saved rows; the only moomoo call is the earnings-date
check, which runs on request (earnings_dates()).
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import TraderStory, TraderTrade

KINDS = ("holdings", "trade_review", "monthly_recap", "market_view", "other")
HOT_DAYS = 45  # a market view older than this no longer steers the decoder
CAPTION_KEY_CHARS = 120

# moomoo industry plates → the reader's sector names (services/trader_story.SECTORS)
_SECTOR_WORDS = {
    "Healthcare": r"health|medical|hospital|pharma|drug|biotech|life science|diagnos|医疗|醫療|医药|醫藥|生物|制药|製藥",
    "Biotech": r"biotech|biolog|genom|生物科技|生物技术",
    "Technology": r"tech|software|semiconductor|computer|internet|electronic|科技|软件|軟件|半导体|半導體",
    "Semiconductors": r"semiconductor|chip|半导体|半導體|芯片|晶片",
    "Software": r"software|saas|cloud|软件|軟件|云",
    "AI": r"\bai\b|artificial intelligence|人工智能",
    "Financials": r"bank|financ|insur|broker|capital market|银行|銀行|金融|保险|保險|券商",
    "Crypto": r"crypto|bitcoin|blockchain|加密|比特币|區塊鏈|区块链",
    "Energy": r"energy|oil|gas|petrol|能源|石油|天然气",
    "Nuclear": r"nuclear|uranium|核能|核电|铀",
    "Utilities": r"utilit|electric power|公用事业|電力|电力",
    "Industrials": r"industrial|machinery|aerospace|transport|工业|工業|机械",
    "Space": r"space|satellite|航天|太空|卫星",
    "Defense": r"defen[cs]e|military|国防|軍工|军工",
    "Quantum": r"quantum|量子",
    "Consumer": r"consumer|retail|restaurant|apparel|消费|消費|零售",
    "Communication": r"communication|media|telecom|entertainment|通讯|通訊|传媒|媒體",
    "Materials": r"material|chemical|metal|mining|steel|材料|化工|金属|矿",
    "Real Estate": r"real estate|reit|房地产|房地產",
}



def hashtag_tickers(tickers: list[str], caption: str) -> list[str]:
    """His own #hashtags are the tickers as he wrote them: one the reader
    shortened ("#unhg" read as UNH, the stock, not the 2x ETF) is replaced by
    the hashtag, and hashtags the reader missed are added."""
    tags = [m.upper() for m in re.findall(r"#([A-Za-z][A-Za-z.]{0,9})(?![A-Za-z])", caption or "")]
    out = {t for t in tickers if not any(g != t and g.startswith(t) for g in tags)}
    return sorted(out | set(tags))

def caption_key(caption: str | None) -> str | None:
    """The same post read from two screenshots: his caption, normalised (the
    username prefix, spaces and punctuation dropped), first 120 characters."""
    s = re.sub(r"^\s*@mentor-academy\s*", "", caption or "", flags=re.I)
    s = re.sub(r"[\W_]+", "", s, flags=re.UNICODE).lower()[:CAPTION_KEY_CHARS]
    return hashlib.sha1(s.encode()).hexdigest()[:16] if len(s) >= 20 else None


def kind_of(read: dict) -> str:
    """The reader's label, or for an upload read before labels existed: a
    holdings screen when any row shows shares or a cost. A row with BOTH
    shares and an average cost is a holdings screen whatever the label says (a
    story announcing a sale is still his holdings: "#now hit $118, sold all"
    over the VOO row)."""
    rows = read.get("rows") or []
    if any(r.get("qty") and r.get("cost") for r in rows):
        return "holdings"
    k = read.get("kind")
    if k in KINDS:
        return k
    return "holdings" if any(r.get("qty") or r.get("cost") for r in rows) else "other"


def merge_read(old: dict, new: dict) -> dict:
    """Two screenshots of one post: keep the fuller of each field (the longer
    caption, a visible age, any rows, journal fields one of them missed)."""
    out = dict(old)
    if len(new.get("caption") or "") > len(old.get("caption") or ""):
        out["caption"] = new["caption"]
    if not old.get("posted_ago") and new.get("posted_ago"):
        out["posted_ago"], out["clock"] = new["posted_ago"], new.get("clock")
    if not old.get("rows") and new.get("rows"):
        out["rows"] = new["rows"]
    if kind_of(old) == "other" and kind_of(new) != "other":
        out["kind"] = new.get("kind")
    oj, nj = old.get("journal") or {}, new.get("journal") or {}
    if oj or nj:
        out["journal"] = {k: oj.get(k) if oj.get(k) not in (None, [], "") else nj.get(k) for k in {*oj, *nj}}
    return out


def _sym(t: str) -> str:
    return t.strip().upper().split(".")[-1]


def entries(stories: list[dict]) -> list[dict]:
    """The Journal from Story Log rows ({id, kind, story_date, read, journal,
    caption_key, images, ...}). Pure. Duplicates (same caption key) collapse
    into the one with a known date, keeping every screenshot."""
    groups: dict[str, list[dict]] = {}
    for s in stories:
        j = s.get("journal") or {}
        if s.get("kind") in (None, "holdings"):
            # a holdings story joins the Journal only when its caption closes a
            # trade (he states the result), e.g. "#now sold at $118, lost $14,658"
            if not (j.get("summary") and j.get("outcome") in ("win", "loss")):
                continue
            s = {**s, "kind": "trade_review"}
        groups.setdefault(s.get("caption_key") or f"id{s['id']}", []).append(s)
    out = []
    for group in groups.values():
        group.sort(key=lambda s: (s.get("story_date") is None, s["id"]))
        best = group[0]
        j = best.get("journal") or {}
        for other in group[1:]:
            oj = other.get("journal") or {}
            j = {k: j.get(k) if j.get(k) not in (None, [], "") else oj.get(k) for k in {*j, *oj}}
        out.append({
            "id": best["id"],
            "ids": [s["id"] for s in group],
            "kind": best["kind"],
            "date": best.get("story_date"),
            "date_unknown": best.get("story_date") is None,
            "caption": max((s["read"].get("caption") or "" for s in group), key=len) or None,
            "images": [img for s in group for img in s.get("images") or []],
            "summary": j.get("summary"),
            "lesson": j.get("lesson"),
            "tickers": hashtag_tickers(
                [_sym(t) for t in j.get("tickers") or [] if t],
                max((x["read"].get("caption") or "" for x in group), key=len),
            ),
            "outcome": j.get("outcome"),
            "pnl_usd": j.get("pnl_usd"),
            "month": j.get("month"),
            "ytd_return_pct": j.get("ytd_return_pct"),
            "pnl_text": j.get("pnl_text"),
            "sectors_bullish": j.get("sectors_bullish") or [],
            "sectors_bearish": j.get("sectors_bearish") or [],
            "watch": j.get("watch") or [],
        })
    out.sort(key=lambda e: (e["date"] or "", e["id"]), reverse=True)
    return out


def link_trades(items: list[dict], trades: list[dict]) -> None:
    """Point each entry at the logged trades it talks about: per ticker, the
    latest trade entered on or before the post (any, when the date is unknown)."""
    by_sym: dict[str, list[dict]] = {}
    for t in trades:
        by_sym.setdefault(_sym(t["code"]), []).append(t)
    for e in items:
        ids = []
        for sym in e["tickers"]:
            cands = [t for t in by_sym.get(sym, []) if e["date"] is None or t["entry_date"] <= e["date"]]
            if cands:
                ids.append(max(cands, key=lambda t: (t["entry_date"], t["id"]))["id"])
        e["trade_ids"] = ids


def reflections(items: list[dict]) -> dict[int, list[dict]]:
    """trade id → the posts about it, newest first."""
    out: dict[int, list[dict]] = {}
    for e in items:
        for tid in e.get("trade_ids") or []:
            out.setdefault(tid, []).append({k: e[k] for k in ("id", "kind", "date", "summary", "lesson", "outcome", "pnl_usd")})
    return out


def recaps(items: list[dict]) -> list[dict]:
    """His monthly recaps, oldest first: the month and the return he stated."""
    rows = [e for e in items if e["kind"] == "monthly_recap"]
    return sorted(({"month": e["month"] or (e["date"] or "")[:7], "ytd_return_pct": e["ytd_return_pct"],
                    "pnl_text": e["pnl_text"], "id": e["id"]} for e in rows), key=lambda r: r["month"])


def hot_sectors(items: list[dict], today: date | None = None) -> dict:
    """The sectors his recent posts (last HOT_DAYS) call strong, latest first,
    minus any a later post calls weak."""
    today = today or date.today()
    cut = (today - timedelta(days=HOT_DAYS)).isoformat()
    seen: dict[str, dict] = {}
    for e in sorted((e for e in items if e["date"] and e["date"] >= cut), key=lambda e: e["date"]):
        for s in e["sectors_bullish"]:
            seen[s] = {"sector": s, "since": e["date"], "post": e["id"]}
        for s in e["sectors_bearish"]:
            seen.pop(s, None)
    return {"sectors": sorted(seen.values(), key=lambda x: x["since"], reverse=True), "days": HOT_DAYS}


def sector_match(plates: list[dict], sectors: list[str]) -> str | None:
    """The first of `sectors` a stock's moomoo plates (industry first) belong to."""
    names = " ".join(p.get("name") or "" for p in sorted(plates, key=lambda p: p.get("type") != "INDUSTRY")).lower()
    for s in sectors:
        pat = _SECTOR_WORDS.get(s)
        if pat and re.search(pat, names, re.I):
            return s
    return None


def earnings_habit(trades: list[dict], dates: dict[str, list[str]], today: date | None = None) -> dict:
    """His closed trades split by whether an earnings report fell inside the
    hold (entry < report ≤ exit): win rate and average result for each. A trade
    whose stock has no saved report dates is left out and counted."""
    today = today or date.today()
    groups = {"held": [], "avoided": []}
    unchecked = 0
    for t in trades:
        if t["status"] not in ("win", "loss"):
            continue
        ds = dates.get(t["code"])
        if ds is None:
            unchecked += 1
            continue
        end = t.get("exit_date") or today.isoformat()
        inside = any(t["entry_date"] < d <= end for d in ds)
        groups["held" if inside else "avoided"].append(t)

    def side(rows: list[dict]) -> dict:
        w = sum(1 for r in rows if r["status"] == "win")
        res = [r["result_pct"] for r in rows if r.get("result_pct") is not None]
        return {"n": len(rows), "wins": w, "losses": len(rows) - w,
                "win_rate": round(w / len(rows) * 100) if rows else None,
                "avg_pct": round(sum(res) / len(res), 1) if res else None,
                "trades": [{"id": r["id"], "code": r["code"], "status": r["status"], "result_pct": r.get("result_pct")} for r in rows]}
    open_now = [t for t in trades if t["status"] in ("open", "closed") and t["code"] in dates
                and any(t["entry_date"] < d <= today.isoformat() for d in dates[t["code"]])]
    return {"held": side(groups["held"]), "avoided": side(groups["avoided"]), "unchecked": unchecked,
            "open_through": [{"id": t["id"], "code": t["code"]} for t in open_now],
            "checked_codes": len(dates)}


# ---- saved data ----------------------------------------------------------------

DATES_KEY = "trader_earnings_dates:{trader}"


def saved_dates(trader: str) -> dict[str, list[str]]:
    from . import api_cache
    got = api_cache.load(DATES_KEY.format(trader=trader))
    return got[0] if got else {}


def earnings_dates(client, session: Session, trader: str) -> dict[str, list[str]]:
    """Fetch every past report date for the stocks he traded (moomoo's earnings
    history, cached 12 h per stock) and keep them; returns code → dates."""
    from . import api_cache
    from .earnings_track import report_events

    codes = sorted({t.code for t in session.execute(select(TraderTrade).where(TraderTrade.trader == trader)).scalars()})
    out = saved_dates(trader)
    today = date.today().isoformat()
    for code in codes:
        try:
            out[code] = [e["date"] for e in report_events(client.earnings_history(code), today)]
        except Exception:  # noqa: BLE001 - one stock without data must not stop the rest
            continue
    api_cache.save(DATES_KEY.format(trader=trader), out, 4_102_444_800.0)  # kept; refreshed on request
    return out


def load_stories(session: Session, trader: str) -> list[dict]:
    rows = session.execute(select(TraderStory).where(TraderStory.trader == trader)).scalars().all()
    return [story_dict(r) for r in rows]


def story_dict(r: TraderStory) -> dict:
    read = json.loads(r.read_json or "{}")
    names = json.loads(r.images_json) if r.images_json else ([r.image] if r.image else [])
    return {
        "id": r.id, "story_date": r.story_date, "taken_at": r.taken_at, "session": r.session,
        "sessions": json.loads(r.sessions_json or "[]"), "posted_at": r.posted_at, "created_at": r.created_at,
        "image": f"/api/trader_stories/{r.id}/{r.image}" if r.image else None,
        "images": [f"/api/trader_stories/{r.id}/{n}" for n in names],
        "read": read, "result": json.loads(r.result_json) if r.result_json else None,
        "kind": r.kind or kind_of(read),
        "journal": json.loads(r.journal_json) if r.journal_json else read.get("journal"),
        "caption_key": r.caption_key or caption_key(read.get("caption")),
    }


def board(session: Session, trader: str, trades: list[dict]) -> dict:
    """The Journal page data: entries linked to trades, recaps, hot sectors and
    the earnings habit (from saved report dates)."""
    items = entries(load_stories(session, trader))
    link_trades(items, trades)
    dates = saved_dates(trader)
    return {"entries": items, "recaps": recaps(items), "hot": hot_sectors(items),
            "earnings": earnings_habit(trades, dates) if dates else None}
