"""Story clock — WHEN a holdings screenshot was taken, read off the tickers it
shows in the clear, so a blurred row can be checked to the cent.

Mentor's stories show his whole holdings screen: the blurred new position(s)
plus names he leaves visible (PLSE, VOO …). We only know when a story was
POSTED, not when the screenshot was taken, and the price on screen can be from
the regular session, after hours, the overnight venue or pre-market. But a
visible name's price is a clock: VOO at exactly 714.69 and PLSE at exactly
48.54 happened together in only a minute or two that day. Pin those minutes,
then ask each candidate "what did YOU trade at in those minutes?" — a cent-level
test instead of "somewhere inside the day's high–low", which two similar $7
stocks both pass every day.

Measured 2026-10-14 on his 700-share pick: the anchors pinned each story to
~20:00 ET (the after-hours close) or 17:41 ET, and NOW matched all four stories
to the cent (0.00 / 0.02 / 0.00; the fourth story's clock didn't pin), while the
day-range test had left it at 83%.

Measured 2026-11-10 on his 1,000 @ 41.58 pick (TEVA): to the cent is too strict
on its own. Our minute feed carries odd-lot and sub-penny prints his screen
doesn't show (42.2148, 42.7729), and even VOO's after-hours final differed
(695.69 here, 695.77 on his screen), so the real stock was exact on 3 of 6
stories and 2-9 cents off on the rest - and each near miss was scored as a
miss. So a check now reports HOW close it was (`near`, `spread`) and
trader_story weighs that, instead of pass / fail. Two clock faults found on the
same pick: the earliest 30 matching minutes were kept (dropping the ones nearest
the post), and a weekend story - which can only show Friday's final price - was
timed to a regular-session minute where VOO happened to print the same number.

Minute bars: 1-minute, every session (moomoo Session.ALL: pre, regular, after,
overnight), cached in `candles` under period K_1M_ALL and pruned after
MINUTE_KEEP_DAYS. A download counts against the 300-stocks / 30-days history
quota like any other bar, so only the anchors and the leading candidates are
fetched (and a name already downloaded this month costs nothing more).
"""
from __future__ import annotations

import logging
import time
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import delete, insert as sqlite_insert, select
from sqlalchemy.orm import Session

from ..db.models import Candle
from ..moomoo_client import MoomooError

log = logging.getLogger("story_clock")

PERIOD = "K_1M_ALL"
MINUTE_KEEP_DAYS = 45
_NY = ZoneInfo("America/New_York")
FIT_MAX = 0.05  # % — anchor error above this and the clock isn't trusted
FIT_SLACK = 0.01  # % — minutes within this of the best fit all count
MATCH_ABS = 0.011  # a price "matches" within a cent …
MATCH_REL = 0.0005  # … or 0.05%, whichever is wider
NEAR_REL = 0.0025  # within 0.25% (≈10¢ on a $42 stock) is a near miss, not a miss
KEEP_MAX = 60  # clock minutes kept — the ones nearest the post
_TK = "%Y-%m-%d %H:%M:%S"


def window(sessions: list[str], posted_at: str | None) -> tuple[str, str]:
    """ET time_keys a story's screenshot can fall in: from the first session's
    04:00 pre-market to the next weekday's 08:00 (covers after hours, the
    overnight venue and a weekend), capped at the post time when known."""
    d0 = date.fromisoformat(min(sessions))
    d1 = date.fromisoformat(max(sessions)) + timedelta(days=1)
    while d1.weekday() >= 5:
        d1 += timedelta(days=1)
    lo = datetime(d0.year, d0.month, d0.day, 4, 0)
    hi = datetime(d1.year, d1.month, d1.day, 8, 0)
    if posted_at:
        try:
            p = datetime.fromisoformat(posted_at).astimezone(_NY).replace(tzinfo=None)
            if lo < p < hi:
                hi = p
        except ValueError:
            pass
    return lo.strftime(_TK), hi.strftime(_TK)


def _covered(session: Session, code: str, lo: str, hi: str) -> bool:
    first = session.execute(
        select(Candle.time_key).where(Candle.code == code, Candle.period == PERIOD, Candle.time_key <= lo)
        .order_by(Candle.time_key.desc()).limit(1)
    ).scalar()
    last = session.execute(
        select(Candle.time_key).where(Candle.code == code, Candle.period == PERIOD, Candle.time_key >= hi)
        .limit(1)
    ).scalar()
    return first is not None and last is not None


