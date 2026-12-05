"""A followed trader's disclosed trades + his measured playbook, and his blurred
new picks with the decoded candidates. See services/trader_service.py and
services/trader_decode.py."""
import base64
import json
import logging
import os
import subprocess
import threading
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import TraderPending, TraderStory
from ..moomoo_client import MoomooError
from ..services import trader_decode as D
from ..services import trader_journal as J
from ..services import trader_story as S
from ..services import trader_storylog as SL
from ..services import story_clock as SC
from ..services.media_store import drop_images, media_root, next_index, save_images
from ..services import trader_service as T
from ..services import trader_twins as TW
from ..services import trader_namehint as NH
from ..services import trader_watch as W

router = APIRouter()
log = logging.getLogger("trader")
_MEDIA = "trader_media"  # story screenshots, data/trader_media/<pick id>/<n>.png


class TradesIn(BaseModel):
    trades: list[dict]  # [{code, entry_price, entry_date, qty, stop_price, exit_*, status, note, ...}]


@router.get("/trader/{trader}")
def trader_board(trader: str) -> dict:
    """Every logged trade with each entry rule measured from cached bars, plus
    the win rate (known outcomes only) and each rule's hit rate."""
    with SessionLocal() as s:
        return T.board(s, trader)


@router.get("/trader/trade/{trade_id}/chart")
def trader_trade_chart(trade_id: int) -> dict:
    """Daily bars around one trade with EMA20 / 30 / 50 / 150 (cached only)."""
    with SessionLocal() as s:
        out = T.chart(s, trade_id)
    if out is None:
        raise HTTPException(status_code=404, detail="no such trade")
    return out


@router.post("/trader/{trader}/trades")
def trader_upsert(trader: str, body: TradesIn) -> dict:
    """Add or update trades (keyed by ticker + entry price + entry date)."""
    def run():
        with SessionLocal() as s:
            return T.upsert(s, trader, body.trades)
    return with_write_retry(run)


class PendingIn(BaseModel):
    story_date: str  # YYYY-MM-DD
    cost: float
    qty: int | None = None
    last_price: float | None = None
    note: str | None = None
    images: list[str] = []  # base64 data URLs (the story screenshot, pasted or picked)


class ImagesIn(BaseModel):
    images: list[str]


class RevealIn(BaseModel):
    code: str


def _decode(request: Request, pid: int) -> dict:
    """Run the screen OUTSIDE any write transaction (a network call must never
    hold the SQLite writer), then save the result."""
    with SessionLocal() as s:
        p = s.get(TraderPending, pid)
        if p is None:
            raise HTTPException(status_code=404, detail="no such pick")
        s.expunge(p)
    try:
        D.decode(request.app.state.client, SessionLocal(), p)
    except MoomooError as exc:
        raise HTTPException(status_code=502, detail=f"screen failed: {exc}")

    def save():
        with SessionLocal() as s:
            row = s.get(TraderPending, pid)
            row.result_json, row.decoded_at, row.updated_at = p.result_json, p.decoded_at, p.updated_at
            s.commit()
            return D.to_out(row)
    return with_write_retry(save)


@router.get("/trader/{trader}/pending")
def trader_pending(trader: str) -> dict:
    """Blurred picks (newest first) with their last decode, and how often the
    decoder's #1 / top-3 turned out right once he revealed the name."""
    with SessionLocal() as s:
        return D.board(s, trader)


@router.post("/trader/{trader}/pending")
def trader_pending_add(trader: str, body: PendingIn, request: Request) -> dict:
    """Log a blurred position from a story and decode it straight away (one
    moomoo screen — no history quota)."""
    def add():
        with SessionLocal() as s:
            now = datetime.now(timezone.utc).isoformat()
            p = TraderPending(trader=trader, story_date=body.story_date, cost=body.cost, qty=body.qty,
                              last_price=body.last_price, note=body.note, status="open", created_at=now)
            s.add(p)
            s.flush()  # the id names the screenshot folder
            p.images_json = json.dumps(save_images(_MEDIA, p.id, body.images))
            s.commit()
            return p.id
    pid = with_write_retry(add)
    return _decode(request, pid)


@router.post("/trader/pending/{pid}/decode")
def trader_pending_decode(pid: int, request: Request) -> dict:
    """Re-run the candidate screen with today's prices."""
    return _decode(request, pid)


