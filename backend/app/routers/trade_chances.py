"""Trade Chances — track Force Strike setups to maturity.

Each row is a setup the user is following. Its stage (WATCHING → ARMED →
TRIGGERED / FAILED) is re-derived from fresh candles on `/verify` and cached as
`state_json`. Read-only market data only (candles via the shared client); no
order path here.
"""
import logging
import re
from datetime import date, datetime, timezone

from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from ..db.database import SessionLocal
from ..db.models import TradeChance
from ..schemas import (
    SetupState,
    SetupSuggestion,
    EvidenceReport,
    SignalRecord,
    SignalSummary,
    SummaryBatchRequest,
    SuggestRequest,
    TradeChanceIn,
    TradeChanceOut,
    TradeChancePatch,
)
from ..services.force_strike_service import evaluate_code
from ..services import evidence_service, signal_summary, strategy_toggle
from ..services.signal_outcome import HORIZON, record_rows
from ..services.signal_tracker import PLAN_STRATEGIES, evaluate_plan_code, suggest

log = logging.getLogger("trade_chances")
router = APIRouter()

# A still-forming setup this old (calendar days since it was added) is EXPIRED —
# it dragged on without triggering. Weekly setups get much longer.
_EXPIRE_DAYS = {"DAY": 21, "WEEK": 120}
# A TRIGGERED signal nobody acted on retires once its EXE is this many bars
# old — well past the funnel's 2-bar entry window (force_strike_service
# _FRESH_BARS), so a buy card never lingers for weeks.
_TRIGGER_EXPIRE_BARS = {"DAY": 10, "WEEK": 4}

# Why a verify retired a row → History outcome + the note shown there.
_RETIRE_NOTE = {
    "stopped": "Hit the stop before the 2R target — retired.",
    "target": "Reached the 2R target before the stop — retired (move done).",
    "expired": "Entry window passed without action — retired.",
}


def _evaluate(client, session, sid: str, code: str, tf: str, anchor_date: str | None,
              anchor_low: float | None = None) -> SetupState:
    """Route to the strategy's staged evaluator. `anchor_mother_date` holds the
    Force Strike mother date, or the Bounce / BFB signal-bar date."""
    if sid in PLAN_STRATEGIES:
        return evaluate_plan_code(client, session, code, tf, sid, anchor_date)
    anchor = {"mother_date": anchor_date, "mother_low": anchor_low} if anchor_date else None
    return evaluate_code(client, session, code, tf, anchor)


def _anchor_of(state: SetupState) -> tuple[str | None, float | None]:
    """The anchor a freshly evaluated state proposes: the signal bar for a
    plan strategy, the mother bar for Force Strike."""
    if state.plan is not None:
        return state.plan.signal_date, None
    return state.mother_date, state.mother_low


def _to_out(row: TradeChance) -> TradeChanceOut:
    state = (
        SetupState.model_validate_json(row.state_json)
        if row.state_json
        else SetupState(code=row.code, timeframe=row.timeframe, stage="NONE", note="")
    )
    return TradeChanceOut(
        id=row.id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        strategy_id=row.strategy_id,
        code=row.code,
        timeframe=row.timeframe,
        context_key=row.context_key,
        note=row.note,
        dismissed=row.dismissed,
        outcome=row.outcome,
        last_checked=row.last_checked,
        result=row.result,
        result_r=row.result_r,
        result_date=row.result_date,
        pinned=bool(row.pinned),
        state=state,
    )


def _expire_if_stale(row: TradeChance, state: SetupState) -> SetupState:
    if state.stage not in ("WATCHING", "ARMED"):
        return state
    try:
        created = date.fromisoformat(row.created_at[:10])
    except ValueError:
        return state
    if (date.today() - created).days > _EXPIRE_DAYS.get(row.timeframe, 21):
        return state.model_copy(
            update={
                "stage": "EXPIRED",
                "note": "No trigger within the expected window — expired; remove it.",
            }
        )
    return state


