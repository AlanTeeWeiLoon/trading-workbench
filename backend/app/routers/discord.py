"""Discord Digest — a manual log of pasted channel messages.

The app has NO Discord access: the target channels live in third-party servers
the user doesn't administer, so there is no ToS-compliant way to auto-read them
(a bot needs admin; a user token is self-botting). Ingestion is therefore manual
— the user pastes the day's messages and the assistant summarizes them on
request. This router only stores the paste, caches a no-AI highlight extraction
(tickers / links / keywords), and holds the summary. No network calls.
"""
import json
import os
import re
from collections import Counter
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import delete, select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import DiscordNote
from ..schemas import DiscordHighlights, DiscordNoteIn, DiscordNotePatch, DiscordNoteOut
from ..services.media_store import drop_images, media_root, save_images

router = APIRouter()

# Pasted screenshots live next to the DB, one folder per note.
_MEDIA_ROOT = "discord_media"

# "Key author" whose messages are the point of the channel (the user's teacher /
# Sifu). Their lines are pulled out verbatim as key_points and highlighted.
_KEY_AUTHORS = ("Course Author", "sifu")
# A Discord author header: "Name — 7/13/2026 6:16 PM" (em/en dash + a time/date).
_AUTHOR_RE = re.compile(r"^(?P<name>.{1,60}?)\s+[—–]\s+.*\d")
_EMBED_NOISE = {"image", "youtube", "twitter", "x", "click to see attachment"}

# Auto-generated / bot content to drop before extraction & summarizing: the
# team's daily boilerplate and APP-bot posts add no signal.
_IGNORE_AUTHORS = ("Profit Academy team", "dyno Profit Academy")
_IGNORE_PHRASES = (
    "beware of impersonators", "security-and-safety", "we will never send",
    "friend requests", "protect yourself", "direct messages", "impersonator",
)


def _clean_text(text: str) -> str:
    """Strip auto-generated team/bot blocks and boilerplate lines so the
    highlights, key points and summary only see real discussion."""
    out: list[str] = []
    skipping = False
    for ln in text.splitlines():
        low = ln.strip().lower()
        if any(a in low for a in _IGNORE_AUTHORS):  # a bot author starts a skip
            skipping = True
            continue
        m = _AUTHOR_RE.match(ln.strip())  # a real author header ends the skip
        if m and not any(a in m.group("name").lower() for a in _IGNORE_AUTHORS):
            skipping = False
        if skipping or any(p in low for p in _IGNORE_PHRASES):
            continue
        out.append(ln)
    return "\n".join(out)

# Uppercase tokens that look like tickers but aren't (traders' shorthand, etc.).
_NOT_TICKER = {
    "THE", "AND", "FOR", "YOU", "ARE", "BUY", "SELL", "USD", "CEO", "CFO", "IPO",
    "ATH", "ATL", "EPS", "PE", "PT", "YOY", "QOQ", "ETF", "US", "UK", "EU", "IMO",
    "LOL", "FYI", "DYOR", "NFA", "AI", "API", "GDP", "CPI", "FOMC", "FED", "SEC",
    "TA", "FA", "EOD", "AH", "PM", "AM", "GM", "WSB", "YOLO", "HODL", "TP", "SL",
    "OK", "NO", "NOW", "NEW", "ALL", "OUT", "UP", "RE", "TL", "DR", "EST", "GMT",
    "PST", "EDT", "USA", "NYSE", "OTC", "IV", "OI", "PP", "PB", "DM", "DMS", "APP",
    "SG", "YY", "IRAS", "IRS", "CPF", "GST",  # SG-tax-chat false positives
}

