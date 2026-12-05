"""Stated levels: did the price levels a source NAMED work as a trade?

Source Accuracy scores a call's direction (a 0.5 x ATR first-touch barrier).
This scores the plan the presenter actually gave: their entry, their stop and
their target (resistance for a bullish call, support for a bearish one), read
from the call's level card. The levels are free text ("$184.3附近", "跌破
1050", "609-703回撤区"), so:
  * a stop / target is the first number in its text
  * the entry is whichever number named for it (the entry text, else the
    support for a bullish call / resistance for a bearish one) sits nearest
    the price while still on the right side of the stop; a card that names no
    usable entry ("长线可买", "强势股可追", or support == stop) is a buy at the
    next open with their stop
  * any level more than MAX_AWAY from the price is not a price at all
    ("跌破10日均线" is a moving average, not a $10 stop)
  * no target named: a 2R target is assumed

The trade, without look-ahead (the sources publish after the close):
  * from the first session after the call, the entry is a resting order for
    FILL_DAYS sessions: a buy limit when price is above it (a dip-buy), a buy
    stop when price is below it (a breakout buy), mirrored for a bearish call;
    a gap through it fills at that session's open
  * once filled it runs up to HORIZON sessions: the stop is checked before the
    target inside a bar (the conservative read), a fill bar can already stop
  * scored in R (the move over the entry-to-stop risk)

A level plan can look good just because of its geometry, so each fill also
draws BASE_DRAWS random sessions of the same ticker with the SAME target and
stop distances. Pure functions; the sweep lives in source_calls_service.
"""
from __future__ import annotations

import random
import re
import zlib

from .force_strike_service import Bar

FILL_DAYS = 21
HORIZON = 60
MAX_AWAY = 0.30
BASE_DRAWS = 5
MIN_PLANS = 10  # decided plans a source needs before its row means anything
DEFAULT_R = 2.0  # the target assumed when a card names none

_NUM = re.compile(r"\d+(?:\.\d+)?")


def first_num(text: str | None) -> float | None:
    m = _NUM.search((text or "").replace(",", ""))
    return float(m.group()) if m else None


def all_nums(text: str | None) -> list[float]:
    return [float(x) for x in _NUM.findall((text or "").replace(",", ""))]


def stated(plan: dict, stance: str) -> dict | None:
    """The raw level text of a plan card and its first numbers (no price check
    yet: that needs the price at the call). None = nothing usable."""
    if stance not in ("bullish", "bearish"):
        return None
    bull = stance == "bullish"
    raw = {k: (plan.get(k) or "").strip() for k in ("entry", "stop", "support", "resistance")}
    entries = all_nums(raw["entry"]) or all_nums(raw["support"] if bull else raw["resistance"])
    stop = first_num(raw["stop"])
    target = first_num(raw["resistance"] if bull else raw["support"])
    if stop is None:
        return None  # no stop, no plan to score
    return {"entries": entries, "stop": stop, "target": target, "raw": {k: v for k, v in raw.items() if v}}


def _anchor(bars: list[Bar], call_date: str) -> int | None:
    return next((i for i, b in enumerate(bars) if b.d > call_date), None)


def _run(bars: list[Bar], k: int, f: float, bull: bool, stop: float, target: float | None, first: bool) -> tuple[str, int, float] | None:
    """(outcome, exit bar, R) from a fill at `f` on bar k, or None while the
    horizon is still running."""
    risk = abs(f - stop)
    sgn = 1 if bull else -1
    start = k if first else k + 1
    for j in range(start, min(len(bars), k + 1 + HORIZON)):
        b = bars[j]
        if (b.l <= stop) if bull else (b.h >= stop):
            return "stop", j, -1.0
        if target is not None and ((b.h >= target) if bull else (b.l <= target)):
            return "target", j, (target - f) * sgn / risk
    if k + HORIZON >= len(bars):
        return None
    return "expired", k + HORIZON, (bars[k + HORIZON].c - f) * sgn / risk


