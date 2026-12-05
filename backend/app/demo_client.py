"""Demo mode: a stand-in for MoomooClient that needs no broker account.

Turned on with DEMO_MODE=true. It serves deterministic synthetic market data
(the same ticker always gets the same price history) through the same method
names MoomooClient exposes, so the normal cache path stores the candles and
every chart, detector, scan and backtest runs exactly as it does live.

Demo mode never places an order: the order methods raise. Any method this
class does not implement raises MoomooError too, which the routers and
background loops already handle as "moomoo unavailable".

This module does not import the moomoo SDK (see test_firewall_source_scan).
"""
from __future__ import annotations

import hashlib
import math
import random
from datetime import date, timedelta
from functools import lru_cache
from typing import Any

from .moomoo_client import MoomooError

HISTORY_START = date(2019, 1, 2)

# code: (name, start price, yearly drift, yearly volatility, shares out (bn), ETF)
UNIVERSE: dict[str, tuple[str, float, float, float, float, bool]] = {
    "US.AAPL": ("Apple Inc", 38.0, 0.22, 0.28, 15.2, False),
    "US.MSFT": ("Microsoft Corp", 101.0, 0.24, 0.26, 7.4, False),
    "US.NVDA": ("NVIDIA Corp", 3.4, 0.55, 0.48, 24.5, False),
    "US.AMZN": ("Amazon.com Inc", 76.0, 0.16, 0.32, 10.5, False),
    "US.GOOGL": ("Alphabet Inc", 52.0, 0.2, 0.29, 12.2, False),
    "US.META": ("Meta Platforms Inc", 135.0, 0.25, 0.4, 2.5, False),
    "US.TSLA": ("Tesla Inc", 21.0, 0.38, 0.62, 3.2, False),
    "US.AMD": ("Advanced Micro Devices", 18.0, 0.34, 0.5, 1.6, False),
    "US.AVGO": ("Broadcom Inc", 23.0, 0.4, 0.36, 4.7, False),
    "US.JPM": ("JPMorgan Chase & Co", 98.0, 0.14, 0.24, 2.8, False),
    "US.V": ("Visa Inc", 131.0, 0.13, 0.22, 2.0, False),
    "US.COST": ("Costco Wholesale", 204.0, 0.24, 0.2, 0.44, False),
    "US.NFLX": ("Netflix Inc", 267.0, 0.2, 0.42, 0.43, False),
    "US.PLTR": ("Palantir Technologies", 9.5, 0.45, 0.65, 2.3, False),
    "US.SPY": ("SPDR S&P 500 ETF", 250.0, 0.13, 0.18, 0.9, True),
    "US.QQQ": ("Invesco QQQ Trust", 154.0, 0.18, 0.23, 0.6, True),
    "US.IWM": ("iShares Russell 2000 ETF", 133.0, 0.07, 0.25, 0.3, True),
    "US.DIA": ("SPDR Dow Jones ETF", 233.0, 0.1, 0.17, 0.1, True),
    "US.SMH": ("VanEck Semiconductor ETF", 45.0, 0.3, 0.33, 0.1, True),
}

INDUSTRY = {
    "US.AAPL": "Consumer Electronics", "US.MSFT": "Software", "US.NVDA": "Semiconductors",
    "US.AMZN": "Internet Retail", "US.GOOGL": "Internet Content", "US.META": "Internet Content",
    "US.TSLA": "Auto Manufacturers", "US.AMD": "Semiconductors", "US.AVGO": "Semiconductors",
    "US.JPM": "Banks", "US.V": "Credit Services", "US.COST": "Discount Stores",
    "US.NFLX": "Entertainment", "US.PLTR": "Software",
}

# Paper holdings: code -> (qty, average cost as a fraction of the last close)
HOLDINGS = {"US.NVDA": (40, 0.82), "US.MSFT": (15, 0.94), "US.COST": (6, 1.04), "US.SPY": (20, 0.9)}
CASH = 62_500.0

WATCHLISTS = [
    ("Demo Watchlist", ["US.AAPL", "US.AMD", "US.AVGO", "US.META", "US.PLTR", "US.TSLA"]),
    ("Megacaps", ["US.AAPL", "US.MSFT", "US.NVDA", "US.AMZN", "US.GOOGL", "US.META"]),
    ("Index ETFs", ["US.SPY", "US.QQQ", "US.IWM", "US.DIA", "US.SMH"]),
]