# A bare uppercase token is only accepted as a ticker if it's in this allowlist
# of names actually traded/discussed in these channels — otherwise initials
# (YY), agencies (IRAS) and acronyms sail through as false tickers. A $cashtag
# is ALWAYS trusted (the explicit "this is a ticker" convention) even if it's
# not listed here, so a new/obscure name still surfaces when it's $-tagged.
# Extend freely; precision matters more than catching every bare mention.
_KNOWN_TICKERS = {
    # index / sector ETFs
    "SPY", "QQQ", "IWM", "DIA", "VOO", "VTI", "SOXX", "SMH", "IGV", "XLK", "XLF",
    "XLE", "XLV", "XLY", "ARKK", "TQQQ", "SQQQ", "SPX", "NDX", "VIX", "SCHD",
    # mega-cap / big tech
    "AAPL", "MSFT", "GOOG", "GOOGL", "AMZN", "META", "NVDA", "TSLA", "AVGO",
    "ORCL", "NFLX", "AMD", "INTC", "QCOM", "TXN", "MU", "MRVL", "SMCI", "ARM",
    "TSM", "ASML", "LRCX", "AMAT", "KLAC", "ADI", "NXPI", "ON", "COHR", "SNDK",
    # software / growth
    "PLTR", "CRM", "NOW", "SNOW", "DDOG", "NET", "CRWD", "PANW", "ZS", "FTNT",
    "SHOP", "UBER", "ABNB", "COIN", "HOOD", "SQ", "XYZ", "PYPL", "ROKU", "RBLX",
    "U", "TTD", "DOCU", "TWLO", "MDB", "OKTA", "TEAM", "ADBE", "INTU", "WDAY",
    # ai / data-center / power / crypto-miner names these channels cover
    "SPCX", "NBIS", "IREN", "CIFR", "MARA", "RIOT", "CLSK", "WULF", "APLD",
    "VRT", "NRG", "VST", "CEG", "TLN", "OKLO", "SMR", "CCJ", "GEV", "ANET",
    "DELL", "HPE", "CRDO", "ALAB", "NVTS",
    # ev / auto / china adr
    "RIVN", "LCID", "NIO", "XPEV", "LI", "BABA", "JD", "PDD", "BIDU", "F", "GM",
    # consumer / other blue chips frequently named
    "MCD", "SBUX", "KO", "PEP", "WMT", "COST", "HD", "NKE", "DIS", "BA", "CAT",
    "GE", "JPM", "BAC", "GS", "V", "MA", "AXP", "XOM", "CVX", "UNH", "JNJ",
    "PFE", "MRNA", "LLY", "NVO", "ISRG", "LLY", "ABBV", "MRK", "T", "VZ",
    "LRCX", "NFLX", "PLTR",
}

_STOP = {
    "this", "that", "with", "from", "have", "will", "they", "them", "then", "than",
    "your", "just", "about", "into", "over", "also", "some", "more", "most", "very",
    "here", "there", "what", "when", "where", "which", "would", "could", "should",
    "been", "being", "were", "does", "done", "like", "want", "need", "know", "think",
    "still", "even", "back", "good", "much", "many", "make", "made", "gets", "going",
    "guys", "today", "tomorrow", "yesterday", "https", "http", "www", "com", "discord",
    "message", "channel", "everyone", "please", "thanks", "thank", "https://", "amp",
}


def _key_points(text: str) -> list[str]:
    """Pull out messages authored by a key author (the Sifu / Course Author) so they
    can be highlighted — these are the point of the channel."""
    points: list[str] = []
    author: str | None = None
    buf: list[str] = []

    def flush() -> None:
        nonlocal buf
        if author and any(a in author.lower() for a in _KEY_AUTHORS):
            body = " ".join(
                b.strip()
                for b in buf
                if b.strip() and b.strip().lower() not in _EMBED_NOISE
            )
            if body:
                points.append(body[:500])
        buf = []

    for ln in text.splitlines():
        m = _AUTHOR_RE.match(ln.strip())
        if m:
            flush()
            author = m.group("name").strip()
        else:
            buf.append(ln)
    flush()
    return list(dict.fromkeys(points))[:8]


