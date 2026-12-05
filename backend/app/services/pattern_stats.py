"""Measured hit rate for the Pattern Screener's shapes (chart_patterns.py).

Walk-forward over every ticker's SAVED daily history: at each bar the detectors
see only the bars up to it (the same 220-bar window a live scan reads), and a
pattern counts once, on the day it first reports a fresh breakout. From that
bar's close it is followed forward for `HORIZON` bars: TARGET if price reaches
the measured-move target first, STOP if it reaches the stop first (the stop is
checked first inside a bar, the conservative read), EXPIRED if neither.

A hit rate means nothing alone: a target 16% away with a stop 15% away gets hit
about half the time on any day. So every breakout also draws `BASE_DRAWS`
random days of the SAME ticker with the SAME target and stop distances, and the
pattern's edge is its rate minus that baseline. Measured 2026-10-26 over 690
tickers / 8,155 breakouts: the phase-1 shapes sit within a few points of their
baselines, i.e. the geometry, not the shape, sets the odds.

Pure CPU over the candle cache: no moomoo calls, no quota. ~75 s for the lot,
so it runs as a background job and the result is kept in app_settings
(replaced on every run, nothing accumulates).
"""
from __future__ import annotations

import json
import logging
import random
import statistics
import threading
from datetime import datetime, timezone

from sqlalchemy import func, select

from ..db.database import SessionLocal
from ..db.models import AppSetting, Candle
from . import chart_patterns as cp
from . import pattern_edge as pe
from .force_strike_service import Bar, bars_from_rows
from .kline_service import drop_unsettled, read_cached

log = logging.getLogger("pattern_stats")

HORIZON = 120  # bars a breakout has to reach its target or stop
BASE_DRAWS = 5  # random same-geometry days per breakout
MIN_BARS = 300
LOOK = 220  # bars each walk-forward step shows the detectors
STATS_KEY = "pattern_stats"
EDGE_MIN = 5.0  # points over the baseline before a shape is said to have an edge

_job = {"running": False, "error": None}
_lock = threading.Lock()


def _follow(bars: list[Bar], i: int, bull: bool, target: float, stop: float) -> tuple[str, int, float] | None:
    """Follow an entry at bars[i].c: (outcome, bars taken, return %), or None
    when the horizon runs past the data (still live, not scored)."""
    e = bars[i].c
    sgn = 1 if bull else -1
    for k in range(i + 1, min(len(bars), i + 1 + HORIZON)):
        b = bars[k]
        if (b.l <= stop) if bull else (b.h >= stop):
            return "stop", k - i, (stop / e - 1) * 100 * sgn
        if (b.h >= target) if bull else (b.l <= target):
            return "target", k - i, (target / e - 1) * 100 * sgn
    if i + HORIZON >= len(bars):
        return None
    return "expired", HORIZON, (bars[i + HORIZON].c / e - 1) * 100 * sgn


def walk(bars: list[Bar], rng: random.Random | None = None) -> tuple[list[dict], list[dict], dict[tuple, bool]]:
    """One ticker's breakout events, their random baselines, and every forming
    pattern seen (key → did it go on to break out)."""
    rng = rng or random.Random(7)
    events: list[dict] = []
    base: list[dict] = []
    forming: dict[tuple, bool] = {}
    for i in range(LOOK, len(bars)):
        for m in cp.detect(bars[i - LOOK + 1 : i + 1]):
            key = (m.pattern, m.start)
            if m.status == "forming":
                forming.setdefault(key, False)
                continue
            if m.breakout_date != bars[i].d:
                continue  # a breakout counts once, on its first day
            if key in forming:
                forming[key] = True
            bull = m.direction == "bullish"
            res = _follow(bars, i, bull, m.target, m.stop)
            if res is None:
                continue
            events.append({"pattern": m.pattern, "d": bars[i].d, "out": res[0], "bars": res[1], "ret": res[2]})
            e = bars[i].c
            tp, sp = m.target / e, m.stop / e
            for _ in range(BASE_DRAWS):
                j = rng.randrange(LOOK, len(bars))
                r = _follow(bars, j, bull, bars[j].c * tp, bars[j].c * sp)
                if r is not None:
                    base.append({"pattern": m.pattern, "out": r[0], "ret": r[2]})
    return events, base, forming


