"""Exit watch: does a new holdings story show that he sold or trimmed a trade?

the owner follows some of Mentor's trades with his own money, so an exit matters the
day it shows. Each story he posts is his moomoo holdings screen; compared with
his OPEN logged trades:

  sold         the caption names the ticker together with a sell word
               ("#spcx hit its trailing stop, sold all") - the clearest signal
  trimmed      the row is there with fewer shares than logged
  maybe_sold   the row is missing from 2 stories in a row that each show a full
               screen (5+ rows) - a short screenshot proves nothing
  (cleared)    the row shows again with the full size

A caption sale also CLOSES the trade when it gives the numbers (2026-11-18:
"#teva 跌破$43.15防线 止盈獲利$1,569" left TEVA open): exit price from his
P&L and size (or the $ level he names), win / loss from the P&L sign, exit
day = the story's session. A caption that closes a still-BLURRED pick
("#bib 跌破$115 止損虧$1,888") reveals it first: the open pick whose shares x
(exit - cost) equals that P&L (`reveal_from_caption`).

The state lands on the trade (watch_state / watch_note / watch_at). The
Daily Review reminder is pushed from the browser, which has the live
positions: only an exit in a stock the owner also holds becomes a task.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import TraderTrade

FULL_SCREEN = 5  # rows a story must show before a missing name counts
MISSING_TO_FLAG = 2
TRIM_FRAC = 0.95
SELL_WORDS = re.compile(r"sold|sell|exit|cut|stop(ped)?\s*out|trailing|賣|卖|清倉|清仓|止損|止损|出場|出场|平倉|平仓|減倉|减仓", re.I)


def _sym(code: str) -> str:
    return code.split(".", 1)[-1].upper()


def _cost_match(row: dict, t: TraderTrade) -> bool:
    c = row.get("cost")
    return c is not None and abs(float(c) - t.entry_price) <= 0.005 + t.entry_price * 0.0005


# a sale in his caption: the text after "#ticker" up to the next hashtag names
# a sell ("#nowl 觸及阻力$9 率先觸發止盈單 成功出清獲利$7,475")
_SOLD = re.compile(r"sold|sell|賣|卖|出清|清倉|清仓|平倉|平仓|觸發止盈|触发止盈|觸發止損|触发止损|打中|止損出場|止损出场"
                   # a sale WITH its result: "止盈獲利$1,569", "跌破$115 止損虧$1,888" - a bare
                   # 止損 / 跌破 can be a plan ("止損設在$40", "跌破防线就走")
                   r"|(?:止盈|止損|止损|出場|出场|防線|防线)[^\n$#]{0,10}?(?:獲利|获利|虧|亏)"
                   # the order filled: "盤前$19.99止損單就觸及生效 小虧$640" (UNHG 2026-11-17)
                   r"|(?:止盈|止損|止损)[單单]?[^\n$#]{0,4}?(?:觸及|触及|觸發|触发|成交|生效)"
                   r"|打出局", re.I)
_PNL = re.compile(r"(獲利|获利|盈利|賺|赚|虧損|亏损|虧|亏)\s*\$?\s*([\d,]+(?:\.\d+)?)")
_PRICE = re.compile(r"\$\s*([\d,]+(?:\.\d+)?)")
EXIT_MATCH_USD = 25.0  # a caption P&L vs shares x (exit - cost): rounding slack


def sale_numbers(said: str) -> dict:
    """The P&L ($, signed), the $ level and the kind of exit his caption
    words give: "跌破$115 止損虧$1,888" -> {pnl: -1888, price: 115, kind: stop}."""
    pnl = None
    rest = said
    m = _PNL.search(said)
    if m:
        v = float(m.group(2).replace(",", ""))
        pnl = -v if m.group(1) in ("虧損", "亏损", "虧", "亏") else v
        rest = said[: m.start()] + said[m.end():]
    # the fill, not a level he mentions: "跌破$20心理關口 盤前$19.99止損單" -> 19.99
    near = re.search(r"\$\s*([\d,]+(?:\.\d+)?)\s*(?:的)?\s*(?:止損|止损|止盈)", rest)
    p = near or _PRICE.search(rest)
    price = float(p.group(1).replace(",", "")) if p else None
    kind = "stop" if re.search(r"止損|止损|跌破|stop", said, re.I) else \
        "target" if re.search(r"止盈|阻力|target", said, re.I) else "sold"
    return {"pnl": pnl, "price": price, "kind": kind}


def exit_price(entry: float, qty: float | None, nums: dict, long: bool = True) -> float | None:
    """From his P&L and size when he gives both (the named level is used when
    it agrees within 2% - it is the round number he actually sold at), else
    the named level."""
    implied = None
    if nums["pnl"] is not None and qty:
        implied = entry + (nums["pnl"] / qty) * (1 if long else -1)
    lvl = nums["price"]
    if implied and implied > 0:
        if lvl and abs(lvl - implied) / implied <= 0.02:
            return lvl
        return round(implied, 4)
    if lvl and 0.5 * entry <= lvl <= 2 * entry:
        return lvl
    return None


def caption_sales(caption: str) -> list[tuple[str, str]]:
    """Every (TICKER, words) his caption says he sold."""
    out = []
    for m in re.finditer(r"#([A-Za-z][A-Za-z.]{0,9})(?![A-Za-z])", caption or ""):
        sym = m.group(1).upper()
        said = caption_sale(caption, sym)
        if said and sym not in [s for s, _ in out]:
            out.append((sym, said))
    return out


def reveal_from_caption(session: Session, trader: str, caption: str) -> list[dict]:
    """A caption that closes a ticker he never showed: the open blurred pick
    whose shares x (exit - cost) is that P&L gets revealed (and logged as an
    open trade, closed by `apply_story` right after)."""
    from ..db.models import TraderPending
    from . import trader_decode as D

    open_syms = {_sym(t.code) for t in session.execute(
        select(TraderTrade).where(TraderTrade.trader == trader, TraderTrade.status == "open")).scalars()}
    picks = session.execute(
        select(TraderPending).where(TraderPending.trader == trader, TraderPending.status == "open")).scalars().all()
    out = []
    for sym, said in caption_sales(caption):
        if sym in open_syms:
            continue
        nums = sale_numbers(said)
        if nums["pnl"] is None or nums["price"] is None:
            continue
        fit = [p for p in picks if p.qty and p.status == "open"
               and abs(p.qty * (nums["price"] - p.cost) - nums["pnl"])
               <= max(EXIT_MATCH_USD, abs(nums["pnl"]) * 0.02) + p.qty * 0.01]
        if len(fit) == 1:  # one pick fits: never guess between two
            D.reveal(fit[0], sym, session)
            out.append({"id": fit[0].id, "code": fit[0].revealed_code, "rank": fit[0].revealed_rank})
    if out:
        session.flush()
    return out


def caption_sale(caption: str, sym: str) -> str | None:
    """His caption's words that say he sold `sym`, or None."""
    for m in re.finditer(rf"#{re.escape(sym)}(?![A-Za-z])", caption or "", re.I):
        seg = caption[m.start():]
        nxt = re.search(r"\n\s*\n|#(?=[A-Za-z])", seg[1:])
        seg = seg[: nxt.start() + 1] if nxt else seg
        if _SOLD.search(seg):
            return " ".join(seg.split())[:160]
    return None