def _retire_reason(row: TradeChance, state: SetupState) -> str | None:
    """Why an un-actioned TRIGGERED signal should leave the live list, or None
    to keep it. Rows marked Traded are already archived and never get here."""
    if state.stage != "TRIGGERED":
        return None
    if state.hit == "stop":
        return "stopped"
    if state.hit == "target":
        return "target"
    if (state.bars_since_exe or 0) > _TRIGGER_EXPIRE_BARS.get(row.timeframe, 10):
        return "expired"
    return None


def _record_result(row: TradeChance, state: SetupState) -> None:
    """Freeze the signal's scored result the first time it is decided."""
    if row.result is None and state.result is not None:
        row.result = state.result
        row.result_r = state.result_r
        row.result_date = state.result_date


def _filled(row: TradeChance) -> bool:
    """Did this row's signal ever fill? (Its last state was TRIGGERED.)"""
    return row.status == "TRIGGERED"


def _follow(row: TradeChance) -> bool:
    """Re-evaluate on verify: every active row, plus archived rows whose
    filled signal hasn't been scored yet (traded, dismissed or retired alike —
    the strategy's record shouldn't depend on which ones you took)."""
    if not row.dismissed:
        return True
    return row.result is None and _filled(row) and row.outcome not in ("failed",)


def _apply(row: TradeChance, state: SetupState, now: str) -> None:
    row.status = state.stage
    row.state_json = state.model_dump_json()
    row.last_checked = date.today().isoformat()
    row.updated_at = now
    date_, low = _anchor_of(state)
    if not row.anchor_mother_date and date_:  # adopt on first eval
        row.anchor_mother_date = date_
        row.anchor_mother_low = low


@router.post("/trade_chances", response_model=TradeChanceOut)
def add(req: TradeChanceIn, request: Request) -> TradeChanceOut:
    """Start tracking a setup; evaluate it immediately to set the initial stage
    and adopt its formation as the re-evaluation anchor."""
    client = request.app.state.client
    now = datetime.now(timezone.utc).isoformat()
    sid = req.strategy_id
    if not strategy_toggle.is_on(sid):
        raise HTTPException(status_code=409, detail="This strategy is switched off. Turn it on in Preferences → Strategies first.")
    plan_sid = sid in PLAN_STRATEGIES
    a_date = req.anchor_signal_date if plan_sid else req.anchor_mother_date
    a_low = None if plan_sid else req.anchor_mother_low
    with SessionLocal() as session:
        # One live row per ticker + strategy: tracking it twice double-counts
        # the record (AAPL was tracked again after being marked Traded).
        dup = session.execute(
            select(TradeChance).where(
                TradeChance.code == req.code,
                TradeChance.strategy_id == sid,
                TradeChance.dismissed.is_(False),
            )
        ).scalars().first()
        if dup is not None:
            raise HTTPException(status_code=409, detail=f"{req.code} is already tracked for this strategy")
        state = _evaluate(client, session, sid, req.code, req.timeframe, a_date, a_low)
        if state.stage == "FAILED":
            # Don't create a dead row — say why instead.
            raise HTTPException(status_code=422, detail=state.note)
        s_date, s_low = _anchor_of(state)
        if a_date is None and s_date is not None and session.execute(
            select(TradeChance).where(
                TradeChance.code == req.code,
                TradeChance.strategy_id == sid,
                TradeChance.anchor_mother_date == s_date,
            )
        ).scalars().first():
            raise HTTPException(
                status_code=409,
                detail=f"That {req.code} signal ({s_date}) is already in History — restore it instead",
            )
        row = TradeChance(
            created_at=now,
            updated_at=now,
            strategy_id=sid,
            code=req.code,
            timeframe=req.timeframe,
            context_key=req.context_key,
            note=req.note,
            dismissed=False,
            anchor_mother_date=a_date or s_date,
            anchor_mother_low=a_low if a_date else s_low,
            status=state.stage,
            state_json=state.model_dump_json(),
            last_checked=date.today().isoformat(),
        )
        session.add(row)
        session.commit()
        return _to_out(row)


