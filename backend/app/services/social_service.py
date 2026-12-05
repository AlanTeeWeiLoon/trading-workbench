"""Social-media Insight sources — TrendFeed on Threads first.

Flow (the /daily routine drives it through scripts/insight.py):
  fetch     scripts/threads_fetch.mjs renders the PUBLIC profile in headless
            Chrome (logged out: Threads shows about the last 15 posts, ~1 day for
            TrendFeed) and returns the post objects the page itself loaded
  import    `import_posts` saves each new post's images under
            data/social/<source>/ and upserts the row (never touching a post's
            assistant fields once written)
  classify  the assistant reads each pending image and writes the category,
            tickers (VideoPlan shape) and a short note via `classify`

Image downloads happen BEFORE the DB session opens: never hold a session (or
a write) across a network fetch.
"""

from __future__ import annotations

import json
import logging
import re
import subprocess
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import BACKEND_DIR
from ..db.models import SocialPost

log = logging.getLogger("social")

_NY = ZoneInfo("America/New_York")
CATEGORIES = ("setup", "signal", "news", "view", "list", "education", "promo", "meme")
SCORED = ("setup", "signal")  # categories whose directional tickers go to Source Accuracy
IMAGE_ROOT = BACKEND_DIR / "data" / "social"
_SAFE = re.compile(r"[^A-Za-z0-9_-]")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _slug(source: str) -> str:
    return _SAFE.sub("", source.lower()) or "source"


def image_path(source: str, file: str) -> Path | None:
    """The saved image, or None for a name that isn't a plain file name."""
    if _SAFE.sub("", file.replace(".jpg", "")) + ".jpg" != file:
        return None
    p = IMAGE_ROOT / _slug(source) / file
    return p if p.is_file() else None


# The public profile only shows ~15 posts (about a day), so the backend fetches
# again whenever the last fetch is this old; /daily's fetch resets the clock.
REFETCH_AFTER_S = 6 * 3600
FETCH_SCRIPT = BACKEND_DIR / "scripts" / "threads_fetch.mjs"


def _stamp_file(source: str) -> Path:
    return IMAGE_ROOT / _slug(source) / ".last_fetch"


def mark_fetched(source: str) -> None:
    """Record that the profile was just read (a HAR import doesn't count)."""
    f = _stamp_file(source)
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(_now(), encoding="utf-8")


def fetch_due(source: str, now: float | None = None) -> bool:
    f = _stamp_file(source)
    if not f.exists():
        return True
    return (now if now is not None else time.time()) - f.stat().st_mtime >= REFETCH_AFTER_S


def fetch_profile(handle: str) -> list[dict]:
    """Run threads_fetch.mjs (headless Chrome, logged out) for one profile.
    Network only: call it with no DB session open."""
    r = subprocess.run(
        ["node", str(FETCH_SCRIPT), handle], capture_output=True, text=True,
        timeout=240, encoding="utf-8", errors="replace",
    )
    if r.returncode != 0:
        raise RuntimeError(f"threads fetch failed: {(r.stderr or '').strip()[:300]}")
    return json.loads(r.stdout or "[]")


def download_images(source: str, posts: list[dict]) -> dict[str, list[dict]]:
    """Save each post's images (skipping files already on disk). Network only —
    call it before opening a session. Returns code -> [{file, width, height}]."""
    folder = IMAGE_ROOT / _slug(source)
    folder.mkdir(parents=True, exist_ok=True)
    out: dict[str, list[dict]] = {}
    for p in posts:
        code = _SAFE.sub("", str(p.get("code") or ""))
        if not code:
            continue
        saved = []
        for i, im in enumerate(p.get("images") or []):
            name = f"{code}_{i}.jpg"
            dest = folder / name
            if not dest.exists():
                try:
                    req = urllib.request.Request(im["url"], headers={"User-Agent": "Mozilla/5.0"})
                    with urllib.request.urlopen(req, timeout=30) as r:
                        dest.write_bytes(r.read())
                except Exception as exc:  # noqa: BLE001 - one image must not stop the batch
                    log.info("social image %s: %s", name, exc)
                    continue
            saved.append({"file": name, "width": im.get("width"), "height": im.get("height")})
        out[code] = saved
    return out


