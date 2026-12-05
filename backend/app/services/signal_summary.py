"""Signal Summary - one verdict per ticker from everything the app knows.

The app grew many separate reads of a ticker (Live Signals, Suggested Setups,
the indicator vote, the video channels' calls, fair value, the backtest win
rate, the Signal Record). This puts them in the order a trade decision is
actually made, and only lets MEASURED evidence move the verdict:

  1. Is there a trade?   a live setup - tracked on the Signals page, or freshly
                         detected by the same scan as Suggested Setups
  2. Does it have edge?  the strategy's measured backtest (all stocks + this
                         ticker) and its live Signal Record
  3. Anything against?   blockers: earnings inside 10 days (the "exit before
                         earnings" rule), an unproven / negative edge, a missed
                         strategy filter, a fill past the entry window, stale data

  READY     a fresh fill (inside the 2-bar entry window), proven edge, no blocker
  WAIT      an order waiting on its trigger (ARMED), or a Force Strike forming
  CAUTION   a setup with at least one blocker
  NO_SETUP  nothing to trade

Supporting reads (the indicator vote, channel calls, fair value) are listed
with `measured` set honestly and never change the verdict. The indicator vote
was measured on 2026-10-05 (267 cached US tickers, 2021-26): on its own it
predicts nothing over 5-20 days, but on Bounce-family LONG trades a bullish
vote at entry averaged about +0.11R vs +0.02 to +0.06R otherwise; on Force
Strike and on Bounce shorts it made no useful difference. Phase 3 (2026-10-06)
also measured: Bounce shorts lose money (-0.09 to -0.12R a trade, now recorded
in backtest_stats so their edge reads "negative"); entering within 10 days of
earnings was slightly worse but not clearly (the blocker stays as a rule);
channel agreement had too few trades to judge (the evidence ledger collects).

Pure SQLite: cached candles only, no moomoo call. The caller passes the next
earnings date when it has one (the stock page already fetched it).
"""

from __future__ import annotations

import logging
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.models import BacktestStat, Candle, EarningsResult, SourceCall, TradeChance
from ..schemas import SetupState, SignalSummary, SummaryEdge, SummaryRead, SummarySetup
from . import evidence_service, source_calls_service, strategy_toggle, tech_signals, valuation_service
from .backtest_stats import stats_by_strategy
from .earnings_track import gap_risk, typical_move
from .force_strike_service import bars_from_rows, is_stale
from .kline_service import drop_unsettled, read_cached
from .signal_outcome import record_rows
from .signal_tracker import FRESH_BARS, STRATEGY_LABEL, suggest

log = logging.getLogger("signal_summary")

BOUNCE_FAMILY = ("bounce", "bounce_basic", "bounce_aggressive")
EARNINGS_DAYS = 10  # earnings this close = exit-before-earnings blocker
MIN_EDGE_TRADES = 100  # backtest trades (all stocks) before an edge counts as proven
WEAK_EDGE_R = 0.15  # proven but thin: below this avg R per trade
CALL_DAYS = 14  # channel calls this recent are shown
CALL_HORIZON = 5  # the Source Accuracy horizon the channel's record is read at


# ---- setups ------------------------------------------------------------------


