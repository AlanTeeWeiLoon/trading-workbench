"""Automatic housekeeping for leftovers nothing else removes.

The retention policy (cleanup_service.MODULES) deletes the user's *records* on
confirmed windows. This module only removes what is temporary, orphaned or
re-downloadable, so it needs no consent prompt. It runs with the daily
retention loop (main._background_cleanup). Agreed with the user 2026-11-14.

- **Speech-to-text audio**: `data/transcripts/*.pcm` (and the downloaded
  audio) is 50-110 MB per video and is deleted only when a run finishes
  cleanly. A crashed or cancelled run used to leave it forever. Anything older
  than a day is a leftover.
- **Orphan transcripts**: the transcript cache file of a video whose summary
  or lesson no longer exists (retention removed it), after 14 days.
- **Orphan social images**: a saved TrendFeed image no post points to.
- **Stale intraday bars**: a 15/30/60-minute series nobody has opened for 90
  days. Daily history is never touched: it was paid for with the moomoo
  history quota and every backtest reads it.
- **Candle sync stamps**: only a series' newest bar needs `synced_at` (it says
  whether that bar was still forming, see kline_service.drop_unsettled). Every
  other bar is final and a blank stamp already means "final", so older stamps
  are cleared. They were 23 MB, 17% of the price data.
- **Old Mentor screenshots**: the image FILES of his stories and of closed
  blurred picks older than 6 months (owner, 2026-11-18). Everything read from
  them stays: holdings rows, P/L, captions, journal, moves, trades and odds.
  The image hash stays too, so a re-upload is still recognised as a duplicate.
"""
from __future__ import annotations

import json
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import text

from ..db.database import DB_FILE, SessionLocal, with_write_retry

log = logging.getLogger("housekeeping")

DATA_DIR = DB_FILE.parent
TRANSCRIPT_DIR = DATA_DIR / "transcripts"
SOCIAL_DIR = DATA_DIR / "social"

AUDIO_SUFFIXES = {".pcm", ".m4a", ".webm", ".opus", ".mp3", ".wav", ".part"}
TRANSCRIPT_SUFFIXES = {".txt", ".json3", ".vtt", ".srt"}
AUDIO_MAX_AGE_S = 24 * 3600
ORPHAN_MIN_AGE_S = 14 * 86400
SOCIAL_ORPHAN_MIN_AGE_S = 7 * 86400
INTRADAY_STALE_DAYS = 90
MENTOR_IMAGE_DAYS = 183  # Mentor screenshots: files go after ~6 months, the data stays
# minute bars: K_15M, K_60M, K_30M_ETH ... (K_1M_ALL belongs to story_clock,
# which prunes it itself, and doesn't match)
_INTRADAY = re.compile(r"^K_\d+M(_ETH)?$")


@dataclass
class Report:
    audio_mb: float = 0.0
    transcripts: int = 0
    social_images: int = 0
    intraday_series: int = 0
    intraday_rows: int = 0
    stamps_cleared: int = 0
    mentor_images: int = 0
    notes: list[str] = field(default_factory=list)

    @property
    def anything(self) -> bool:
        return bool(self.audio_mb or self.transcripts or self.social_images
                    or self.intraday_rows or self.stamps_cleared or self.mentor_images)


def _old(p: Path, age_s: float, now: float) -> bool:
    try:
        return now - p.stat().st_mtime > age_s
    except OSError:
        return False


def purge_stt_audio(now: float | None = None) -> float:
    """Delete leftover speech-to-text audio older than a day. Returns MB freed."""
    now = now or time.time()
    freed = 0
    if not TRANSCRIPT_DIR.is_dir():
        return 0.0
    for p in TRANSCRIPT_DIR.iterdir():
        if p.is_file() and p.suffix.lower() in AUDIO_SUFFIXES and _old(p, AUDIO_MAX_AGE_S, now):
            size = p.stat().st_size
            p.unlink(missing_ok=True)
            freed += size
    return round(freed / 1e6, 1)


def _video_ids(session) -> set[str]:
    ids: set[str] = set()
    for table in ("video_notes", "lessons"):
        ids.update(v for (v,) in session.execute(text(f"SELECT video_id FROM {table}")) if v)
    return ids


def purge_orphan_transcripts(session, now: float | None = None) -> int:
    """Delete cached transcripts of videos with no summary or lesson left."""
    now = now or time.time()
    if not TRANSCRIPT_DIR.is_dir():
        return 0
    keep = _video_ids(session)
    n = 0
    for p in TRANSCRIPT_DIR.iterdir():
        if not p.is_file() or p.suffix.lower() not in TRANSCRIPT_SUFFIXES:
            continue
        if p.name.split(".")[0] in keep or not _old(p, ORPHAN_MIN_AGE_S, now):
            continue
        p.unlink(missing_ok=True)
        n += 1
    return n


def purge_orphan_social_images(session, now: float | None = None) -> int:
    """Delete saved social images that no post refers to."""
    now = now or time.time()
    if not SOCIAL_DIR.is_dir():
        return 0
    used: set[str] = set()
    for (raw,) in session.execute(text("SELECT images_json FROM social_posts")):
        try:
            for im in json.loads(raw or "[]"):
                if isinstance(im, dict) and im.get("file"):
                    used.add(im["file"])
        except ValueError:
            continue
    n = 0
    for p in SOCIAL_DIR.rglob("*"):
        if p.is_file() and p.suffix.lower() in {".jpg", ".png", ".webp"}:
            if p.name not in used and _old(p, SOCIAL_ORPHAN_MIN_AGE_S, now):
                p.unlink(missing_ok=True)
                n += 1
    return n


