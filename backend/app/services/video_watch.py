"""Daily YouTube video watcher — detection only, no AI.

Checks each followed channel for its latest upload and, when a video isn't yet
in `video_notes`, inserts a stub row (metadata only, no summary/transcript) so it
surfaces on the Insight page flagged "new · needs summary". The assistant fills
in the transcript + summary + trade levels on request — the app has no LLM and
never runs transcription automatically (that stays a deliberate, on-request step).

Only `yt-dlp` is used, via the backend's own interpreter; no moomoo import, no
network calls to any trading API. Failures are swallowed so a YouTube/yt-dlp
hiccup never affects the app.
"""
import json
import re
import subprocess
import sys
import time
from datetime import datetime, timezone

from sqlalchemy import select

from ..config import DB_FILE
from ..db.database import SessionLocal
from ..db.models import VideoNote

# channel display name → (channel URL, listing tab). Matches the frontend
# CHANNELS map. The tab is "videos" for a normal uploader, "streams" for a
# channel that publishes recorded live streams; "streams,videos" checks both
# (Atlas Markets posts public uploads as well as its daily live replay).
CHANNELS: dict[str, tuple[str, str]] = {
    "Nova Markets": ("https://www.youtube.com/@NovaMarkets", "videos"),
    "Ridge Markets": ("https://www.youtube.com/@RidgeMarkets", "videos"),
    "Atlas Markets": ("https://www.youtube.com/@atlas-markets", "streams,videos"),
    "Sunrise Finance": ("https://www.youtube.com/@SunriseFinance", "videos"),
    "Harbor Stocks": ("https://www.youtube.com/@harbor-stocks", "videos"),
    "Lumen Money": ("https://www.youtube.com/@lumen-money", "videos"),
    "Talk Invest": ("https://www.youtube.com/@talk-invest", "videos"),
    "Cafe Stocks": ("https://www.youtube.com/@cafe-stocks", "videos"),
}

# Don't re-hit YouTube on every dev --reload; a stamp file throttles the check.
_STAMP = DB_FILE.parent / ".video_watch_last"
_MIN_INTERVAL = 20 * 3600  # seconds

# Uploads we can't fetch (members-only / private / paid) — skip them so a gated
# video never lingers on the Insight page as an un-summarizable "new" stub.
_GATED = {"subscriber_only", "needs_auth", "premium_only", "private"}

# `availability` is the reliable signal for a gated upload that has already
# happened, but a SCHEDULED members-only live reports "NA" — YouTube hasn't
# marked it yet. Those slipped through and became stubs that could never be
# summarized (seen 2026-09: four Atlas Markets [金股狙击手]会员直播 rows). The
# channels announce them in the title, so match that too. Deliberately narrow:
# it must catch "会员直播 / 會員直播 / members-only" and Atlas's named member-live
# shows (金股狙击手 / 财富掌门人 / 存股退休 / 炒股养家 / 期权闪电战 / 重仓突击战 —
# all paywalled tiers, confirmed members-only via yt-dlp), not any video that
# merely mentions members.
_GATED_TITLE = re.compile(
    r"会[员員][直專专]|會[员員][直專专]|members?[\s-]*only|member[\s-]*exclusive"
    r"|金股狙[击擊]手|财富掌门人|財富掌門人|存股退休|炒股养家|炒股養家"
    r"|期权闪电战|期權閃電戰|重仓突击战|重倉突擊戰",
    re.IGNORECASE,
)

# The flat listing's availability/live fields are UNRELIABLE for members /
# upcoming / live rows: a scheduled members-only live lists as "NA" with a bare
# time-slot title (e.g. " 20:30 []"), passing both the availability and title
# filters above, then becomes an un-summarizable stub (seen 2026-09: two Atlas
# rows, K3pxvb7THGo 炒股养家-tier + a since-removed upcoming stream). So the
# chosen id is fully re-resolved on its own page — which reports the TRUE
# availability + live status — and rejected if gated or not-yet-a-replay.
# Mirrors insight.py's _resolve. Only a finished upload (was_live / not_live) is
# safe; a re-resolve that errors out (members-only / unavailable) is treated as
# gated. LIVE_SKIP matches insight.py.LIVE_SKIP.
_LIVE_SKIP = {"is_upcoming", "is_live", "post_live"}