def _from_state(row: TradeChance, st: SetupState) -> SummarySetup | None:
    """A tracked row -> a live setup, or None when it is no longer live
    (resolved, failed, or a Bounce / BFB with no signal yet)."""
    stage = st.stage
    if stage in ("FAILED", "EXPIRED", "NONE") or st.hit is not None:
        return None
    base = dict(
        strategy_id=row.strategy_id,
        strategy=STRATEGY_LABEL.get(row.strategy_id, row.strategy_id),
        timeframe=row.timeframe,
        stage=stage,
        bars_since=st.bars_since_exe,
        tracked=True,
        chance_id=row.id,
        last_close=st.last_close,
        as_of=st.as_of,
        anchor_signal_date=row.anchor_mother_date if row.strategy_id != "bullish_force_strike" else None,
        anchor_mother_date=row.anchor_mother_date if row.strategy_id == "bullish_force_strike" else None,
        anchor_mother_low=row.anchor_mother_low if row.strategy_id == "bullish_force_strike" else None,
    )
    p = st.plan
    if p is not None:
        return SummarySetup(
            **base, label=p.label, direction=p.direction, entry=p.entry, stop=p.stop,
            target=p.target, signal_date=p.signal_date, valid=p.valid, unworkable=p.unworkable,
        )
    m = st.match
    if m is not None:  # Force Strike, filled
        return SummarySetup(
            **base, label=f"Force Strike {(m.exe_bar or '').replace('_', ' ').lower()}".strip(),
            direction="LONG", entry=m.close, stop=m.strike_low, target=m.target,
            signal_date=m.exe_date, valid=m.valid,
        )
    if row.strategy_id == "bullish_force_strike" and stage in ("ARMED", "WATCHING"):
        return SummarySetup(
            **base,
            label="Force Strike trap printed, waiting for the EXE" if stage == "ARMED"
            else "Force Strike forming",
            direction="LONG", stop=st.strike_low, signal_date=st.strike_date or st.mother_date,
            valid=bool(st.contexts),
        )
    return None


def live_setups(session: Session, code: str) -> list[SummarySetup]:
    """Every live setup on `code`: the tracked ones plus fresh detections
    (DAY and WEEK) that aren't tracked or already handled. Best first."""
    rows = list(session.execute(select(TradeChance).where(TradeChance.code == code)).scalars())
    out: list[SummarySetup] = []
    active = strategy_toggle.active_bounce(session)
    rows = [r for r in rows if strategy_toggle.is_on(r.strategy_id, active=active)]  # switched-off variants hidden
    for r in rows:
        if r.dismissed or not r.state_json:
            continue
        s = _from_state(r, SetupState.model_validate_json(r.state_json))
        if s is not None:
            out.append(s)
    tracked = {(r.code, r.strategy_id) for r in rows if not r.dismissed}
    handled = {(r.code, r.strategy_id, r.anchor_mother_date) for r in rows if r.anchor_mother_date}
    for tf in ("DAY", "WEEK"):
        for g in _detect(session, code, tf, tracked, handled):
            for s in g.strategies:
                out.append(SummarySetup(
                    strategy_id=s.strategy_id,
                    strategy=STRATEGY_LABEL.get(s.strategy_id, s.strategy_id),
                    label=g.label, timeframe=tf, direction=g.direction, stage=s.stage,
                    entry=s.entry, stop=s.stop, target=s.target, signal_date=g.signal_date,
                    bars_since=s.bars_since, valid=s.valid,
                    anchor_signal_date=s.anchor_signal_date,
                    anchor_mother_date=s.anchor_mother_date,
                    anchor_mother_low=s.anchor_mother_low,
                    last_close=g.last_close,
                ))
    return sorted(out, key=_rank, reverse=True)


# Fresh detections per (code, tf), reused until the cache gets a new or
# re-synced daily bar (the detectors scan the whole history - ~70 ms a ticker,
# so a 100-ticker list would cost seconds on every load otherwise).
_DETECTED: dict[tuple[str, str], tuple[tuple, list]] = {}


def _detect(session: Session, code: str, tf: str, tracked: set, handled: set) -> list:
    newest = session.execute(
        select(func.max(Candle.time_key), func.max(Candle.synced_at))
        .where(Candle.code == code, Candle.period == "K_DAY")
    ).one()
    sig = (
        tuple(newest), date.today().isoformat(), strategy_toggle.active_bounce(session),
        frozenset(x for x in tracked if x[0] == code), frozenset(x for x in handled if x[0] == code),
    )
    hit = _DETECTED.get((code, tf))
    if hit and hit[0] == sig:
        return hit[1]
    out = suggest(session, [code], tf, tracked, handled)
    _DETECTED[(code, tf)] = (sig, out)
    return out


