"""MoomooClient — the ONLY module in this app allowed to import `moomoo`.

Access model (firewall layer 2):
- ORDERS: paper only. Every order-mutating SDK call goes through
  _paper_trade_call, which hard-verifies trd_env=SIMULATE and the pinned
  PAPER acc_id per call — anything else is refused before touching the SDK.
- READS: paper or real. The live margin account may be attached for
  READ-ONLY analysis (positions, order history; watchlists are user-level).
  Query APIs never require the SDK's account-unlock call.
- That account-unlock call (mandatory before any live order, pointless for
  paper) does not exist in this codebase, so OpenD itself rejects any live
  order from this API session even if every other layer failed.

tests/test_firewall_source_scan.py enforces that no module other than this
one and app.safety imports moomoo, and tests/test_order_guard.py proves the
order path cannot reach a live account.
"""
from __future__ import annotations

import json
import logging
import socket
import threading
import time
from typing import Any, Callable

import pandas as pd
from moomoo import (
    RET_OK,
    AccumulateFilter,
    AuType,
    Currency,
    CustomIndicatorFilter,
    HeatMapPlateType,
    EarningsCalendarIndicatorType,
    EarningsCalendarStockListType,
    FinancialFilter,
    FinancialQuarter,
    KLType,
    Market,
    ModifyOrderOp,
    ModifyUserSecurityOp,
    OpenQuoteContext,
    OpenSecTradeContext,
    OrderType,
    PatternFilter,
    PeriodType,
    Plate,
    PriceReminderFreq,
    PriceReminderType,
    RankSortDir,
    RatingChangeType,
    RelativePosition,
    SecurityFirm,
    SetPriceReminderOp,
    Session,
    SimpleFilter,
    SortDir,
    StockField,
    SysConfig,
    TrdEnv,
    TrdMarket,
    TrdSide,
    UserSecurityGroupType,
)
from moomoo.quote.quote_option_event_info import EarningsCalendarFilter

from .config import TRD_ENV, settings

log = logging.getLogger("moomoo_client")

# Import-time cross-check of the frozen config constant against the SDK enum.
if TRD_ENV != TrdEnv.SIMULATE:
    raise SystemExit("SAFETY VIOLATION: config.TRD_ENV must equal TrdEnv.SIMULATE")

_SIM = TrdEnv.SIMULATE

_FIRMS = {
    "FUTUSG": SecurityFirm.FUTUSG,
    "FUTUINC": SecurityFirm.FUTUINC,
    "FUTUAU": SecurityFirm.FUTUAU,
    "FUTUSECURITIES": SecurityFirm.FUTUSECURITIES,
}
_MARKETS = {"US": TrdMarket.US}  # HK removed by request; add back if needed

def _calendar_ttl(last_day: str) -> float:
    """How long an earnings-calendar page stays valid. Days 3+ in the past are
    final (actuals posted), so a month; today / recent / future days still move
    (late actuals, estimate revisions, new dates), so 6 h."""
    from datetime import date, timedelta

    try:
        if date.fromisoformat(str(last_day)[:10]) < date.today() - timedelta(days=3):
            return 30 * 86_400.0
    except ValueError:
        pass
    return 21_600.0


_EARN_LIST = {
    "WATCHLIST": EarningsCalendarStockListType.WATCHLIST,
    "POSITION": EarningsCalendarStockListType.POSITION,
}


class MoomooError(RuntimeError):
    """An SDK call returned RET_ERROR, or the firewall refused the call."""


def _records(df: pd.DataFrame) -> list[dict[str, Any]]:
    """DataFrame -> list of dicts with NaN converted to None."""
    clean = df.astype(object).where(pd.notna(df), None)
    return clean.to_dict("records")


