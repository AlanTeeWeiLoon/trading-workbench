"""Story updates for blurred picks: every later story narrows down the stock.

Mentor keeps posting his holdings screen, and a new name stays blurred until it
moves ±5% from his cost. Each screenshot still shows that row's price, so each
story is one more fingerprint: the hidden stock traded at that price in that
US session. A candidate whose daily bar never held it is all but ruled out.

  read_story()   Claude reads the screenshot (headless `claude -p` on the
                 subscription, no tools — the same no-charge gate as Ask): every
                 holdings row (blurred or not, shares, cost, price, P/L %), the
                 "3h" / "2 days ago" age and the phone clock.
  sessions_for() Which US session(s) the price belongs to. The age is exact in
                 minutes / hours and loose in days ("2 days ago" spans 24 h, so
                 up to two sessions); before 9:30 New York it is the previous
                 session's price.
  apply_rows()   Match each row to an open pick by shares + cost. Blurred →
                 one more observation; shown with its ticker → revealed (that is
                 the only 100%); a blurred row no pick has → a new pick.
  evidence()     The odds. Prior from the decoder's pattern score; each story
                 multiplies in how well a candidate's bar for that session holds
                 the price (inside the range, or near the close for an
                 after-hours print); an "another stock" share keeps the odds
                 honest when the real name never made the list.

Bars come from the cache and, for the top EVIDENCE_TOP names only, from
moomoo's history download (one history-quota slot per new stock).
"""
from __future__ import annotations

import base64
import json
import math
import re
import subprocess
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import TraderPending, TraderStoryObs
from . import ask_service as A
from . import story_clock as SC
from . import trader_decode as D
from . import trader_namehint as NH
from . import trader_twins as TW
from .kline_service import get_candles, read_cached

_NY = ZoneInfo("America/New_York")
EVIDENCE_TOP = 8  # candidates whose bars may be downloaded (quota)
POOL_MAX = 15
PATTERN_TOP = 5  # front-runners whose pattern checks are rebuilt from bars when the screen dropped them
OTHER_PRIOR = 0.25  # share of belief that it's a stock not on the list
OTHER_LIK = 0.3  # chance a random stock in the band held a given price that day
UNCHECKED_LIK = 0.3  # no bar → no evidence either way (same as "another stock")
RANGE_TOL = 0.005  # ±0.5% around the bar's high / low
CLOSE_TOL = 0.015  # an after-hours print within 1.5% of the close
NEAR_CERTAIN = 0.95
# A timed check (story_clock) against "an unrelated stock" - see _timed_lr.
# Measured on the two picks we could time: NOW was cent-exact on 3 of 4
# stories, TEVA on 3 of 6 and 2 / 3 / 9 cents off on the other three.
TIMED_BAND = 0.12  # an unrelated name sits anywhere in a ~12%-wide band round the story price
TIMED_P_EXACT = 0.5  # the pick itself matches to the cent about half the time ...
TIMED_P_NEAR = 0.42  # ... and is otherwise a few cents off (the rest: a misread or a wrong clock)
TIMED_NEAR_SIGMA = 0.08  # % — "a few cents": the support fades by e every 0.08% (≈3¢ at $42)
TIMED_LR_MAX = 25.0  # no single story counts for more than 25 : 1
READ_TIMEOUT_S = 120

SECTORS = ["Technology", "Semiconductors", "AI", "Software", "Healthcare", "Biotech", "Financials", "Crypto",
           "Energy", "Nuclear", "Utilities", "Industrials", "Space", "Defense", "Quantum", "Consumer",
           "Communication", "Materials", "Real Estate"]
