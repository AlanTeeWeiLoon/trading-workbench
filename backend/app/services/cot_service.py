"""Futures positioning from the CFTC Commitments of Traders report (COT).

Every Friday (3:30 pm New York) the CFTC publishes who held each US futures
market as of that Tuesday. The Legacy futures-only report splits open interest
into three groups, net = long - short contracts:

  commercials     hedgers, dealers and producers: the big, well-informed money
                  that tends to buy weakness and sell strength
  large specs     non-commercials: hedge funds / CTAs, trend followers
  small traders   non-reportable positions, too small to report: retail

These are exactly the lines TradingView's "Institutional Flow Matrix" style
indicators draw (verified: NQ week of 2026-10-27 commercials -62,092, small
traders +13,253). The read is the EXTREMES, not the direction: each group's
net position is ranked 0-100 against its own last 3 years (the classic COT
Index) and >= 90 / <= 10 is flagged.

Free public API (publicreporting.cftc.gov, Socrata, no key): one small request
per market, fetched incrementally only once a newer report should exist, so a
normal week costs 10 requests. No moomoo calls; the proxy-ETF price line is
read from cached candles only. Network runs with no DB session open.
"""
from __future__ import annotations

import json
import logging
import threading
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from ..db.database import SessionLocal, with_write_retry
from ..db.models import CotReport
from . import activity as A
from . import kline_service

log = logging.getLogger("cot")

API = "https://publicreporting.cftc.gov/resource/6dca-aqww.json"  # Legacy, futures only
NY = ZoneInfo("America/New_York")
HISTORY_YEARS = 10
INDEX_WEEKS = 156  # COT Index lookback: 3 years
EXTREME = 10  # top / bottom 10% of the lookback range
RETRY_S = 6 * 3600  # when a report is due but not out yet (holiday delays)

# key: (CFTC contract market code, name, group, proxy ETF for the price line)
MARKETS: dict[str, tuple[str, str, str, str]] = {
    "ES": ("13874A", "S&P 500 E-mini", "Stock Index", "US.SPY"),
    "NQ": ("209742", "Nasdaq 100 E-mini", "Stock Index", "US.QQQ"),
    "YM": ("124603", "Dow E-mini", "Stock Index", "US.DIA"),
    "RTY": ("239742", "Russell 2000 E-mini", "Stock Index", "US.IWM"),
    "ZN": ("043602", "10-Year T-Note", "Rates & FX", "US.IEF"),
    "DX": ("098662", "US Dollar Index", "Rates & FX", "US.UUP"),
    "GC": ("088691", "Gold", "Commodities", "US.GLD"),
    "SI": ("084691", "Silver", "Commodities", "US.SLV"),
    "CL": ("067651", "WTI Crude Oil", "Commodities", "US.USO"),
    "BTC": ("133741", "Bitcoin (CME)", "Crypto", "US.IBIT"),
}

_FIELDS = {
    "open_interest": "open_interest_all",
    "comm_long": "comm_positions_long_all",
    "comm_short": "comm_positions_short_all",
    "noncomm_long": "noncomm_positions_long_all",
    "noncomm_short": "noncomm_positions_short_all",
    "nonrept_long": "nonrept_positions_long_all",
    "nonrept_short": "nonrept_positions_short_all",
}

_lock = threading.Lock()
_last_try = 0.0
_running = False


# ---------------------------------------------------------------- schedule


def expected_latest(now: datetime | None = None) -> str:
    """The newest Tuesday whose report should be public by `now`: published the
    Friday after, 3:30 pm New York time."""
    now = (now or datetime.now(timezone.utc)).astimezone(NY)
    d = now.date()
    friday = d - timedelta(days=(d.weekday() - 4) % 7)
    if friday == d and (now.hour, now.minute) < (15, 30):
        friday -= timedelta(days=7)
    return (friday - timedelta(days=3)).isoformat()


def _newest(session) -> dict[str, str]:
    rows = session.execute(select(CotReport.market, func.max(CotReport.report_date)).group_by(CotReport.market))
    return {m: d for m, d in rows}


def due(newest: dict[str, str], now: datetime | None = None) -> bool:
    want = expected_latest(now)
    return any(newest.get(k, "") < want for k in MARKETS)


# ---------------------------------------------------------------- fetch


def _num(v) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def _fetch(code: str, since: str) -> list[dict]:
    params = {
        "$select": ",".join(["report_date_as_yyyy_mm_dd", *_FIELDS.values()]),
        "$where": f"cftc_contract_market_code='{code}' AND report_date_as_yyyy_mm_dd > '{since}'",
        "$order": "report_date_as_yyyy_mm_dd",
        "$limit": "1000",
    }
    req = urllib.request.Request(f"{API}?{urllib.parse.urlencode(params)}", headers={"User-Agent": "trading-dashboard"})
    with urllib.request.urlopen(req, timeout=30) as r:
        rows = json.loads(r.read().decode("utf-8"))
    out = []
    for r in rows:
        d = str(r.get("report_date_as_yyyy_mm_dd") or "")[:10]
        if d:
            out.append({"report_date": d, **{k: _num(r.get(f)) for k, f in _FIELDS.items()}})
    return out


