"""Read Evidence - does a supporting read actually change setup results?

Phase 3 of the Signal Summary. The supporting reads (fair value, channel calls,
distance to earnings, the indicator vote) have no point-in-time history to
backtest against, so the app measures them going forward:

  record   every live setup the summary sees (armed or filled) is written once
           to `setup_evidence` with the reads as they stood that day
  score    open rows are re-evaluated from the CACHED bars with the same
           anchored evaluators the Signals tracker uses, until they resolve
           target / stop / timeout in R (or never fill -> failed)
  effects  per read, the favourable bucket vs the unfavourable one; a read is
           "helps" only when both sides have MIN_N scored setups and the gap
           in avg R clears a 95% interval. Only then does the Signal Summary
           let it move the verdict.

Pure SQLite, cache-only candles.
"""

from __future__ import annotations

import logging
import statistics as st
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db.models import SetupEvidence
from ..schemas import EvidenceBucket, EvidenceRead, EvidenceReport, SummarySetup
from .force_strike_service import bars_from_rows, evaluate_setup
from .kline_service import drop_unsettled, read_cached
from . import strategy_toggle
from .signal_tracker import _LOOKBACK_DAYS, PLAN_STRATEGIES, evaluate_plan_setup

log = logging.getLogger("evidence")

MIN_N = 30  # scored setups needed on EACH side before a read can be promoted
FAIR_BAND = 10.0  # % from fair value that counts as cheap / rich
EARN_NEAR = 10  # days to earnings that counts as "near"
GIVE_UP_DAYS = {"DAY": 30, "WEEK": 120}  # an armed setup that never fills by then is "failed"


# ---- record --------------------------------------------------------------------


def anchor_of(s: SummarySetup) -> tuple[str | None, float | None]:
    """The evaluator anchor: the signal bar (Bounce / BFB) or the mother bar
    and its low (Force Strike)."""
    if s.strategy_id in PLAN_STRATEGIES:
        return s.anchor_signal_date or s.signal_date, None
    return s.anchor_mother_date, s.anchor_mother_low


def exists(session: Session, code: str, s: SummarySetup) -> bool:
    anchor, _ = anchor_of(s)
    return anchor is None or session.execute(
        select(SetupEvidence.id).where(
            SetupEvidence.code == code, SetupEvidence.strategy_id == s.strategy_id,
            SetupEvidence.timeframe == s.timeframe, SetupEvidence.anchor_date == anchor,
        )
    ).first() is not None


def record(session: Session, code: str, s: SummarySetup, snap: dict, today: date) -> None:
    """Add the setup to the ledger with its reads (caller commits)."""
    anchor, low = anchor_of(s)
    if anchor is None or s.stage not in ("ARMED", "TRIGGERED"):
        return
    session.add(SetupEvidence(
        code=code, strategy_id=s.strategy_id, timeframe=s.timeframe, direction=s.direction,
        anchor_date=anchor, anchor_low=low, first_seen=today.isoformat(), stage_seen=s.stage,
        entry=s.entry, stop=s.stop, target=s.target, **snap,
    ))


# ---- score ---------------------------------------------------------------------


def score_open(session: Session, today: date | None = None, limit: int = 300) -> int:
    """Follow open ledger rows to their result from the cached bars. Each row
    is checked at most once a day. Returns how many resolved."""
    today = today or date.today()
    rows = list(session.execute(
        select(SetupEvidence)
        .where(SetupEvidence.status == "open")
        .where(SetupEvidence.strategy_id.notin_(strategy_toggle.off_ids(session)))  # switched off: not followed
        .where((SetupEvidence.checked_at.is_(None)) | (SetupEvidence.checked_at != today.isoformat()))
        .order_by(SetupEvidence.first_seen)
        .limit(limit)
    ).scalars())
    done = 0
    bars_by: dict[tuple[str, str], list] = {}
    for r in rows:
        key = (r.code, r.timeframe)
        if key not in bars_by:
            start = (today - timedelta(days=_LOOKBACK_DAYS.get(r.timeframe, 1400))).isoformat()
            bars_by[key] = bars_from_rows(drop_unsettled(read_cached(session, r.code, start, "K_DAY")), r.timeframe)
        bars = bars_by[key]
        r.checked_at = today.isoformat()
        if len(bars) < 60:
            continue
        try:
            if r.strategy_id in PLAN_STRATEGIES:
                state = evaluate_plan_setup(bars, r.code, r.timeframe, r.strategy_id, r.anchor_date)
            else:
                state = evaluate_setup(bars, r.code, r.timeframe, {"mother_date": r.anchor_date, "mother_low": r.anchor_low})
        except Exception as exc:  # noqa: BLE001 - one bad row must not stop the sweep
            log.warning("evidence score [%s %s] failed: %s", r.code, r.strategy_id, exc)
            continue
        if state.stage == "TRIGGERED" and state.result is not None:
            r.status, r.result, r.result_r, r.result_date = "scored", state.result, state.result_r, state.result_date
            done += 1
        elif state.stage in ("FAILED", "EXPIRED", "NONE"):
            r.status = "failed"
        elif state.stage != "TRIGGERED":
            age = (today - date.fromisoformat(r.first_seen)).days
            if age > GIVE_UP_DAYS.get(r.timeframe, 30):
                r.status = "failed"
    return done


