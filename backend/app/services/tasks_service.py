"""Daily Review tasks — everything in the app that is waiting on the user.

Each task is DERIVED from existing state on every fetch (nothing to keep in
sync): fresh news, new/updated Insight items, triggered signals left unhandled,
today's signal check, stale open paper orders — plus tasks the frontend pushes
for events only the browser sees (a background backtest finishing).

Pure SQLite: this module never touches the moomoo SDK, so the header can poll
it freely without spending API quota.

Ack semantics (task_acks.key):
  * date-scoped keys ('news:<date>', 'chance-decide:<id>:<date>') re-appear the
    next day if the condition still holds — a nag, not a one-off.
  * content keys ('video-sum:<id>', 'discord:<id>', pushed keys) stay done.
  * a done task is shown (struck through) only on the day it was completed,
    then drops out of the list entirely.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import strategy_toggle
from ..db.models import (
    AppSetting,
    CachedOrder,
    DiscordNote,
    Lesson,
    MailBrief,
    NewsItem,
    NewsletterNote,
    PushedTask,
    SourceCall,
    StockValuation,
    TaskAck,
    TradeChance,
    VideoNote,
)
from ..schemas import TaskLine, TaskOut, TasksResponse

# Order statuses that mean "still open / waiting to fill".
_OPEN_ORDER_STATUSES = {"SUBMITTING", "SUBMITTED", "WAITING_SUBMIT", "FILLED_PART"}

# How long an item stays "new" before the review task stops appearing.
_VIDEO_REVIEW_DAYS = 5
_DISCORD_REVIEW_DAYS = 3
_NEWSLETTER_REVIEW_DAYS = 10  # monthly cadence — give it longer than a daily source

# Nag thresholds (working days).
_SIGNAL_DECIDE_WDAYS = 3
_ORDER_STALE_WDAYS = 2

_ACK_KEEP_DAYS = 60
_PUSHED_KEEP_DAYS = 14


def ack_stamp() -> str:
    """Timestamp for a completion, on the LOCAL clock.

    Task keys are built from `date.today()` (the server's local date) and
    `build_tasks` compares an ack's date against it. Stamping acks in UTC
    therefore breaks every day between local midnight and UTC midnight (e.g.
    00:00–08:00 in Singapore): a task completed then reads as 'acked
    yesterday' and disappears instead of showing as done for the rest of the
    day. Both sides must be on the same clock.
    """
    return datetime.now().isoformat()


def _working_days_since(d0: date, today: date) -> int:
    """Mon–Fri days elapsed from d0 (exclusive) through today (inclusive)."""
    if d0 >= today:
        return 0
    days, d = 0, d0
    while d < today:
        d += timedelta(days=1)
        if d.weekday() < 5:
            days += 1
    return days


def _date_of(iso: str | None) -> date | None:
    if not iso:
        return None
    try:
        return date.fromisoformat(iso[:10])
    except ValueError:
        return None


def _bare(code: str) -> str:
    """'US.NVDA' -> 'NVDA' for display."""
    return code.split(".", 1)[-1]


def _news_tasks(session: Session, today: date) -> list[TaskOut]:
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    fresh = [
        r
        for r in session.execute(select(NewsItem.fetched_at)).scalars()
        if r and r >= cutoff
    ]
    if not fresh:
        return []
    n = len(fresh)
    return [
        TaskOut(
            key=f"news:{today.isoformat()}",
            category="news",
            title="Read today's market news",
            detail=f"{n} fresh headline{'s' if n != 1 else ''} pulled in the last 24 h.",
            href="#/news",
            created_at=max(fresh),
        )
    ]


def _watchlist_tasks(session: Session, today: date) -> list[TaskOut]:
    """The weekly watchlist review (Sat/Sun): clear the Inbox, promote and
    demote between stages. Pure SQLite: the stale counts come from
    WatchlistMembership (when each stock entered its list). One key per ISO
    week, so ticking it off hides it until next weekend."""
    if today.weekday() < 5:
        return []
    from ..db.models import WatchlistMembership

    rows = session.execute(select(WatchlistMembership)).scalars().all()
    limits = {"Inbox": 7, "Trade Setups": 21, "Wait for Price": 60, "Wait for Turn": 60, "Ready": 60}
    stale = sum(1 for r in rows if r.group_name in limits
                and (today - date.fromisoformat(r.first_seen)).days > limits[r.group_name])
    inbox = sum(1 for r in rows if r.group_name == "Inbox")
    year, week, _ = today.isocalendar()
    bits = [f"{inbox} in the Inbox" if inbox else "Inbox empty"]
    if stale:
        bits.append(f"{stale} past their stage's time limit")
    return [
        TaskOut(
            key=f"watchlist-review:{year}-W{week:02d}",
            category="routine",
            title="Weekly watchlist review: clear the Inbox, promote and demote",
            detail=f"{', '.join(bits)}. Watchlist Health lists every fix with a one-click button.",
            href="#/watchlist/health",
        )
    ]


def _inbox_tasks(session: Session, today: date) -> list[TaskOut]:
    """Daily: the stocks worth a look today that aren't on a watchlist yet
    (services/inbox_suggest.py, built in the background and stored). Pure
    SQLite: watchlist codes come from the local membership mirror. One key
    per day, so ticking it off hides it until tomorrow's list."""
    from ..db.models import WatchlistMembership
    from . import inbox_suggest

    data = inbox_suggest.stored(session)
    if not data or data.get("day") != today.isoformat():
        return []
    # the build already left out every listed stock; drop only those added
    # since (the mirror can still hold stocks that later left a list)
    added = set(session.execute(
        select(WatchlistMembership.code).where(WatchlistMembership.first_seen >= data["day"])
    ).scalars())
    items = inbox_suggest.visible(session, added)
    if not items:
        return []
    n = len(items)
    return [
        TaskOut(
            key=f"inbox-ideas:{today.isoformat()}",
            category="routine",
            title=f"{n} new idea{'s' if n != 1 else ''} worth watching: add the best to a watchlist",
            detail="Picked from Insight consensus, accurate sources, ready chart setups, fresh discounts "
                   "and hot themes. None is on a watchlist yet.",
            href="#/watchlist/ideas",
            items=[
                TaskLine(label=i["symbol"], text=i["reasons"][0]["text"], tone="up",
                         href=f"#/stock/{quote(i['code'], safe='')}/paper")
                for i in items
            ],
        )
    ]


_LESSON_DAYS = 14


def _lessons_tasks(session: Session, today: date) -> list[TaskOut]:
    """Trade Lessons (services/trade_autopsy.py, pure SQLite over the order
    archive + cached bars):
    - every position closed in the last 2 weeks that you haven't given your own
      word on yet - review it while you still remember why you bought. The key
      carries the newest such trade, so a new close makes a new task;
    - a live signal on one of your best stocks (3+ trades, 60%+ won)."""
    from . import trade_autopsy

    tasks: list[TaskOut] = []
    cut = (today - timedelta(days=_LESSON_DAYS)).isoformat()
    edge: dict[str, dict] = {}
    for account in ("real", "paper"):
        try:
            data = trade_autopsy.with_notes(session, trade_autopsy.build(session, account))
        except Exception:  # noqa: BLE001 - a reminder must never break the list
            continue
        for st in data["stocks"]:
            if st.get("edge") and st["key"] not in edge:
                edge[st["key"]] = st
        fresh = [t for t in data["trades"] if (t["exit_time"] or "")[:10] >= cut and not t.get("my")]
        if not fresh:
            continue
        n = len(fresh)
        label = "Real" if account == "real" else "Paper"
        tasks.append(
            TaskOut(
                key=f"trade-lessons:{account}:{fresh[0]['id']}",
                category="positions",
                title=f"Review {n} closed {label} trade{'s' if n != 1 else ''}: why you bought and how you sold",
                detail="Each one is already graded from its chart. Add your own reason so the lessons "
                       "compare what you meant with what happened.",
                href=f"#/account/lessons/trade-{fresh[0]['id']}/{account}",
                created_at=(fresh[-1]["exit_time"] or today.isoformat())[:10],
                items=[
                    TaskLine(
                        label=_bare(t["code"]),
                        text=t["lesson"],
                        tone="up" if t["win"] else "down",
                        href=f"#/account/lessons/trade-{t['id']}/{account}",
                    )
                    for t in fresh[:8]
                ],
            )
        )
    if edge:
        bounce_on = strategy_toggle.active_bounce(session)
        for row in session.execute(select(TradeChance)).scalars():
            st = edge.get(row.code)
            if st is None or row.dismissed or row.status not in ("ARMED", "TRIGGERED"):
                continue
            if not strategy_toggle.is_on(row.strategy_id, active=bounce_on):
                continue
            wr = round((st.get("win_rate") or 0) * 100)
            tasks.append(
                TaskOut(
                    key=f"edge-signal:{row.id}:{row.status}",
                    category="signals",
                    title=f"{_bare(row.code)} has a {row.status.lower()} signal - one of your best stocks",
                    detail=f"You've closed {st['trades']} trades in it, {wr}% won, "
                           f"{st['avg_ret']:+.1f}% a trade on average. Look at this one first.",
                    href=f"#/signals/{quote(row.code, safe='')}/{row.strategy_id}-{row.timeframe}",
                )
            )
    return tasks


_POSITION_VERB = {"SELL": "Sell", "REVIEW": "Review", "ADD": "Add"}


def _position_tasks(session: Session, today: date) -> list[TaskOut]:
    """The Position Analyzer's calls that need a decision: a speculative
    holding hit its exit, a long-term one's business is shrinking, or a proven
    setup says add. Pure SQLite (position_reviews, written by the hourly
    analyzer). The key carries the action and since when, so it self-clears
    when the action changes and a new call makes a new task."""
    from ..db.models import PositionReview

    out = []
    for r in session.execute(select(PositionReview).where(PositionReview.action.in_(tuple(_POSITION_VERB)))).scalars():
        try:
            d = json.loads(r.payload_json)
        except ValueError:
            continue
        acct = "Real" if r.account == "real" else "Paper"
        out.append(TaskOut(
            key=f"position:{r.account}:{r.code}:{r.action}:{r.action_since[:10]}",
            category="positions",
            title=f"{_POSITION_VERB[r.action]} {_bare(r.code)}? ({acct})",
            detail=d.get("headline"),
            href=f"#/account/analyzer/{r.account}-{r.code}",
            created_at=r.action_since,
        ))
    return out


# app_settings key `insight.py routine-done` stamps with the local date when
# `/daily` finishes (every source checked, whatever it found).
ROUTINE_RAN_KEY = "daily_routine_ran"

# The daily video sources the `/daily` assistant command summarizes each morning.
# label → the `channel` string insight.py writes for that source.
_DAILY_SOURCES = {
    "Ridge": "Ridge Markets",
    "Nova": "Nova Markets",
    "Meridian": "Meridian",
}


def _routine_tasks(session: Session, today: date) -> list[TaskOut]:
    """One self-clearing morning nudge to run the `/daily` insight routine.

    Derived, not stored: a source counts as done once it has a VideoNote either
    published today or summarized today (`created_at`). When all daily sources
    are in, the task disappears on its own — no ack needed. It also clears once
    `/daily` has run today (`insight.py routine-done` sets ROUTINE_RAN_KEY):
    on a day a channel posts nothing new, the routine checked it and found
    nothing, which is done too. Skipped on weekends (markets closed; the
    channels don't post a daily wrap)."""
    if today.weekday() >= 5:  # Sat/Sun
        return []
    iso = today.isoformat()
    ran = session.get(AppSetting, ROUTINE_RAN_KEY)
    if ran is not None and ran.value.strip('"') == iso:
        return []
    done_channels: set[str] = set()
    for v in session.execute(select(VideoNote)).scalars():
        if not v.channel or not v.summary:
            continue
        if (v.published or "")[:10] == iso or _date_of(v.created_at) == today:
            done_channels.add(v.channel)
    pending = [label for label, ch in _DAILY_SOURCES.items() if ch not in done_channels]
    if not pending:
        return []
    return [
        TaskOut(
            key=f"daily-routine:{iso}",
            category="routine",
            title="Run today's insight routine — type /daily to the assistant",
            detail=(
                f"Still to summarize: {', '.join(pending)}. `/daily` fetches and "
                "publishes them for you — then paste today's Discord digest and "
                "ask for a summary."
            ),
            href="#/insight",
        )
    ]


# The valuation data (the course author's ValueSource export) is refreshed by the user
# roughly weekly; nudge once it goes stale.
_VALUATION_STALE_DAYS = 7


def _valuation_tasks(session: Session, today: date) -> list[TaskOut]:
    """One self-clearing nudge to re-import the ValueSource fair-value data once
    it is a week old (or was never loaded). Derived from the newest
    `imported_at`, so re-running `insight.py valuation` clears it on its own; the
    key is date-scoped so a same-day ack hides it until tomorrow (a nag, not a
    one-off). Empty table → prompt the first import."""
    latest = session.execute(
        select(StockValuation.imported_at)
        .order_by(StockValuation.imported_at.desc())
        .limit(1)
    ).scalar_one_or_none()
    iso = today.isoformat()
    if latest is None:
        return [
            TaskOut(
                key=f"valuation-refresh:{iso}",
                category="routine",
                title="Load the course author's fair-value data",
                detail="No ValueSource valuations yet. Open ValueSource's Value "
                "Radar with the capture extension on, or save the export to "
                "data/valuation/valuesource_export.txt and run "
                "`insight.py valuation`.",
                href="#/valuation",
            )
        ]
    d0 = _date_of(latest)
    age = (today - d0).days if d0 else _VALUATION_STALE_DAYS
    if age < _VALUATION_STALE_DAYS:
        return []
    return [
        TaskOut(
            key=f"valuation-refresh:{iso}",
            category="routine",
            title="Refresh the ValueSource fair-value data",
            detail=f"Last updated {d0.isoformat() if d0 else '?'} ({age} days ago). "
            "Open ValueSource's Value Radar with the capture extension on (it "
            "imports itself), or save the export over "
            "data/valuation/valuesource_export.txt and run `insight.py valuation`.",
            href="#/valuation",
            created_at=latest,
        )
    ]


def _valuation_move_tasks(session: Session, today: date) -> list[TaskOut]:
    """Big fair-value moves at the latest import that didn't cross into
    undervalued: ValueSource revised a fair value 10%+, or a stock's gap moved
    15%+ against its fair value within its rating. Only YOUR names (watchlist / positions, via
    the QMI scan list) raise it: across the S&P 500 it would fire every week."""
    from . import valuation_service

    m = valuation_service.gap_moves(session)
    revised = [i for i in m["revised"] if i["tracked"]]
    gap = [i for i in m["gap"] if i["tracked"]]
    if not revised and not gap:
        return []
    parts = []
    if revised:
        parts.append("Fair value revised: " + " · ".join(
            f"{i['symbol']} {i['fv_chg']:+.0f}% to ${i['fv']:,.0f}" for i in revised[:6]))
    if gap:
        parts.append("Gap moved: " + " · ".join(
            f"{i['symbol']} {i['prev_disc']:+.0f}% → {i['disc']:+.0f}%" for i in gap[:6]))
    names = [i["symbol"] for i in revised + gap]
    title = (f"{names[0]}'s fair value gap moved a lot" if len(names) == 1
             else f"{len(names)} of your stocks' fair value gaps moved a lot")
    d0 = _date_of(m["latest_import"])
    return [
        TaskOut(
            key=f"valuation-move:{d0.isoformat() if d0 else m['latest_import']}",
            category="valuation",
            title=title,
            detail=" — ".join(parts) + " (gap = price vs ValueSource fair value; − is below it)",
            href="#/valuation",
            created_at=m["latest_import"],
        )
    ]


def _valuation_cross_tasks(session: Session, today: date) -> list[TaskOut]:
    """Stocks that crossed into undervalued at the latest ValueSource import
    (Step 6 of the QMI formula coming true). Keyed by the import's date, so it
    shows once per import until acknowledged and the next import replaces it.
    Your watchlist / position names lead the line."""
    from . import valuation_service

    x = valuation_service.newly_undervalued(session)
    if not x.items:
        return []

    def tag(c) -> str:
        gap = f" {c.discount_pct:+.0f}%" if c.discount_pct is not None else ""
        return f"{c.symbol}{gap}{' wide moat' if c.moat == 'WIDE' else ''}"

    mine = [c for c in x.items if c.tracked]
    rest = [c for c in x.items if not c.tracked]
    n = len(x.items)
    # the count is ALL of them (the lines list every one); yours are named
    # after it - "2 of your stocks" over a 6-line list read as a wrong count
    if n == 1:
        title = f"{x.items[0].symbol} turned undervalued{' (yours)' if mine else ''}"
    else:
        title = f"{n} stocks turned undervalued"
        if len(mine) == 1:
            title += f" · {mine[0].symbol} is yours"
        elif mine:
            title += f" · {len(mine)} yours"
    # one line per stock (a run-on "BKNG -14% wide moat · NKE -12% ..." was hard
    # to read): yours first, then the others
    def line(c, yours: bool) -> TaskLine:
        bits = [f"{c.discount_pct:+.0f}% vs fair value" if c.discount_pct is not None else "below fair value"]
        if c.moat == "WIDE":
            bits.append("Wide moat")
        if yours:
            bits.append("Yours")
        return TaskLine(label=c.symbol, text=" · ".join(bits), tone="up", href=f"#/stock/{c.code}/paper")

    lines = [line(c, True) for c in mine[:6]] + [line(c, False) for c in rest[:5]]
    hidden = len(mine[6:]) + len(rest[5:])
    d0 = _date_of(x.latest_import)
    return [
        TaskOut(
            key=f"valuation-cross:{d0.isoformat() if d0 else x.latest_import}",
            category="valuation",
            title=title,
            detail=f"Now 10%+ below ValueSource's fair value.{f' +{hidden} more on Fair Value.' if hidden else ''}",
            href="#/valuation/new",
            created_at=x.latest_import,
            items=lines,
        )
    ]


def _learn_tasks(session: Session, today: date) -> list[TaskOut]:
    """One self-clearing daily nudge to spend a few minutes in the Learn library —
    a study habit, separate from the time-sensitive Insight review. Date-scoped
    (`learn:<date>`) so it re-appears tomorrow, and auto-completes via dwell on any
    Learn page (see `_PAGE_AUTOCOMPLETE`). Only shown once there is something to
    read; per-lesson reading progress itself lives client-side, so this is a habit
    reminder, not a per-lesson tracker."""
    has_lessons = session.execute(select(Lesson.id).limit(1)).first() is not None
    if not has_lessons:
        return []
    return [
        TaskOut(
            key=f"learn:{today.isoformat()}",
            category="learn",
            title="Learn something today",
            detail="Open a lesson in your Learn library and read it through — a few "
            "minutes a day compounds. Each lesson shows how far you've read.",
            href="#/learn",
        )
    ]


# The Mail Digest is read on demand ("check my trading emails"); nudge once the
# last read is a few days old. Only shown if the feature is in use (has briefs) so
# it never nags someone who doesn't read mail here.
_MAIL_STALE_DAYS = 3


def _mail_tasks(session: Session, today: date) -> list[TaskOut]:
    stamps = [
        (u or c or "")
        for (u, c) in session.execute(
            select(MailBrief.updated_at, MailBrief.created_at)
        ).all()
    ]
    stamps = [s for s in stamps if s]
    if not stamps:
        return []
    latest = max(stamps)
    d0 = _date_of(latest)
    age = (today - d0).days if d0 else _MAIL_STALE_DAYS
    if age < _MAIL_STALE_DAYS:
        return []
    iso = today.isoformat()
    return [
        TaskOut(
            key=f"mail-check:{iso}",
            category="mail",
            title="Check your trading emails",
            detail=f"Last read {d0.isoformat() if d0 else '?'} ({age} days ago). Tell the "
            'assistant "check my trading emails" to pull and classify the latest.',
            href="#/mail",
            created_at=latest,
        )
    ]


# Source Accuracy: nudge to score calls whose horizon has come due but are still
# pending. Horizons are 5 / 10 / 21 TRADING days ≈ these calendar-day cutoffs.
_ACCURACY_HORIZON_CAL = {"5": 7, "10": 14, "21": 31}


def _call_needs_resolve(c: SourceCall, today: date) -> bool:
    if c.skip_reason:
        return False
    d0 = _date_of(c.entry_date or c.call_date)
    if d0 is None:
        return False
    age = (today - d0).days
    try:
        outcomes = json.loads(c.outcomes_json) if c.outcomes_json else {}
    except ValueError:
        outcomes = {}
    for h, cal in _ACCURACY_HORIZON_CAL.items():
        if age >= cal:
            o = (outcomes.get(h) or {}).get("o")
            if o is None or o == "pending":
                return True  # an elapsed horizon is still unscored
    return False


def _accuracy_tasks(session: Session, today: date) -> list[TaskOut]:
    n = sum(
        1
        for c in session.execute(select(SourceCall)).scalars()
        if _call_needs_resolve(c, today)
    )
    if n == 0:
        return []
    return [
        TaskOut(
            key=f"accuracy-resolve:{today.isoformat()}",
            category="routine",
            title="Score the source calls that have come due",
            detail=f"{n} video-source call{'s' if n != 1 else ''} past their scoring "
            "window are still unscored. Open Source Accuracy and hit Re-check to "
            "settle them against fresh prices.",
            href="#/accuracy",
        )
    ]


def _video_href(v: VideoNote) -> str:
    # straight to the card: Meridian has its own Insight tab, every YouTube
    # channel shares the YouTube one (frontend hooks/useHashRoute insightHref)
    tab = "mer" if v.channel == "Meridian" else "nova"
    return f"#/insight/{tab}/{quote(v.video_id, safe='')}"


def _insight_tasks(session: Session, today: date) -> list[TaskOut]:
    tasks: list[TaskOut] = []
    review_cutoff = (
        datetime.now(timezone.utc) - timedelta(days=_VIDEO_REVIEW_DAYS)
    ).isoformat()
    for v in session.execute(select(VideoNote)).scalars():
        who = v.channel or "YouTube"
        if not v.summary:
            # Detected by the daily watcher but not yet summarized — actionable
            # indefinitely (ask the assistant to summarize it).
            tasks.append(
                TaskOut(
                    key=f"video-new:{v.video_id}",
                    category="insight",
                    title=f"New video on {who} — get it summarized",
                    detail=v.title,
                    href=_video_href(v),
                    created_at=v.created_at,
                )
            )
        elif (v.updated_at or v.created_at) >= review_cutoff:
            tasks.append(
                TaskOut(
                    key=f"video-sum:{v.video_id}",
                    category="insight",
                    title=f"Review video insight — {who}",
                    detail=v.title,
                    href=_video_href(v),
                    created_at=v.updated_at or v.created_at,
                )
            )
    discord_cutoff = (
        datetime.now(timezone.utc) - timedelta(days=_DISCORD_REVIEW_DAYS)
    ).isoformat()
    recent = [
        d
        for d in session.execute(select(DiscordNote)).scalars()
        if (d.updated_at or d.created_at) >= discord_cutoff
    ]
    # A backfill session touches many old digests at once — only the newest few
    # are worth a review nag.
    recent.sort(key=lambda d: d.note_date, reverse=True)
    for d in recent[:3]:
        tasks.append(
            TaskOut(
                key=f"discord:{d.id}",
                category="insight",
                title=f"Review Discord digest — {d.note_date}",
                detail=d.channel_label,
                href=f"#/insight/discord/d-{d.note_date}",
                created_at=d.updated_at or d.created_at,
            )
        )
    newsletter_cutoff = (
        datetime.now(timezone.utc) - timedelta(days=_NEWSLETTER_REVIEW_DAYS)
    ).isoformat()
    for n in session.execute(select(NewsletterNote)).scalars():
        if (n.updated_at or n.created_at) < newsletter_cutoff:
            continue
        tasks.append(
            TaskOut(
                key=f"newsletter-review:{n.id}",
                category="insight",
                title=f"Review newsletter — {n.source} {n.period}",
                detail=n.title,
                href=f"#/insight/newsletter/n-{n.id}",
                created_at=n.updated_at or n.created_at,
            )
        )
    return tasks


def _trigger_date(row: TradeChance) -> date | None:
    """When the user became able to act on the trigger: the EXE bar date or the
    day tracking started, whichever is LATER (an old formation added to
    tracking yesterday has only been actionable since yesterday)."""
    added = _date_of(row.created_at)
    if row.state_json:
        try:
            match = json.loads(row.state_json).get("match") or {}
            exe = _date_of(match.get("exe_date"))
            if exe and added:
                return max(exe, added)
            if exe:
                return exe
        except (ValueError, AttributeError):
            pass
    return added


def _signal_tasks(session: Session, today: date) -> list[TaskOut]:
    tasks: list[TaskOut] = []
    bounce_on = strategy_toggle.active_bounce(session)
    active = [
        r
        for r in session.execute(select(TradeChance)).scalars()
        if not r.dismissed and strategy_toggle.is_on(r.strategy_id, active=bounce_on)  # switched-off: no nag
    ]
    for row in active:
        if row.status != "TRIGGERED":
            continue
        d0 = _trigger_date(row)
        if d0 is None:
            continue
        wd = _working_days_since(d0, today)
        if wd < _SIGNAL_DECIDE_WDAYS:
            continue
        tasks.append(
            TaskOut(
                key=f"chance-decide:{row.id}:{today.isoformat()}",
                category="signals",
                title=f"Decide on {_bare(row.code)} — signal is {wd} working days old",
                detail="Still triggered and unmarked. Take it (✓ traded) or dismiss it "
                "before the setup goes stale.",
                href=f"#/signals/{quote(row.code, safe='')}/{row.strategy_id}-{row.timeframe}",
                created_at=d0.isoformat(),
            )
        )
    unchecked = [r for r in active if r.last_checked != today.isoformat()]
    if unchecked:
        n = len(unchecked)
        tasks.append(
            TaskOut(
                key=f"signals-verify:{today.isoformat()}",
                category="signals",
                title="Run today's signal check",
                detail=f"{n} tracked setup{'s' if n != 1 else ''} not verified against "
                "fresh candles yet — opening Signals runs it automatically.",
                href="#/signals",
            )
        )
    return tasks


def _order_tasks(session: Session, today: date) -> list[TaskOut]:
    tasks: list[TaskOut] = []
    rows = session.execute(
        select(CachedOrder).where(CachedOrder.account == "paper")
    ).scalars()
    for o in rows:
        if (o.order_status or "") not in _OPEN_ORDER_STATUSES:
            continue
        d0 = _date_of(o.create_time)
        if d0 is None or _working_days_since(d0, today) < _ORDER_STALE_WDAYS:
            continue
        qty = f"{o.qty:g}" if o.qty is not None else "?"
        px = f" @ {o.price:g}" if o.price is not None else ""
        tasks.append(
            TaskOut(
                key=f"order-stale:{o.order_id}:{today.isoformat()}",
                category="orders",
                title=f"Stale paper order — {o.trd_side} {qty} {_bare(o.code)}{px}",
                detail=f"Submitted {d0.isoformat()} and still unfilled — cancel or revise it.",
                # The Account page's Open Paper Orders list has Edit / Cancel.
                href="#/account/positions/open-orders",
                created_at=o.create_time,
            )
        )
    return tasks


def _review_tasks(session: Session, today: date) -> list[TaskOut]:
    """A weekend nudge to look back at the week's closed paper trades in the
    Trade Review, when there were any (Sat / Sun only; one key per week)."""
    if today.weekday() < 5:
        return []
    from .ledger_service import compute_closed_trades

    since = (today - timedelta(days=today.weekday())).isoformat()  # this Monday
    week = [t for t in compute_closed_trades(session, "paper") if (t.exit_time or "")[:10] >= since]
    if not week:
        return []
    pnl = sum(t.pnl for t in week)
    monday = (today - timedelta(days=today.weekday())).isoformat()
    return [
        TaskOut(
            key=f"trade-review:{monday}",
            category="orders",
            title=f"Weekly trade review — {len(week)} closed trade{'s' if len(week) != 1 else ''} this week",
            detail=f"Net {pnl:+,.2f} on paper. Check R, plan adherence and what to repeat or stop.",
            href="#/account/performance/trade-review",
        )
    ]


# Dated earnings reminders the browser pushes go stale on their own: a week's
# "report this week" after that week, a post-report review a few days on.
# "Alerts near triggering" is a snapshot of that day's prices, so it is only
# shown on its own day (the Dashboard re-pushes it if still true). "New on
# your names" is that day's news: kept today and tomorrow, then it is old.
_PUSHED_EXPIRY_DAYS = {"earnings-week": 6, "earnings-review": 5, "earnings-watch": 5, "alerts-near": 0, "activity": 1}


def _pushed_expired(key: str, today: date) -> bool:
    days = _PUSHED_EXPIRY_DAYS.get(key.split(":", 1)[0])
    if days is None:
        return False
    try:
        when = date.fromisoformat(key.rsplit(":", 1)[1])
    except ValueError:
        return False
    return when < today - timedelta(days=days)


def _pushed_tasks(session: Session, today: date) -> list[TaskOut]:
    return [
        TaskOut(
            key=p.key,
            category=p.category,  # type: ignore[arg-type]
            title=p.title,
            detail=p.detail,
            href=p.href,
            created_at=p.created_at,
            items=json.loads(p.items_json) if p.items_json else [],
        )
        for p in session.execute(select(PushedTask)).scalars()
        if not _pushed_expired(p.key, today)
    ]


_pruned_on: date | None = None


def _prune(session: Session, today: date) -> None:
    # Once a day, not on every read: GET /tasks is polled by every open page,
    # and a write per poll can queue behind a busy writer long enough for the
    # browser to give up on the read (the widget then showed "unavailable").
    global _pruned_on
    if _pruned_on == today:
        return
    ack_cutoff = (today - timedelta(days=_ACK_KEEP_DAYS)).isoformat()
    session.execute(delete(TaskAck).where(TaskAck.completed_at < ack_cutoff))
    push_cutoff = (
        datetime.now(timezone.utc) - timedelta(days=_PUSHED_KEEP_DAYS)
    ).isoformat()
    session.execute(delete(PushedTask).where(PushedTask.created_at < push_cutoff))
    session.commit()
    _pruned_on = today


_CATEGORY_ORDER = {
    "routine": 0,
    "signals": 1,
    "valuation": 1,
    "backtest": 2,
    "insight": 3,
    "learn": 4,
    "earnings": 5,
    "alerts": 6,
    "mail": 7,
    "news": 8,
    "orders": 9,
    "trader": 1,
    "patterns": 6,
    "activity": 2,
    "positions": 1,
}


# Dwell auto-complete: spending long enough on a page clears its "read/review"
# tasks. Each rule picks the OPEN tasks that dwell resolves. Deliberately narrow
# — tasks needing a real decision (chance-decide) or the assistant (video-new)
# are NOT here, because dwell means "I've read it", not "I've acted on it".
def _key_prefix(t: TaskOut) -> str:
    return t.key.split(":", 1)[0]


_PAGE_AUTOCOMPLETE = {
    "insight": lambda t: t.category == "insight"
    and _key_prefix(t) in {"video-sum", "discord", "newsletter-review"},
    "news": lambda t: t.category == "news",
    "learn": lambda t: t.category == "learn",
    # the Earnings page shows every watchlist result: clears the grouped reviews
    "earnings": lambda t: _key_prefix(t) == "earnings-watch",
}


def auto_complete_page(session: Session, page: str) -> TasksResponse:
    """Ack every open task the given page's dwell rule resolves, then return the
    refreshed list (with `just_completed` = the titles it acked, for a toast). A
    no-op for pages without a rule (or with nothing open)."""
    rule = _PAGE_AUTOCOMPLETE.get(page)
    if rule is None and page.startswith("stock:"):
        # a stock page read for a while clears that stock's post-earnings review
        code = page.split(":", 1)[1]
        rule = lambda t: _key_prefix(t) == "earnings-review" and t.key.split(":")[1:2] == [code]
    just: list[str] = []
    if rule is not None:
        now = ack_stamp()
        for t in build_tasks(session).tasks:
            if not t.done and rule(t) and session.get(TaskAck, t.key) is None:
                session.add(TaskAck(key=t.key, completed_at=now))
                just.append(t.title)
        session.commit()
    resp = build_tasks(session)
    resp.just_completed = just
    return resp


def build_tasks(session: Session) -> TasksResponse:
    today = date.today()
    _prune(session, today)

    candidates = (
        _routine_tasks(session, today)
        + _valuation_tasks(session, today)
        + _valuation_cross_tasks(session, today)
        + _valuation_move_tasks(session, today)
        + _signal_tasks(session, today)
        + _pushed_tasks(session, today)
        + _insight_tasks(session, today)
        + _accuracy_tasks(session, today)
        + _learn_tasks(session, today)
        + _mail_tasks(session, today)
        + _news_tasks(session, today)
        + _order_tasks(session, today)
        + _review_tasks(session, today)
        + _watchlist_tasks(session, today)
        + _inbox_tasks(session, today)
        + _position_tasks(session, today)
        + _lessons_tasks(session, today)
    )

    acks = {
        a.key: a.completed_at for a in session.execute(select(TaskAck)).scalars()
    }
    tasks: list[TaskOut] = []
    for t in candidates:
        acked = acks.get(t.key)
        if acked is None:
            tasks.append(t)
        elif acked[:10] == today.isoformat():
            tasks.append(t.model_copy(update={"done": True}))
        # acked on an earlier day -> hidden for good (or until the date-scoped
        # key rolls over and the task re-derives with a fresh key)

    tasks.sort(key=lambda t: (t.done, _CATEGORY_ORDER.get(t.category, 9)))
    done = sum(1 for t in tasks if t.done)
    return TasksResponse(
        date=today.isoformat(),
        open_count=len(tasks) - done,
        done_count=done,
        tasks=tasks,
    )
