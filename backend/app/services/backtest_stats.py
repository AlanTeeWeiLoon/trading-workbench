"""Unbiased backtest win-rate stats, recorded on EVERY run.

The user curates SavedBacktest (keeping mostly winners / remark-worthy runs), so
those aggregates are biased. This module instead captures every backtest into
`backtest_stats`, bucketed by SETUP — the run's entry + exit + management rules,
split by the trade's actual direction and timeframe. Position SIZING is
deliberately excluded from the bucket: it only scales P&L, it never flips a trade
between win and loss, so leaving it out keeps more trades per bucket without
distorting the rate.

A bucket's trades are keyed by entry_date, so re-running the same setup over an
overlapping / longer window updates the row instead of double-counting.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..db.models import BacktestStat
from ..schemas import (
    BacktestEmaRank,
    BacktestEmaRankingTf,
    BacktestRequest,
    BacktestResult,
    BacktestStatByStock,
    BacktestStatByStrategy,
    BacktestStatSetup,
    BacktestStatTopStock,
)

# A stock's stats need at least this many trades before it's eligible to be the
# "top stock" for a strategy — one lucky 3-trade setup shouldn't win the board.
_MIN_TOP_TRADES = 8


# ---------------------------------------------------------------------------
# Setup signature — which settings define "the same setup" for win rate.
# ---------------------------------------------------------------------------
def _bucket_settings(req: BacktestRequest, strategy_id: str, direction: str) -> dict:
    """The canonical, human-readable dict of a bucket's defining settings. Only
    LIVE knobs are included (e.g. trail params only when a trail is on, ATR stop
    params only for an ATR stop, bounce filters only for Bounce) so a bucket never
    splits on a setting that had no effect on the trades."""
    s: dict = {
        "strategy_id": strategy_id,
        "timeframe": req.timeframe,
        "direction": direction,
        "require_context": req.require_context,
        "target_r": req.target_r,
        "target_scale_pct": req.target_scale_pct,
        "breakeven": req.breakeven,
        "max_hold_bars": req.max_hold_bars,
        "candle_exit": req.candle_exit,
    }
    # Stop model.
    if req.stop_source == "atr":
        s["stop"] = {"src": "atr", "mult": req.stop_atr_mult, "period": req.stop_atr_period}
    else:
        s["stop"] = {"src": "strategy"}
    # Trailing stop — only the active mode's parameters.
    if req.trail_mode != "off":
        trail: dict = {"mode": req.trail_mode, "activate_r": req.trail_activate_r, "on_close": req.trail_on_close}
        param = {
            "atr": ("atr_mult", req.trail_atr_mult),
            "percent": ("pct", req.trail_pct),
            "dollar": ("dollar", req.trail_dollar),
            "ma": ("ma", req.trail_ma),
            "structure": ("swing", req.trail_swing),
            "r": ("r", req.trail_r),
        }.get(req.trail_mode)
        if param:
            trail[param[0]] = param[1]
        if req.trail_mode == "atr":
            trail["atr_period"] = req.trail_atr_period
        s["trail"] = trail
    # Strategy-specific ENTRY knobs.
    if strategy_id in ("bounce", "bounce_basic", "bounce_aggressive"):
        s["emas"] = sorted(req.emas) if req.emas else None
        s["bounce_filters"] = sorted(req.bounce_filters) if req.bounce_filters else None
    elif strategy_id == "candle_reversal":
        s["candle_patterns"] = sorted(req.candle_patterns) if req.candle_patterns else None
        s["candle_require_trend"] = req.candle_require_trend
    return s


def _signature(settings: dict) -> str:
    canonical = json.dumps(settings, sort_keys=True, separators=(",", ":"))
    return hashlib.sha1(canonical.encode()).hexdigest()[:16]


def _label(settings: dict) -> str:
    """A compact human label for a setup, e.g. '2R · BE · trail ATR×3 · ctx'."""
    parts: list[str] = []
    tr = settings["target_r"]
    scale = settings["target_scale_pct"]
    if scale <= 0:
        parts.append("no target")
    elif scale >= 100:
        parts.append(f"{tr:g}R")
    else:
        parts.append(f"{tr:g}R scale {scale:g}%")
    if settings["breakeven"]:
        parts.append("BE")
    trail = settings.get("trail")
    if trail:
        m = trail["mode"]
        # Format ONLY the active mode's parameter — the others aren't in the dict.
        if m == "atr":
            detail = f"ATR×{trail['atr_mult']:g}"
        elif m == "percent":
            detail = f"{trail['pct']:g}%"
        elif m == "dollar":
            detail = f"${trail['dollar']:g}"
        elif m == "ma":
            detail = f"MA{trail['ma']}"
        elif m == "structure":
            detail = f"swing{trail['swing']}"
        elif m == "r":
            detail = f"{trail['r']:g}R"
        else:
            detail = m
        parts.append(f"trail {detail}")
    stop = settings["stop"]
    if stop["src"] == "atr":
        parts.append(f"stop ATR×{stop['mult']:g}")
    if settings["candle_exit"]:
        parts.append("candle-exit")
    if settings["require_context"]:
        parts.append("ctx")
    # Entry extras.
    if settings.get("emas"):
        parts.append("/".join(e.replace("EMA", "E") for e in settings["emas"]))
    if settings.get("bounce_filters"):
        parts.append("+".join(settings["bounce_filters"]))
    if settings.get("candle_patterns"):
        n = len(settings["candle_patterns"])
        parts.append(f"{n} pattern{'s' if n != 1 else ''}")
    return " · ".join(parts)


# ---------------------------------------------------------------------------
# Recording
# ---------------------------------------------------------------------------
def record_backtest_stats(
    session: Session, req: BacktestRequest, strategy_id: str, result: BacktestResult
) -> None:
    """Fold a completed run's trades into the per-setup stats. Grouped by
    (direction, code): a BOTH run feeds both a LONG and a SHORT bucket. Never
    raises fatally — a stats hiccup must not fail the backtest response."""
    now = datetime.now(timezone.utc).isoformat()
    # Group trades by (direction, code); each group maps to one bucket keyed by the
    # run's OWN settings (incl. its `emas` filter). We deliberately do NOT split an
    # all-EMA run apart by each trade's EMA: in an all-EMA run every bar is
    # attributed to its highest-PRIORITY EMA only (50>100>150>200>18, first match
    # wins), so a per-EMA split there understates the slower EMAs (a 150 bounce
    # that's also a 50 bounce is filed under 50). The honest per-EMA comparison is
    # to run each EMA in ISOLATION (emas=[X]) — those bucket per EMA naturally,
    # while an all-EMA run pools as "all EMAs".
    groups: dict[tuple[str, str], list] = {}
    for t in result.trades:
        groups.setdefault((t.direction, t.code), []).append(t)

    for (direction, code), trades in groups.items():
        settings = _bucket_settings(req, strategy_id, direction)
        sig = _signature(settings)
        row = session.execute(
            select(BacktestStat).where(
                BacktestStat.signature == sig,
                BacktestStat.code == code,
                BacktestStat.direction == direction,
            )
        ).scalar_one_or_none()

        ledger: dict = {}
        if row is not None and row.trades_json:
            try:
                ledger = json.loads(row.trades_json)
            except (json.JSONDecodeError, TypeError):
                ledger = {}
        for t in trades:
            ledger[t.entry_date] = {
                "w": 1 if t.pnl > 0 else 0,
                "l": 1 if t.pnl < 0 else 0,
                "r": round(t.r_multiple, 3),
            }
        n = len(ledger)
        wins = sum(v.get("w", 0) for v in ledger.values())
        losses = sum(v.get("l", 0) for v in ledger.values())
        avg_r = round(sum(v.get("r", 0.0) for v in ledger.values()) / n, 3) if n else None
        win_rate = round(wins / n, 4) if n else None
        payload = json.dumps(ledger, separators=(",", ":"))

        if row is None:
            session.add(
                BacktestStat(
                    signature=sig,
                    strategy_id=strategy_id,
                    code=code,
                    timeframe=req.timeframe,
                    direction=direction,
                    settings_json=json.dumps(settings, separators=(",", ":")),
                    trades_json=payload,
                    trades=n,
                    wins=wins,
                    losses=losses,
                    win_rate=win_rate,
                    avg_r=avg_r,
                    first_run_at=now,
                    last_run_at=now,
                )
            )
        else:
            row.trades_json = payload
            row.trades = n
            row.wins = wins
            row.losses = losses
            row.win_rate = win_rate
            row.avg_r = avg_r
            row.last_run_at = now
            row.timeframe = req.timeframe
            row.settings_json = json.dumps(settings, separators=(",", ":"))
    session.commit()


# ---------------------------------------------------------------------------
# Aggregation for the UI
# ---------------------------------------------------------------------------
def _win_rate(wins: int, trades: int) -> float | None:
    return round(wins / trades, 4) if trades else None


def _entry_span(trades_json: str | None) -> tuple[str | None, str | None]:
    """(earliest, latest) entry date recorded for a bucket — its trades_json keys
    are ISO 'YYYY-MM-DD', so min/max sort correctly. Empty → (None, None)."""
    if not trades_json:
        return None, None
    try:
        keys = list(json.loads(trades_json).keys())
    except (json.JSONDecodeError, TypeError):
        return None, None
    return (min(keys), max(keys)) if keys else (None, None)


_TF_ORDER = ["DAY", "WEEK", "60m", "30m", "15m"]


def available_timeframes(session: Session) -> list[str]:
    """Distinct timeframes that have any recorded stats, in display order."""
    rows = session.execute(select(BacktestStat.timeframe).distinct()).scalars().all()
    return sorted(set(rows), key=lambda t: _TF_ORDER.index(t) if t in _TF_ORDER else 99)


def stats_by_strategy(
    session: Session, timeframe: str | None = None
) -> list[BacktestStatByStrategy]:
    """One entry per (strategy, direction): win rate across all setups and stocks
    for ONE timeframe (or every timeframe when `timeframe` is None), plus the
    best-win-rate stock (needs ≥ a few trades to qualify)."""
    q = select(BacktestStat)
    if timeframe:
        q = q.where(BacktestStat.timeframe == timeframe)
    rows = session.execute(q).scalars().all()
    # (strategy, direction) → totals; and per-code totals for the top stock.
    agg: dict[tuple[str, str], dict] = {}
    per_code: dict[tuple[str, str], dict[str, list[int]]] = {}
    for r in rows:
        key = (r.strategy_id, r.direction)
        a = agg.setdefault(key, {"trades": 0, "wins": 0, "losses": 0, "r_sum": 0.0, "codes": set()})
        a["trades"] += r.trades
        a["wins"] += r.wins
        a["losses"] += r.losses
        a["r_sum"] += (r.avg_r or 0.0) * r.trades
        a["codes"].add(r.code)
        pc = per_code.setdefault(key, {})
        c = pc.setdefault(r.code, [0, 0])  # [trades, wins]
        c[0] += r.trades
        c[1] += r.wins

    out: list[BacktestStatByStrategy] = []
    for (strategy_id, direction), a in agg.items():
        eligible = [
            (code, tw[0], tw[1]) for code, tw in per_code[(strategy_id, direction)].items() if tw[0] >= _MIN_TOP_TRADES
        ]
        top = max(eligible, key=lambda e: (e[2] / e[1], e[1]), default=None)
        out.append(
            BacktestStatByStrategy(
                strategy_id=strategy_id,
                direction=direction,
                trades=a["trades"],
                wins=a["wins"],
                losses=a["losses"],
                win_rate=_win_rate(a["wins"], a["trades"]),
                avg_r=round(a["r_sum"] / a["trades"], 3) if a["trades"] else None,
                stocks=len(a["codes"]),
                top_code=top[0] if top else None,
                top_win_rate=_win_rate(top[2], top[1]) if top else None,
                top_trades=top[1] if top else None,
            )
        )
    out.sort(key=lambda e: ((e.win_rate or 0), e.trades), reverse=True)
    return out


def top_stocks(
    session: Session,
    strategy_ids: list[str],
    direction: str = "LONG",
    timeframe: str | None = None,
    limit: int = 6,
    min_trades: int = 5,
) -> list[BacktestStatTopStock]:
    """Stocks ranked by measured win rate across the given strategy id(s) — the
    proven-name fallback for the Strategies page's live recommendations. Pooling
    several ids lets a whole family (e.g. the three Bounce variants) rank together.
    A stock needs `min_trades` before it can rank, so one lucky run can't top it."""
    if not strategy_ids:
        return []
    q = select(BacktestStat).where(
        BacktestStat.strategy_id.in_(strategy_ids), BacktestStat.direction == direction
    )
    if timeframe:
        q = q.where(BacktestStat.timeframe == timeframe)
    per_code: dict[str, list[int]] = {}
    for r in session.execute(q).scalars().all():
        c = per_code.setdefault(r.code, [0, 0])  # [trades, wins]
        c[0] += r.trades
        c[1] += r.wins
    ranked = [(code, t, w) for code, (t, w) in per_code.items() if t >= min_trades]
    ranked.sort(key=lambda e: (e[2] / e[1], e[1]), reverse=True)
    return [
        BacktestStatTopStock(code=code, trades=t, wins=w, win_rate=round(w / t, 4))
        for code, t, w in ranked[:limit]
    ]


