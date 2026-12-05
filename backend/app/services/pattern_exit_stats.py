"""Accumulating per-pattern EXIT win-rate — recorded on EVERY backtest run.

The drawer's on-demand `run_pattern_exit_quality` scores patterns against ONE
setup's baseline and returns numbers without storing them. This module instead
folds every run into a persistent `pattern_exit_stats` table, so each pattern
builds a lifetime good-exit rate by number of signals — the exit-rule analogue
of `backtest_stats` for entries.

For every trade that, once past +1R, would meet an opposing reversal, we compare
exiting on the pattern (that bar's close, in R) with the trade's real held-to-end
R. GOOD = exiting beats holding (price then gave back to breakeven/stop); BAD =
holding wins (price ran on to the target); NEUTRAL = within ±0.05R (a wash).
Signals are keyed by the trade's entry_date within a (pattern, strategy,
timeframe, code) row, so re-running an overlapping window updates rather than
double-counts.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..db.models import PatternExitStat
from ..schemas import BacktestRequest, PatternExitQuality
from .backtest_service import _EXIT_EPS, iter_pattern_exit_events
from .candle_defs import CANDLE_PATTERNS_BY_KEY


def _classify(delta: float) -> str:
    """g(ood) / b(ad) / n(eutral) from exit-minus-held R."""
    if delta > _EXIT_EPS:
        return "g"
    if delta < -_EXIT_EPS:
        return "b"
    return "n"


# ---------------------------------------------------------------------------
# Recording
# ---------------------------------------------------------------------------
def record_pattern_exit_stats(
    client, session: Session, req: BacktestRequest, strategy_id: str
) -> None:
    """Fold this run's pattern-exit signals into the accumulating board. Runs a
    baseline (no-pattern-exit) simulation so it measures what the exit rule WOULD
    do regardless of whether the current run had it on. Never raises fatally — a
    stats hiccup must not fail the backtest response."""
    now = datetime.now(timezone.utc).isoformat()
    # (pattern_key, code) -> {entry_date: {"o":..., "d":...}} for THIS run, plus
    # the pattern's direction. Collected first, then merged into each row's ledger.
    fresh: dict[tuple[str, str], dict] = {}
    dirs: dict[str, str] = {}
    for code, entry_date, key, direction, exit_r, held_r in iter_pattern_exit_events(
        client, session, req, strategy_id
    ):
        dirs[key] = direction
        delta = exit_r - held_r
        fresh.setdefault((key, code), {})[entry_date] = {"o": _classify(delta), "d": round(delta, 3)}

    for (key, code), signals in fresh.items():
        row = session.execute(
            select(PatternExitStat).where(
                PatternExitStat.pattern_key == key,
                PatternExitStat.strategy_id == strategy_id,
                PatternExitStat.timeframe == req.timeframe,
                PatternExitStat.code == code,
            )
        ).scalar_one_or_none()

        ledger: dict = {}
        if row is not None and row.signals_json:
            try:
                ledger = json.loads(row.signals_json)
            except (json.JSONDecodeError, TypeError):
                ledger = {}
        ledger.update(signals)  # entry_date keyed → re-run overwrites, never doubles

        n = len(ledger)
        good = sum(1 for v in ledger.values() if v.get("o") == "g")
        bad = sum(1 for v in ledger.values() if v.get("o") == "b")
        neutral = n - good - bad
        r_sum = sum(v.get("d", 0.0) for v in ledger.values())
        decided = good + bad
        payload = json.dumps(ledger, separators=(",", ":"))

        if row is None:
            session.add(
                PatternExitStat(
                    pattern_key=key,
                    direction=dirs.get(key, ""),
                    strategy_id=strategy_id,
                    timeframe=req.timeframe,
                    code=code,
                    signals_json=payload,
                    signals=n,
                    good=good,
                    bad=bad,
                    neutral=neutral,
                    r_saved_sum=round(r_sum, 3),
                    good_rate=round(good / decided, 4) if decided else None,
                    avg_r_saved=round(r_sum / n, 3) if n else None,
                    first_run_at=now,
                    last_run_at=now,
                )
            )
        else:
            row.signals_json = payload
            row.signals = n
            row.good = good
            row.bad = bad
            row.neutral = neutral
            row.r_saved_sum = round(r_sum, 3)
            row.good_rate = round(good / decided, 4) if decided else None
            row.avg_r_saved = round(r_sum / n, 3) if n else None
            row.last_run_at = now
            row.direction = dirs.get(key, row.direction)
    session.commit()


# ---------------------------------------------------------------------------
# Aggregation for the UI
# ---------------------------------------------------------------------------
def pattern_exit_board(
    session: Session,
    timeframe: str | None = None,
    strategy_id: str | None = None,
) -> list[PatternExitQuality]:
    """Every pattern's LIFETIME good-exit rate, pooled across all recorded rows
    (optionally scoped to a timeframe / strategy). Best exits first."""
    q = select(PatternExitStat)
    if timeframe:
        q = q.where(PatternExitStat.timeframe == timeframe)
    if strategy_id:
        q = q.where(PatternExitStat.strategy_id == strategy_id)

    agg: dict[str, dict] = {}
    for r in session.execute(q).scalars().all():
        a = agg.setdefault(
            r.pattern_key,
            {"dir": r.direction, "signals": 0, "good": 0, "bad": 0, "neutral": 0, "sum": 0.0},
        )
        a["signals"] += r.signals
        a["good"] += r.good
        a["bad"] += r.bad
        a["neutral"] += r.neutral
        a["sum"] += r.r_saved_sum or 0.0

    out: list[PatternExitQuality] = []
    for key, a in agg.items():
        d = CANDLE_PATTERNS_BY_KEY.get(key)
        decided = a["good"] + a["bad"]
        out.append(
            PatternExitQuality(
                key=key,
                name_en=d.name_en if d else key,
                direction=a["dir"],
                signals=a["signals"],
                good=a["good"],
                bad=a["bad"],
                neutral=a["neutral"],
                good_rate=round(a["good"] / decided, 4) if decided else None,
                avg_r_saved=round(a["sum"] / a["signals"], 3) if a["signals"] else None,
            )
        )
    out.sort(
        key=lambda x: (x.good_rate if x.good_rate is not None else -1.0, x.signals), reverse=True
    )
    return out


def reset_pattern_exit_stats(
    session: Session, strategy_id: str | None = None, timeframe: str | None = None
) -> int:
    """Delete recorded exit-pattern stats, optionally scoped. No filters = wipe
    everything. Returns rows removed."""
    q = delete(PatternExitStat)
    if strategy_id:
        q = q.where(PatternExitStat.strategy_id == strategy_id)
    if timeframe:
        q = q.where(PatternExitStat.timeframe == timeframe)
    res = session.execute(q)
    session.commit()
    return res.rowcount or 0