@router.post("/trader/pending/{pid}/reveal")
def trader_pending_reveal(pid: int, body: RevealIn, request: Request) -> dict:
    """He revealed the name: record it and where the decoder had ranked it, log
    it in his trade log, and re-check his other open picks against it in the
    background (one of them may be its leveraged twin)."""
    def run():
        with SessionLocal() as s:
            p = s.get(TraderPending, pid)
            if p is None:
                raise HTTPException(status_code=404, detail="no such pick")
            D.reveal(p, body.code, s)
            s.commit()
            return D.to_out(p), p.trader
    out, trader = with_write_retry(run)
    _recheck_others(request, trader, {pid})
    return out


def _recheck_others(request: Request, trader: str, skip: set[int]) -> None:
    """Recompute every other open pick's odds in a background thread."""
    with SessionLocal() as s:
        ids = [r.id for r in s.execute(
            select(TraderPending).where(TraderPending.trader == trader, TraderPending.status == "open")
        ).scalars() if r.id not in skip]
    if not ids:
        return

    def job():
        for i in ids:
            try:
                _refresh(request, i)
            except Exception:  # noqa: BLE001 - one pick failing mustn't stop the rest
                pass
    threading.Thread(target=job, name="trader-recheck", daemon=True).start()


@router.delete("/trader/pending/{pid}")
def trader_pending_drop(pid: int) -> dict:
    """Drop a pick (logged by mistake, or closed without ever being revealed)."""
    def run():
        with SessionLocal() as s:
            p = s.get(TraderPending, pid)
            if p is None:
                raise HTTPException(status_code=404, detail="no such pick")
            p.status = "dropped"
            p.images_json = None
            s.commit()
        drop_images(_MEDIA, pid)
        return {"ok": True}
    return with_write_retry(run)


@router.post("/trader/pending/{pid}/images")
def trader_pending_images(pid: int, body: ImagesIn) -> dict:
    """Add more story screenshots to a pick (a later story of the same position)."""
    def run():
        with SessionLocal() as s:
            p = s.get(TraderPending, pid)
            if p is None:
                raise HTTPException(status_code=404, detail="no such pick")
            have = json.loads(p.images_json) if p.images_json else []
            p.images_json = json.dumps(have + save_images(_MEDIA, pid, body.images, next_index(have)))
            s.commit()
            return D.to_out(p)
    return with_write_retry(run)


@router.get("/trader_media/{pid}/{name}")
def trader_media(pid: int, name: str) -> FileResponse:
    path = media_root(_MEDIA) / str(pid) / os.path.basename(name)  # basename blocks traversal
    if not path.exists():
        raise HTTPException(status_code=404, detail="not found")
    return FileResponse(path, headers={"Cache-Control": "public, max-age=31536000, immutable"})


@router.get("/trader/{trader}/stories")
def trader_stories(trader: str) -> dict:
    """The Story Log: every uploaded story (newest first) with its moves vs the
    story before, each position's timeline, and his habits counted from them."""
    with SessionLocal() as s:
        return SL.load(s, trader)


@router.get("/trader_stories/{sid}/{name}")
def trader_story_image(sid: int, name: str) -> FileResponse:
    path = media_root(SL.MEDIA) / str(sid) / os.path.basename(name)
    if not path.exists():
        raise HTTPException(status_code=404, detail="not found")
    return FileResponse(path, headers={"Cache-Control": "public, max-age=31536000, immutable"})


@router.delete("/trader/story/{sid}")
def trader_story_delete(sid: int) -> dict:
    """Remove one log entry (a wrong upload). His trades and picks are untouched."""
    def run():
        with SessionLocal() as s:
            row = s.get(TraderStory, sid)
            if row is None:
                raise HTTPException(status_code=404, detail="no such story")
            s.delete(row)
            s.commit()
        drop_images(SL.MEDIA, sid)
        return {"ok": True}
    return with_write_retry(run)


# ---- story updates: every later story narrows the blurred stock down ---------


class StoryIn(BaseModel):
    image: str  # base64 data URL of one story screenshot
    now_local: str | None = None  # the uploader's clock, ISO with offset (reads the phone clock + "3h")
    sessions: list[str] | None = None  # override: the US session date(s) the prices are from