_EMA_ORDER = ["EMA18", "EMA50", "EMA100", "EMA150", "EMA200"]


def ema_rankings(
    session: Session,
    strategy_ids: list[str],
    direction: str = "LONG",
    min_trades: int = 5,
) -> list[BacktestEmaRankingTf]:
    """Which EMA works best, per timeframe — pooled from ISOLATED per-EMA runs.

    Only single-EMA runs (settings_json.emas == [X]) contribute: those bucket per
    EMA naturally, so each EMA is judged on its OWN full bounce set. An all-EMA run
    (emas None / many) attributes every bar to its highest-priority EMA only, so it
    can't compare EMAs — it's excluded here. Pools the given strategy id(s) (e.g.
    the three Bounce variants) and every recorded ticker. Rows below `min_trades`
    are dropped as noise; the survivors sort best-expectancy (avg R) first."""
    if not strategy_ids:
        return []
    rows = (
        session.execute(
            select(BacktestStat).where(
                BacktestStat.strategy_id.in_(strategy_ids),
                BacktestStat.direction == direction,
            )
        )
        .scalars()
        .all()
    )
    # (timeframe, ema) -> [trades, wins, r_sum]
    agg: dict[tuple[str, str], list] = {}
    for r in rows:
        try:
            emas = (json.loads(r.settings_json) or {}).get("emas")
        except (json.JSONDecodeError, TypeError):
            emas = None
        if not emas or len(emas) != 1:
            continue  # all-EMA / mixed runs can't be attributed to one EMA
        key = (r.timeframe, emas[0])
        a = agg.setdefault(key, [0, 0, 0.0])
        a[0] += r.trades
        a[1] += r.wins
        a[2] += (r.avg_r or 0.0) * r.trades

    by_tf: dict[str, list[BacktestEmaRank]] = {}
    for (tf, ema), (t, w, r_sum) in agg.items():
        if t < min_trades:
            continue
        by_tf.setdefault(tf, []).append(
            BacktestEmaRank(
                ema=ema,
                trades=t,
                wins=w,
                win_rate=_win_rate(w, t),
                avg_r=round(r_sum / t, 3) if t else None,
            )
        )
    out: list[BacktestEmaRankingTf] = []
    for tf in sorted(by_tf, key=lambda t: _TF_ORDER.index(t) if t in _TF_ORDER else 99):
        ranked = sorted(
            by_tf[tf], key=lambda e: (e.avg_r if e.avg_r is not None else -9.0), reverse=True
        )
        out.append(BacktestEmaRankingTf(timeframe=tf, rows=ranked))
    return out


