"""Stock splits, so fills on both sides of a split compare like for like.

moomoo's order archive keeps each fill as it happened: 10 NVDL bought at $113
before its 3-for-1 split, 30 sold at $39.73 after. Matched raw, FIFO books a
phantom −$735 (and leaves 20 sold shares as a fake short). Every fill is
instead restated in TODAY's share terms — qty × the split factor since the
fill, price ÷ it — which is also the basis of the forward-adjusted (QFQ) bars
the curve values holdings at. P&L is unchanged by the restatement.

The same events turn the RAW candle cache into the split-only prices every
chart and detector reads (`split_only`, used by kline_service.read_cached).

Split events come from moomoo's rehab data (`get_rehab`, no history quota),
cached per code in api_cache and re-read weekly. The same read also saves the
cash dividends (`dividends`), for the Compare page's total return.
"""
from __future__ import annotations

import logging
import math
import time

from . import api_cache

log = logging.getLogger("splits")

_KEY = "splits:"
_DIV_KEY = "divs:"
_REFRESH_S = 7 * 86_400
_KEEP_S = 365 * 86_400
_PACE_S = 0.6  # moomoo allows ~60 get_rehab calls per 30 s


def _num(v) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or f <= 0 else f


def events_from_rehab(rows: list[dict]) -> list[tuple[str, float]]:
    """[(ex_date, share multiplier)] — a 3-for-1 split is 3.0, a 1-for-10
    reverse split 0.1. Cash dividends are ignored."""
    out = []
    for r in rows:
        day = str(r.get("ex_div_date") or "")[:10]
        if not day:
            continue
        m = 1.0
        for base_k, ert_k in (("split_base", "split_ert"), ("join_base", "join_ert")):
            b, e = _num(r.get(base_k)), _num(r.get(ert_k))
            if b and e:
                m *= e / b
        if abs(m - 1) > 1e-9:
            out.append((day, m))
    return sorted(out)


def dividends_from_rehab(rows: list[dict]) -> list[tuple[str, float]]:
    """[(ex_date, cash per share)] as paid: in that day's share terms, so a
    dividend before a split is the pre-split amount (AAPL's $0.82 in May
    2020, $0.205 after the 4-for-1). A special dividend counts only where no
    regular one is given on that row (never both: no double count)."""
    out = []
    for r in rows:
        day = str(r.get("ex_div_date") or "")[:10]
        cash = _num(r.get("per_cash_div")) or _num(r.get("special_dividend"))
        if day and cash:
            out.append((day, cash))
    return sorted(out)


def dividends(code: str) -> list[tuple[str, float]] | None:
    """The saved cash dividends, or None when never read (not "pays none")."""
    hit = api_cache.load(_DIV_KEY + code)
    return [tuple(e) for e in hit[0]["events"]] if hit else None


def cached(code: str) -> list[tuple[str, float]]:
    hit = api_cache.load(_KEY + code)
    return list(hit[0]["events"]) if hit else []


def refresh(client, codes, max_age_s: float = _REFRESH_S) -> None:
    """Re-read split events for codes not checked within `max_age_s` (a week
    by default). A failed read keeps the last good list."""
    now = time.time()
    first = True
    for code in dict.fromkeys(codes):
        hit = api_cache.load(_KEY + code)
        if hit and now - hit[0]["at"] < max_age_s and api_cache.load(_DIV_KEY + code):
            continue
        if not first:
            time.sleep(_PACE_S)
        first = False
        try:
            (df,) = client.extra("get_rehab", code)
            rows = df.to_dict("records") if hasattr(df, "to_dict") else list(df or [])
        except Exception as exc:  # noqa: BLE001 - throttled / delisted: retry next time
            # Never store a failure as "no splits": a throttled read would hide
            # a real split for a week (seen: STEM's 1-for-20 → phantom $6.7k).
            log.info("rehab %s unavailable: %s", code, exc)
            continue
        api_cache.save(_KEY + code, {"at": now, "events": events_from_rehab(rows)}, now + _KEEP_S)
        api_cache.save(_DIV_KEY + code, {"at": now, "events": dividends_from_rehab(rows)}, now + _KEEP_S)


def factor_after(events: list[tuple[str, float]], day: str) -> float:
    """Share multiplier from `day` to today: the product of every split that
    went ex AFTER that day (a fill on the ex-date is already post-split)."""
    f = 1.0
    for ex, m in events:
        if ex > day:
            f *= m
    return f


def split_only(code: str, rows: list) -> list:
    """Cached candles (stored RAW: the price that traded) as the moomoo app
    chart shows them: adjusted for splits only, dividends left in. A bar
    before a 10-for-1 split has its prices ÷ 10 and volume × 10.

    Rows needing a change come back as fresh, detached Candle copies, so the
    stored raw rows are never modified; a code with no split after its first
    bar comes back untouched."""
    if not rows:
        return rows
    events = cached(code)
    first = str(rows[0].time_key)[:10]
    if not any(ex > first for ex, _m in events):
        return rows
    from ..db.models import Candle

    out = []
    for c in rows:
        m = factor_after(events, str(c.time_key)[:10])
        if m == 1.0:
            out.append(c)
            continue
        out.append(Candle(
            code=c.code, period=c.period, time_key=c.time_key,
            open=None if c.open is None else c.open / m,
            high=None if c.high is None else c.high / m,
            low=None if c.low is None else c.low / m,
            close=None if c.close is None else c.close / m,
            volume=None if c.volume is None else c.volume * m,
            turnover=c.turnover, synced_at=c.synced_at,
        ))
    return out