_CLOCK_JOBS: set[int] = set()
_CLOCK_LOCK = threading.Lock()
CLOCK_ALIVE_MAX = 4  # candidates per pick given minute bars (each new name = 1 quota slot)
CLOCK_PAUSE_S = 6.0  # between stocks, so your own history calls get a free slot


def _clock_targets(pid: int) -> list[tuple[list[str], str, str]]:
    """(codes, lo, hi) per timed story: its anchors + the candidates still in
    the running, strongest first. "In the running" = no definite miss, OR
    already timed: a name that has minute bars costs no more quota, and
    dropping it after one timed miss left its later stories untimed (TEVA,
    2026-11-10: stories 4-6 never got minute bars, so they could never clear
    it)."""
    with SessionLocal() as s:
        p = s.get(TraderPending, pid)
        if p is None:
            return []
        ev = S.evidence(s, p)
    alive = [c["code"] for c in ev["candidates"]
             if c.get("matched", 0) > 0 and (c.get("missed", 0) == 0 or any(k.get("timed") for k in c["checks"]))
             ][:CLOCK_ALIVE_MAX]
    out = []
    for o in ev["observations"]:
        if o.get("anchors") and o["sessions"]:
            lo, hi = SC.window(o["sessions"], o.get("posted_at"))
            out.append(([a["code"] for a in o["anchors"]] + alive, lo, hi))
    return out


def _start_clock_job(client, pid: int) -> None:
    with _CLOCK_LOCK:
        if pid in _CLOCK_JOBS:
            return
        _CLOCK_JOBS.add(pid)

    def run():
        try:
            fetched = []
            for codes, lo, hi in _clock_targets(pid):
                fetched += SC.fetch_minutes(client, SessionLocal, codes, lo, hi, pause=CLOCK_PAUSE_S)
            if fetched:  # new minute bars → re-time the stories
                def save():
                    with SessionLocal() as s:
                        row = s.get(TraderPending, pid)
                        row.evidence_json = json.dumps(S.evidence(s, row), separators=(",", ":"))
                        row.updated_at = datetime.now(timezone.utc).isoformat()
                        s.commit()
                with_write_retry(save)
        except Exception:  # never let a background timing take the server down
            log.exception("story clock job failed for pick %s", pid)
        finally:
            with _CLOCK_LOCK:
                _CLOCK_JOBS.discard(pid)

    threading.Thread(target=run, name=f"story-clock-{pid}", daemon=True).start()


