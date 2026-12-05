"""Retention cleanup — delete stale rows (and their files) from the modules that
accumulate throwaway data: Mail Digest, Insight (Discord + the daily videos,
and the social posts with their images), News, and Learn. Newsletters are deliberately kept forever (a monthly thesis is
reference, not throwaway); Notes, saved backtests, orders and candles are the
user's own work / a rebuildable cache and are never touched here.

ONE source of truth for the policy — the `MODULES` list below. Deletion only ever
happens on an explicit user click (the app pops a consent prompt first), so this
module just answers "what is eligible?" (`preview`) and "delete these" (`run`).

Dates are stored as strings and ISO dates sort lexically, so a `date < cutoff`
comparison on the first 10 chars is exact — no parsing needed.

    Adding a new cleanable module later? Append a `Module` here AND confirm its
    retention window with the user first (their standing instruction: every new
    feature that stores data should ask whether it needs cleanup and for how long).
"""
from __future__ import annotations

import calendar
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import delete as sa_delete
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import (
    AiAssessment,
    DiscordNote,
    Lesson,
    MailBrief,
    NewsItem,
    SocialPost,
    StockValuationHistory,
    ThemeExplanation,
    VideoNote,
)
from ..schemas import CleanupModule, CleanupPreview, CleanupResult
from .media_store import drop_images
from .social_service import image_path


def _months_ago(today: date, n: int) -> date:
    """The calendar date n whole months before `today`, clamped for short months
    (e.g. 31 Mar − 1 month → 28/29 Feb)."""
    total = today.year * 12 + (today.month - 1) - n
    y, m0 = divmod(total, 12)
    m = m0 + 1
    day = min(today.day, calendar.monthrange(y, m)[1])
    return date(y, m, day)


def _days_ago(today: date, n: int) -> date:
    return today - timedelta(days=n)


@dataclass(frozen=True)
class Module:
    key: str
    label: str
    period: str  # human label shown in the prompt
    cutoff: Callable[[date], date]  # rows dated strictly before this go


# The retention policy. Periods confirmed with the user (2026-08).
MODULES: list[Module] = [
    Module("mail", "Mail Digest", "1 month", lambda t: _months_ago(t, 1)),
    Module("insight", "Insight (Discord + daily videos)", "1 month", lambda t: _months_ago(t, 1)),
    Module("news", "News", "2 weeks", lambda t: _days_ago(t, 14)),
    Module("learn", "Learn", "6 months", lambda t: _months_ago(t, 6)),
    # Fair-value time series (one row per stock per weekly import). 2 years,
    # confirmed with the user 2026-10-04.
    Module("valuation_history", "Fair Value history", "2 years", lambda t: _months_ago(t, 24)),
    # Ask About questions + their saved Claude Code sessions. 60 days,
    # confirmed with the user 2026-10-06.
    Module("ask", "Ask / Core Assessment questions", "60 days", lambda t: _days_ago(t, 60)),
    # TrendFeed-style social posts + their saved images (2026-10-08, confirmed:
    # 45 days). Their Source Accuracy calls live in source_calls and are kept.
    Module("social", "Insight social posts (TrendFeed)", "45 days", lambda t: _days_ago(t, 45)),
    # AI "why it's in this theme" lines (one set per stock, regenerated on
    # demand). 90 days, confirmed with the user 2026-10-15.
    Module("theme_why", "Theme explanations (AI)", "90 days", lambda t: _days_ago(t, 90)),
]
_BY_KEY = {m.key: m for m in MODULES}

# Modules only cleaned on a trading day (Mon-Fri): the Insight sources post
# around US sessions, so on a weekend the prompt leaves them out entirely.
# (2026-10-25, the user's call.) No holiday calendar: weekdays only.
_WEEKDAY_ONLY = {"insight"}


def _rests_today(key: str, today: date) -> bool:
    return key in _WEEKDAY_ONLY and today.weekday() >= 5

# Per-channel overrides to the insight window. Sparse channels post only a few
# times a week, so each video is scarcer and kept longer than the daily default.
# (2026-09, confirmed with the user.)
_VIDEO_RETENTION: dict[str, Callable[[date], date]] = {
    "Lumen Money": lambda t: _months_ago(t, 2),  # a stock-PICK channel, ~2-3x/week
}

# table name a cleanable row lives in → its model (for the DELETE)
_MODEL = {
    "mail_briefs": MailBrief,
    "discord_notes": DiscordNote,
    "video_notes": VideoNote,
    "news_items": NewsItem,
    "lessons": Lesson,
    "ai_assessments": AiAssessment,
}


def _eff_date(*vals: str | None) -> str | None:
    """First non-empty date string, truncated to YYYY-MM-DD."""
    for v in vals:
        if v:
            return v[:10]
    return None


# One cleanable row: (table, id, effective_date, media_owner_id_or_None,
# row_cutoff_or_None). row_cutoff overrides the module cutoff for that one row
# (used for per-channel insight windows); None falls back to the module cutoff.
_Item = tuple[str, int, str, int | None, str | None]


def _in_course(lesson: Lesson) -> bool:
    try:
        return bool((json.loads(lesson.content_json or "{}") or {}).get("course"))
    except (ValueError, TypeError):
        return False


