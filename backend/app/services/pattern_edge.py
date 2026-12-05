"""Pattern edge study: does any filter or entry rule lift a chart-pattern
breakout (chart_patterns.py) above random days with the same geometry?

pattern_stats.py showed the bare shapes don't (every one within ±1.5 points
of its baseline). This takes each breakout the same walk-forward way and
records what a trader could see ON the breakout day:

  vol_ratio   breakout-bar volume / its 50-bar average
  close_loc   where the bar closed in its range, 0 = at the wrong end,
              1 = at the extreme in the breakout's direction
  regime      SPY above (True) / below its 200-day SMA that day; None
              before SPY's saved history starts

and plays three entries, each with its own random baseline (5 random days of
the same ticker with the same target / stop distances FROM THAT ENTRY):

  close       buy the breakout close, the pattern's own stop (the phase-1 rule)
  tight       the same entry, the stop pulled to 1.5 x ATR(14) when that is
              nearer than the pattern's stop
  retest      a limit at the breakout level for the next RETEST_BARS bars
              (filled at the open if it gaps through); no retest = no trade

Every trade is scored in R (the move over the entry-to-stop risk), so a
tighter stop that is hit more often can still be compared fairly. With 144
slices tested some pass by luck, so every cell is also re-measured on two
halves of the tickers and on two halves of time:

  edge        target-first beats its baseline by EDGE_MIN points AND makes
              more R per trade, on MIN_N+ trades, AND every one of the four
              halves agrees (SPLIT_MIN points, more R, SPLIT_N+ trades each)
  promising   passes overall, but not in every half

`loses_less` marks a verdict whose own R is still negative: better than a
random trade of that shape, but not a winning one. Measured 2026-10-27 on
22,204 trades (10 baseline draws each): no long cell is an `edge`. The best
lead is the high-volume bull flag bought on the breakout close (483 trades,
42.4% target-first vs 37.4%, +0.53R vs +0.41R, 3 of 4 halves agree); the
bear flag on the tight stop is an `edge` that `loses_less`. With 5 draws
the verdicts moved, which is why there are 10. Pure CPU over saved candles.
"""
from __future__ import annotations

import random
import statistics
import zlib

from . import chart_patterns as cp
from .force_strike_service import Bar

HORIZON = 120
BASE_DRAWS = 10  # 5 left verdicts sensitive to the draw itself
LOOK = 220
RETEST_BARS = 10
EDGE_MIN = 5.0
MIN_N = 100
SPLIT_MIN = 3.0
SPLIT_N = 40
SPLIT_DATE = "2018-12-31"
VARIANTS = ("close", "tight", "retest")


def _atr(bars: list[Bar], i: int, n: int = 14) -> float:
    trs = [
        max(bars[k].h - bars[k].l, abs(bars[k].h - bars[k - 1].c), abs(bars[k].l - bars[k - 1].c))
        for k in range(max(1, i - n + 1), i + 1)
    ]
    return sum(trs) / len(trs) if trs else 0.0


def _trade(bars: list[Bar], j: int, e: float, bull: bool, target: float, stop: float, first: bool) -> tuple[str, float] | None:
    """Follow a fill at price `e` on bar j: (outcome, R). `first` = the fill
    happened inside bar j (a limit), so bar j itself can already stop it out;
    a close entry starts checking on the next bar. Stop is checked first."""
    risk = abs(e - stop)
    if risk <= 0:
        return None
    sgn = 1 if bull else -1
    start = j if first else j + 1
    for k in range(start, min(len(bars), j + 1 + HORIZON)):
        b = bars[k]
        if (b.l <= stop) if bull else (b.h >= stop):
            return "stop", -1.0
        if (b.h >= target) if bull else (b.l <= target):
            return "target", (target - e) * sgn / risk
    if j + HORIZON >= len(bars):
        return None
    return "expired", (bars[j + HORIZON].c - e) * sgn / risk


def regime_by_date(spy: list[Bar]) -> dict[str, bool]:
    """SPY close above its 200-day SMA, per date."""
    out: dict[str, bool] = {}
    run = 0.0
    for k, b in enumerate(spy):
        run += b.c
        if k >= 200:
            run -= spy[k - 200].c
        if k >= 199:
            out[b.d] = b.c > run / 200
    return out


