"""App-managed exits - the stop / target the paper account can't hold.

moomoo's paper account accepts LIMIT and MARKET orders only, so a protective
stop or a take-profit can't be left with the broker. This module keeps them
here (db.models.ManagedExit) and a watcher (main._background_exit_watch, every
60 s) sends the exit as a MARKET order when the last price crosses a level.

Safety, in order of importance:
- Orders go through MoomooClient.place_order -> _paper_trade_call, the same
  firewalled paper-only path as every other order; nothing new reaches the SDK.
- Claim before send: a row flips active -> firing in its own committed
  transaction (a conditional UPDATE), and only the caller that won the claim
  places the order - one exit per row, even if two loops overlapped.
- The position is re-read right before sending; the exit qty is capped at what
  is actually held, in the direction actually held. No position, no order.
- US regular hours only (paper has no extended hours; a MARKET order outside
  them would just sit).
- A global pause (AppSetting `exits.paused`) and a 3-strike error stop.
- Network calls never run inside a DB transaction (live-scans lock rule).

`evaluate()` is pure (no I/O), so the trigger and breakeven rules are tested
directly in tests/test_exit_service.py.
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..db.models import AppSetting, ManagedExit
from ..schemas import ManagedExitIn, ManagedExitOut, ManagedExitPatch, OrderPlanIn
from . import journal_service

log = logging.getLogger("exits")

PAUSE_KEY = "exits.paused"
MAX_ERRORS = 3
# An exit set with a ticket whose order never filled shouldn't wait forever.
UNSEEN_EXPIRY = timedelta(days=3)
_NY = ZoneInfo("America/New_York")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def us_session_open(now: datetime | None = None) -> bool:
    """Regular US hours, 9:30-16:00 New York, Mon-Fri (holidays not known)."""
    t = (now or _now()).astimezone(_NY)
    if t.weekday() >= 5:
        return False
    mins = t.hour * 60 + t.minute
    return 570 <= mins < 960


# A closes-only trail is judged on the day's close. The watcher can't see the
# close itself and must send its MARKET order while the market is still open, so
# it treats the last price in the session's final minutes as the close.
CLOSE_WINDOW_MIN = 10


def near_close(now: datetime | None = None) -> bool:
    """The last CLOSE_WINDOW_MIN minutes of regular US hours (15:50-16:00 New
    York). Half-day sessions aren't known, so on those a closes-only trail
    simply isn't checked that day."""
    t = (now or _now()).astimezone(_NY)
    mins = t.hour * 60 + t.minute
    return us_session_open(now) and mins >= 960 - CLOSE_WINDOW_MIN


@dataclass
class Decision:
    """What one look at the price means for one exit."""

    fire: str | None = None  # "stop" | "target" | "trail" | "time"
    new_stop: float | None = None  # breakeven / trail move to apply (persisted)
    new_high: float | None = None  # trailing high-water mark to persist


def _r(row: ManagedExit) -> float | None:
    """1R in price: entry to the stop it was set with."""
    if row.entry and row.initial_stop:
        r = abs(row.entry - row.initial_stop)
        return r if r > 0 else None
    return None


def levels_problem(long: bool, entry: float | None, stop: float | None, target: float | None) -> str | None:
    """Why these levels can't work from this entry, or None. A target already
    behind the entry would sell the moment the exit is armed, and a stop already
    past it would sell into an instant loss (the SMCI case, 2026-10-21: a market
    buy at 35.73 kept a signal's 35.57 target and was sold a minute later)."""
    if not entry or entry <= 0:
        return None
    if long:
        if target is not None and target <= entry:
            return f"the target {target:g} is at or below the entry {entry:g}, so it would sell straight away"
        if stop is not None and stop >= entry:
            return f"the stop {stop:g} is at or above the entry {entry:g}, so it would sell straight into a loss"
    else:
        if target is not None and target >= entry:
            return f"the target {target:g} is at or above the entry {entry:g}, so it would cover straight away"
        if stop is not None and stop <= entry:
            return f"the stop {stop:g} is at or below the entry {entry:g}, so it would cover straight into a loss"
    return None


def trail_level(row: ManagedExit, best: float) -> float | None:
    """The trailing stop for a best price seen of `best`."""
    if not row.trail_type or not row.trail_value:
        return None
    if row.trail_type == "pct":
        off = best * row.trail_value / 100.0
    elif row.trail_type == "r":
        r = _r(row)
        if r is None:
            return None
        off = row.trail_value * r
    else:
        off = row.trail_value
    return round(best - off, 4) if row.long else round(best + off, 4)