def clear_detect_cache() -> None:
    """Drop the cached detections (a strategy was switched on / off)."""
    _DETECTED.clear()


def _fresh(s: SummarySetup) -> bool:
    return s.stage == "TRIGGERED" and (s.bars_since or 0) <= FRESH_BARS


def _rank(s: SummarySetup) -> tuple:
    stage = 3 if _fresh(s) else 2 if s.stage == "ARMED" else 1 if s.stage == "TRIGGERED" else 0
    return (stage, s.valid, s.timeframe == "DAY", s.tracked)


# ---- measured edge -----------------------------------------------------------


def edge_status(all_trades: int, all_avg_r: float | None) -> str:
    if all_trades < MIN_EDGE_TRADES or all_avg_r is None:
        return "unproven"
    if all_avg_r <= 0:
        return "negative"
    return "weak" if all_avg_r < WEAK_EDGE_R else "proven"


class _Ctx:
    """What every ticker in a batch shares: the backtest roll-up per
    timeframe, the live Signal Record per strategy and the channels'
    scoreboard - computed once, not once per ticker."""

    def __init__(self, session: Session):
        self.session = session
        self._by_tf: dict = {}
        self._live: dict | None = None
        self._board: dict | None = None
        self._effects: dict | None = None

    def effects(self) -> dict:
        """Read Evidence status per read (helps / no_effect / ...), once."""
        if self._effects is None:
            self._effects = evidence_service.effects(self.session)
        return self._effects

    def typical_move(self, code: str) -> float | None:
        """The stock's usual report-day move from its stored track record."""
        rx = self.session.execute(
            select(EarningsResult.reaction_pct)
            .where(EarningsResult.code == code)
            .order_by(EarningsResult.report_date.desc())
            .limit(4)
        ).scalars().all()
        return typical_move(list(rx))

    def promoted(self) -> list[str]:
        return [k for k, (status, _b) in self.effects().items() if status == "helps"]

    def stats(self, tf: str):
        if tf not in self._by_tf:
            self._by_tf[tf] = stats_by_strategy(self.session, tf)
        return self._by_tf[tf]

    def live(self, sid: str):
        if self._live is None:
            rows = [r for r in self.session.execute(select(TradeChance)).scalars() if r.result is not None]
            self._live = {r.strategy_id: r for r in record_rows(rows)}
        return self._live.get(sid)

    def board(self) -> dict:
        if self._board is None:
            self._board = {
                b["source"]: next((x for x in b["overall"] if x["horizon"] == CALL_HORIZON), None)
                for b in source_calls_service.scoreboard(self.session)["sources"]
            }
        return self._board


def _edge(ctx: _Ctx, code: str, s: SummarySetup) -> SummaryEdge:
    session = ctx.session
    every = next(
        (r for r in ctx.stats(s.timeframe) if r.strategy_id == s.strategy_id and r.direction == s.direction),
        None,
    )
    mine = session.execute(
        select(BacktestStat).where(
            BacktestStat.code == code, BacktestStat.strategy_id == s.strategy_id,
            BacktestStat.direction == s.direction, BacktestStat.timeframe == s.timeframe,
        )
    ).scalars().all()
    c_trades = sum(r.trades for r in mine)
    c_wins = sum(r.wins for r in mine)
    c_r = sum((r.avg_r or 0.0) * r.trades for r in mine)
    live = ctx.live(s.strategy_id)
    a_trades = every.trades if every else 0
    a_r = every.avg_r if every else None
    return SummaryEdge(
        status=edge_status(a_trades, a_r),
        all_trades=a_trades,
        all_win_rate=every.win_rate if every else None,
        all_avg_r=a_r,
        code_trades=c_trades,
        code_win_rate=round(c_wins / c_trades, 4) if c_trades else None,
        code_avg_r=round(c_r / c_trades, 3) if c_trades else None,
        live_resolved=live.resolved if live else 0,
        live_wins=live.wins if live else 0,
        live_avg_r=live.avg_r if live else None,
    )