def summarize(events: list[dict], base: list[dict], forming: list[tuple[str, bool]]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for key in cp.PATTERNS:
        ev = [e for e in events if e["pattern"] == key]
        if not ev:
            continue
        bs = [b for b in base if b["pattern"] == key]
        n = len(ev)
        hit = sum(e["out"] == "target" for e in ev) / n * 100
        stop = sum(e["out"] == "stop" for e in ev) / n * 100
        base_hit = sum(b["out"] == "target" for b in bs) / len(bs) * 100 if bs else None
        days = [e["bars"] for e in ev if e["out"] == "target"]
        fk = [v for p, v in forming if p == key]
        out[key] = {
            "n": n,
            "target_pct": round(hit, 1),
            "stop_pct": round(stop, 1),
            "expired_pct": round(100 - hit - stop, 1),
            "avg_ret": round(statistics.mean(e["ret"] for e in ev), 2),
            "median_days": int(statistics.median(days)) if days else None,
            "base_target_pct": round(base_hit, 1) if base_hit is not None else None,
            "base_avg_ret": round(statistics.mean(b["ret"] for b in bs), 2) if bs else None,
            "edge": round(hit - base_hit, 1) if base_hit is not None else None,
            "forming_n": len(fk),
            "forming_broke_pct": round(sum(fk) / len(fk) * 100, 1) if fk else None,
        }
    return out


def measure() -> dict:
    """Walk every saved US ticker; one short session per ticker (reads only)."""
    with SessionLocal() as s:
        codes = [c for (c, n) in s.execute(
            select(Candle.code, func.count()).where(Candle.period == "K_DAY").group_by(Candle.code)
        ).all() if c.startswith("US.") and n >= MIN_BARS]
        spy = bars_from_rows(read_cached(s, "US.SPY", "1990-01-01"), "DAY")
    regime = pe.regime_by_date(spy)
    rng = random.Random(7)
    erng = random.Random(11)
    events: list[dict] = []
    base: list[dict] = []
    forming: list[tuple[str, bool]] = []
    trades: list[dict] = []
    tbase: list[dict] = []
    first = last = None
    for code in codes:
        with SessionLocal() as s:
            bars = bars_from_rows(drop_unsettled(read_cached(s, code, "1990-01-01")), "DAY")
        if len(bars) < MIN_BARS:
            continue
        ev, bs, fm = walk(bars, rng)
        events += ev
        base += bs
        forming += [(p, v) for (p, _), v in fm.items()]
        tr, tb = pe.walk(bars, regime, erng, code)
        trades += tr
        tbase += tb
        first = min(first or bars[0].d, bars[0].d)
        last = max(last or bars[-1].d, bars[-1].d)
    return {
        "measured_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "tickers": len(codes),
        "breakouts": len(events),
        "from": first,
        "to": last,
        "horizon": HORIZON,
        "edge_min": EDGE_MIN,
        "patterns": summarize(events, base, forming),
        # the edge study: filters + entries per pattern (pattern_edge.py)
        "edge": (edge := pe.summarize(trades, tbase)),
        "edge_best": pe.best(edge),
        "edge_slices": dict(pe.SLICES),
        "edge_trades": len(trades),
    }


def saved() -> dict | None:
    with SessionLocal() as s:
        row = s.get(AppSetting, STATS_KEY)
        return json.loads(row.value) if row else None


def status() -> dict:
    return {"stats": saved(), "running": _job["running"], "error": _job["error"]}


def start() -> bool:
    """Run `measure` in the background; False when a run is already going."""
    with _lock:
        if _job["running"]:
            return False
        _job.update(running=True, error=None)

    def job() -> None:
        try:
            res = measure()
            with SessionLocal() as s:
                row = s.get(AppSetting, STATS_KEY)
                if row:
                    row.value = json.dumps(res)
                else:
                    s.add(AppSetting(key=STATS_KEY, value=json.dumps(res)))
                s.commit()
            log.info("pattern stats: %d breakouts over %d tickers", res["breakouts"], res["tickers"])
        except Exception as exc:  # keep the error for the UI
            log.exception("pattern stats failed")
            _job["error"] = str(exc)
        finally:
            _job["running"] = False

    threading.Thread(target=job, name="pattern-stats", daemon=True).start()
    return True
