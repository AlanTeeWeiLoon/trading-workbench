"""Trade Autopsy - every closed position, graded from its own chart.

The Trade Review (review_service) grades a trade against the PLAN written when
it was opened. Most real trades have no plan, so this module reads the plan off
the chart instead and asks the questions a coach would:

- the ENTRY: was it a setup (one of the app's strategies firing, a pullback in
  an uptrend, a breakout on volume) or a chase (far above the 20-day line after
  a run, RSI hot, bought into a big green day near its high), or a falling
  knife / a buy against the trend? Did a video source call it first?
- the EXIT: was there a stop order? Did it sell too early (it kept running),
  give back most of a good run, let a winner turn into a loser, hold a loser
  too long, or get shaken out right at the low?
- the ALTERNATIVES: what a 3xATR trailing stop, a close-below-EMA20 exit, a
  fixed 2R target and a plain 20-day hold would have made on the same entry.

A position is one campaign: from flat, through every add and trim, back to
flat (FIFO round trips split one decision into many lots). Everything is read
from cached daily bars (never a download - the moomoo history quota); a stock
without cached bars still shows its P&L, just ungraded. Pure SQLite.

The flag thresholds are a coach's rules of thumb, not fitted numbers: the page
shows how each flag actually split YOUR results (win rate with vs without, and
the sample size), so a rule earns its place by the evidence, not by assertion.
"""
from __future__ import annotations

import logging
import math
import random
import threading
import time
from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.models import CachedOrder, SourceCall
from . import splits
from .bounce_service import atr_series, ema_series
from .force_strike_service import Bar
from .kline_service import read_cached
from .tech_signals import rsi_series

BUY_SIDES = {"BUY", "BUY_BACK"}
SELL_SIDES = {"SELL", "SELL_SHORT"}
STOP_TYPES = {"STOP", "STOP_LIMIT", "TRAILING_STOP", "TRAILING_STOP_LIMIT"}
EPS = 1e-6

# ---- rule-of-thumb thresholds (see the module note) -------------------------
EXT_ATR = 3.0  # entry this many ATRs above EMA20 = stretched
EXT_ATR_HARD = 4.0  # ...this far is a chase on its own
RUN5_ATR = 4.0  # moved this many ATRs in the 5 days before buying
RSI_HOT = 75.0
DAY_POS_HIGH = 0.8  # bought in the top 20% of the day's range
BIG_DAY_PCT = 5.0
EARLY_RUN_ATR = 2.0  # rose this many ATRs within 10 days of the sale
GAVE_BACK_MFE_ATR = 3.0
GAVE_BACK_KEEP = 0.4  # kept under 40% of the best open gain
TURNED_MFE_ATR = 2.0
CUT_FAST_ATR = 1.5
BIG_LOSS_ATR = 3.0
BIG_LOSS_PCT = 15.0
MAX_LOSS_ATR = 2.0  # the "cut losses" rule
MAX_LOSS_PCT = 8.0
SOURCE_DAYS = 10  # a source call this many days before the buy counts

STRATEGY_LABEL = {
    "bounce": "Bounce",
    "bfb": "Breakout From Base",
    "force_strike": "Force Strike",
    "thirty_turn": "Thirty Turn",
}

log = logging.getLogger(__name__)
_cache: dict[str, tuple[tuple, dict]] = {}
_lock = threading.Lock()