# ---- blockers + verdict ------------------------------------------------------


def _days_until(day: str | None, today: date) -> int | None:
    try:
        return (datetime.strptime((day or "")[:10], "%Y-%m-%d").date() - today).days
    except ValueError:
        return None


def blockers_for(
    s: SummarySetup,
    edge: SummaryEdge,
    next_earnings: str | None,
    today: date,
    typical_move: float | None = None,
) -> list[str]:
    out: list[str] = []
    if s.unworkable:
        out.append(s.unworkable)
    days = _days_until(next_earnings, today)
    if days is not None and 0 <= days <= EARNINGS_DAYS:
        # A strategy RULE (gap risk), not a measured edge: entries this close to
        # earnings averaged slightly less in the 2022-26 backtest, but not clearly.
        msg = f"Earnings in {days} day{'s' if days != 1 else ''} ({next_earnings}) — the strategy rule is to exit before earnings"
        # The gap risk itself IS measured (earnings_track.GAP_RISK): this stock's
        # usual report-day move against THIS setup's stop.
        stop_pct = abs(s.entry - s.stop) / s.entry if s.entry and s.stop is not None else None
        risk = gap_risk(typical_move, stop_pct)
        if risk:
            msg += (
                f". Its report-day move averages ±{typical_move * 100:.1f}%, {risk['ratio']:.1f}× this stop; "
                f"{risk['worse_than_1_5r'] * 100:.0f}% of reports like that ended the day worse than −1.5R"
            )
        out.append(msg)
    if edge.status == "unproven":
        out.append(
            f"{s.strategy} isn't proven yet on {'weekly' if s.timeframe == 'WEEK' else 'daily'} bars — "
            f"{edge.all_trades} backtest trades, needs {MIN_EDGE_TRADES}"
        )
    elif edge.status == "negative":
        out.append(f"{s.strategy} loses money in the backtest ({edge.all_avg_r:+.2f}R a trade)")
    if not s.valid:
        out.append("A strategy filter missed — the measured edge only covers signals that pass")
    if s.stage == "TRIGGERED" and not _fresh(s):
        out.append(f"Filled {s.bars_since} bars ago — past the {FRESH_BARS}-bar entry window")
    if s.as_of and is_stale(s.as_of, s.timeframe):
        out.append(f"Price data is from {s.as_of[:10]} — open the Signals page to refresh")
    return out


def decide(s: SummarySetup | None, blockers: list[str]) -> tuple[str, str]:
    """(verdict, headline). Only the setup and the blockers decide it."""
    if s is None:
        return "NO_SETUP", "No strategy setup on this ticker right now"
    if blockers:
        return "CAUTION", blockers[0]
    buy = "buy" if s.direction == "LONG" else "sell"
    tf = "weekly" if s.timeframe == "WEEK" else "daily"
    if s.stage == "TRIGGERED":
        ago = "on the latest bar" if not s.bars_since else f"{s.bars_since} bar{'s' if s.bars_since != 1 else ''} ago"
        return "READY", f"{s.strategy} ({tf}) filled {ago} — inside the entry window"
    if s.stage == "ARMED" and s.entry is not None:
        return "WAIT", f"{s.strategy} ({tf}) armed — {buy} only if price breaks {s.entry:,.2f}"
    return "WAIT", f"{s.strategy} ({tf}) is forming — no entry yet"


# ---- supporting reads (never change the verdict) ------------------------------