def evaluate(row: ManagedExit, last: float, today_ny: str | None = None, at_close: bool = False) -> Decision:
    """Pure: given the last price (and today's New York date), what happens?

    Long: stop hit when last <= stop, target when last >= target. Short mirrors.
    - Breakeven: once price is `breakeven_at_r` R in favour (R = entry - initial
      stop), the stop moves to the entry ("move the stop to breakeven at +1R").
    - Trailing: the best price seen (`high_water`, lowest for a short) ratchets,
      and the stop follows it by `trail_value` (%, $ or R). It fires as "trail"
      when the trail is what got hit. `trail_activate_r`: no trailing until the
      best price is that many R in favour. `trail_on_close`: the best price only
      moves, and the trail only fires, when `at_close` (the session's last
      minutes) - in between, only the initial / breakeven stop can fire.
    - Time exit: on / after `time_exit_date` (New York), close as "time".
    All stop moves are applied before the stop check, and a stop only tightens."""
    long = row.long
    stop = row.stop
    d = Decision()
    trailed = False
    if row.breakeven_at_r and row.entry and row.initial_stop and stop is not None:
        r = abs(row.entry - row.initial_stop)
        if r > 0:
            hit = last >= row.entry + row.breakeven_at_r * r if long else last <= row.entry - row.breakeven_at_r * r
            if hit and (stop < row.entry if long else stop > row.entry):
                d.new_stop = stop = row.entry
    closes_only = bool(row.trail_on_close)
    best = None
    if row.trail_type and row.trail_value:
        seed = row.high_water if row.high_water is not None else (row.entry or last)
        best = seed
        if not closes_only or at_close:
            best = max(seed, last) if long else min(seed, last)
        if best != row.high_water:
            d.new_high = best
        r = _r(row)
        armed = True
        if row.trail_activate_r and row.entry:
            gain = (best - row.entry) if long else (row.entry - best)
            armed = r is not None and gain >= row.trail_activate_r * r
        level = trail_level(row, best) if armed else None
        if level is not None and (stop is None or (level > stop if long else level < stop)):
            d.new_stop = stop = level
            trailed = True
        elif level is not None and stop == level:
            trailed = True
    crossed = lambda lvl: last <= lvl if long else last >= lvl  # noqa: E731
    if stop is not None and crossed(stop):
        if trailed and closes_only and not at_close:
            # A dip through a closes-only trail mid-session doesn't count; only
            # the stop the trade had before trailing (initial, or the entry once
            # breakeven was earned) still protects it intraday.
            floor = row.initial_stop
            r = _r(row)
            if row.breakeven_at_r and r and row.entry is not None:
                peak = max(best or last, last) if long else min(best or last, last)
                gain = (peak - row.entry) if long else (row.entry - peak)
                if gain >= row.breakeven_at_r * r:
                    floor = row.entry
            if floor is not None and crossed(floor):
                d.fire = "stop"
        else:
            d.fire = "trail" if trailed else "stop"
    elif row.target is not None and (last >= row.target if long else last <= row.target):
        d.fire = "target"
    elif row.time_exit_date and today_ny and today_ny >= row.time_exit_date:
        d.fire = "time"
    return d


# ---- CRUD -------------------------------------------------------------------


def to_out(r: ManagedExit) -> ManagedExitOut:
    return ManagedExitOut(
        id=r.id, code=r.code, long=r.long, qty=r.qty, entry=r.entry, stop=r.stop,
        initial_stop=r.initial_stop, target=r.target, breakeven_at_r=r.breakeven_at_r,
        trail_type=r.trail_type, trail_value=r.trail_value, high_water=r.high_water,
        trail_activate_r=r.trail_activate_r, trail_on_close=bool(r.trail_on_close),
        time_exit_date=r.time_exit_date, status=r.status, seen_position=r.seen_position, fired_reason=r.fired_reason,
        fired_at=r.fired_at, fired_price=r.fired_price, exit_order_id=r.exit_order_id,
        last_error=r.last_error, errors=r.errors, source_order_id=r.source_order_id,
        created_at=r.created_at, updated_at=r.updated_at,
    )