def refresh(force: bool = False) -> int:
    """Fetch every market's reports newer than what's saved. Returns rows added.
    Skips the network when nothing new should be out yet (or a try ran within
    RETRY_S and the report is merely late)."""
    global _last_try, _running
    with _lock:
        if _running:
            return 0
        with SessionLocal() as s:
            newest = _newest(s)
        if not force and (not due(newest) or time.time() - _last_try < RETRY_S):
            return 0
        _running, _last_try = True, time.time()
    added = 0
    try:
        floor = (date.today() - timedelta(days=365 * HISTORY_YEARS)).isoformat()
        with A.job("cot-refresh", "COT Reports (CFTC)", total=len(MARKETS)) as j:
            for key, (code, name, _g, _p) in MARKETS.items():
                j.step(note=name)
                try:
                    rows = _fetch(code, newest.get(key) or floor)  # network: no session open
                except Exception as exc:  # noqa: BLE001 - one market failing must not stop the rest
                    log.warning("COT fetch %s failed: %s", key, exc)
                    continue
                if not rows:
                    continue

                def write(rows=rows, key=key):
                    with SessionLocal() as s:
                        for r in rows:
                            s.merge(CotReport(market=key, **r))
                        s.commit()

                with_write_retry(write)
                added += len(rows)
    finally:
        with _lock:
            _running = False
    if added:
        log.info("COT: %d new weekly rows", added)
    return added


def refresh_in_background() -> bool:
    """Start a refresh thread if one is due. True when one was started."""
    with SessionLocal() as s:
        newest = _newest(s)
    if _running or not due(newest) or time.time() - _last_try < RETRY_S:
        return False
    threading.Thread(target=refresh, name="cot-refresh", daemon=True).start()
    return True


# ---------------------------------------------------------------- read


def cot_index(values: list[float], weeks: int = INDEX_WEEKS) -> float | None:
    """Where the last value sits in its trailing `weeks` range, 0-100."""
    w = values[-weeks:]
    if len(w) < 26:
        return None
    lo, hi = min(w), max(w)
    return 50.0 if hi == lo else round((w[-1] - lo) / (hi - lo) * 100, 1)


def _nets(r: CotReport) -> dict:
    return {
        "date": r.report_date,
        "comm": r.comm_long - r.comm_short,
        "large": r.noncomm_long - r.noncomm_short,
        "small": r.nonrept_long - r.nonrept_short,
        "oi": r.open_interest,
    }


def _rows(session, key: str, since: str | None = None) -> list[CotReport]:
    stmt = select(CotReport).where(CotReport.market == key)
    if since:
        stmt = stmt.where(CotReport.report_date >= since)
    return list(session.execute(stmt.order_by(CotReport.report_date)).scalars())


def _group_read(series: list[dict], g: str) -> dict:
    vals = [p[g] for p in series]
    idx = cot_index(vals)
    return {
        "net": vals[-1],
        "change": vals[-1] - vals[-2] if len(vals) > 1 else None,
        "index": idx,
        "extreme": None if idx is None else "high" if idx >= 100 - EXTREME else "low" if idx <= EXTREME else None,
    }


def summary() -> dict:
    """Every market's latest positioning, for the picker / scan row."""
    out = []
    with SessionLocal() as s:
        start = (date.today() - timedelta(weeks=INDEX_WEEKS + 4)).isoformat()
        for key, (_c, name, group, _p) in MARKETS.items():
            series = [_nets(r) for r in _rows(s, key, start)]
            if not series:
                continue
            out.append({
                "key": key, "name": name, "group": group, "date": series[-1]["date"],
                **{g: _group_read(series, g) for g in ("comm", "large", "small")},
            })
    started = refresh_in_background()
    return {"markets": out, "refreshing": started or _running, "expected": expected_latest()}


def _proxy_closes(session, proxy: str, since: str) -> list[tuple[str, float]]:
    rows = kline_service.read_cached(session, proxy, since)
    return [(r.time_key[:10], float(r.close)) for r in rows if r.close is not None]


def detail(key: str, years: int = 5) -> dict | None:
    if key not in MARKETS:
        return None
    code, name, group, proxy = MARKETS[key]
    since = (date.today() - timedelta(days=365 * years)).isoformat()
    idx_since = (date.fromisoformat(since) - timedelta(weeks=INDEX_WEEKS)).isoformat()
    with SessionLocal() as s:
        full = [_nets(r) for r in _rows(s, key, idx_since)]
        closes = _proxy_closes(s, proxy, since)
    if not full:
        return {"key": key, "name": name, "group": group, "proxy": proxy, "series": [], "reads": None}
    # each point carries its own 3-year COT Index, so the chart can shade extremes
    for i, p in enumerate(full):
        lo = max(0, i - INDEX_WEEKS + 1)
        for g in ("comm", "small"):
            p[f"{g}_idx"] = cot_index([q[g] for q in full[lo:i + 1]])
    # proxy close on / before each report date (cached candles only)
    j, last = 0, None
    for p in full:
        while j < len(closes) and closes[j][0] <= p["date"]:
            last = closes[j][1]
            j += 1
        p["price"] = last if p["date"] >= since else None
    series = [p for p in full if p["date"] >= since]
    return {
        "key": key, "name": name, "group": group, "proxy": proxy, "cftc_code": code,
        "series": series,
        "reads": {g: _group_read(full, g) for g in ("comm", "large", "small")},
        "has_price": any(p["price"] is not None for p in series),
    }