def _indicator_read(session: Session, code: str, s: SummarySetup | None) -> SummaryRead | None:
    start = (date.today() - timedelta(days=tech_signals.LOOKBACK_DAYS)).isoformat()
    bars = bars_from_rows(drop_unsettled(read_cached(session, code, start, "K_DAY")), "DAY")
    t = tech_signals.analyse(bars)
    if t is None:
        return None
    tone_word = {1: "bullish", -1: "bearish", 0: "neutral"}[t["tone"]]
    value = f"{t['verdict']} · {t['bulls']} bull / {t['bears']} bear"
    if s is not None and s.strategy_id in BOUNCE_FAMILY and s.direction == "LONG":
        tone = "pro" if t["tone"] == 1 else "con" if t["tone"] == -1 else "neutral"
        return SummaryRead(
            key="indicators", label="Indicator Read", value=value, tone=tone, measured=True,
            note=f"Vote is {tone_word}. Measured on Bounce longs: a bullish vote at entry averaged "
                 "about +0.11R a trade vs +0.02 to +0.06R otherwise.",
        )
    if s is not None and s.strategy_id in BOUNCE_FAMILY and s.direction == "SHORT":
        return SummaryRead(
            key="indicators", label="Indicator Read", value=value, tone="neutral", measured=True,
            note=f"Vote is {tone_word}. Measured: on Bounce shorts it makes no useful difference "
                 "(and Bounce shorts lose money in the backtest either way).",
        )
    if s is not None and s.strategy_id == "bullish_force_strike":
        return SummaryRead(
            key="indicators", label="Indicator Read", value=value, tone="neutral", measured=True,
            note="Measured: the vote makes no difference to Force Strike results.",
        )
    return SummaryRead(
        key="indicators", label="Indicator Read", value=value, tone="neutral", measured=False,
        note=f"Vote is {tone_word}. On its own it doesn't predict the next 5-20 days (measured) — "
             "it describes the chart, it isn't a trade signal.",
    )


def _source_reads(ctx: _Ctx, code: str, long: bool, today: date) -> list[SummaryRead]:
    session = ctx.session
    since = (today - timedelta(days=CALL_DAYS)).isoformat()
    calls = session.execute(
        select(SourceCall)
        .where(SourceCall.code == code, SourceCall.call_date >= since,
               SourceCall.stance.in_(("bullish", "bearish")))
        .order_by(SourceCall.call_date.desc())
    ).scalars().all()
    latest: dict[str, SourceCall] = {}
    for c in calls:
        latest.setdefault(c.source, c)
    if not latest:
        return []
    board = ctx.board()
    out: list[SummaryRead] = []
    for source, c in latest.items():
        cell = board.get(source) or {}
        wr, lo, n = cell.get("win_rate"), cell.get("wilson_lo"), cell.get("scored") or 0
        proven = lo is not None and lo > 0.5
        agrees = (c.stance == "bullish") == long
        days = _days_until(c.call_date, today)
        ago = "today" if not days else f"{-days}d ago"
        if wr is None:
            record = "not scored yet"
        elif proven:
            record = f"{wr * 100:.0f}% right at {CALL_HORIZON} days over {n} calls — reliably above a coin flip"
        elif wr < 0.5:
            record = f"{wr * 100:.0f}% right at {CALL_HORIZON} days over {n} calls — below a coin flip"
        else:
            record = f"{wr * 100:.0f}% right at {CALL_HORIZON} days over {n} calls — not yet proven"
        out.append(SummaryRead(
            key=f"source:{source}", label=source,
            value=f"{c.stance.title()} · {ago}",
            tone=("pro" if agrees else "con") if proven else "neutral",
            measured=proven,
            note=record + (f". “{c.note}”" if c.note else ""),
        ))
    out.sort(key=lambda r: (not r.measured, r.label))
    return out


def _fair_value_read(session: Session, code: str, long: bool) -> SummaryRead | None:
    v = valuation_service.get_for_code(session, code)
    if v is None or v.discount_pct is None:
        return None
    dp = v.discount_pct
    against = dp >= 10 if long else dp <= -10
    favour = dp <= -10 if long else dp >= 10
    word = "over" if dp > 0 else "under"
    return SummaryRead(
        key="fair_value", label="Fair Value",
        value=f"{abs(dp):.0f}% {word}valued" if abs(dp) >= 1 else "At fair value",
        tone="con" if against else "pro" if favour else "neutral",
        measured=False,
        note="ValueSource valuation. Not measured as a timing signal yet — background only.",
    )


