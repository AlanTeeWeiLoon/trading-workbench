"""TrendFeed re-fetch clock: a fetch is due once the last read is 6 h old."""
import os

from app.services import social_service as S


def test_fetch_due_follows_the_stamp_file(tmp_path, monkeypatch):
    monkeypatch.setattr(S, "IMAGE_ROOT", tmp_path)
    assert S.fetch_due("TrendFeed")  # never fetched
    S.mark_fetched("TrendFeed")
    stamp = tmp_path / "trendfeed" / ".last_fetch"
    t = stamp.stat().st_mtime
    assert not S.fetch_due("TrendFeed", now=t + 3600)
    assert S.fetch_due("TrendFeed", now=t + S.REFETCH_AFTER_S)
    os.utime(stamp, (t - S.REFETCH_AFTER_S, t - S.REFETCH_AFTER_S))
    assert S.fetch_due("TrendFeed")