def _highlights(text: str) -> DiscordHighlights:
    links = list(dict.fromkeys(re.findall(r"https?://\S+", text)))[:15]
    # $cashtags are trusted outright; bare uppercase words only count as tickers
    # when they're in the known-names allowlist (or were also $-tagged), so chat
    # initials/acronyms don't masquerade as tickers.
    cash = [m.upper() for m in re.findall(r"\$([A-Za-z]{1,6})", text)]
    cashset = set(cash)
    upper = [
        m
        for m in re.findall(r"\b[A-Z]{2,5}\b", text)
        if m not in _NOT_TICKER and (m in _KNOWN_TICKERS or m in cashset)
    ]
    tickers = [t for t, _ in Counter(cash + upper).most_common(15)]
    words = re.findall(r"[A-Za-z][A-Za-z'-]{3,}", text.lower())
    kw = [w for w in words if w not in _STOP]
    keywords = [w for w, _ in Counter(kw).most_common(15)]
    lines = sum(1 for ln in text.splitlines() if ln.strip())
    return DiscordHighlights(
        tickers=tickers,
        links=links,
        keywords=keywords,
        lines=lines,
        key_points=_key_points(text),
    )


def _image_urls(row: DiscordNote) -> list[str]:
    names = json.loads(row.images_json) if row.images_json else []
    return [f"/api/discord_media/{row.id}/{n}" for n in names]


def _to_out(row: DiscordNote) -> DiscordNoteOut:
    hl = (
        DiscordHighlights.model_validate_json(row.highlights_json)
        if row.highlights_json
        else _highlights(_clean_text(row.raw_text))
    )
    return DiscordNoteOut(
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        note_date=row.note_date,
        channel_label=row.channel_label,
        raw_text=row.raw_text,
        summary=row.summary,
        images=_image_urls(row),
        highlights=hl,
    )


@router.post("/discord_notes", response_model=DiscordNoteOut)
def add(req: DiscordNoteIn) -> DiscordNoteOut:
    now = datetime.now(timezone.utc).isoformat()
    highlights = _highlights(_clean_text(req.raw_text)).model_dump_json()

    def _write() -> DiscordNoteOut:
        with SessionLocal() as session:
            row = DiscordNote(
                created_at=now,
                updated_at=now,
                note_date=req.note_date,
                channel_label=req.channel_label,
                raw_text=req.raw_text,
                summary=req.summary,
                highlights_json=highlights,
            )
            session.add(row)
            session.flush()  # assign row.id before saving images under it
            row.images_json = json.dumps(save_images(_MEDIA_ROOT, row.id, req.images))
            session.commit()
            return _to_out(row)

    # A pasted digest can land while a background write holds the WAL lock; retry
    # the transient "database is locked" instead of failing the save.
    return with_write_retry(_write)


@router.get("/discord_media/{nid}/{name}")
def media(nid: int, name: str) -> FileResponse:
    path = media_root(_MEDIA_ROOT) / str(nid) / os.path.basename(name)  # basename blocks traversal
    if not path.exists():
        raise HTTPException(status_code=404, detail="not found")
    return FileResponse(path)


@router.get("/discord_notes", response_model=list[DiscordNoteOut])
def list_notes() -> list[DiscordNoteOut]:
    with SessionLocal() as session:
        rows = (
            session.execute(
                select(DiscordNote).order_by(
                    DiscordNote.note_date.desc(), DiscordNote.id.desc()
                )
            )
            .scalars()
            .all()
        )
        return [_to_out(r) for r in rows]


@router.patch("/discord_notes/{nid}", response_model=DiscordNoteOut)
def patch(nid: int, body: DiscordNotePatch) -> DiscordNoteOut:
    with SessionLocal() as session:
        row = session.get(DiscordNote, nid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.summary is not None:
            row.summary = body.summary
        if body.channel_label is not None:
            row.channel_label = body.channel_label
        if body.raw_text is not None:
            row.raw_text = body.raw_text
            row.highlights_json = _highlights(_clean_text(body.raw_text)).model_dump_json()
        row.updated_at = datetime.now(timezone.utc).isoformat()
        session.commit()
        return _to_out(row)


@router.delete("/discord_notes/{nid}")
def remove(nid: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(DiscordNote).where(DiscordNote.id == nid))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
    drop_images(_MEDIA_ROOT, nid)  # drop its screenshots
    return {"ok": True}
