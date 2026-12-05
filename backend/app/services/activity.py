"""What is running in the background right now (the header's Activity panel).

Three kinds of work, read together by `snapshot()`:

- **Loops**: the timed watchers started in main.py (ledger sync, news, alert
  watch ...). Each pass is wrapped in `loop(name)` and its sleep in
  `rest(name, s)`, so the panel shows running / idle, the last result and when
  the next pass is due.
- **Jobs**: one-off threads (a QMI scan, a stock's financials, an Ask). Every
  thread whose name is in JOB_LABELS shows while it is alive, with no change to
  the code that starts it; `probe()` adds progress for the ones that already
  count it (the QMI scan), and `job()` is there for new code that wants to report
  steps itself.
- **Scripts**: `scripts/insight.py` runs outside the backend (the daily video
  routine: download, convert, speech-to-text). It writes a heartbeat file to
  data/.activity/ every few seconds; a file whose process has gone is removed,
  one that stops updating shows as stalled.

Pure in-memory + a small folder; no DB, no moomoo calls, so polling it is free.
"""
from __future__ import annotations

import contextlib
import json
import os
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from ..config import DB_FILE

ACTIVITY_DIR = DB_FILE.parent / ".activity"
STALL_S = 120  # a script heartbeat older than this = stalled
KEEP_DONE_S = 15 * 60  # finished jobs stay listed this long

# Loop name (the thread name in main.py) -> label shown in the panel.
LOOP_LABELS = {
    "ledger-sync": "Orders & Positions Sync",
    "news-refresh": "Popular News Refresh",
    "video-watch": "New Video Check",
    "retention-cleanup": "Retention Cleanup",
    "source-calls": "Source Accuracy Scoring",
    "earnings-estimates": "Earnings Estimates Snapshot",
    "alert-watch": "Price Alert Watch",
    "exit-watch": "Managed Exit Watch",
    "social-fetch": "TrendFeed Fetch",
    "push": "Phone Push Notifications",
    "position-analyzer": "Position Analyzer",
    "inbox-ideas": "Watchlist Ideas",
    "demo-warm": "Demo Data",
}
# Thread-name prefix -> label for on-demand jobs (longest prefix wins).
JOB_LABELS = {
    "qmi-scan": "QMI Scan",
    "position-analyzer-": "Position Analyzer",
    "pattern-stats": "Pattern Breakout Study",
    "theme-sizes": "Theme Sizes",
    "theme-plates": "Theme Members",
    "theme-why-": "Theme Why (AI)",
    "earnings-digest": "Earnings Digest (AI)",
    "earnings-track-": "Earnings Track Record",
    "financials-": "Financials",
    "pnl-curve-": "P&L Curve",
    "cashflow-": "Cash Flow",
    "ask-": "Ask (AI)",
    "trader-recheck": "Trader Pick Recheck",
    "story-clock-": "Story Clock",
    "inbox-suggest": "Watchlist Ideas",
}

_lock = threading.Lock()
_loops: dict[str, dict] = {}
_jobs: dict[str, dict] = {}
_seen: dict[int, float] = {}  # thread ident -> first seen (start time for untracked jobs)
_probes: dict[str, Callable[[], dict | None]] = {}


def _now() -> float:
    return time.time()


def _iso(t: float | None) -> str | None:
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="seconds") if t else None


# ---------------------------------------------------------------- loops

@contextlib.contextmanager
def loop(name: str):
    """Wrap one pass of a background loop. Never swallows the error: the loop's
    own try/except still logs it; this only records it for the panel."""
    with _lock:
        st = _loops.setdefault(name, {"runs": 0})
        st.update(running=True, started_at=_now(), next_at=None)
    ok, err = True, None
    try:
        yield
    except Exception as exc:  # noqa: BLE001 - recorded, then re-raised
        ok, err = False, str(exc)[:300]
        raise
    finally:
        with _lock:
            st.update(running=False, finished_at=_now(), ok=ok, error=err, runs=st["runs"] + 1)


def loop_mark(name: str, running: bool, error: str | None = None) -> None:
    """For a loop whose pass is only sometimes real work (a fetch that's due):
    mark the start / end by hand instead of wrapping it in loop()."""
    with _lock:
        st = _loops.setdefault(name, {"runs": 0})
        if running:
            st.update(running=True, started_at=_now(), next_at=None)
        else:
            st.update(running=False, finished_at=_now(), ok=error is None,
                      error=(error or "")[:300] or None, runs=st["runs"] + 1)


def rest(name: str, seconds: float) -> None:
    """The loop's sleep, recorded so the panel can say when it runs next."""
    with _lock:
        _loops.setdefault(name, {"runs": 0}).update(next_at=_now() + seconds, every=seconds)
    time.sleep(seconds)


# ---------------------------------------------------------------- jobs

class _Job:
    def __init__(self, key: str):
        self.key = key

    def set(self, done: float | None = None, total: float | None = None, note: str | None = None) -> None:
        with _lock:
            j = _jobs.get(self.key)
            if j is not None:
                if done is not None:
                    j["done"] = done
                if total is not None:
                    j["total"] = total
                if note is not None:
                    j["note"] = note

    def step(self, note: str | None = None) -> None:
        with _lock:
            j = _jobs.get(self.key)
            if j is not None:
                j["done"] = (j.get("done") or 0) + 1
                if note is not None:
                    j["note"] = note


