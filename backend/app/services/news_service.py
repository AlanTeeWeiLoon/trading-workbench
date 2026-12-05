"""Popular financial-news feed, built from moomoo's Qot_GetSearchNews.

The SDK returns headlines (title / source / publish_time / view_count /
related_securities / url) for a keyword. We query a set of broad market keywords
plus the user's own tickers, keep only reputable sources, derive the affected
tickers + a good/bad heuristic from the headline, and persist deduped by URL.
Refreshed roughly every 12 hours (see main.py). No article body is available, so
"summary" is the headline; a deeper `analysis` is added by the assistant on
request.
"""
from __future__ import annotations

import json
import logging
import re
from collections import Counter
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select

from ..db.database import SessionLocal
from ..db.models import NewsItem
from ..schemas import NewsItemOut

log = logging.getLogger("news")

# Broad market keywords for "today's popular news".
_KEYWORDS = [
    "US stock market",
    "S&P 500",
    "Nasdaq",
    "Dow Jones",
    "Federal Reserve",
    "earnings",
    "Wall Street",
    "inflation",
    "tech stocks",
    "AI stocks",
]

# Only surface recognised financial outlets (case-insensitive substring match).
# Keeps out promotional / low-authority aggregators the SDK also returns.
_REPUTABLE = [
    "reuters", "bloomberg", "barron", "marketwatch", "cnbc", "wall street journal",
    "dow jones", "financial times", "seeking alpha", "motley fool", "benzinga",
    "tipranks", "mt newswires", "forbes", "yahoo finance", "zacks", "investing.com",
    "investopedia", "associated press", "business insider", "morningstar",
    "the street", "thestreet", "kiplinger", "investor's business daily",
]

# Small company-name → US ticker map so a headline that names a megacap still
# tags the affected stock (SDK's related_securities is empty on keyword search).
_NAME_TICKER = {
    "apple": "AAPL", "microsoft": "MSFT", "nvidia": "NVDA", "tesla": "TSLA",
    "amazon": "AMZN", "alphabet": "GOOGL", "google": "GOOGL", "meta": "META",
    "facebook": "META", "netflix": "NFLX", "broadcom": "AVGO", "intel": "INTC",
    "micron": "MU", "amd": "AMD", "qualcomm": "QCOM", "boeing": "BA", "ford": "F",
    "walmart": "WMT", "disney": "DIS", "coinbase": "COIN", "palantir": "PLTR",
    "oracle": "ORCL", "salesforce": "CRM", "adobe": "ADBE", "netflix'": "NFLX",
    "berkshire": "BRK.B", "jpmorgan": "JPM", "goldman": "GS", "pfizer": "PFE",
    "exxon": "XOM", "chevron": "CVX", "starbucks": "SBUX", "nike": "NKE",
    "uber": "UBER", "airbnb": "ABNB", "spotify": "SPOT", "arm": "ARM",
    "super micro": "SMCI", "supermicro": "SMCI", "micro strategy": "MSTR",
    "microstrategy": "MSTR", "robinhood": "HOOD", "snowflake": "SNOW",
}

_NOT_TICKER = {
    "THE", "AND", "FOR", "CEO", "CFO", "IPO", "ETF", "US", "USA", "UK", "EU", "AI",
    "GDP", "CPI", "FOMC", "FED", "SEC", "EPS", "PE", "YOY", "Q1", "Q2", "Q3", "Q4",
    "NYSE", "OTC", "ATH", "USD", "EV", "IT", "PC", "OS", "API", "HK", "CN", "TV",
    "PMI", "ISM", "WSJ", "IMF", "OPEC", "UAE", "NEW", "NOW", "TOP", "BUY", "SELL",
    # clock / timezone tokens that read as tickers in headlines ("3 PM ET")
    "AM", "PM", "ET", "EST", "EDT", "PDT", "PST", "GMT", "UTC", "PT", "CT",
    # media outlets / common acronyms that aren't stocks
    "CNBC", "MSNBC", "ESPN", "BBC", "CNN", "NPR", "SPAC", "REIT", "ESG", "ADR",
    "FX", "AII", "ROE", "ROI", "FCF", "M&A", "YTD", "QTD", "WSB",
}