def _d(ts: str | None) -> date | None:
    try:
        return datetime.strptime((ts or "")[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def _r(v: float | None, n: int = 2) -> float | None:
    return None if v is None or (isinstance(v, float) and math.isnan(v)) else round(v, n)


# ---- 1. positions -------------------------------------------------------------


def positions(session: Session, account: str) -> list[dict]:
    """Fills grouped into campaigns (flat -> flat), split-adjusted. A sell with
    nothing bought in the archive (shares bought before the order history
    starts) is skipped rather than read as a short."""
    fills = (
        session.execute(
            select(CachedOrder).where(
                CachedOrder.account == account,
                CachedOrder.dealt_qty.is_not(None),
                CachedOrder.dealt_qty > 0,
            )
        )
        .scalars()
        .all()
    )
    fills = sorted(fills, key=lambda o: (o.updated_time or o.create_time or "", o.order_id))
    net: dict[str, float] = defaultdict(float)
    open_pos: dict[str, dict] = {}
    done: list[dict] = []
    ev: dict[str, list] = {}
    for f in fills:
        side = (f.trd_side or "").upper()
        if side not in BUY_SIDES and side not in SELL_SIDES:
            continue
        code = f.code
        qty = float(f.dealt_qty or 0)
        price = float(f.dealt_avg_price or 0)
        t = f.updated_time or f.create_time or ""
        if code not in ev:
            ev[code] = splits.cached(code)
        m = splits.factor_after(ev[code], t[:10]) if ev[code] else 1.0
        if m != 1.0:
            qty *= m
            price /= m
        signed = qty if side in BUY_SIDES else -qty
        cur = net[code]
        if abs(cur) < EPS:
            if side == "SELL":  # selling shares bought before the archive
                continue
            open_pos[code] = {
                "id": f.order_id, "code": code, "name": f.stock_name,
                "direction": "LONG" if signed > 0 else "SHORT", "fills": [], "fee": 0.0,
            }
        p = open_pos[code]
        long = p["direction"] == "LONG"
        opening = (signed > 0) == long
        if not opening and qty > abs(cur) + EPS:  # closes more than is open
            qty = abs(cur)
            signed = -cur
        p["fills"].append({
            "side": "open" if opening else "close", "qty": qty, "price": price, "time": t,
            "type": (f.order_type or "").upper(), "order_id": f.order_id,
        })
        p["fee"] += float(f.fee or 0)
        p["name"] = p["name"] or f.stock_name
        net[code] = cur + signed
        if abs(net[code]) < EPS:
            net[code] = 0.0
            done.append(open_pos.pop(code))
    for p in done:
        _money(p)
    still = []
    for p in open_pos.values():
        _money(p)
        p["status"] = "open"
        still.append(p)
    for p in done:
        p["status"] = "closed"
    return done + still


def _money(p: dict) -> None:
    opens = [f for f in p["fills"] if f["side"] == "open"]
    closes = [f for f in p["fills"] if f["side"] == "close"]
    oq = sum(f["qty"] for f in opens)
    cq = sum(f["qty"] for f in closes)
    cost = sum(f["qty"] * f["price"] for f in opens)
    proceeds = sum(f["qty"] * f["price"] for f in closes)
    p["avg_entry"] = cost / oq if oq else None
    p["avg_exit"] = proceeds / cq if cq else None
    p["first_entry"] = opens[0]["price"] if opens else None
    p["entry_time"] = opens[0]["time"] if opens else None
    p["exit_time"] = closes[-1]["time"] if closes else None
    p["exit_type"] = closes[-1]["type"] if closes else None
    p["adds"] = max(0, len(opens) - 1)
    p["trims"] = max(0, len(closes) - 1)
    sign = 1 if p["direction"] == "LONG" else -1
    if cq and oq:
        # realized on the closed shares, at the blended entry
        p["pnl"] = sign * (proceeds - p["avg_entry"] * cq) - p["fee"]
        p["ret_pct"] = sign * (p["avg_exit"] / p["avg_entry"] - 1) * 100 - (p["fee"] / cost * 100 if cost else 0)
    else:
        p["pnl"], p["ret_pct"] = 0.0, None
    p["max_cost"] = cost


# ---- 2. the chart around one position ----------------------------------------


def _bars(session: Session, code: str, d0: date) -> list[Bar]:
    rows = read_cached(session, code, (d0 - timedelta(days=420)).isoformat())
    return [
        Bar(r.time_key[:10], r.open, r.high, r.low, r.close, r.volume or 0.0)
        for r in rows
        if None not in (r.open, r.high, r.low, r.close)
    ]


def _idx(bars: list[Bar], day: str) -> int | None:
    for i, b in enumerate(bars):
        if b.d >= day:
            return i
    return None


def _sma(xs: list[float], end: int, n: int) -> float | None:
    if end + 1 < n:
        return None
    return sum(xs[end + 1 - n : end + 1]) / n


def _strategies(bars: list[Bar], code: str, i: int) -> list[str]:
    """App strategies whose signal completed on the entry bar or the 3 before
    (detectors only look back, so the series is cut at the entry bar)."""
    from . import bfb_service, bounce_service, force_strike_service, thirty_turn_service

    seg = bars[: i + 1]
    out = []
    for sid, fn in (
        ("bounce", lambda: bounce_service.find_all(seg, code, "DAY", direction="LONG")),
        ("bfb", lambda: bfb_service.find_all(seg, code, "DAY")),
        ("force_strike", lambda: force_strike_service.find_all(seg, code, "DAY")),
        ("thirty_turn", lambda: thirty_turn_service.find_all(seg, code, "DAY")),
    ):
        try:
            hits = fn()
        except Exception:  # noqa: BLE001 - one detector must not sink the review
            continue
        if any(i - 3 <= k <= i for _, k in hits):
            out.append(sid)
    return out


def _sources(session: Session, code: str, d0: date, long: bool) -> list[dict]:
    lo = (d0 - timedelta(days=SOURCE_DAYS)).isoformat()
    rows = session.execute(
        select(SourceCall).where(
            SourceCall.code == code, SourceCall.call_date >= lo, SourceCall.call_date <= d0.isoformat()
        )
    ).scalars()
    want = "bullish" if long else "bearish"
    seen: dict[str, str] = {}
    for r in rows:
        if r.stance == want:
            seen[r.source] = max(seen.get(r.source, ""), r.call_date)
    return [{"source": s, "date": d} for s, d in sorted(seen.items(), key=lambda kv: kv[1], reverse=True)]


def _entry(bars: list[Bar], i: int, price: float, atr: list, ema20: list, rsi: list) -> dict:
    """Context the day of the buy, read from the bars BEFORE it (the buy was
    intraday) plus where in that day's range the fill landed."""
    closes = [b.c for b in bars]
    p = i - 1
    a = atr[p] or None
    e20 = ema20[p]
    s50, s200 = _sma(closes, p, 50), _sma(closes, p, 200)
    prev = closes[p]
    b = bars[i]
    ext = (price - e20) / a if a and e20 else None
    run5 = (price - closes[p - 5]) / a if a and p >= 5 else None
    run5_pct = (price / closes[p - 5] - 1) * 100 if p >= 5 else None
    rng = b.h - b.l
    day_pos = (price - b.l) / rng if rng > 0 else None
    day_pct = (price / prev - 1) * 100
    gap = (b.o / prev - 1) * 100
    v20 = sum(x.v for x in bars[max(0, i - 20) : i]) / max(1, min(20, i))
    vol = b.v / v20 if v20 else None
    hi20 = max(x.h for x in bars[max(0, i - 20) : i]) if i else None
    if s50 and s200 and prev > s50 > s200:
        trend = "up"
    elif s50 and s200 and prev < s200 and s50 < s200:
        trend = "down"
    else:
        trend = "mixed"
    flags = []
    if ext is not None and ext >= EXT_ATR:
        flags.append(f"{ext:.1f} ATR above the 20-day line")
    if run5 is not None and run5 >= RUN5_ATR:
        flags.append(f"up {run5_pct:.0f}% in the 5 days before")
    if rsi[p] is not None and rsi[p] >= RSI_HOT:
        flags.append(f"RSI {rsi[p]:.0f}")
    if day_pct >= BIG_DAY_PCT and day_pos is not None and day_pos >= DAY_POS_HIGH:
        flags.append(f"bought a +{day_pct:.0f}% day near its high")
    fomo = len(flags) >= 2 or (ext is not None and ext >= EXT_ATR_HARD)
    near_line = any(
        (ema20[k] and bars[k].l <= ema20[k] + 0.5 * (atr[k] or 0))
        or ((s := _sma(closes, k, 50)) and bars[k].l <= s + 0.5 * (atr[k] or 0))
        for k in range(max(0, i - 3), i + 1)
    )
    pullback = trend == "up" and near_line and (ext is None or ext < 1.5)
    breakout = hi20 is not None and price > hi20 and (ext is None or ext < EXT_ATR) and (vol or 0) >= 1.3
    knife = trend == "down" and run5 is not None and run5 <= -3
    return {
        "trend": trend,
        "ext_atr": _r(ext),
        "run5_pct": _r(run5_pct, 1),
        "rsi": _r(rsi[p], 0),
        "day_pos": _r(day_pos),
        "day_pct": _r(day_pct, 1),
        "gap_pct": _r(gap, 1),
        "vol_ratio": _r(vol),
        "atr_pct": _r(a / prev * 100 if a else None),
        "fomo": fomo,
        "fomo_flags": flags,
        "pullback": pullback,
        "breakout": breakout,
        "knife": knife,
    }


def _classify(e: dict, strategies: list[str]) -> tuple[str, str]:
    """(entry type, grade good | fair | poor)."""
    if e["fomo"]:
        return "Chase", "poor"
    if strategies:
        return "Strategy Signal", "good"
    if e["knife"]:
        return "Falling Knife", "poor"
    if e["breakout"]:
        return "Breakout", "good"
    if e["pullback"]:
        return "Pullback", "good"
    if e["trend"] == "down":
        return "Against the Trend", "poor"
    return "No Clear Setup", "fair"


def _sim(bars: list[Bar], i: int, e: float, atr: list, ema20: list, mode: str, cap: int = 250) -> tuple[float, int, bool]:
    """Long-only alternative exit on the same entry: (return %, bars held,
    finished). The entry bar itself is skipped (the fill's place inside it is
    unknown); a gap through the stop fills at the open."""
    a0 = atr[i - 1] or atr[i] or e * 0.03
    stop = e - (1.5 if mode == "fixed2r" else 2.0) * a0
    target = e + 3.0 * a0 if mode == "fixed2r" else None
    hi = bars[i].h
    end = min(len(bars) - 1, i + cap)
    for j in range(i + 1, end + 1):
        b = bars[j]
        if mode == "hold20" and j - i >= 20:
            return (b.c / e - 1) * 100, j - i, True
        if b.l <= stop:
            return (min(b.o, stop) / e - 1) * 100, j - i, True
        if target is not None and b.h >= target:
            return (max(b.o, target) / e - 1) * 100, j - i, True
        if mode == "ema20" and ema20[j] is not None and b.c < ema20[j] and j + 1 <= end:
            return (bars[j + 1].o / e - 1) * 100, j + 1 - i, True
        hi = max(hi, b.h)
        if mode == "trail3" and atr[j]:
            stop = max(stop, hi - 3.0 * atr[j])
    return (bars[end].c / e - 1) * 100, end - i, False


def _exit(p: dict, bars: list[Bar], i: int, x: int, atr: list) -> dict:
    long = p["direction"] == "LONG"
    e = p["first_entry"]
    exit_px = p["avg_exit"] if p["trims"] == 0 else _last_close_px(p)
    a = atr[i - 1] or atr[i] or e * 0.03
    held = bars[i : x + 1]
    best = max(b.h for b in held) if long else min(b.l for b in held)
    worst = min(b.l for b in held) if long else max(b.h for b in held)
    sgn = 1 if long else -1
    mfe = sgn * (best - e)
    mae = sgn * (worst - e)
    after = bars[x + 1 : x + 11]
    run_after = (max(b.h for b in after) - exit_px) / a if after and long else None
    a10 = (bars[x + 10].c / exit_px - 1) * 100 * sgn if x + 10 < len(bars) else None
    a20 = (bars[x + 20].c / exit_px - 1) * 100 * sgn if x + 20 < len(bars) else None
    move = sgn * (exit_px - e)
    captured = move / mfe if mfe > 0 else None
    ret = p["ret_pct"] or 0.0
    loss_atr = -move / a if move < 0 else 0.0
    verdict, why = "Good Exit", ""
    if ret > 0:
        if run_after is not None and run_after >= EARLY_RUN_ATR and (a10 or 0) > 3:
            verdict, why = "Sold Too Early", f"it ran another {run_after:.1f} ATR within 10 days of the sale"
        elif mfe / a >= GAVE_BACK_MFE_ATR and captured is not None and captured < GAVE_BACK_KEEP:
            verdict, why = "Gave Back Gains", f"kept {captured * 100:.0f}% of a {mfe / e * 100:.0f}% best open gain"
        else:
            why = "took most of the move" if captured is not None and captured >= 0.6 else "a profit, with no big run left on the table"
    else:
        if mfe / a >= TURNED_MFE_ATR:
            verdict, why = "Winner Turned Loser", f"was up {mfe / e * 100:.0f}% ({mfe / a:.1f} ATR) before closing red"
            if move > 0 and p.get("adds"):
                why += " - the first buy still made money; the add near the top turned it into a loss"
        elif loss_atr >= BIG_LOSS_ATR or -ret >= BIG_LOSS_PCT:
            verdict, why = "Held Loser Too Long", f"lost {-ret:.0f}% ({loss_atr:.1f} ATR) before selling"
        elif after and long and max(b.h for b in after) >= e and loss_atr <= CUT_FAST_ATR * 1.5:
            verdict, why = "Shaken Out", "sold, then it was back above the entry within 10 days"
        elif loss_atr <= CUT_FAST_ATR:
            verdict, why = "Cut Quickly", f"a small loss ({loss_atr:.1f} ATR)"
        else:
            verdict, why = "Late Cut", f"lost {loss_atr:.1f} ATR - past the 2 ATR line"
    return {
        "verdict": verdict,
        "why": why,
        "mfe_pct": _r(mfe / e * 100, 1),
        "mae_pct": _r(mae / e * 100, 1),
        "mfe_atr": _r(mfe / a, 1),
        "loss_atr": _r(loss_atr, 1),
        "captured": _r(captured),
        "after10_pct": _r(a10, 1),
        "after20_pct": _r(a20, 1),
        "run_after_atr": _r(run_after, 1),
    }


def _last_close_px(p: dict) -> float:
    return [f for f in p["fills"] if f["side"] == "close"][-1]["price"]


def _had_stop(session: Session, account: str, p: dict) -> bool:
    """A stop / trailing-stop sell order for the stock (any status) from a few
    days before the buy (stops are often placed alongside the pending limit
    buy, before it fills) until the sale. A stop exit counts by itself."""
    if (p.get("exit_type") or "") in STOP_TYPES:
        return True
    d0 = _d(p["entry_time"])
    t0 = (d0 - timedelta(days=3)).isoformat() if d0 else ""
    t1 = p["exit_time"] or "9999"
    n = session.execute(
        select(func.count()).select_from(CachedOrder).where(
            CachedOrder.account == account,
            CachedOrder.code == p["code"],
            CachedOrder.order_type.in_(STOP_TYPES),
            CachedOrder.trd_side.in_(("SELL",) if p["direction"] == "LONG" else ("BUY_BACK", "BUY")),
            CachedOrder.create_time >= t0,
            CachedOrder.create_time <= t1[:19] + "~",
        )
    ).scalar()
    return bool(n)


STOP_KS = (0.5, 1.0, 1.5, 2.0, 2.5, 3.0)
REPLAY_EXTRA = 20  # a stopped-out trade the wider stop kept: held this many more days


def _swing_low(bars: list[Bar], i: int, n: int = 10) -> float:
    return min(b.l for b in bars[max(0, i - n) : i])


def _placed_stop(session: Session, account: str, p: dict, bars: list[Bar], i: int, a: float) -> dict | None:
    """The protective stop of this position: the FIRST stop / trailing-stop
    sell order under the buy price (from 3 days before the buy - stops often
    go in with the pending buy - until the sale), where it sat against the
    entry in % and ATR and against the 10-day swing low, and how many days
    after the buy it went in. A stop placed ABOVE the buy is a profit lock,
    counted separately (`locked`)."""
    d0 = _d(p["entry_time"])
    t0 = (d0 - timedelta(days=3)).isoformat() if d0 else ""
    rows = session.execute(
        select(CachedOrder).where(
            CachedOrder.account == account,
            CachedOrder.code == p["code"],
            CachedOrder.order_type.in_(STOP_TYPES),
            CachedOrder.trd_side == "SELL",
            CachedOrder.create_time >= t0,
            CachedOrder.create_time <= (p["exit_time"] or "9999")[:19] + "~",
        ).order_by(CachedOrder.create_time)
    ).scalars().all()
    e = p["first_entry"]
    ev = None
    found, locked = None, False
    for row in rows:
        trailing = (row.order_type or "").startswith("TRAILING")
        ratio = (row.trail_type or "").upper() == "RATIO"
        if trailing:
            if not row.trail_value:
                continue
            price = e - (e * row.trail_value / 100 if ratio else row.trail_value)
        else:
            if not row.aux_price:
                continue
            if ev is None:
                ev = splits.cached(p["code"])
            m = splits.factor_after(ev, (row.create_time or "")[:10]) if ev else 1.0
            price = row.aux_price / m
        if price >= e:
            locked = True
            continue
        found = (row, trailing, ratio, price)
        break
    if found is None:
        return {"kind": "lock_only", "locked": True} if locked else None
    row, trailing, ratio, price = found
    swing = _swing_low(bars, i)
    placed = _d(row.create_time)
    return {
        "after_days": max(0, (placed - d0).days) if placed and d0 else None,
        "locked": locked,
        "kind": "trailing" if trailing else "fixed",
        "price": _r(price, 4),
        "dist_pct": _r((e - price) / e * 100, 2),
        "dist_atr": _r((e - price) / a, 2),
        "below_swing": price < swing,
        "swing_low": _r(swing, 4),
        "trail": (f"{row.trail_value:g}%" if ratio else f"${row.trail_value:g}") if trailing else None,
    }


def _stop_replay(bars: list[Bar], i: int, x: int, p: dict, a: float, exit_kind: str | None) -> dict:
    """The same trade with a fixed stop k ATR under the first buy (and one
    just under the 10-day swing low): out at the stop if a low reaches it
    before your sale (a gap through fills at the open), else your own exit.
    A trade YOUR stop closed that the wider stop would have kept is held up
    to REPLAY_EXTRA more days (out at the stop or that day's close) - the
    replay can't know what you would have done next."""
    e = p["first_entry"]
    actual = p["ret_pct"] or 0.0
    stopped_out = exit_kind in ("Stop Order", "Trailing Stop")
    out = {}
    levels = [(f"{k:g}", e - k * a) for k in STOP_KS] + [("swing", _swing_low(bars, i) - 0.1 * a)]
    for key, lvl in levels:
        ret, hit = None, False
        for j in range(i + 1, x + 1):
            if bars[j].l <= lvl:
                ret, hit = (min(bars[j].o, lvl) / e - 1) * 100, True
                break
        if ret is None and stopped_out:
            end = min(len(bars) - 1, x + REPLAY_EXTRA)
            for j in range(x + 1, end + 1):
                if bars[j].l <= lvl:
                    ret, hit = (min(bars[j].o, lvl) / e - 1) * 100, True
                    break
            if ret is None:
                ret = (bars[end].c / e - 1) * 100
        r = actual if ret is None else ret
        risk = (e - lvl) / e * 100  # % at risk to this stop = 1R
        out[key] = {"ret": _r(r, 2), "hit": hit, "r": _r(r / risk, 2) if risk > 0 else None}
    return out


BRACKET_KS = (1.5, 2.0, 2.5, 3.0)
BRACKET_HOLD = 60  # trading days; neither leg hit by then -> out at that close


def _planned_target(session: Session, account: str, p: dict, d: float) -> float | None:
    """The take-profit limit placed with the buy (same day, above the entry),
    in R of the real stop - the other leg of a bracket."""
    day = (p["entry_time"] or "")[:10]
    rows = session.execute(
        select(CachedOrder.price).where(
            CachedOrder.account == account, CachedOrder.code == p["code"], CachedOrder.trd_side == "SELL",
            CachedOrder.order_type.in_(("NORMAL", "LIMIT", "ABSOLUTE_LIMIT")),
            CachedOrder.create_time >= day, CachedOrder.create_time < day + "~",
        ).order_by(CachedOrder.create_time)
    ).scalars().all()
    e = p["first_entry"]
    return next(((px - e) / d for px in rows if px and px > e), None)


def _bracket_sim(bars: list[Bar], i: int, e: float, d: float, t_r: float, hold: int = BRACKET_HOLD) -> tuple[float, str]:
    """One bracket on daily bars from the day AFTER the fill (this rule
    reproduced 36 of 36 real stop / target outcomes; counting the fill day
    got 35). A gap through a leg fills at the open; both legs in one bar ->
    the stop (a daily bar can't tell the order). -> (R, how)."""
    stop, tgt = e - d, e + t_r * d
    end = min(len(bars) - 1, i + hold)
    for j in range(i + 1, end + 1):
        b = bars[j]
        if b.o <= stop:
            return (b.o - e) / d, "stop"
        if b.l <= stop:
            return -1.0, "stop"
        if b.o >= tgt:
            return (b.o - e) / d, "target"
        if b.h >= tgt:
            return t_r, "target"
    return (bars[end].c - e) / d, "time"


def _bracket_replay(session: Session, account: str, p: dict, bars: list[Bar], i: int, a: float, stop: dict | None,
                    exit_kind: str | None) -> dict | None:
    """A bracket trade (fixed stop + take-profit limit placed with the buy)
    replayed whole: your stop and target, then k ATR stops with the target
    moved to the same R (shares = the same dollar risk / the wider stop) and
    with the target left at your price. Unlike `_stop_replay`, a wider stop
    also has to reach a wider target."""
    if not stop or stop.get("kind") != "fixed":
        return None
    e = p["first_entry"]
    d = e - stop["price"]
    t_r = _planned_target(session, account, p, d) if d > 0 else None
    if not t_r:
        return None
    r, how = _bracket_sim(bars, i, e, d, t_r)
    opens = [f for f in p["fills"] if f["side"] == "open"]
    risk = opens[0]["qty"] * d
    last = [f for f in p["fills"] if f["side"] == "close"][-1]["price"]
    real = "stop" if exit_kind == "Stop Order" else "target" if abs(last - (e + t_r * d)) / e < 0.004 else None
    out = {"t_r": _r(t_r, 2), "risk": _r(risk, 2), "real_r": _r(p["pnl"] / risk, 3) if risk else None,
           "real": real, "yours": {"r": _r(r, 3), "how": how}}
    for k in BRACKET_KS:
        dk = k * a
        rk, hk = _bracket_sim(bars, i, e, dk, t_r)
        rp, hp = _bracket_sim(bars, i, e, dk, t_r * d / dk)
        out[f"{k:g}"] = {"r": _r(rk, 3), "how": hk}
        out[f"{k:g}p"] = {"r": _r(rp, 3), "how": hp}
    return out


def _boot(diff: list[float], n: int = 4000) -> tuple[float, float, float]:
    """Paired bootstrap of the mean difference -> (2.5%, 97.5%, share > 0).
    Fixed seed, so the page doesn't flicker between builds."""
    rnd = random.Random(7)
    k = len(diff)
    ms = sorted(sum(diff[rnd.randrange(k)] for _ in range(k)) / k for _ in range(n))
    return ms[int(0.025 * n)], ms[int(0.975 * n)], sum(1 for m in ms if m > 0) / n


def _bracket_study(graded: list[dict]) -> dict | None:
    """Your bracket against wider ones on the same entries, same dollar risk.
    A distance is only `proven` when the 95% range of its edge over your own
    stop stays above zero AND the edge survives dropping its 3 best trades."""
    ts = [t for t in graded if t.get("bracket")]
    if len(ts) < 10:
        return None
    risks = sorted(t["bracket"]["risk"] for t in ts if t["bracket"]["risk"])
    risk = risks[len(risks) // 2] if risks else None
    real = [t for t in ts if t["bracket"]["real"]]
    agree = sum(1 for t in real if t["bracket"]["real"] == t["bracket"]["yours"]["how"])
    base = [t["bracket"]["yours"]["r"] for t in ts]

    def row(key: str, label: str) -> dict:
        rs = [t["bracket"][key]["r"] for t in ts]
        gw = sum(x for x in rs if x > 0)
        gl = -sum(x for x in rs if x < 0)
        out = {"key": key, "label": label, "trades": len(rs), "win_rate": _r(sum(1 for x in rs if x > 0) / len(rs), 3),
               "avg_r": _r(sum(rs) / len(rs), 3), "pf": _r(gw / gl, 2) if gl else None,
               "stopped": sum(1 for t in ts if t["bracket"][key]["how"] == "stop"),
               "dollars": _r(sum(rs) * risk, 0) if risk else None}
        if key != "yours":
            diff = [a - b for a, b in zip(rs, base)]
            lo, hi, pb = _boot(diff)
            rest = sorted(diff, reverse=True)[3:]
            out.update(edge=_r(sum(diff) / len(diff), 3), lo=_r(lo, 3), hi=_r(hi, 3), p_better=_r(pb, 3),
                       edge_wo_top3=_r(sum(rest) / len(rest), 3) if rest else None,
                       proven=lo > 0 and bool(rest) and sum(rest) / len(rest) > 0)
        return out

    rows = [row("yours", "Your Stop + Your Target")]
    for k in BRACKET_KS:
        rows.append(row(f"{k:g}", f"{k:g} ATR, Target at Same R"))
        rows.append(row(f"{k:g}p", f"{k:g} ATR, Target at Your Price"))
    proven = [r for r in rows if r.get("proven")]
    best = max(rows[1:], key=lambda r: r["avg_r"])
    half = sorted(ts, key=lambda t: t["entry_time"] or "")
    h = len(half) // 2
    halves = [{"label": lbl, "trades": len(g),
               "yours": _r(sum(t["bracket"]["yours"]["r"] for t in g) / len(g), 3),
               "best": _r(sum(t["bracket"][best["key"]]["r"] for t in g) / len(g), 3)}
              for lbl, g in (("Earlier Half", half[:h]), ("Later Half", half[h:])) if g]
    return {"trades": len(ts), "risk": risk, "hold_cap": BRACKET_HOLD, "validated": agree, "validated_of": len(real),
            "rows": rows, "best": best["key"], "pick": max(proven, key=lambda r: r["avg_r"])["key"] if proven else None,
            "halves": halves, "your_target_r": _r(sorted(t["bracket"]["t_r"] for t in ts)[len(ts) // 2], 2)}


def _rules(p: dict) -> list[dict]:
    e, x = p.get("entry") or {}, p.get("exit") or {}
    long_loss = (p["ret_pct"] or 0) < 0
    out = [
        {"key": "no_chase", "label": "Didn't Chase", "ok": None if not e else not e.get("fomo"),
         "why": "; ".join(e.get("fomo_flags") or []) if e.get("fomo") else ""},
        {"key": "with_trend", "label": "Traded With the Trend", "ok": None if not e else e.get("trend") != "down",
         "why": "bought below a falling 200-day line" if e.get("trend") == "down" else ""},
        {"key": "stop", "label": "Protective Stop Placed", "ok": p.get("had_stop"),
         "why": "" if p.get("had_stop") else "no stop order between the buy and the sale"},
        {"key": "cut_loss", "label": "Loss Kept Small", "ok": None if not long_loss else
         ((x.get("loss_atr") or 0) <= MAX_LOSS_ATR and -(p["ret_pct"] or 0) <= MAX_LOSS_PCT),
         "why": f"lost {-(p['ret_pct'] or 0):.0f}%" if long_loss else ""},
        {"key": "protect_win", "label": "Didn't Let a Winner Turn Red", "ok": None if not x else
         x.get("verdict") != "Winner Turned Loser", "why": x.get("why") if x.get("verdict") == "Winner Turned Loser" else ""},
        {"key": "no_avg_down", "label": "Didn't Average Down", "ok": not p.get("averaged_down"),
         "why": "added below the first buy while losing" if p.get("averaged_down") else ""},
    ]
    return out


def _lesson(p: dict) -> str:
    e, x = p.get("entry"), p.get("exit")
    if not e or not x:
        return "No cached chart for this stock - P&L only."
    good_in = e["grade"] == "good"
    v = x["verdict"]
    if e["type"] == "Chase":
        head = "Chased an extended move"
    elif e["type"] == "Falling Knife":
        head = "Caught a falling knife"
    elif e["type"] == "Against the Trend":
        head = "Bought against the trend"
    elif good_in:
        head = f"Good entry ({e['type'].lower()})"
    else:
        head = "Entry without a clear setup"
    tail = {
        "Sold Too Early": "but sold too early - a trailing stop would have stayed in",
        "Gave Back Gains": "and gave back most of the run - lock gains with a trailing stop",
        "Winner Turned Loser": "and let a winner turn into a loss - move the stop to breakeven once up 2 ATR",
        "Held Loser Too Long": "and held the loser too long - cut at 2 ATR / 8%",
        "Late Cut": "and cut the loss late",
        "Shaken Out": "and was shaken out at the low - the stop was too tight",
        "Cut Quickly": "and cut the loss quickly - that is the rule working",
        "Good Exit": "and exited well",
    }[v]
    return f"{head}, {tail}."


# ---- 3. the whole account ----------------------------------------------------


def _analyse(session: Session, account: str, p: dict) -> dict:
    out = {k: p[k] for k in ("id", "code", "name", "direction", "status", "avg_entry", "avg_exit", "first_entry",
                             "entry_time", "exit_time", "exit_type", "adds", "trims", "pnl", "ret_pct")}
    out["avg_entry"], out["avg_exit"], out["first_entry"] = _r(p["avg_entry"], 4), _r(p["avg_exit"], 4), _r(p["first_entry"], 4)
    out["pnl"], out["ret_pct"] = _r(p["pnl"]), _r(p["ret_pct"])
    d0, d1 = _d(p["entry_time"]), _d(p["exit_time"])
    out["hold_days"] = (d1 - d0).days if d0 and d1 else None
    out["win"] = (p["ret_pct"] or 0) > 0
    opens = [f for f in p["fills"] if f["side"] == "open"]
    out["averaged_down"] = any(
        f["price"] < opens[0]["price"] * 0.97 for f in opens[1:]
    ) if p["direction"] == "LONG" else False
    out["fills"] = [{k: f[k] for k in ("side", "qty", "price", "time", "type")} for f in p["fills"]]
    out["had_stop"] = _had_stop(session, account, p) if p["status"] == "closed" else None
    out["exit_kind"] = (
        "Trailing Stop" if (p["exit_type"] or "").startswith("TRAILING") else
        "Stop Order" if p["exit_type"] in ("STOP", "STOP_LIMIT") else "Manual"
    ) if p["status"] == "closed" else None
    out["sources"] = _sources(session, p["code"], d0, p["direction"] == "LONG") if d0 else []
    out["entry"] = out["exit"] = out["alt"] = out["stop"] = out["stop_cf"] = out["mae_atr"] = out["bracket"] = None
    out["chart"] = False
    if d0 and p["status"] == "closed" and p["direction"] == "LONG":
        bars = _bars(session, p["code"], d0)
        i = _idx(bars, d0.isoformat())
        x = _idx(bars, d1.isoformat()) if d1 else None
        if i is not None and x is not None and i >= 60 and bars[i].d <= d0.isoformat() and bars[x].d <= d1.isoformat():
            closes = [b.c for b in bars]
            atr = atr_series(bars, 14)
            ema20 = ema_series(closes, 20)
            rsi = rsi_series(closes, 14)
            e = _entry(bars, i, p["first_entry"], atr, ema20, rsi)
            strat = _strategies(bars, p["code"], i)
            typ, grade = _classify(e, strat)
            e.update(type=typ, grade=grade, strategies=[STRATEGY_LABEL[s] for s in strat])
            out["entry"] = e
            out["exit"] = _exit(p, bars, i, x, atr)
            alt = {}
            for mode in ("trail3", "ema20", "fixed2r", "hold20"):
                r, held, fin = _sim(bars, i, p["first_entry"], atr, ema20, mode)
                alt[mode] = {"ret_pct": _r(r, 1), "bars": held, "done": fin}
            alt["actual"] = {"ret_pct": _r(p["ret_pct"], 1), "bars": x - i, "done": True}
            out["alt"] = alt
            out["chart"] = True
            a0 = atr[i - 1] or atr[i] or p["first_entry"] * 0.03
            out["stop"] = _placed_stop(session, account, p, bars, i, a0)
            out["stop_cf"] = _stop_replay(bars, i, x, p, a0, out["exit_kind"])
            out["bracket"] = _bracket_replay(session, account, p, bars, i, a0, out["stop"], out["exit_kind"])
            out["mae_atr"] = _r(-(min(b.l for b in bars[i : x + 1]) - p["first_entry"]) / a0, 2)
    out["rules"] = _rules(out) if p["status"] == "closed" else []
    checked = [r for r in out["rules"] if r["ok"] is not None]
    out["rule_score"] = _r(sum(1 for r in checked if r["ok"]) / len(checked), 2) if checked else None
    out["lesson"] = _lesson(out)
    out["tags"] = _tags(out)
    return out


def _tags(t: dict) -> list[str]:
    tags = []
    e, x = t.get("entry"), t.get("exit")
    if e:
        tags.append(e["type"])
        if e["fomo"] and e["type"] != "Chase":
            tags.append("Chase")
        elif not e["fomo"] and e["fomo_flags"]:
            tags.append("Stretched Entry")
        tags += [f"Strategy: {s}" for s in e["strategies"]]
    if x:
        tags.append(x["verdict"])
    if t.get("sources"):
        tags.append("Source Call")
    if t.get("had_stop") is False:
        tags.append("No Stop Order")
    if t.get("averaged_down"):
        tags.append("Averaged Down")
    return tags


def _wilson_lo(k: int, n: int, z: float = 1.96) -> float | None:
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    return (p + z * z / (2 * n) - z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d


def _stats(key: str, items: list[dict]) -> dict:
    n = len(items)
    rets = [t["ret_pct"] or 0.0 for t in items]
    wins = [r for r in rets if r > 0]
    losses = [r for r in rets if r <= 0]
    gw, gl = sum(wins), -sum(losses)
    return {
        "key": key,
        "trades": n,
        "wins": len(wins),
        "win_rate": _r(len(wins) / n, 3) if n else None,
        "win_lo": _r(_wilson_lo(len(wins), n), 3),
        "avg_ret": _r(sum(rets) / n, 2) if n else None,
        "avg_win": _r(gw / len(wins), 2) if wins else None,
        "avg_loss": _r(-gl / len(losses), 2) if losses else None,
        "sum_ret": _r(sum(rets), 1),
        "profit_factor": _r(gw / gl, 2) if gl else None,
        "pnl": _r(sum(t["pnl"] or 0 for t in items)),
    }


def _split(key: str, have: list[dict], rest: list[dict]) -> dict:
    """A flag's evidence: how trades WITH it did against the rest."""
    a, b = _stats(key, have), _stats("rest", rest)
    gap = (a["avg_ret"] - b["avg_ret"]) if a["avg_ret"] is not None and b["avg_ret"] is not None else None
    return {**a, "rest_win_rate": b["win_rate"], "rest_avg_ret": b["avg_ret"], "gap": _r(gap, 2),
            "enough": a["trades"] >= 5 and b["trades"] >= 5}


def build(session: Session, account: str = "real") -> dict:
    key = _fingerprint(session, account)
    with _lock:
        hit = _cache.get(account)
        if hit and hit[0] == key:
            return hit[1]
    pos = positions(session, account)
    trades = [_analyse(session, account, p) for p in pos]
    closed = [t for t in trades if t["status"] == "closed"]
    graded = [t for t in closed if t["chart"]]

    def by(keyf) -> list[dict]:
        b: dict[str, list] = defaultdict(list)
        for t in closed:
            for k in keyf(t):
                if k:
                    b[k].append(t)
        return sorted((_stats(k, v) for k, v in b.items()), key=lambda s: -s["trades"])

    # each tag's evidence, and which ones cost / earned the most
    tag_names = sorted({g for t in closed for g in t["tags"]})
    evidence = []
    for g in tag_names:
        have = [t for t in closed if g in t["tags"]]
        rest = [t for t in (graded if _chart_tag(g) else closed) if g not in t["tags"]]
        evidence.append(_split(g, have, rest))
    leaks = sorted((e for e in evidence if e["sum_ret"] is not None and e["sum_ret"] < 0 and e["key"] in MISTAKES),
                   key=lambda e: e["sum_ret"])
    strengths = sorted((e for e in evidence if (e["avg_ret"] or 0) > 0 and e["key"] in GOOD and e["trades"] >= 3),
                       key=lambda e: -(e["avg_ret"] or 0))

    # what other exits would have made on the same (graded) entries
    exits = []
    for mode, label in (("actual", "What You Did"), ("trail3", "3x ATR Trailing Stop"), ("ema20", "Close Below EMA20"),
                        ("fixed2r", "Fixed 2R Target"), ("hold20", "Hold 20 Days")):
        rs = [t["alt"][mode]["ret_pct"] for t in graded if t["alt"] and t["alt"][mode]["ret_pct"] is not None]
        if rs:
            w = sum(1 for r in rs if r > 0)
            exits.append({"key": mode, "label": label, "trades": len(rs), "avg_ret": _r(sum(rs) / len(rs), 2),
                          "win_rate": _r(w / len(rs), 3), "sum_ret": _r(sum(rs), 1)})

    stocks = by(lambda t: [t["code"]])
    for s in stocks:
        s["name"] = next((t["name"] for t in closed if t["code"] == s["key"]), None)
        s["edge"] = s["trades"] >= 3 and (s["win_rate"] or 0) >= 0.6 and (s["avg_ret"] or 0) > 0
    stocks.sort(key=lambda s: (-(s["edge"]), -(s["avg_ret"] or -99) * min(s["trades"], 5)))

    rules = []
    for rk in ("no_chase", "with_trend", "stop", "cut_loss", "protect_win", "no_avg_down"):
        kept = [t for t in closed for r in t["rules"] if r["key"] == rk and r["ok"] is True]
        broke = [t for t in closed for r in t["rules"] if r["key"] == rk and r["ok"] is False]
        label = next((r["label"] for t in closed for r in t["rules"] if r["key"] == rk), rk)
        rules.append({"key": rk, "label": label, "kept": len(kept), "broken": len(broke),
                      "kept_avg": _stats("k", kept)["avg_ret"], "broken_avg": _stats("b", broke)["avg_ret"],
                      "kept_win": _stats("k", kept)["win_rate"], "broken_win": _stats("b", broke)["win_rate"]})

    stop_study = _stop_study(graded)
    stop_study["bracket"] = _bracket_study(graded)

    curve, cum = [], 0.0
    for t in sorted(closed, key=lambda t: t["exit_time"] or ""):
        cum += t["ret_pct"] or 0
        curve.append({"date": (t["exit_time"] or "")[:10], "cum_ret": _r(cum, 1), "code": t["code"]})

    data = {
        "account": account,
        "built_at": datetime.now().isoformat(timespec="seconds"),
        "summary": _stats("All", closed),
        "graded": len(graded),
        "ungraded_codes": sorted({t["code"] for t in closed if not t["chart"] and t["direction"] == "LONG"}),
        "open": [t for t in trades if t["status"] == "open"],
        "trades": sorted(closed, key=lambda t: t["exit_time"] or "", reverse=True),
        "by_entry": by(lambda t: [t["entry"]["type"]] if t["entry"] else []),
        "by_grade": by(lambda t: [t["entry"]["grade"]] if t["entry"] else []),
        "by_exit": by(lambda t: [t["exit"]["verdict"]] if t["exit"] else []),
        "by_exit_kind": by(lambda t: [t["exit_kind"]]),
        "by_hold": by(lambda t: [_hold(t["hold_days"])]),
        "by_month": sorted(by(lambda t: [(t["exit_time"] or "")[:7]]), key=lambda s: s["key"]),
        "by_source": by(lambda t: [s["source"] for s in t["sources"]]),
        "evidence": evidence,
        "leaks": leaks,
        "strengths": strengths,
        "exits": exits,
        "stocks": stocks,
        "rules": rules,
        "stop_study": stop_study,
        "curve": curve,
    }
    with _lock:
        _cache[account] = (key, data)
    return data


def _trim(xs: list[float], f: float = 0.05) -> float | None:
    """Mean without the top and bottom 5%: a few huge winners divided by a
    tight stop's small 1R can otherwise carry a whole average."""
    if not xs:
        return None
    xs = sorted(xs)
    k = int(len(xs) * f)
    xs = xs[k : len(xs) - k] if k else xs
    return sum(xs) / len(xs)


def _q(xs: list[float], q: float) -> float | None:
    if not xs:
        return None
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(q * len(xs)))]


def _stop_study(graded: list[dict]) -> dict:
    """Where your stops sat, how each distance fared, how deep your winners
    dipped before working (the noise a stop must survive), and the same
    trades replayed with stops at other distances."""
    longs = [t for t in graded if t["direction"] == "LONG" and t.get("stop_cf")]
    placed = [t for t in longs if t.get("stop") and t["stop"]["kind"] != "lock_only"]
    fixed = [t for t in placed if t["stop"]["kind"] == "fixed"]
    dist = [t["stop"]["dist_atr"] for t in placed if t["stop"]["dist_atr"] is not None]
    buckets = []
    for lo, hi, label in ((-99, 0.5, "Under 0.5 ATR"), (0.5, 1.0, "0.5-1 ATR"), (1.0, 1.5, "1-1.5 ATR"),
                          (1.5, 2.0, "1.5-2 ATR"), (2.0, 99, "2+ ATR")):
        g = [t for t in placed if t["stop"]["dist_atr"] is not None and lo <= t["stop"]["dist_atr"] < hi]
        if not g:
            continue
        hit = [t for t in g if t["exit_kind"] in ("Stop Order", "Trailing Stop")]
        shaken = [t for t in g if t["exit"] and t["exit"]["verdict"] == "Shaken Out"]
        st = _stats(label, g)
        buckets.append({**st, "stop_hit": len(hit), "shaken": len(shaken),
                        "hit_rate": _r(len(hit) / len(g), 3), "shaken_rate": _r(len(shaken) / len(g), 3)})
    winners = [t for t in longs if t["win"] and t.get("mae_atr") is not None]
    dips = [max(0.0, t["mae_atr"]) for t in winners]
    actual = [t["ret_pct"] or 0.0 for t in longs]
    act_r = [(t["ret_pct"] or 0) / t["stop"]["dist_pct"] for t in placed if (t["stop"].get("dist_pct") or 0) > 0]
    replay = [{
        "key": "actual", "label": "As Traded", "trades": len(longs),
        "avg_r": _r(sum(act_r) / len(act_r), 3) if act_r else None, "r_trades": len(act_r),
        "trim_r": _r(_trim(act_r), 3), "med_r": _r(_q(act_r, 0.5), 2),
        "trim_ret": _r(_trim(actual), 2), "med_ret": _r(_q(actual, 0.5), 2),
        "avg_ret": _r(sum(actual) / len(actual), 2) if actual else None,
        "win_rate": _r(sum(1 for r in actual if r > 0) / len(actual), 3) if actual else None,
        "stopped": sum(1 for t in longs if t["exit_kind"] in ("Stop Order", "Trailing Stop")),
    }]
    for key, label in [(f"{k:g}", f"{k:g} ATR Stop") for k in STOP_KS] + [("swing", "Under the Swing Low")]:
        rs = [t["stop_cf"][key]["ret"] for t in longs if t["stop_cf"][key]["ret"] is not None]
        if not rs:
            continue
        rr = [t["stop_cf"][key]["r"] for t in longs if t["stop_cf"][key].get("r") is not None]
        replay.append({"key": key, "label": label, "trades": len(rs), "avg_ret": _r(sum(rs) / len(rs), 2),
                       "win_rate": _r(sum(1 for r in rs if r > 0) / len(rs), 3),
                       "avg_r": _r(sum(rr) / len(rr), 3) if rr else None,
                       "trim_r": _r(_trim(rr), 3), "med_r": _r(_q(rr, 0.5), 2),
                       "trim_ret": _r(_trim(rs), 2), "med_ret": _r(_q(rs, 0.5), 2),
                       "top3_share": _r(sum(sorted(rr, reverse=True)[:3]) / sum(rr), 2) if rr and sum(rr) > 0 else None,
                       "stopped": sum(1 for t in longs if t["stop_cf"][key]["hit"])})
    best = max((r for r in replay if r["key"] != "actual"), key=lambda r: r["avg_ret"] or -99, default=None)
    # the pick: best trimmed R at the same dollar risk, ties (within 0.03R) to
    # the steadier one - the higher median trade
    alts = [r for r in replay if r["key"] != "actual" and r.get("trim_r") is not None]
    top = max((r["trim_r"] for r in alts), default=None)
    best_r = max((r for r in alts if r["trim_r"] >= top - 0.03), key=lambda r: (r["med_r"] or -9, r["trim_r"]),
                 default=None) if top is not None else None
    atr_pcts = [t["entry"]["atr_pct"] for t in longs if t.get("entry") and t["entry"].get("atr_pct")]
    return {
        "trades": len(longs),
        "with_stop": len(placed),
        "fixed": len(fixed),
        "trailing": len(placed) - len(fixed),
        "median_atr": _r(_q(dist, 0.5), 2),
        "median_pct": _r(_q([t["stop"]["dist_pct"] for t in placed if t["stop"]["dist_pct"] is not None], 0.5), 2),
        "below_swing": sum(1 for t in placed if t["stop"]["below_swing"]),
        "late": sum(1 for t in placed if (t["stop"].get("after_days") or 0) >= 2),
        "lock_only": sum(1 for t in longs if t.get("stop") and t["stop"]["kind"] == "lock_only"),
        "no_stop": sum(1 for t in longs if not t.get("stop")),
        "buckets": buckets,
        "winner_dip": {"n": len(dips), "p50": _r(_q(dips, 0.5), 2), "p75": _r(_q(dips, 0.75), 2),
                       "p90": _r(_q(dips, 0.9), 2)},
        "replay": replay,
        "best": best,
        "best_r": best_r,
        "typical_atr_pct": _r(_q(atr_pcts, 0.5), 2),
        "extra_days": REPLAY_EXTRA,
    }


MISTAKES = {"Chase", "Stretched Entry", "Falling Knife", "Against the Trend", "No Clear Setup", "Sold Too Early", "Gave Back Gains",
            "Winner Turned Loser", "Held Loser Too Long", "Late Cut", "Shaken Out", "No Stop Order", "Averaged Down"}
GOOD = {"Pullback", "Breakout", "Strategy Signal", "Good Exit", "Cut Quickly", "Source Call",
        "Strategy: Bounce", "Strategy: Breakout From Base", "Strategy: Force Strike", "Strategy: Thirty Turn"}


def _chart_tag(g: str) -> bool:
    return g not in ("Source Call", "No Stop Order", "Averaged Down")


def _hold(days: int | None) -> str:
    if days is None:
        return "Unknown"
    if days < 1:
        return "Same Day"
    if days <= 5:
        return "1-5 Days"
    if days <= 28:
        return "1-4 Weeks"
    return "Over a Month"


def _fingerprint(session: Session, account: str) -> tuple:
    row = session.execute(
        select(func.count(), func.max(CachedOrder.updated_time), func.count(CachedOrder.fee)).where(
            CachedOrder.account == account
        )
    ).one()
    return (tuple(row), date.today().isoformat())


# ---- 4. your own word on each trade --------------------------------------------

REASONS = {
    "plan": "Planned Setup",
    "strategy": "App Strategy Signal",
    "source": "Video / Source Call",
    "news": "News / Earnings",
    "tip": "Someone's Tip",
    "dip": "Bought the Dip",
    "fomo": "FOMO",
    "other": "Other",
}


def notes(session: Session, account: str) -> dict[str, dict]:
    from ..db.models import TradeNote

    rows = session.execute(select(TradeNote).where(TradeNote.account == account)).scalars()
    return {r.position_id: {"reason": r.reason, "setup": r.setup, "note": r.note, "updated_at": r.updated_at}
            for r in rows}


def set_note(session: Session, account: str, position_id: str, reason: str | None, note: str | None,
             setup: str | None = None) -> dict:
    from ..db.models import TradeNote

    if reason is not None and reason not in REASONS:
        raise ValueError(f"unknown reason {reason!r}")
    note = (note or "").strip() or None
    setup = (setup or "").strip()[:200] or None
    row = session.get(TradeNote, (account, position_id))
    if reason is None and note is None and setup is None:
        if row is not None:
            session.delete(row)
            session.commit()
        return {"reason": None, "setup": None, "note": None, "updated_at": None}
    stamp = datetime.now().isoformat(timespec="seconds")
    if row is None:
        row = TradeNote(account=account, position_id=position_id, reason=reason, setup=setup, note=note,
                        updated_at=stamp)
        session.add(row)
    else:
        row.reason, row.setup, row.note, row.updated_at = reason, setup, note, stamp
    session.commit()
    return {"reason": reason, "setup": setup, "note": note, "updated_at": stamp}


def with_notes(session: Session, data: dict) -> dict:
    """The cached autopsy plus your notes (read fresh: they change by hand), and
    how each stated reason actually went."""
    mine = notes(session, data["account"])
    trades = [{**t, "my": mine.get(t["id"])} for t in data["trades"]]
    b: dict[str, list] = defaultdict(list)
    for t in trades:
        if t["my"] and t["my"]["reason"]:
            b[REASONS[t["my"]["reason"]]].append(t)
    by_reason = sorted((_stats(k, v) for k, v in b.items()), key=lambda s: -s["trades"])
    return {**data, "trades": trades, "by_reason": by_reason, "reasons": REASONS,
            "labelled": sum(1 for t in trades if t["my"])}


# ---- 5. the position you hold now (stock page Position Review) -------------

WORKING = {"WAITING_SUBMIT", "SUBMITTING", "SUBMITTED", "FILLED_PART"}


def _f(v) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) and x > 0 else None


def _live_stops(live: list[dict], code: str, last: float | None) -> list[dict]:
    """The stop / trailing-stop SELL orders still working for the stock
    (moomoo's live order list). A trailing stop's trigger moves with the
    high, so its level here is read off the last close - about, not exact."""
    out = []
    for r in live:
        if r.get("code") != code or str(r.get("trd_side") or "") != "SELL":
            continue
        typ = str(r.get("order_type") or "")
        if typ not in STOP_TYPES or str(r.get("order_status") or "") not in WORKING:
            continue
        trailing = typ.startswith("TRAILING")
        tv = _f(r.get("trail_value"))
        ratio = str(r.get("trail_type") or "").upper() == "RATIO"
        if trailing:
            level = (last * (1 - tv / 100) if ratio else last - tv) if (last and tv) else None
        else:
            level = _f(r.get("aux_price"))
        out.append({"kind": "trailing" if trailing else "fixed", "price": _r(level, 4), "approx": trailing,
                    "qty": _f(r.get("qty")), "trail": (f"{tv:g}%" if ratio else f"${tv:g}") if trailing and tv else None,
                    "created": str(r.get("create_time") or "")[:10] or None})
    return sorted(out, key=lambda s: -(s["price"] or 0))


def open_review(session: Session, account: str, code: str, live: list[dict] | None) -> dict:
    """What you hold in one stock, read for the stock page: how you got in
    (the same entry grading as Trade Lessons), the stop protecting it right
    now, where it stands in R and ATR, and your record on the stock. Bars are
    cache-only; `live` is moomoo's working-order list (None when offline)."""
    pos = next((p for p in positions(session, account) if p["status"] == "open" and p["code"] == code), None)
    today = date.today()
    d0 = _d(pos["entry_time"]) if pos else None
    bars = _bars(session, code, d0 or today)
    out: dict = {"code": code, "tracked": pos is not None, "stops_known": live is not None}
    last = bars[-1].c if bars else None
    atr = atr_series(bars, 14) if len(bars) > 15 else []
    a_now = atr[-1] if atr else None
    closes = [b.c for b in bars]
    s50 = _sma(closes, len(closes) - 1, 50) if closes else None
    s200 = _sma(closes, len(closes) - 1, 200) if closes else None
    out["now"] = {"price": _r(last, 4), "as_of": bars[-1].d if bars else None, "atr": _r(a_now, 4),
                  "atr_pct": _r(a_now / last * 100 if a_now and last else None),
                  "sma50": _r(s50, 4), "sma200": _r(s200, 4),
                  "trend": ("up" if last and s50 and s200 and last > s50 > s200 else
                            "down" if last and s50 and s200 and last < s200 and s50 < s200 else "mixed")}
    out["stops"] = _live_stops(live or [], code, last)

    if pos:
        opens = [f for f in pos["fills"] if f["side"] == "open"]
        closes_f = [f for f in pos["fills"] if f["side"] == "close"]
        qty = sum(f["qty"] for f in opens) - sum(f["qty"] for f in closes_f)
        out["position"] = {
            "id": pos["id"], "direction": pos["direction"], "entry_time": pos["entry_time"],
            "first_entry": _r(pos["first_entry"], 4), "avg_entry": _r(pos["avg_entry"], 4), "qty": _r(qty, 4),
            "adds": pos["adds"], "trims": pos["trims"], "hold_days": (today - d0).days if d0 else None,
            "fills": [{k: f[k] for k in ("side", "qty", "price", "time", "type")} for f in pos["fills"]],
        }
        i = _idx(bars, d0.isoformat()) if d0 else None
        if pos["direction"] == "LONG" and i is not None and i >= 60 and bars[i].d <= d0.isoformat():
            cl = [b.c for b in bars]
            atr_i = atr_series(bars, 14)
            e = _entry(bars, i, pos["first_entry"], atr_i, ema_series(cl, 20), rsi_series(cl, 14))
            strat = _strategies(bars, code, i)
            typ, grade = _classify(e, strat)
            e.update(type=typ, grade=grade, strategies=[STRATEGY_LABEL[s] for s in strat])
            out["entry"] = e
            a0 = atr_i[i - 1] or atr_i[i] or pos["first_entry"] * 0.03
            stop0 = _placed_stop(session, account, pos, bars, i, a0)
            out["first_stop"] = stop0
            fe = pos["first_entry"]
            after = bars[i:]
            out["path"] = {
                "mae_atr": _r((fe - min(b.l for b in after)) / a0, 2),
                "mfe_atr": _r((max(b.h for b in after) - fe) / a0, 2),
                "now_atr": _r((last - fe) / a0, 2) if last else None,
                "atr0": _r(a0, 4),
            }
            risk = (fe - stop0["price"]) if stop0 and stop0.get("price") else None
            out["r_now"] = _r((last - pos["avg_entry"]) / risk, 2) if risk and last else None
        out["sources"] = _sources(session, code, d0, pos["direction"] == "LONG") if d0 else []

    # your record on this stock (closed positions, Trade Lessons)
    data = build(session, account)
    past = [t for t in data["trades"] if t["code"] == code]
    stock = next((s for s in data["stocks"] if s["key"] == code), None)
    out["history"] = {
        "stats": stock,
        "trades": [{"id": t["id"], "entry_time": t["entry_time"], "exit_time": t["exit_time"], "ret_pct": t["ret_pct"],
                    "win": t["win"], "entry_type": (t["entry"] or {}).get("type"),
                    "verdict": (t["exit"] or {}).get("verdict"), "lesson": t["lesson"]} for t in past[:5]],
    }
    return out


# ---- missing charts: the one place Trade Lessons downloads ------------------
#
# Grading is cache-only, so a stock nobody opened elsewhere stays ungraded.
# This fetches daily bars for exactly those stocks, from far enough back to
# grade their earliest trade (the same 420-day look-back `_bars` reads). Each
# NEW stock costs one slot of moomoo's 30-day history quota; a stock already
# downloaded this window is free. Only ever started by the user's button.

_fc: dict = {"running": False, "done": 0, "total": 0, "filled": [], "empty": [], "error": None,
             "finished_at": None}


def _missing(data: dict) -> dict[str, str]:
    """code -> the start date its earliest ungraded trade needs."""
    out: dict[str, str] = {}
    for t in data["trades"]:
        if t["chart"] or t["direction"] != "LONG" or not t.get("entry_time"):
            continue
        start = (_d(t["entry_time"]) - timedelta(days=420)).isoformat()
        if t["code"] not in out or start < out[t["code"]]:
            out[t["code"]] = start
    return out


def missing_charts(session: Session, account: str, client) -> dict:
    """What the button would download, and its quota cost (read only)."""
    todo = _missing(build(session, account))
    quota = None
    try:
        q = client.history_kl_quota(detail=True)
        used = {x.get("code") for x in q.get("detail") or []}
        quota = {"remain": q.get("remain"), "total": q.get("total"),
                 "cost": sum(1 for c in todo if c not in used)}
    except Exception:  # noqa: BLE001 - OpenD offline: show the list, cost unknown
        pass
    return {"codes": sorted(todo), "quota": quota, "job": dict(_fc)}


def start_fetch_charts(client, account: str) -> dict:
    """Download the missing charts in a background thread (one stock at a time,
    a fresh short session each, so no transaction waits on the network)."""
    from ..db.database import SessionLocal
    from . import activity
    from .kline_service import get_candles

    if _fc["running"]:
        return dict(_fc)
    with SessionLocal() as session:
        todo = _missing(build(session, account))
    _fc.update(running=True, done=0, total=len(todo), filled=[], empty=[], error=None, finished_at=None)

    def run():
        try:
            with activity.job("trade_charts", "Trade Lessons: download missing charts", total=len(todo)) as j:
                for code, start in sorted(todo.items()):
                    try:
                        with SessionLocal() as s:
                            rows = get_candles(client, s, code, start)
                        (_fc["filled"] if rows else _fc["empty"]).append(code)
                    except Exception as exc:  # noqa: BLE001 - one dead ticker must not stop the rest
                        _fc["empty"].append(code)
                        log.warning("trade charts: %s failed: %s", code, exc)
                    _fc["done"] += 1
                    j.step(code)
                    time.sleep(0.5)
        except Exception as exc:  # noqa: BLE001
            _fc["error"] = str(exc)[:200]
        finally:
            with _lock:
                _cache.clear()  # re-grade with the new bars
            _fc["running"] = False
            _fc["finished_at"] = datetime.now().isoformat(timespec="seconds")

    threading.Thread(target=run, name="trade-charts", daemon=True).start()
    return dict(_fc)