def _refresh(request: Request, pid: int) -> dict:
    """Download the leading candidates' bars (history quota), re-screen, then
    recompute the odds from every story. Network calls run with no write
    transaction open."""
    with SessionLocal() as s:
        p = s.get(TraderPending, pid)
        if p is None:
            raise HTTPException(status_code=404, detail="no such pick")
        obs = S.observations(s, p)
        pool = S.pool_of(p)
        twin_codes = [t["code"] for t in TW.twins(s, p, obs)]
        s.expunge(p)
    client = request.app.state.client
    dates = [d for o in obs for d in o["sessions"]] or [p.story_date]
    start = (date.fromisoformat(min(dates)) - timedelta(days=10)).isoformat()
    # Leveraged twins: keep only ETFs trading near his cost (a snapshot, no
    # quota), then their bars, so the evidence can check every story's price.
    if twin_codes:
        try:
            px = client.snapshots(twin_codes)
        except MoomooError:
            px = {}
        near = [c for c in twin_codes if px.get(c) and 0.6 * p.cost <= px[c] <= 1.6 * p.cost][:6]
        if near:
            S.fetch_bars(client, SessionLocal, near, start)
    # The blurred name's visible letters ("sd..."): every listed stock / ETF
    # with them in its name and priced near his cost joins the pool (snapshots,
    # no quota) and gets its daily bars - the stock screen never lists ETFs.
    if p.status == "open" and NH.hint_of(p):
        try:
            swept = NH.sweep(client, p, [o["price"] for o in obs if o.get("price")])
        except MoomooError as exc:
            log.info("name sweep %s: %s", pid, exc)
            swept = []
        new = [c for c in swept if c["code"] not in {x["code"] for x in pool}]
        if new:
            # a year of bars, not just the stories' days: his pattern checks
            # (EMA30 zone, 52-week high...) need it, and moomoo's quota counts
            # stocks, not bars - the same one slot either way
            year = (date.fromisoformat(p.story_date) - timedelta(days=420)).isoformat()
            S.fetch_bars(client, SessionLocal, [c["code"] for c in new], year)
            with SessionLocal() as s:
                for c in new:
                    pat = D.pattern_from_bars(s, p, c["code"], c.get("name"))
                    if pat:  # the same 0-100 score the screened names carry
                        c["score"] = pat["score"]
            p.evidence_json = NH.merge_pool(p.evidence_json, new)
            pool = S.pool_of(p)

    # Bars first, so the re-screen's Traded At His Cost check can read them...
    fetched = [c["code"] for c in pool[: S.EVIDENCE_TOP]]
    S.fetch_bars(client, SessionLocal, fetched, start)
    if p.status == "open":
        try:
            D.decode(client, SessionLocal(), p)
        except MoomooError:
            pass  # keep the last screen; the odds still update from the stories
        # ... then any name the screen just added (a new pick has no pool yet).
        new = [c["code"] for c in S.pool_of(p)[: S.EVIDENCE_TOP] if c["code"] not in fetched]
        if new:
            S.fetch_bars(client, SessionLocal, new, start)
            if not fetched:
                try:
                    D.decode(client, SessionLocal(), p)
                except MoomooError:
                    pass

    # Nobody fits every story yet: the pattern score only picked whose bars to
    # download, and the name below the cut may be the one (TEVA, 2026-11-05:
    # #9 by score, matched all 3 stories once its bars were in). So check the
    # rest of the pool too - at most POOL_MAX - EVIDENCE_TOP more quota slots.
    try:
        with SessionLocal() as s:
            ev = S.evidence(s, p)
        rest = S.unchecked_if_no_fit(ev)
        if rest:
            S.fetch_bars(client, SessionLocal, rest, start)
    except Exception as exc:  # noqa: BLE001 - the odds still update from what's cached
        log.info("evidence top-up %s: %s", pid, exc)

    # Story clock: 1-minute bars for the stories that show names in the clear,
    # fetched in the background (moomoo paces history at ~4 s a page, so a
    # first timing takes a minute or two); the odds recompute when it lands.
    _start_clock_job(client, pid)

    def save():
        with SessionLocal() as s:
            row = s.get(TraderPending, pid)
            row.result_json, row.decoded_at = p.result_json, p.decoded_at
            # keep the name sweep's additions (merged into the detached copy)
            extra = [c for c in S.pool_of(p) if c.get("src") == "name"]
            if extra:
                row.evidence_json = NH.merge_pool(row.evidence_json, extra)
            # A name that just joined the list gets its bars on the next refresh.
            row.evidence_json = json.dumps(S.evidence(s, row), separators=(",", ":"))
            row.updated_at = datetime.now(timezone.utc).isoformat()
            s.commit()
            return D.to_out(row)
    return with_write_retry(save)


@router.post("/trader/{trader}/story")
def trader_story(trader: str, body: StoryIn, request: Request) -> dict:
    """Read one story screenshot (Claude, no tools, subscription-only), match
    each holdings row to an open pick by shares + cost, and update the odds.
    A blurred row no pick has becomes a new pick; a row that now shows its
    ticker reveals the pick (100%)."""
    try:
        read = S.read_story(body.image)
    except (RuntimeError, subprocess.TimeoutExpired) as exc:
        raise HTTPException(status_code=502, detail=f"couldn't read the screenshot: {exc}")
    now_local = datetime.fromisoformat(body.now_local) if body.now_local else datetime.now().astimezone()
    return _ingest(request, trader, body.image, read, now_local, body.sessions)


