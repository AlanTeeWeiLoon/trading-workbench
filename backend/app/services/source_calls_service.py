"""Did the Insight sources' stock calls actually work out?

Every video note carries per-ticker plans with a stance (bullish / bearish /
neutral / watch) and the reason the presenter gave. This module snapshots those
calls, scores the directional ones against real price history, and aggregates a
win rate per source.

WHY A TABLE OF ITS OWN
    `video_notes` is purged after a month by the retention cleanup, so a 21-day
    call would be deleted around the time it resolves and the record could never
    accumulate. `source_calls` is never auto-pruned - it IS the track record.

THE SCORING RULE (stated in full because the point of this feature is that the
rule is inspectable - the commercial finfluencer trackers don't publish theirs):

  Anchor    The OPEN of the first session after the call date. All four sources
            publish after the US close and discuss the session that already
            happened, so scoring from the call day's own close would be
            look-ahead bias.

  Barrier   w = ATR_BARRIER_K * ATR(14)% * sqrt(H), where ATR uses only bars up
            to and including the call date. Volatility scales with the square
            root of time, so one constant covers every horizon, and a 5% move
            means something different for MU than for BRK.B - using each stock's
            own volatility is what makes the sources comparable at all. The 0.5
            is not a fudge factor: ATR measures a bar's FULL high-to-low range,
            which spans both directions, while the barrier is a one-way distance
            from the entry - so roughly half the range is the typical one-way
            excursion. Measured on the real calls, the unhalved version left 95%
            of them 'flat' (a win rate off 3 samples, i.e. useless); at 0.5 about
            half resolve, which is the balance between counting ordinary noise
            as a call and never deciding anything.

  Outcome   Walk H bars from the anchor and take the FIRST barrier touched:
            hit (the way the source said) / miss (the other way) / flat (neither,
            so the call led nowhere) / pending (not enough bars yet). When both
            barriers fall inside one bar the call is scored a MISS - the
            pessimistic reading, matching the backtest engine's
            stop-before-target convention, so the score never flatters a source.

  Win rate  hits / (hits + misses). Flat is deliberately NOT in the denominator:
            "when this source produces a decisive move, is the direction right"
            and "how often does it produce one at all" are different questions,
            and the second is reported separately.

  Market    move_pct is also measured close-to-close over the walked window and
            compared with US.SPY over the same dates, signed so a correct bearish
            call is positive. In a rising market almost any bullish call "wins";
            the excess over SPY is what says whether listening actually helped.

Small samples are the standing hazard here - a 70% from 12 calls is noise - so
every rate carries its n and a 95% Wilson interval, and no source is ranked
below MIN_SCORED.
"""
import json
import logging
import math
import threading
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import SourceCall, VideoNote
from ..moomoo_client import MoomooError
from .exits import atr_series
from .force_strike_service import Bar, bars_from_rows
from .kline_service import get_candles, read_cached
from . import source_levels

log = logging.getLogger(__name__)

HORIZONS = (5, 10, 21)  # trading days
ATR_PERIOD = 14
# ATR is a full high-to-low range (both directions); a barrier is one-way from
# the entry, so half the range is the like-for-like distance. See the module
# docstring for the measurement that confirmed it.
ATR_BARRIER_K = 0.5
BENCHMARK = "US.SPY"
MIN_SCORED = 10  # a source isn't ranked below this many decided calls
REPEAT_WINDOW_DAYS = 5  # collapse_repeats: same source+ticker+stance inside this span
_WARMUP_DAYS = 120  # calendar days of history before the first call, for ATR

# Only one sweep at a time. Two overlapping runs fetch the SAME tickers twice,
# and a distinct-stock download quota is spent per fetch, so a second caller
# (a manual POST landing on top of the boot thread, or a client that retried
# after ITS timeout while the request kept running server-side) is pure waste.
_RESOLVE_LOCK = threading.Lock()

# Below this many free download slots, score from cache instead of fetching.
# The quota caps DISTINCT stocks, and a sweep can touch hundreds of tickers,
# so an unguarded run can drain it and leave the screener and backtests unable
# to pull a new name for weeks. Scoring is cheap when candles are cached, and
# what it cannot resolve today stays pending and resolves on a later run.
_QUOTA_FLOOR = 20