def create(session: Session, body: ManagedExitIn) -> ManagedExitOut:
    """One active exit per ticker: setting a new one cancels the old. Levels
    that would fire at once from the entry are refused (ValueError)."""
    bad = levels_problem(body.long, body.entry, body.stop, body.target)
    if bad:
        raise ValueError(f"Exit not set: {bad}.")
    stamp = _now().isoformat()
    session.execute(
        update(ManagedExit)
        .where(ManagedExit.code == body.code, ManagedExit.status == "active")
        .values(status="cancelled", updated_at=stamp)
    )
    row = ManagedExit(
        code=body.code, long=body.long, qty=body.qty, entry=body.entry, stop=body.stop,
        initial_stop=body.stop, target=body.target, breakeven_at_r=body.breakeven_at_r,
        trail_type=body.trail_type, trail_value=body.trail_value if body.trail_type else None,
        trail_activate_r=body.trail_activate_r if body.trail_type else None,
        trail_on_close=body.trail_on_close if body.trail_type else False,
        time_exit_date=body.time_exit_date, status="active", seen_position=False, errors=0,
        source_order_id=body.source_order_id, created_at=stamp, updated_at=stamp,
    )
    session.add(row)
    session.commit()
    return to_out(row)


def patch(session: Session, exit_id: int, body: ManagedExitPatch) -> ManagedExitOut | None:
    row = session.get(ManagedExit, exit_id)
    if row is None:
        return None
    if body.stop is not None:
        row.stop = body.stop
    if body.target is not None:
        row.target = body.target
    if body.clear_target:
        row.target = None
    if body.breakeven_at_r is not None:
        row.breakeven_at_r = body.breakeven_at_r or None
    if body.trail_type == "off":
        row.trail_type = row.trail_value = row.trail_activate_r = None
        row.trail_on_close = False
    elif body.trail_type is not None:
        if body.trail_type == "r" and _r(row) is None:
            raise ValueError("a trail in R needs an entry and a stop (they define 1R)")
        row.trail_type = body.trail_type
        if body.trail_value is not None:
            row.trail_value = body.trail_value
    if body.trail_activate_r is not None:
        row.trail_activate_r = body.trail_activate_r or None
    if body.trail_on_close is not None:
        row.trail_on_close = body.trail_on_close
    if body.time_exit_date is not None:
        row.time_exit_date = body.time_exit_date or None
    if not body.cancel and row.status in ("active", "error") and (body.stop is not None or body.target is not None or body.rearm):
        # an edit can't leave a target behind the entry (it would fire the
        # moment it's watched). A stop past the entry is allowed here: once in
        # profit, raising it to lock gains is the point.
        bad = levels_problem(row.long, row.entry, None, row.target)
        if bad:
            session.rollback()
            raise ValueError(f"Not saved: {bad}.")
    if body.cancel and row.status in ("active", "error"):
        row.status = "cancelled"
    if body.rearm and row.status == "error":
        row.status, row.errors, row.last_error = "active", 0, None
    row.updated_at = _now().isoformat()
    session.commit()
    return to_out(row)


def list_exits(session: Session, code: str | None = None, recent_days: int = 14) -> list[ManagedExitOut]:
    since = (_now() - timedelta(days=recent_days)).isoformat()
    q = select(ManagedExit).where(
        (ManagedExit.status.in_(("active", "firing", "error"))) | (ManagedExit.updated_at >= since)
    )
    if code:
        q = q.where(ManagedExit.code == code)
    return [to_out(r) for r in session.scalars(q.order_by(ManagedExit.created_at.desc())).all()]


def is_paused(session: Session) -> bool:
    row = session.get(AppSetting, PAUSE_KEY)
    try:
        return bool(json.loads(row.value)) if row else False
    except ValueError:
        return False


def set_paused(session: Session, paused: bool) -> None:
    row = session.get(AppSetting, PAUSE_KEY)
    stamp = _now().isoformat()
    if row is None:
        session.add(AppSetting(key=PAUSE_KEY, value=json.dumps(paused), updated_at=stamp))
    else:
        row.value, row.updated_at = json.dumps(paused), stamp
    session.commit()


# ---- the watcher's one pass ---------------------------------------------------