def _seed(code: str) -> int:
    return int(hashlib.sha256(code.encode()).hexdigest()[:12], 16)


def _trading_days(start: date, end: date) -> list[date]:
    days, d = [], start
    while d <= end:
        if d.weekday() < 5:
            days.append(d)
        d += timedelta(days=1)
    return days


@lru_cache(maxsize=64)
def _series(code: str, until: date) -> tuple[dict, ...]:
    """Daily OHLCV bars from HISTORY_START to `until`: a random walk with
    slow regime changes, so trends, pullbacks and bases all appear."""
    name, price, drift, vol, _, _ = UNIVERSE.get(code, (code, 50.0, 0.1, 0.3, 1.0, False))
    rng = random.Random(_seed(code))
    dt = 1 / 252
    regime, bars = 0.0, []
    base_volume = 4e7 / max(price, 5) ** 0.5
    for d in _trading_days(HISTORY_START, until):
        if rng.random() < 0.02:  # a new regime every ~50 days
            regime = rng.gauss(0, 0.5)
        r = (drift + regime - vol * vol / 2) * dt + vol * math.sqrt(dt) * rng.gauss(0, 1)
        open_ = price * (1 + rng.gauss(0, vol * 0.15 * math.sqrt(dt)))
        close = price * math.exp(r)
        span = abs(rng.gauss(0, vol * 0.6 * math.sqrt(dt)))
        high = max(open_, close) * (1 + span)
        low = min(open_, close) * (1 - span)
        volume = base_volume * math.exp(rng.gauss(0, 0.35)) * (1 + 6 * abs(r))
        bars.append({
            "code": code,
            "name": name,
            "time_key": f"{d.isoformat()} 00:00:00",
            "open": round(open_, 2),
            "high": round(high, 2),
            "low": round(low, 2),
            "close": round(close, 2),
            "volume": int(volume),
            "turnover": round(volume * close, 2),
        })
        price = close
    return tuple(bars)


def _last_settled_day() -> date:
    """Yesterday (or Friday): demo bars are always settled, never forming."""
    d = date.today() - timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def bars(code: str) -> tuple[dict, ...]:
    return _series(code, _last_settled_day())


