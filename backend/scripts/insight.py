"""Insight pipeline helper — collapses the whole daily summarize routine into
three commands, so the assistant's context holds the transcript and nothing else.

    python scripts/insight.py status
    python scripts/insight.py fetch nova          # or: ridge | <video_id> | <url>
    python scripts/insight.py post note.json
    python scripts/insight.py newsletter note.json   # monthly portfolio-letter sources
    python scripts/insight.py mail briefs.json       # Mail Digest — batch of Gmail entries

Why this exists: summarizing a video used to cost ~15 tool calls of pure
plumbing (channel listing, caption attempt, 429 retries, audio download, ffmpeg,
a bespoke POST script with the summary pasted inside it) and every one of those
outputs landed in the assistant's context. All of that is mechanical and none of
it needs a language model, so it lives here. `fetch` prints one thing: a
compressed transcript. `post` reads the transcript from cache, so it is never
written into context a second time.

No moomoo import, no trading API — this only talks to YouTube and to the app's
own HTTP API on localhost.
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import shutil
import subprocess
import sys
import types
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

# yt-dlp's %(upload_date)s is a UTC date only, so a video uploaded late evening
# US time (= early next-day in Asia) reads a day behind the viewer's calendar —
# Nova in particular always looked "yesterday". Convert the precise upload
# %(timestamp)s to the local day instead. Fixed +8 (Singapore, no DST).
_LOCAL_TZ = timezone(timedelta(hours=8))

BACKEND_DIR = Path(__file__).resolve().parents[1]
CACHE_DIR = BACKEND_DIR / "data" / "transcripts"
API = os.environ.get("INSIGHT_API", "http://localhost:8000/api")

# Channel shorthand → (display name, channel URL, listing tab). Mirrors
# services/video_watch.py and the frontend CHANNELS map. The tab is the channel
# page yt-dlp lists for "latest": "videos" for normal uploaders, "streams" for a
# channel that publishes recorded live streams; "streams,videos" checks both and
# takes the newer (Atlas Markets posts public uploads beside its live replays).
CHANNELS = {
    "nova": ("Nova Markets", "https://www.youtube.com/@NovaMarkets", "videos"),
    "ridge": ("Ridge Markets", "https://www.youtube.com/@RidgeMarkets", "videos"),
    "courseauthor": ("Course Author", "https://www.youtube.com/@course-author", "videos"),
    "atlas": ("Atlas Markets", "https://www.youtube.com/@atlas-markets", "streams,videos"),
    "sunrise": ("Sunrise Finance", "https://www.youtube.com/@SunriseFinance", "videos"),
    "harbor": ("Harbor Stocks", "https://www.youtube.com/@harbor-stocks", "videos"),
    "lumen": ("Lumen Money", "https://www.youtube.com/@lumen-money", "videos"),
    "talkinv": ("Talk Invest", "https://www.youtube.com/@talk-invest", "videos"),
    # Not a daily wrap: stock deep-dives, top lists, his own portfolio, money
    # knowledge; also live replays on /streams (fetch those by id).
    "nick": ("Cafe Stocks", "https://www.youtube.com/@cafe-stocks", "videos"),
    # Educational-only source (Chinese TA course) — used by /lesson, not /daily.
    "mentor": ("Mentor Academy", "https://www.youtube.com/@mentor-academy", "videos"),
}
GATED = {"subscriber_only", "needs_auth", "premium_only", "private"}
# Not a finished public replay yet: a scheduled premiere, a stream still on air,
# or one YouTube is still processing. These have no complete captions/audio, so
# summarizing them yields junk (empty title, no published date) that then sits
# forever "unsummarized" — the Atlas /streams failure mode. Only was_live /
# not_live (a completed upload) is safe to take.
LIVE_SKIP = {"is_upcoming", "is_live", "post_live"}
# Streams with no talk to summarize: Atlas's 24-hour "战情滚动播报" is a price
# ticker over background music (2026-11-05: speech-to-text found no speech in a
# whole replay, and an on-air one downloaded for hours). Never pick them as
# "latest", and refuse them by id.
SKIP_TITLES = re.compile(r"战情滚动播报")

# yt-dlp lives in the system Python's user-site, not necessarily this venv.
YTDLP_PY = os.environ.get("YTDLP_PYTHON", sys.executable)
# …and so does faster-whisper. Defaults to the same interpreter as yt-dlp.
STT_PY = os.environ.get("STT_PYTHON", YTDLP_PY)


def _run(cmd: list[str], timeout: int = 300) -> subprocess.CompletedProcess:
    """Run quietly — stdout captured, stderr swallowed. yt-dlp's progress bars
    and warnings are noise we deliberately keep out of the caller's context."""
    # PYTHONIOENCODING: without it the child writes titles in the console's
    # ANSI codepage and every CJK character comes back stripped.
    return subprocess.run(
        cmd, capture_output=True, text=True, timeout=timeout,
        encoding="utf-8", errors="replace",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )


# YouTube's player JS challenge (n / sig) must be solved or every media URL
# 403s / trips the "confirm you're not a bot" wall. yt-dlp only enables deno
# by default; this machine has node, so opt it in (2026-10).
_JS_RUNTIME = ["--js-runtimes", "node"] if shutil.which("node") else []


# Exported YouTube login cookies (Netscape cookies.txt, git-ignored under data/).
# Used ONLY as a fallback when YouTube answers "Sign in to confirm you're not a
# bot" (an IP rate-limit) — normal fetches stay anonymous. Chrome's own cookie
# store can't be read directly (locked while open, app-bound encrypted on
# Windows), so the file is exported once with a cookies.txt browser extension.
YT_COOKIES = Path(os.environ.get("YT_COOKIES", BACKEND_DIR / "data" / "youtube_cookies.txt"))


