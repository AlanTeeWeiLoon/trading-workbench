"""Daily P&L curve: cumulative realized + unrealized on what was HELD that day.

Holdings are replayed from the order archive (FIFO, services/ledger_service):
every closed round trip is held from its entry to its exit day, every open lot
from its entry to today. Each is valued at that day's forward-adjusted close —
fills are restated in today's share terms (services/splits.py), the same basis
those closes use, so a split never fabricates P&L.

Valuing past days with TODAY's positions (the old method) was wrong for any
period view: a stock held on Dec 31 and sold in the new year carried none of
its paper loss into the Dec 31 point, so the whole loss landed in the new year
when it was sold — the Account page's YTD growth read −5% while moomoo's own
YTD (and the Monthly P&L bars) were positive.

Bars: the saved daily cache first; a name with no saved bars (an old holding
never charted) is read through moomoo's live K_DAY feed, which uses no history
quota. A holding with no bars at all is carried at its cost (no unrealized).
"""
from __future__ import annotations

import logging
import time
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db.models import CachedOrder
from ..config import settings
from ..moomoo_client import MoomooError
from ..schemas import PnlCurvePoint
from . import api_cache, splits
from .kline_service import get_candles, read_cached
from .ledger_service import _fifo

log = logging.getLogger("pnl_curve")

_LIVE_KEY = "curve_closes_raw:"  # raw closes; split-adjusted on read
_LIVE_TTL = 6 * 3600


def _codes_traded(session: Session, account: str) -> list[str]:
    return [c for (c,) in session.execute(
        select(CachedOrder.code).where(CachedOrder.account == account, CachedOrder.dealt_qty > 0).distinct()
    ).all() if c]


def _live_closes(client, codes: list[str]) -> dict[str, dict[str, float]]:
    out, need = {}, []
    for c in codes:
        hit = api_cache.load(_LIVE_KEY + c)
        if hit:
            out[c] = hit[0]
        else:
            need.append(c)
    if need and client is not None:
        try:
            got = client.live_daily_closes(need)
        except Exception as exc:  # noqa: BLE001 - those names just carry at cost
            log.info("curve live closes failed: %s", exc)
            got = {}
        for c in need:
            series = got.get(c, {})
            api_cache.save(_LIVE_KEY + c, series, time.time() + _LIVE_TTL)
            out[c] = series
    # same basis as the candle cache: split-adjusted, dividends left in
    for c, series in out.items():
        ev = splits.cached(c)
        if ev:
            out[c] = {d: v / splits.factor_after(ev, d) for d, v in series.items()}
    return out