def _ingest(request: Request, trader: str, image: str, read: dict, now_local: datetime,
            sessions_override: list[str] | None = None) -> dict:
    """Apply one read screenshot: holdings rows to the picks and the exit watch,
    and every upload to the Story Log / Journal."""
    post = J.kind_of(read) != "holdings"
    # count the story's age back from when the screenshot was TAKEN, not uploaded
    taken = S.taken_at(image, now_local.tzinfo)
    now_local = taken or now_local
    if post and not read.get("posted_ago") and not sessions_override:
        # a post whose age isn't in this screenshot: its date is unknown, not
        # today (a second screenshot of the same post usually shows it)
        day, posted_at, sessions = None, None, []
    else:
        day = S.story_date(read.get("posted_ago"), read.get("clock"), now_local)
        if sessions_override:
            posted_at, sessions = None, sorted(set(sessions_override), reverse=True)
        else:
            posted_at, sessions = S.sessions_for(read.get("posted_ago"), read.get("clock"), now_local)

    def image_for(p: TraderPending) -> str | None:
        if p.id is None:
            return None
        have = json.loads(p.images_json) if p.images_json else []
        got = save_images(_MEDIA, p.id, [image], next_index(have))
        p.images_json = json.dumps(have + got)
        return got[0] if got else None

    def apply():
        with SessionLocal() as s:
            if post:
                # a post's single position card isn't his holdings screen: no
                # picks. Only a trade review's caption may say he sold (never
                # "seen"); a recap's "people say I should have sold" must not
                out = {"matched": [], "revealed": [], "new": [], "known": [], "touched": [], "skipped": []}
                review = J.kind_of(read) == "trade_review" and sessions
                if review:
                    out["revealed"] += W.reveal_from_caption(s, trader, read.get("caption") or "")
                out["exits"] = W.apply_story(s, trader, {"caption": read.get("caption"), "rows": []}, sessions) if review else []
            else:
                out = S.apply_rows(s, trader, read, sessions, posted_at, image_for)
                # a caption closing a pick he never showed reveals it first...
                out["revealed"] += W.reveal_from_caption(s, trader, read.get("caption") or "")
                # ...then the exit watch: sold (closed) / trimmed / missing
                out["exits"] = W.apply_story(s, trader, read, sessions)
            # the Story Log keeps every upload, blurred or not
            row = SL.record(s, trader, image, read, sessions, posted_at, {
                k: v for k, v in out.items() if k not in ("skipped", "touched")
            }, story_date=day, taken_at=taken.isoformat() if taken else None)
            out["story_id"], out["kind"], out["story_date"] = row.id, row.kind, row.story_date
            s.commit()
            return out
    summary = with_write_retry(apply)
    picks = [_refresh(request, pid) for pid in summary["touched"]]
    if summary.get("revealed"):
        _recheck_others(request, trader, set(summary["touched"]))
    return {"read": read, "sessions": sessions, "posted_at": posted_at, "summary": summary, "picks": picks}


@router.post("/trader/story/{sid}/reread")
def trader_story_reread(sid: int, request: Request) -> dict:
    """Read a saved upload again (e.g. after the reader learned post kinds):
    the same screenshot updates its own entry."""
    with SessionLocal() as s:
        row = s.get(TraderStory, sid)
        if row is None or not row.image:
            raise HTTPException(status_code=404, detail="no such story")
        trader, path = row.trader, media_root(SL.MEDIA) / str(sid) / row.image
        taken = row.taken_at
    ext = path.suffix.lstrip(".").lower().replace("jpg", "jpeg") or "png"
    image = f"data:image/{ext};base64," + base64.b64encode(path.read_bytes()).decode()
    try:
        read = S.read_story(image)
    except (RuntimeError, subprocess.TimeoutExpired) as exc:
        raise HTTPException(status_code=502, detail=f"couldn't read the screenshot: {exc}")
    now_local = datetime.fromisoformat(taken) if taken else datetime.now().astimezone()
    return _ingest(request, trader, image, read, now_local)


@router.get("/trader/{trader}/journal")
def trader_journal(trader: str) -> dict:
    """Mentor's Journal: his trade reviews, monthly recaps and market views, each
    linked to the trades it's about, plus the sectors he favours lately and how
    holding through earnings has gone for him."""
    with SessionLocal() as s:
        trades = T.board(s, trader)["trades"]
        return J.board(s, trader, trades)


@router.post("/trader/{trader}/earnings_check")
def trader_earnings_check(trader: str, request: Request) -> dict:
    """Fetch the earnings report dates of every stock he traded (moomoo, cached
    12 h per stock), outside any write transaction, then return the habit."""
    with SessionLocal() as s:
        J.earnings_dates(request.app.state.client, s, trader)
    return trader_journal(trader)


@router.post("/trader/pending/{pid}/evidence")
def trader_pending_evidence(pid: int, request: Request) -> dict:
    """Recompute a pick's odds (fetching the leading candidates' bars)."""
    return _refresh(request, pid)