_POS = {
    "beat", "beats", "surge", "surges", "surged", "rally", "rallies", "jump",
    "jumps", "jumped", "soar", "soars", "gain", "gains", "rise", "rises", "record",
    "high", "highs", "upgrade", "upgraded", "outperform", "strong", "growth", "top",
    "tops", "boost", "bullish", "profit", "wins", "win", "breakout", "soaring",
    "climbs", "climb", "raises", "raised", "optimistic", "recovery", "rebound",
}
_NEG = {
    "miss", "misses", "missed", "plunge", "plunges", "plunged", "fall", "falls",
    "fell", "drop", "drops", "dropped", "slump", "slumps", "sink", "sinks", "tumble",
    "tumbles", "downgrade", "downgraded", "cut", "cuts", "warn", "warns", "warning",
    "lawsuit", "probe", "investigation", "weak", "loss", "losses", "layoff",
    "layoffs", "recall", "halt", "halts", "bearish", "crash", "slide", "slides",
    "fears", "risk", "risks", "selloff", "sell-off", "decline", "declines", "slowdown",
    "worries", "worry", "concern", "concerns", "hit", "hits", "pressure", "drag",
    "weigh", "weighs", "fear", "struggle", "struggles", "disappoint", "disappoints",
}


def _sentiment(title: str) -> str:
    words = re.findall(r"[a-z']+", title.lower())
    pos = sum(1 for w in words if w in _POS)
    neg = sum(1 for w in words if w in _NEG)
    if pos > neg:
        return "good"
    if neg > pos:
        return "bad"
    return "neutral"


def _tickers(title: str, related: list[str] | None) -> list[str]:
    out: list[str] = []
    for r in related or []:
        s = str(r)
        out.append(s.split(".")[-1] if "." in s else s)
    low = title.lower()
    for name, sym in _NAME_TICKER.items():
        if name in low:
            out.append(sym)
    for m in re.findall(r"\$([A-Za-z]{1,6})", title):
        out.append(m.upper())
    for m in re.findall(r"\b[A-Z]{2,5}\b", title):
        if m not in _NOT_TICKER:
            out.append(m)
    # de-dup preserving order, cap
    return [t for t, _ in Counter(out).most_common(6)]


def _to_sort(publish_time: str | None) -> str:
    """Normalise the SDK's short 'M/D' (or full date) to a sortable ISO string.
    'M/D' (older OpenD) is assumed to be the current year; 'YYYY/M/D' (OpenD
    10.11+) carries its own."""
    if not publish_time:
        return ""
    s = publish_time.strip()
    # 'YYYY/M/D' (optionally with a time) - what OpenD 10.11 sends
    y = re.match(r"^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?", s)
    if y:
        try:
            return datetime(int(y.group(1)), int(y.group(2)), int(y.group(3)), int(y.group(4) or 0), int(y.group(5) or 0)).isoformat()
        except ValueError:
            return ""
    m = re.match(r"^(\d{1,2})/(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$", s)
    if m:
        mo, da = int(m.group(1)), int(m.group(2))
        hh, mm = int(m.group(3) or 0), int(m.group(4) or 0)
        today = date.today()
        try:
            d = datetime(today.year, mo, da, hh, mm)
            # 'M/D' has no year: a date ahead of today is last year's (an
            # old story the search still returns), not a future one.
            if d.date() > today + timedelta(days=1):
                d = d.replace(year=today.year - 1)
            return d.isoformat()
        except ValueError:
            return ""
    # already ISO-ish
    return s[:19]


def _reputable(source: str | None) -> bool:
    if not source:
        return False
    s = source.lower()
    return any(name in s for name in _REPUTABLE)


def _recent(sort_iso: str) -> bool:
    """Keep only ~last 2 days so the page is 'today's' news."""
    if not sort_iso:
        return False
    try:
        d = datetime.fromisoformat(sort_iso).date()
    except ValueError:
        return False
    return -1 <= (date.today() - d).days <= 2


def _collect(client, keywords: list[str]) -> dict[str, dict]:
    """Query moomoo for each keyword, filter + dedupe → {link: row fields}. Never
    raises — logs and skips a bad keyword so one failure can't break the run."""
    now = datetime.now(timezone.utc).isoformat()
    collected: dict[str, dict] = {}  # link -> row fields
    for kw in keywords:
        try:
            rows = client.search_news(kw, max_count=15)
        except Exception as exc:  # quota / no-data / transient
            log.warning("news search [%s] failed: %s", kw, exc)
            continue
        kw_ticker = kw.upper() if re.fullmatch(r"[A-Za-z.]{1,6}", kw) else None
        for r in rows:
            link = str(r.get("url") or "").strip()
            title = str(r.get("title") or "").strip()
            source = r.get("source")
            if not link or not title or not _reputable(source):
                continue
            sort_iso = _to_sort(r.get("publish_time"))
            if not _recent(sort_iso):
                continue
            if link in collected:
                continue
            related = r.get("related_securities")
            related = related if isinstance(related, list) else None
            tickers = _tickers(title, related)
            if kw_ticker and kw_ticker not in tickers:
                tickers = [kw_ticker, *tickers][:6]
            try:
                views = int(r.get("view_count") or 0)
            except (TypeError, ValueError):
                views = 0
            collected[link] = {
                "fetched_at": now,
                "published_raw": r.get("publish_time"),
                "published_sort": sort_iso,
                "source": source,
                "title": title,
                "link": link,
                "tickers_json": json.dumps(tickers),
                "sentiment": _sentiment(title),
                "view_count": views,
            }
    return collected