@router.get("/trade_chances", response_model=list[TradeChanceOut])
def list_chances(include_dismissed: bool = Query(False)) -> list[TradeChanceOut]:
    with SessionLocal() as session:
        rows = (
            session.execute(select(TradeChance).order_by(TradeChance.id.desc()))
            .scalars()
            .all()
        )
        active = strategy_toggle.active_bounce(session)
        return [
            _to_out(r) for r in rows
            if (include_dismissed or not r.dismissed) and strategy_toggle.is_on(r.strategy_id, active=active)
        ]


@router.post("/trade_chances/verify", response_model=list[TradeChanceOut])
def verify(request: Request, id: int | None = Query(None)) -> list[TradeChanceOut]:
    """Re-evaluate every tracked setup (or one, with ?id=) against fresh candles
    and persist the updated stage. This is the daily 'still valid?' check."""
    client = request.app.state.client
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as session:
        active = strategy_toggle.active_bounce(session)
        rows = [  # a switched-off strategy's rows are neither checked nor shown
            r for r in session.execute(select(TradeChance).order_by(TradeChance.id.desc())).scalars().all()
            if strategy_toggle.is_on(r.strategy_id, active=active)
        ]
        for row in rows:
            if not _follow(row) or (id is not None and row.id != id):
                continue
            archived = row.dismissed
            try:
                state = _evaluate(
                    client, session, row.strategy_id, row.code, row.timeframe,
                    row.anchor_mother_date, row.anchor_mother_low,
                )
            except Exception as exc:  # one bad ticker must not fail the whole run
                log.warning("verify [%s] failed: %s", row.code, exc)
                continue
            if archived:
                # Already in History: only follow the trade to its result;
                # never move it or rewrite why it was archived.
                if state.stage == "TRIGGERED":
                    _apply(row, state, now)
                    _record_result(row, state)
                else:
                    # The anchored signal stopped qualifying (e.g. the bars
                    # were revised): it can't be scored, so stop following it
                    # rather than re-checking it on every verify forever.
                    row.status = state.stage
                    row.last_checked = date.today().isoformat()
                continue
            state = _expire_if_stale(row, state)
            # A restored ("pinned") signal stays on the list even if resolved.
            retire = None if row.pinned else _retire_reason(row, state)
            if retire:
                state = state.model_copy(update={"note": f"{_RETIRE_NOTE[retire]} {state.note}"})
            _apply(row, state, now)
            _record_result(row, state)
            # Terminal outcomes drop into History automatically.
            if state.stage in ("FAILED", "EXPIRED"):
                row.dismissed = True
                row.outcome = state.stage.lower()
            elif retire:
                row.dismissed = True
                row.outcome = retire
        session.commit()
        # The daily verify also follows the evidence ledger (cache-only, no
        # network) - the Signals page auto-verifies once a day.
        try:
            evidence_service.score_open(session)
            session.commit()
        except Exception as exc:  # noqa: BLE001 - the verify itself already succeeded
            session.rollback()
            log.warning("evidence scoring failed: %s", exc)
        # Return everything (incl. just-archived) so the client can split
        # active vs History without a second fetch.
        return [_to_out(r) for r in rows]