def _quota_remaining(client) -> int | None:
    """Free download slots, or None when the quota cannot be read (reading it
    does not consume it)."""
    try:
        return int(client.history_kl_quota().get("remain"))
    except Exception as exc:  # never let a quota probe fail the sweep
        log.debug("source calls: quota check failed: %s", exc)
        return None

DIRECTIONAL = ("bullish", "bearish")

# Index pseudo-tickers that show up in plans but have no tradeable candles.
_INDEX_SYMBOLS = {"SPX", "NDX", "DJI", "RUT", "VIX", "COMP", "DXY", "TNX", "IXIC", "SOX"}

# A call moomoo still has no prices for this long after it was made is not
# "not downloaded yet": the code isn't a US listing moomoo knows (SKHYNIX,
# FIGMA, BRKB ...). And a ticker whose newest bar is this old has stopped
# trading, so its open horizons can never finish. Both only on a LIVE read.
_UNPRICED_GIVE_UP_DAYS = 45
_STALE_BARS_DAYS = 10


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sym(t: str) -> str:
    """US.NVDA -> NVDA (the same normalization the consensus panel uses)."""
    return (t.split(".")[-1] if t else t).upper()


def _pdate(s: str | None) -> str | None:
    """Any ISO-ish string -> 'YYYY-MM-DD', or None if it isn't one."""
    head = (s or "")[:10]
    try:
        datetime.strptime(head, "%Y-%m-%d")
    except ValueError:
        return None
    return head


def _today() -> str:
    return date.today().isoformat()


def _shift_days(day: str, days: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=days)).isoformat()


# ---------------------------------------------------------------- harvesting