def _items(session: Session, key: str, today: date) -> list[_Item]:
    """Every candidate row for a module, each with the date its age is judged by.
    (The cutoff filter is applied by the caller so preview and run agree.)"""
    if key == "mail":
        return [
            ("mail_briefs", r.id, r.received_at[:10], None, None)
            for r in session.execute(select(MailBrief)).scalars()
            if r.received_at
        ]
    if key == "insight":
        out: list[_Item] = []
        # Discord digests — media owner set only when it actually has screenshots.
        for r in session.execute(select(DiscordNote)).scalars():
            d = _eff_date(r.note_date, r.created_at)
            if d:
                out.append(("discord_notes", r.id, d, r.id if r.images_json else None, None))
        # The daily videos. Judged by when it was ADDED to the app (created_at),
        # not the video's publish date — a freshly-summarized old video (e.g. a
        # backfill) shouldn't vanish at once. Sparse channels get a longer window
        # via _VIDEO_RETENTION. Newsletters are a separate table, not included.
        for r in session.execute(select(VideoNote)).scalars():
            d = _eff_date(r.created_at, r.published)
            if d:
                ov = _VIDEO_RETENTION.get(r.channel)
                row_cut = ov(today).isoformat() if ov else None
                out.append(("video_notes", r.id, d, None, row_cut))
        return out
    if key == "news":
        out = []
        for r in session.execute(select(NewsItem)).scalars():
            d = _eff_date(r.published_sort, r.fetched_at)
            if d:
                out.append(("news_items", r.id, d, None, None))
        return out
    if key == "learn":
        # Judged by when it was added to the app (created_at), not the video's
        # publish date — a freshly-summarized old video shouldn't vanish at once.
        # A lesson that belongs to a COURSE (e.g. the QMI course decks) is
        # reference material and is never aged out.
        return [
            ("lessons", r.id, _eff_date(r.created_at, r.published) or "", None, None)
            for r in session.execute(select(Lesson)).scalars()
            if _eff_date(r.created_at, r.published) and not _in_course(r)
        ]
    if key == "ask":
        return [
            ("ai_assessments", r.id, r.created_at[:10], None, None)
            for r in session.execute(select(AiAssessment)).scalars()
            if r.created_at and r.status in ("done", "error")
        ]
    if key == "social":
        # Text primary key (the post code): preview counts by posting date and
        # run() deletes by date in one statement, then the image files.
        return [
            ("social_posts", 0, r.posted_date, None, None)
            for r in session.execute(select(SocialPost)).scalars()
            if r.posted_date
        ]
    if key == "theme_why":
        # Composite key (code, plate_code): counted here, deleted by date in run().
        return [
            ("theme_explanations", 0, at[:10], None, None)
            for at in session.execute(select(ThemeExplanation.created_at)).scalars()
            if at
        ]
    if key == "valuation_history":
        # Composite key (code, imported_at), no id: preview counts these rows,
        # and run() deletes them by date in one statement (see there).
        return [
            ("stock_valuation_history", 0, at[:10], None, None)
            for at in session.execute(select(StockValuationHistory.imported_at)).scalars()
            if at
        ]
    return []


def preview(session: Session, today: date | None = None) -> CleanupPreview:
    """How much each module would delete right now — the data behind the prompt."""
    today = today or date.today()
    mods: list[CleanupModule] = []
    total = 0
    for m in MODULES:
        cut = m.cutoff(today).isoformat()
        items = _items(session, m.key, today)
        elig = [] if _rests_today(m.key, today) else [it for it in items if it[2] < (it[4] or cut)]
        total += len(elig)
        mods.append(
            CleanupModule(
                key=m.key,
                label=m.label,
                period=m.period,
                eligible=len(elig),
                total=len(items),
                cutoff=cut,
                oldest=min((it[2] for it in elig), default=None),
            )
        )
    return CleanupPreview(modules=mods, eligible_total=total)


def run(session: Session, keys: list[str], today: date | None = None) -> CleanupResult:
    """Delete every eligible row in the requested modules (and, for Discord, its
    screenshot folder). Rows are committed first; files are removed after, since
    the filesystem isn't part of the transaction."""
    today = today or date.today()
    deleted: dict[str, int] = {}
    media_owners: list[tuple[str, int]] = []
    transcripts = []  # Ask questions' local Claude Code session files
    social_files = []  # saved images of deleted social posts
    for key in keys:
        m = _BY_KEY.get(key)
        if m is None or _rests_today(key, today):
            continue
        cut = m.cutoff(today).isoformat()
        if key == "valuation_history":
            res = session.execute(
                sa_delete(StockValuationHistory).where(StockValuationHistory.imported_at < cut)
            )
            deleted[key] = res.rowcount or 0
            continue
        if key == "theme_why":
            res = session.execute(sa_delete(ThemeExplanation).where(ThemeExplanation.created_at < cut))
            deleted[key] = res.rowcount or 0
            continue
        if key == "social":
            old = list(session.execute(select(SocialPost).where(SocialPost.posted_date < cut)).scalars())
            for r in old:
                for im in json.loads(r.images_json or "[]"):
                    f = image_path(r.source, im.get("file", ""))
                    if f is not None:
                        social_files.append(f)
            res = session.execute(sa_delete(SocialPost).where(SocialPost.posted_date < cut))
            deleted[key] = res.rowcount or 0
            continue
        n = 0
        for table, rid, d, media_owner, row_cut in _items(session, key, today):
            if d >= (row_cut or cut):
                continue
            if table == "ai_assessments":
                from .ask_service import transcript

                f = transcript(session.get(AiAssessment, rid).session_id)
                if f is not None:
                    transcripts.append(f)
            session.execute(sa_delete(_MODEL[table]).where(_MODEL[table].id == rid))
            n += 1
            if table == "discord_notes" and media_owner is not None:
                media_owners.append(("discord_media", media_owner))
        deleted[key] = n
    session.commit()

    files = 0
    for f in transcripts + social_files:
        f.unlink(missing_ok=True)
        files += 1
    for root, owner in media_owners:
        drop_images(root, owner)  # no-op if the folder is already gone
        files += 1
    return CleanupResult(
        deleted=deleted, files_removed=files, total=sum(deleted.values())
    )