# ---- heartbeat for the app's Activity panel ---------------------------------
# A fetch can run for an hour (download + speech-to-text of a long live replay)
# with nothing visible. While it runs, a small JSON file in data/.activity/ says
# what stage it's in and how far along; the backend shows it in the header's
# Activity panel and removes the file once this process has gone.
ACTIVITY_DIR = BACKEND_DIR / "data" / ".activity"
# The speech-to-text step (possibly in another interpreter) reports its position
# here: {"done": seconds transcribed, "total": seconds of audio}.
_STT_PROGRESS_ENV = "INSIGHT_STT_PROGRESS"


class _Beat:
    def __init__(self, label: str, detail: str | None = None):
        import threading
        import time

        self._time = time
        self.path = ACTIVITY_DIR / f"script-{os.getpid()}.json"
        self.stt_file = ACTIVITY_DIR / f"script-{os.getpid()}.stt"
        now = time.time()
        self.d = {"pid": os.getpid(), "label": label, "detail": detail, "stage": "starting",
                  "started_at": now, "updated_at": now, "temp_files": []}
        self.video_id: str | None = None
        self._stop = threading.Event()
        try:
            ACTIVITY_DIR.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass
        self._write()
        threading.Thread(target=self._run, daemon=True).start()

    def stage(self, stage: str, note: str | None = None) -> None:
        self.d.update(stage=stage, note=note, done=None, total=None, unit=None)
        self._write()

    def _measure(self) -> None:
        st = self.d.get("stage")
        if st in ("downloading", "converting") and self.video_id:
            size = sum(
                f.stat().st_size for f in CACHE_DIR.glob(f"{self.video_id}*")
                if f.suffix not in (".txt",) and f.is_file()
            )
            self.d.update(done=round(size / 1048576, 1), total=None, unit="MB")
        elif st == "transcribing":
            try:
                p = json.loads(self.stt_file.read_text(encoding="utf-8"))
                self.d.update(done=round(p["done"] / 60, 1), total=round(p["total"] / 60, 1), unit="min")
            except (OSError, ValueError, KeyError):
                pass

    def _write(self) -> None:
        self.d["updated_at"] = self._time.time()
        try:
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.d, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self.path)
        except OSError:
            pass  # the panel is a nicety; never fail a fetch over it

    def _run(self) -> None:
        while not self._stop.wait(3):
            self._measure()
            self._write()

    def close(self) -> None:
        self._stop.set()
        for p in (self.path, self.stt_file, self.path.with_suffix(".tmp")):
            try:
                p.unlink(missing_ok=True)
            except OSError:
                pass


_BEAT: _Beat | None = None


def _stage(stage: str, note: str | None = None) -> None:
    if _BEAT:
        _BEAT.stage(stage, note)


def _ytdlp(*args: str, timeout: int = 300) -> subprocess.CompletedProcess:
    base = [YTDLP_PY, "-m", "yt_dlp", "--no-warnings", *_JS_RUNTIME]
    # yt-dlp needs ffmpeg for some downloads (a live replay's DASH fragments)
    # and only looks on PATH, where there is none here: hand it ours.
    ff = _find_ffmpeg()
    if ff:
        base += ["--ffmpeg-location", ff]
    r = _run([*base, *args], timeout=timeout)
    blocked = r.returncode != 0 and "confirm you" in f"{r.stdout}{r.stderr}"
    if blocked and YT_COOKIES.exists():
        print("YouTube bot check — retrying with the saved login cookies", file=sys.stderr)
        r = _run([*base, "--cookies", str(YT_COOKIES), *args], timeout=timeout)
    return r


# ---------------------------------------------------------------- transcript