def sync_calls(session: Session) -> dict:
    """Copy every video note's plans into `source_calls`.

    Upserts on (video_id, code) - plan entries have no id of their own and a
    re-summarization replaces the whole plans list, so that pair is the only
    stable identity. Rows are updated in place and never deleted: a call already
    scored stays in the record even if the note is later rewritten or purged.
    Pure SQLite, no network.
    """
    existing = {
        (r.video_id, r.code): r for r in session.execute(select(SourceCall)).scalars()
    }
    added = updated = 0
    now = _now()

    for note in session.execute(select(VideoNote)).scalars():
        day = _pdate(note.published) or _pdate(note.created_at)
        if day is None:
            continue
        try:
            plans = json.loads(note.plans_json) if note.plans_json else []
        except (ValueError, TypeError):
            plans = []
        source = note.channel or note.source or "Unknown"
        for plan in plans:
            if not isinstance(plan, dict):
                continue
            code = (plan.get("code") or "").strip()
            if not code:
                continue
            stance = (plan.get("stance") or "watch").strip().lower()
            row = existing.get((note.video_id, code))
            lv = source_levels.stated(plan, stance)
            lv_json = json.dumps(lv, ensure_ascii=False, separators=(",", ":")) if lv else None
            if row is not None and row.levels_json != lv_json:
                row.levels_json = lv_json
                row.level_json = None  # re-score the new levels
                row.updated_at = now
            if row is None:
                row = SourceCall(
                    created_at=now,
                    video_id=note.video_id,
                    code=code,
                    symbol=_sym(code),
                    call_date=day,
                    stance=stance,
                )
                row.levels_json = lv_json
                session.add(row)
                existing[(note.video_id, code)] = row
                added += 1
            elif (row.stance, row.call_date, row.note) == (stance, day, plan.get("note")):
                continue  # unchanged - leave the scoring columns alone
            else:
                updated += 1
            row.source = source
            row.url = note.url
            row.name = plan.get("name")
            row.stance = stance
            row.call_date = day
            row.note = plan.get("note")
            row.updated_at = now

    # Social posts (TrendFeed on Threads): only the setup / signal posts are
    # calls; a meme or a promo naming a ticker isn't. One post = one "video".
    from ..db.models import SocialPost
    from .social_service import SCORED

    for post in session.execute(select(SocialPost).where(SocialPost.category.in_(SCORED))).scalars():
        try:
            plans = json.loads(post.plans_json) if post.plans_json else []
        except (ValueError, TypeError):
            plans = []
        vid = f"social:{post.code}"
        for plan in plans:
            code = (plan.get("code") or "").strip() if isinstance(plan, dict) else ""
            if not code:
                continue
            stance = (plan.get("stance") or "watch").strip().lower()
            row = existing.get((vid, code))
            lv = source_levels.stated(plan, stance)
            lv_json = json.dumps(lv, ensure_ascii=False, separators=(",", ":")) if lv else None
            if row is not None and row.levels_json != lv_json:
                row.levels_json = lv_json
                row.level_json = None
                row.updated_at = now
            if row is None:
                row = SourceCall(created_at=now, video_id=vid, code=code, symbol=_sym(code),
                                 call_date=post.posted_date, stance=stance, levels_json=lv_json)
                session.add(row)
                existing[(vid, code)] = row
                added += 1
            elif (row.stance, row.call_date, row.note) == (stance, post.posted_date, plan.get("note")):
                continue
            else:
                updated += 1
            row.source = post.source
            row.url = post.url
            row.name = plan.get("name")
            row.stance = stance
            row.call_date = post.posted_date
            row.note = plan.get("note")
            row.updated_at = now

    # A followed trader's real trades (Mentor Academy's Instagram stories): every
    # position is a long call, dated the day he bought — scored on the same
    # 0.5×ATR first-touch barrier as the video calls, so it sits on the same board.
    # His own exits / win rate stay on the Insight → Mentor tab.
    from ..db.models import TraderTrade

    names = {"mentor": "Mentor Academy"}
    _EXIT_WORD = {"stop": "stop", "trail": "trailing stop", "target": "took profit", "lock": "locked +5%",
                  "rotation": "rotated out", "gone": "left his holdings — date estimated"}
    for t in session.execute(select(TraderTrade)).scalars():
        vid = f"trader:{t.id}"
        day = t.entry_date
        note = f"Bought {t.qty:,} @ {t.entry_price:g}" if t.qty else f"Bought @ {t.entry_price:g}"
        # His own exit, so the ledger shows how the trade really ended next to
        # the barrier score (which is the same test every source gets).
        if t.exit_date and t.exit_price:
            pct = (t.exit_price / t.entry_price - 1) * 100 if t.entry_price else 0.0
            why = _EXIT_WORD.get(t.exit_reason or "", "")
            note += f" · sold {t.exit_date} @ {t.exit_price:g} ({pct:+.1f}%{', ' + why if why else ''})"
        elif t.status == "open":
            note += " · still holding"
        else:
            note += " · exit not shown"
        row = existing.get((vid, t.code))
        if row is None:
            row = SourceCall(created_at=now, video_id=vid, code=t.code, symbol=_sym(t.code),
                             call_date=day, stance="bullish")
            session.add(row)
            existing[(vid, t.code)] = row
            added += 1
        elif (row.call_date, row.note) == (day, note):
            continue
        else:
            updated += 1
        row.source = names.get(t.trader, t.trader)
        row.url = "https://www.instagram.com/@mentor-academy/" if t.trader == "mentor" else None
        row.name = t.name
        row.stance = "bullish"
        row.call_date = day
        row.note = note
        row.updated_at = now

    session.commit()
    total = session.query(SourceCall).count()
    return {"added": added, "updated": updated, "total": total}


# ---------------------------------------------------------------- evaluation


def _skip_reason(row: SourceCall) -> str | None:
    """Why this call can NEVER be scored, as opposed to merely not yet.

    Only permanent facts belong here: a row with a skip_reason is never revisited
    by resolve_calls, so anything transient (candles not downloaded, OpenD down)
    must stay pending instead.
    """
    if row.stance not in DIRECTIONAL:
        return "not directional"
    if not row.code.startswith("US."):
        return "not a US listing"
    if row.symbol in _INDEX_SYMBOLS:
        return "index, not tradeable"
    return None


def _wilson(hits: int, n: int) -> tuple[float | None, float | None]:
    """95% Wilson interval for a proportion - the honest way to read a win rate
    off 12 calls. Returns (lo, hi), both None when there is no sample."""
    if n <= 0:
        return None, None
    z = 1.96
    p = hits / n
    denom = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = z / denom * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return round(max(0.0, center - half), 4), round(min(1.0, center + half), 4)


def _anchor_index(bars: list[Bar], call_date: str) -> int | None:
    """Index of the first bar AFTER the call date - the session you could
    actually have acted in."""
    for i, b in enumerate(bars):
        if b.d > call_date:
            return i
    return None


