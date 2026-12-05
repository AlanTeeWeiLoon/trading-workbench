"""Story Log: every holdings story of a followed trader, and his moves read
from them.

Each upload is kept (models.TraderStory) with Claude's read of its rows. His
moves are NOT stored: they're derived here by walking the stories in session
order and comparing each with the one before, so an old story uploaded late
slots into place and a fix to a row re-derives everything after it.

A position's identity is its ticker; a blurred row is keyed by its cost (his
cost doesn't change unless he adds), and borrows the ticker once any story
shows that cost in the clear. A row missing from a story only counts as gone
when that story shows a full screen (trader_watch.FULL_SCREEN rows) — a short
screenshot proves nothing.
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import TraderStory
from . import trader_journal as J
from .media_store import next_index, save_images
from .trader_watch import FULL_SCREEN, caption_sale

MEDIA = "trader_stories"  # data/trader_stories/<story id>/0.png
QTY_CHANGE = 0.05  # a share count off by more than this is an add / trim


def image_hash(data_url: str) -> str | None:
    try:
        raw = base64.b64decode(data_url.split(",", 1)[1])
    except Exception:
        return None
    return hashlib.sha1(raw).hexdigest()


def record(session: Session, trader: str, data_url: str, read: dict, sessions: list[str],
           posted_at: str | None, result: dict, story_date: str | None = None,
           taken_at: str | None = None) -> TraderStory:
    """Log one upload. The same screenshot again updates its entry instead of
    adding a second one, and a second screenshot of the same post (not a
    holdings screen, same caption) joins its entry: the fuller read wins and a
    known date replaces an unknown one."""
    h = image_hash(data_url)
    kind = J.kind_of(read)
    ckey = J.caption_key(read.get("caption")) if kind != "holdings" else None
    row = None
    if h:
        row = session.execute(
            select(TraderStory).where(TraderStory.trader == trader, TraderStory.image_hash == h)
        ).scalars().first()
    if row is None and ckey:
        row = session.execute(
            select(TraderStory).where(TraderStory.trader == trader, TraderStory.caption_key == ckey)
        ).scalars().first()
        if row is not None:  # another screenshot of a post already logged
            names = json.loads(row.images_json) if row.images_json else ([row.image] if row.image else [])
            names += save_images(MEDIA, row.id, [data_url], next_index(names))
            row.images_json = json.dumps(names)
            read = J.merge_read(json.loads(row.read_json or "{}"), read)
            if row.story_date and not story_date:  # keep the date the other screenshot showed
                story_date, posted_at, sessions = row.story_date, row.posted_at, json.loads(row.sessions_json or "[]")
    if row is None:
        row = TraderStory(trader=trader, image_hash=h, read_json="{}", created_at=datetime.now(timezone.utc).isoformat())
        session.add(row)
        session.flush()
        got = save_images(MEDIA, row.id, [data_url])
        row.image = got[0] if got else None
        row.images_json = json.dumps(got)
    row.session = sessions[0] if sessions else None
    row.story_date = story_date
    row.taken_at = row.taken_at or taken_at
    row.sessions_json = json.dumps(sessions)
    row.posted_at = posted_at
    row.read_json = json.dumps(read, ensure_ascii=False)
    row.result_json = json.dumps(result, ensure_ascii=False, default=str)
    row.kind = J.kind_of(read)
    row.caption_key = ckey
    row.journal_json = json.dumps(read.get("journal"), ensure_ascii=False) if read.get("journal") else None
    return row


def _sym(t: str | None) -> str | None:
    t = (t or "").strip().upper()
    return t.split(".")[-1] if t else None


def _cost_key(cost) -> str | None:
    try:
        return f"{float(cost):.2f}" if cost else None
    except (TypeError, ValueError):
        return None


def isCode(k: str) -> bool:
    return not k.startswith("cost ")


def _rows(read: dict) -> list[dict]:
    return [r for r in read.get("rows") or [] if r.get("ticker") or r.get("cost")]


def build(stories: list[dict], revealed: dict[float, str] | None = None) -> dict:
    """Moves per story + a per-position timeline, from stories given as
    {id, session, posted_at, read, ...}. Pure, so it's testable. `revealed`
    ({cost: ticker}) names blurred costs no story showed in the clear - a pick
    revealed by a caption (BIB, 2026-11-17) stayed "@ 121.30" otherwise."""
    order = sorted(stories, key=lambda s: (s.get("story_date") or s.get("session") or "", s.get("session") or "",
                                           s.get("posted_at") or "", s["id"]))
    # a blurred cost borrows the ticker any story shows for it
    # (within 0.3%: an add moves his average cost a little, 600 @ 139.00 +
    # 100 more = 700 @ 138.94)
    named: dict[float, str] = dict(revealed or {})
    for s in order:
        for r in _rows(s["read"]):
            sym, ck = _sym(r.get("ticker")), _cost_key(r.get("cost"))
            if sym and ck and not r.get("blurred"):
                named[float(ck)] = sym

    def name_for(ck: str) -> str | None:
        c = float(ck)
        near = [(abs(c - x), sym) for x, sym in named.items() if abs(c - x) <= c * 0.003]
        return min(near)[1] if near else None

    def key(r: dict) -> str | None:
        sym = None if r.get("blurred") else _sym(r.get("ticker"))
        ck = _cost_key(r.get("cost"))
        return sym or (name_for(ck) if ck else None) or (f"cost {ck}" if ck else None)

    held: dict[str, dict] = {}  # position key -> its last-seen row
    timeline: dict[str, list[dict]] = {}
    out = []
    seen_sig: set[str] = set()
    for s in order:
        # a post (trade review, recap, view) is his Journal, not a holdings
        # screen: only its caption can say he sold something
        post = s.get("kind", "holdings") != "holdings"
        rows = [] if post else _rows(s["read"])
        cur = {k: r for r in rows if (k := key(r))}
        sig = f"post|{s['id']}" if post else f"{s.get('session')}|" + json.dumps(
            sorted((k, r.get("qty"), r.get("price")) for k, r in cur.items()), default=str)
        moves: list[dict] = []
        dup = sig in seen_sig
        seen_sig.add(sig)
        if not dup:
            baseline = not any(o.get("kind", "holdings") == "holdings" for o in out)  # the first story is the starting point
            for k, r in cur.items():
                p = held.get(k)
                q, pq = r.get("qty"), (p or {}).get("qty")
                base = {"key": k, "blurred": bool(r.get("blurred")), "qty": q, "cost": r.get("cost"),
                        "price": r.get("price"), "pnl_pct": r.get("pnl_pct")}
                if p is None:
                    if not baseline:
                        moves.append({**base, "kind": "opened"})
                elif q and pq and q > pq * (1 + QTY_CHANGE):
                    moves.append({**base, "kind": "added", "from_qty": pq})
                elif q and pq and q < pq * (1 - QTY_CHANGE):
                    moves.append({**base, "kind": "trimmed", "from_qty": pq})
                timeline.setdefault(k, []).append({"session": s.get("session"), "story": s["id"], "qty": q,
                                                   "price": r.get("price"), "pnl_pct": r.get("pnl_pct")})
                held[k] = r
            # Gone: his caption says he sold it ("#plse 觸發止盈全數賣出"), or a
            # full screen no longer shows it
            caption = s["read"].get("caption") or ""
            for k in [k for k in held if k not in cur]:
                said = caption_sale(caption, k) if isCode(k) else None
                if said or len(rows) >= FULL_SCREEN:
                    p = held.pop(k)
                    moves.append({"key": k, "kind": "gone", "blurred": bool(p.get("blurred")), "qty": p.get("qty"),
                                  "cost": p.get("cost"), "price": p.get("price"), "pnl_pct": p.get("pnl_pct"),
                                  "said": said})
        out.append({**s, "moves": moves, "duplicate": dup, "full": len(rows) >= FULL_SCREEN})
    return {"stories": out[::-1], "timeline": timeline, "holding": sorted(held)}


def stats(stories: list[dict]) -> dict:
    """His habits, counted from the moves: how far up or down he is when he
    opens, adds, trims or lets a name go (the P/L % his screen showed)."""
    def avg(xs):
        xs = [x for x in xs if isinstance(x, (int, float))]
        return round(sum(xs) / len(xs), 1) if xs else None
    by: dict[str, list] = {"opened": [], "added": [], "trimmed": [], "gone": []}
    for s in stories:
        for m in s["moves"]:
            by[m["kind"]].append(m.get("pnl_pct"))
    return {k: {"count": len(v), "avg_pnl_pct": avg(v)} for k, v in by.items()}


def load(session: Session, trader: str) -> dict:
    from ..db.models import TraderPending

    revealed = {float(p.cost): p.revealed_code.split(".", 1)[-1].upper() for p in session.execute(
        select(TraderPending).where(TraderPending.trader == trader, TraderPending.status == "revealed")).scalars()
        if p.cost and p.revealed_code}
    built = build(J.load_stories(session, trader), revealed)
    built["stats"] = stats(built["stories"])
    return built
