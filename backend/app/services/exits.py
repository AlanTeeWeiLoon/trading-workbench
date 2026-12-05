"""Reusable trailing-stop exits, independent of any one strategy.

A strategy says where to GET IN and where the trade is wrong. How to get out of
a winner is a separate question, and the same answers apply to Force Strike, to
Bounce, and to anything added later — so the logic lives here and takes only
bars, a direction and an entry.

The four modes, and why they exist:

  ATR (Chandelier Exit)  Chuck LeBeau's standard: the stop hangs from the
      HIGHEST HIGH since entry, minus `mult` × ATR(period) — "just as a
      chandelier hangs down from the ceiling". Its whole point is that the
      distance is measured in the stock's OWN volatility, so one setting works
      across a watchlist: 3 × ATR is wide on NVDA and tight on KO automatically.
      LeBeau's defaults are 22 periods (a trading month) and 3×. The multiple
      picks the trend horizon you are trying to hold, not the stock — roughly
      2× short-term, 3× swing, 4–6× position.

  PERCENT  A fixed give-back from the best price. Simple and broker-native, but
      it is the one mode that does NOT adapt: the same 8% is a scratch on a
      quiet name and a full stop-out on a volatile one. Kept because it is what
      most brokers implement, and because it is a useful baseline to measure the
      ATR trail against.

  DOLLAR  A flat $ give-back from the best price (e.g. "sell $5 off the peak").
      Like PERCENT it does not adapt to the stock, but it is the most literal
      "let the runner run, exit a fixed amount off the top" rule — handy for a
      scale-out remainder where you just want a simple peak give-back.

  MA  Trail at a moving average (20 EMA is the common choice) — "stay in while
      the trend structure holds". Gives back more than ATR at a top but holds
      long trends far better.

  R  Give back at most `r_mult` × R from the best price. Use this when the
      strategy already defines its own risk unit, which is most of them: an ATR
      trail sized for open-ended trend following can be wider than the whole
      trade. Measured here, NVDA bounces run 1R ~ 0.83 ATR, so LeBeau's 3 ATR
      is 3.6R — wider than the 2.5R target, and it could never fire. Trailing
      in R keeps the exit on the same scale as the entry.

  STRUCTURE  Trail behind the most recent swing low (higher lows on a long),
      with an ATR buffer so a marginal undercut does not take you out. This is
      the discretionary trader's method written down.

Two controls apply to every mode:

  activate_r  Do not trail until the trade is `activate_r` R in profit. Trailing
      from bar one just tightens the initial stop the strategy chose, which is
      the one stop that was actually reasoned about.
  on_close    Move/trigger the trail on CLOSES only, so an intrabar spike
      through the level does not end the trade.

A trail NEVER loosens: the returned stop only ever moves in the trade's favour.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Protocol, Sequence

TrailMode = Literal["off", "atr", "percent", "dollar", "ma", "structure", "r"]


class _Bar(Protocol):
    """Any OHLC bar — the strategies' own Bar type satisfies this."""

    o: float
    h: float
    l: float
    c: float


@dataclass
class TrailConfig:
    """How to trail. `mode='off'` disables everything else here."""

    mode: TrailMode = "off"
    atr_mult: float = 3.0  # LeBeau's default
    atr_period: int = 22  # ~one trading month
    percent: float = 8.0  # give-back from the best price, %
    dollar: float = 5.0  # give-back from the best price, absolute $ per share
    ma_period: int = 20
    swing_lookback: int = 5  # bars each side that define a swing pivot
    swing_atr_buffer: float = 0.5  # ATR cushion beyond the swing
    r_mult: float = 1.0  # 'r' mode: give-back allowed from the peak, in R
    activate_r: float = 1.0  # start trailing at +xR (0 = immediately)
    on_close: bool = False  # evaluate the level against closes only

    @property
    def on(self) -> bool:
        return self.mode != "off"


def atr_series(bars: Sequence[_Bar], period: int) -> list[float | None]:
    """Wilder's ATR. Entries before `period` bars are None."""
    if period < 1:
        return [None] * len(bars)
    trs: list[float] = []
    out: list[float | None] = []
    prev_close: float | None = None
    run: float | None = None
    for b in bars:
        tr = b.h - b.l
        if prev_close is not None:
            tr = max(tr, abs(b.h - prev_close), abs(b.l - prev_close))
        trs.append(tr)
        prev_close = b.c
        if len(trs) < period:
            out.append(None)
        elif len(trs) == period:
            run = sum(trs) / period
            out.append(run)
        else:
            run = ((run or 0.0) * (period - 1) + tr) / period  # Wilder smoothing
            out.append(run)
    return out


