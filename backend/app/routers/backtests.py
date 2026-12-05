"""Saved backtest results — a small local library so runs can be revisited and
compared. One row per ticker per saved run. No moomoo access here; pure SQLite.
"""
import json
from datetime import date, datetime, timezone

from fastapi import APIRouter, HTTPException
from sqlalchemy import delete, select

from ..db.database import SessionLocal
from ..db.models import SavedBacktest
from ..schemas import (
    SaveBacktestRequest,
    SavedBacktestIn,
    SavedBacktestOut,
    SavedTrade,
    SavedTradePatch,
)

router = APIRouter()

_FIELDS = (
    "strategy_id code timeframe start_date end_date position_size target_r target_scale_pct "
    "sizing risk_dollars stop_source stop_atr_mult stop_atr_period breakeven "
    "max_hold_bars require_context emas bounce_filters include_near trail direction "
    "candle_exit candle_exit_patterns candle_exit_after_1r candle_patterns candle_require_trend "
    "trades wins losses win_rate "
    "net_pnl return_pct "
    "profit_factor avg_r max_drawdown annualized_pct"
).split()


def _load_trades(row: SavedBacktest) -> list[SavedTrade]:
    if not row.trades_json:
        return []
    try:
        return [SavedTrade(**t) for t in json.loads(row.trades_json)]
    except (json.JSONDecodeError, TypeError, ValueError):
        return []


# Settings that define "the same run" for merging: everything EXCEPT the tested
# date range. Re-saving the same setup over a longer / newer window updates that
# one row (appends the extra trades) instead of replacing or duplicating it.
# The candlestick exit is keyed only by its on/off bool — mirroring the Measured
# Win Rate bucket ([[measured-backtest-winrate]]), which also ignores WHICH
# patterns / the +1R gate. So re-saving the candle-exit run with a different
# pattern set MERGES into the same row and just refreshes the stored patterns.
_MERGE_KEYS = (
    "strategy_id code timeframe position_size target_r target_scale_pct "
    "sizing risk_dollars stop_source stop_atr_mult stop_atr_period breakeven "
    "max_hold_bars require_context candle_exit include_near candle_require_trend"
).split()
# The candle_reversal ENTRY pattern pick DOES split rows (unlike the exit's): a
# different pick is a different set of trades.
_NULLABLE_KEYS = ("emas", "bounce_filters", "trail", "direction", "candle_patterns")


def _merge_identity(rec: SavedBacktestIn):
    """SQLAlchemy filters that pick the saved row of the same SETUP as `rec`."""
    conds = [getattr(SavedBacktest, k) == getattr(rec, k) for k in _MERGE_KEYS]
    for k in _NULLABLE_KEYS:
        v = getattr(rec, k)
        col = getattr(SavedBacktest, k)
        conds.append(col.is_(None) if v is None else col == v)
    return conds


def _merge_saved_trades(
    old: list[SavedTrade], new: list[SavedTrade]
) -> list[SavedTrade]:
    """Union old + new trades. A trade is keyed by (entry_date, direction) — one
    position per stock at a time, so that is unique and an overlapping range
    produces the identical trade. New numbers win (a trade may have gained a real
    exit as data extended), but an existing remark / pin is NEVER dropped; trades
    only in the old row (outside the new window) are kept as-is."""
    merged: dict[tuple[str, str], SavedTrade] = {}
    for t in old:
        merged[(t.entry_date, t.direction)] = t
    for t in new:
        key = (t.entry_date, t.direction)
        prev = merged.get(key)
        if prev is not None:
            t = t.model_copy(
                update={
                    "remark": t.remark or prev.remark,
                    "pinned": t.pinned or prev.pinned,
                }
            )
        merged[key] = t
    return sorted(merged.values(), key=lambda t: (t.entry_date, t.direction))


def _row_metrics(trades: list[SavedTrade], position_size: float, years: float) -> dict:
    """Recompute a saved row's aggregate stats over the merged trade list —
    mirrors backtest_service._summarize so a merged row reads like a fresh run."""
    n = len(trades)
    wins = [t for t in trades if t.pnl > 0]
    losses = [t for t in trades if t.pnl < 0]
    gross_win = sum(t.pnl for t in wins)
    gross_loss = sum(t.pnl for t in losses)  # ≤ 0
    eq = peak = maxdd = 0.0
    for t in sorted(trades, key=lambda x: x.exit_date):
        eq += t.pnl
        peak = max(peak, eq)
        maxdd = min(maxdd, eq - peak)
    net = sum(t.pnl for t in trades)
    return_pct = net / position_size * 100 if position_size else 0.0
    annualized = None
    if years >= 1 / 12 and return_pct > -100:
        annualized = ((1 + return_pct / 100) ** (1 / years) - 1) * 100
    return {
        "trades": n,
        "wins": len(wins),
        "losses": len(losses),
        "win_rate": round(len(wins) / n, 4) if n else None,
        "net_pnl": round(net, 2),
        "return_pct": round(return_pct, 2),
        "profit_factor": round(gross_win / abs(gross_loss), 2) if gross_loss < 0 else None,
        "avg_r": round(sum(t.r_multiple for t in trades) / n, 2) if n else None,
        "max_drawdown": round(maxdd, 2),
        "annualized_pct": round(annualized, 2) if annualized is not None else None,
    }