def _bench_pct(spy: list[Bar], entry_date: str, end_date: str) -> float | None:
    """SPY over exactly the dates the call was live, entered at the open like the
    stock, so both sides are measured the same way."""
    start = next((b for b in spy if b.d == entry_date), None)
    end = next((b for b in spy if b.d == end_date), None)
    if start is None or end is None or not start.o:
        return None
    return (end.c - start.o) / start.o * 100.0


def evaluate_call(
    bars: list[Bar], call_date: str, stance: str, spy: list[Bar] | None = None
) -> dict | None:
    """Score one call against price history. Returns None when the call can't be
    anchored yet (no session after the call date, or ATR not warm).

    Deliberately free of the DB so the rule can be unit-tested on synthetic bars.
    """
    anchor = _anchor_index(bars, call_date)
    if anchor is None or anchor == 0:
        return None
    entry = bars[anchor].o
    if not entry:
        return None
    # ATR from bars up to and INCLUDING the call date only - never after it.
    atr = atr_series(bars[:anchor], ATR_PERIOD)
    atr_val = atr[-1] if atr else None
    if not atr_val:
        return None
    atr_pct = atr_val / entry
    bullish = stance == "bullish"

    horizons: dict[str, dict] = {}
    for h in HORIZONS:
        width = ATR_BARRIER_K * atr_pct * math.sqrt(h)
        upper = entry * (1 + width)
        lower = entry * (1 - width)
        end = anchor + h  # exclusive
        last = min(end, len(bars))

        outcome: str | None = None
        resolved_i: int | None = None
        for i in range(anchor, last):
            b = bars[i]
            up, dn = b.h >= upper, b.l <= lower
            # The barrier AGAINST the call is tested first, so a bar spanning
            # both is scored a miss rather than a hit.
            if bullish:
                outcome = "miss" if dn else ("hit" if up else None)
            else:
                outcome = "miss" if up else ("hit" if dn else None)
            if outcome:
                resolved_i = i
                break

        if outcome is None:
            if last < end:
                horizons[str(h)] = {"o": "pending"}
                continue
            outcome, resolved_i = "flat", last - 1

        end_bar = bars[resolved_i]
        move = (end_bar.c - entry) / entry * 100.0
        bench = _bench_pct(spy, bars[anchor].d, end_bar.d) if spy else None
        if not bullish:  # sign both so "in the source's favour" reads positive
            move = -move
            bench = None if bench is None else -bench
        rec: dict = {"o": outcome, "d": end_bar.d, "mv": round(move, 2)}
        if bench is not None:
            rec["bm"] = round(bench, 2)
            rec["ex"] = round(move - bench, 2)
        # Terminal (horizon-END) return: where the call actually stood at the end
        # of the window, regardless of an earlier first-touch. The win rate stays
        # first-touch (stop-aware), but this makes a call that was stopped out and
        # then recovered - or hit and then reversed - visible instead of hidden.
        # Only knowable once the FULL window has elapsed (last == end); until then
        # it's genuinely in the future, so it's left off and filled on a later run.
        if last == end:
            term_bar = bars[last - 1]
            tmove = (term_bar.c - entry) / entry * 100.0
            if not bullish:
                tmove = -tmove
            rec["tv"] = round(tmove, 2)
            rec["td"] = term_bar.d
        horizons[str(h)] = rec

    return {
        "entry_date": bars[anchor].d,
        "entry_price": round(entry, 4),
        "atr_pct": round(atr_pct * 100, 3),
        "horizons": horizons,
    }


def _load_bars(
    client, session: Session, code: str, start: str, cache_only: bool = False
) -> tuple[list[Bar], bool]:
    """Cached bars, degrading to cache-only when OpenD is unreachable - one
    unfetchable ticker must never fail the whole run. `cache_only` is also set
    deliberately when the download quota is nearly spent. The flag says whether
    moomoo was actually asked (False = the cache alone answered), which is what
    lets "no bars" become a verdict instead of a retry."""
    try:
        rows = get_candles(client, session, code, start, "K_DAY", cache_only=cache_only)
        live = not cache_only
    except MoomooError as exc:
        msg = str(exc).lower()
        if "unknown stock" in msg or "otc market quote is not available" in msg:
            raise UnknownCode(code) from exc  # a verdict, not an outage
        log.warning("source calls: %s candles failed, cache only: %s", code, exc)
        rows = read_cached(session, code, start, "K_DAY")
        live = False
    return bars_from_rows(rows, "DAY"), live