def _persist(collected: dict[str, dict]) -> int:
    """Upsert collected rows; return the count of NEW inserts."""
    if not collected:
        return 0
    inserted = 0
    with SessionLocal() as session:
        rows = (
            session.execute(select(NewsItem).where(NewsItem.link.in_(list(collected))))
            .scalars()
            .all()
        )
        by_link = {r.link: r for r in rows}
        for link, fields in collected.items():
            row = by_link.get(link)
            if row is None:
                session.add(NewsItem(**fields))
                inserted += 1
                continue
            # Refresh derived fields (view counts move, heuristics may improve),
            # but keep any assistant `analysis` already attached.
            row.tickers_json = fields["tickers_json"]
            row.sentiment = fields["sentiment"]
            row.view_count = fields["view_count"]
            row.published_sort = fields["published_sort"]
            row.source = fields["source"]
            row.title = fields["title"]
            row.fetched_at = fields["fetched_at"]
        session.commit()
    return inserted


def refresh_news(client, extra_keywords: list[str] | None = None) -> int:
    """Query the broad market keywords, filter + dedupe, upsert into news_items.
    Returns the number of NEW rows inserted."""
    collected = _collect(client, _KEYWORDS + (extra_keywords or []))
    inserted = _persist(collected)
    log.info("news refresh: %d new of %d collected", inserted, len(collected))
    return inserted


def _row_out(r: NewsItem) -> NewsItemOut:
    return NewsItemOut(
        id=r.id,
        published_raw=r.published_raw,
        published_sort=r.published_sort,
        source=r.source,
        title=r.title,
        link=r.link,
        tickers=json.loads(r.tickers_json) if r.tickers_json else [],
        sentiment=r.sentiment or "neutral",
        view_count=r.view_count or 0,
        analysis=r.analysis,
    )


def recent_news(limit: int = 40) -> list[NewsItemOut]:
    """Reputable, recent items, most-viewed (popular) first."""
    with SessionLocal() as session:
        rows = (
            session.execute(select(NewsItem).order_by(NewsItem.id.desc()))
            .scalars()
            .all()
        )
    items = [r for r in rows if _recent(r.published_sort or "")]
    items.sort(key=lambda r: (r.view_count or 0, r.published_sort or ""), reverse=True)
    return [_row_out(r) for r in items[:limit]]


def stock_news(client, code: str, limit: int = 12, fetch: bool = True) -> list[NewsItemOut]:
    """Recent news about ONE stock, for its detail page. Best-effort targeted
    pull for the symbol (offline / quota just falls back to whatever's cached),
    then the cached items tagged with that symbol, newest first. Persisted like
    the main feed, so it's offline-safe and sentiment-scored. `fetch=False`
    skips the moomoo pull: just the saved news that mentions the ticker (the
    stock page, until the user asks for more)."""
    sym = (code.split(".")[-1] if code else code or "").upper()
    if not sym:
        return []
    if fetch:
        try:
            _persist(_collect(client, [sym]))
        except Exception as exc:  # never break the stock page on a data hiccup
            log.warning("stock news [%s] fetch failed: %s", sym, exc)
    with SessionLocal() as session:
        rows = (
            session.execute(select(NewsItem).order_by(NewsItem.id.desc())).scalars().all()
        )

    def tagged(r: NewsItem) -> bool:
        try:
            tk = json.loads(r.tickers_json) if r.tickers_json else []
        except (ValueError, TypeError):
            tk = []
        return sym in [str(t).upper() for t in tk]

    items = [r for r in rows if tagged(r) and _recent(r.published_sort or "")]
    # For a single stock, recency beats popularity.
    items.sort(key=lambda r: (r.published_sort or ""), reverse=True)
    return [_row_out(r) for r in items[:limit]]
