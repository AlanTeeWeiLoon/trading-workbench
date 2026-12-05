"""The YouTube watcher's gate filter.

The watcher only ever inserts a stub for a video the assistant could actually
summarize. `availability` catches a members-only upload that has already
happened, but a SCHEDULED members live reports "NA" — those became stubs that
could never be cleared, so the title is checked as well.
"""
import types

from app.services import video_watch
from app.services.video_watch import _GATED, _GATED_TITLE, _LIVE_SKIP, _latest

# Real titles seen on the followed channels.
MEMBERS_LIVE = "每周二至周五纽约时间上午 10:00-11:30，[金股狙击手]会员直播！期权闪电战 ＋ 重点标的"
PUBLIC_REPLAY = "特斯拉喇叭口首日打开我照追，油价破90美债收益率逼4.77%科技股怎么守【Atlas Markets】"
PUBLIC_STAR = "英伟达涨8.7%黄仁勋给出70%增长预期 AI行情未完｜今日之星特斯拉【Atlas Markets】"


def test_members_live_title_is_gated():
    assert _GATED_TITLE.search(MEMBERS_LIVE)


def test_named_member_show_tiers_are_gated():
    """Atlas's paywalled show names (confirmed members-only via yt-dlp) must be
    gated even when the title omits the literal '会员直播' and YouTube reports
    availability 'NA' (a scheduled member live)."""
    for t in (
        "[金股狙击手]实战带盘",
        "财富掌门人 盘后精要",
        "存股退休 组合更新",
        "炒股养家 selection",
        "期权闪电战 ＋ 重仓突击战",
    ):
        assert _GATED_TITLE.search(t), t


def test_english_members_only_is_gated():
    assert _GATED_TITLE.search("Members-only livestream: Q&A")
    assert _GATED_TITLE.search("MEMBER EXCLUSIVE session")


def test_public_videos_are_not_gated():
    """The guard must be narrow — a public daily wrap is the whole point of the
    watcher, and a false positive silently stops new videos being detected."""
    for t in (PUBLIC_REPLAY, PUBLIC_STAR, "英伟达财报超预期AI需求未降温 美光首选受益"):
        assert not _GATED_TITLE.search(t), t


def test_availability_gate_still_covers_the_marked_ones():
    assert "subscriber_only" in _GATED
    assert "na" not in _GATED  # 'NA' means unknown, not gated


def test_live_skip_mirrors_insight():
    # The watcher and insight.py must reject the same not-yet-a-replay states.
    assert _LIVE_SKIP == {"is_upcoming", "is_live", "post_live"}


def _flat(rows):
    """Fake yt-dlp --flat-playlist stdout: one 'id\\ttitle\\tdate\\tavail' per row."""
    out = "\n".join("\t".join(r) for r in rows)
    return types.SimpleNamespace(stdout=out, returncode=0)


def test_latest_reresolves_and_skips_scheduled_members_live(monkeypatch):
    """A scheduled members / upcoming live flat-lists as availability 'NA' with a
    bare title (the K3pxvb7THGo failure mode). _latest must re-resolve it, see the
    true state, skip it, and fall through to the next row's finished replay."""
    monkeypatch.setattr(
        video_watch.subprocess, "run",
        lambda *a, **k: _flat([
            ("SCHED_LIVE00", " 20:30 []", "", "NA"),           # upcoming — must skip
            ("REALREPLAY0", "今日之星【Atlas Markets】", "20260908", "NA"),  # public replay
        ]),
    )
    # First id probes as an upcoming live; the second as a finished upload.
    probes = {
        "SCHED_LIVE00": (None, "is_upcoming", True),
        "REALREPLAY0": (None, "was_live", True),
    }
    monkeypatch.setattr(video_watch, "_probe", lambda vid: probes[vid])

    got = _latest("https://youtube.com/@atlas-markets", "streams")
    assert got is not None and got["id"] == "REALREPLAY0"


def test_latest_skips_when_reresolve_errors(monkeypatch):
    """A members-only video errors out on its own page (ok=False) — treat that as
    gated and keep looking rather than storing an un-summarizable stub."""
    monkeypatch.setattr(
        video_watch.subprocess, "run",
        lambda *a, **k: _flat([("MEMBERSONLY0", " 10:00-11:30[]", "", "NA")]),
    )
    monkeypatch.setattr(video_watch, "_probe", lambda vid: (None, None, False))
    assert _latest("https://youtube.com/@atlas-markets", "streams") is None