class UnknownCode(Exception):
    """moomoo answered "Unknown stock" (the code isn't a listing it has: a
    misread ticker like FIGMA / BRKB, or a foreign share) or that it won't
    quote this OTC name. Both permanent for this account."""


def _pending_levels(row: SourceCall) -> bool:
    """A level card not yet decided (never scored, filled and running, or its
    entry window still open)."""
    if not row.levels_json or row.stance not in DIRECTIONAL:
        return False
    try:
        rec = json.loads(row.level_json) if row.level_json else None
    except (ValueError, TypeError):
        rec = None
    return source_levels.pending(rec)


def _level_rec(row: SourceCall) -> dict | None:
    try:
        return json.loads(row.level_json) if row.level_json else None
    except (ValueError, TypeError):
        return None


def _pending_horizons(row: SourceCall) -> bool:
    try:
        done = json.loads(row.outcomes_json) if row.outcomes_json else {}
    except (ValueError, TypeError):
        return True
    for h in HORIZONS:
        rec = done.get(str(h), {})
        o = rec.get("o", "pending")
        if o == "pending":
            return True
        # Decided by first-touch, but the window may not have fully elapsed yet, so
        # the terminal (horizon-end) return isn't recorded - keep re-scoring until
        # it can be. (Also backfills `tv` onto calls scored before it existed.)
        if o in ("hit", "miss") and "tv" not in rec:
            return True
    return False


def resolve_calls(client, session: Session, limit: int | None = None) -> dict:
    """Score every call that still has an undecided horizon.

    Single-flight: a sweep already in progress wins and this call returns
    immediately. Both entry points can fire at once - the daily boot thread and
    the manual POST - and a client that gives up on a slow request does NOT
    cancel it server-side, so a retry would otherwise stack another full sweep
    on top and pay the download quota twice.
    """
    if not _RESOLVE_LOCK.acquire(blocking=False):
        log.info("source calls: a sweep is already running, skipping this one")
        return {"evaluated": 0, "skipped": 0, "pending": 0, "errors": [], "busy": True}
    try:
        return _resolve_locked(client, session, limit)
    finally:
        _RESOLVE_LOCK.release()


