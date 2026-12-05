"""Cross-source consensus — tickers flagged by more than one source (the Discord
Sifu, and the followed YouTube channels) within a tight, recent time window.

Recency matters: a name Course Author mentioned a week ago and Nova mentions only
today is NOT agreement. So the agreement window is anchored at each ticker's
FRESHEST mention — a source only counts when its latest mention lands within
`CLUSTER_DAYS` of that newest one; a stale mention is simply ignored, not held
against the fresh ones. Only recent notes (`LOOKBACK_DAYS`) are considered at
all. No moomoo import, no network calls — pure aggregation over the locally
stored Discord + video notes.
"""
import json
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter
from sqlalchemy import select

from ..db.database import SessionLocal
from ..db.models import DiscordNote, VideoNote
from ..schemas import ConsensusItem, ConsensusSource

router = APIRouter()

LOOKBACK_DAYS = 14  # ignore notes older than this
CLUSTER_DAYS = 5  # sources must mention within this span of each other

_DISCORD = "Discord · Sifu"


def _sym(t: str) -> str:
    return (t.split(".")[-1] if t else t).upper()


def _pdate(s: str | None) -> date | None:
    try:
        return date.fromisoformat((s or "")[:10])
    except ValueError:
        return None


@router.get("/insight/consensus", response_model=list[ConsensusItem])
def consensus() -> list[ConsensusItem]:
    today = datetime.now(timezone.utc).date()
    cutoff = today - timedelta(days=LOOKBACK_DAYS)
    # sym -> {"name": str|None, "sources": {label: ConsensusSource}}
    agg: dict[str, dict] = {}

    def bucket(sym: str) -> dict:
        return agg.setdefault(sym, {"name": None, "sources": {}})

    with SessionLocal() as session:
        # YouTube videos — structured plans carry per-ticker stance + note.
        for row in session.execute(select(VideoNote)).scalars():
            d = _pdate(row.published) or _pdate(row.created_at)
            if d is None or d < cutoff:
                continue
            try:
                plans = json.loads(row.plans_json) if row.plans_json else []
            except (ValueError, TypeError):
                plans = []
            label = row.channel or "YouTube"
            for p in plans:
                sym = _sym(p.get("code", ""))
                if not sym:
                    continue
                b = bucket(sym)
                if not b["name"] and p.get("name"):
                    b["name"] = p["name"]
                prev = b["sources"].get(label)
                # keep the most recent mention from this source
                if prev is None or d.isoformat() >= (prev.date or ""):
                    b["sources"][label] = ConsensusSource(
                        source=label, kind="youtube", stance=p.get("stance"),
                        note=p.get("note"), date=d.isoformat(), url=row.url,
                    )

        # Social sources (TrendFeed on Threads) — only the setup / signal posts
        # carry a real call; a promo chart or a meme naming a ticker doesn't.
        from ..db.models import SocialPost
        from ..services.social_service import SCORED

        for row in session.execute(select(SocialPost).where(SocialPost.category.in_(SCORED))).scalars():
            d = _pdate(row.posted_date)
            if d is None or d < cutoff:
                continue
            try:
                plans = json.loads(row.plans_json) if row.plans_json else []
            except (ValueError, TypeError):
                plans = []
            for p in plans:
                sym = _sym(p.get("code", ""))
                if not sym:
                    continue
                b = bucket(sym)
                if not b["name"] and p.get("name"):
                    b["name"] = p["name"]
                prev = b["sources"].get(row.source)
                if prev is None or d.isoformat() >= (prev.date or ""):
                    b["sources"][row.source] = ConsensusSource(
                        source=row.source, kind="social", stance=p.get("stance"),
                        note=p.get("note") or row.summary, date=d.isoformat(), url=row.url,
                    )

        # Discord (the Sifu) — tickers from the no-AI highlight extraction.
        for row in session.execute(select(DiscordNote)).scalars():
            d = _pdate(row.note_date)
            if d is None or d < cutoff:
                continue
            try:
                hl = json.loads(row.highlights_json) if row.highlights_json else {}
            except (ValueError, TypeError):
                hl = {}
            for t in hl.get("tickers", []):
                sym = _sym(t)
                if not sym:
                    continue
                b = bucket(sym)
                prev = b["sources"].get(_DISCORD)
                if prev is None or d.isoformat() >= (prev.date or ""):
                    b["sources"][_DISCORD] = ConsensusSource(
                        source=_DISCORD, kind="discord", stance="mentioned",
                        note=None, date=d.isoformat(), url=None,
                    )

    items: list[ConsensusItem] = []
    for sym, data in agg.items():
        dated = [(s, _pdate(s.date)) for s in data["sources"].values()]
        dated = [(s, d) for s, d in dated if d]
        if not dated:
            continue
        # Anchor the agreement window at the FRESHEST mention: a source counts
        # only if its latest mention is within CLUSTER_DAYS of it. Otherwise one
        # stale mention (e.g. Discord 11 days ago) would sink a ticker that
        # three sources agree on THIS week — which is exactly the strong signal
        # this panel is meant to surface.
        newest = max(d for _, d in dated)
        cluster = [(s, d) for s, d in dated if (newest - d).days <= CLUSTER_DAYS]
        if len(cluster) < 2:  # fewer than two recent, clustered sources
            continue
        srcs = [s for s, _ in cluster]
        dates = [d for _, d in cluster]
        span = (max(dates) - min(dates)).days
        srcs.sort(key=lambda s: s.date or "", reverse=True)
        items.append(
            ConsensusItem(
                code=f"US.{sym}", symbol=sym, name=data["name"],
                source_count=len(srcs), latest_date=max(dates).isoformat(),
                span_days=span, sources=srcs,
            )
        )
    # freshest, most-agreed first
    items.sort(key=lambda x: (x.latest_date or "", x.source_count), reverse=True)
    return items
