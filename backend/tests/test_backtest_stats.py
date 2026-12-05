"""Auto-recorded win-rate stats. A "setup" bucket = entry + exit + management
rules + direction + timeframe; sizing is excluded. Re-running the same setup
dedups by entry_date; different exit rules make a separate bucket."""
from types import SimpleNamespace

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import BacktestStat  # noqa: F401 — registers the table
from app.schemas import BacktestRequest
from app.services import backtest_stats as bs


def _sf(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'stats.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def _t(code, direction, entry_date, pnl, r):
    return SimpleNamespace(
        code=code, direction=direction, entry_date=entry_date, pnl=pnl, r_multiple=r
    )


def _res(trades):
    return SimpleNamespace(trades=trades)


def _req(**kw):
    base = dict(codes=["US.NVDA"], start_date="2024-01-01", timeframe="DAY", direction="BOTH")
    base.update(kw)
    return BacktestRequest(**base)


def test_direction_split_and_win_rate(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        bs.record_backtest_stats(
            s,
            _req(),
            "bounce",
            _res([
                _t("US.NVDA", "LONG", "2024-02-01", 100, 2.0),
                _t("US.NVDA", "LONG", "2024-03-01", -50, -1.0),
                _t("US.NVDA", "SHORT", "2024-02-10", 80, 1.6),
            ]),
        )
    with Session() as s:
        groups = bs.stats_by_stock(s, "US.NVDA")
    by_dir = {(g.strategy_id, g.direction): g for g in groups}
    assert by_dir[("bounce", "LONG")].trades == 2
    assert by_dir[("bounce", "LONG")].win_rate == 0.5
    assert by_dir[("bounce", "SHORT")].trades == 1
    assert by_dir[("bounce", "SHORT")].win_rate == 1.0


def test_isolated_ema_runs_bucket_separately(tmp_path):
    # Per-EMA comparison comes from ISOLATED runs (emas=[X]): each records under its
    # own EMA-labelled bucket, and an all-EMA run (emas=None) pools separately.
    Session = _sf(tmp_path)
    with Session() as s:
        bs.record_backtest_stats(
            s, _req(emas=["EMA200"]), "bounce",
            _res([_t("US.NVDA", "LONG", "2024-02-01", 100, 2.0),
                  _t("US.NVDA", "LONG", "2024-02-08", 100, 2.0)]),
        )
        bs.record_backtest_stats(
            s, _req(emas=["EMA50"]), "bounce",
            _res([_t("US.NVDA", "LONG", "2024-03-01", -50, -1.0)]),
        )
        bs.record_backtest_stats(  # all-EMA run stays a single pooled bucket
            s, _req(), "bounce",
            _res([_t("US.NVDA", "LONG", "2024-04-01", 100, 2.0)]),
        )
    with Session() as s:
        grp = next(
            g for g in bs.stats_by_stock(s, "US.NVDA")
            if g.strategy_id == "bounce" and g.direction == "LONG"
        )
    labels = [su.label for su in grp.setups]
    assert any("E200" in x for x in labels) and any("E50" in x for x in labels)
    # the all-EMA run is its own bucket, not split into per-EMA rows
    assert len(grp.setups) == 3


def test_ema_rankings_pools_isolated_runs_only(tmp_path):
    # The per-EMA board pools ISOLATED runs (emas=[X]) per (timeframe, ema),
    # ranks by avg R, and IGNORES all-EMA runs (which can't be attributed to one
    # EMA). Rows under the min-trades gate are dropped as noise.
    Session = _sf(tmp_path)
    with Session() as s:
        # EMA200 on DAY: 3 trades, 2 wins, avg R +1.0 (isolated).
        bs.record_backtest_stats(
            s, _req(direction="LONG", emas=["EMA200"]), "bounce",
            _res([_t("US.NVDA", "LONG", f"2024-{m:02d}-01", 100 if m != 3 else -50, 1.0) for m in range(1, 4)]),
        )
        # EMA50 on DAY: 3 trades, all losers, avg R -1.0 (isolated) — worse expectancy.
        bs.record_backtest_stats(
            s, _req(direction="LONG", emas=["EMA50"]), "bounce_basic",
            _res([_t("US.AMD", "LONG", f"2024-{m:02d}-05", -50, -1.0) for m in range(1, 4)]),
        )
        # An all-EMA run must NOT appear as a per-EMA row.
        bs.record_backtest_stats(
            s, _req(direction="LONG"), "bounce",
            _res([_t("US.MSFT", "LONG", "2024-06-01", 100, 2.0)]),
        )
        # A 1-trade isolated EMA100 row is below the gate → dropped.
        bs.record_backtest_stats(
            s, _req(direction="LONG", emas=["EMA100"]), "bounce",
            _res([_t("US.TSLA", "LONG", "2024-07-01", 100, 2.0)]),
        )
    with Session() as s:
        board = bs.ema_rankings(s, ["bounce", "bounce_basic", "bounce_aggressive"], "LONG", min_trades=2)
    assert [b.timeframe for b in board] == ["DAY"]
    rows = board[0].rows
    emas = [r.ema for r in rows]
    assert "EMA100" not in emas  # 1-trade sample dropped by the gate
    # Ranked by avg R: the +1.0 EMA200 outranks the -1.0 EMA50.
    assert emas == ["EMA200", "EMA50"]
    top = rows[0]
    assert top.ema == "EMA200" and top.trades == 3 and top.wins == 2
    assert abs((top.avg_r or 0) - 1.0) < 0.01  # r_multiple 1.0 on all three


def test_rerun_dedups_by_entry_date(tmp_path):
    Session = _sf(tmp_path)
    req = _req()
    with Session() as s:
        bs.record_backtest_stats(
            s, req, "bounce",
            _res([_t("US.NVDA", "LONG", "2024-02-01", 100, 2.0)]),
        )
        # Re-run over a wider window: the same entry reappears (must NOT double
        # count) plus one new trade.
        bs.record_backtest_stats(
            s, req, "bounce",
            _res([
                _t("US.NVDA", "LONG", "2024-02-01", 100, 2.0),
                _t("US.NVDA", "LONG", "2024-04-01", -50, -1.0),
            ]),
        )
    with Session() as s:
        g = bs.stats_by_stock(s, "US.NVDA")[0]
    assert g.trades == 2  # not 3
    assert g.wins == 1


def test_exit_rule_makes_a_new_bucket(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        bs.record_backtest_stats(
            s, _req(target_r=2.0), "bounce",
            _res([_t("US.NVDA", "LONG", "2024-02-01", 100, 2.0)]),
        )
        bs.record_backtest_stats(
            s, _req(target_r=3.0), "bounce",
            _res([_t("US.NVDA", "LONG", "2024-02-01", 150, 3.0)]),
        )
    with Session() as s:
        g = next(x for x in bs.stats_by_stock(s, "US.NVDA") if x.direction == "LONG")
    # Same entry, two different exit setups → two distinct buckets.
    assert len(g.setups) == 2


def test_sizing_does_not_split_buckets(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        bs.record_backtest_stats(
            s, _req(position_size=1000, risk_dollars=50, sizing="notional"), "bounce",
            _res([_t("US.NVDA", "LONG", "2024-02-01", 100, 2.0)]),
        )
        bs.record_backtest_stats(
            s, _req(position_size=5000, risk_dollars=200, sizing="risk"), "bounce",
            _res([_t("US.NVDA", "LONG", "2024-03-01", -50, -1.0)]),
        )
    with Session() as s:
        g = next(x for x in bs.stats_by_stock(s, "US.NVDA") if x.direction == "LONG")
    # Sizing only scales P&L — same setup, one bucket, both trades.
    assert len(g.setups) == 1
    assert g.trades == 2


def test_by_strategy_top_stock_needs_min_sample(tmp_path):
    Session = _sf(tmp_path)
    req = _req(direction="LONG")
    with Session() as s:
        # NVDA: 10 trades, 9 wins (eligible). AMD: 2 trades, 2 wins (too few).
        nvda = [_t("US.NVDA", "LONG", f"2024-{m:02d}-01", 100 if m != 10 else -50, 1.0) for m in range(1, 11)]
        amd = [_t("US.AMD", "LONG", f"2024-{m:02d}-05", 100, 1.0) for m in range(1, 3)]
        bs.record_backtest_stats(s, req, "bounce", _res(nvda + amd))
    with Session() as s:
        rows = bs.stats_by_strategy(s)
    row = next(r for r in rows if r.strategy_id == "bounce" and r.direction == "LONG")
    assert row.trades == 12
    assert row.stocks == 2
    assert row.top_code == "US.NVDA"  # AMD's 2-trade 100% is below the threshold
    assert row.top_trades == 10


def test_trailed_setup_label_does_not_crash(tmp_path):
    # Regression: a trailing stop must render its label without formatting the
    # OTHER (inactive) trail modes' missing params.
    Session = _sf(tmp_path)
    with Session() as s:
        for i, (mode, kw) in enumerate([
            ("atr", {"trail_atr_mult": 3}),
            ("percent", {"trail_pct": 8}),
            ("ma", {"trail_ma": 20}),
        ]):
            bs.record_backtest_stats(
                s, _req(trail_mode=mode, **kw), "bounce",
                _res([_t("US.NVDA", "LONG", f"2024-0{i + 1}-01", 100, 2.0)]),
            )
        groups = bs.stats_by_stock(s, "US.NVDA")  # calls _label on every setup
    labels = [setup.label for g in groups for setup in g.setups]
    assert any("trail ATR×3" in x for x in labels)
    assert any("trail 8%" in x for x in labels)
    assert any("trail MA20" in x for x in labels)


def test_reset(tmp_path):
    Session = _sf(tmp_path)
    with Session() as s:
        bs.record_backtest_stats(
            s, _req(), "bounce", _res([_t("US.NVDA", "LONG", "2024-02-01", 100, 2.0)])
        )
        assert bs.reset_stats(s) >= 1
        assert bs.stats_by_stock(s, "US.NVDA") == []