def _resolve_locked(client, session: Session, limit: int | None = None) -> dict:
    """The sweep itself; always called with _RESOLVE_LOCK held.

    Groups by ticker so each stock's candles are fetched once, and pulls the SPY
    benchmark once for the whole run. Per-ticker failures are logged and counted,
    never raised - the same rule the Signals verify endpoint follows.
    """
    rows = [r for r in session.execute(select(SourceCall)).scalars() if r.skip_reason is None]
    todo: list[SourceCall] = []
    skipped = 0
    now = _now()
    for r in rows:
        reason = _skip_reason(r)
        if reason:
            r.skip_reason = reason
            r.updated_at = now
            skipped += 1
        elif _pending_horizons(r) or _pending_levels(r):
            todo.append(r)
    if skipped:
        session.commit()
    if limit is not None:
        todo = todo[:limit]
    if not todo:
        return {"evaluated": 0, "skipped": skipped, "pending": 0, "errors": []}

    remaining = _quota_remaining(client)
    cache_only = remaining is not None and remaining <= _QUOTA_FLOOR
    if cache_only:
        log.warning(
            "source calls: only %s download slot(s) left, scoring from cache "
            "(uncached tickers stay pending for a later run)",
            remaining,
        )

    start = _shift_days(min(r.call_date for r in todo), -_WARMUP_DAYS)
    spy, _ = _load_bars(client, session, BENCHMARK, start, cache_only=cache_only)
    session.commit()

    by_code: dict[str, list[SourceCall]] = {}
    for r in todo:
        by_code.setdefault(r.code, []).append(r)

    evaluated = pending = 0
    errors: list[str] = []
    for code, calls in by_code.items():
        try:
            bars, live = _load_bars(client, session, code, start, cache_only=cache_only)
        except UnknownCode:
            for r in calls:
                r.skip_reason = "unknown ticker"
                r.updated_at = now
            skipped += len(calls)
            session.commit()
            continue
        except Exception as exc:  # one bad ticker must not fail the run
            log.warning("source calls: %s failed: %s", code, exc)
            errors.append(f"{code}: {exc}")
            session.rollback()
            continue
        if not bars:
            # No candles YET is a transient state, not a verdict: the ticker may
            # simply not be downloaded, or OpenD may be down and _load_bars fell
            # back to a cold cache. Marking skip_reason here would disqualify the
            # call permanently, since resolve only ever revisits unskipped rows.
            # Leave it pending so the next run retries.
            # ...unless moomoo itself was asked and a call is long past its
            # first chance: then the code is simply not one moomoo prices.
            give_up = _shift_days(_today(), -_UNPRICED_GIVE_UP_DAYS)
            for r in calls:
                if live and r.call_date < give_up:
                    r.skip_reason = "no price data"
                    r.updated_at = now
                    skipped += 1
                else:
                    pending += 1
            log.info("source calls: %s has no bars, %d call(s) still pending", code, len(calls))
            session.commit()
            continue
        stale = live and bars[-1].d < _shift_days(_today(), -_STALE_BARS_DAYS)
        for r in calls:
            if _pending_levels(r):
                lrec = source_levels.evaluate(bars, r.call_date, r.stance, json.loads(r.levels_json))
                if lrec is not None:
                    r.level_json = json.dumps(lrec, separators=(",", ":"))
                    r.updated_at = now
            if not _pending_horizons(r):
                continue
            res = evaluate_call(bars, r.call_date, r.stance, spy)
            if res is None:
                pending += 1
                continue
            r.entry_date = res["entry_date"]
            r.entry_price = res["entry_price"]
            r.atr_pct = res["atr_pct"]
            r.outcomes_json = json.dumps(res["horizons"], separators=(",", ":"))
            r.resolved_at = now
            r.updated_at = now
            evaluated += 1
            left = sum(1 for v in res["horizons"].values() if v.get("o") == "pending")
            if left and stale:
                # trading stopped: the open horizons will never see their bars
                r.skip_reason = f"no bars since {bars[-1].d}"
                skipped += 1
                left = 0
            pending += left
        # Commit per ticker, not once at the end. `_load_bars` caches
        # candles through this same session, so a single trailing commit
        # kept ONE write transaction open across every ticker's moomoo
        # download - and SQLite allows one writer at a time, so while the
        # sweep ran every other write in the app failed with "database is
        # locked" after the 30s busy_timeout. Reads were unaffected, which
        # is what made it invisible. Committing here bounds the lock to a
        # single fetch, and lets an interrupted sweep keep what it scored.
        session.commit()
    session.commit()
    return {
        "evaluated": evaluated,
        "skipped": skipped,
        "pending": pending,
        "errors": errors[:20],
        "cache_only": cache_only,
    }


# ---------------------------------------------------------------- aggregation


def _outcomes(row: SourceCall) -> dict:
    try:
        return json.loads(row.outcomes_json) if row.outcomes_json else {}
    except (ValueError, TypeError):
        return {}


def _collapse(rows: list[SourceCall]) -> list[SourceCall]:
    """Keep only the first call of a (source, ticker, stance) run inside
    REPEAT_WINDOW_DAYS. NVDA alone is named 45 times, and a source restating the
    same view daily is one piece of evidence repeated, not many independent ones
    - counting each would inflate both the sample and any streak of luck."""
    kept: list[SourceCall] = []
    last: dict[tuple[str, str, str], str] = {}
    for r in sorted(rows, key=lambda x: (x.source, x.code, x.stance, x.call_date)):
        key = (r.source, r.code, r.stance)
        prev = last.get(key)
        if prev is not None:
            gap = (date.fromisoformat(r.call_date) - date.fromisoformat(prev)).days
            if gap <= REPEAT_WINDOW_DAYS:
                continue
        last[key] = r.call_date
        kept.append(r)
    return kept