def compute_pnl_curve(client, session: Session, account: str, strict: bool = False) -> list[PnlCurvePoint]:
    """`strict` is kept for callers; holdings now come from the order archive,
    so there is no broker read left that could leave the curve incomplete."""
    if client is not None:
        try:
            splits.refresh(client, _codes_traded(session, account))
        except Exception as exc:  # noqa: BLE001 - last known splits still apply
            log.info("split refresh [%s] failed: %s", account, exc)
    trades, lots_by_code, _ = _fifo(session, account)

    realized_by_day: dict[str, float] = {}
    # (code, signed qty, entry price, first day held, exit day | None)
    spans: list[tuple[str, float, float, str, str | None]] = []
    for t in trades:
        d = (t.exit_time or "")[:10]
        if d:
            realized_by_day[d] = realized_by_day.get(d, 0.0) + t.pnl
        start = (t.entry_time or "")[:10]
        if start and d and start < d:
            spans.append((t.code, t.qty if t.direction == "LONG" else -t.qty, t.entry_price, start, d))
    for code, lots in lots_by_code.items():
        for lot in lots:
            start = (lot[2] or "")[:10]
            if start:
                spans.append((code, lot[0], lot[1], start, None))

    first_by_code: dict[str, str] = {}
    for code, _q, _p, start, _e in spans:
        first_by_code[code] = min(start, first_by_code.get(code, start))
    open_codes = {code for code, lots in lots_by_code.items() if lots}

    closes: dict[str, dict[str, float]] = {}
    for code, first in first_by_code.items():
        if code in open_codes and client is not None:
            try:
                rows = get_candles(client, session, code, first)
            except MoomooError as exc:
                # Saved bars stand in: one unrefreshable name (SG.D05 has no SG
                # quote permission) must not stop the whole curve being saved —
                # under `strict` it did, so the real account recomputed (~1 min)
                # on every visit.
                log.info("curve candles [%s] not refreshed, using saved bars: %s", code, exc)
                rows = read_cached(session, code, first)
        else:
            rows = read_cached(session, code, first)  # never spend quota on an old holding
        closes[code] = {r.time_key[:10]: r.close for r in rows if r.close is not None}
    # names whose saved bars don't reach back to when they were bought
    thin = [c for c, first in first_by_code.items()
            if not closes[c] or min(closes[c]) > _plus_days(first, 5)]
    if thin:
        for c, series in _live_closes(client, thin).items():
            closes[c] = {**series, **closes[c]}

    first_fill = min([*first_by_code.values(), *realized_by_day]) if (first_by_code or realized_by_day) else None
    if not first_fill:
        return []
    dates: set[str] = {d for d in realized_by_day if d >= first_fill}
    for series in closes.values():
        dates.update(d for d in series if d >= first_fill)
    dates.add(first_fill)

    base = settings.base_capital_real if account == "real" else settings.base_capital_paper
    # The funding record, when synced: net deposits AS OF each day are that
    # day's base (adding money doesn't read as growth), and dividends net of
    # tax minus interest count as P&L the trade ledger can't see.
    from . import cash_flow_service as CF

    deposits = CF.net_deposits_usd(session, account, settings.usd_sgd_rate)
    # Every deposit day is a point too — from the FIRST deposit, even before the
    # first trade — so the period-return methods (simple / money- / time-
    # weighted, done client-side) see each inflow on its own day, the way
    # moomoo's yield does.
    dates.update(d for d, _ in deposits)
    first_fill = min(dates)
    income_day = CF.income_by_day(session, account)
    if income_day:
        dates.update(d for d in income_day if d >= first_fill)
    by_code: dict[str, list[tuple[float, float, str, str | None]]] = {}
    for code, q, px, start, end in spans:
        by_code.setdefault(code, []).append((q, px, start, end))
    last_close: dict[str, float] = {}
    cum = 0.0
    inc = sum(v for k, v in income_day.items() if k < first_fill)
    di, dep_now = 0, 0.0
    out: list[PnlCurvePoint] = []
    for d in sorted(dates):
        cum += realized_by_day.get(d, 0.0)
        inc += income_day.get(d, 0.0)
        while di < len(deposits) and deposits[di][0] <= d:
            dep_now = deposits[di][1]
            di += 1
        for code, series in closes.items():
            if d in series:
                last_close[code] = series[d]
        unreal = 0.0
        for code, held in by_code.items():
            close = last_close.get(code)
            if close is None:
                continue  # no bar yet: carried at cost
            for q, px, start, end in held:
                # held from its entry day until (not including) its exit day;
                # signed qty makes shorts gain as the price falls
                if start <= d and (end is None or d < end):
                    unreal += q * (close - px)
        total = cum + unreal + inc
        b = dep_now if deposits and dep_now > 0 else (base if base > 0 else None)
        out.append(
            PnlCurvePoint(
                date=d,
                realized=round(cum, 2),
                unrealized=round(unreal, 2),
                income=round(inc, 2),
                total=round(total, 2),
                base=round(b, 2) if b else None,
                yield_pct=round(total / b * 100, 2) if b else None,
            )
        )
    return out


def _plus_days(day: str, n: int) -> str:
    return date.fromordinal(date.fromisoformat(day).toordinal() + n).isoformat()
