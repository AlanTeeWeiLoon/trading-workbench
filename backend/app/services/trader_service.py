"""A followed trader's disclosed trades, each entry measured against his rules.

Mentor Academy (@mentor-academy) posts his moomoo holdings as Instagram
stories and blurs a new name until it moves ±5% from cost. The owner supplies the
screenshots, the assistant logs each position (`insight.py trader import`),
and this module scores every entry from the CACHED daily bars — never a
download — so the rule hit rates and the win rate are measured, not recalled.

The rules are the pattern read from his first 14 entries (2025-12 → 2026-09):
an uptrending, already-strong, volatile name that pulls back to its EMA30 and
turns back up, bought on a quiet day, about $50-70k per position, with a stop
~5-6% under cost. See RULES for the exact test behind each one.
"""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import TraderTrade
from .force_strike_service import bars_from_rows
from .kline_service import read_cached
from .thirty_turn_service import verify_entry

# key, label, what the test is (shown as the rule's hint)
RULES: list[tuple[str, str, str]] = [
    ("trend", "Uptrend Stack", "EMA20 above EMA50 above EMA150 at the prior close"),
    ("momentum", "Already Strong", "Up 10%+ over the 60 trading days before entry"),
    ("off_high", "Below the High", "5-50% under its 52-week high — a pullback, not a breakout"),
    ("ema30_touch", "Tested EMA30", "A low within 1% of (or under) EMA30 in the 5 days up to entry"),
    ("near_ema20", "Bought Near EMA20", "Cost 0-6% above EMA20 — not chased"),
    ("reclaim", "Turn-Up Day", "The entry day closed above the prior day's high"),
    ("quiet_vol", "Quiet Volume", "Entry-day volume under its 50-day average"),
    ("volatile", "Volatile Name", "ATR(14) at least 4% of price"),
    ("size", "Usual Size", "Position worth $40-100k (qty × cost) — his 10th-90th percentile"),
]
_WARMUP = "2024-06-01"
_TT_WARMUP = "2020-01-01"  # Thirty Turn's EMA150 converges over ~1000 bars  # bars before the first trade, so EMA150 is settled
_AFTER = 30  # trading days shown / scanned after the exit (or entry if open)
_BEFORE = 70


def _ema(vals: list[float], n: int) -> list[float]:
    k, out, e = 2 / (n + 1), [], None
    for v in vals:
        e = v if e is None else v * k + e * (1 - k)
        out.append(e)
    return out


def _bars(session: Session, code: str) -> list[dict]:
    rows = read_cached(session, code, _WARMUP, "K_DAY")
    out = [
        {"d": str(r.time_key)[:10], "o": r.open, "h": r.high, "l": r.low, "c": r.close, "v": r.volume or 0.0}
        for r in rows
        if r.close is not None
    ]
    c = [b["c"] for b in out]
    for key, n in (("e20", 20), ("e30", 30), ("e50", 50), ("e150", 150)):
        for b, e in zip(out, _ema(c, n)):
            b[key] = e
    return out


def _idx(bars: list[dict], day: str) -> int | None:
    for i, b in enumerate(bars):
        if b["d"] >= day:
            return i if b["d"] == day else None
    return None


def _pct(a: float, b: float) -> float:
    return (a / b - 1) * 100


def measure(bars: list[dict], t: TraderTrade) -> dict | None:
    """Each rule's pass/fail and the number behind it, at the entry bar."""
    i = _idx(bars, t.entry_date)
    if i is None or i < 61:
        return None
    b, p = bars[i], bars[i - 1]
    # The bars are dividend-adjusted (QFQ), his cost is the raw fill: on a name
    # with a big payout since (STNE: 13.50 raw ≈ 11.2 adjusted) the raw cost sits
    # outside the entry bar. Move it onto the bar's range so the EMA / high
    # comparisons are like for like; the size rule keeps the raw cost.
    cost = min(max(t.entry_price, b["l"]), b["h"])
    vol50 = sum(x["v"] for x in bars[i - 50 : i]) / 50
    tr = [
        max(bars[k]["h"] - bars[k]["l"], abs(bars[k]["h"] - bars[k - 1]["c"]), abs(bars[k]["l"] - bars[k - 1]["c"]))
        for k in range(i - 13, i + 1)
    ]
    atr = sum(tr) / 14 / p["c"] * 100
    hi52 = max(x["h"] for x in bars[max(0, i - 252) : i])
    low5 = min(x["l"] for x in bars[i - 5 : i + 1])
    ret60 = _pct(p["c"], bars[i - 61]["c"])
    off = -_pct(cost, hi52)
    to30 = _pct(low5, p["e30"])
    to20 = _pct(cost, p["e20"])
    vr = b["v"] / vol50 if vol50 else None
    size = t.entry_price * t.qty if t.qty else None
    checks = {
        "trend": (p["e20"] > p["e50"] > p["e150"], f"E20 {p['e20']:.2f} · E50 {p['e50']:.2f} · E150 {p['e150']:.2f}"),
        "momentum": (ret60 >= 10, f"{ret60:+.0f}% in 60 days"),
        "off_high": (5 <= off <= 50, f"{off:.0f}% under the 52w high {hi52:.2f}"),
        "ema30_touch": (to30 <= 1, f"5-day low {to30:+.1f}% vs EMA30"),
        "near_ema20": (0 <= to20 <= 6, f"cost {to20:+.1f}% vs EMA20"),
        "reclaim": (b["c"] > p["h"], f"close {b['c']:.2f} vs prior high {p['h']:.2f}"),
        "quiet_vol": (vr is not None and vr < 1, f"{vr:.1f}× the 50-day average" if vr else "no volume"),
        "volatile": (atr >= 4, f"ATR {atr:.1f}%"),
        "size": (size is not None and 40_000 <= size <= 100_000, f"${size:,.0f}" if size else "qty unknown"),
    }
    end = _idx(bars, t.exit_date) if t.exit_date else None
    window = bars[i : (end + 1 if end is not None else min(len(bars), i + _AFTER + 1))]
    peak = max(x["h"] for x in window)
    trough = min(x["l"] for x in window)
    return {
        "rules": {k: {"ok": bool(ok), "value": v} for k, (ok, v) in checks.items()},
        "score": sum(1 for ok, _ in checks.values() if ok),
        "peak_pct": round(_pct(peak, cost), 1),
        "trough_pct": round(_pct(trough, cost), 1),
        "last_close": bars[-1]["c"],
        "last_date": bars[-1]["d"],
    }