def _ema(vals: Sequence[float], n: int) -> list[float | None]:
    out: list[float | None] = [None] * len(vals)
    if len(vals) < n:
        return out
    seed = sum(vals[:n]) / n
    out[n - 1] = seed
    k = 2 / (n + 1)
    prev = seed
    for i in range(n, len(vals)):
        prev = vals[i] * k + prev * (1 - k)
        out[i] = prev
    return out


class Trailer:
    """Tracks one open trade's trailing stop.

    Call `update(k)` once per bar AFTER that bar has been checked for an exit;
    it returns the stop to use from the NEXT bar on (or None while the trail is
    not active yet). Using bar k's own high to set the stop that bar k is then
    tested against would be looking into the bar — hence the one-bar lag.
    """

    def __init__(
        self,
        cfg: TrailConfig,
        bars: Sequence[_Bar],
        long: bool,
        entry_i: int,
        entry: float,
        risk: float,
    ) -> None:
        self.cfg = cfg
        self.bars = bars
        self.long = long
        self.entry_i = entry_i
        self.entry = entry
        self.risk = risk
        self.best = bars[entry_i].c  # best price reached since entry
        self._stop: float | None = None
        self._atr = (
            atr_series(bars, cfg.atr_period)
            if cfg.mode in ("atr", "structure")
            else None
        )
        self._ma = (
            _ema([b.c for b in bars], cfg.ma_period) if cfg.mode == "ma" else None
        )

    # -- level per mode --------------------------------------------------------

    def _level(self, k: int) -> float | None:
        cfg = self.cfg
        b = self.bars[k]
        if cfg.mode == "atr":
            a = self._atr[k] if self._atr else None
            if a is None:
                return None
            # Chandelier: hang the stop off the extreme reached since entry.
            return self.best - cfg.atr_mult * a if self.long else self.best + cfg.atr_mult * a
        if cfg.mode == "r":
            if self.risk <= 0:
                return None
            give = cfg.r_mult * self.risk
            return self.best - give if self.long else self.best + give
        if cfg.mode == "percent":
            f = cfg.percent / 100.0
            return self.best * (1 - f) if self.long else self.best * (1 + f)
        if cfg.mode == "dollar":
            # A flat $ give-back from the best price — the simplest "let it run,
            # sell N dollars off the peak" rule, no R or volatility scaling.
            return self.best - cfg.dollar if self.long else self.best + cfg.dollar
        if cfg.mode == "ma":
            m = self._ma[k] if self._ma else None
            return m
        if cfg.mode == "structure":
            a = (self._atr[k] if self._atr else None) or 0.0
            piv = self._last_pivot(k)
            if piv is None:
                return None
            buf = cfg.swing_atr_buffer * a
            return piv - buf if self.long else piv + buf
        return None

    def _last_pivot(self, k: int) -> float | None:
        """Most recent confirmed swing low (long) / high (short) since entry."""
        w = self.cfg.swing_lookback
        for j in range(k - w, self.entry_i - 1, -1):
            if j - w < 0 or j + w > k:
                continue
            win = self.bars[j - w : j + w + 1]
            if self.long and all(self.bars[j].l <= x.l for x in win):
                return self.bars[j].l
            if not self.long and all(self.bars[j].h >= x.h for x in win):
                return self.bars[j].h
        return None

    # -- driving ---------------------------------------------------------------

    def update(self, k: int) -> float | None:
        """Fold bar k in; return the stop to apply from bar k+1 (None = none yet)."""
        if not self.cfg.on:
            return None
        b = self.bars[k]
        # The "best price" the trail hangs from. On closes-only, a spike high
        # that the bar gives back should not ratchet the stop up either.
        peak = b.c if self.cfg.on_close else (b.h if self.long else b.l)
        self.best = max(self.best, peak) if self.long else min(self.best, peak)

        # Not in profit far enough yet: leave the strategy's own stop alone.
        gain = (self.best - self.entry) if self.long else (self.entry - self.best)
        if self.risk > 0 and gain < self.cfg.activate_r * self.risk:
            return self._stop

        lvl = self._level(k)
        if lvl is None:
            return self._stop
        # Never loosen, and never trail past the current price (that would exit
        # instantly on the next bar for reasons the trail did not intend).
        cap = b.c
        if self.long:
            lvl = min(lvl, cap)
            self._stop = lvl if self._stop is None else max(self._stop, lvl)
        else:
            lvl = max(lvl, cap)
            self._stop = lvl if self._stop is None else min(self._stop, lvl)
        return self._stop
