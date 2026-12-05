# 📉 Does a trailing stop actually help? — the measured answer

> [!TIP]
> **Short version:** yes, but only one setting does it reliably, and the reason is
> not the one you would guess.
>
> - **Give back 1R, triggering on closes only** is the only mode that improved
>   **every** strategy × timeframe combination tested. Pooled over daily bars it
>   took net P&L from **+5,150 → +16,623** and expectancy from **+0.01R →
>   +0.07R** per trade.
> - **The "closes only" flag matters more than the trail distance.** Same 1R
>   distance, evaluated intrabar instead of on closes: net +5,822 instead of
>   +16,623. Trailing stops get *wicked out*.
> - **It is not a volatile-stock-only tool.** 29 of 30 tickers improved,
>   across every volatility bucket.
> - **Higher win rate ≠ more money.** The 1R intrabar trail had the *best* win
>   rate in the whole study (48%) and made a third as much as the version with a
>   39% win rate.

**Contents**

- [How the test was run](#-how-the-test-was-run)
- [A. Headline — net P&L by strategy, timeframe and mode](#a-headline--net-pl-by-strategy-timeframe-and-mode)
- [B. Is it only suitable for some stocks?](#b-is-it-only-suitable-for-some-stocks)
- [C. Why "on closes only" is the real lever](#c-why-on-closes-only-is-the-real-lever)
- [D. Why LeBeau's 3 × ATR barely does anything here](#d-why-lebeaus-3--atr-barely-does-anything-here)
- [E. What to actually use](#e-what-to-actually-use)
- [Honest limits](#-honest-limits)

---

## 🔬 How the test was run

| | |
|---|---|
| **Strategies** | Bullish Force Strike · Bounce · Bounce Basic |
| **Timeframes** | Daily (from 2021-01-01) · Weekly (from 2019-01-01) |
| **Universe** | 30 tickers, deliberately mixed: high-beta momentum (NVDA, MSTR, CIFR, WULF, AFRM, MP, NVTS, BEAM, OSCR, STEM), mid (ZS, COHR, ABNB, XYZ, BABA, MSCI, CMG, AVAV, ELV, BKR), low-volatility (KO, MCD, WM, TRV, LOW, DIS, UNH, PPL, SPY, WCN) |
| **Sizing** | $1,000 per entry, fractional shares |
| **Target** | 2.0R (Force Strike) / 2.5R (Bounce), breakeven at +1R, 40-bar time stop |
| **Context filters** | all off — measuring the exit, not the entry screen |
| **Data** | the local permanent candle cache; no network, no quota |
| **Rows produced** | 1,740 (strategy × timeframe × mode × ticker) |

Modes tested: `off`, give-back **1.0R** / **1.0R on close** / **1.5R on close**,
Chandelier **3×ATR** / **2×ATR** / **1.5×ATR on close**, **MA20**, **swing
structure**, **8%**.

> Intraday timeframes were **not** tested — the candle cache only holds a
> handful of intraday tickers, and downloading more costs moomoo quota. Nothing
> here should be assumed to hold on 15m/30m/1h bars.

---

## A. Headline — net P&L by strategy, timeframe and mode

Δ is versus no trailing stop.

### Daily bars

| Strategy | Mode | Trades | Net $ | Win % | Avg R | Δ vs off |
|---|---|---:|---:|---:|---:|---:|
| **Force Strike** | off | 1096 | 4,573 | 32% | 0.11 | — |
| | **1R on close** | 1096 | **5,904** | 40% | 0.14 | **+1,332** |
| | 1.5×ATR on close | 1096 | 5,197 | 35% | 0.12 | +624 |
| | MA20 | 1105 | 4,718 | 43% | 0.11 | +145 |
| | 3×ATR (LeBeau) | 1096 | 4,317 | 32% | 0.11 | −256 |
| | 1R intrabar | 1109 | 3,909 | 49% | 0.10 | −664 |
| **Bounce** | off | 635 | 718 | 21% | −0.05 | — |
| | **1R on close** | 638 | **4,138** | 39% | 0.04 | **+3,420** |
| | 1.5×ATR on close | 643 | 3,498 | 37% | 0.01 | +2,781 |
| | 8% | 642 | 1,974 | 31% | −0.03 | +1,257 |
| | 3×ATR (LeBeau) | 639 | 1,626 | 26% | −0.03 | +908 |
| **Bounce Basic** | off | 1696 | −141 | 21% | −0.03 | — |
| | **1R on close** | 1722 | **6,581** | 38% | 0.05 | **+6,722** |
| | 1.5×ATR on close | 1744 | 3,383 | 35% | 0.01 | +3,524 |
| | 1.5R on close | 1701 | 1,686 | 27% | −0.01 | +1,827 |
| | 8% | 1765 | −2,598 | 32% | −0.03 | **−2,457** |

### Weekly bars

| Strategy | Mode | Trades | Net $ | Win % | Avg R | Δ vs off |
|---|---|---:|---:|---:|---:|---:|
| **Force Strike** | off | 247 | 3,218 | 31% | 0.15 | — |
| | **1R on close** | 247 | **3,630** | 40% | 0.17 | **+412** |
| | 1.5×ATR on close | 248 | 3,613 | 35% | 0.16 | +395 |
| **Bounce** | off | 66 | 1,748 | 33% | 0.30 | — |
| | **1R on close** | 68 | **2,023** | 50% | 0.35 | **+275** |
| | 3×ATR | 67 | 1,532 | 39% | 0.27 | −216 |
| **Bounce Basic** | off | 383 | 2,510 | 27% | 0.10 | — |
| | **1R on close** | 391 | **4,278** | 41% | 0.12 | **+1,767** |
| | 3×ATR | 387 | 1,069 | 30% | 0.08 | −1,441 |

**1R-on-close is best or joint-best in all six combinations.** No other mode
manages that — `3×ATR`, `MA20`, `8%` and `1R intrabar` each *hurt* at least one.

---

## B. Is it only suitable for some stocks?

No. Net Δ per ticker (all three strategies pooled, daily bars, 1R on close):

| Volatility bucket | Tickers | Median Δ | Improved |
|---|---:|---:|---|
| **High (>4% ATR)** | 12 | **+579** | **12 / 12** |
| Mid (2–4%) | 11 | +251 | 10 / 11 |
| Low (<2% ATR) | 7 | +164 | **7 / 7** |

The *size* of the benefit scales with volatility — a volatile stock gives back
more when it reverses, so there is more to protect. But the *direction* is
positive nearly everywhere, including SPY and KO.

Per strategy: improves **25/30** tickers on Force Strike, **24/30** on Bounce,
**27/30** on Bounce Basic.

**Biggest winners:** AFRM +1,226 · CIFR +1,056 · MP +890 · MSTR +875 · NVTS +756

**The one that got worse: NVDA (−337).** Worth knowing, since it's the ticker
you watch most. NVDA trends hard and straight, so cutting a runner costs more
than the whipsaws it saves. On NVDA specifically, **MA20 is the better trail**
(Force Strike 1,134 → 1,219; Bounce 475 → 381 — still down, but least bad).

---

## C. Why "on closes only" is the real lever

Same trail distance, only the trigger rule differs (daily, all strategies
pooled, 3,400+ trades):

| Mode | Net $ | Win % | Avg R | Trail exits |
|---|---:|---:|---:|---:|
| off | 5,150 | 25% | 0.01 | — |
| 1R **intrabar** | 5,822 | **48%** | 0.02 | 1,160 |
| 1R **on close** | **16,623** | 39% | **0.07** | 570 |
| 1.5×ATR **on close** | 12,078 | 35% | 0.05 | 460 |
| 3×ATR intrabar | 5,213 | 28% | 0.01 | 149 |
| 8% | 3,483 | 33% | 0.01 | 427 |

The intrabar version fires **twice as often** (1,160 vs 570 exits) and makes
**a third as much**. Those extra 590 exits are wicks — spikes that touched the
level and closed back on the right side. Requiring a *close* beyond the level
keeps you in.

### Win rate is the wrong scoreboard

`1R intrabar` has the highest win rate in the entire study (48%) and one of the
worst net results. A tight trail converts big winners into small ones: lots of
green trades, no expectancy. **Judge a trail on average R, not win %.**

---

## D. Why LeBeau's 3 × ATR barely does anything here

It fires on just **1–7%** of exits:

| Strategy | 1R on close | 3×ATR | MA20 | Structure |
|---|---:|---:|---:|---:|
| Force Strike | 10% | 1% | 18% | 0% |
| Bounce | 20% | 7% | 27% | 3% |
| Bounce Basic | 19% | 6% | 21% | 2% |

The Chandelier Exit was designed for **open-ended trend following** with no
profit target. These strategies run **1R ≈ 0.83 ATR** and take profit at
2–2.5R, so a 3 ATR trail sits ~3.6R away — the target always triggers first.
It is not broken; it is built for a different job.

**Swing-structure** almost never fires for the opposite reason: a confirmed
pivot needs bars on both sides of it, and most of these trades are over in 1–3
bars. It only becomes useful on weekly bars or long holds.

---

## E. What to actually use

1. **Default: give back 1R, trigger on closes only.** Best or joint-best in all
   six strategy × timeframe combinations.
2. **Leave "start at +1R" on** so it never tightens the strategy's own stop.
3. **Try MA20 on strong trenders** (NVDA is the clear case here) — it holds
   runners better than any fixed give-back.
4. **Skip the percent mode.** It was the only one that made a strategy
   materially *worse* (Bounce Basic daily, −2,457). It cannot adapt.
5. **Ignore the win rate** when comparing modes. Use net and average R.

**Where it's applied (2026-10-13).** The Backtest's **★ Use Measured Best** sets
(1) + (2) in one click, and live paper trades default to it: the order ticket and
🛡 Protect pre-fill an app-managed trail of **1R from +1R, closes only**
(`exit_service.evaluate`: the trail is judged in the session's last 10 minutes,
15:50-16:00 New York, while the initial / breakeven stop still fires intraday).

---

## 🚧 Honest limits

- **This is one 5-year window on 30 US tickers.** It is enough to rank the
  modes; it is not enough to promise the ranking holds next year.
- **Bounce and Bounce Basic remain weak strategies.** The trail lifts Bounce
  Basic from −141 to +6,581 on daily bars, but expectancy is still only
  +0.05R/trade. **The trailing stop fixed the give-back problem; it did not
  create an edge.** Force Strike is the only one with a solid positive
  expectancy in this test (+0.11R → +0.14R).
- **No costs modelled.** No commission, no slippage beyond the gap rules, no
  borrow cost on shorts. At +0.05R/trade, realistic costs would erase Bounce
  Basic entirely.
- **No intraday data.** Do not assume these conclusions transfer to 15m/1h.
- **Context filters were off.** Turning Stochastics/MACD on changes both the
  trade count and which trades the trail ever sees.

Reproduce with `backend/app/services/backtest_service.py` and the Backtest
page, or re-run the sweep script the same way: cached candles, `_simulate_code`
per ticker, no network.