def _cell(rows: list[SourceCall], horizon: int) -> dict:
    """One source's record over one horizon."""
    hits = misses = flat = pending = 0
    excess: list[float] = []
    beat = 0
    for r in rows:
        rec = _outcomes(r).get(str(horizon))
        outcome = (rec or {}).get("o", "pending")
        if outcome == "hit":
            hits += 1
        elif outcome == "miss":
            misses += 1
        elif outcome == "flat":
            flat += 1
        else:
            pending += 1
            continue
        ex = (rec or {}).get("ex")
        if ex is not None:
            excess.append(ex)
            if ex > 0:
                beat += 1
    scored = hits + misses
    lo, hi = _wilson(hits, scored)
    return {
        "horizon": horizon,
        "scored": scored,
        "hits": hits,
        "misses": misses,
        "flat": flat,
        "pending": pending,
        "win_rate": round(hits / scored, 4) if scored else None,
        "wilson_lo": lo,
        "wilson_hi": hi,
        "beat_market": beat,
        "beat_market_rate": round(beat / len(excess), 4) if excess else None,
        "avg_excess_pct": round(sum(excess) / len(excess), 2) if excess else None,
    }


def scoreboard(session: Session, collapse_repeats: bool = False) -> dict:
    """Per-source win rates across every horizon, plus the bullish/bearish split
    - a source can read one side of the market well and the other badly, and
    that asymmetry is the most actionable thing here."""
    rows = list(session.execute(select(SourceCall)).scalars())
    by_source: dict[str, list[SourceCall]] = {}
    for r in rows:
        by_source.setdefault(r.source, []).append(r)

    sources = []
    total_scored = 0
    for source, calls in sorted(by_source.items()):
        directional = [c for c in calls if c.stance in DIRECTIONAL and c.skip_reason is None]
        if collapse_repeats:
            directional = _collapse(directional)
        bull = [c for c in directional if c.stance == "bullish"]
        bear = [c for c in directional if c.stance == "bearish"]
        dates = sorted(c.call_date for c in calls)
        overall = [_cell(directional, h) for h in HORIZONS]
        total_scored += sum(c["scored"] for c in overall)
        sources.append(
            {
                "source": source,
                "calls": len(calls),
                "directional": len(directional),
                "unique_tickers": len({c.code for c in directional}),
                "first_call": dates[0] if dates else None,
                "last_call": dates[-1] if dates else None,
                "overall": overall,
                "bullish": [_cell(bull, h) for h in HORIZONS],
                "bearish": [_cell(bear, h) for h in HORIZONS],
                # the stated levels as a trade (services/source_levels.py)
                "levels": source_levels.summarize(
                    [rec for c in calls if c.skip_reason is None and c.levels_json and (rec := _level_rec(c))]
                ),
            }
        )

    resolved = [r.resolved_at for r in rows if r.resolved_at]
    return {
        "horizons": list(HORIZONS),
        "min_scored": MIN_SCORED,
        "collapse_repeats": collapse_repeats,
        "sources": sources,
        "total_calls": len(rows),
        "total_scored": total_scored,
        "last_resolved_at": max(resolved) if resolved else None,
    }


def call_rows(session: Session) -> list[SourceCall]:
    """The full ledger, newest call first."""
    return list(
        session.execute(
            select(SourceCall).order_by(SourceCall.call_date.desc(), SourceCall.source)
        ).scalars()
    )


def to_out(row: SourceCall) -> dict:
    """DB row -> API shape, expanding the packed outcomes blob."""
    recs = _outcomes(row)
    horizons = []
    for h in HORIZONS:
        rec = recs.get(str(h)) or {}
        horizons.append(
            {
                "horizon": h,
                "outcome": rec.get("o", "pending"),
                "resolved_date": rec.get("d"),
                "move_pct": rec.get("mv"),
                "bench_pct": rec.get("bm"),
                "excess_pct": rec.get("ex"),
                # Where the call stood at the END of the window (may differ from
                # move_pct when first-touch resolved it earlier). None until the
                # window fully elapses.
                "terminal_pct": rec.get("tv"),
                "terminal_date": rec.get("td"),
            }
        )
    return {
        "id": row.id,
        "source": row.source,
        "video_id": row.video_id,
        "url": row.url,
        "code": row.code,
        "symbol": row.symbol,
        "name": row.name,
        "call_date": row.call_date,
        "stance": row.stance,
        "note": row.note,
        "entry_date": row.entry_date,
        "entry_price": row.entry_price,
        "atr_pct": row.atr_pct,
        "skip_reason": row.skip_reason,
        "horizons": horizons,
        "stated_levels": json.loads(row.levels_json) if row.levels_json else None,
        "level_result": _level_rec(row),
    }
