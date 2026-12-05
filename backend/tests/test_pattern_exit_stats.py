"""The accumulating per-pattern EXIT win-rate board.

Every backtest run folds its pattern-exit signals into `pattern_exit_stats`,
keyed by the trade's entry_date so re-runs dedupe. GOOD = exiting on the pattern
beat holding (exit_r − held_r > +0.05R); BAD = holding won (< −0.05R). The board
pools every recorded row into one lifetime rate per pattern. These tests drive
the recorder through a stubbed event stream so they stay offline.
"""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import PatternExitStat  # noqa: F401 — registers the table
from app.schemas import BacktestRequest
from app.services import pattern_exit_stats as pes


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'pes.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _req(**kw):
    base = dict(codes=["US.NVDA"], start_date="2024-01-01", timeframe="DAY", direction="LONG")
    base.update(kw)
    return BacktestRequest(**base)


def _stub_events(events):
    """events: list of (code, entry_date, key, direction, exit_r, held_r)."""
    def _iter(client, session, req, strategy_id):
        yield from events
    return _iter


def test_records_good_and_bad(tmp_path, monkeypatch):
    Session = _sf(tmp_path)
    events = [
        # bearish_pin: one clearly good exit (banked +1.5R over holding) and one bad.
        ("US.NVDA", "2024-02-01", "bearish_pin", "bearish", 0.2, -1.0),   # good  (+1.2)
        ("US.NVDA", "2024-03-01", "bearish_pin", "bearish", 0.5, 2.0),    # bad   (-1.5)
        # dark_cloud: a single good exit.
        ("US.NVDA", "2024-02-15", "dark_cloud", "bearish", 1.0, 0.0),     # good  (+1.0)
    ]
    monkeypatch.setattr(pes, "iter_pattern_exit_events", _stub_events(events))
    with Session() as s:
        pes.record_pattern_exit_stats(None, s, _req(), "candle_reversal")
    with Session() as s:
        board = {b.key: b for b in pes.pattern_exit_board(s)}
    assert board["bearish_pin"].signals == 2
    assert board["bearish_pin"].good == 1 and board["bearish_pin"].bad == 1
    assert board["bearish_pin"].good_rate == 0.5
    assert board["dark_cloud"].good == 1 and board["dark_cloud"].good_rate == 1.0
    # Best good-rate first (dark_cloud 100% ahead of bearish_pin 50%).
    order = [b.key for b in pes.pattern_exit_board(Session())]
    assert order[0] == "dark_cloud"


def test_rerun_dedups_by_entry_date(tmp_path, monkeypatch):
    Session = _sf(tmp_path)
    first = [("US.NVDA", "2024-02-01", "bearish_pin", "bearish", 0.2, -1.0)]  # good
    # Re-run over a wider window: same entry reappears (must NOT double count) + a new one.
    second = [
        ("US.NVDA", "2024-02-01", "bearish_pin", "bearish", 0.2, -1.0),  # same trade
        ("US.NVDA", "2024-04-01", "bearish_pin", "bearish", 0.5, 2.0),   # new, bad
    ]
    with Session() as s:
        monkeypatch.setattr(pes, "iter_pattern_exit_events", _stub_events(first))
        pes.record_pattern_exit_stats(None, s, _req(), "candle_reversal")
        monkeypatch.setattr(pes, "iter_pattern_exit_events", _stub_events(second))
        pes.record_pattern_exit_stats(None, s, _req(), "candle_reversal")
    with Session() as s:
        b = pes.pattern_exit_board(s)[0]
    assert b.signals == 2  # not 3
    assert b.good == 1 and b.bad == 1


def test_pools_across_codes_and_scopes_by_timeframe(tmp_path, monkeypatch):
    Session = _sf(tmp_path)
    day = [
        ("US.NVDA", "2024-02-01", "bearish_pin", "bearish", 1.0, 0.0),  # good
        ("US.AMD", "2024-02-01", "bearish_pin", "bearish", 1.0, 0.0),   # good, other code
    ]
    week = [("US.NVDA", "2024-02-01", "bearish_pin", "bearish", 0.0, 2.0)]  # bad, WEEK tf
    with Session() as s:
        monkeypatch.setattr(pes, "iter_pattern_exit_events", _stub_events(day))
        pes.record_pattern_exit_stats(None, s, _req(timeframe="DAY"), "candle_reversal")
        monkeypatch.setattr(pes, "iter_pattern_exit_events", _stub_events(week))
        pes.record_pattern_exit_stats(None, s, _req(timeframe="WEEK"), "candle_reversal")
    with Session() as s:
        all_tf = pes.pattern_exit_board(s)[0]
        day_only = pes.pattern_exit_board(s, timeframe="DAY")[0]
    assert all_tf.signals == 3 and all_tf.good == 2 and all_tf.bad == 1  # pooled
    assert day_only.signals == 2 and day_only.good == 2 and day_only.bad == 0  # scoped


def test_reset(tmp_path, monkeypatch):
    Session = _sf(tmp_path)
    events = [("US.NVDA", "2024-02-01", "bearish_pin", "bearish", 1.0, 0.0)]
    monkeypatch.setattr(pes, "iter_pattern_exit_events", _stub_events(events))
    with Session() as s:
        pes.record_pattern_exit_stats(None, s, _req(), "candle_reversal")
        assert pes.reset_pattern_exit_stats(s) >= 1
        assert pes.pattern_exit_board(s) == []