def _probe(vid: str) -> tuple[str | None, str | None, bool]:
    """Re-resolve ONE video on its own page → (availability, live_status, ok).
    `ok` is False when yt-dlp can't resolve it at all (members-only / private /
    removed all error out here), which is itself a reliable "not public" signal."""
    try:
        proc = subprocess.run(
            [
                sys.executable, "-m", "yt_dlp",
                "--skip-download", "--ignore-no-formats-error", "--no-warnings",
                "--extractor-args", "youtube:player_client=ios",
                "--print", "%(availability)s\t%(live_status)s\t%(duration)s",
                f"https://www.youtube.com/watch?v={vid}",
            ],
            capture_output=True, text=True, timeout=90, encoding="utf-8",
        )
    except Exception:
        return None, None, False
    line = (proc.stdout or "").strip().splitlines()
    if proc.returncode != 0 or not line:
        return None, None, False
    parts = (line[0].split("\t") + ["", "", ""])[:3]
    norm = lambda s: (s.strip().lower() or None) if s and s.strip().upper() != "NA" else None
    live, dur = norm(parts[1]), norm(parts[2])
    # An ended stream stays "post_live" for hours while YouTube processes it,
    # though the replay already plays; one still on air has no duration yet.
    if live == "post_live" and dur and dur.replace(".", "", 1).isdigit() and float(dur) > 0:
        live = "was_live"
    return norm(parts[0]), live, True


def _fmt_date(raw: str | None) -> str | None:
    """yt-dlp upload_date is 'YYYYMMDD' → 'YYYY-MM-DD'."""
    if raw and len(raw) == 8 and raw.isdigit():
        return f"{raw[:4]}-{raw[4:6]}-{raw[6:]}"
    return None


def _latest(channel_url: str, tab: str = "videos") -> dict | None:
    """The channel's most recent PUBLIC upload as {id, title, published}.
    Members-only / private / paid uploads are skipped (we can't fetch them), so
    this returns the newest video the assistant could actually summarize. `tab`
    is "videos" or "streams" (a live-stream-only channel)."""
    try:
        proc = subprocess.run(
            [
                sys.executable, "-m", "yt_dlp",
                # 12, not 6: a streams channel interleaves many members-only
                # lives, so the newest public replay can sit several rows down.
                "--flat-playlist", "--playlist-end", "12", "--no-warnings",
                "--extractor-args", "youtube:player_client=ios",
                "--print", "%(id)s\t%(title)s\t%(upload_date)s\t%(availability)s",
                f"{channel_url}/{tab}",
            ],
            capture_output=True, text=True, timeout=90, encoding="utf-8",
        )
    except Exception:
        return None
    for line in (proc.stdout or "").strip().splitlines():
        parts = line.split("\t")
        if not parts or not parts[0]:
            continue
        avail = (parts[3] if len(parts) > 3 else "").strip().lower()
        if avail in _GATED:  # members-only / gated — can't fetch, keep looking
            continue
        title = parts[1] if len(parts) > 1 else ""
        if _GATED_TITLE.search(title):  # a scheduled members live reports "NA"
            continue
        # Re-resolve the candidate on its own page — the flat listing mislabels
        # scheduled members / upcoming lives as public. Skip it (fall through to
        # the next row) if it's gated or not yet a finished replay.
        ra, rl, ok = _probe(parts[0])
        if not ok or (ra and ra in _GATED) or (rl and rl in _LIVE_SKIP):
            continue
        return {
            "id": parts[0],
            "title": parts[1] if len(parts) > 1 else parts[0],
            "published": _fmt_date(parts[2] if len(parts) > 2 else None),
        }
    return None


def check_new(force: bool = False) -> list[str]:
    """Insert a stub note for any channel whose latest upload isn't stored yet.
    Returns the titles of newly-detected videos. Throttled via a stamp file
    unless `force`."""
    now = time.time()
    if not force and _STAMP.exists():
        try:
            if now - _STAMP.stat().st_mtime < _MIN_INTERVAL:
                return []
        except OSError:
            pass

    added: list[str] = []
    iso = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        for channel, (url, tabs) in CHANNELS.items():
            for tab in tabs.split(","):
                latest = _latest(url, tab)
                if not latest:
                    continue
                exists = session.execute(
                    select(VideoNote.id).where(VideoNote.video_id == latest["id"])
                ).scalar_one_or_none()
                if exists is not None:
                    continue
                session.add(
                    VideoNote(
                        created_at=iso,
                        updated_at=iso,
                        source="youtube",
                        channel=channel,
                        video_id=latest["id"],
                        url=f"https://www.youtube.com/watch?v={latest['id']}",
                        title=latest["title"],
                        published=latest["published"],
                        plans_json=json.dumps([]),
                    )
                )
                added.append(f"{channel}: {latest['title']}")
        session.commit()

    try:
        _STAMP.write_text(iso, encoding="utf-8")
    except OSError:
        pass
    return added