def purge_old_mentor_images(today: datetime | None = None) -> int:
    """Delete the screenshot files of Mentor stories (and of picks no longer
    open) dated more than MENTOR_IMAGE_DAYS ago; the rows keep everything read
    from them. Returns how many stories / picks lost their images."""
    from .media_store import drop_images
    from .trader_storylog import MEDIA as STORY_MEDIA

    today = today or datetime.now(timezone.utc)
    cut = (today - timedelta(days=MENTOR_IMAGE_DAYS)).date().isoformat()
    with SessionLocal() as s:
        stories = [r[0] for r in s.execute(text(
            "SELECT id FROM trader_stories WHERE coalesce(story_date, substr(created_at, 1, 10)) < :c "
            "AND (image IS NOT NULL OR coalesce(images_json, '[]') != '[]')"), {"c": cut})]
        picks = [r[0] for r in s.execute(text(
            "SELECT id FROM trader_pending WHERE status != 'open' AND story_date < :c "
            "AND coalesce(images_json, '[]') != '[]'"), {"c": cut})]
    for sid in stories:
        drop_images(STORY_MEDIA, sid)
    for pid in picks:
        drop_images("trader_media", pid)

    def go():
        with SessionLocal() as s:
            for sid in stories:
                s.execute(text("UPDATE trader_stories SET image=NULL, images_json='[]' WHERE id=:i"), {"i": sid})
            for pid in picks:
                s.execute(text("UPDATE trader_pending SET images_json='[]' WHERE id=:i"), {"i": pid})
            s.commit()

    if stories or picks:
        with_write_retry(go)
    return len(stories) + len(picks)


def _series(session) -> list[tuple[str, str, str, str | None, int]]:
    """(code, period, newest time_key, newest synced_at, stamped rows) per series."""
    return [tuple(r) for r in session.execute(text(
        "SELECT code, period, max(time_key), max(synced_at), count(synced_at) "
        "FROM candles GROUP BY code, period"
    ))]


def purge_stale_intraday(series, today: datetime | None = None) -> tuple[int, int]:
    """Drop whole minute-bar series not synced for INTRADAY_STALE_DAYS."""
    today = today or datetime.now(timezone.utc)
    cut = (today - timedelta(days=INTRADAY_STALE_DAYS)).isoformat()
    n_series = n_rows = 0
    for code, period, _tk, synced, _n in series:
        if not _INTRADAY.match(period or "") or not synced or synced >= cut:
            continue

        def go(code=code, period=period):
            with SessionLocal() as s:
                res = s.execute(text("DELETE FROM candles WHERE code=:c AND period=:p"),
                                {"c": code, "p": period})
                s.commit()
                return res.rowcount or 0

        n_rows += with_write_retry(go)
        n_series += 1
    return n_series, n_rows


def clear_old_stamps(series) -> int:
    """Blank synced_at on every bar but each series' newest. One short write
    per series, so the sync loops never wait on a long lock."""
    n = 0
    for code, period, newest, _synced, stamped in series:
        if stamped <= 1 or not newest:
            continue

        def go(code=code, period=period, newest=newest):
            with SessionLocal() as s:
                res = s.execute(text(
                    "UPDATE candles SET synced_at=NULL WHERE code=:c AND period=:p "
                    "AND time_key<:t AND synced_at IS NOT NULL"
                ), {"c": code, "p": period, "t": newest})
                s.commit()
                return res.rowcount or 0

        n += with_write_retry(go)
    return n


def run() -> Report:
    """One pass of every job. Each one is independent: a failure is logged and
    the rest still run."""
    rep = Report()
    now = time.time()
    try:
        rep.audio_mb = purge_stt_audio(now)
    except Exception as exc:  # noqa: BLE001
        rep.notes.append(f"audio: {exc}")
    with SessionLocal() as s:
        for name, fn in (("transcripts", purge_orphan_transcripts),
                         ("social_images", purge_orphan_social_images)):
            try:
                setattr(rep, name, fn(s, now))
            except Exception as exc:  # noqa: BLE001
                rep.notes.append(f"{name}: {exc}")
        try:
            series = _series(s)
        except Exception as exc:  # noqa: BLE001
            series = []
            rep.notes.append(f"series: {exc}")
    try:
        rep.intraday_series, rep.intraday_rows = purge_stale_intraday(series)
    except Exception as exc:  # noqa: BLE001
        rep.notes.append(f"intraday: {exc}")
    try:
        rep.stamps_cleared = clear_old_stamps(series)
    except Exception as exc:  # noqa: BLE001
        rep.notes.append(f"stamps: {exc}")
    try:
        rep.mentor_images = purge_old_mentor_images()
    except Exception as exc:  # noqa: BLE001
        rep.notes.append(f"mentor_images: {exc}")
    for note in rep.notes:
        log.warning("housekeeping %s", note)
    return rep
