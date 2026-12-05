"""Measuring the Buy Zone - does the QMI verdict actually pick better stocks?

The QMI verdict leans on today's fair value and statements, which have no
point-in-time history to backtest, so it is measured going forward, the same
way the Signal Summary's Read Evidence is:

  log      each time a ticker's verdict changes (or is first seen) a row goes
           into `qmi_verdict_log` with the price, value gap and chart read
  score    open rows are followed from the CACHED daily bars: the return 1 / 3 /
           6 months (21 / 63 / 126 bars) after the first settled close on or
           after the log date, and SPY's return over the same bars
  report   per verdict, the average return and the excess over SPY; Buy Zone is
           "helps" only when it and the other verdicts both have MIN_N rows
           scored at 3 months and its excess beats theirs past a 95% interval.
           Until then it stays information only - it does not move the Signal
           Summary.

Pure SQLite, cache-only candles (no moomoo history quota).
"""

from __future__ import annotations

import json
import statistics as st
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import QmiResult, QmiVerdictLog
from .kline_service import drop_unsettled, read_cached

BENCH = "US.SPY"
MIN_N = 30  # rows scored at 3 months needed on EACH side before Buy Zone can count
HORIZONS = (("1m", 21), ("3m", 63), ("6m", 126))  # trading bars
VERDICTS = ("buy_zone", "great_price", "watchlist", "not_great")  # incomplete isn't a call


def _gap(res: dict) -> float | None:
    val, price = res.get("valuation") or {}, res.get("price")
    iv = val.get("value")
    return round((price / iv - 1) * 100, 2) if price and iv else None


def log_verdict(session: Session, code: str, res: dict) -> bool:
    """Write a row when the verdict differs from the ticker's last logged one
    (caller commits). Returns whether a row was added."""
    v = res.get("verdict")
    if v not in VERDICTS:
        return False
    last = session.execute(
        select(QmiVerdictLog.verdict).where(QmiVerdictLog.code == code)
        .order_by(QmiVerdictLog.id.desc()).limit(1)
    ).scalar()
    if last == v:
        return False
    session.add(QmiVerdictLog(
        code=code, verdict=v, logged_on=(res.get("checked_at") or date.today().isoformat())[:10],
        price=res.get("price"), value_gap=_gap(res), trend=res.get("trend"), status="open",
    ))
    return True


def sync(session: Session) -> int:
    """Log any stored result the ledger hasn't seen (e.g. checks made before
    the ledger existed). Caller commits."""
    n = 0
    for row in session.execute(select(QmiResult)).scalars():
        try:
            res = json.loads(row.result_json)
        except ValueError:
            continue
        n += log_verdict(session, row.code, res)
    return n


def _closes(session: Session, code: str, start: str) -> list[tuple[str, float]]:
    rows = drop_unsettled(read_cached(session, code, start, "K_DAY"))
    return [(r.time_key[:10], float(r.close)) for r in rows if r.close]


def _pct(a: float, b: float) -> float:
    return round((b / a - 1) * 100, 2)


def score_open(session: Session) -> int:
    """Fill what the cached bars now allow on open rows. Caller commits."""
    rows = list(session.execute(select(QmiVerdictLog).where(QmiVerdictLog.status == "open")).scalars())
    if not rows:
        return 0
    first = min(r.logged_on for r in rows)
    spy = dict(_closes(session, BENCH, first))
    changed = 0
    for r in rows:
        bars = _closes(session, r.code, r.logged_on)
        if not bars:
            continue
        if r.base_date is None:
            d, c = bars[0]
            if d not in spy:
                continue  # SPY not cached that far yet
            r.base_date, r.base_close, r.spy_base = d, c, spy[d]
            changed += 1
        for key, n in HORIZONS:
            if getattr(r, f"r{key}") is not None or len(bars) <= n:
                continue
            d, c = bars[n]
            if d not in spy:
                continue
            setattr(r, f"r{key}", _pct(r.base_close, c))
            setattr(r, f"x{key}", round(_pct(r.base_close, c) - _pct(r.spy_base, spy[d]), 2))
            changed += 1
        if r.r6m is not None:
            r.status = "done"
    return changed