def _caption_sells(caption: str, sym: str) -> str | None:
    """His caption's words that say he sold this ticker, or None.

    First "#ticker" up to the next hashtag (caption_sale): the NOWL exit of
    2026-10-18 put the ticker and the sale on different lines ("#nowl 觸及阻力$9"
    / "率先觸發止盈單 成功出清獲利$7,475") and used 出清 / 止盈, which the
    line-by-line rule below never matched - so the trade stayed open."""
    said = caption_sale(caption, sym)
    if said:
        return said
    for part in re.split(r"(?<=[.!?。！？\n])", caption or ""):
        if re.search(rf"(?<![A-Za-z]){re.escape(sym)}(?![A-Za-z])", part, re.I) and SELL_WORDS.search(part):
            return part.strip()[:160]
    return None


def apply_story(session: Session, trader: str, read: dict, sessions: list[str]) -> list[dict]:
    """Update every open trade from one story; returns the changes."""
    now = datetime.now(timezone.utc).isoformat()
    day = sessions[0] if sessions else now[:10]
    rows = [r for r in read.get("rows") or [] if r.get("cost") or r.get("ticker")]
    caption = read.get("caption") or ""
    full = len(rows) >= FULL_SCREEN
    changes = []
    trades = session.execute(
        select(TraderTrade).where(TraderTrade.trader == trader, TraderTrade.status == "open")
    ).scalars().all()
    for t in trades:
        # an older story than one already applied says nothing about today
        if t.last_seen and day < t.last_seen:
            continue
        sym = _sym(t.code)
        before = t.watch_state
        said = _caption_sells(caption, sym)
        row = next((r for r in rows if (r.get("ticker") or "").strip().upper().split(".")[-1] == sym), None) \
            or next((r for r in rows if _cost_match(r, t)), None)
        if said:
            t.watch_state, t.watch_note = "sold", f"Caption {day}: {said}"
            nums = sale_numbers(said)
            px = exit_price(t.entry_price, t.qty, nums)
            if px is not None and nums["pnl"] is not None:  # his result is there: close it
                pnl = nums["pnl"] if nums["pnl"] is not None else \
                    (round((px - t.entry_price) * t.qty, 2) if t.qty else None)
                gain = pnl if pnl is not None else px - t.entry_price
                t.status = "win" if gain > 0 else "loss"
                t.exit_date, t.exit_price, t.exit_reason, t.pnl = day, px, nums["kind"], pnl
                t.note = ((t.note or "") + f" Closed from his {day} caption: {said}").strip()[:1000]
                t.updated_at = now
        elif row is not None:
            t.missing, t.last_seen = 0, day
            q = row.get("qty")
            if t.qty and q and float(q) < t.qty * TRIM_FRAC:
                t.watch_state, t.watch_note = "trimmed", f"{t.qty:,} → {int(float(q)):,} shares in the {day} story"
            elif before in ("maybe_sold", "trimmed"):
                t.watch_state, t.watch_note = None, None
        elif full:
            t.missing = (t.missing or 0) + 1
            if t.missing >= MISSING_TO_FLAG and before not in ("sold", "trimmed"):
                t.watch_state = "maybe_sold"
                t.watch_note = f"Not in his last {t.missing} holdings stories (latest {day})"
        if t.watch_state != before:
            t.watch_at = now
            changes.append({"code": t.code, "state": t.watch_state, "note": t.watch_note})
    return changes