class DemoClient:
    """Same surface as MoomooClient for the reads the app needs."""

    demo = True

    def __init__(self) -> None:
        self._paper_acc_id = 1
        self._cache: dict[str, tuple[float, Any]] = {}  # a few services peek at it

    def _cached(self, key: str, ttl: float, producer, persist: bool = False) -> Any:
        return producer()

    # ---- lifecycle / accounts
    def open(self) -> None:
        return None

    def close(self) -> None:
        return None

    def pin_accounts(self, paper_id: int, real_id: int | None) -> None:
        self._paper_acc_id = paper_id

    @property
    def paper_acc_id(self) -> int:
        return self._paper_acc_id

    @property
    def real_acc_id(self) -> int | None:
        return None

    def global_state(self) -> dict:
        return {"market_us": "CLOSED", "program_status_type": "READY", "demo": True}

    def history_kl_quota(self, detail: bool = False) -> dict:
        return {"used": len(UNIVERSE), "remain": 300 - len(UNIVERSE), "total": 300}

    # ---- account (paper only)
    def positions(self, account: str = "paper") -> list[dict]:
        if account != "paper":
            return []
        out = []
        for code, (qty, cost_frac) in HOLDINGS.items():
            last, prev = bars(code)[-1]["close"], bars(code)[-2]["close"]
            cost = round(last * cost_frac, 2)
            out.append({
                "code": code,
                "stock_name": UNIVERSE[code][0],
                "qty": qty,
                "can_sell_qty": qty,
                "nominal_price": last,
                "cost_price": cost,
                "diluted_cost": cost,
                "average_cost": cost,
                "market_val": round(last * qty, 2),
                "pl_val": round((last - cost) * qty, 2),
                "pl_ratio": round((last / cost - 1) * 100, 2),
                "today_pl_val": round((last - prev) * qty, 2),
                "currency": "USD",
            })
        return out

    def account_summary(self, account: str = "paper") -> dict:
        if account != "paper":
            return {}
        mv = sum(p["market_val"] for p in self.positions("paper"))
        return {"cash": CASH, "market_val": mv, "total_assets": CASH + mv, "currency": "USD"}

    def history_orders(self, account: str, start: str, end: str) -> list[dict]:
        return []

    def open_orders(self, *args: Any, **kwargs: Any) -> list[dict]:
        return []

    def cash_flow(self, account: str, clearing_date: str) -> list[dict]:
        return []

    def price_reminders(self) -> list[dict]:
        return []

    # ---- orders: never in demo mode
    def _no_orders(self, *args: Any, **kwargs: Any):
        raise MoomooError("Demo mode: orders are disabled")

    place_order = modify_order = cancel_order = max_trade_qty = set_price_reminder = _no_orders

    # ---- market data
    def history_kline(self, code: str, start: str, end: str, period: str = "K_DAY",
                      extended_time: bool = False) -> list[dict]:
        if period != "K_DAY":
            raise MoomooError("Demo mode: intraday bars are not available")
        if code not in UNIVERSE:
            raise MoomooError(f"Demo mode: {code} is not in the demo universe")
        lo, hi = start[:10], f"{end[:10]} 99"
        return [dict(b) for b in bars(code) if lo <= b["time_key"] <= hi]

    def live_daily_closes(self, codes: list[str], num: int = 1000) -> dict[str, dict[str, float]]:
        return {
            c: {b["time_key"][:10]: b["close"] for b in bars(c)[-num:]}
            for c in codes if c in UNIVERSE
        }

    def quotes(self, codes: list[str], retry_denied: bool = False) -> dict[str, dict]:
        out: dict[str, dict] = {}
        for c in codes:
            if c not in UNIVERSE:
                continue
            name, _, _, _, shares_bn, etf = UNIVERSE[c]
            series = bars(c)
            last, prev, year = series[-1], series[-2], series[-252:]
            eps = None if etf else round(last["close"] / (18 + _seed(c) % 30), 2)
            out[c] = {
                "name": name,
                "last_price": last["close"],
                "prev_close_price": prev["close"],
                "open_price": last["open"],
                "high_price": last["high"],
                "low_price": last["low"],
                "volume": last["volume"],
                "turnover": last["turnover"],
                "turnover_rate": 0.8,
                "amplitude": round((last["high"] - last["low"]) / prev["close"] * 100, 2),
                "total_market_val": round(last["close"] * shares_bn * 1e9, 0),
                "pe_ttm_ratio": None if etf else round(last["close"] / eps, 1),
                "pb_ratio": None if etf else round(4 + _seed(c) % 20, 1),
                "earning_per_share": eps,
                "dividend_ratio_ttm": 1.2 if etf else 0.5,
                "highest52weeks_price": max(b["high"] for b in year),
                "lowest52weeks_price": min(b["low"] for b in year),
                "outstanding_shares": shares_bn * 1e9,
                "trust_valid": etf,
            }
        return out

    def snapshots(self, codes: list[str]) -> dict[str, float | None]:
        q = self.quotes(codes)
        return {c: (q[c]["last_price"] if c in q else None) for c in codes}

    def security_type(self, code: str) -> dict:
        if code not in UNIVERSE:
            return {}
        return {"type": "ETF" if UNIVERSE[code][5] else "STOCK", "name": UNIVERSE[code][0]}

    def us_names(self) -> dict[str, dict]:
        return {c: {"name": v[0], "etf": v[5]} for c, v in UNIVERSE.items()}

    def owner_industry(self, code: str) -> dict:
        return {"industry": INDUSTRY.get(code), "concepts": []}

    def owner_plates(self, code: str) -> list[dict]:
        ind = INDUSTRY.get(code)
        return [{"code": f"DEMO.{ind}", "name": ind, "type": "INDUSTRY"}] if ind else []

    def watchlists(self, force: bool = False) -> list[dict]:
        return [
            {"name": n, "items": [{"code": c, "name": UNIVERSE[c][0]} for c in codes]}
            for n, codes in WATCHLISTS
        ]

    def watchlists_cached(self) -> list[dict] | None:
        return self.watchlists()

    def modify_watchlist(self, *args: Any, **kwargs: Any):
        raise MoomooError("Demo mode: watchlists are read-only")

    # ---- anything else: "not available", handled like moomoo being down
    def __getattr__(self, name: str):
        if name.startswith("__"):
            raise AttributeError(name)

        def unavailable(*args: Any, **kwargs: Any):
            raise MoomooError(f"Demo mode: {name} is not available")

        return unavailable
