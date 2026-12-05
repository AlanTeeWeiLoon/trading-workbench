"""Saved-backtest library. Re-saving the SAME setup merges: the new run's
trades are unioned into the existing row (extra / newer trades appended), every
remark and pin is preserved, the date range widens, and stats are recomputed.
Runs that differ in any setting stay separate."""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import SavedBacktest  # noqa: F401 — registers the table
from app.routers import backtests as bt
from app.schemas import SaveBacktestRequest, SavedTrade, SavedTradePatch


def _session_factory(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'sb.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _trade(entry_date="2024-11-29", entry_price=138.03, **kw):
    base = dict(
        code="US.NVDA",
        direction="LONG",
        entry_date=entry_date,
        entry_price=entry_price,
        exit_date="2024-12-16",
        exit_price=131.54,
        qty=7.0,
        pnl=-47.0,
        pnl_pct=-4.7,
        r_multiple=-1.0,
        exit_reason="STOP",
        bars_held=11,
        stop_price=131.54,
        target_price=151.0,
        exit_stop=131.54,
        peak_price=146.3,
    )
    base.update(kw)
    return SavedTrade(**base)


def _win(entry_date="2025-09-10", entry_price=177.09):
    return _trade(
        entry_date=entry_date,
        entry_price=entry_price,
        exit_date="2025-09-20",
        exit_price=200.0,
        pnl=100.0,
        pnl_pct=10.0,
        r_multiple=2.0,
        exit_reason="TARGET",
    )


def _record(trades, **kw):
    base = dict(
        strategy_id="bounce_aggressive",
        code="US.NVDA",
        timeframe="DAY",
        start_date="2024-01-01",
        position_size=1000.0,
        target_r=2.0,
        breakeven=True,
        max_hold_bars=40,
        require_context=False,
        direction="LONG",
        saved_trades=trades,
        trades=len(trades),
        wins=0,
        losses=len(trades),
        net_pnl=-47.0,
        return_pct=-4.7,
    )
    base.update(kw)
    return base


def test_resave_preserves_remarks_and_pins(tmp_path, monkeypatch):
    monkeypatch.setattr(bt, "SessionLocal", _session_factory(tmp_path))

    # 1) initial save (no remarks yet), 2 trades.
    t0 = _trade(entry_date="2024-11-29", entry_price=138.03)
    t1 = _trade(entry_date="2025-09-10", entry_price=177.09)
    out = bt.save(SaveBacktestRequest(records=[_record([t0, t1])]))
    saved_id = out[0].id

    # 2) add a remark + pin to trade 0 (like typing in the panel).
    bt.patch_trade(saved_id, 0, SavedTradePatch(remark="黄昏之星 can exit earlier", pinned=True))

    # 3) Save again — same run, incoming trades carry NO remarks (remark=None).
    bt.save(SaveBacktestRequest(records=[_record([_trade(), _trade(entry_date="2025-09-10", entry_price=177.09)])]))

    # The remark and pin must survive the re-save.
    rows = bt.list_saved()
    assert len(rows) == 1  # still one row for this identity
    trades = rows[0].saved_trades
    assert trades[0].remark == "黄昏之星 can exit earlier"
    assert trades[0].pinned is True
    assert trades[1].remark is None  # untouched trade stays clean


def test_merge_appends_new_trades_and_widens_range(tmp_path, monkeypatch):
    """Scenario 1/2: re-running the same setup over a longer/newer window keeps
    the old trades + remarks and APPENDS the extra ones, widening the range."""
    monkeypatch.setattr(bt, "SessionLocal", _session_factory(tmp_path))

    # Saved a while ago: one (losing) trade, remarked.
    out = bt.save(SaveBacktestRequest(records=[_record([_trade()], start_date="2024-01-01")]))
    bt.patch_trade(out[0].id, 0, SavedTradePatch(remark="keep me", pinned=True))

    # Re-run the SAME setup over a wider window: the old trade is still there and
    # a new winning trade has appeared. start_date reaches further back.
    bt.save(
        SaveBacktestRequest(
            records=[_record([_trade(), _win()], start_date="2022-01-01")]
        )
    )

    rows = bt.list_saved()
    assert len(rows) == 1
    row = rows[0]
    # Union of both trades, sorted by entry date; the old remark/pin survived.
    assert [t.entry_date for t in row.saved_trades] == ["2024-11-29", "2025-09-10"]
    assert row.saved_trades[0].remark == "keep me"
    assert row.saved_trades[0].pinned is True
    assert row.saved_trades[1].remark is None  # the appended trade is clean
    # Range widened to cover the earlier start.
    assert row.start_date == "2022-01-01"
    # Stats recomputed over the union (1 win, 1 loss).
    assert row.trades == 2
    assert row.wins == 1 and row.losses == 1
    assert row.net_pnl == 53.0  # -47 + 100
    assert row.win_rate == 0.5
    assert row.avg_r == 0.5
    assert row.profit_factor == 2.13  # 100 / 47
    assert row.max_drawdown == -47.0


def test_extending_a_trade_uses_the_fresh_exit_but_keeps_the_remark(tmp_path, monkeypatch):
    """A trade open at the old window's end (EOD) that later gets a real exit is
    the same trade (same entry) — the fresher exit wins, the remark carries."""
    monkeypatch.setattr(bt, "SessionLocal", _session_factory(tmp_path))
    open_end = _trade(exit_date="2025-01-31", exit_reason="EOD", pnl=-10.0)
    out = bt.save(SaveBacktestRequest(records=[_record([open_end])]))
    bt.patch_trade(out[0].id, 0, SavedTradePatch(remark="was still open"))

    closed = _trade(exit_date="2025-02-14", exit_reason="TARGET", pnl=120.0, r_multiple=2.0)
    bt.save(SaveBacktestRequest(records=[_record([closed])]))

    trades = bt.list_saved()[0].saved_trades
    assert len(trades) == 1  # same trade, not duplicated
    assert trades[0].exit_reason == "TARGET"  # fresh numbers
    assert trades[0].remark == "was still open"  # remark preserved


def test_different_settings_stay_separate(tmp_path, monkeypatch):
    """A different setup (here target_r) is NOT merged — it's its own row."""
    monkeypatch.setattr(bt, "SessionLocal", _session_factory(tmp_path))
    bt.save(SaveBacktestRequest(records=[_record([_trade()], target_r=2.0)]))
    bt.save(SaveBacktestRequest(records=[_record([_trade()], target_r=3.0)]))
    assert len(bt.list_saved()) == 2


def test_candle_exit_on_off_are_separate_rows(tmp_path, monkeypatch):
    """Candle exit ON vs OFF are separate rows (that IS part of the identity),
    but WHICH patterns / the +1R gate are not — mirroring the Measured Win Rate
    bucket, which keys only on the on/off bool."""
    monkeypatch.setattr(bt, "SessionLocal", _session_factory(tmp_path))
    # Plain run (no candle exit).
    bt.save(SaveBacktestRequest(records=[_record([_trade()])]))
    # Same setup + candle exit ON → its own row.
    bt.save(SaveBacktestRequest(records=[_record([_trade()], candle_exit=True)]))
    rows = bt.list_saved()
    assert len(rows) == 2
    assert sorted(r.candle_exit for r in rows) == [False, True]


def test_candle_exit_pattern_set_merges_and_refreshes(tmp_path, monkeypatch):
    """Re-saving the candle-exit run with a DIFFERENT pattern set (or +1R gate)
    merges into the same row and just refreshes the stored patterns to the latest
    selection — like the Measured board, which never splits by pattern set."""
    monkeypatch.setattr(bt, "SessionLocal", _session_factory(tmp_path))
    bt.save(
        SaveBacktestRequest(
            records=[_record([_trade()], candle_exit=True, candle_exit_patterns="dark_cloud")]
        )
    )
    # Different patterns + different +1R gate, otherwise the same setup → merge.
    bt.save(
        SaveBacktestRequest(
            records=[
                _record(
                    [_win()],
                    candle_exit=True,
                    candle_exit_patterns="evening_star,shooting_star",
                    candle_exit_after_1r=False,
                )
            ]
        )
    )
    rows = bt.list_saved()
    assert len(rows) == 1
    # Stored patterns/gate updated to the latest save; trades unioned.
    assert rows[0].candle_exit_patterns == "evening_star,shooting_star"
    assert rows[0].candle_exit_after_1r is False
    assert rows[0].trades == 2


def test_candle_entry_patterns_are_saved_and_split_rows(tmp_path, monkeypatch):
    """candle_reversal's ENTRY picks + trend gate are stored (so a re-run replays
    them), and unlike the exit's set they ARE part of the identity: a different
    pick is a different set of trades. The same pick in another order merges."""
    monkeypatch.setattr(bt, "SessionLocal", _session_factory(tmp_path))
    cr = dict(strategy_id="candle_reversal")
    bt.save(SaveBacktestRequest(records=[_record([_trade()], **cr, candle_patterns="morning_star,bullish_pin")]))
    rows = bt.list_saved()
    assert rows[0].candle_patterns == "bullish_pin,morning_star"  # stored, sorted
    assert rows[0].candle_require_trend is True

    # same picks, other order -> merges into the one row
    bt.save(SaveBacktestRequest(records=[_record([_win()], **cr, candle_patterns="bullish_pin,morning_star")]))
    assert len(bt.list_saved()) == 1

    # a different pick, all patterns, or the trend gate off -> their own rows
    bt.save(SaveBacktestRequest(records=[_record([_trade()], **cr, candle_patterns="bullish_engulfing")]))
    bt.save(SaveBacktestRequest(records=[_record([_trade()], **cr)]))
    bt.save(
        SaveBacktestRequest(
            records=[_record([_trade()], **cr, candle_patterns="bullish_engulfing", candle_require_trend=False)]
        )
    )
    rows = bt.list_saved()
    assert len(rows) == 4
    assert sorted((r.candle_patterns or "", r.candle_require_trend) for r in rows) == [
        ("", True),
        ("bullish_engulfing", False),
        ("bullish_engulfing", True),
        ("bullish_pin,morning_star", True),
    ]