def to_out(t: TraderTrade, m: dict | None) -> dict:
    result = _pct(t.exit_price, t.entry_price) if t.exit_price else None
    return {
        "id": t.id,
        "trader": t.trader,
        "code": t.code,
        "name": t.name,
        "entry_date": t.entry_date,
        "date_estimated": t.date_estimated,
        "entry_price": t.entry_price,
        "qty": t.qty,
        "size": round(t.entry_price * t.qty) if t.qty else None,
        "stop_price": t.stop_price,
        "stop_pct": round(_pct(t.stop_price, t.entry_price), 1) if t.stop_price else None,
        "exit_date": t.exit_date,
        "exit_price": t.exit_price,
        "exit_reason": t.exit_reason,
        "status": t.status,
        "result_pct": round(result, 1) if result is not None else None,
        "pnl": t.pnl,
        "revealed_date": t.revealed_date,
        "note": t.note,
        "watch_state": t.watch_state,
        "watch_note": t.watch_note,
        "watch_at": t.watch_at,
        "last_seen": t.last_seen,
        "measured": m,
    }


def summary(rows: list[dict]) -> dict:
    """Win rate over the trades with a known outcome, and each rule's hit rate."""
    wins = [r for r in rows if r["status"] == "win"]
    losses = [r for r in rows if r["status"] == "loss"]
    known = len(wins) + len(losses)
    avg = lambda xs: round(sum(xs) / len(xs), 1) if xs else None  # noqa: E731
    aw = avg([r["result_pct"] for r in wins if r["result_pct"] is not None])
    al = avg([r["result_pct"] for r in losses if r["result_pct"] is not None])
    measured = [r["measured"] for r in rows if r["measured"]]
    rules = []
    for key, label, hint in RULES:
        hits = sum(1 for m in measured if m["rules"][key]["ok"])
        w_hits = sum(1 for r in wins if r["measured"] and r["measured"]["rules"][key]["ok"])
        l_hits = sum(1 for r in losses if r["measured"] and r["measured"]["rules"][key]["ok"])
        # the win rate of the trades that met the rule vs those that didn't — the
        # honest test of whether a rule matters (one every trade meets can't)
        w_miss = sum(1 for r in wins if r["measured"] and not r["measured"]["rules"][key]["ok"])
        l_miss = sum(1 for r in losses if r["measured"] and not r["measured"]["rules"][key]["ok"])
        rate = lambda w, l: round(w / (w + l) * 100) if w + l else None  # noqa: E731
        rules.append({
            "key": key, "label": label, "hint": hint, "hits": hits, "of": len(measured),
            "win_hits": w_hits, "loss_hits": l_hits,
            "met_win_rate": rate(w_hits, l_hits), "met_n": w_hits + l_hits,
            "unmet_win_rate": rate(w_miss, l_miss), "unmet_n": w_miss + l_miss,
        })
    return {
        "trades": len(rows),
        "known": known,
        "wins": len(wins),
        "losses": len(losses),
        "open": sum(1 for r in rows if r["status"] in ("open", "closed")),
        "win_rate": round(len(wins) / known * 100) if known else None,
        "avg_win_pct": aw,
        "avg_loss_pct": al,
        "payoff": round(aw / abs(al), 1) if aw and al else None,
        "rules": rules,
    }