def _find_ffmpeg() -> str | None:
    """Any ffmpeg will do — we only need it to decode m4a → PCM.

    faster-whisper would normally decode via PyAV, but PyAV's DLL is blocked by
    this machine's Application Control policy, so we shell out instead."""
    env = os.environ.get("FFMPEG_BIN")
    if env and Path(env).exists():
        return env
    from shutil import which

    found = which("ffmpeg")
    if found:
        return found
    # Bundled with other apps — LegionSpace ships a usable build.
    for base in (Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Lenovo",):
        if base.exists():
            for p in base.rglob("ffmpeg.exe"):
                return str(p)
    return None


def _stub_av() -> None:
    """Satisfy `import av` without loading its blocked DLL. We never call into
    it — audio is decoded to PCM by ffmpeg and handed to whisper as an array."""

    class _Any(types.ModuleType):
        def __getattr__(self, name):
            sub = _Any(f"{self.__name__}.{name}")
            sys.modules[sub.__name__] = sub
            return sub

    for name in ("av", "av.audio", "av.audio.resampler", "av.error", "av.container"):
        sys.modules.setdefault(name, _Any(name))


# Spoken language of the video being fetched: "zh" (every daily source) or
# "en" (English educators such as Course Author, via `fetch --lang en`). An env var
# so the `_stt` child re-entered under another interpreter inherits it.
_LANG_ENV = "INSIGHT_LANG"
_SUB_LANGS = {"zh": "zh-Hans-yue,zh-Hans,zh,zh-CN,yue", "en": "en,en-US,en-GB,en-orig"}


def _lang() -> str:
    v = os.environ.get(_LANG_ENV, "zh")
    return v if v in _SUB_LANGS else "zh"


def _captions(video_id: str) -> str | None:
    """Captions via the `ios` player client (the only one that exposes them
    without a PO token). Tried ONCE per bucket — YouTube's timedtext endpoint
    rate-limits hard, and retry loops burn minutes to still end up
    transcribing anyway. Some videos file their real captions under
    "subtitles" rather than "automatic captions" (no way to tell which
    without asking), so both buckets are tried before giving up."""
    def _try(flag: str) -> str | None:
        # yt-dlp inserts the language code before the extension (e.g.
        # "{id}.zh-Hans.json3"), never after a literal ".sub" — a prior
        # version of this glob looked for "{id}.sub*.json3" and could never
        # match, silently no-oping captions straight into a whisper fallback.
        for f in CACHE_DIR.glob(f"{video_id}.*.json3"):
            f.unlink()
        _ytdlp(
            "--ignore-no-formats-error", "--skip-download", flag,
            "--sub-langs", _SUB_LANGS[_lang()],
            "--sub-format", "json3",
            "--extractor-args", "youtube:player_client=ios",
            "-o", str(CACHE_DIR / f"{video_id}.%(ext)s"),
            f"https://www.youtube.com/watch?v={video_id}",
            timeout=120,
        )
        hits = sorted(CACHE_DIR.glob(f"{video_id}.*.json3"))
        if not hits:
            return None
        data = json.loads(hits[0].read_text(encoding="utf-8"))
        parts = [
            seg.get("utf8", "")
            for ev in data.get("events", [])
            for seg in (ev.get("segs") or [])
        ]
        for f in hits:
            f.unlink()
        return "".join(parts).strip() or None  # json3 segs carry their own spaces

    return _try("--write-auto-subs") or _try("--write-subs")


def _whisper(pcm: Path) -> str:
    """PCM → text, in this interpreter. Only called where faster_whisper imports."""
    _stub_av()
    import numpy as np
    from faster_whisper import WhisperModel

    audio = np.frombuffer(pcm.read_bytes(), dtype=np.int16).astype(np.float32) / 32768.0
    print(f"transcribing {len(audio) / 16000 / 60:.0f} min…", file=sys.stderr)
    model = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=4)
    segments, _ = model.transcribe(audio, language=_lang(), vad_filter=True, beam_size=1)
    total = len(audio) / 16000
    prog = os.environ.get(_STT_PROGRESS_ENV)
    out = []
    for s in segments:  # a generator: each segment is decoded as it's read
        out.append(s.text.strip())
        if prog:
            try:
                Path(prog).write_text(json.dumps({"done": s.end, "total": total}), encoding="utf-8")
            except OSError:
                pass
    return (" " if _lang() == "en" else "").join(out)