class MoomooClient:
    """Owns the OpenD quote + trade contexts. Thread-safe.

    Reads: 'paper' or 'real' account. Writes: paper only, by construction.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._quote_ctx: OpenQuoteContext | None = None
        self._trd_ctx: OpenSecTradeContext | None = None
        self._paper_acc_id: int = 0
        self._real_acc_id: int | None = None
        self._cache: dict[str, tuple[float, Any]] = {}
        # Bumped on every reminder write: a list read that was already in flight
        # when the write landed must not be cached (it predates the write).
        self._reminder_gen = 0
        self._hist_throttle_lock = threading.Lock()
        self._next_hist_call = 0.0  # time.monotonic() deadline
        self._news_throttle_lock = threading.Lock()
        self._next_news_call = 0.0
        self._last_watchlists: list[dict] | None = None
        # Serializes the multi-call watchlist fetch so two concurrent requests
        # (e.g. the WatchlistPage poll + the ticker-tag poll firing together)
        # can't run it twice at once and double the get_user_security request
        # rate into moomoo's 10-req/30-s quota. NOT self._lock: that one is only
        # held per SDK call, never across the fetch's 3.5 s inter-group sleeps.
        self._wl_lock = threading.Lock()
        # Codes that failed a snapshot ON THEIR OWN: unentitled market, delisted,
        # or a placeholder the broker reports but can't quote. Remembered so a
        # 60-second dashboard poll doesn't re-ask for them forever. code -> expiry.
        self._quote_deny: dict[str, float] = {}

    # ---- lifecycle --------------------------------------------------------

    def open(self) -> None:
        # Fail fast: the SDK's context constructors retry a dead socket forever,
        # which would hang startup instead of tripping the firewall.
        try:
            with socket.create_connection(
                (settings.opend_host, settings.opend_port), timeout=3.0
            ):
                pass
        except OSError as exc:
            raise MoomooError(
                f"OpenD not reachable at {settings.opend_host}:{settings.opend_port} ({exc})"
            ) from exc
        try:
            SysConfig.set_all_thread_daemon(True)
        except Exception:  # SDK helper is optional; absence must not block startup
            pass
        self._quote_ctx = OpenQuoteContext(
            host=settings.opend_host, port=settings.opend_port
        )
        self._trd_ctx = OpenSecTradeContext(
            filter_trdmarket=_MARKETS[settings.trd_market],
            host=settings.opend_host,
            port=settings.opend_port,
            security_firm=_FIRMS[settings.security_firm],
        )

    def close(self) -> None:
        for ctx in (self._quote_ctx, self._trd_ctx):
            if ctx is not None:
                ctx.close()
        self._quote_ctx = self._trd_ctx = None

    def pin_accounts(self, paper_acc_id: int, real_acc_id: int | None) -> None:
        self._paper_acc_id = int(paper_acc_id)
        self._real_acc_id = int(real_acc_id) if real_acc_id else None

    @property
    def paper_acc_id(self) -> int:
        return self._paper_acc_id

    @property
    def real_acc_id(self) -> int | None:
        return self._real_acc_id

    # ---- internals --------------------------------------------------------

    def _call(self, fn: Callable, *args: Any, **kwargs: Any) -> Any:
        with self._lock:
            ret, data = fn(*args, **kwargs)
        if ret != RET_OK:
            raise MoomooError(str(data))
        return data

    def _paper_trade_call(self, fn: Callable, *args: Any, **kwargs: Any) -> Any:
        """Sole gateway for order-mutating SDK calls.

        Verifies paper env + paper account on EVERY call; a live account id,
        a missing pin, or any other env is refused before touching the SDK.
        """
        if (
            kwargs.get("trd_env") != TrdEnv.SIMULATE
            or not self._paper_acc_id
            or kwargs.get("acc_id") != self._paper_acc_id
        ):
            raise MoomooError(
                "FIREWALL: blocked an order call that was not pinned to the paper account"
            )
        return self._call(fn, *args, **kwargs)

    def _cached(self, key: str, ttl: float, producer: Callable[[], Any], persist: bool = False) -> Any:
        """Memory cache; with `persist` also a SQLite copy that survives a
        restart (services/api_cache.py) - only for slow-changing reads, never
        prices, account or order state."""
        now = time.monotonic()
        hit = self._cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
        if persist:
            from .services import api_cache

            stored = api_cache.load(key)
            if stored is not None:
                value, expires_at = stored
                self._cache[key] = (now + max(0.0, expires_at - time.time()), value)
                return value
        value = producer()
        self._cache[key] = (now + ttl, value)
        if persist:
            from .services import api_cache

            api_cache.save(key, value, time.time() + ttl)
        return value

    def _resolve(self, account: str) -> tuple[str, int]:
        """Map an account key to (trd_env, acc_id). Reads only."""
        if account == "paper":
            if not self._paper_acc_id:
                raise MoomooError("paper account not pinned yet")
            return _SIM, self._paper_acc_id
        if account == "real":
            if not self._real_acc_id:
                raise MoomooError(
                    "no live account attached (read-only analysis is disabled)"
                )
            return TrdEnv.REAL, self._real_acc_id
        raise MoomooError(f"unknown account {account!r}")

    # ---- read APIs (paper or real) ------------------------------------------

    def global_state(self) -> dict:
        return self._cached(
            "global_state", 5.0, lambda: self._call(self._quote_ctx.get_global_state)
        )

    def history_kl_quota(self, detail: bool = False) -> dict:
        """Remaining historical K-line download quota — the cap on how many
        *distinct* stocks' candle history you can pull (one slot per NEW stock;
        cached stocks re-scan for free). Reading the quota does NOT consume it.
        Returns {used, remain, total, detail?}. Short-cached so a polling UI
        doesn't spend the SDK's 10-req/30-s request pacing."""

        def fetch() -> dict:
            used, remain, det = self._call(
                self._quote_ctx.get_history_kl_quota, get_detail=detail
            )
            out: dict[str, Any] = {
                "used": int(used),
                "remain": int(remain),
                "total": int(used) + int(remain),
            }
            if detail:
                # det is a list of {code, name, request_time} — oldest slots
                # (soonest to free) first.
                rows = list(det or [])
                rows.sort(key=lambda d: str(d.get("request_time") or ""))
                out["detail"] = rows
            return out

        return self._cached(f"hist_quota:{detail}", 30.0, fetch)

    def get_acc_list(self) -> pd.DataFrame:
        return self._call(self._trd_ctx.get_acc_list)

    def account_summary(self, account: str = "paper") -> dict:
        """Cash / total-assets / market-value for one account (read-only)."""
        env, acc_id = self._resolve(account)

        def fetch() -> dict:
            df = self._call(
                self._trd_ctx.accinfo_query,
                trd_env=env,
                acc_id=acc_id,
                currency=Currency.USD,
            )
            rows = _records(df)
            return rows[0] if rows else {}

        return self._cached(f"accinfo:{account}", 5.0, fetch)

    def positions(self, account: str = "paper") -> list[dict]:
        env, acc_id = self._resolve(account)

        def fetch() -> list[dict]:
            df = self._call(
                self._trd_ctx.position_list_query, trd_env=env, acc_id=acc_id
            )
            return _records(df)

        # SDK quota: 10 req / 30 s per account
        return self._cached(f"positions:{account}", 3.0, fetch)

    def cash_flow(self, account: str, clearing_date: str) -> list[dict]:
        """Every cash movement booked on one clearing date (read-only):
        deposits, currency exchanges, dividends + withholding tax, interest,
        vouchers, fund subscriptions, trade settlements. moomoo answers ONE
        date per call for a securities account (a start/end range is
        rejected), so callers walk the dates and store the result."""
        env, acc_id = self._resolve(account)
        with self._lock:
            ret, data = self._trd_ctx.get_acc_cash_flow(clearing_date=clearing_date, trd_env=env, acc_id=acc_id)
        if ret != RET_OK:
            raise MoomooError(str(data))
        return _records(data)

    def _hist_throttle(self) -> None:
        # Global pacing: the 10 req / 30 s history quota is shared, so space
        # ALL callers (both accounts, concurrent endpoints) at least 4 s
        # apart. Waiters queue on the lock in turn.
        with self._hist_throttle_lock:
            wait = self._next_hist_call - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self._next_hist_call = time.monotonic() + 4.0

    def history_orders(self, account: str, start: str, end: str) -> list[dict]:
        env, acc_id = self._resolve(account)
        for attempt in range(2):
            self._hist_throttle()
            try:
                df = self._call(
                    self._trd_ctx.history_order_list_query,
                    status_filter_list=[],
                    code="",
                    start=start,
                    end=end,
                    trd_env=env,
                    acc_id=acc_id,
                )
                return _records(df)
            except MoomooError as exc:
                # The server-side quota counter survives backend restarts, so
                # the first windows after a boot can still trip it — back off
                # one full quota period and retry once.
                if attempt == 0 and "frequen" in str(exc).lower():
                    log.warning(
                        "history quota hit (%s %s..%s); backing off 31 s",
                        account, start, end,
                    )
                    time.sleep(31.0)
                    continue
                raise
        raise MoomooError("history retry exhausted")  # unreachable

    def stock_filter(self, spec: dict) -> dict:
        """Server-side stock screening (Qot_StockFilter) — read-only market
        data. moomoo's servers scan the market; no bulk data downloaded.

        spec: {market, filters: [{family: simple|financial|indicator, ...}],
        begin, num}. Field names are validated against the SDK's StockField
        enum, so an unknown name fails cleanly instead of a cryptic proto
        error."""
        # Cache identical screens for 5 min: the funnel re-runs the SAME base +
        # context filters on every launch, and these structural filters (market
        # cap, EMA position, swing highs) barely move intraday — so a quick
        # re-run should reuse the last scan instead of paying the throttle + a
        # fresh moomoo call. Keyed by the exact spec, so any filter change misses.
        cache_key = "screener:" + json.dumps(spec, sort_keys=True, default=str)
        cached = self._cache.get(cache_key)
        if cached and cached[0] > time.monotonic():
            return cached[1]

        def field(name) -> object:
            fld = getattr(StockField, str(name or ""), None)
            if fld is None or str(name or "").startswith("_"):
                raise MoomooError(f"unknown screener field: {name!r}")
            return fld

        markets = {"US": Market.US, "SG": Market.SG}
        market = markets.get(str(spec.get("market", "US")))
        if market is None:
            raise MoomooError(f"unsupported screener market: {spec.get('market')!r}")

        # These live in moomoo's ACCUMULATE family (N-day window), not the
        # simple one — routed automatically so specs stay intuitive.
        acc_fields = {"CHANGE_RATE", "AMPLITUDE", "VOLUME", "TURNOVER", "TURNOVER_RATE"}

        filter_list: list = []
        requested: list[str] = []
        by_field: dict[str, object] = {}  # field → its (sortable) filter
        for f in spec.get("filters") or []:
            fam = f.get("family")
            if fam in ("simple", "accumulate"):
                fname = str(f.get("field"))
                if fam == "accumulate" or fname in acc_fields:
                    flt = AccumulateFilter()
                    flt.days = int(f.get("days") or 1)
                else:
                    flt = SimpleFilter()
                flt.stock_field = field(f.get("field"))
                requested.append(fname.lower())
                if f.get("min") is not None:
                    flt.filter_min = float(f["min"])
                if f.get("max") is not None:
                    flt.filter_max = float(f["max"])
                flt.is_no_filter = False
                by_field.setdefault(fname, flt)
            elif fam == "financial":
                flt = FinancialFilter()
                flt.stock_field = field(f.get("field"))
                requested.append(str(f.get("field")).lower())
                if f.get("min") is not None:
                    flt.filter_min = float(f["min"])
                if f.get("max") is not None:
                    flt.filter_max = float(f["max"])
                flt.financial_quarter = getattr(
                    FinancialQuarter,
                    str(f.get("quarter") or "ANNUAL"),
                    FinancialQuarter.ANNUAL,
                )
                flt.is_no_filter = False
                by_field.setdefault(str(f.get("field")), flt)
            elif fam == "pattern":
                # moomoo's own chart-pattern detectors (MA alignment, MACD /
                # KDJ / RSI crosses and divergences, Bollinger breaks).
                flt = PatternFilter()
                flt.stock_field = field(f.get("field"))
                flt.ktype = getattr(KLType, str(f.get("ktype") or "K_DAY"), KLType.K_DAY)
                if f.get("days"):
                    flt.consecutive_period = int(f["days"])
                flt.is_no_filter = False
            elif fam == "indicator":
                flt = CustomIndicatorFilter()
                flt.stock_field1 = field(f.get("field1"))
                flt.stock_field2 = field(f.get("field2") or "VALUE")
                requested.append(str(f.get("field1")).lower())
                flt.relative_position = getattr(
                    RelativePosition,
                    str(f.get("relation") or "MORE"),
                    RelativePosition.MORE,
                )
                if f.get("value") is not None:
                    flt.value = float(f["value"])
                # docs: only K_60M / K_DAY / K_WEEK / K_MON are supported
                flt.ktype = getattr(KLType, str(f.get("ktype") or "K_DAY"), KLType.K_DAY)
                flt.is_no_filter = False
            else:
                raise MoomooError(f"unknown filter family: {fam!r}")
            filter_list.append(flt)
        if not filter_list:
            raise MoomooError("add at least one filter condition")

        # Context columns every result should carry (price, today's move,
        # market cap) — added as no-limit conditions unless already asked for.
        def no_limit(name: str):
            flt = AccumulateFilter() if name in acc_fields else SimpleFilter()
            if name in acc_fields:
                flt.days = 1
            flt.stock_field = field(name)
            flt.filter_min = -1e18
            flt.is_no_filter = False
            filter_list.append(flt)
            requested.append(name.lower())
            by_field[name] = flt
            return flt

        for name in ("CUR_PRICE", "CHANGE_RATE", "MARKET_VAL"):
            if name not in by_field and name.lower() not in requested:
                no_limit(name)
        sort_field = spec.get("sort_field")
        if sort_field:
            target = by_field.get(str(sort_field)) or no_limit(str(sort_field))
            target.sort = SortDir.ASCEND if spec.get("sort_dir") == "ASC" else SortDir.DESCEND

        self._hist_throttle()  # 10 req / 30 s family — shared politeness
        with self._lock:
            ret, data = self._quote_ctx.get_stock_filter(
                market=market,
                filter_list=filter_list,
                begin=int(spec.get("begin") or 0),
                num=min(int(spec.get("num") or 50), 200),
            )
        if ret != RET_OK:
            raise MoomooError(str(data))
        last_page, all_count, items = data

        rows: list[dict] = []
        for it in items:
            values: dict[str, float] = {}
            for k, v in vars(it).items():
                if isinstance(v, bool) or not isinstance(v, (int, float)):
                    continue
                # indicator fields arrive keyed as ('rsi', 'k_day') tuples
                key = str(k[0]) if isinstance(k, tuple) else str(k)
                values[key] = float(v)
            for name in requested:  # ensure filtered fields are present
                v = getattr(it, name, None)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    values[name] = float(v)
            rows.append(
                {
                    "code": getattr(it, "stock_code", None),
                    "name": getattr(it, "stock_name", None),
                    "values": values,
                }
            )
        result = {"all_count": int(all_count), "last_page": bool(last_page), "rows": rows}
        self._cache[cache_key] = (time.monotonic() + 300.0, result)
        return result

    def snapshots(self, codes: list[str]) -> dict[str, float | None]:
        """Latest price per code.

        Delegates to quotes() instead of batching on its own, which is the
        whole point: this used to be a SECOND snapshot path with its own
        per-batch cache key and its own bisect-on-any-failure, so the fix that
        taught quotes() to back off on a throttle rather than split (and to
        cache per code) never reached it. The symptom was silent and looked
        like a different bug entirely — the alert-suggestions sweep came back
        holding only tickers from the start of the alphabet, because the first
        chunk landed and every chunk after it was dropped by the rate limit.

        One path now, so a throttle can never truncate a price sweep again.
        """
        if not codes:
            return {}
        return {c: r.get("last_price") for c, r in self.quotes(list(codes)).items()}

    # Snapshot fields we surface (get_market_snapshot returns ~130 columns).
    _QUOTE_FIELDS = (
        "name last_price prev_close_price open_price high_price low_price volume "
        "turnover turnover_rate amplitude total_market_val pe_ttm_ratio pb_ratio "
        "earning_per_share dividend_ratio_ttm dividend_ttm dividend_lfy highest52weeks_price lowest52weeks_price "
        "listing_date net_profit net_asset outstanding_shares "
        # US extended-hours blocks (None outside the pre/after sessions or for
        # non-US listings) — powers the pre-market / after-hours price badge.
        "pre_price pre_change_val pre_change_rate "
        "after_price after_change_val after_change_rate "
        # Fund (ETF/trust) block. `trust_valid` is moomoo's own "this is a
        # fund" flag - True for SPY/SMH, False for NVDA - so it doubles as the
        # ETF detector. The rest is NaN for anything that isn't a fund.
        "trust_valid trust_dividend_yield trust_aum trust_outstanding_units "
        "trust_netAssetValue trust_premium trust_assetClass"
    ).split()

    # One snapshot call takes up to 400 codes, but a smaller chunk fails smaller
    # and isolates faster; 50 keeps the dashboard's ~110-code request to three.
    _QUOTE_CHUNK = 50
    _QUOTE_TTL = 30.0
    # A code that fails ALONE is not busy, it is unquotable. Re-asking every
    # 60 s achieves nothing but burns a request each time.
    _QUOTE_DENY_TTL = 3600.0

    @staticmethod
    def _is_rate_limited(exc: Exception) -> bool:
        """moomoo says "request too frequent" for a throttle. Same marker the
        history-order retry uses (see history_orders) — one convention, so if
        the SDK ever rewords it both places are fixed together."""
        return "frequen" in str(exc).lower()

    def _quote_batch(self, codes: list[str]) -> dict[str, dict]:
        """Snapshot a code list, in chunks, tolerating bad codes.

        Chunked rather than one big call: it bounds how much a single failure
        costs, and a rejected 110-code call used to trigger a recursive split
        that fired ~14 more calls — the worst possible answer to being told you
        are asking too often."""
        out: dict[str, dict] = {}
        for i in range(0, len(codes), self._QUOTE_CHUNK):
            out.update(self._quote_chunk(codes[i : i + self._QUOTE_CHUNK]))
        return out

    def _quote_chunk(self, codes: list[str], _retried: bool = False) -> dict[str, dict]:
        try:
            df = self._call(self._quote_ctx.get_market_snapshot, codes)
            out: dict[str, dict] = {}
            for r in _records(df):
                code = str(r.get("code"))
                out[code] = {k: r.get(k) for k in self._QUOTE_FIELDS}
            return out
        except MoomooError as exc:
            if self._is_rate_limited(exc):
                # NEVER split here. Splitting doubles the number of requests
                # hitting the limit that just rejected us, which is how a
                # single throttle turned into an empty heat map.
                if not _retried:
                    log.info("quotes throttled (%d codes); backing off 2 s", len(codes))
                    time.sleep(2.0)
                    return self._quote_chunk(codes, _retried=True)
                log.warning(
                    "quotes still throttled after backoff; dropping %d codes: %s",
                    len(codes), exc,
                )
                return {}
            if len(codes) == 1:
                # Failed alone and not a throttle -> the code itself is the
                # problem. Remember it so the next poll skips it.
                self._quote_deny[codes[0]] = time.monotonic() + self._QUOTE_DENY_TTL
                log.info("quote unavailable, skipping %s for 1 h: %s", codes[0], exc)
                return {}
            # A real per-code failure somewhere in here — bisect to find it.
            mid = len(codes) // 2
            out = self._quote_chunk(codes[:mid])
            out.update(self._quote_chunk(codes[mid:]))
            return out

    def quotes(self, codes: list[str], retry_denied: bool = False) -> dict[str, dict]:
        """Rich market snapshot per code (price, change, market cap, P/E …).

        Cached PER CODE, not per batch. The old key was the whole sorted code
        list, so the paper and real dashboards — which overlap on most names —
        shared nothing, and every account switch re-fetched the lot."""
        if not codes:
            return {}
        now = time.monotonic()
        out: dict[str, dict] = {}
        missing: list[str] = []
        for c in codes:
            hit = self._cache.get(f"quote:{c}")
            if hit and hit[0] > now:
                out[c] = hit[1]
            elif self._quote_deny.get(c, 0.0) > now and not retry_denied:
                # known-unquotable, don't spend a request on it. A page opened
                # on ONE stock passes retry_denied: the skip is learned from a
                # single failure, which can be transient (a dropped connection
                # mid-sweep put UNH there and its stock page went blank for 1 h).
                continue
            else:
                missing.append(c)
        if missing:
            fetched = self._quote_batch(missing)
            for c, v in fetched.items():
                self._cache[f"quote:{c}"] = (now + self._QUOTE_TTL, v)
                self._quote_deny.pop(c, None)
                out[c] = v
        return out

    def owner_industry(self, code: str) -> dict:
        """The stock's moomoo industry plate + concept tags. Returns empties
        for ETFs (moomoo's sector interface rejects them) or on any error —
        this is decorative, never load-bearing. Cached 1 h (nearly static)."""

        def fetch() -> dict:
            df = self._call(self._quote_ctx.get_owner_plate, [code])
            industry: str | None = None
            concepts: list[str] = []
            for r in _records(df):
                ptype = r.get("plate_type")
                name = r.get("plate_name")
                if not name:
                    continue
                if ptype == "INDUSTRY" and industry is None:
                    industry = str(name)
                elif ptype == "CONCEPT" and str(name).isascii():
                    concepts.append(str(name))
            return {"industry": industry, "concepts": concepts[:6]}

        # sector / industry / themes barely change: a week, kept across restarts.
        # A FAILED read is never cached: moomoo allows ~10 plate reads / 30 s,
        # and a throttled burst (a portfolio's worth at once) used to store
        # "no sector" for a week — UNH / AMZN / FUTU fell into "Other / ETF".
        try:
            return self._cached(f"plate:{code}", 7 * 86_400.0, fetch, persist=True)
        except MoomooError as exc:
            log.info("owner_plate skipped %s: %s", code, exc)
            return {"industry": None, "concepts": []}

    def owner_plates(self, code: str) -> list[dict]:
        """Every moomoo plate the stock sits in — {code, name, type} with type
        INDUSTRY / CONCEPT / OTHER — unfiltered (services/themes_service.py
        sorts themes from portfolios and broker lists). A week, kept across
        restarts; a failed (throttled) read is never cached."""

        def fetch() -> list[dict]:
            df = self._call(self._quote_ctx.get_owner_plate, [code])
            return [
                {"code": str(r["plate_code"]), "name": str(r["plate_name"]), "type": str(r.get("plate_type") or "")}
                for r in _records(df)
                if r.get("plate_code") and r.get("plate_name")
            ]

        try:
            return self._cached(f"plates:{code}", 7 * 86_400.0, fetch, persist=True)
        except MoomooError as exc:
            log.info("owner_plates skipped %s: %s", code, exc)
            return []

    def security_type(self, code: str) -> dict:
        """{type: 'STOCK' | 'ETF' | ..., name} from moomoo's static basic info
        (no history quota). A week, kept across restarts; {} when unknown."""
        from moomoo import SecurityType

        def fetch() -> dict:
            df = self._call(self._quote_ctx.get_stock_basicinfo, Market.US, SecurityType.STOCK, [code])
            for r in _records(df):
                if r.get("code") == code:
                    return {"type": str(r.get("stock_type") or ""), "name": str(r.get("name") or "")}
            return {}

        try:
            return self._cached(f"sectype:{code}", 7 * 86_400.0, fetch, persist=True)
        except MoomooError as exc:
            log.info("security_type skipped %s: %s", code, exc)
            return {}

    def us_names(self) -> dict[str, dict]:
        """Every listed US stock and ETF (NASDAQ / NYSE / AMEX, not delisted):
        {code: {name, etf}}. Static basic info, no history quota; a week, kept
        across restarts. Feeds the Mentor decoder's blurred-name sweep."""
        from moomoo import SecurityType

        listed = {"US_NASDAQ", "US_NYSE", "US_AMEX"}

        def fetch() -> dict:
            out: dict[str, dict] = {}
            for st in (SecurityType.STOCK, SecurityType.ETF):
                df = self._call(self._quote_ctx.get_stock_basicinfo, Market.US, st)
                for r in _records(df):
                    if r.get("delisting") or str(r.get("exchange_type") or "") not in listed:
                        continue
                    out[str(r["code"])] = {"name": str(r.get("name") or ""), "etf": st == SecurityType.ETF}
            return out

        try:
            return self._cached("us_names", 7 * 86_400.0, fetch, persist=True)
        except MoomooError as exc:
            log.info("us_names skipped: %s", exc)
            return {}

    def plate_members(self, plate_code: str) -> list[dict]:
        """The stocks in one plate — [{code, name}]. A week, kept across
        restarts. Raises MoomooError on a failed read (never cached)."""

        def fetch() -> list[dict]:
            df = self._call(self._quote_ctx.get_plate_stock, plate_code)
            return [
                {"code": str(r["code"]), "name": str(r.get("stock_name") or "")}
                for r in _records(df)
                if r.get("code") and str(r.get("stock_type") or "STOCK") in ("STOCK", "ETF")
            ]

        return self._cached(f"platemem:{plate_code}", 7 * 86_400.0, fetch, persist=True)

    def concept_plates(self) -> list[dict]:
        """moomoo's whole US concept-plate list (~120) — [{code, name}]. A
        week, kept across restarts."""

        def fetch() -> list[dict]:
            df = self._call(self._quote_ctx.get_plate_list, Market.US, Plate.CONCEPT)
            return [{"code": str(r["code"]), "name": str(r["plate_name"])} for r in _records(df) if r.get("code")]

        return self._cached("plates:US:CONCEPT", 7 * 86_400.0, fetch, persist=True)

    def industry_plates(self) -> list[dict]:
        """moomoo's US industry-plate list (~145, e.g. "Banks - Diversified")
        — [{code, name}]. A stock's own plate list types some of these OTHER,
        so this list is how an industry is told apart. A week, kept across
        restarts."""

        def fetch() -> list[dict]:
            df = self._call(self._quote_ctx.get_plate_list, Market.US, Plate.INDUSTRY)
            return [{"code": str(r["code"]), "name": str(r["plate_name"])} for r in _records(df) if r.get("code")]

        return self._cached("plates:US:INDUSTRY", 7 * 86_400.0, fetch, persist=True)

    def price_reminders(self) -> list[dict]:
        """The user's price alerts (read-only, set in the moomoo app).

        Queried per market; a non-primary market failing (e.g. no SG
        entitlement) is tolerated."""

        def fetch() -> list[dict]:
            out: list[dict] = []
            for i, mkt in enumerate((Market.US, Market.SG)):
                if i:
                    time.sleep(3.2)  # same 10 req / 30 s family as user data
                try:
                    df = self._call(
                        self._quote_ctx.get_price_reminder, code=None, market=mkt
                    )
                    out.extend(_records(df))
                except MoomooError as exc:
                    if i == 0:
                        raise  # US is the primary market — surface the error
                    log.warning("price reminders [%s]: %s", mkt, exc)
            return out

        # Not via _cached: the read takes 3+ s (two markets and a pause), so a
        # read started just before an add / delete finishes after it with the
        # OLD list. Caching that brought a deleted alert back for 2 minutes.
        now = time.monotonic()
        hit = self._cache.get("price_reminders")
        if hit and hit[0] > now:
            return hit[1]
        gen = self._reminder_gen
        value = fetch()
        if gen == self._reminder_gen:
            self._cache["price_reminders"] = (time.monotonic() + 120.0, value)
        return value

    # Price reminders are the ONE thing this app writes back to moomoo, and
    # they are deliberately not an exception to the order firewall: a reminder
    # is a notification on the QUOTE context, it carries no account, no env and
    # no quantity, and nothing here can reach a trade context. Orders still go
    # through _paper_trade_call and nowhere else.
    _REMINDER_OPS = {"ADD", "DEL", "MODIFY", "ENABLE", "DISABLE"}

    def set_price_reminder(
        self,
        *,
        code: str,
        op: str,
        key: int | None = None,
        reminder_type: str | None = None,
        freq: str | None = None,
        value: float | None = None,
        note: str | None = None,
    ) -> str:
        """Add / edit / delete / enable / disable one price reminder.

        Returns moomoo's key for the reminder, as a string -- the keys are
        int64 and lose precision as a JSON number (see schemas.Alert.key).
        """
        op = op.upper()
        if op not in self._REMINDER_OPS:
            raise MoomooError(f"unsupported reminder op: {op}")
        if op != "ADD" and key is None:
            raise MoomooError(f"{op} needs the reminder key")
        kwargs: dict[str, Any] = {"code": code, "op": getattr(SetPriceReminderOp, op)}
        if key is not None:
            kwargs["key"] = int(key)
        # The SDK ignores these for DEL/ENABLE/DISABLE, so only send them when
        # they mean something -- passing a stray reminder_type on a delete is
        # how you end up debugging an error the API never actually raised.
        if op in ("ADD", "MODIFY"):
            if reminder_type:
                kwargs["reminder_type"] = getattr(PriceReminderType, reminder_type.upper())
            if freq:
                kwargs["reminder_freq"] = getattr(PriceReminderFreq, freq.upper())
            if value is not None:
                kwargs["value"] = float(value)
            if note is not None:
                kwargs["note"] = note
        self._reminder_gen += 1
        try:
            data = self._call(self._quote_ctx.set_price_reminder, **kwargs)
        except MoomooError as exc:
            # Any failed write may mean our cached list is stale (the reminder
            # was already removed or fired in the moomoo app), so re-read next.
            self._cache.pop("price_reminders", None)
            # Deleting a reminder that's already gone is the outcome asked for.
            if op == "DEL" and "invalid price reminder key" in str(exc).lower():
                log.info("reminder %s %s already gone; delete treated as done", code, key)
                return str(key)
            raise
        # The list is cached for 120 s; without this the page you just edited
        # re-renders from the copy taken before the edit and looks like it
        # failed.
        self._reminder_gen += 1
        self._cache.pop("price_reminders", None)
        return str(data)

    def order_fees(self, order_ids: list[str]) -> list[dict]:
        """Total fees/charges per order — READ-ONLY, live account only
        (the paper environment has no fee data at all)."""
        env, acc_id = self._resolve("real")
        self._hist_throttle()
        df = self._call(
            self._trd_ctx.order_fee_query,
            order_id_list=list(order_ids),
            trd_env=env,
            acc_id=acc_id,
        )
        return _records(df)

    def watchlists_cached(self) -> list[dict] | None:
        """The last watchlist snapshot already in memory, without fetching (a
        cold fetch is ~40 s of paced calls). None if nothing is loaded yet."""
        hit = self._cache.get("watchlists")
        return hit[1] if hit else self._last_watchlists

    def watchlists(self, force: bool = False) -> list[dict]:
        """`force`: skip the 10-min cache (a list was created, renamed or
        deleted in the moomoo app, which the optimistic patches can't know)."""
        if force:
            self._cache.pop("watchlists", None)
        now = time.monotonic()
        hit = self._cache.get("watchlists")
        if hit and hit[0] > now:
            return hit[1]
        # Serialize: only one thread runs the ~40 s multi-call fetch; the rest
        # wait and then read the cache it fills (re-checked below) instead of
        # launching a second fetch that would double the quota usage.
        with self._wl_lock:
            hit = self._cache.get("watchlists")
            if hit and hit[0] > time.monotonic():
                return hit[1]
            try:
                out, degraded = self._fetch_watchlists()
            except MoomooError:
                # Whole fetch failed (e.g. quota) — serve the last good snapshot.
                if self._last_watchlists is not None:
                    return self._last_watchlists
                raise
            # A clean read is cached for 10 min. A degraded one — a group came
            # back rate-limited with no prior items to fall back on — is cached
            # only briefly so the next poll retries instead of pinning blanks.
            ttl = 600.0 if not degraded else 20.0
            self._cache["watchlists"] = (time.monotonic() + ttl, out)
            return out

    def _fetch_watchlists(self) -> tuple[list[dict], bool]:
        """Fetch every custom group's tickers. Returns (groups, degraded) where
        degraded is True if any group came back empty due to an error with no
        prior items to serve — the caller then caches the result only briefly."""
        # Last good snapshot, per group — a group whose refresh trips the quota
        # keeps serving its previous items instead of an error.
        prev = {g["name"]: g for g in (self._last_watchlists or [])}
        groups = self._call(
            self._quote_ctx.get_user_security_group,
            group_type=UserSecurityGroupType.CUSTOM,
        )
        out: list[dict] = []
        degraded = False
        for name in groups["group_name"].tolist():
            # get_user_security quota: 10 req / 30 s, shared with the group-list
            # call above — 3.5 s spacing before EVERY call keeps any rolling
            # 30 s window at <=9 requests.
            time.sleep(3.5)
            try:
                items = self._call(self._quote_ctx.get_user_security, name)
                out.append(
                    {
                        "name": name,
                        "items": [
                            {"code": r.get("code"), "name": r.get("name")}
                            for r in _records(items)
                        ],
                    }
                )
            except MoomooError as exc:
                old = prev.get(name)
                if old and old.get("items"):
                    out.append({"name": name, "items": old["items"]})
                else:
                    out.append({"name": name, "items": [], "error": str(exc)})
                    degraded = True
        self._last_watchlists = out
        return out, degraded

    def modify_watchlist(self, group_name: str, op: str, code: str) -> list[dict]:
        """Add or remove ONE ticker in a moomoo custom watchlist group.

        Watchlists are user-level, so this edit shows up in the moomoo desktop
        and mobile apps too — there is a single shared set, no paper/real split.
        This is NOT a trade (it never touches an account), so it sits outside
        the paper-only order firewall in _paper_trade_call.
        """
        # "DEL" here means "take it off THIS list": moomoo's own DEL (删除)
        # deletes the stock from EVERY list, MOVE_OUT (移出) only from the named
        # one. Using DEL wiped stocks off the other lists (found 2026-11-05,
        # when the watchlist reorganisation lost 10 names from the new lists).
        sdk_op = {
            "ADD": ModifyUserSecurityOp.ADD,
            "DEL": ModifyUserSecurityOp.MOVE_OUT,
        }.get(op.upper())
        if sdk_op is None:
            raise MoomooError(f"unknown watchlist op {op!r} (use ADD or DEL)")
        if not group_name:
            raise MoomooError("a watchlist group name is required")
        self._call(
            self._quote_ctx.modify_user_security,
            group_name,
            sdk_op,
            [code],
        )
        # Reflect the change at once: patch the cached snapshot rather than
        # forcing a fresh read, which is slow and quota-heavy (get_user_security
        # is 10 req / 30 s, spaced 3.5 s per group). See watchlists().
        self._apply_watchlist_edit(group_name, op.upper(), code)
        return self._last_watchlists or []

    def _apply_watchlist_edit(self, group_name: str, op: str, code: str) -> None:
        """Optimistically patch the cached watchlist snapshot after a modify."""
        snap = self._last_watchlists
        if snap is None:
            # Nothing cached to patch — drop any cache so the next read is fresh.
            self._cache.pop("watchlists", None)
            return
        found = False
        for group in snap:
            if group.get("name") != group_name:
                continue
            found = True
            items = [it for it in group.get("items", []) if it.get("code") != code]
            if op == "ADD":
                items.append({"code": code, "name": self._known_name(code)})
            group["items"] = items
            break
        if op == "ADD" and not found:
            # Adding to a group our stale snapshot doesn't know about — force a
            # fresh read next time rather than showing an incomplete picture.
            self._cache.pop("watchlists", None)
            return
        self._last_watchlists = snap
        self._cache["watchlists"] = (time.monotonic() + 600.0, snap)

    def _known_name(self, code: str) -> str | None:
        """Best-effort company name for a code from any cached snapshot/quote
        list, so a freshly-added row shows a name without spending a quote
        request. Returns None if we've never seen the code (the UI shows the
        code, and the next full watchlist refresh fills the name in)."""
        for _exp, value in list(self._cache.values()):
            if isinstance(value, list):
                for row in value:
                    if isinstance(row, dict) and row.get("code") == code and row.get("name"):
                        return row["name"]
        return None

    _KTYPES = {
        "K_DAY": KLType.K_DAY,
        "K_WEEK": KLType.K_WEEK,
        "K_60M": KLType.K_60M,
        "K_30M": KLType.K_30M,
        "K_15M": KLType.K_15M,
        "K_5M": KLType.K_5M,
        "K_1M": KLType.K_1M,  # the story clock (services/story_clock.py)
    }

    def history_kline(
        self,
        code: str,
        start: str,
        end: str,
        period: str = "K_DAY",
        extended_time: bool = False,
    ) -> list[dict]:
        """Candles via the quote context (read-only market data). `period` is
        a moomoo KLType name — daily by default, or an intraday step (K_60M,
        K_30M, K_15M) for finer backtests.

        `extended_time=True` includes US pre-market / after-hours bars (session
        ETH = regular + pre/after). Display-only: this data is cached in its own
        namespace and never feeds the detectors/backtests (see kline_service).

        Prices are RAW (AuType.NONE: what actually traded). The cache serves
        them split-adjusted only, like the moomoo app chart; QFQ would also
        take dividends out (see kline_service).

        Historical K-line downloads are quota'd per 30 days on the moomoo
        API — callers must cache the result (see kline_service).
        """
        ktype = self._KTYPES.get(period, KLType.K_DAY)
        # ALL = every session incl. the 20:00–04:00 ET overnight venue (not just
        # ETH's pre/regular/post), so the intraday chart is continuous like moomoo.
        session = Session.ALL if extended_time else Session.NONE
        out: list[dict] = []
        page_key = None
        while True:
            self._hist_throttle()  # shared pacing keeps every history API polite
            with self._lock:
                ret, data, page_key = self._quote_ctx.request_history_kline(
                    code,
                    start=start,
                    end=end,
                    ktype=ktype,
                    autype=AuType.NONE,
                    max_count=1000,
                    page_req_key=page_key,
                    extended_time=extended_time,
                    session=session,
                )
            if ret != RET_OK:
                raise MoomooError(str(data))
            out.extend(_records(data))
            if not page_key:
                break
        return out

    def live_daily_closes(self, codes: list[str], num: int = 1000) -> dict[str, dict[str, float]]:
        """{code: {YYYY-MM-DD: RAW close}} for up to `num` recent
        daily bars, read through a K_DAY subscription — the real-time feed, so
        it uses NO history quota (a curve valuing old holdings would otherwise
        spend one 30-day slot per name). Unquotable codes (OTC, delisted) are
        dropped; subscriptions are released after moomoo's 1-minute minimum."""
        import re
        import threading

        from moomoo import SubType

        out: dict[str, dict[str, float]] = {}
        todo = list(dict.fromkeys(codes))
        bad: set[str] = set()
        for i in range(0, len(todo), 80):
            batch = todo[i:i + 80]
            while batch:
                batch = [c for c in batch if c not in bad]
                if not batch:
                    break
                with self._lock:
                    ret, err = self._quote_ctx.subscribe(batch, [SubType.K_DAY], subscribe_push=False)
                if ret == RET_OK:
                    break
                m = re.search(r"(?:not available for|unknown stock|stock code)\s*:?\s*([A-Z0-9.]+?)\.?$", str(err), re.I)
                culprit = None
                if m:
                    c = m.group(1)
                    culprit = c if "." in c else f"{batch[0].split('.')[0]}.{c}"
                if culprit not in batch:
                    # an error we can't attribute: fall back to one code at a time
                    ok = []
                    for c in batch:
                        with self._lock:
                            r1, _e = self._quote_ctx.subscribe([c], [SubType.K_DAY], subscribe_push=False)
                        if r1 == RET_OK:
                            ok.append(c)
                        else:
                            bad.add(c)
                    log.info("live closes: batch subscribe failed (%s); %d of %d subscribed singly", err, len(ok), len(batch))
                    batch = ok
                    break
                bad.add(culprit)
            for code in batch:
                with self._lock:
                    ret, df = self._quote_ctx.get_cur_kline(code, num=num, ktype=KLType.K_DAY, autype=AuType.NONE)
                if ret == RET_OK:
                    out[code] = {str(r["time_key"])[:10]: float(r["close"]) for r in _records(df) if r.get("close") is not None}
            if batch:
                def release(b=batch):
                    try:
                        with self._lock:
                            self._quote_ctx.unsubscribe(b, [SubType.K_DAY])
                    except Exception:  # noqa: BLE001 - freed on disconnect anyway
                        pass
                threading.Timer(65, release).start()
        return out

    # ---- fundamentals (premium read-only market data) -----------------------
    # These moomoo endpoints (financial statements, earnings, analyst consensus)
    # change at most quarterly, so they are cached hard and paced through the
    # same shared history throttle. Any of them may legitimately have no data
    # (ETFs, thin names) — callers treat a MoomooError as "section unavailable".

    def financials(
        self, code: str, statement_type: int, financial_type: int, num: int = 12
    ) -> dict:
        """Financial statements with per-line YoY/QoQ growth.

        statement_type: 1 income · 2 balance sheet · 3 cash flow · 4 key metrics.
        financial_type: 7 = annual (FY) · 9 = consecutive single quarters.
        Returns the SDK's {structure_list, report_list} shape."""

        def fetch() -> dict:
            self._hist_throttle()
            return self._call(
                self._quote_ctx.get_financials_statements,
                code,
                statement_type=statement_type,
                financial_type=financial_type,
                num=num,
            )

        key = f"fin:{code}:{statement_type}:{financial_type}:{num}"
        return self._cached(key, 21_600.0, fetch, persist=True)  # 6 h (financials_cache decides refreshes)

    # Read-only quote calls the on-demand data checks may make
    # (services/market_extras.py). A whitelist, so nothing else can be reached.
    EXTRA_CALLS = frozenset({
        "get_research_morningstar_report", "get_short_interest", "get_daily_short_volume",
        "get_capital_flow", "get_capital_distribution", "get_research_rating_summary",
        "get_rating_change", "get_valuation_detail", "get_financials_revenue_breakdown",
        "get_corporate_actions_dividends", "get_company_profile", "get_fed_watch_target_rate",
        "get_economic_calendar", "get_us_pre_market_rank", "get_us_after_hours_rank",
        "get_top_movers_rank", "get_hot_list", "get_heat_map_data", "get_rehab",
    })

    def extra(self, method: str, *args: Any, **kwargs: Any) -> tuple:
        """One whitelisted quote read; returns everything after ret_code (the
        newer calls answer 2-, 3- or 4-tuples). No history quota is used."""
        if method not in self.EXTRA_CALLS:
            raise MoomooError(f"not an allowed data call: {method}")
        with self._lock:
            res = getattr(self._quote_ctx, method)(*args, **kwargs)
        if res[0] != RET_OK:
            raise MoomooError(str(res[1]))
        return tuple(res[1:])

    def analyst_consensus(self, code: str) -> dict:
        """Sell-side price targets + buy/hold/sell split for one stock."""

        def fetch() -> dict:
            self._hist_throttle()
            data = self._call(self._quote_ctx.get_research_analyst_consensus, code)
            return data if isinstance(data, dict) else {}

        # targets / ratings move occasionally: 12 h, kept across restarts
        return self._cached(f"analyst:{code}", 12 * 3_600.0, fetch, persist=True)

    def search_news(self, keyword: str, max_count: int = 15) -> list[dict]:
        """Financial news headlines matching a keyword (Qot_GetSearchNews):
        title, source, publish_time, view_count, related_securities, url. Cached
        30 min so the half-daily news refresh only pings a few keywords."""

        def fetch() -> list[dict]:
            # moomoo allows 10 news searches per 30 s; a refresh asks for more
            # keywords than that, so space them out (the burst used to fail
            # from the 11th keyword on and leave the feed stale).
            with self._news_throttle_lock:
                wait = self._next_news_call - time.monotonic()
                if wait > 0:
                    time.sleep(wait)
                self._next_news_call = time.monotonic() + 3.2
            df = self._call(
                self._quote_ctx.get_search_news, keyword, max_count=max_count
            )
            return _records(df)

        return self._cached(f"news:{keyword}:{max_count}", 1800.0, fetch)

    def earnings_history(self, code: str) -> list[dict]:
        """Per-stock earnings events (release dates, is_current flag)."""

        def fetch() -> list[dict]:
            self._hist_throttle()
            df = self._call(
                self._quote_ctx.get_financials_earnings_price_history, code
            )
            return _records(df)

        return self._cached(f"earnhist:{code}", 12 * 3_600.0, fetch, persist=True)

    def earnings_calendar_on(self, on_date: str) -> list[dict]:
        """All US earnings reported on `on_date` (actual vs. estimate EPS /
        revenue). One day is small; filtered to the wanted code by the caller."""

        def fetch() -> list[dict]:
            self._hist_throttle()
            df = self._call(
                self._quote_ctx.get_earnings_calendar,
                market=Market.US,
                begin_date=on_date,
                end_date=on_date,
            )
            return _records(df)

        return self._cached(f"earncal:{on_date}", _calendar_ttl(on_date), fetch, persist=True)

    def earnings_calendar_range(
        self,
        begin: str,
        end: str,
        *,
        list_types: list[str] | None = None,
        min_market_cap: float | None = None,
    ) -> list[dict]:
        """US earnings for a [begin, end] span (the API caps this at 7 days, i.e.
        one week per call). Optionally scoped server-side to the account's
        WATCHLIST/POSITION lists, or to names above a market-cap floor (the
        'notable' slice — an unfiltered week is the whole market, ~1200 rows).
        Cached 6h; one call feeds the whole weekly board."""

        def fetch() -> list[dict]:
            self._hist_throttle()
            filters: list[EarningsCalendarFilter] = []
            if list_types:
                filters.append(
                    EarningsCalendarFilter(
                        EarningsCalendarIndicatorType.STOCK_LIST_TYPE,
                        value_list=[_EARN_LIST[t] for t in list_types],
                    )
                )
            if min_market_cap is not None:
                filters.append(
                    EarningsCalendarFilter(
                        EarningsCalendarIndicatorType.MARKET_CAP,
                        interval_min=min_market_cap,
                    )
                )
            df = self._call(
                self._quote_ctx.get_earnings_calendar,
                market=Market.US,
                begin_date=begin,
                end_date=end,
                filter_list=filters or None,
            )
            return _records(df)

        key = f"earnrange:{begin}:{end}:{','.join(list_types or [])}:{min_market_cap}"
        return self._cached(key, _calendar_ttl(end), fetch, persist=True)

    def earnings_price_move(self, code: str, period_count: int = 10) -> list[dict]:
        """Per-day OHLC around each of the last `period_count` reports (F10):
        used to compute the post-earnings price reaction and IV/HV. Cached 6h."""

        def fetch() -> list[dict]:
            self._hist_throttle()
            df = self._call(
                self._quote_ctx.get_financials_earnings_price_move,
                code,
                period_count=period_count,
            )
            return _records(df)

        return self._cached(f"earnmove:{code}:{period_count}", 12 * 3_600.0, fetch, persist=True)

    # ---- trade APIs (paper only, no account parameter by design) -------------

    def place_order(
        self,
        *,
        code: str,
        side: str,
        qty: float,
        order_type: str,
        price: float | None,
    ) -> dict:
        trd_side = TrdSide.BUY if side == "BUY" else TrdSide.SELL
        otype = OrderType.MARKET if order_type == "MARKET" else OrderType.NORMAL
        px = 0.0 if otype == OrderType.MARKET else float(price)  # type: ignore[arg-type]
        df = self._paper_trade_call(
            self._trd_ctx.place_order,
            price=px,
            qty=qty,
            code=code,
            trd_side=trd_side,
            order_type=otype,
            trd_env=_SIM,
            acc_id=self._paper_acc_id,
        )
        log.info("paper order placed: %s %s x%s (%s)", side, code, qty, order_type)
        self._drop_trade_caches()
        rows = _records(df)
        return rows[0] if rows else {}

    def modify_order(self, order_id: str, qty: float, price: float) -> dict:
        """Change a working paper order's price and/or quantity (paper supports
        NORMAL modify + CANCEL only - no enable / disable / delete)."""
        df = self._paper_trade_call(
            self._trd_ctx.modify_order,
            ModifyOrderOp.NORMAL,
            order_id,
            float(qty),
            float(price),
            trd_env=_SIM,
            acc_id=self._paper_acc_id,
        )
        log.info("paper order modified: %s -> x%s @ %s", order_id, qty, price)
        self._drop_trade_caches()
        rows = _records(df)
        return rows[0] if rows else {}

    def _drop_trade_caches(self) -> None:
        """A write just changed the paper book: the next read must not be the
        copy taken before it (positions are cached 3 s, open orders 2 s)."""
        for k in [k for k in self._cache if k.startswith(("positions:paper", "accinfo:paper", "open_orders:paper"))]:
            self._cache.pop(k, None)

    def open_orders(self, account: str = "paper") -> list[dict]:
        """Today's orders straight from moomoo (any status) - unlike the
        `orders` cache, which re-syncs at most every 10 minutes. Read-only."""
        env, acc_id = self._resolve(account)

        def fetch() -> list[dict]:
            df = self._call(
                self._trd_ctx.order_list_query, trd_env=env, acc_id=acc_id, refresh_cache=True
            )
            return _records(df)

        return self._cached(f"open_orders:{account}", 2.0, fetch)

    def max_trade_qty(self, code: str, price: float, order_type: str = "LIMIT") -> dict:
        """How much the PAPER account can buy / sell / short at a price
        (acctradinginfo_query). A read - places nothing - but pinned to the
        paper account, since that's the only account orders can go to."""
        otype = OrderType.MARKET if order_type == "MARKET" else OrderType.NORMAL
        df = self._call(
            self._trd_ctx.acctradinginfo_query,
            order_type=otype,
            code=code,
            price=float(price),
            trd_env=_SIM,
            acc_id=self.paper_acc_id,
        )
        rows = _records(df)
        return rows[0] if rows else {}

    def cancel_order(self, order_id: str) -> dict:
        df = self._paper_trade_call(
            self._trd_ctx.modify_order,
            ModifyOrderOp.CANCEL,
            order_id,
            0,
            0,
            trd_env=_SIM,
            acc_id=self._paper_acc_id,
        )
        self._drop_trade_caches()
        rows = _records(df)
        return rows[0] if rows else {}