def features(bars: list[Bar], i: int, bull: bool, regime: dict[str, bool]) -> dict:
    """What the breakout bar showed: volume vs its 50-bar average, where it
    closed in its range (1 = at the extreme in the breakout's direction), and
    whether SPY was on the trade's side of its 200-day SMA."""
    b = bars[i]
    avg_v = statistics.mean(x.v for x in bars[max(0, i - 50) : i]) if i >= 1 else 0
    hl = b.h - b.l
    loc = ((b.c - b.l) / hl if bull else (b.h - b.c) / hl) if hl > 0 else 0.5
    rg = regime.get(b.d)
    return {
        "vol": round(b.v / avg_v, 2) if avg_v > 0 else None,
        "loc": round(loc, 2),
        "regime": None if rg is None else (rg == bull),
    }


def walk(bars: list[Bar], regime: dict[str, bool], rng: random.Random, code: str = "") -> tuple[list[dict], list[dict]]:
    """One ticker's breakout trades (one row per entry variant) and their
    baselines (tagged with the event they belong to and their own regime)."""
    trades: list[dict] = []
    base: list[dict] = []
    seen: set[tuple] = set()
    for i in range(LOOK, len(bars)):
        for m in cp.detect(bars[i - LOOK + 1 : i + 1]):
            if m.status != "breakout" or m.breakout_date != bars[i].d:
                continue
            key = (m.pattern, m.start)
            if key in seen:
                continue
            seen.add(key)
            bull = m.direction == "bullish"
            b = bars[i]
            feat = {"pattern": m.pattern, "d": b.d, "code": code, **features(bars, i, bull, regime)}
            atr = _atr(bars, i)
            plays: dict[str, tuple[int, float, float, bool] | None] = {}
            plays["close"] = (i, b.c, m.stop, False)
            tight = b.c - 1.5 * atr if bull else b.c + 1.5 * atr
            plays["tight"] = (i, b.c, max(m.stop, tight) if bull else min(m.stop, tight), False)
            plays["retest"] = None
            for j in range(i + 1, min(len(bars), i + 1 + RETEST_BARS)):
                x = bars[j]
                if (x.l <= m.breakout) if bull else (x.h >= m.breakout):
                    fill = min(x.o, m.breakout) if bull else max(x.o, m.breakout)
                    plays["retest"] = (j, fill, m.stop, True)
                    break
            ev = f"{m.pattern}|{m.start}|{b.d}"
            for v, play in plays.items():
                if play is None:
                    trades.append({**feat, "ev": ev, "var": v, "out": "nofill", "r": 0.0})
                    continue
                j, e, stop, first = play
                if (e <= stop) if bull else (e >= stop):
                    continue  # gapped through the stop on the fill
                res = _trade(bars, j, e, bull, m.target, stop, first)
                if res is None:
                    continue
                trades.append({**feat, "ev": ev, "var": v, "out": res[0], "r": res[1]})
                tp, sp = m.target / e, stop / e
                for _ in range(BASE_DRAWS):
                    k = rng.randrange(LOOK, len(bars) - 1)
                    rb = _trade(bars, k, bars[k].c, bull, bars[k].c * tp, bars[k].c * sp, False)
                    if rb is not None:
                        rg = regime.get(bars[k].d)
                        base.append({"ev": ev, "var": v, "pattern": m.pattern, "out": rb[0], "r": rb[1],
                                     "regime": None if rg is None else (rg == bull)})
    return trades, base


SLICES: list[tuple[str, str]] = [
    ("all", "Every breakout"),
    ("vol_hi", "Volume ≥ 1.5× its 50-day average"),
    ("vol_lo", "Volume below its average"),
    ("strong", "Closed in the top 30% of its range"),
    ("weak", "Closed in the bottom 40% of its range"),
    ("with", "With the market (SPY on the right side of its 200-day)"),
    ("against", "Against the market"),
    ("best", "High volume + strong close + with the market"),
]


