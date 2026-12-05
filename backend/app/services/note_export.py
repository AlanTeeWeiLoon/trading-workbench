"""Notes export — write the Notes archive out as plain Markdown files.

A phone can't reach the localhost API, so "view my notes anywhere" means the
content has to leave this machine. This writes one Markdown file per note plus
an index into a folder a sync client (OneDrive, Google Drive) already watches
— no credentials, no network call. `render_note_markdown` is written to be
reused by a future email digest (a different `image_href`), which is the only
reason it takes that callback instead of hardcoding a relative image path.
"""
from __future__ import annotations

import re
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from ..schemas import NoteOut
from .media_store import media_root

_SLUG_RE = re.compile(r"[^a-z0-9]+")
_MEDIA_ROOT = "note_media"

ImageHref = Callable[[NoteOut, str], str]


def _slugify(text: str) -> str:
    slug = _SLUG_RE.sub("-", text.lower()).strip("-")
    return slug[:40] or "note"


def note_filename(note: NoteOut) -> str:
    """Deterministic name so re-exporting overwrites rather than piling up
    duplicates — <zero-padded id>-<slug>."""
    base = note.title or note.quote or note.body
    return f"{note.id:04d}-{_slugify(base)}.md"


def render_note_markdown(note: NoteOut, *, image_href: ImageHref) -> str:
    lines: list[str] = [f"# {note.title or '(untitled note)'}", ""]
    meta = [note.created_at[:10]]
    if note.pinned:
        meta.append("📌 pinned")
    if note.level and note.level != "normal":
        meta.append(note.level)
    if note.color and note.color != "default":
        meta.append(note.color)
    lines.append(f"*{' · '.join(meta)}*")
    lines.append("")
    if note.tickers:
        lines.append(" ".join(f"`{t}`" for t in note.tickers))
        lines.append("")
    if note.quote:
        lines.append(f"> {note.quote}")
        if note.source_label:
            # The href is a localhost route and won't resolve off this PC —
            # keep it as plain text, not a link that looks live and isn't.
            lines.append(f"> — {note.source_label}")
        lines.append("")
    if note.body:
        lines.append(note.body)
        lines.append("")
    if note.backtest_settings:
        lines.append("**Backtest settings**")
        lines.append("")
        lines.append("```")
        lines.append(note.backtest_settings)
        lines.append("```")
        lines.append("")
    for url in note.images:
        lines.append(f"![]({image_href(note, url)})")
    return "\n".join(lines).rstrip() + "\n"


def render_index_markdown(notes: list[NoteOut]) -> str:
    lines = ["# Notes", ""]
    for note in notes:
        title = note.title or note.quote or "(untitled note)"
        pin = "📌 " if note.pinned else ""
        tickers = f" — {' '.join(note.tickers)}" if note.tickers else ""
        lines.append(f"- {pin}[{note.created_at[:10]} · {title}]({note_filename(note)}){tickers}")
    return "\n".join(lines).rstrip() + "\n"


@dataclass
class ExportResult:
    written: int
    skipped: int
    dir: str


def export_notes(notes: list[NoteOut], dest_dir: Path, *, prune: bool = False) -> ExportResult:
    dest_dir.mkdir(parents=True, exist_ok=True)
    images_dir = dest_dir / "images"
    images_dir.mkdir(exist_ok=True)

    def image_href(note: NoteOut, url: str) -> str:
        return f"images/{note.id}-{Path(url).name}"

    written = 0
    skipped = 0
    kept_files = {"index.md"}
    kept_images: set[str] = set()

    for note in notes:
        name = note_filename(note)
        kept_files.add(name)
        (dest_dir / name).write_text(render_note_markdown(note, image_href=image_href), encoding="utf-8")
        written += 1

        for url in note.images:
            src = media_root(_MEDIA_ROOT) / str(note.id) / Path(url).name
            image_name = f"{note.id}-{Path(url).name}"
            kept_images.add(image_name)
            if not src.exists():
                skipped += 1
                continue
            shutil.copyfile(src, images_dir / image_name)

    (dest_dir / "index.md").write_text(render_index_markdown(notes), encoding="utf-8")

    if prune:
        for f in dest_dir.glob("*.md"):
            if f.name not in kept_files:
                f.unlink()
        for f in images_dir.glob("*"):
            if f.name not in kept_images:
                f.unlink()

    return ExportResult(written=written, skipped=skipped, dir=str(dest_dir))