def fetch_minutes(client, session_factory, codes: list[str], lo: str, hi: str, pause: float = 0.0) -> list[str]:
    """Download the 1-minute bars for `codes` over [lo, hi] (ET) where the cache
    doesn't already cover it. The network call runs with NO open transaction
    (a fetch must never hold the DB). `pause` seconds between stocks lets
    interactive history calls (screener, a new chart, a backtest) — which
    share moomoo's ~4 s-per-request pacing — slip in ahead of a background
    job. Returns the codes that were fetched."""
    got: list[str] = []
    start = (datetime.strptime(lo, _TK) - timedelta(hours=1)).date().isoformat()
    end = datetime.strptime(hi, _TK).date().isoformat()
    for code in dict.fromkeys(codes):
        with session_factory() as s:
            if _covered(s, code, lo, hi):
                continue
        if got and pause:
            time.sleep(pause)
        try:
            rows = client.history_kline(code, start, end, period="K_1M", extended_time=True)
        except MoomooError as exc:
            log.info("story clock: no minutes for %s: %s", code, exc)
            continue
        with session_factory() as s:
            # One bulk INSERT OR REPLACE, not a merge per row: a stock-day is
            # 1,440 rows and per-row merges held the write lock ~0.4 s per day.
            if rows:
                s.execute(
                    sqlite_insert(Candle).prefix_with("OR REPLACE"),
                    [{"code": code, "period": PERIOD, "time_key": str(r.get("time_key")), "open": r.get("open"),
                      "high": r.get("high"), "low": r.get("low"), "close": r.get("close"), "volume": r.get("volume")}
                     for r in rows],
                )
            cutoff = (datetime.now(timezone.utc) - timedelta(days=MINUTE_KEEP_DAYS)).strftime(_TK)
            s.execute(delete(Candle).where(Candle.period == PERIOD, Candle.time_key < cutoff))
            s.commit()
        got.append(code)
    return got


def series(session: Session, code: str, lo: str, hi: str) -> list[tuple[str, float]]:
    """(time_key, close) of every minute that TRADED in [lo-6h, hi] — a quiet
    minute has no trade, so the price on screen is the last one before it."""
    pre = (datetime.strptime(lo, _TK) - timedelta(hours=6)).strftime(_TK)
    rows = session.execute(
        select(Candle.time_key, Candle.close, Candle.volume)
        .where(Candle.code == code, Candle.period == PERIOD, Candle.time_key >= pre, Candle.time_key <= hi)
        .order_by(Candle.time_key)
    ).all()
    return [(tk, c) for tk, c, v in rows if c is not None and (v or 0) > 0]


def _minutes(lo: str, hi: str) -> list[str]:
    t, end, out = datetime.strptime(lo, _TK), datetime.strptime(hi, _TK), []
    while t <= end:
        out.append(t.strftime(_TK))
        t += timedelta(minutes=1)
    return out


def last_prices(s: list[tuple[str, float]], minutes: list[str]) -> dict[str, float]:
    """The last traded price as of each minute."""
    out, j, last = {}, 0, None
    for m in minutes:
        while j < len(s) and s[j][0] <= m:
            last = s[j][1]
            j += 1
        if last is not None:
            out[m] = last
    return out