def _stats(xs: list[float]) -> dict:
    n = len(xs)
    return {
        "n": n,
        "avg": round(st.mean(xs), 2) if n else None,
        "beat_rate": round(sum(1 for x in xs if x > 0) / n, 4) if n else None,
        "ci": round(1.96 * st.pstdev(xs) / n ** 0.5, 2) if n > 1 else None,
    }


def _status(bz: list[float], rest: list[float]) -> str:
    if len(bz) < MIN_N or len(rest) < MIN_N:
        return "collecting"
    diff = st.mean(bz) - st.mean(rest)
    se = (st.pvariance(bz) / len(bz) + st.pvariance(rest) / len(rest)) ** 0.5
    if diff - 1.96 * se > 0:
        return "helps"
    if diff + 1.96 * se < 0:
        return "backwards"
    return "no_effect"


_NOTE = {
    "collecting": f"Collecting: needs {MIN_N} calls scored at 3 months on each side (Buy Zone vs the rest) "
                  "before the verdict can count. Information only until then.",
    "helps": "Buy Zone measurably beats the other verdicts over 3 months, after SPY.",
    "no_effect": "No measurable edge over the other verdicts yet, after SPY. Stays information only.",
    "backwards": "Buy Zone calls have done worse than the rest so far, after SPY. Stays information only.",
}


def report(session: Session) -> dict:
    """Sync + score, then roll the ledger up per verdict. Caller commits."""
    sync(session)
    session.flush()
    score_open(session)
    rows = list(session.execute(select(QmiVerdictLog).order_by(QmiVerdictLog.logged_on.desc(), QmiVerdictLog.id.desc())).scalars())

    groups = []
    for v in VERDICTS:
        mine = [r for r in rows if r.verdict == v]
        groups.append({
            "verdict": v, "calls": len(mine),
            "horizons": {
                key: {"ret": _stats([getattr(r, f"r{key}") for r in mine if getattr(r, f"r{key}") is not None]),
                      "excess": _stats([getattr(r, f"x{key}") for r in mine if getattr(r, f"x{key}") is not None])}
                for key, _ in HORIZONS
            },
        })
    bz = [r.x3m for r in rows if r.verdict == "buy_zone" and r.x3m is not None]
    rest = [r.x3m for r in rows if r.verdict != "buy_zone" and r.x3m is not None]
    status = _status(bz, rest)

    # Each Buy Zone call with how it has done SO FAR (latest cached close),
    # so there is something to look at while the 3-month windows fill.
    calls = []
    bz_rows = [r for r in rows if r.verdict == "buy_zone"][:50]
    based = [r.base_date for r in bz_rows if r.base_date]
    spy = dict(_closes(session, BENCH, min(based))) if based else {}
    for r in bz_rows:
        now = ex = days = None
        if r.base_close:
            last = _closes(session, r.code, r.base_date)
            if last:
                now = _pct(r.base_close, last[-1][1])
                days = len(last) - 1
                d = last[-1][0]
                if d in spy and r.spy_base:  # SPY on the SAME day as the stock's last bar
                    ex = round(now - _pct(r.spy_base, spy[d]), 2)
        calls.append({
            "code": r.code, "logged_on": r.logged_on, "price": r.price, "value_gap": r.value_gap,
            "trend": r.trend, "base_date": r.base_date, "bars": days, "ret_now": now, "excess_now": ex,
            "r1m": r.r1m, "r3m": r.r3m, "r6m": r.r6m, "x1m": r.x1m, "x3m": r.x3m, "x6m": r.x6m,
        })

    return {
        "total": len(rows), "open": sum(r.status == "open" for r in rows), "done": sum(r.status == "done" for r in rows),
        "since": min((r.logged_on for r in rows), default=None), "min_n": MIN_N, "benchmark": BENCH,
        "status": status, "note": _NOTE[status], "groups": groups, "buy_zone_calls": calls,
    }