# ---- effects -------------------------------------------------------------------


def _bucket(key: str, label: str, rs: list[float]) -> EvidenceBucket:
    n = len(rs)
    se = st.pstdev(rs) / n ** 0.5 if n > 1 else None
    return EvidenceBucket(
        key=key, label=label, n=n,
        win_rate=round(sum(1 for x in rs if x > 0) / n, 4) if n else None,
        avg_r=round(st.mean(rs), 3) if n else None,
        ci=round(1.96 * se, 3) if se is not None else None,
    )


def _status(fav: list[float], bad: list[float]) -> str:
    if len(fav) < MIN_N or len(bad) < MIN_N:
        return "collecting"
    diff = st.mean(fav) - st.mean(bad)
    se = (st.pvariance(fav) / len(fav) + st.pvariance(bad) / len(bad)) ** 0.5
    if diff - 1.96 * se > 0:
        return "helps"
    if diff + 1.96 * se < 0:
        return "backwards"
    return "no_effect"


def classify(row, read: str) -> str | None:
    """Which bucket of `read` a ledger row (or a fresh snapshot with the same
    fields) falls in: 'fav' | 'bad' | 'mid', or None when not covered."""
    long = row.direction == "LONG"
    if read == "indicators":
        if row.vote_tone is None:
            return None
        want = 1 if long else -1
        return "fav" if row.vote_tone == want else "bad" if row.vote_tone == -want else "mid"
    if read == "fair_value":
        dp = row.fair_discount
        if dp is None:
            return None
        cheap, rich = dp <= -FAIR_BAND, dp >= FAIR_BAND
        return ("fav" if cheap else "bad" if rich else "mid") if long else ("fav" if rich else "bad" if cheap else "mid")
    if read == "channels":
        return {"agree": "fav", "oppose": "bad", "mixed": "mid", "none": "mid"}.get(row.channels or "none")
    if read == "earnings":
        d = row.days_to_earnings
        return "bad" if d is not None and 0 <= d <= EARN_NEAR else "fav"
    return None


READS = {
    "indicators": ("Indicator Read", "Vote agrees", "Neutral", "Vote against"),
    "fair_value": ("Fair Value", "Cheap for the side (±10%)", "Near fair", "Rich for the side"),
    "channels": ("Channel Calls (14 d)", "Channels agree", "None / mixed", "Channels oppose"),
    "earnings": ("Earnings", "None within 10 d", "—", "Within 10 days"),
}


def effects(session: Session) -> dict[str, tuple[str, list[EvidenceBucket]]]:
    scored = list(session.execute(select(SetupEvidence).where(SetupEvidence.status == "scored")).scalars())
    out: dict[str, tuple[str, list[EvidenceBucket]]] = {}
    for read, (_label, fav_l, mid_l, bad_l) in READS.items():
        b: dict[str, list[float]] = {"fav": [], "mid": [], "bad": []}
        for r in scored:
            k = classify(r, read)
            if k is not None and r.result_r is not None:
                b[k].append(r.result_r)
        buckets = [_bucket("fav", fav_l, b["fav"]), _bucket("bad", bad_l, b["bad"])]
        if read != "earnings":
            buckets.insert(1, _bucket("mid", mid_l, b["mid"]))
        out[read] = (_status(b["fav"], b["bad"]), buckets)
    return out


_STATUS_NOTE = {
    "collecting": f"Collecting — needs {MIN_N} scored setups on each side before it can count.",
    "helps": "Helps: the favourable side measurably beats the unfavourable one. It now moves the verdict.",
    "no_effect": "No measurable effect yet — stays Background.",
    "backwards": "Works backwards so far — the 'unfavourable' side did better. Stays Background.",
}


def report(session: Session) -> EvidenceReport:
    rows = list(session.execute(select(SetupEvidence.status)).scalars())
    reads = [
        EvidenceRead(read=k, label=READS[k][0], status=status, note=_STATUS_NOTE[status], buckets=buckets)
        for k, (status, buckets) in effects(session).items()
    ]
    first = session.execute(select(SetupEvidence.first_seen).order_by(SetupEvidence.first_seen)).scalars().first()
    return EvidenceReport(
        total=len(rows), scored=rows.count("scored"), open=rows.count("open"), failed=rows.count("failed"),
        since=first, min_n=MIN_N, reads=reads,
    )