def evaluate(bars: list[Bar], call_date: str, stance: str, lv: dict, rng: random.Random | None = None) -> dict | None:
    """Play one call's stated levels. None = not decidable yet (no session
    after the call). Otherwise a compact record: o = target | stop | expired |
    open (filled, still running) | waiting (entry window still open) | nofill |
    bad (levels that can't be a plan at that price)."""
    a = _anchor(bars, call_date)
    if a is None:
        return None
    bull = stance == "bullish"
    px = bars[a].o or bars[a].c
    s, t = lv.get("stop"), lv.get("target")
    near = lambda v: v is not None and px > 0 and abs(v / px - 1) <= MAX_AWAY  # noqa: E731
    if not near(s):
        return {"o": "bad", "why": "the stop is too far from the price to be a price"}
    right = lambda v: (v > s) if bull else (v < s)  # noqa: E731
    opts = [v for v in lv.get("entries", []) if near(v) and right(v)]
    market = not opts
    if market:
        if not right(px):
            return {"o": "bad", "why": "the stop is already beyond the price"}
        e = px  # no usable entry named: buy at the next open
    else:
        e = min(opts, key=lambda v: abs(v - px))
    if not near(t) or (t is not None and ((t <= e) if bull else (t >= e))):
        t = None  # a target behind the entry, or not a price, is no target
    # No target named: a standard 2R one, so every plan is a bounded trade (an
    # open-ended "hold until stopped" made the R average a few huge outliers).
    t2r = t is None
    if t2r:
        t = e + DEFAULT_R * (e - s) if bull else e - DEFAULT_R * (s - e)
    rec: dict = {"e": round(e, 4), "s": round(s, 4), "t": round(t, 4), "t2r": t2r, "m": market}
    # the resting entry order (a market entry fills on the first session)
    dip = (px > e) if bull else (px < e)
    fill_i = fill = None
    if market:
        fill_i, fill = a, px
    for k in range(a, min(len(bars), a + FILL_DAYS)) if not market else ():
        b = bars[k]
        if dip and ((b.l <= e) if bull else (b.h >= e)):
            fill_i, fill = k, (min(b.o, e) if bull else max(b.o, e))
            break
        if not dip and ((b.h >= e) if bull else (b.l <= e)):
            fill_i, fill = k, (max(b.o, e) if bull else min(b.o, e))
            break
    if fill_i is None:
        rec["o"] = "waiting" if a + FILL_DAYS > len(bars) else "nofill"
        return rec
    rec["fd"] = bars[fill_i].d
    rec["fp"] = round(fill, 4)
    if (fill <= s) if bull else (fill >= s):
        rec.update(o="stop", d=bars[fill_i].d, r=-1.0)  # gapped straight through
    else:
        res = _run(bars, fill_i, fill, bull, s, t, True)
        if res is None:
            rec["o"] = "open"
            return rec
        rec.update(o=res[0], d=bars[res[1]].d, r=round(res[2], 3))
    # same-geometry random baseline (decided fills only)
    rng = rng or random.Random(zlib.crc32(f"{call_date}|{stance}|{e}".encode()))
    sp = s / fill
    tp = None if t is None else t / fill
    hits = n = 0
    rsum = 0.0
    lo, hi = 20, len(bars) - HORIZON - 1
    if hi > lo:
        for _ in range(BASE_DRAWS):
            j = rng.randrange(lo, hi)
            c = bars[j].c
            r = _run(bars, j, c, bull, c * sp, None if tp is None else c * tp, False)
            if r is None:
                continue
            n += 1
            hits += r[0] == "target"
            rsum += r[2]
    rec.update(bt=hits, bn=n, br=round(rsum, 3))
    return rec


def pending(rec: dict | None) -> bool:
    return rec is None or rec.get("o") in ("open", "waiting")


def summarize(recs: list[dict]) -> dict:
    """One source's level plans: how many filled, and how the fills ended,
    against the same-geometry baseline."""
    plans = [r for r in recs if r and r.get("o") not in (None, "bad")]
    filled = [r for r in plans if r.get("o") in ("target", "stop", "expired")]
    nofill = sum(r.get("o") == "nofill" for r in plans)
    out = {
        "plans": len(plans),
        "bad": sum(1 for r in recs if r and r.get("o") == "bad"),
        "decided": len(filled),
        "nofill": nofill,
        "open": sum(r.get("o") in ("open", "waiting") for r in plans),
        "fill_pct": round(len(filled) / (len(filled) + nofill) * 100, 1) if filled or nofill else None,
        "target_pct": None,
        "stop_pct": None,
        "avg_r": None,
        "base_target_pct": None,
        "base_avg_r": None,
        "edge": None,
        "enough": len(filled) >= MIN_PLANS,
    }
    if filled:
        out["target_pct"] = round(sum(r["o"] == "target" for r in filled) / len(filled) * 100, 1)
        out["stop_pct"] = round(sum(r["o"] == "stop" for r in filled) / len(filled) * 100, 1)
        out["avg_r"] = round(sum(r["r"] for r in filled) / len(filled), 3)
        bn = sum(r.get("bn", 0) for r in filled)
        if bn:
            out["base_target_pct"] = round(sum(r.get("bt", 0) for r in filled) / bn * 100, 1)
            out["base_avg_r"] = round(sum(r.get("br", 0) for r in filled) / bn, 3)
            out["edge"] = round(out["target_pct"] - out["base_target_pct"], 1)
    return out
