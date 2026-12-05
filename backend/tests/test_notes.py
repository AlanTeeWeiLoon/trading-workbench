"""Notes — ticker detection and the pasted-image store."""
import base64

import pytest

from app.routers.notes import _detect_tickers
from app.services import media_store

# 1x1 transparent PNG
_PNG = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)


def test_detects_cashtags_and_symbols_but_not_jargon():
    found = _detect_tickers("Watching $mu and TSM here — EPS beat, still no IPO", None, "")
    assert "MU" in found and "TSM" in found
    # Common finance jargon must not be mistaken for a ticker.
    assert "EPS" not in found and "IPO" not in found


def test_detection_dedupes_and_caps():
    text = " ".join(f"SYM{i}" for i in range(20)) + " $NVDA $NVDA"
    found = _detect_tickers(text)
    assert len(found) <= 8
    assert found.count("NVDA") <= 1


@pytest.fixture()
def media_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(media_store, "media_root", lambda name: tmp_path / name)
    return tmp_path


def test_save_images_writes_files_and_skips_junk(media_dir):
    names = media_store.save_images("note_media", 7, [_PNG, "not-a-data-url", _PNG])
    assert names == ["0.png", "1.png"]  # the junk entry is skipped, not fatal
    folder = media_dir / "note_media" / "7"
    assert (folder / "0.png").read_bytes()[:4] == b"\x89PNG"


def test_save_images_start_index_never_overwrites(media_dir):
    first = media_store.save_images("note_media", 1, [_PNG])
    start = media_store.next_index(first)
    second = media_store.save_images("note_media", 1, [_PNG], start=start)
    assert first == ["0.png"] and second == ["1.png"]
    folder = media_dir / "note_media" / "1"
    assert sorted(p.name for p in folder.iterdir()) == ["0.png", "1.png"]


def test_oversized_image_is_rejected(media_dir):
    huge = "data:image/png;base64," + base64.b64encode(b"x" * 9_000_000).decode()
    assert media_store.save_images("note_media", 2, [huge]) == []


def test_drop_images_removes_the_folder(media_dir):
    media_store.save_images("note_media", 3, [_PNG])
    folder = media_dir / "note_media" / "3"
    assert folder.exists()
    media_store.drop_images("note_media", 3)
    assert not folder.exists()