_STRS = {"type": "array", "items": {"type": "string"}}
JOURNAL_SCHEMA = {
    "type": ["object", "null"],
    "description": "for a post that is NOT a holdings screen: what it says. For a holdings story, fill it only when the "
                   "caption reports closing a trade (sold, stopped out, took profit, with the result); otherwise null",
    "properties": {
        "summary": {"type": ["string", "null"], "description": "一两句简体中文：这篇帖子说了什么 (one or two sentences in Simplified Chinese)"},
        "lesson": {"type": ["string", "null"], "description": "his reasoning or rule in his own terms, in Simplified Chinese (简体中文): why he entered, held or exited, what he'd do differently. Only what he says: never state that he is holding, buying or selling a stock unless he says so"},
        "tickers": {**_STRS, "description": "every US ticker the post discusses, symbols only, e.g. ['NOW']"},
        "outcome": {"type": ["string", "null"], "enum": ["win", "loss", "open", None], "description": "for a trade review: how the trade ended (a loss he took or is sitting on is a loss), open only if he says he still holds it; null when not stated"},
        "pnl_usd": {"type": ["number", "null"], "description": "a US$ profit (+) or loss (-) he states for the trade, e.g. -11223.59"},
        "month": {"type": ["string", "null"], "description": "for a monthly recap: the month it reviews, YYYY-MM"},
        "ytd_return_pct": {"type": ["number", "null"], "description": "his account return for the year so far, if stated, e.g. 22"},
        "pnl_text": {"type": ["string", "null"], "description": "his stated account profit with its currency, e.g. '660k MYR'"},
        "sectors_bullish": {"type": "array", "items": {"type": "string", "enum": SECTORS}, "description": "sectors he says look strong or he wants to buy"},
        "sectors_bearish": {"type": "array", "items": {"type": "string", "enum": SECTORS}, "description": "sectors he says look weak or to avoid"},
        "watch": {**_STRS, "description": "dated events he says to watch, short Simplified Chinese, e.g. '11-10 公布10月CPI'"},
    },
    "required": ["summary", "lesson", "tickers", "outcome"],
}
READ_SCHEMA = {
    "type": "object",
    "properties": {
        "kind": {"type": "string", "enum": ["holdings", "trade_review", "monthly_recap", "market_view", "other"],
                 "description": "holdings = a holdings / positions screen; trade_review = a post looking back on one trade "
                                "(a win or a loss); monthly_recap = a review of a month or his year; market_view = his take "
                                "on the market or a sector; other = anything else"},
        "posted_ago": {"type": ["string", "null"], "description": "the post's age as shown, e.g. '3h', '45m', '2 days ago', '1d', "
                                                              "beside the account name on a story or under the caption on a feed post; "
                                                              "null if it is not visible in this screenshot"},
        "clock": {"type": ["string", "null"], "description": "the phone status-bar clock, e.g. '7:41'"},
        "caption": {"type": ["string", "null"], "description": "the story's own caption text, verbatim"},
        "journal": JOURNAL_SCHEMA,
        "rows": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "ticker": {"type": ["string", "null"], "description": "the symbol, null when the name is blurred"},
                    "blurred": {"type": "boolean"},
                    "name_hint": {"type": ["string", "null"], "description": "every character of the blurred row's company-name line still visible beside the mosaic, copied exactly (spaces and capitals kept), with a trailing ... when the name is cut off - e.g. 'sd...', 'l I...', 'on...'; null when nothing is visible"},
                    "qty": {"type": ["number", "null"]},
                    "cost": {"type": ["number", "null"], "description": "average cost (the $ figure under the price)"},
                    "price": {"type": ["number", "null"], "description": "current price"},
                    "pnl_pct": {"type": ["number", "null"]},
                },
                "required": ["ticker", "blurred", "qty", "cost", "price", "pnl_pct"],
            },
        },
    },
    "required": ["kind", "posted_ago", "clock", "caption", "rows"],
}
READ_PROMPT = (
    "This is an Instagram screenshot from a trader: usually a story showing his moomoo holdings, sometimes a feed "
    "post where he looks back on a trade or a month, or gives his view of the market. Read it exactly. "
    "First say what kind it is. For every holdings row give the ticker (null if the name is pixelated / blurred), "
    "whether it is blurred, any visible letters of a blurred name, the share count (small number under the market "
    "value), the average cost (the $ figure under the current price), the current price, and the P/L %. A single "
    "position card on a post (e.g. Open P&L, Market Value, Total Cost) is one row: give what it shows. Also give the "
    "post's age (e.g. '3h', '2 days ago'), the status-bar clock, and the trader's own caption text (often Chinese; "
    "null if none), verbatim. A holdings screen is `holdings` even when its caption announces a sale. For anything "
    "that is not a plain holdings screen, or a holdings story whose caption closes a trade, also fill `journal` from the caption: "
    "a short summary and his reasoning, both in Simplified Chinese (he writes Chinese; keep his meaning, don't "
    "translate to English), the tickers, the trade outcome, stated profit, the month "
    "reviewed, his year-to-date return, the sectors he likes or avoids, and events he says to watch. Copy numbers "
    "digit for digit; use null for anything not visible or not stated. Do not guess."
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ---- reading the screenshot ---------------------------------------------------

_DATA_URL = re.compile(r"^data:image/(?P<ext>[a-zA-Z0-9.+-]+);base64,(?P<b64>.+)$", re.S)


def read_story(data_url: str) -> dict:
    """Claude's read of one story screenshot (raises RuntimeError with a reason)."""
    m = _DATA_URL.match(data_url or "")
    if not m:
        raise RuntimeError("not an image")
    gate = A.preflight()
    if not gate["ok"]:
        raise RuntimeError(gate["reason"])
    media = "image/jpeg" if m.group("ext").lower() in ("jpg", "jpeg") else f"image/{m.group('ext').lower()}"
    base64.b64decode(m.group("b64"), validate=False)  # fail early on garbage
    msg = {"type": "user", "message": {"role": "user", "content": [
        {"type": "image", "source": {"type": "base64", "media_type": media, "data": m.group("b64")}},
        {"type": "text", "text": READ_PROMPT},
    ]}}
    args = [
        A._exe(), "-p", "--model", A.MODEL, "--tools", "", "--strict-mcp-config", "--setting-sources", "",
        "--disable-slash-commands", "--name", "Mentor story read",
        "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
        "--json-schema", json.dumps(READ_SCHEMA),
    ]
    out = subprocess.run(
        args, input=json.dumps(msg) + "\n", capture_output=True, text=True, encoding="utf-8",
        timeout=READ_TIMEOUT_S, env=A._child_env(), cwd=A._sandbox(), creationflags=A._no_window(),
    )
    for line in reversed(out.stdout.splitlines()):
        try:
            ev = json.loads(line)
        except ValueError:
            continue
        if ev.get("type") == "result":
            if ev.get("is_error"):
                raise RuntimeError(str(ev.get("result") or "Claude reported an error")[:300])
            data = ev.get("structured_output")
            if isinstance(data, dict):
                return data
            break
    raise RuntimeError(f"Claude returned no reading (exit {out.returncode}): {(out.stderr or '')[:200]}")


# ---- which session a story's price belongs to --------------------------------

def _session_at(t: datetime) -> str:
    """The latest US session that had opened by time t (weekends skipped;
    holidays aren't known — a missing bar is handled where bars are read)."""
    ny = t.astimezone(_NY)
    d = ny.date()
    if ny.time() < time(9, 30):
        d -= timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d.isoformat()


def _age(ago: str | None) -> tuple[timedelta, timedelta] | None:
    """('3h') -> (3h, 3h); ('2 days ago') -> (2d, 3d) — a min / max age."""
    if not ago:
        return None
    s = ago.strip().lower()
    if s in ("just now", "now"):
        return timedelta(0), timedelta(minutes=1)
    m = re.match(r"(\d+)\s*([a-z]+)", s)
    if not m:
        return None
    n, unit = int(m.group(1)), m.group(2)
    if unit.startswith("s"):
        return timedelta(seconds=n), timedelta(seconds=n + 1)
    if unit.startswith("m") and not unit.startswith("mo"):
        return timedelta(minutes=n), timedelta(minutes=n + 1)
    if unit.startswith("h"):
        return timedelta(hours=n), timedelta(hours=n + 1)
    if unit.startswith("d"):
        return timedelta(days=n), timedelta(days=n + 1)
    if unit.startswith("w"):
        return timedelta(weeks=n), timedelta(weeks=n + 1)
    return None


_MONTHS = {m: i + 1 for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}


def _story_day(ago: str | None, shot: datetime) -> date | None:
    """An older story shows a DATE instead of an age ('7 October', 'Oct 7',
    '7 Oct 2026'): that day, in the screenshot's year (the year before when it
    would be in the future)."""
    s = (ago or "").strip().lower().replace(",", " ")
    m = re.match(r"^(\d{1,2})\s+([a-z]{3})[a-z]*\.?(?:\s+(\d{4}))?$", s) or None
    if m:
        day, mon, year = int(m.group(1)), m.group(2), m.group(3)
    else:
        m = re.match(r"^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:\s+(\d{4}))?$", s)
        if not m:
            return None
        mon, day, year = m.group(1), int(m.group(2)), m.group(3)
    if mon not in _MONTHS:
        return None
    try:
        d = date(int(year) if year else shot.year, _MONTHS[mon], day)
    except ValueError:
        return None
    if not year and d > shot.date():
        d = d.replace(year=d.year - 1)
    return d


_XMP_CREATED = re.compile(rb"DateCreated>(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)")
_EXIF_CREATED = re.compile(rb"(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})")


def taken_at(data_url: str, tz) -> datetime | None:
    """When the screenshot was TAKEN, from the image's own metadata (an iPhone
    screenshot carries XMP DateCreated; a photo, EXIF DateTimeOriginal), read in
    the uploader's time zone. Story ages ('21h') count back from this, not from
    the upload, so a story uploaded days later still lands on its own date."""
    m = _DATA_URL.match(data_url or "")
    if not m:
        return None
    try:
        raw = base64.b64decode(m.group("b64"))[:400_000]
    except Exception:
        return None
    x = _XMP_CREATED.search(raw)
    try:
        if x:
            return datetime.fromisoformat(x.group(1).decode()).replace(tzinfo=tz)
        e = _EXIF_CREATED.search(raw)
        if e:
            y, mo, d, h, mi, se = (int(v) for v in e.groups())
            return datetime(y, mo, d, h, mi, se, tzinfo=tz)
    except ValueError:
        return None
    return None


def _shot_time(clock: str | None, now_local: datetime) -> datetime:
    """When the screenshot was taken: the status-bar clock (12- or 24-hour) read
    as the latest such time not after now; now when there's no clock."""
    m = re.match(r"^\s*(\d{1,2}):(\d{2})", clock or "")
    if not m:
        return now_local
    h, mi = int(m.group(1)), int(m.group(2))
    best = None
    for hh in {h % 24, (h + 12) % 24} if h <= 12 else {h}:
        for back in (0, 1):
            cand = (now_local - timedelta(days=back)).replace(hour=hh, minute=mi, second=0, microsecond=0)
            if cand <= now_local + timedelta(minutes=2) and (best is None or cand > best):
                best = cand
    return best or now_local


def story_date(posted_ago: str | None, clock: str | None, now_local: datetime) -> str:
    """The day he posted the story, in the uploader's time zone: the date it
    shows, or the screenshot time minus its age ('21h')."""
    shot = _shot_time(clock, now_local)
    day = _story_day(posted_ago, shot)
    if day is not None:
        return day.isoformat()
    age = _age(posted_ago)
    return (shot - (age[0] if age else timedelta(0))).date().isoformat()


def sessions_for(posted_ago: str | None, clock: str | None, now_local: datetime) -> tuple[str | None, list[str]]:
    """(posted_at UTC iso or None, the US session dates the price can be from)."""
    shot = _shot_time(clock, now_local)
    day = _story_day(posted_ago, shot)
    if day is not None:
        # a dated story: any time that day, in the screenshot's time zone
        oldest = datetime.combine(day, time(0, 0), tzinfo=shot.tzinfo)
        newest = datetime.combine(day, time(23, 59), tzinfo=shot.tzinfo)
        lo, hi = timedelta(0), newest - oldest
    else:
        age = _age(posted_ago)
        lo, hi = age if age else (timedelta(0), timedelta(0))
        newest, oldest = shot - lo, shot - hi
    a, b = _session_at(oldest), _session_at(newest)
    out: list[str] = []
    d = date.fromisoformat(b)
    while d.isoformat() >= a and len(out) < 6:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d -= timedelta(days=1)
    posted = newest if hi - lo <= timedelta(hours=1) else None
    return (posted.astimezone(timezone.utc).isoformat() if posted else None), out


# ---- rows → picks -------------------------------------------------------------

def _same_position(p: TraderPending, qty, cost) -> bool:
    if cost is None or abs(float(cost) - p.cost) > 0.005 + p.cost * 0.0005:
        return False
    return p.qty is None or qty is None or int(round(float(qty))) == p.qty


def _known_position(session: Session, trader: str, cost) -> bool:
    """A blurred row whose cost is (within 0.3%) a revealed pick's or a logged
    trade's: a position we already know, not a new one."""
    from ..db.models import TraderTrade
    c = float(cost)
    near = lambda x: x is not None and abs(float(x) - c) <= c * 0.003
    if any(near(p.cost) for p in session.execute(
            select(TraderPending).where(TraderPending.trader == trader, TraderPending.status == "revealed")).scalars()):
        return True
    return any(near(t.entry_price) for t in session.execute(
        select(TraderTrade).where(TraderTrade.trader == trader)).scalars())


def story_anchors(read: dict) -> list[dict]:
    """The rows a story shows IN THE CLEAR, as [{code, price}] — what times the
    screenshot to the minute (services/story_clock.py)."""
    out = []
    for row in read.get("rows") or []:
        t = (row.get("ticker") or "").strip().upper()
        if row.get("blurred") or not t or not row.get("price"):
            continue
        out.append({"code": t if "." in t else f"US.{t}", "price": float(row["price"])})
    return out


def apply_rows(session: Session, trader: str, read: dict, sessions: list[str], posted_at: str | None,
               image_for) -> dict:
    """Match the read rows to open picks and record them. `image_for(pick)`
    saves the screenshot under that pick (adding it to its images) and returns the filename. Returns what
    happened, for the toast, plus the pick ids whose odds need recomputing."""
    now = _now().isoformat()
    picks = session.execute(
        select(TraderPending).where(TraderPending.trader == trader, TraderPending.status == "open")
    ).scalars().all()
    out = {"matched": [], "revealed": [], "new": [], "known": [], "skipped": [], "touched": []}
    # The names shown in the clear are the story's clock (services/story_clock).
    anchors = json.dumps(story_anchors(read)) if story_anchors(read) else None
    for row in read.get("rows") or []:
        price, cost, qty = row.get("price"), row.get("cost"), row.get("qty")
        if not price or not cost:
            out["skipped"].append(row)
            continue
        hit = next((p for p in picks if _same_position(p, qty, cost)), None)
        ticker = (row.get("ticker") or "").strip().upper() or None
        if hit is None and not row.get("blurred"):
            out["known"].append(ticker or "?")
            continue
        if hit is None and _known_position(session, trader, cost):
            # an old story of a position already revealed / logged (e.g. one
            # uploaded days later): not a new pick
            out["known"].append(f"🔒 @ {cost}")
            continue
        if hit is None:  # a blurred row nobody logged: a new position
            hit = TraderPending(
                trader=trader, story_date=sessions[0] if sessions else date.today().isoformat(),
                cost=float(cost), qty=int(round(float(qty))) if qty else None, last_price=float(price),
                note=f"From a story update{' · name shows “' + row['name_hint'] + '”' if row.get('name_hint') else ''}",
                status="open", created_at=now, anchors_json=anchors,
            )
            session.add(hit)
            session.flush()
            picks.append(hit)
            out["new"].append(hit.id)
        else:
            dup = session.execute(
                select(TraderStoryObs).where(TraderStoryObs.pending_id == hit.id, TraderStoryObs.price == float(price),
                                             TraderStoryObs.sessions_json == json.dumps(sessions))
            ).first()
            if dup is not None and row.get("blurred"):
                out["skipped"].append({**row, "why": "already logged"})
                continue
            out["matched"].append(hit.id)
            # a later story may show more of the blurred name than the first
            h = row.get("name_hint") if row.get("blurred") else None
            if h and NH.better(NH.hint_of(hit), NH.hint_of(TraderPending(note=f"name shows “{h}”"))):
                hit.note = NH.note_with(hit.note, h)
        img = image_for(hit)
        session.add(TraderStoryObs(
            pending_id=hit.id, posted_at=posted_at, sessions_json=json.dumps(sessions), price=float(price),
            pnl_pct=row.get("pnl_pct"), blurred=bool(row.get("blurred")),
            name=None if row.get("blurred") else ticker, image=img, created_at=now, anchors_json=anchors,
        ))
        if not row.get("blurred") and ticker:
            code = ticker if "." in ticker else f"US.{ticker}"
            from .trader_decode import reveal
            reveal(hit, code, session)
            out["revealed"].append({"id": hit.id, "code": code, "rank": hit.revealed_rank})
        hit.updated_at = now
        if hit.id not in out["touched"]:
            out["touched"].append(hit.id)
    return out


# ---- the odds -------------------------------------------------------------------

def observations(session: Session, p: TraderPending) -> list[dict]:
    """Every sighting of this pick: the original story (if it had a price) plus
    each later story, oldest first.

    A pick found FROM a story upload is saved twice - its own last_price and
    that story's row - so the same screenshot isn't counted as two stories
    (the 1,000 @ 41.58 pick showed "7 stories" for 6 screenshots, and one miss
    counted double). The story row wins: it knows when it was posted."""
    rows = [{"sessions": json.loads(o.sessions_json), "price": o.price, "pnl_pct": o.pnl_pct,
             "image": o.image, "name": o.name, "first": False,
             "anchors": json.loads(o.anchors_json) if o.anchors_json else [], "posted_at": o.posted_at}
            for o in session.execute(
                select(TraderStoryObs).where(TraderStoryObs.pending_id == p.id).order_by(TraderStoryObs.id)
            ).scalars()]
    if p.last_price:
        same = next((r for r in rows if p.story_date in r["sessions"] and abs(r["price"] - p.last_price) < 0.005), None)
        if same is not None:
            same["first"] = True
        else:
            rows.insert(0, {"sessions": [p.story_date], "price": p.last_price, "pnl_pct": None, "first": True,
                            "anchors": json.loads(p.anchors_json) if p.anchors_json else [], "posted_at": None})
    return rows


def _timed_lr(c: dict, price: float) -> float:
    """How much more likely this timed result is if the candidate IS the pick
    than if it's an unrelated stock (a likelihood ratio; 1 = says nothing).

    The pick itself matches to the cent about half the time and otherwise sits
    a few cents off (story_clock header). An unrelated stock lands anywhere in
    a band ~TIMED_BAND wide around the story price, so a cent-exact match is
    rare for it - unless the clock is loose (the candidate moved `spread`
    across the clock minutes), which makes a match cheap and worth less."""
    off_pct = abs(c["off"]) / price * 100
    band_pct = TIMED_BAND * 100
    tol_pct = max(SC.MATCH_ABS / price, SC.MATCH_REL) * 100
    p_random = min(1.0, (c["spread"] / price * 100 + 2 * tol_pct) / band_pct)
    exact = min(TIMED_LR_MAX, max(1 / OTHER_LIK, TIMED_P_EXACT / p_random))
    if c["ok"]:
        return exact
    near = (TIMED_P_NEAR / TIMED_NEAR_SIGMA) * math.exp(-off_pct / TIMED_NEAR_SIGMA) / (2 / band_pct)
    return min(exact, near + (1 - TIMED_P_EXACT - TIMED_P_NEAR))


def _bar_check(bars: dict[str, tuple[float, float, float]], sessions: list[str], price: float,
               opens: dict[str, float] | None = None) -> tuple[bool | None, str, float]:
    """(ok, detail, likelihood) for one candidate and one sighting.

    `opens` (date -> that day's open) lets a story posted before the NEXT
    session's open match its pre-market: the price can sit anywhere between
    the session's close and the next day's open (a gap). Story 2026-11-04 of
    the 1,000 @ 41.58 pick was posted 06:51 ET on 11-05 and VOO matched that
    pre-market to the cent, but the check only knew 11-04's regular range."""
    seen = [(d, bars[d]) for d in sessions if d in bars]
    if not seen:
        # A holiday has no bar: fall back to the latest bar before the window.
        prior = [d for d in bars if d < min(sessions)] if sessions else []
        if prior:
            d = max(prior)
            seen = [(d, bars[d])]
    if not seen:
        return None, "no saved bar", UNCHECKED_LIK
    best = math.inf
    detail = ""
    for d, (lo, hi, close) in seen:
        if lo * (1 - RANGE_TOL) <= price <= hi * (1 + RANGE_TOL):
            return True, f"{d}: {price:g} inside {lo:g}–{hi:g}", 1.0
        if abs(price / close - 1) <= CLOSE_TOL:
            return True, f"{d}: {price:g} near the close {close:g} (after hours)", 0.8
        nxt = min((x for x in (opens or {}) if x > d), default=None)
        if nxt is not None:
            o = opens[nxt]
            a, b = min(close, o), max(close, o)
            if a * (1 - CLOSE_TOL) <= price <= b * (1 + CLOSE_TOL):
                return True, f"{d}: {price:g} between the close {close:g} and the {nxt} open {o:g} (pre-market)", 0.8
        off = min(abs(price / lo - 1), abs(price / hi - 1)) * 100
        if off < best:
            best, detail = off, f"{d}: {price:g} outside {lo:g}–{hi:g}"
    return False, detail, max(0.001, OTHER_LIK * math.exp(-best / 0.75))


def _bars(session: Session, code: str, start: str) -> dict[str, tuple[float, float, float]]:
    return {str(r.time_key)[:10]: (r.low, r.high, r.close) for r in read_cached(session, code, start, "K_DAY")}


def _opens(session: Session, code: str, start: str) -> dict[str, float]:
    return {str(r.time_key)[:10]: r.open for r in read_cached(session, code, start, "K_DAY")}


def fetch_bars(client, session_factory, codes: list[str], start: str) -> list[str]:
    """Download missing daily bars for these codes (history quota). Returns the
    codes that failed (left unchecked)."""
    failed = []
    for code in codes:
        try:
            with session_factory() as s:
                get_candles(client, s, code, start, "K_DAY")
        except Exception:  # noqa: BLE001 - quota / network: that name stays unchecked
            failed.append(code)
    return failed


def unchecked_if_no_fit(ev: dict) -> list[str]:
    """When no candidate fits every story yet, the pool names with no bars at
    all: the pattern score only decided whose bars were downloaded first, and
    the one below the cut may be the pick."""
    cands = ev.get("candidates") or []
    if any(c.get("matched") and not c.get("missed") for c in cands):
        return []
    return [c["code"] for c in cands if c.get("unchecked")]


def pool_of(p: TraderPending) -> list[dict]:
    """Every name the decoder has listed for this pick (latest score wins), so a
    stock that drifted out of today's screen keeps its evidence."""
    pool: dict[str, dict] = {}
    try:
        for c in (json.loads(p.evidence_json) if p.evidence_json else {}).get("pool", []):
            pool[c["code"]] = c
    except (ValueError, TypeError, KeyError):
        pass
    try:
        res = json.loads(p.result_json) if p.result_json else {}
    except (ValueError, TypeError):
        res = {}
    for c in res.get("candidates") or []:
        pool[c["code"]] = {"code": c["code"], "name": c.get("name"), "score": c.get("score", 0)}
    # preferreds / notes / warrants he never buys (an older sweep may have kept them)
    ranked = sorted((c for c in pool.values() if not c.get("name") or NH.his_kind(c["name"])),
                    key=lambda c: (-c["score"], c["code"]))
    # names found by the blurred-name sweep (trader_namehint) never fall off the
    # score cut: the name match, not the pattern score, is why they're here
    top = ranked[:POOL_MAX]
    return top + [c for c in ranked[POOL_MAX:] if c.get("src") == "name"]


def _reaches_next_open(o: dict, hi: str | None) -> bool:
    """Whether a story's window runs into the next session's pre-market
    (04:00 ET on the weekday after its last session)."""
    if not o.get("sessions") or not hi:
        return False
    d = date.fromisoformat(max(o["sessions"])) + timedelta(days=1)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return hi > f"{d.isoformat()} 04:00:00"


def evidence(session: Session, p: TraderPending) -> dict:
    """The candidates' odds from the decoder's prior and every story's price."""
    obs = observations(session, p)
    pool = pool_of(p)
    shown = next((o["name"] for o in obs if o.get("name")), None)
    confirmed = p.revealed_code if p.status == "revealed" else None
    dates = [d for o in obs for d in o["sessions"]] or [p.story_date]
    start = (date.fromisoformat(min(dates)) - timedelta(days=10)).isoformat()
    # Leveraged twins (trader_twins): a 2x / 3x ETF on one of his names never
    # reaches the stock screen, so it joins here once its bars are saved (the
    # router keeps only ETFs priced near his cost), and its co-movement with
    # the underlying across the stories weighs in.
    twins = {t["code"]: t for t in TW.twins(session, p, obs)}
    have = {c["code"] for c in pool}
    for code, t in twins.items():
        if code not in have and _bars(session, code, start):
            pool.append({"code": code, "name": t["name"], "score": TW.TWIN_SCORE})
    # The visible tail of the blurred name ("sd..."): each candidate's full
    # name either has those letters or not (trader_namehint).
    letters = NH.hint_of(p)
    universe = NH.names() if letters else {}
    name_rate = NH.rate(letters, universe) if letters else 0.0
    # Time every story that shows names in the clear (story_clock): a trusted
    # clock turns that story's check from "inside the day's range" into "this
    # price at these minutes", to the cent.
    clocks = []
    for o in obs:
        lo, hi = SC.window(o["sessions"], o.get("posted_at")) if o["sessions"] else (None, None)
        posted = bool(lo) and hi != SC.window(o["sessions"], None)[1]  # hi IS the post time
        ck = SC.solve(session, o.get("anchors") or [], lo, hi, posted=posted) if lo else None
        clocks.append((ck, lo, hi))
        o["clock"] = ({"at": ck["at"], "session": ck["session"], "fit": ck["fit"], "trusted": ck["trusted"],
                       "anchors": ck["anchors"]} if ck else None)
    rows = []
    for c in pool:
        bars = _bars(session, c["code"], start)
        opens = _opens(session, c["code"], start)
        lik, checks = 1.0, []
        for o, (ck, lo, hi) in zip(obs, clocks):
            timed = SC.check(session, c["code"], o["price"], ck, lo, hi) if ck and ck["trusted"] else None
            near = False
            if timed is not None:
                # Weighed against "another stock" (OTHER_LIK a story): a near
                # miss now SUPPORTS the name instead of counting against it.
                near, detail = timed["near"], timed["detail"]
                ok = True if timed["ok"] or near else False
                l = OTHER_LIK * _timed_lr(timed, o["price"])
            else:
                ok, detail, l = _bar_check(bars, o["sessions"], o["price"],
                                            opens if _reaches_next_open(o, hi) else None)
                if ck and ck["trusted"] and ok is not False:
                    # This story is timed, but this name has no minute bars: an
                    # untimed "inside the day's range" mustn't outscore names
                    # held to the cent — it counts as unchecked.
                    l = min(l, UNCHECKED_LIK)
                    detail += " · not timed (no minute bars)"
            lik *= l
            checks.append({"ok": ok, "detail": detail, "date": o["sessions"][0] if o["sessions"] else None,
                           "price": o["price"], "timed": timed is not None, "near": near})
        nm = NH.check(c["code"], c.get("name"), letters, universe, name_rate) if letters else None
        if nm:
            lik *= nm.pop("lr")
            checks.insert(0, nm)
        twin = twins.get(c["code"])
        if twin:
            lik *= {"match": TW.MATCH_BOOST, "mismatch": TW.MISMATCH_CUT}.get(twin["status"], 1.0)
            checks.insert(0, {"ok": {"match": True, "mismatch": False}.get(twin["status"]), "detail": TW.detail(twin),
                              "date": None, "price": None, "timed": False, "twin": True})
        # price checks only: the name and twin rows aren't stories
        priced = [k for k in checks if not k.get("name_hint") and not k.get("twin")]
        rows.append({**c, "twin": twin, "weight": math.exp(c["score"] / 20) * lik, "checks": checks,
                     "matched": sum(1 for k in priced if k["ok"]), "missed": sum(1 for k in priced if k["ok"] is False),
                     # No price data for any story (an OTC name moomoo won't
                     # quote): its odds are just its prior — never the leader.
                     "unchecked": bool(priced) and all(k["ok"] is None for k in priced)})
    prior_total = sum(math.exp(c["score"] / 20) for c in pool) or 1.0
    other = prior_total * OTHER_PRIOR / (1 - OTHER_PRIOR) * (OTHER_LIK ** len(obs))
    total = sum(r["weight"] for r in rows) + other
    for r in rows:
        r["prob"] = round(r["weight"] / total, 4) if total else 0.0
        del r["weight"]
    rows.sort(key=lambda r: (r["unchecked"], -r["prob"], r["code"]))
    if confirmed:
        for r in rows:
            r["prob"] = 1.0 if r["code"] == confirmed else 0.0
    # A front-runner today's screen no longer lists (it drifted to within 3% of
    # its high, say) still shows his pattern checks, from its saved daily bars.
    listed = {c["code"] for c in ((D.to_out(p)["result"] or {}).get("candidates") or [])}
    for r in rows[:PATTERN_TOP]:
        if r["code"] not in listed and not r["unchecked"]:
            r["pattern"] = D.pattern_from_bars(session, p, r["code"], r.get("name"))
    lead = next((r for r in rows if not r["unchecked"]), None)
    status = "confirmed" if confirmed else (
        "near_certain" if lead and lead["prob"] >= NEAR_CERTAIN and lead["matched"] >= 2 else "open")
    return {
        "computed_at": _now().isoformat(),
        "stories": len(obs),
        "observations": obs,
        "candidates": rows,
        "other_prob": 0.0 if confirmed else round(other / total, 4) if total else 1.0,
        "status": status,
        "confirmed": confirmed,
        "shown_as": shown,
        "pool": [{"code": c["code"], "name": c.get("name"), "score": c["score"],
                  **({"src": c["src"]} if c.get("src") else {})} for c in pool],
        "name_hint": letters,
    }
