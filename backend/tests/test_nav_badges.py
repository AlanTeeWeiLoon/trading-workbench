"""Menu badges: each module's latest token and the count newer than what the
client saw on its last visit."""
import json

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import Lesson, TradeChance, QmiVerdictLog
from app.services import nav_badges as N


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'nav.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _lesson(s, vid, created):
    cols = {c.name for c in Lesson.__table__.columns}
    row = {"video_id": vid, "created_at": created}
    for c in Lesson.__table__.columns:
        if c.name not in row and not c.nullable and c.default is None and not c.primary_key:
            row[c.name] = "x"
    s.add(Lesson(**{k: v for k, v in row.items() if k in cols}))


def test_counts_only_what_is_newer_than_seen(tmp_path):
    with _sf(tmp_path)() as s:
        _lesson(s, "a", "2026-10-01T09:00:00")
        _lesson(s, "b", "2026-10-05T09:00:00")
        _lesson(s, "c", "2026-10-07T09:00:00")
        s.flush()
        out = N.badges(s, {"learn": "2026-10-02T00:00:00"})
        assert out["learn"] == {"latest": "2026-10-07T09:00:00", "count": 2}
        # no token yet (first visit): latest only, nothing to badge
        assert N.badges(s, {})["learn"]["count"] == 0


def test_signals_badge_counts_fresh_fills(tmp_path):
    def chance(cid, stage, bars, as_of, dismissed=False):
        cols = {c.name for c in TradeChance.__table__.columns}
        row = {"id": cid, "code": f"US.T{cid}", "strategy_id": "bounce", "timeframe": "DAY",
               "created_at": "2026-10-01T00:00:00", "dismissed": dismissed,
               "state_json": json.dumps({"stage": stage, "bars_since_exe": bars, "as_of": as_of})}
        for c in TradeChance.__table__.columns:
            if c.name not in row and not c.nullable and c.default is None and not c.primary_key:
                row[c.name] = "x"
        s.add(TradeChance(**{k: v for k, v in row.items() if k in cols}))

    with _sf(tmp_path)() as s:
        chance(1, "TRIGGERED", 0, "2026-10-07")
        chance(2, "TRIGGERED", 3, "2026-10-07")  # older fill
        chance(3, "ARMED", None, "2026-10-07")
        chance(4, "TRIGGERED", 0, "2026-10-07", dismissed=True)
        s.flush()
        out = N.badges(s, {"signals": "2026-10-06#99999999"})["signals"]
        assert out["count"] == 1 and out["latest"] == "2026-10-07#00000001"


def test_qmi_badge_counts_new_buy_zone_calls(tmp_path):
    with _sf(tmp_path)() as s:
        for v in ("not_great", "buy_zone", "buy_zone"):
            s.add(QmiVerdictLog(code="US.A", verdict=v, logged_on="2026-10-07", status="open"))
        s.flush()
        out = N.badges(s, {"qmi": "00000002"})["qmi"]
        assert out == {"latest": "00000003", "count": 1}


def test_set_badges_count_only_new_names_in_the_same_period():
    from app.services.nav_live import _set_badge

    # never seen: no badge, but a token to store
    assert _set_badge("2026-10-07", ["US.B", "US.A"], None) == {"latest": "2026-10-07:US.A,US.B", "count": 0}
    # seen with nothing there yet: everything counts
    assert _set_badge("2026-10-07", ["US.A"], "")["count"] == 1
    # same day, one name already seen
    assert _set_badge("2026-10-07", ["US.A", "US.B"], "2026-10-07:US.A")["count"] == 1
    # a new day starts over
    assert _set_badge("2026-10-08", ["US.A"], "2026-10-07:US.A")["count"] == 1
    assert _set_badge("2026-10-08", [], "2026-10-07:US.A") == {"latest": None, "count": 0}