def _in(sl: str, t: dict) -> bool:
    v, loc, rg = t["vol"], t["loc"], t["regime"]
    if sl == "all":
        return True
    if sl == "vol_hi":
        return v is not None and v >= 1.5
    if sl == "vol_lo":
        return v is not None and v < 1.0
    if sl == "strong":
        return loc >= 0.7
    if sl == "weak":
        return loc < 0.4
    if sl == "with":
        return rg is True
    if sl == "against":
        return rg is False
    if sl == "best":
        return v is not None and v >= 1.5 and loc >= 0.7 and rg is True
    return False


def _cell(rows: list[dict], v: str, sl: str, by_ev: dict) -> dict | None:
    filled = [t for t in rows if t["out"] != "nofill"]
    if not filled:
        return None
    bs = [b for t in filled for b in by_ev.get((t["ev"], v), [])]
    if sl in ("with", "against", "best"):
        want = sl != "against"
        bs = [b for b in bs if b["regime"] is want]
    n = len(filled)
    hit = sum(t["out"] == "target" for t in filled) / n * 100
    bhit = sum(b["out"] == "target" for b in bs) / len(bs) * 100 if bs else None
    r = statistics.mean(t["r"] for t in filled)
    br = statistics.mean(b["r"] for b in bs) if bs else None
    return {
        "n": n,
        "fill_pct": round(n / len(rows) * 100, 1),
        "target_pct": round(hit, 1),
        "base_target_pct": round(bhit, 1) if bhit is not None else None,
        "edge": round(hit - bhit, 1) if bhit is not None else None,
        "avg_r": round(r, 3),
        "base_avg_r": round(br, 3) if br is not None else None,
    }


def summarize(trades: list[dict], base: list[dict]) -> dict:
    """pattern → variant → slice → numbers and a verdict. A regime slice is
    compared with baseline days in the SAME regime, so a market filter can't
    take credit for the market's own drift."""
    by_ev: dict[tuple[str, str], list[dict]] = {}
    for b in base:
        by_ev.setdefault((b["ev"], b["var"]), []).append(b)
    out: dict = {}
    for p in cp.PATTERNS:
        for v in VARIANTS:
            for sl, _ in SLICES:
                rows = [t for t in trades if t["pattern"] == p and t["var"] == v and _in(sl, t)]
                cell = _cell(rows, v, sl, by_ev)
                if cell is None:
                    continue
                passes = (
                    cell["n"] >= MIN_N
                    and cell["edge"] is not None
                    and cell["edge"] >= EDGE_MIN
                    and cell["base_avg_r"] is not None
                    and cell["avg_r"] > cell["base_avg_r"]
                )
                halves = [
                    [t for t in rows if zlib.crc32(t["code"].encode()) % 2 == 0],
                    [t for t in rows if zlib.crc32(t["code"].encode()) % 2 == 1],
                    [t for t in rows if t["d"] <= SPLIT_DATE],
                    [t for t in rows if t["d"] > SPLIT_DATE],
                ]
                parts = [_cell(h, v, sl, by_ev) for h in halves]
                agree = all(
                    c is not None
                    and c["n"] >= SPLIT_N
                    and c["edge"] is not None
                    and c["edge"] >= SPLIT_MIN
                    and c["base_avg_r"] is not None
                    and c["avg_r"] > c["base_avg_r"]
                    for c in parts
                )
                cell["verdict"] = ("edge" if agree else "promising") if passes else None
                cell["loses_less"] = bool(cell["verdict"] and cell["avg_r"] < 0)
                cell["splits"] = [None if c is None else {"n": c["n"], "edge": c["edge"], "avg_r": c["avg_r"], "base_avg_r": c["base_avg_r"]} for c in parts]
                out.setdefault(p, {}).setdefault(v, {})[sl] = cell
    return out


def best(summary: dict) -> list[dict]:
    """Every cell with a verdict, winners first (a positive R before a smaller
    loss, then edge before promising, then the R gain over its baseline)."""
    rows = []
    for p, vs in summary.items():
        for v, sls in vs.items():
            for sl, c in sls.items():
                if c.get("verdict"):
                    rows.append({"pattern": p, "variant": v, "slice": sl, **c})
    rows.sort(key=lambda c: (c["loses_less"], c["verdict"] != "edge", -(c["avg_r"] - (c["base_avg_r"] or 0))))
    return rows