@router.post("/trade_chances/suggest", response_model=list[SetupSuggestion])
def suggest_setups(req: SuggestRequest) -> list[SetupSuggestion]:
    """Fresh setups on the given tickers (the watchlists) that aren't tracked
    yet, for every trackable strategy. Read-only and cache-only: it suggests,
    it never adds — Track stays a click."""
    codes = [c for c in dict.fromkeys(req.codes) if re.match(r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$", c)]
    with SessionLocal() as session:
        rows = list(session.execute(select(TradeChance)).scalars())
        # Skip a ticker + strategy that's live, and any signal already handled
        # (in History: traded / dismissed / retired) so it isn't offered again.
        tracked = {(r.code, r.strategy_id) for r in rows if not r.dismissed}
        handled = {(r.code, r.strategy_id, r.anchor_mother_date) for r in rows if r.anchor_mother_date}
        return suggest(session, codes, req.timeframe, tracked, handled)


@router.get("/trade_chances/record", response_model=SignalRecord)
def record() -> SignalRecord:
    """The Signals page's own track record: every tracked signal that filled,
    scored target / stop / timeout in R, per strategy — and the subset you
    marked Traded."""
    with SessionLocal() as session:
        active = strategy_toggle.active_bounce(session)
        rows = [
            r for r in session.execute(select(TradeChance)).scalars()
            if (r.result is not None or r.status == "TRIGGERED") and strategy_toggle.is_on(r.strategy_id, active=active)
        ]
        return SignalRecord(
            all=record_rows(rows),
            traded=record_rows([r for r in rows if r.outcome == "traded"]),
            horizon=HORIZON,
        )


@router.get("/signal_summary", response_model=SignalSummary)
def summary(
    code: str = Query(pattern=r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$"),
    earnings: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$", description="next earnings date, if the caller has it"),
) -> SignalSummary:
    """One verdict for a ticker (READY / WAIT / CAUTION / NO_SETUP): its live
    setup, the setup's measured edge, the blockers, and the supporting reads.
    Pure SQLite - cached candles only."""
    with SessionLocal() as session:
        out = signal_summary.build(session, code, next_earnings=earnings)
        _commit_evidence(session)
        return out


@router.post("/signal_summary/batch", response_model=list[SignalSummary])
def summary_batch(req: SummaryBatchRequest, request: Request) -> list[SignalSummary]:
    """The list form for the Signals page, Dashboard and Watchlist rows: one
    verdict per ticker, without the supporting reads. Cache-only candles; the
    earnings blocker comes from the US earnings calendar (two cached calls),
    fetched BEFORE the session opens - never hold one across a network call."""
    codes = [c for c in dict.fromkeys(req.codes) if re.match(r"^[A-Z]{2,3}\.[A-Za-z0-9.\-]+$", c)]
    earnings = signal_summary.upcoming_earnings(request.app.state.client) if codes else {}
    with SessionLocal() as session:
        out = signal_summary.build_many(session, codes, earnings)
        _commit_evidence(session)
        return out


def _commit_evidence(session) -> None:
    """Keep the evidence rows the summary just recorded. Two pages can see
    the same new setup at once; the loser of that race just drops its copy."""
    try:
        session.commit()
    except IntegrityError:
        session.rollback()


@router.get("/signal_evidence", response_model=EvidenceReport)
def evidence() -> EvidenceReport:
    """Read Evidence: how setups did per supporting read (fair value, channel
    calls, earnings distance, indicator vote), from the setup_evidence ledger.
    Scores any open rows first (cache-only)."""
    with SessionLocal() as session:
        # A small batch here keeps the read under the browser's 20 s timeout;
        # the daily verify does the full sweep.
        evidence_service.score_open(session, limit=60)
        session.commit()
        return evidence_service.report(session)


@router.patch("/trade_chances/{cid}", response_model=TradeChanceOut)
def patch(cid: int, body: TradeChancePatch) -> TradeChanceOut:
    with SessionLocal() as session:
        row = session.get(TradeChance, cid)
        if row is None:
            raise HTTPException(status_code=404, detail="not found")
        if body.note is not None:
            row.note = body.note
        if body.dismissed is not None:
            row.dismissed = body.dismissed
            if body.dismissed:  # archive → record why (default: user removed it)
                row.outcome = body.outcome or "removed"
                row.pinned = False
            else:  # restore → back to active, and kept there (no auto-retire)
                row.outcome = None
                row.pinned = True
        elif body.outcome is not None:
            row.outcome = body.outcome
        row.updated_at = datetime.now(timezone.utc).isoformat()
        session.commit()
        return _to_out(row)


@router.delete("/trade_chances/{cid}")
def remove(cid: int) -> dict:
    with SessionLocal() as session:
        res = session.execute(delete(TradeChance).where(TradeChance.id == cid))
        session.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="not found")
        return {"ok": True}