def stats_by_stock(session: Session, code: str) -> list[BacktestStatByStock]:
    """For one stock: every setup grouped by (strategy, direction, timeframe),
    with the best setup in each group flagged. Groups sort best-win-rate first."""
    rows = (
        session.execute(select(BacktestStat).where(BacktestStat.code == code)).scalars().all()
    )
    groups: dict[tuple[str, str, str], list[BacktestStat]] = {}
    for r in rows:
        groups.setdefault((r.strategy_id, r.direction, r.timeframe), []).append(r)

    out: list[BacktestStatByStock] = []
    for (strategy_id, direction, timeframe), grp in groups.items():
        setups = []
        for r in grp:
            first_entry, last_entry = _entry_span(r.trades_json)
            setups.append(
                BacktestStatSetup(
                    signature=r.signature,
                    label=_label(json.loads(r.settings_json)),
                    trades=r.trades,
                    wins=r.wins,
                    losses=r.losses,
                    win_rate=r.win_rate,
                    avg_r=r.avg_r,
                    last_run_at=r.last_run_at,
                    best=False,
                    first_entry=first_entry,
                    last_entry=last_entry,
                )
            )
        # Best setup: highest win rate among those with a usable sample. Require a
        # win too — crowning a 0%-win setup "Best" is misleading (and more likely
        # now that Bounce splits into small per-EMA samples).
        ranked = sorted(
            (s for s in setups if s.trades >= 3 and (s.win_rate or 0) > 0),
            key=lambda s: ((s.win_rate or 0), s.trades),
            reverse=True,
        )
        if ranked:
            ranked[0].best = True
        setups.sort(key=lambda s: ((s.win_rate or 0), s.trades), reverse=True)
        trades = sum(s.trades for s in setups)
        wins = sum(s.wins for s in setups)
        firsts = [s.first_entry for s in setups if s.first_entry]
        lasts = [s.last_entry for s in setups if s.last_entry]
        out.append(
            BacktestStatByStock(
                strategy_id=strategy_id,
                direction=direction,
                timeframe=timeframe,
                trades=trades,
                wins=wins,
                win_rate=_win_rate(wins, trades),
                best_label=ranked[0].label if ranked else None,
                best_win_rate=ranked[0].win_rate if ranked else None,
                first_entry=min(firsts) if firsts else None,
                last_entry=max(lasts) if lasts else None,
                setups=setups,
            )
        )
    out.sort(key=lambda g: ((g.best_win_rate or 0), g.trades), reverse=True)
    return out


def reset_stats(
    session: Session,
    code: str | None = None,
    strategy_id: str | None = None,
    timeframe: str | None = None,
) -> int:
    """Delete recorded stats, optionally scoped to a ticker / strategy / timeframe
    (any combination). No filters = wipe everything (the global Reset). Returns
    rows removed."""
    q = delete(BacktestStat)
    if code:
        q = q.where(BacktestStat.code == code)
    if strategy_id:
        q = q.where(BacktestStat.strategy_id == strategy_id)
    if timeframe:
        q = q.where(BacktestStat.timeframe == timeframe)
    res = session.execute(q)
    session.commit()
    return res.rowcount or 0
