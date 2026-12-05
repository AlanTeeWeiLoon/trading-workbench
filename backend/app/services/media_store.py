"""Pasted-image storage — shared by the Discord digest and Notes.

Screenshots arrive from the browser as base64 data URLs (a clipboard paste) and
are written as plain files next to the SQLite archive, one folder per owning
row. Keeping them on disk rather than in the DB keeps `cache.db` small and lets
the user browse them with any file manager.
"""
from __future__ import annotations

import base64
import re
import shutil
from pathlib import Path

from ..config import DB_FILE

_DATA_URL = re.compile(r"^data:image/(?P<ext>[\w.+-]+);base64,(?P<b64>.+)$", re.DOTALL)
_ALLOWED = {"png", "jpg", "gif", "webp"}
_MAX_BYTES = 8_000_000  # 8 MB per image
_MAX_IMAGES = 20


def media_root(name: str) -> Path:
    """The folder holding one feature's images (e.g. 'discord_media')."""
    return DB_FILE.parent / name


def next_index(existing: list[str]) -> int:
    """First free numeric filename in a folder — so adding images to a row that
    already has some never overwrites them."""
    used = [int(n.split(".", 1)[0]) for n in existing if n.split(".", 1)[0].isdigit()]
    return max(used) + 1 if used else 0


def save_images(root: str, owner_id: int, images: list[str], start: int = 0) -> list[str]:
    """Decode base64 data URLs into `<root>/<owner_id>/`, naming them from
    `start`. Returns the filenames written; anything undecodable, oversized or
    not an image is skipped rather than failing the whole save."""
    if not images:
        return []
    folder = media_root(root) / str(owner_id)
    folder.mkdir(parents=True, exist_ok=True)
    saved: list[str] = []
    for data in images[:_MAX_IMAGES]:
        m = _DATA_URL.match(data)
        if not m:
            continue
        ext = m.group("ext").lower()
        ext = {"jpeg": "jpg", "svg+xml": "svg"}.get(ext, ext)
        if ext not in _ALLOWED:
            ext = "png"
        try:
            raw = base64.b64decode(m.group("b64"))
        except Exception:
            continue
        if not raw or len(raw) > _MAX_BYTES:
            continue
        # Numbered by files actually written, so a skipped entry (undecodable,
        # oversized) leaves no gap in the sequence.
        name = f"{start + len(saved)}.{ext}"
        (folder / name).write_bytes(raw)
        saved.append(name)
    return saved


def drop_images(root: str, owner_id: int) -> None:
    """Delete an owner's whole image folder (called when the row is deleted)."""
    shutil.rmtree(media_root(root) / str(owner_id), ignore_errors=True)