def solve(session: Session, anchors: list[dict], lo: str, hi: str, posted: bool = False) -> dict | None:
    """The minutes every anchor showed its on-screen price at once.
    anchors: [{code, price}]. None when there's no anchor data; `trusted` is
    False when the best fit is still off (then callers fall back to the day
    range).

    `posted` says `hi` is the story's post time. Then the prices as they stood
    AT the post also count as a clock minute when the anchors are close
    (FIT_MAX): a story posted with the market shut (a weekend, a quiet
    overnight) shows the final prices, and his app's final can sit a few cents
    from our last bar while an earlier busy minute matches it exactly."""
    anchors = [a for a in anchors if a.get("code") and a.get("price")]
    if not anchors:
        return None
    mins = _minutes(lo, hi)
    px = {a["code"]: last_prices(series(session, a["code"], lo, hi), mins) for a in anchors}
    if any(not v for v in px.values()):
        return None
    scored = []
    for m in mins:
        try:
            e = sum(abs(px[a["code"]][m] - a["price"]) / a["price"] * 100 for a in anchors)
        except KeyError:
            continue
        scored.append((e, m))
    if not scored:
        return None
    scored.sort()
    best = scored[0][0]
    # The latest matching minutes: a screenshot is taken shortly before it is
    # posted, and the earliest ones are the least likely.
    keep = sorted(m for e, m in scored if e <= best + FIT_SLACK)[-KEEP_MAX:]
    at = keep[-1] if keep else None
    if posted and keep:
        tail = max(scored, key=lambda em: em[1])
        if tail[0] <= FIT_MAX and tail[1] not in keep:
            keep.append(tail[1])
    return {
        "minutes": keep,
        "at": at,
        "fit": round(best, 4),
        "trusted": best <= FIT_MAX,
        "anchors": [a["code"].split(".")[-1] for a in anchors],
        "session": session_of(at) if at else None,
    }


def session_of(tk: str) -> str:
    x = int(tk[11:13]) * 60 + int(tk[14:16])
    if 240 <= x < 570:
        return "pre-market"
    if 570 <= x < 960:
        return "regular"
    if 960 <= x < 1200:
        return "after hours"
    return "overnight"


def _traded(session: Session, code: str, lo: str, hi: str) -> list[tuple[str, float, float, float]]:
    """(time_key, low, high, close) of every minute that traded in [lo-6h, hi]."""
    pre = (datetime.strptime(lo, _TK) - timedelta(hours=6)).strftime(_TK)
    rows = session.execute(
        select(Candle.time_key, Candle.low, Candle.high, Candle.close, Candle.volume)
        .where(Candle.code == code, Candle.period == PERIOD, Candle.time_key >= pre, Candle.time_key <= hi)
        .order_by(Candle.time_key)
    ).all()
    return [(tk, l if l is not None else c, h if h is not None else c, c)
            for tk, l, h, c, v in rows if c is not None and (v or 0) > 0]


def check(session: Session, code: str, price: float, clock: dict, lo: str, hi: str) -> dict | None:
    """One candidate at the clock's minutes, or None when it has no minute bars
    there. Returns:
      ok      matched to the cent
      near    not to the cent, but within NEAR_REL (feed noise, see the header)
      off     candidate minus story price, dollars, at its closest clock minute
      spread  how far the candidate itself moved across the clock minutes — a
              loose clock (many minutes, a moving stock) makes a match cheap
      detail  the sentence shown in the app

    In a minute the candidate TRADED, the screen showed some price inside that
    minute's low-high; in a quiet minute it showed the last trade."""
    bars = _traded(session, code, lo, hi)
    if not bars:
        return None
    j, last = 0, None
    best = None  # (abs off, off, minute, shown price)
    floor, ceil = None, None
    for m in sorted(clock["minutes"]):
        while j < len(bars) and bars[j][0] <= m:
            last = bars[j]
            j += 1
        if last is None:
            continue
        tk, low, high, close = last
        a, b = (low, high) if tk == m else (close, close)
        floor = a if floor is None else min(floor, a)
        ceil = b if ceil is None else max(ceil, b)
        at = price if a <= price <= b else (a if price < a else b)
        off = at - price
        if best is None or abs(off) <= best[0] + 1e-9:  # a tie goes to the minute nearest the post
            best = (abs(off), off, m, at)
    if best is None:
        return None
    _, off, m, at = best
    ok = abs(off) <= max(MATCH_ABS, price * MATCH_REL)
    near = not ok and abs(off) <= price * NEAR_REL
    when = f"{m[5:10]} {m[11:16]} ET ({session_of(m)}, timed by {' + '.join(clock['anchors'])})"
    if ok:
        detail = f"{when}: {at:g} = story {price:g}"
    else:
        cents = off * 100
        detail = f"{when}: {at:g} vs story {price:g} ({cents:+.0f}¢{', within feed noise' if near else ''})"
    return {"ok": ok, "near": near, "off": off, "spread": ceil - floor, "minute": m, "detail": detail}
