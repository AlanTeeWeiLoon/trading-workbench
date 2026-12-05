"""Activity panel registry: loops, jobs, named threads and script heartbeats."""
import json
import os
import threading
import time

import pytest

from app.services import activity as A


@pytest.fixture(autouse=True)
def _clean(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "ACTIVITY_DIR", tmp_path)
    A._loops.clear()
    A._jobs.clear()
    yield
    A._loops.clear()
    A._jobs.clear()


def _item(snap, id_):
    return next(i for i in snap["items"] if i["id"] == id_)


def test_loop_records_result_and_error():
    with A.loop("news-refresh"):
        pass
    it = _item(A.snapshot(), "loop:news-refresh")
    assert it["label"] == "Popular News Refresh" and it["state"] == "idle" and it["runs"] == 1
    with pytest.raises(ValueError):
        with A.loop("news-refresh"):
            raise ValueError("boom")
    it = _item(A.snapshot(), "loop:news-refresh")
    assert it["state"] == "error" and it["error"] == "boom" and it["runs"] == 2


def test_job_progress_and_running_count():
    with A.job("x", "Big Job", total=3) as j:
        j.step("a")
        j.step("b")
        snap = A.snapshot()
        it = _item(snap, "job:x")
        assert (it["state"], it["done"], it["total"], it["note"]) == ("running", 2, 3, "b")
        assert snap["running"] == 1
    assert _item(A.snapshot(), "job:x")["state"] == "done"


def test_named_thread_shows_with_probe():
    stop = threading.Event()
    A.probe("qmi-scan", lambda: {"done": 4, "total": 10, "note": "US.NVDA"})
    t = threading.Thread(target=stop.wait, name="qmi-scan", daemon=True)
    t.start()
    try:
        it = next(i for i in A.snapshot()["items"] if i["label"] == "QMI Scan")
        assert (it["done"], it["total"], it["note"]) == (4, 10, "US.NVDA")
    finally:
        stop.set()
        t.join()
    assert not any(i["label"] == "QMI Scan" for i in A.snapshot()["items"])


def test_prefixed_thread_carries_detail():
    stop = threading.Event()
    t = threading.Thread(target=stop.wait, name="financials-US.AAPL-quarter", daemon=True)
    t.start()
    try:
        it = next(i for i in A.snapshot()["items"] if i["label"] == "Financials")
        assert it["detail"] == "US.AAPL-quarter"
    finally:
        stop.set()
        t.join()


def test_script_heartbeat_live_stalled_and_dead(tmp_path):
    now = time.time()
    (tmp_path / "script-1.json").write_text(json.dumps(
        {"pid": os.getpid(), "label": "Video Transcript", "stage": "downloading",
         "started_at": now, "updated_at": now, "done": 12.5, "unit": "MB"}), encoding="utf-8")
    (tmp_path / "script-2.json").write_text(json.dumps(
        {"pid": os.getpid(), "label": "Old", "stage": "downloading",
         "started_at": now - 999, "updated_at": now - 999}), encoding="utf-8")
    (tmp_path / "script-3.json").write_text(json.dumps(
        {"pid": 999999999, "label": "Gone", "updated_at": now}), encoding="utf-8")
    snap = A.snapshot()
    assert _item(snap, "script-1")["state"] == "running" and _item(snap, "script-1")["done"] == 12.5
    assert _item(snap, "script-2")["state"] == "stalled" and snap["stalled"] == 1
    assert not any(i["id"] == "script-3" for i in snap["items"])
    assert not (tmp_path / "script-3.json").exists()  # dead process: card dropped