@contextlib.contextmanager
def job(key: str, label: str, total: float | None = None):
    """Report a job's own progress: `with job("x", "X", total=n) as j: j.step()`."""
    with _lock:
        _jobs[key] = {"label": label, "started_at": _now(), "done": 0, "total": total, "note": None,
                      "running": True}
    ok, err = True, None
    try:
        yield _Job(key)
    except Exception as exc:  # noqa: BLE001
        ok, err = False, str(exc)[:300]
        raise
    finally:
        with _lock:
            _jobs[key].update(running=False, finished_at=_now(), ok=ok, error=err)


def probe(prefix: str, fn: Callable[[], dict | None]) -> None:
    """Progress for an existing thread job: fn() -> {done, total, note} or None."""
    _probes[prefix] = fn


def _job_label(name: str) -> tuple[str, str] | None:
    best = None
    for p, label in JOB_LABELS.items():
        if (name == p or (p.endswith("-") and name.startswith(p))) and (best is None or len(p) > len(best[0])):
            best = (p, label)
    return best


# ---------------------------------------------------------------- scripts

def _alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if sys.platform == "win32":
        import ctypes

        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        k.GetExitCodeProcess(h, ctypes.byref(code))
        k.CloseHandle(h)
        return code.value == 259  # STILL_ACTIVE
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _scripts() -> list[dict]:
    out = []
    if not ACTIVITY_DIR.exists():
        return out
    for f in ACTIVITY_DIR.glob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        pid = int(d.get("pid") or 0)
        if not _alive(pid):
            f.unlink(missing_ok=True)  # the script ended (or crashed): drop its card
            continue
        age = _now() - float(d.get("updated_at") or 0)
        out.append({
            "id": f.stem,
            "kind": "script",
            "label": d.get("label") or "Script",
            "detail": d.get("detail"),
            "stage": d.get("stage"),
            "state": "stalled" if age > STALL_S else "running",
            "started_at": _iso(d.get("started_at")),
            "updated_at": _iso(d.get("updated_at")),
            "done": d.get("done"),
            "total": d.get("total"),
            "unit": d.get("unit"),
            "note": d.get("note"),
            "pid": pid,
            "stoppable": True,
        })
    return out


def stop_script(sid: str) -> bool:
    """End a script and everything it started (yt-dlp, ffmpeg, whisper) and
    delete its half-downloaded audio. The user's Stop button only."""
    f = ACTIVITY_DIR / f"{Path(sid).name}.json"
    if not f.exists():
        return False
    try:
        d = json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    pid = int(d.get("pid") or 0)
    if _alive(pid):
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True, timeout=20)
        else:
            os.kill(pid, 15)
    for p in d.get("temp_files") or []:
        for path in (Path(p), Path(str(p) + ".part")):
            if path.parent.resolve() == (DB_FILE.parent / "transcripts").resolve():
                path.unlink(missing_ok=True)
    f.unlink(missing_ok=True)
    return True


# ---------------------------------------------------------------- snapshot

def snapshot() -> dict:
    now = _now()
    items: list[dict] = []
    with _lock:
        for name, st in _loops.items():
            items.append({
                "id": f"loop:{name}",
                "kind": "loop",
                "label": LOOP_LABELS.get(name, name),
                "state": "running" if st.get("running") else ("error" if st.get("ok") is False else "idle"),
                "started_at": _iso(st.get("started_at")),
                "finished_at": _iso(st.get("finished_at")),
                "next_at": _iso(st.get("next_at")),
                "every_s": st.get("every"),
                "runs": st.get("runs", 0),
                "error": st.get("error"),
            })
        for key, j in list(_jobs.items()):
            if not j["running"] and now - j.get("finished_at", now) > KEEP_DONE_S:
                del _jobs[key]
                continue
            items.append({
                "id": f"job:{key}",
                "kind": "job",
                "label": j["label"],
                "state": "running" if j["running"] else ("done" if j.get("ok") else "error"),
                "started_at": _iso(j["started_at"]),
                "finished_at": _iso(j.get("finished_at")),
                "done": j.get("done"),
                "total": j.get("total"),
                "note": j.get("note"),
                "error": j.get("error"),
            })
    alive = set()
    for t in threading.enumerate():
        hit = _job_label(t.name or "")
        if not hit or t.ident is None:
            continue
        alive.add(t.ident)
        started = _seen.setdefault(t.ident, now)
        prefix, label = hit
        detail = t.name[len(prefix):] if prefix.endswith("-") else None
        prog = None
        if prefix in _probes:
            try:
                prog = _probes[prefix]()
            except Exception:  # noqa: BLE001 - a probe must never break the panel
                prog = None
        items.append({
            "id": f"thread:{t.ident}",
            "kind": "job",
            "label": label,
            "detail": detail or None,
            "state": "running",
            "started_at": _iso(started),
            **({k: prog.get(k) for k in ("done", "total", "note")} if prog else {}),
        })
    for ident in list(_seen):
        if ident not in alive:
            _seen.pop(ident, None)
    items += _scripts()
    running = sum(1 for i in items if i["state"] in ("running", "stalled") and i["kind"] != "loop")
    running += sum(1 for i in items if i["kind"] == "loop" and i["state"] == "running")
    return {
        "now": _iso(now),
        "running": running,
        "stalled": sum(1 for i in items if i["state"] == "stalled"),
        "items": items,
    }