def _years(start: str, end: str | None) -> float:
    e = date.fromisoformat(end) if end else date.today()
    return max((e - date.fromisoformat(start)).days, 1) / 365.25


def _to_out(row: SavedBacktest) -> SavedBacktestOut:
    return SavedBacktestOut(
        id=row.id,
        created_at=row.created_at,
        saved_trades=_load_trades(row),
        **{f: getattr(row, f) for f in _FIELDS},
    )


@router.get("/backtests", response_model=list[SavedBacktestOut])
def list_saved() -> list[SavedBacktestOut]:
    with SessionLocal() as session:
        rows = (
            session.execute(select(SavedBacktest).order_by(SavedBacktest.id.desc()))
            .scalars()
            .all()
        )
        return [_to_out(r) for r in rows]


@router.post("/backtests", response_model=list[SavedBacktestOut])
def save(req: SaveBacktestRequest) -> list[SavedBacktestOut]:
    """Save results, one row per ticker. A saved run is identified by its full
    SETUP (strategy, ticker, timeframe, size, target, trail, filters, direction
    …) but NOT its tested date range. Re-saving the same setup MERGES: the new
    run's trades are unioned into the existing row (extra / newer trades
    appended), every remark and pin is preserved, the stored date range widens
    to cover both, and the aggregate stats are recomputed over the union. Runs
    that differ in any setting stay side by side to compare."""
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        rows = []
        for rec in req.records:
            # one spelling per pick, so the same patterns in another order merge
            if rec.candle_patterns:
                rec.candle_patterns = ",".join(sorted(p for p in rec.candle_patterns.split(",") if p))
            identity = _merge_identity(rec)
            existing = (
                session.execute(select(SavedBacktest).where(*identity)).scalars().all()
            )
            data = rec.model_dump()
            # The trade list lives in its own JSON column, not as ORM fields.
            data.pop("saved_trades", None)
            new_trades = rec.saved_trades
            if existing:
                old_trades = [t for er in existing for t in _load_trades(er)]
                merged = _merge_saved_trades(old_trades, new_trades)
                # Widen the stored window to cover every merged run. A None end
                # means "to the latest bar", which already covers any dated end.
                starts = [er.start_date for er in existing] + [rec.start_date]
                ends = [er.end_date for er in existing] + [rec.end_date]
                data["start_date"] = min(starts)
                data["end_date"] = None if any(e is None for e in ends) else max(ends)
                data.update(
                    _row_metrics(
                        merged, rec.position_size, _years(data["start_date"], data["end_date"])
                    )
                )
                created = min([er.created_at for er in existing] + [now])
                trade_dicts = [t.model_dump() for t in merged]
                session.execute(delete(SavedBacktest).where(*identity))
            else:
                created = now
                trade_dicts = [t.model_dump() for t in new_trades]
            row = SavedBacktest(
                created_at=created,
                trades_json=json.dumps(trade_dicts) if trade_dicts else None,
                **data,
            )
            session.add(row)
            rows.append(row)
        session.commit()
        return [_to_out(r) for r in rows]


@router.patch("/backtests/{saved_id}/trades/{index}", response_model=SavedBacktestOut)
def patch_trade(saved_id: int, index: int, patch: SavedTradePatch) -> SavedBacktestOut:
    """Edit one saved trade's remark / pin. `index` is its position in the run's
    stored trade list. Rewrites the row's trade JSON (cheap — one ticker's
    trades) and returns the whole updated saved row."""
    with SessionLocal() as session:
        row = session.get(SavedBacktest, saved_id)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        trades = _load_trades(row)
        if not 0 <= index < len(trades):
            raise HTTPException(status_code=404, detail="trade index out of range")
        if patch.remark is not None:
            trades[index].remark = patch.remark or None
        if patch.pinned is not None:
            trades[index].pinned = patch.pinned
        row.trades_json = json.dumps([t.model_dump() for t in trades])
        session.commit()
        session.refresh(row)
        return _to_out(row)


@router.delete("/backtests/{saved_id}")
def remove(saved_id: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(SavedBacktest).where(SavedBacktest.id == saved_id))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
        return {"ok": True}
