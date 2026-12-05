"""Menu badges - "something new here since you last looked".

Each module reports a `latest` token (a value from its own table that only
grows as new things arrive) and, given the token the client saw on its last
visit, how many items are newer. The client stores the token per module when
you open that page, so a badge clears on visit and comes back only for new
items. Tokens are compared only within their own module, so each table's own
timestamp format (local ISO, UTC ISO, ids) never mixes with another's.

Pure SQLite: no moomoo call, cheap enough to poll every minute.
"""

from __future__ import annotations

import json

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.models import (
    AlertState,
    DiscordNote,
    Lesson,
    MailBrief,
    NewsItem,
    NewsletterNote,
    SocialPost,
    StockValuation,
    TradeChance,
    VideoNote,
    QmiVerdictLog,
)

MODULES = ("insight", "news", "mail", "learn", "alerts", "signals", "valuation", "qmi")


def _stamp(session: Session, cols, since: str | None) -> dict:
    """latest + count over one or more timestamp columns (unioned)."""
    latest, count = None, 0
    for col in cols:
        top = session.execute(select(func.max(col))).scalar()
        if top is not None and (latest is None or top > latest):
            latest = top
        if since is not None:
            count += session.execute(select(func.count()).where(col.is_not(None), col > since)).scalar() or 0
    return {"latest": latest, "count": count}


def _signals(session: Session, since: str | None) -> dict:
    """Fresh fills: tracked setups that TRIGGERED on the latest bar. Token =
    "<bar date>#<id>" so a new fill on a later bar always sorts higher."""
    keys = []
    for cid, raw in session.execute(
        select(TradeChance.id, TradeChance.state_json).where(TradeChance.dismissed.is_(False))
    ):
        try:
            st = json.loads(raw or "{}")
        except ValueError:
            continue
        if st.get("stage") == "TRIGGERED" and st.get("bars_since_exe") == 0:
            keys.append(f"{st.get('as_of') or ''}#{cid:08d}")
    return {"latest": max(keys, default=None), "count": sum(k > since for k in keys) if since is not None else 0}


def _valuation(session: Session, since: str | None) -> dict:
    latest = session.execute(select(func.max(StockValuation.imported_at))).scalar()
    fresh = bool(since is not None and latest and latest > since)
    count = 0
    if fresh:
        from .valuation_service import newly_undervalued

        count = len(newly_undervalued(session).items)
    return {"latest": latest, "count": count, "fresh": fresh}


def _qmi(session: Session, since: str | None) -> dict:
    """New Buy Zone calls (a ticker's verdict turned Buy Zone)."""
    top = session.execute(select(func.max(QmiVerdictLog.id)).where(QmiVerdictLog.verdict == "buy_zone")).scalar()
    latest = f"{top:08d}" if top is not None else None
    count = 0
    if since is not None and (since == "" or since.isdigit()):
        count = session.execute(
            select(func.count()).where(QmiVerdictLog.verdict == "buy_zone", QmiVerdictLog.id > int(since or 0))
        ).scalar() or 0
    return {"latest": latest, "count": count}


def badges(session: Session, since: dict[str, str | None]) -> dict:
    g = since.get
    return {
        "insight": _stamp(session, [VideoNote.created_at, DiscordNote.created_at, NewsletterNote.created_at, SocialPost.created_at], g("insight")),
        "news": _stamp(session, [NewsItem.fetched_at], g("news")),
        "mail": _stamp(session, [MailBrief.created_at], g("mail")),
        "learn": _stamp(session, [Lesson.created_at], g("learn")),
        "alerts": _stamp(session, [AlertState.fired_at], g("alerts")),
        "signals": _signals(session, g("signals")),
        "valuation": _valuation(session, g("valuation")),
        "qmi": _qmi(session, g("qmi")),
    }