def import_posts(session: Session, source: str, posts: list[dict], images: dict[str, list[dict]]) -> dict:
    """Upsert raw posts. A post already read by the assistant keeps its
    category / summary / plans; only the platform fields refresh (likes, an
    edited caption). Caller commits."""
    added = updated = 0
    now = _now()
    for p in posts:
        code = _SAFE.sub("", str(p.get("code") or ""))
        ts = p.get("taken_at")
        if not code or not ts or p.get("is_reply"):
            continue
        at = datetime.fromtimestamp(int(ts), timezone.utc)
        row = session.get(SocialPost, code)
        if row is None:
            row = SocialPost(code=code, source=source, created_at=now)
            session.add(row)
            added += 1
        else:
            updated += 1
        row.platform = "threads"
        row.url = p.get("url") or row.url
        row.posted_at = at.isoformat()
        row.posted_date = at.astimezone(_NY).date().isoformat()
        row.text = p.get("text") or None
        row.alt = p.get("alt") or None
        row.media_type = p.get("media_type")
        row.like_count = p.get("like_count")
        if images.get(code):
            row.images_json = json.dumps(images[code])
        row.updated_at = now
    return {"added": added, "updated": updated}


def pending(session: Session, source: str | None = None) -> list[SocialPost]:
    q = select(SocialPost).where(SocialPost.category.is_(None))
    if source:
        q = q.where(SocialPost.source == source)
    return list(session.execute(q.order_by(SocialPost.posted_at)).scalars())


def classify(session: Session, items: list[dict]) -> dict:
    """Write the assistant's read of each post: {code, category, summary,
    plans:[VideoPlan]}. Caller commits."""
    done, bad = 0, []
    now = _now()
    for it in items:
        row = session.get(SocialPost, str(it.get("code") or ""))
        cat = (it.get("category") or "").strip().lower()
        if row is None or cat not in CATEGORIES:
            bad.append(it.get("code"))
            continue
        plans = []
        for pl in it.get("plans") or []:
            code = (pl.get("code") or "").strip().upper()
            if not code:
                continue
            if "." not in code:
                code = f"US.{code}"
            plans.append({**pl, "code": code, "stance": (pl.get("stance") or "watch").strip().lower()})
        row.category = cat
        row.summary = (it.get("summary") or "").strip() or None
        row.plans_json = json.dumps(plans, ensure_ascii=False)
        row.classified_at = now
        row.updated_at = now
        done += 1
    return {"classified": done, "rejected": bad}


def to_out(row: SocialPost) -> dict:
    return {
        "code": row.code,
        "source": row.source,
        "platform": row.platform,
        "url": row.url,
        "posted_at": row.posted_at,
        "posted_date": row.posted_date,
        "text": row.text,
        "alt": row.alt,
        "media_type": row.media_type,
        "images": [
            {**im, "src": f"/api/social/image/{_slug(row.source)}/{im['file']}"}
            for im in json.loads(row.images_json or "[]")
        ],
        "like_count": row.like_count,
        "category": row.category,
        "summary": row.summary,
        "plans": json.loads(row.plans_json or "[]"),
        "classified_at": row.classified_at,
    }


def list_posts(session: Session, source: str | None = None, days: int = 14) -> list[dict]:
    from datetime import timedelta

    since = (datetime.now(_NY).date() - timedelta(days=days)).isoformat()
    q = select(SocialPost).where(SocialPost.posted_date >= since)
    if source:
        q = q.where(SocialPost.source == source)
    return [to_out(r) for r in session.execute(q.order_by(SocialPost.posted_at.desc())).scalars()]