def run_once(client, session_factory, now: datetime | None = None) -> list[str]:
    """One watcher pass. Returns a log line per action taken (for tests/logs).

    Reads the active rows in a short session, does the network reads with no
    session open, then claims + sends each trigger in turn."""
    now = now or _now()
    actions: list[str] = []
    with session_factory() as session:
        if is_paused(session):
            return actions
        rows = session.scalars(select(ManagedExit).where(ManagedExit.status == "active")).all()
        active = [(r.id, r.code) for r in rows]
    if not active:
        return actions
    us = [c for _, c in active if c.startswith("US.")]
    if us and not us_session_open(now):
        return actions
    codes = sorted({c for _, c in active})
    prices = client.snapshots(codes)
    pos = client.positions("paper")
    held = {p.get("code"): float(p.get("qty") or 0) for p in pos}
    cost = {p.get("code"): float(p.get("cost_price") or 0) or None for p in pos}

    for exit_id, code in active:
        with session_factory() as session:
            row = session.get(ManagedExit, exit_id)
            if row is None or row.status != "active":
                continue
            qty_held = held.get(code, 0.0)
            same_side = qty_held > 0 if row.long else qty_held < 0
            if not same_side:
                if row.seen_position:
                    row.status, row.updated_at = "done", now.isoformat()
                    actions.append(f"{code}: position closed - exit done")
                elif now - datetime.fromisoformat(row.created_at) > UNSEEN_EXPIRY:
                    row.status, row.updated_at = "cancelled", now.isoformat()
                    actions.append(f"{code}: entry never filled - exit expired")
                session.commit()
                continue
            if not row.seen_position:
                row.seen_position = True
                # Arming: measure from what was actually paid (a market fill, or
                # an add that moved the average), not the plan's entry, and hold
                # off if the levels are already behind it.
                if cost.get(code):
                    row.entry = round(cost[code], 4)
                bad = levels_problem(row.long, row.entry, row.stop, row.target)
                if bad:
                    row.status, row.updated_at = "error", now.isoformat()
                    row.last_error = f"Held off, nothing sold: {bad}. Edit the levels, then Re-arm."
                    actions.append(f"{code}: held off - {bad}")
                    session.commit()
                    continue
            last = prices.get(code)
            if last is None:
                session.commit()
                continue
            d = evaluate(row, float(last), now.astimezone(_NY).date().isoformat(), at_close=near_close(now))
            if d.new_high is not None:
                row.high_water = d.new_high
            if d.new_stop is not None:
                row.stop = d.new_stop
                actions.append(f"{code}: stop raised to {d.new_stop}")
            row.updated_at = now.isoformat()
            session.commit()
            if not d.fire:
                continue
            # Claim: active -> firing, committed, before any order is sent.
            won = session.execute(
                update(ManagedExit)
                .where(ManagedExit.id == exit_id, ManagedExit.status == "active")
                .values(status="firing", fired_reason=d.fire, updated_at=now.isoformat())
            ).rowcount
            session.commit()
            if won != 1:
                continue
            exit_qty = min(abs(qty_held), row.qty) if row.qty else abs(qty_held)
            side = "SELL" if row.long else "BUY"
        # Network: no session open.
        try:
            res = client.place_order(code=code, side=side, qty=exit_qty, order_type="MARKET", price=None)
            order_id = str(res.get("order_id", ""))
            err = None
        except Exception as exc:  # noqa: BLE001 - recorded on the row, retried
            order_id, err = "", str(exc)
        with session_factory() as session:
            row = session.get(ManagedExit, exit_id)
            if row is None:
                continue
            if err is None:
                row.status, row.exit_order_id = "fired", order_id
                row.fired_at, row.fired_price = now.isoformat(), float(prices.get(code) or 0) or None
                actions.append(f"{code}: {d.fire} hit - {side} {exit_qty} at market (#{order_id})")
                session.commit()
                if order_id:
                    journal_service.record(
                        session, order_id=order_id, code=code, side=side, qty=exit_qty,
                        order_type="MARKET", limit_price=None,
                        plan=OrderPlanIn(source="position", source_ref=f"exit:{exit_id}",
                                         note=f"App-managed {d.fire} exit"),
                    )
            else:
                row.errors = (row.errors or 0) + 1
                row.last_error = err[:300]
                row.status = "error" if row.errors >= MAX_ERRORS else "active"
                row.fired_reason = None
                actions.append(f"{code}: exit order failed ({row.errors}/{MAX_ERRORS}): {err}")
                session.commit()
    for a in actions:
        log.info("exit watch: %s", a)
    return actions