def _transcribe(video_id: str) -> str:
    """Audio → text with faster-whisper.

    Prefer the WebM/Opus audio (fmt 251) from the default client: as of 2026-08
    YouTube requires a GVS PO token for the m4a https formats (140/139) on the
    android_vr/tv clients we used to force, so that path started returning HTTP
    403 on caption-less videos (e.g. Ridge). The default client's Opus stream
    downloads without a PO token. Live-stream replays (Atlas) have no Opus
    stream at all; there 140 downloads EMPTY (2026-10-21) while the low-rate
    DASH 139 still works, so 139 is tried before plain bestaudio. ffmpeg decodes any container to PCM below, so
    the on-disk extension is irrelevant — we keep the .m4a filename."""
    m4a = CACHE_DIR / f"{video_id}.m4a"
    pcm = CACHE_DIR / f"{video_id}.pcm"
    if _BEAT:
        _BEAT.d["temp_files"] = [str(m4a), str(pcm)]
    if not pcm.exists():
        if not m4a.exists():
            _stage("downloading", "audio for speech-to-text")
            r = _ytdlp(
                "-f", "bestaudio[ext=webm]/139/bestaudio", "-o", str(m4a),
                f"https://www.youtube.com/watch?v={video_id}",
            )
            if not m4a.exists():
                raise SystemExit(f"audio download failed:\n{r.stderr[-800:]}")
        ffmpeg = _find_ffmpeg()
        if not ffmpeg:
            raise SystemExit("no ffmpeg found — set FFMPEG_BIN to an ffmpeg.exe")
        _stage("converting", "audio to 16 kHz for speech-to-text")
        _run([ffmpeg, "-v", "error", "-y", "-i", str(m4a), "-f", "s16le",
              "-acodec", "pcm_s16le", "-ac", "1", "-ar", "16000", str(pcm)])
        m4a.unlink(missing_ok=True)

    _stage("transcribing", "speech-to-text (no captions)")
    if _BEAT:
        os.environ[_STT_PROGRESS_ENV] = str(_BEAT.stt_file)  # inherited by the _stt child
    try:
        import faster_whisper  # noqa: F401

        text = _whisper(pcm)
    except ImportError:
        # faster-whisper is installed in the system Python's user-site, not the
        # backend venv (it's a 200MB+ dependency the app itself never needs).
        # Re-run just the STT step there via the hidden `_stt` subcommand.
        print(f"faster_whisper not in {sys.executable}; using {STT_PY}", file=sys.stderr)
        r = subprocess.run(
            [STT_PY, str(Path(__file__).resolve()), "_stt", str(pcm)],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=7200, env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        if r.returncode != 0:
            raise SystemExit(f"stt failed:\n{r.stderr[-1500:]}")
        text = r.stdout.strip()
    pcm.unlink(missing_ok=True)
    return text


# Sign-off / like-and-subscribe chatter carries no information but costs tokens.
_CHATTER = re.compile(
    r"(点赞|订阅|评论|转发|打赏|下期节目|咱们不见不散|谢谢大家|感谢大家|拜拜|再见)"
)


def _compress(text: str) -> str:
    """Squeeze a raw transcript without losing content.

    Whisper emits one short fragment per breath and captions emit one per line;
    both waste a lot of tokens on newlines and repeated filler. We join it into
    paragraphs, collapse immediate repeats, and drop pure sign-off lines."""
    text = re.sub(r"^\[\d+\]\s*", "", text, flags=re.MULTILINE)  # STT timestamps
    en = _lang() == "en"
    # Chinese has no word spaces (STT inserts stray ones); English needs them
    text = re.sub(r"[ \t]+", " " if en else "", text)
    units = [u for u in re.split(r"(?<=[。！？；.!?])\s*|\n" if en else r"(?<=[。！？；])|\n", text) if u and u.strip()]
    out: list[str] = []
    for u in units:
        u = u.strip()
        if not u or (out and u == out[-1]):  # ASR loops repeat a line verbatim
            continue
        if len(u) < 14 and _CHATTER.search(u):
            continue
        out.append(u)
    para, buf = [], ""
    for u in out:
        buf += (" " if en and buf else "") + u
        if len(buf) >= (400 if en else 180):
            para.append(buf)
            buf = ""
    if buf:
        para.append(buf)
    return "\n".join(para)


def _resolve(target: str) -> tuple[str, str, str | None, str | None]:
    """target → (video_id, title, published, channel). Accepts a channel
    shorthand (newest public upload), a bare video id, or a watch URL."""
    if target in CHANNELS:
        channel, url, tabs = CHANNELS[target]
        found = [x for x in (_latest_on_tab(channel, url, t) for t in tabs.split(",")) if x]
        if not found:
            raise SystemExit(f"no public finished upload found for {target}")
        # newest published wins; on a tie (or no date) the first tab listed
        return max(enumerate(found), key=lambda e: (e[1][2] or "", -e[0]))[1]

    vid, title, pub, channel, _avail, _live = _resolve_video(target)
    # A bare id gets the same live check as the channel listing: downloading a
    # stream that is still on air never finishes (2026-11-05: a Atlas live grew a
    # 280 MB .part for 4 hours with three agents waiting on it).
    if _live and _live.lower() in LIVE_SKIP:
        raise SystemExit(f"{vid} is {_live} (not a finished replay yet) - fetch it after the stream ends")
    if title and SKIP_TITLES.search(title):
        raise SystemExit(f"{vid} is a music-only ticker stream ({title[:40]}) - nothing to transcribe")
    return vid, title, pub, channel


def _latest_on_tab(channel: str, url: str, tab: str) -> tuple[str, str, str | None, str | None] | None:
    """The newest public, finished upload on one channel tab, or None."""
    r = _ytdlp(
        # 12, not 6: a live-stream channel interleaves many members-only
        # streams, so the newest PUBLIC replay can sit several rows down.
        "--flat-playlist", "--playlist-end", "12",
        "--extractor-args", "youtube:player_client=ios",
        "--print", "%(id)s\t%(title)s\t%(upload_date)s\t%(availability)s",
        f"{url}/{tab}", timeout=120,
    )
    for line in (r.stdout or "").strip().splitlines():
        p = (line.split("\t") + ["", "", ""])[:4]
        if not p[0] or p[3].strip().lower() in GATED or SKIP_TITLES.search(p[1]):
            continue
        # The flat listing's availability/live fields are UNRELIABLE for
        # members / upcoming / live rows (a scheduled members stream can list
        # as NA and slip past GATED). So fully re-resolve the chosen id — that
        # gives a real published date AND the true availability + live status
        # — and skip it if it turns out gated or not-yet-a-replay, falling
        # through to the next row instead of returning junk.
        vid, title, pub, _, avail, live = _resolve_video(p[0])
        if avail and avail.lower() in GATED:
            continue
        if live and live.lower() in LIVE_SKIP:
            continue
        return vid, title or p[1], pub, channel
    return None


def _resolve_video(
    target: str,
) -> tuple[str, str, str | None, str | None, str | None, str | None]:
    """Resolve ONE video (id or watch URL) fully →
    (video_id, title, published, channel, availability, live_status).
    Availability + live_status let the caller reject a members-only, private,
    upcoming, or still-live video that a flat listing mislabelled as public."""
    m = re.search(r"(?:v=|youtu\.be/)([\w-]{11})", target)
    vid = m.group(1) if m else target
    r = _ytdlp(
        # --ignore-no-formats-error: the ios client often exposes only image
        # formats, which otherwise aborts before --print runs.
        "--skip-download", "--ignore-no-formats-error",
        "--extractor-args", "youtube:player_client=ios",
        "--print",
        "%(id)s\t%(title)s\t%(upload_date)s\t%(channel)s\t%(timestamp)s"
        "\t%(availability)s\t%(live_status)s\t%(duration)s",
        f"https://www.youtube.com/watch?v={vid}", timeout=120,
    )
    p = ((r.stdout or "").strip().splitlines() or [""])[0].split("\t")
    p += [""] * (8 - len(p))
    ts, d = p[4].strip(), p[2]
    if ts.isdigit():  # precise upload instant → local (viewer's) calendar day
        pub = datetime.fromtimestamp(int(ts), _LOCAL_TZ).strftime("%Y-%m-%d")
    elif len(d) == 8 and d.isdigit():  # fallback: UTC date-only from yt-dlp
        pub = f"{d[:4]}-{d[4:6]}-{d[6:]}"
    else:
        pub = None
    norm = lambda s: (s.strip() or None) if s and s.strip().upper() != "NA" else None
    live = norm(p[6])
    # YouTube keeps an ended stream on "post_live" for hours while it finishes
    # processing, though the replay already plays in full (Atlas G47NCXs3o94,
    # 2026-11-10: public, 2021 s, post_live all day). A stream still on air has
    # no duration yet, so a known length means it ended: take it as a replay.
    dur = norm(p[7])
    if live and live.lower() == "post_live" and dur and dur.replace(".", "", 1).isdigit() and float(dur) > 0:
        live = "was_live"
    return vid, p[1] or vid, pub, p[3] or None, norm(p[5]), live


# ------------------------------------------------------------------ commands


def _api(path: str, body: dict | None = None, method: str = "GET"):
    req = urllib.request.Request(
        f"{API}{path}",
        data=json.dumps(body, ensure_ascii=False).encode("utf-8") if body else None,
        headers={"Content-Type": "application/json"} if body else {},
        method=method,
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        raw = resp.read().decode("utf-8")
    return json.loads(raw) if raw else None


def cmd_status(args) -> None:
    """One call that answers 'what still needs a summary?'.

    With no ids it lists notes already FETCHED but not yet summarized — it does
    not look at the channels, so a brand-new upload never shows here. Pass the
    video ids you found on the channel to check each one: NEW (never fetched),
    PENDING (fetched, no summary), DONE (on Insight) or LESSON (in Learn)."""
    ids = getattr(args, "ids", None) or []
    if ids:
        notes = {n["video_id"]: n for n in _api("/video_notes") or []}
        lessons = {l["video_id"] for l in _api("/lessons") or []}
        for vid in ids:
            n = notes.get(vid)
            state = (
                "LESSON" if vid in lessons
                else "NEW" if n is None
                else "DONE" if (n.get("summary") or "").strip()
                else "PENDING"
            )
            print(f"{vid}  {state}")
        return
    todo = []
    for note in _api("/video_notes") or []:
        if not (note.get("summary") or "").strip():
            todo.append(
                f"  video  {note['video_id']}  {note.get('channel')}  "
                f"{note.get('published') or '?'}  {note.get('title', '')[:50]}"
            )
    for note in _api("/discord_notes") or []:
        if not (note.get("summary") or "").strip():
            todo.append(f"  discord id={note['id']}  {note.get('note_date')}")
    print("\n".join(todo) if todo else "nothing pending")


def cmd_routine_done(args) -> None:
    """Stamp today's /daily run, so the Daily Review's routine task clears even
    when a channel posted nothing new (it was checked; there was nothing)."""
    from datetime import date

    today = date.today().isoformat()  # local date, like the tasks' own day
    _api("/settings/daily_routine_ran", {"value": today}, method="PUT")
    print(f"ok routine done {today}")


def cmd_fetch(args) -> None:
    global _BEAT
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    label = CHANNELS[args.target][0] if args.target in CHANNELS else None
    _BEAT = _Beat("Video Transcript", label or args.target)
    try:
        _stage("looking up", "finding the video")
        vid, title, published, channel = _resolve(args.target)
        _BEAT.video_id = vid
        _BEAT.d["detail"] = " · ".join(x for x in (channel, title) if x) or vid
        if args.lang:
            os.environ[_LANG_ENV] = args.lang
        cached = CACHE_DIR / f"{vid}.txt"
        if cached.exists() and not args.refresh:
            text = cached.read_text(encoding="utf-8")
        else:
            _stage("captions", "trying YouTube captions first")
            text = _captions(vid) or _transcribe(vid)
            text = _compress(text)
            cached.write_text(text, encoding="utf-8")
    finally:
        _BEAT.close()
    meta = {"video_id": vid, "title": title, "published": published, "channel": channel}
    print(json.dumps(meta, ensure_ascii=False))
    print(text)


def cmd_post(args) -> None:
    """Upsert a video note. The JSON file carries only summary + plans; the
    transcript comes from the cache so it is never retyped."""
    note = json.loads(Path(args.file).read_text(encoding="utf-8"))
    vid = note["video_id"]
    cached = CACHE_DIR / f"{vid}.txt"
    note.setdefault("url", f"https://www.youtube.com/watch?v={vid}")
    note.setdefault("source", "youtube")
    note.setdefault(
        "transcript", cached.read_text(encoding="utf-8") if cached.exists() else ""
    )
    note.setdefault("plans", [])
    if not getattr(args, "allow_tickers", False):
        sys.path.insert(0, str(BACKEND_DIR))
        from app.services.ticker_check import check_note

        bad = check_note(note.get("summary") or "", note["plans"])
        if bad:
            print("NOT POSTED — ticker problems (see ticker_check.py):")
            for line in bad:
                print("  " + line)
            print("Fix each one: look up which company the host means and use its real ticker,")
            print("or name the company WITHOUT a ticker chip when you can't tell. Never publish a guess.")
            print("Only if a flag is a false positive, re-run with --allow-tickers.")
            sys.exit(2)
    far = [] if getattr(args, "force", False) else _far_levels(note["plans"])
    if far:
        print("NOT POSTED — these plans' price levels are nowhere near the stock's last close.")
        print("That usually means the WRONG TICKER (a misheard name: 假股文 = 甲骨文 = ORCL, not CRWV)")
        print("or a dropped/extra digit. Re-check each against the transcript:")
        for line in far:
            print("  " + line)
        print("If every one is genuinely right (an index quoted in points, an old split price), re-run with --force.")
        sys.exit(2)
    _api("/video_notes", note, "POST")
    print(f"ok {vid}")


# A number glued to one of these is a multiple, a count or a period — not a price.
_NOT_PRICE = re.compile(
    r"\d+/\d+"  # a date (9/11)
    r"|(?:PE|周线|日线|月线|RSI|MA|EMA)\s*\d+(?:\.\d+)?"  # an indicator setting / multiple (周线12, PE 16)
    r"|\d+(?:\.\d+)?\s*(?:倍|日|天|周|月|年|股|%|万|亿|小时|x|X|期|位|次|号|均线|线)"
)
# Index ETFs are often quoted in index points (QQQ 26,000 = Nasdaq-100).
_INDEX_QUOTED = {"US.SPY", "US.QQQ", "US.DIA", "US.IWM", "US.SOXX", "US.SMH", "US.GLD", "US.SLV", "US.USO"}


def _far_levels(plans: list, limit: float = 0.5) -> list[str]:
    """Plans whose every stated price is more than `limit` away from the latest
    cached daily close — the signature of a wrong ticker (Lumen 2026-10-15 said
    假股文 = Oracle and it was published as CRWV: levels 115-135 vs CRWV ~65).
    Read-only SQLite, no moomoo; a code with no cached bars is skipped."""
    import sqlite3

    db = BACKEND_DIR / "data" / "cache.db"
    if not db.exists():
        return []
    out = []
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        for p in plans:
            code = (p.get("code") or "").strip() if isinstance(p, dict) else ""
            if not code or code in _INDEX_QUOTED:
                continue
            text = " ".join(str(p.get(f) or "") for f in ("entry", "stop", "support", "resistance"))
            text = _NOT_PRICE.sub(" ", text)
            nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", text.replace(",", "")) if float(x) >= 1]
            if not nums:
                continue
            row = con.execute(
                "SELECT close FROM candles WHERE code=? AND period='K_DAY' ORDER BY time_key DESC LIMIT 1", (code,)
            ).fetchone()
            if not row or not row[0]:
                continue
            close = float(row[0])
            if min(abs(n / close - 1) for n in nums) > limit:
                out.append(f"{code} ({p.get('name') or ''}): levels {', '.join(f'{n:g}' for n in nums[:5])} vs last close {close:,.2f}")
    finally:
        con.close()
    return out


def cmd_newsletter(args) -> None:
    """Upsert a monthly newsletter note (e.g. the course author's QMI Newsletter) from a
    JSON file the assistant wrote after reading the user-provided PDF. Upserts
    by (source, period) — re-posting the same month refreshes it."""
    note = json.loads(Path(args.file).read_text(encoding="utf-8"))
    note.setdefault("source", "Course Author QMI")
    note.setdefault("positions", [])
    note.setdefault("watchlist", [])
    _api("/newsletters", note, "POST")
    print(f"ok {note['source']} {note['period']}")


def cmd_lesson(args) -> None:
    """Upsert an educational LESSON (e.g. Course Author) from a JSON file the
    assistant wrote after reading the transcript. The file carries the metadata
    + structured `content`; the transcript is pulled from the cache so it is
    never retyped. Upserts by video_id."""
    note = json.loads(Path(args.file).read_text(encoding="utf-8"))
    vid = note["video_id"]
    cached = CACHE_DIR / f"{vid}.txt"
    note.setdefault("url", f"https://www.youtube.com/watch?v={vid}")
    note.setdefault("channel", "courseauthor")
    note.setdefault("source", "Course Author")
    note.setdefault(
        "transcript", cached.read_text(encoding="utf-8") if cached.exists() else ""
    )
    note.setdefault("content", {})
    _api("/lessons", note, "POST")
    print(f"ok lesson {vid}")


def cmd_mail(args) -> None:
    """Upsert a batch of Mail Digest entries from a JSON array the assistant
    wrote after reading & classifying Gmail threads. Upserts by
    gmail_thread_id — re-posting the same thread refreshes it."""
    briefs = json.loads(Path(args.file).read_text(encoding="utf-8"))
    for brief in briefs:
        brief.setdefault("tickers", [])
        _api("/mail_briefs", brief, "POST")
    print(f"ok {len(briefs)} mail briefs")


def cmd_discord(args) -> None:
    """Print one Discord note's raw text, or PATCH a summary onto it."""
    if args.summary_file:
        body = json.loads(Path(args.summary_file).read_text(encoding="utf-8"))
        _api(f"/discord_notes/{args.id}", body, "PATCH")
        print(f"ok {args.id}")
        return
    for note in _api("/discord_notes") or []:
        if note["id"] == args.id:
            print(f"# {note.get('note_date')} · {note.get('channel_label') or '?'}")
            imgs = note.get("images") or []
            if imgs:
                print(f"# images: {', '.join(imgs)}")
            print(note.get("raw_text") or "")
            return
    raise SystemExit(f"no discord note id={args.id}")


_VALUATION_FILE = BACKEND_DIR / "data" / "valuation" / "valuesource_export.txt"


def cmd_valuation(args) -> None:
    """Import the course author's ValueSource fair-value export (the whole S&P 500) and
    replace the valuation table. Defaults to the standing file at
    backend/data/valuation/valuesource_export.txt — so the weekly refresh is
    'save the new export over that file, then run this with no argument'."""
    path = Path(args.file) if args.file else _VALUATION_FILE
    if not path.exists():
        raise SystemExit(f"no valuation file at {path}")
    payload = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(payload, dict):  # tolerate a bare object instead of a 1-list
        payload = [payload]
    res = _api("/valuation/import", {"payload": payload}, "POST") or {}
    print(f"ok imported {res.get('imported', '?')} stocks · refreshed {res.get('imported_at', '')[:10]}")


_SINGLE_FILE = BACKEND_DIR / "data" / "valuation" / "singlestock.txt"


def cmd_valuation_single(args) -> None:
    """Import the single-stock fair values: the raw ValueSource responses the
    user appends to data/valuation/singlestock.txt. The file is de-duplicated
    in place (newest per symbol; the previous copy kept as .bak) and the table
    replaced from it."""
    # HAR fallback: any .har saved into data/valuation/har/ (a ValueSource
    # stock page, DevTools → Network → Save all as HAR) is read and deleted.
    har_dir = _SINGLE_FILE.parent / "har"
    for har in sorted(har_dir.glob("*.har")) if har_dir.exists() else []:
        items = []
        for e in json.loads(har.read_text(encoding="utf-8")).get("log", {}).get("entries", []):
            url = e.get("request", {}).get("url", "")
            c = e.get("response", {}).get("content") or {}
            t = c.get("text") or ""
            if "api.valuesource.com" not in url or not t:
                continue
            if c.get("encoding") == "base64":
                import base64
                t = base64.b64decode(t).decode("utf-8", "replace")
            try:
                items.append({"url": url, "body": json.loads(t)})
            except ValueError:
                continue
        res = _api("/valuation/singles/capture", {"items": items}, "POST") or {}
        print(f"ok {har.name}: {res.get('kept', 0)} responses for {', '.join(res.get('symbols') or []) or '-'}")
        if res.get("kept"):
            har.unlink()
    path = Path(args.file) if args.file else _SINGLE_FILE
    if not path.exists():
        raise SystemExit(f"no single-stock file at {path}")
    text = path.read_text(encoding="utf-8")
    res = _api("/valuation/singles/import", {"text": text}, "POST") or {}
    compact = res.get("compact")
    if compact and compact != text:
        path.with_suffix(".txt.bak").write_text(text, encoding="utf-8")
        path.write_text(compact, encoding="utf-8")
    syms = res.get("symbols") or []
    print(f"ok imported {res.get('imported', '?')} single-stock fair values"
          f" ({', '.join(syms[:12])}{' ...' if len(syms) > 12 else ''})"
          f" · {res.get('duplicates', 0)} duplicate(s) removed from the file")


# Social-media sources: alias -> (display name, Threads handle)
_SOCIAL = {"trendfeed": ("TrendFeed", "trendfeed")}


def _posts_from_har(path: Path) -> list[dict]:
    """Every post object in a browser HAR, shaped like threads_fetch.mjs output."""
    import base64
    import re

    har = json.loads(path.read_text(encoding="utf-8"))
    found: dict[str, dict] = {}

    def walk(o):
        if isinstance(o, list):
            for v in o:
                walk(v)
        elif isinstance(o, dict):
            if o.get("taken_at") and o.get("code") and ("caption" in o or "image_versions2" in o):
                found.setdefault(o["code"], o)
            for v in o.values():
                walk(v)

    for e in har["log"]["entries"]:
        c = e.get("response", {}).get("content", {})
        txt = c.get("text") or ""
        if c.get("encoding") == "base64":
            try:
                txt = base64.b64decode(txt).decode("utf-8", "replace")
            except ValueError:
                continue
        if "taken_at" not in txt:
            continue
        for chunk in txt.splitlines():
            t = chunk.strip().replace("for (;;);", "", 1)
            if t.startswith("{"):
                try:
                    walk(json.loads(t))
                except ValueError:
                    pass
        for m in re.finditer(r'<script type="application/json"[^>]*>([\s\S]*?)</script>', txt):
            if "taken_at" in m.group(1):
                try:
                    walk(json.loads(m.group(1)))
                except ValueError:
                    pass

    def pick(iv):
        cs = sorted((iv or {}).get("candidates") or [], key=lambda x: -(x.get("width") or 0))
        return {"url": cs[0]["url"], "width": cs[0].get("width"), "height": cs[0].get("height")} if cs else None

    out = []
    for p in found.values():
        handle = (p.get("user") or {}).get("username") or "trendfeed"
        media = p.get("carousel_media") or [p]
        out.append({
            "code": p["code"], "taken_at": p["taken_at"],
            "text": (p.get("caption") or {}).get("text") or "",
            "alt": p.get("accessibility_caption"), "like_count": p.get("like_count"),
            "media_type": p.get("media_type"),
            "url": f"https://www.threads.com/@{handle}/post/{p['code']}",
            "images": [x for x in (pick(m.get("image_versions2")) for m in media) if x],
            "is_reply": bool((p.get("text_post_app_info") or {}).get("reply_to_author")),
            "user": handle,
        })
    return out


def cmd_social(args) -> None:
    """`social fetch <alias>`: read the public Threads profile (headless Chrome,
    logged out: ~the last day of posts), save new posts + images, then print
    every post still waiting to be read, with its image paths.
    `social classify <file>`: write the assistant's read of each post
    ([{code, category, summary, plans}])."""
    if args.action == "import-har":
        # A one-off back-fill: The owner scrolls the profile in his own logged-in
        # browser with DevTools open and saves "all as HAR with content"; every
        # post the page loaded is in there. Only the posts are read — the HAR
        # also holds his session cookies, so tell him to delete the file after.
        if not args.arg:
            raise SystemExit("social import-har <file.har> [alias]")
        posts = _posts_from_har(Path(args.arg))
        name = _SOCIAL[(args.alias or "trendfeed").lower()][0]
        res = _api("/social/import", {"source": name, "posts": posts, "har": True}, "POST") or {}
        print(f"ok {len(posts)} posts in the HAR · new {res.get('added')} · pending {res.get('pending')}"
              " · now delete the .har (it contains your login cookies)")
        return
    if args.action == "classify":
        if not args.arg:
            raise SystemExit("social classify <file.json>")
        items = json.loads(Path(args.arg).read_text(encoding="utf-8"))
        res = _api("/social/classify", {"items": items}, "POST") or {}
        print(f"ok classified {res.get('classified')} · rejected {res.get('rejected')} · calls {res.get('calls')}")
        return
    alias = (args.arg or "trendfeed").lower()
    if alias not in _SOCIAL:
        raise SystemExit(f"unknown social source {alias!r} (known: {', '.join(_SOCIAL)})")
    name, handle = _SOCIAL[alias]
    if args.action == "fetch":
        script = Path(__file__).with_name("threads_fetch.mjs")
        r = _run(["node", str(script), handle], timeout=240)
        if r.returncode != 0:
            raise SystemExit(f"threads fetch failed: {r.stderr.strip()[:300]}")
        posts = json.loads(r.stdout or "[]")
        res = _api("/social/import", {"source": name, "posts": posts}, "POST") or {}
        print(f"ok fetched {len(posts)} posts · new {res.get('added')} · pending {res.get('pending')}")
    elif args.action != "pending":
        raise SystemExit("social fetch|pending|classify")
    for p in _api(f"/social/pending?source={urllib.parse.quote(name)}") or []:
        imgs = " ".join(im["path"] for im in p["images"] if im.get("path"))
        print(json.dumps({"code": p["code"], "posted_at": p["posted_at"], "media_type": p["media_type"],
                          "text": p["text"], "alt": p["alt"], "images": imgs}, ensure_ascii=False))


def cmd_trader(args) -> None:
    """`trader import <file.json> [trader]`: log a followed trader's disclosed
    trades (Mentor's Instagram stories) — [{code, entry_price, entry_date, qty,
    stop_price, exit_date, exit_price, exit_reason, status, pnl, note}], upserted
    by ticker + entry price. The app measures each entry against his rules."""
    items = json.loads(Path(args.file).read_text(encoding="utf-8"))
    res = _api(f"/trader/{args.trader}/trades", {"trades": items}, "POST") or {}
    print(f"ok added {res.get('added')} · updated {res.get('updated')}")


def main() -> None:
    if sys.platform == "win32":
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
        sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")

    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    st = sub.add_parser("status", help="list fetched notes missing a summary, or check given video ids")
    st.add_argument("ids", nargs="*", help="video ids to check: NEW / PENDING / DONE / LESSON")
    st.set_defaults(func=cmd_status)

    rd = sub.add_parser("routine-done", help="stamp today's /daily run (clears the Daily Review routine task)")
    rd.set_defaults(func=cmd_routine_done)

    f = sub.add_parser("fetch", help="print a compressed transcript (cached)")
    f.add_argument("target", help="nova | ridge | atlas | sunrise | harbor | lumen | mentor | <video_id> | <watch url>")
    f.add_argument("--refresh", action="store_true", help="ignore the cache")
    f.add_argument("--lang", choices=["zh", "en"], help="spoken language (default zh); en for English educators like Course Author")
    f.set_defaults(func=cmd_fetch)

    p = sub.add_parser("post", help="upsert a video note from a JSON file")
    p.add_argument("file")
    p.add_argument("--force", action="store_true", help="post even if a plan's levels are far from the last close")
    p.add_argument("--allow-tickers", action="store_true", help="skip the ticker check (false positives only)")
    p.set_defaults(func=cmd_post)

    n = sub.add_parser("newsletter", help="upsert a monthly newsletter note from a JSON file")
    n.add_argument("file")
    n.set_defaults(func=cmd_newsletter)

    le = sub.add_parser("lesson", help="upsert an educational lesson from a JSON file")
    le.add_argument("file")
    le.set_defaults(func=cmd_lesson)

    m = sub.add_parser("mail", help="upsert a batch of Mail Digest entries from a JSON array")
    m.add_argument("file")
    m.set_defaults(func=cmd_mail)

    d = sub.add_parser("discord", help="print a Discord note, or PATCH its summary")
    d.add_argument("id", type=int)
    d.add_argument("--summary-file", help="JSON {\"summary\": ...} to PATCH")
    d.set_defaults(func=cmd_discord)

    va = sub.add_parser(
        "valuation", help="import the ValueSource fair-value export (default file)"
    )
    va.add_argument(
        "file",
        nargs="?",
        default=None,
        help="path to the export (default: data/valuation/valuesource_export.txt)",
    )
    va.set_defaults(func=cmd_valuation)
    vs = sub.add_parser(
        "valuation-single", help="import the single-stock fair values (data/valuation/singlestock.txt)"
    )
    vs.add_argument("file", nargs="?", help="path (default: data/valuation/singlestock.txt)")
    vs.set_defaults(func=cmd_valuation_single)

    so = sub.add_parser("social", help="TrendFeed-style social sources: fetch | pending | classify")
    so.add_argument("action", choices=["fetch", "pending", "classify", "import-har"])
    so.add_argument("arg", nargs="?", default=None, help="source alias (fetch/pending), JSON file (classify) or .har (import-har)")
    so.add_argument("alias", nargs="?", default=None, help="import-har: source alias (default trendfeed)")
    so.set_defaults(func=cmd_social)

    tr = sub.add_parser("trader", help="log a followed trader's disclosed trades (Mentor's Instagram)")
    tr.add_argument("action", choices=["import"])
    tr.add_argument("file")
    tr.add_argument("trader", nargs="?", default="mentor")
    tr.set_defaults(func=cmd_trader)

    # Internal: transcribe one PCM file and print it. Used to re-enter this
    # script under an interpreter that actually has faster-whisper.
    s = sub.add_parser("_stt")
    s.add_argument("pcm")
    s.set_defaults(func=lambda a: print(_whisper(Path(a.pcm))))

    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