# ---- evidence snapshot (phase 3) ------------------------------------------------

_EVIDENCE_WORD = {
    "collecting": "collecting evidence on tracked setups",
    "helps": "proven on tracked setups — it now moves the verdict",
    "no_effect": "no measurable effect on tracked setups",
    "backwards": "worked backwards on tracked setups so far",
}


_KIND_NAME = {"channels": "source calls", "indicators": "the indicator vote", "fair_value": "fair value"}


def _add_evidence_notes(ctx: _Ctx, reads: list[SummaryRead]) -> str | None:
    """The ledger's verdict on each read kind. A kind that proved itself or
    worked backwards says so on its own reads (that is news); the quiet
    statuses (collecting / no effect) are summed up in ONE line for the list,
    returned for SignalSummary.ledger_note, instead of repeating on every row.
    A fair-value read becomes Measured once the ledger shows it helps."""
    eff = ctx.effects()
    quiet: dict[str, list[str]] = {}
    for r in reads:
        kind = "channels" if r.key.startswith("source:") else r.key
        if kind not in eff:
            continue
        status, buckets = eff[kind]
        if status in ("helps", "backwards"):
            r.note = f"{r.note} Ledger: {_EVIDENCE_WORD[status]}."
        else:
            name = _KIND_NAME.get(kind, kind)
            if name not in quiet.setdefault(status, []):
                quiet[status].append(name)
        if kind == "fair_value" and status == "helps":
            r.measured = True
    parts = []
    if quiet.get("no_effect"):
        parts.append(f"{_join(quiet['no_effect'])} had no measurable effect on your tracked setups so far")
    if quiet.get("collecting"):
        parts.append(f"{_join(quiet['collecting'])} still collecting evidence")
    if not parts:
        return None
    s = "; ".join(parts)
    return f"Ledger: {s[0].upper()}{s[1:]}."


