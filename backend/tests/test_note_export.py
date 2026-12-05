"""Notes export — the shared Markdown renderer and the sync-folder writer."""
import pytest

from app.schemas import NoteOut
from app.services import note_export


def _note(**kw) -> NoteOut:
    base = dict(
        id=1,
        created_at="2026-07-23T10:00:00+00:00",
        title="NVDA bounce levels",
        body="Watching the 50EMA reclaim.",
        quote="price snapped back above the 50 EMA",
        source_label="Insight · Nova Markets",
        tickers=["NVDA"],
        images=[],
        color="default",
        pinned=False,
    )
    base.update(kw)
    return NoteOut(**base)


def test_render_note_markdown_includes_source_as_text_not_a_link():
    note = _note()
    out = note_export.render_note_markdown(note, image_href=lambda n, u: u)
    assert "# NVDA bounce levels" in out
    assert "`NVDA`" in out
    assert "> price snapped back above the 50 EMA" in out
    # localhost source hrefs never resolve off this PC — plain text, no <a>/markdown link.
    assert "[" not in out.split("> —")[1].split("\n")[0]
    assert "Insight · Nova Markets" in out


def test_render_note_markdown_uses_image_href_callback():
    note = _note(images=["/api/note_media/1/0.png"])
    out = note_export.render_note_markdown(note, image_href=lambda n, u: f"cid:note{n.id}-0")
    assert "![](cid:note1-0)" in out


def test_note_filename_is_deterministic_and_padded():
    assert note_export.note_filename(_note(id=7)) == "0007-nvda-bounce-levels.md"
    # No title -> falls back to the quote, never crashes on an empty slug.
    untitled = note_export.note_filename(_note(id=2, title=None, quote="just a note"))
    assert untitled == "0002-just-a-note.md"


@pytest.fixture()
def media_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(note_export, "media_root", lambda name: tmp_path / name)
    return tmp_path


def _write_source_image(media_dir, note_id, name="0.png"):
    folder = media_dir / "note_media" / str(note_id)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(b"\x89PNG\r\n")


def test_export_writes_index_and_per_note_files(tmp_path, media_dir):
    notes = [_note(id=1), _note(id=2, title="second", quote=None, images=[])]
    dest = tmp_path / "export"
    result = note_export.export_notes(notes, dest)
    assert result.written == 2
    assert (dest / "index.md").exists()
    assert (dest / "0001-nvda-bounce-levels.md").exists()
    assert (dest / "0002-second.md").exists()


def test_export_copies_images_and_counts_missing_as_skipped(tmp_path, media_dir):
    _write_source_image(media_dir, 1)
    notes = [_note(id=1, images=["/api/note_media/1/0.png", "/api/note_media/1/missing.png"])]
    dest = tmp_path / "export"
    result = note_export.export_notes(notes, dest)
    assert result.written == 1
    assert result.skipped == 1
    assert (dest / "images" / "1-0.png").read_bytes() == b"\x89PNG\r\n"
    assert not (dest / "images" / "1-missing.png").exists()


def test_export_is_deterministic_reexport_does_not_duplicate(tmp_path, media_dir):
    notes = [_note(id=1)]
    dest = tmp_path / "export"
    note_export.export_notes(notes, dest)
    note_export.export_notes(notes, dest)
    md_files = [f for f in dest.iterdir() if f.suffix == ".md"]
    assert len(md_files) == 2  # index.md + the one note, still — no "(2)" duplicate


def test_export_without_prune_keeps_stale_files(tmp_path, media_dir):
    dest = tmp_path / "export"
    note_export.export_notes([_note(id=1), _note(id=2, title="second", quote=None)], dest)
    # note 2 deleted in the app; a plain re-export must not touch its file.
    note_export.export_notes([_note(id=1)], dest)
    assert (dest / "0002-second.md").exists()


def test_export_with_prune_removes_stale_files_and_orphan_images(tmp_path, media_dir):
    _write_source_image(media_dir, 2)
    dest = tmp_path / "export"
    note_export.export_notes(
        [_note(id=1), _note(id=2, title="second", quote=None, images=["/api/note_media/2/0.png"])],
        dest,
    )
    note_export.export_notes([_note(id=1)], dest, prune=True)
    assert not (dest / "0002-second.md").exists()
    assert not (dest / "images" / "2-0.png").exists()