def board(session: Session, trader: str) -> dict:
    trades = session.execute(
        select(TraderTrade).where(TraderTrade.trader == trader).order_by(TraderTrade.entry_date.desc())
    ).scalars().all()
    cache: dict[str, list[dict]] = {}
    tt_bars: dict[str, list] = {}
    rows = []
    for t in trades:
        if t.code not in cache:
            cache[t.code] = _bars(session, t.code)
            # Thirty Turn reads its own long-warmup bars (EMA150 must converge).
            tt_bars[t.code] = bars_from_rows(read_cached(session, t.code, _TT_WARMUP, "K_DAY"), "DAY")
        row = to_out(t, measure(cache[t.code], t))
        row["thirty_turn"] = verify_entry(tt_bars[t.code], t.code, t.entry_date)
        rows.append(row)
    # his own words on a trade (Journal trade reviews, services/trader_journal.py)
    from . import trader_journal as J

    items = J.entries(J.load_stories(session, trader))
    J.link_trades(items, rows)
    refl = J.reflections(items)
    for row in rows:
        row["reflections"] = refl.get(row["id"], [])
    return {"trader": trader, "summary": summary(rows), "thirty_turn": thirty_turn_summary(rows),
            "trades": rows, "rule_defs": [{"key": k, "label": lb, "hint": h} for k, lb, h in RULES]}


def thirty_turn_summary(rows: list[dict]) -> dict:
    """How many of his entries the Thirty Turn strategy would have taken, and
    whether the ones it took did better — the strategy checked against the man."""
    out = {}
    for key in ("match", "near", "early", "miss"):
        sel = [r for r in rows if (r.get("thirty_turn") or {}).get("status") == key]
        w = sum(1 for r in sel if r["status"] == "win")
        lo = sum(1 for r in sel if r["status"] == "loss")
        res = [r["result_pct"] for r in sel if r["result_pct"] is not None]
        gaps = [r["thirty_turn"]["entry_gap_pct"] for r in sel if r["thirty_turn"].get("entry_gap_pct") is not None]
        out[key] = {"n": len(sel), "wins": w, "losses": lo,
                    "avg_entry_gap_pct": round(sum(gaps) / len(gaps), 1) if gaps else None,
                    "win_rate": round(w / (w + lo) * 100) if w + lo else None,
                    "avg_pct": round(sum(res) / len(res), 1) if res else None}
    fails: dict[str, int] = {}
    for r in rows:
        tt = r.get("thirty_turn") or {}
        if tt.get("status") == "miss":
            for f in tt.get("failed", []):
                fails[f] = fails.get(f, 0) + 1
    out["miss_reasons"] = sorted(({"rule": k, "n": v} for k, v in fails.items()), key=lambda x: -x["n"])
    out["checked"] = sum(1 for r in rows if r.get("thirty_turn"))
    return out


def chart(session: Session, trade_id: int) -> dict | None:
    """The bars around one trade, with the EMAs his rules read."""
    t = session.get(TraderTrade, trade_id)
    if t is None:
        return None
    bars = _bars(session, t.code)
    i = _idx(bars, t.entry_date)
    if i is None:
        return {"bars": []}
    end = _idx(bars, t.exit_date) if t.exit_date else None
    hi = min(len(bars), (end if end is not None else i) + _AFTER + 1)
    r2 = lambda v: round(v, 4)  # noqa: E731
    return {
        "bars": [
            {"d": b["d"], "o": b["o"], "h": b["h"], "l": b["l"], "c": b["c"], "v": b["v"],
             "e20": r2(b["e20"]), "e30": r2(b["e30"]), "e50": r2(b["e50"]), "e150": r2(b["e150"])}
            for b in bars[max(0, i - _BEFORE) : hi]
        ]
    }


def upsert(session: Session, trader: str, items: list[dict], commit: bool = True) -> dict:
    """Add or update trades, keyed by ticker + cost + entry date."""
    now = datetime.now(timezone.utc).isoformat()
    added = updated = 0
    fields = ("name", "entry_date", "date_estimated", "qty", "stop_price", "exit_date", "exit_price",
              "exit_reason", "status", "pnl", "revealed_date", "note")
    for it in items:
        code = it["code"] if "." in it["code"] else f"US.{it['code']}"
        row = session.execute(
            select(TraderTrade).where(
                TraderTrade.trader == trader, TraderTrade.code == code,
                TraderTrade.entry_price == float(it["entry_price"]),
                TraderTrade.entry_date == it["entry_date"],
            )
        ).scalar_one_or_none()
        if row is None:
            row = TraderTrade(trader=trader, code=code, entry_price=float(it["entry_price"]),
                              entry_date=it["entry_date"], created_at=now)
            session.add(row)
            added += 1
        else:
            updated += 1
        for f in fields:
            if f in it:
                setattr(row, f, it[f])
        row.updated_at = now
    if commit:
        session.commit()
    else:
        session.flush()
    return {"added": added, "updated": updated}