def _join(names: list[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def _vote_tone(session: Session, code: str) -> int | None:
    start = (date.today() - timedelta(days=tech_signals.LOOKBACK_DAYS)).isoformat()
    t = tech_signals.analyse(bars_from_rows(drop_unsettled(read_cached(session, code, start, "K_DAY")), "DAY"))
    return t["tone"] if t else None


def snapshot(ctx: _Ctx, code: str, s: SummarySetup, next_earnings: str | None, today: date) -> dict:
    """The reads as they stand today, in the ledger's shape."""
    session = ctx.session
    v = valuation_service.get_for_code(session, code)
    since = (today - timedelta(days=CALL_DAYS)).isoformat()
    calls = session.execute(
        select(SourceCall.source, SourceCall.stance)
        .where(SourceCall.code == code, SourceCall.call_date >= since,
               SourceCall.stance.in_(("bullish", "bearish")))
    ).all()
    want = "bullish" if s.direction == "LONG" else "bearish"
    agree = [src for src, stance in calls if stance == want]
    oppose = [src for src, stance in calls if stance != want]
    board = ctx.board() if calls else {}
    proven = {src for src, cell in board.items() if cell and (cell.get("wilson_lo") or 0) > 0.5}
    days = _days_until(next_earnings, today)
    return {
        "vote_tone": _vote_tone(session, code),
        "fair_discount": v.discount_pct if v else None,
        "channels": "agree" if agree and not oppose else "oppose" if oppose and not agree else "mixed" if calls else "none",
        "proven_agree": any(x in proven for x in agree),
        "proven_oppose": any(x in proven for x in oppose),
        "days_to_earnings": days if days is not None and days >= 0 else None,
    }


class _Snap:
    """A snapshot dict read like a ledger row (for evidence_service.classify)."""

    def __init__(self, direction: str, d: dict):
        self.direction = direction
        self.__dict__.update(d)


# ---- entry point -------------------------------------------------------------

_VERDICT_RANK = {"READY": 3, "WAIT": 2, "CAUTION": 1, "NO_SETUP": 0}
_EDGE_RANK = {"proven": 3, "weak": 2, "unproven": 1, "negative": 0}


def build(
    session: Session,
    code: str,
    next_earnings: str | None = None,
    today: date | None = None,
    *,
    ctx: _Ctx | None = None,
    with_reads: bool = True,
    record: bool = True,
) -> SignalSummary:
    today = today or date.today()
    ctx = ctx or _Ctx(session)
    # Judge every live setup on its own, then lead with the best verdict (a
    # proven daily fill beats an unproven weekly one at a later stage).
    judged = []
    promoted = ctx.promoted()
    for s in live_setups(session, code):
        edge = _edge(ctx, code, s)
        blockers = blockers_for(s, edge, next_earnings, today, ctx.typical_move(code) if next_earnings else None)
        new = record and s.stage in ("ARMED", "TRIGGERED") and not evidence_service.exists(session, code, s)
        snap = snapshot(ctx, code, s, next_earnings, today) if (new or promoted) else None
        if new and snap is not None:
            evidence_service.record(session, code, s, snap, today)
        for read in promoted:  # a read the evidence ledger proved now counts
            if snap is not None and evidence_service.classify(_Snap(s.direction, snap), read) == "bad":
                blockers.append(f"{evidence_service.READS[read][0]} argues against it (measured on tracked setups)")
        verdict, headline = decide(s, blockers)
        s.verdict = verdict
        s.blockers = blockers
        judged.append((_VERDICT_RANK[verdict], s, edge, blockers, headline))
    judged.sort(key=lambda j: (j[0], _EDGE_RANK[j[2].status], -len(j[3]), _rank(j[1])), reverse=True)
    lead, edge, blockers = (judged[0][1], judged[0][2], judged[0][3]) if judged else (None, None, [])
    verdict, headline = decide(lead, blockers)
    setups = [j[1] for j in judged]
    long = lead.direction == "LONG" if lead else True
    reads: list[SummaryRead] = []
    if with_reads:
        ind = _indicator_read(session, code, lead)
        if ind:
            reads.append(ind)
        reads += _source_reads(ctx, code, long, today)
        fv = _fair_value_read(session, code, long)
        if fv:
            reads.append(fv)
        ledger_note = _add_evidence_notes(ctx, reads)
    else:
        ledger_note = None
    return SignalSummary(
        code=code, verdict=verdict, headline=headline, setup=lead, others=setups[1:],
        edge=edge, blockers=blockers, reads=reads, ledger_note=ledger_note,
        as_of=lead.as_of if lead else None,
    )


def build_many(
    session: Session,
    codes: list[str],
    earnings: dict[str, str] | None = None,
    today: date | None = None,
) -> list[SignalSummary]:
    """The list form (Signals page, Dashboard, Watchlist rows): one summary per
    ticker without the supporting reads, sharing one context. Cache-only."""
    ctx = _Ctx(session)
    earnings = earnings or {}
    return [
        build(session, c, earnings.get(c), today, ctx=ctx, with_reads=False)
        for c in dict.fromkeys(codes)
    ]


def upcoming_earnings(client, today: date | None = None) -> dict[str, str]:
    """code -> next earnings date inside the blocker window, from the US
    earnings calendar (two week-long calls, cached 6 h by the client). Call it
    BEFORE opening a session - it may go to moomoo. Empty on any failure: the
    earnings blocker is then simply not applied."""
    today = today or date.today()
    out: dict[str, str] = {}
    try:
        for k in (0, 7):
            begin = today + timedelta(days=k)
            for r in client.earnings_calendar_range(begin.isoformat(), (begin + timedelta(days=6)).isoformat()):
                code, d = str(r.get("security") or ""), str(r.get("earnings_date") or "")[:10]
                if code and d and (code not in out or d < out[code]):
                    out[code] = d
    except Exception as exc:  # noqa: BLE001 - soft: the verdict still works without it
        log.warning("earnings calendar for the summary batch failed: %s", exc)
        return {}
    return out
