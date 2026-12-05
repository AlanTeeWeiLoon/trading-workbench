# 📐 Strategy logic — what the app actually does

Plain-English reference for every strategy and exit rule implemented in this
app, written so you can check the code against your own trading document.
Each rule names the file and function that enforces it.

> [!IMPORTANT]
> **Nothing here places real orders.** Strategies feed the **screener**, the
> **Signals** page and the **Backtest** page; orders are hardlocked to the paper
> account regardless.

**Contents**

1. [Bullish Force Strike](#1-bullish-force-strike)
2. [Bounce Strategy](#2-bounce-strategy)
3. [Bounce Basic](#3-bounce-basic-no-trend-filter)
4. [Bounce Aggressive (confirm-close entry)](#4-bounce-aggressive-confirm-close-entry)
5. [Breakout from Base (BFB)](#5-breakout-from-base-bfb)
6. [Candlestick Reversal](#6-candlestick-reversal)
7. [Exits — targets, breakeven, trailing stops](#7-exits)
8. [How the backtest fills and manages a trade](#8-how-the-backtest-fills-and-manages-a-trade)
9. [Vocabulary](#9-vocabulary)
10. [The annotated chart & criteria overlays](#10-the-annotated-chart--criteria-overlays)
11. [Tracking a signal (the Signals page)](#11-tracking-a-signal-the-signals-page)
12. [Thirty Turn (Mentor's EMA30 playbook)](#12-thirty-turn-mentors-ema30-playbook)

---

## 1. Bullish Force Strike

**Idea.** A stock in an uptrend pauses, coils, then makes one sharp push *down*
that takes out the low of the coil — a **bear trap**. The move traps late
sellers; when price snaps back into the coil, they are all wrong at once and
have to buy back. Long only.

`backend/app/services/force_strike_service.py`

### The formation, in order

| # | Rule | Enforced by |
|---|------|-------------|
| 1 | A **mother bar**, then 1+ **inside "baby" bars** — bars whose whole range sits inside the mother's. Total 3–6 bars. | `find_all` |
| 2 | A **strike bar** whose low breaks *below* the mother low — the bear trap. | `find_all` |
| 3 | An **EXE bar** that closes back inside the mother range, in one of three shapes: **PIN** (long lower tail), **ICE CREAM** (opens low, closes near the high), **MARK UP** (a strong bullish body). | `_exe_kind` |

### Context — where the coil is allowed to form

The formation alone is not a trade. At least one of these must hold, or the
signal is marked **not valid**:

- **Tests the 20 / 50 / 100 / 150 / 200 SMA** — the coil sits on a moving
  average that has been acting as support (`MA_COIL_TOL` allows the strike to
  poke slightly through it).
- **Force bottom** — a double bottom: the strike low retests a prior swing low.

### The trade plan

- **Entry** — the EXE bar's close.
- **Stop** — below the strike low. `1R = entry − stop`.
- **Target** — 2R by default.
- **Management** — move the stop to breakeven at +1R; exit before earnings.

---

## 2. Bounce Strategy

**Idea.** In a confirmed trend, price does not run in a straight line — it
pulls back to a moving average, *tests* it, and resumes. You buy the test, not
the breakout. Long **and** short.

`backend/app/services/bounce_service.py`

Every bar is examined as a possible **confirmation** candle; the bar before it
is the **reversal**. A signal must pass all nine gates in order. The **backtest**
(`find_all`) scans the whole history this way; the **live scan and Screening
Funnel** (`detect`) only surface a bounce whose confirmation lands within the last
**`RECENT_BARS` (4)** completed bars, so a stale setup drops off the list. The
live scans also skip any code whose cached candles are out of date (`is_stale` in
`force_strike_service.py`) — if the download quota is spent and a ticker's tail
can't refresh, a weeks-old setup is never surfaced as current.

### ① Confirmed trend — `_stacked`

EMA **18 > 50 > 100 > 200** for a long, or 18 < 50 < 100 < 200 for a short.
This is the only gate Bounce Basic drops.

### ② Confirmation candle shape

- bullish (bearish for a short), **and**
- a **higher low** than the reversal bar (lower high for a short), **and**
- closes back above the reversal candle's **body** — `max(open, close)`.

> **Why body, not high.** A reversal candle at a support test routinely spikes
> intraday and closes well below its own high; demanding the next close clear
> that wick threw away real setups (NVDA 2025-10-22/23). Clearing the body is
> what says buyers took the candle back. Clearing the **high** as well is the
> stronger form and is recorded as the `STRONG_CONFIRM` context rather than
> being required.

### ③ Which EMA is being tested — `_BOUNCE_EMAS`

Tried in order **50 → 100 → 150 → 200 → 18**; the first one that matches wins.
The 18 EMA additionally needs both MACD(18,50,9) **and** MACD(50,100,9) above
zero and bullish (`_ema18_gate`) — a momentum requirement, **switched off in
Bounce Basic**.

> Because the first match wins, a 200 EMA test hidden behind a 50 EMA test
> never surfaces in an all-EMA run. The backtest's **EMA selector** re-tests
> the same candles against only the EMAs you pick, which finds materially more:
> on one NVDA run, all-EMAs reported 4 × 200-EMA trades where a 200-only run
> found 21.

### ④ The reversal candle pierces that EMA — `_pattern`

Four accepted shapes:

| Pattern | Shape |
|---|---|
| **PIN** | body above the EMA, tail ≥60% of the range piercing it |
| **TWO_CANDLE** | body above the EMA, tail below it **and** below the previous bar's low |
| **TRADE_THROUGH** | closes *below* the EMA entirely, reclaimed by the confirmation |
| **RECLAIM** | opens *below* the EMA and closes back above it in one candle |

> `RECLAIM` exists because the other three all assume the body sits cleanly on
> one side. A candle that opens under the line and closes over it — a full
> intrabar reclaim, arguably the strongest bounce shape there is — matched none
> of them and was silently dropped (NVDA 2024-10-02).

> **Near-EMA bounce (opt-in).** All four shapes require the reversal to actually
> **pierce** the EMA. The `include_near` flag (off by default; the Backtest page's
> **Near-EMA bounce** toggle, and its own saved-run row) adds a fifth `NEAR` case:
> the low comes within a small band **just above** the EMA (≤3%, `_NEAR_BAND`)
> **without** touching it, on a bullish candle (`c > o`) that makes a fresh local
> low versus the prior bar. It's the "price dipped toward support and turned before
> reaching it" setup. Measured across a 12-ticker daily A/B it added ~15% more
> trades at the same win rate (Basic/Aggressive +12–13% ROI/ticker; Strict saw no
> benefit) — so it is exposed as a toggle, never folded into the base shapes.
> Because these bounces hug the line they often carry `EMA_CHOP`, so the coil
> filters (`SKIP_CHOP` / `SKIP_ALL_COILS`) will remove many of them.

### ⑤ The confirmation reclaims the EMA

Its close must be back on the trade's side of the line.

### ⑥ Approach direction — `_approached_from_correct_side`

**This is what separates a bounce from a cross.** Walk back from the reversal
to the last bar that closed *decisively* clear of the EMA (outside a ±2%
envelope, up to 20 bars):

- long → it must be **above** (price came *down* to support)
- short → it must be **below** (price came *up* to resistance)

> Candle geometry alone cannot tell a rejection at resistance from a breakdown
> through support — they print the identical shape. Without this gate the
> detector shorted every break *down* through an EMA.
>
> The ±2% envelope matters: an overshoot that dips a bar or two through the
> line is still a test of it.

### ⑦ The trade plan

- **Entry** — a stop order 5¢ beyond the confirmation candle's extreme.
- **Stop** — **SL1**, 5¢ beyond the confirmation candle's other extreme; or
  **SL2**, beyond the *reversal* candle, used when SL1 gives less than 1 ATR of
  risk.
- **Target** — 2.5R by default.

### ⑧ Context — scored, never assumed

Recorded on every signal, **none of them block it** unless you switch that
filter on in the backtest:

`TREND_STACKED` · `STRONG_CONFIRM` · `STOCH_OS` / `STOCH_OB` (Stochastics
5,3,3 oversold/overbought at the reversal) · `MACD_OK` (MACD 50,100,9 onside,
or no adverse cross in 5 bars) · `EMA_TESTED_2X` · `WAVE_TREND` (higher lows /
lower highs intact) · `RISK_1_1p5_ATR` · `EMA_CHOP` (price coiled ON the EMA —
every one of the last 4 bars incl. the confirmation closed within ±2% of it,
i.e. sideways-on-the-line rather than a pullback from clear air; lookback 4 chosen
by sweep — SKIP_CHOP lift +$232 at 4 bars vs +$44 at 5 across the recommended set).

> **Coil / proven-support filters (Bounce Aggressive).** A
> coil (`EMA_CHOP`) on a line that has **not** proven itself as support
> (no `EMA_TESTED_2X`) is thin and whipsaws the stop. `SKIP_CHOP` stands aside on
> that weak subset; `CHOP_BUFFER` instead waits **one bar** and enters only if it
> breaks OUT decisively past the confirmation extreme (a buffer candle). Measured
> across the recommended universe, skipping **all** coils leaves the portfolio
> about flat — coils are net-profitable — while the coil on an *unproven* EMA is
> the loser, so `SKIP_CHOP`/`CHOP_BUFFER` target exactly that subset. Two more
> opt-in filters sit alongside them (also `backtest_service._signals_for`):
> **`SKIP_ALL_COILS`** ("Skip All Coils") drops **every** coil, tested or not —
> portfolio-neutral, but it cleans up the sideways-chop losers on individual names;
> it takes precedence over the two weak-subset filters. **`REQUIRE_TESTED`**
> ("Require Proven Support") is the blunter, stronger cut: it trades **only**
> bounces off an EMA already tested ≥ 2× as support on the trade's side
> (`EMA_TESTED_2X`), which subsumes `SKIP_CHOP` (every unproven-coil trade is
> untested). It is a **portfolio** edge, not a per-stock fix — off by default.

> **`EMA_TESTED_2X` is directional.** It counts *prior tests of the same EMA in
> the ~60 bars before the setup*, but only ones that match the trade's
> direction — for a LONG the EMA must be tested as **support** (`_ema_touch_points`
> with `long=True`), for a SHORT as **resistance**. A bar counts only when (1) its
> range touches the EMA, (2) price **arrived from the correct side** (the same
> `_approached_from_correct_side` gate the live reversal uses — from above for a
> long), and (3) it **closed back on that side** (held the level). So price
> rallying *up* into the EMA from below, or slicing straight *through* it, is not
> counted as a support test for a long — it's the wrong direction. ≥ 2 such
> tests sets the flag.

> These were once a hidden AND — a signal needed Stochastics **and** MACD to be
> "valid", and the Backtest page shipped with "require valid context" on. Real
> setups vanished for reasons that were never shown. They are now three opt-in
> pills so each one's value can be measured instead of assumed.

### ⑨ Execution — see [§8](#8-how-the-backtest-fills-and-manages-a-trade)

---

## 3. Bounce Basic (no trend filter)

The same detector with the two **trend** requirements removed:

- gate ① (the EMA stack) is not enforced;
- gate ③'s 18-EMA double-MACD gate is not enforced.

Everything else is identical — same EMAs, same four patterns, same approach
rule, same stops and target. Expect many more signals of lower average quality.
`TREND_STACKED` is still *recorded* when the stack happened to agree, so the
two variants stay directly comparable.

---

## 4. Bounce Aggressive (confirm-close entry)

`bounce_aggressive` — the **same setup as Bounce Basic** (no trend filter, no
required context), but it **enters at the CLOSE of the confirmation candle**
instead of waiting for a buy-stop above the confirmation high to trigger on a
later bar.

- **Why.** The buy-stop entry often fills a bar (or several) later and higher.
  That pushes both the stop and the target up, so some setups that were winners
  on paper became losers by the time the order filled. Entering on the
  confirmation close takes the trade at the price the setup actually printed.
- **Stop.** Below the **reversal candle's low** (`reversal_low − tick`), the
  setup's swing low — rule ③ guarantees the confirmation's low is the higher of
  the two, so this is the natural protective level. SHORT is the mirror
  (`reversal_high + tick`).
- **Management.** The confirmation candle is complete when we enter, so the
  trade is managed from the **next** bar — no look-ahead (`entry_mode="close"`,
  the same fill model as Force Strike).

Wired in `backend/app/services/backtest_service.py` (`_signals_for`, the
`aggressive` branch), `strategy_defs.py`, and `routers/strategies.py`.

**Backtest finding (20 liquid names, daily, from 2023):** aggressive beats
basic at every matched target on profit factor, ROI and drawdown, with *more*
trades (it captures setups the buy-stop never triggered on). Best all-rounder
was **2.0R target + breakeven + the "Strong confirmation" quality filter**;
requiring STOCH/MACD *hurt* it. All of that is tuned from the existing Backtest
knobs — no code change.

**Extension filters (measured 2026-10-18, off by default).** Two opt-in
`bounce_filters` sit in the same `aggressive` branch: **`SKIP_EXTENDED`** skips an
entry more than `extended_atr` (default 1.5) ATR past the tested EMA, and
**`SKIP_WIDE_STOP`** skips one whose stop is more than 2 ATR away. On 30 large caps
2022–26 (2R + breakeven, risk sizing) neither helps: longs earn **+0.09R** a trade
daily (1,317 trades) and **+0.25R** weekly (322), and the wide-stop skip *cuts* weekly
longs to +0.19R; **shorts lose either way** (−0.04R daily, −0.14R weekly). So both
stay off, and the live tracker only refuses the impossible plan (below).

---

## 5. Breakout from Base (BFB)

`backend/app/services/bfb_service.py` — **long only**, for now. Buy a break
above the flat-top resistance of a long consolidation. "The longer it ranges,
the harder it breaks."

### The base — `_resistance`

- Look back up to `BASE_MAX` (180) bars for swing-high pivots; the highest is
  the **resistance**. It must be tagged **≥ `TOUCH_MIN` (3)** times — pivots
  within `RES_TOL` (3%) of it and `TOUCH_GAP` (2) bars apart.
- A genuine range: the base's closes stay under resistance, its height
  `(R − base_low)/R` ≤ `MAX_RANGE` (40%), and the recent-half lows don't sag
  more than `LOW_TOL` (6%) below the earlier half (same-or-higher lows).
- At least `BASE_MIN` (20) bars from the first touch to the breakout.

### The breakout — `_match_at`

- **Breakout candle**: the body *opens and closes* above resistance, and it is
  the **first** close above the level (a fresh break).
- **Near the 20 EMA**: the breakout close is within `MAX_EXT_ATR` (3) × ATR of
  the 20 EMA — not overextended away from it.

### Context — makes it `valid` (gated by `require_context`)

- **Uptrend**: 20 EMA > 40 EMA, and (50 SMA > 150 SMA **or** price > the 200 SMA
  with the 200 SMA rising over the last 20 bars).
- **Momentum, ≥ 1 of 3**: Force Index(13) > 0, MACD(12,26,9) line above its
  signal, or Parabolic SAR below price. Each firing indicator is recorded.

### The trade plan

- Entry: a **buy-stop** a few cents above the breakout candle's high — it shares
  the Bounce stop-order fill path
  ([§8](#8-how-the-backtest-fills-and-manages-a-trade)).
- Stop: **1.5 ATR below the resistance**; R = entry − stop. Target **2R**, or
  ride the trend and exit when the 20 EMA loses the 40 EMA (approximate in the
  backtest with the EMA / ATR trailing stop).
- The document's S&P-500 / bullish-sector filter is an **operator check** — a
  single-stock price backtest has no index feed, so it is not scored here.

The over-extended-retest variant (wait for a pullback to the level, enter above
the first bullish candle) is documented on the strategy card but not yet
automated.

---

## 6. Candlestick Reversal

`candle_reversal` — trade the classic **reversal candlestick formations** from
the trading notes. A bullish pattern printed after a decline goes **long**; a
bearish pattern after an advance goes **short**. Long **and** short.

**One source of truth.** The detection lives in `backend/app/services/candles.py`
— a pure, EMA-agnostic library over a bar list. The Learn **Candlestick Patterns**
reference, the **screener scan** (`/api/patterns/scan`) and this backtest all call
the *same* functions, so a diagram, a screen and a trade can never disagree about
what a pattern is. The teaching copy + the annotated diagram for each pattern live
beside it in `candle_defs.py`, keyed one-for-one to the detector. Each entry also
records **whether the wicks matter** to its rule (`shadow_role`: key / bonus /
ignored, checked against the detector), surfaced as a highlighted "Tails /
Shadows" callout on the Learn detail page.

### The 20 patterns

| Group | Patterns |
|---|---|
| **Single-candle** | Bullish Pin / Hammer · Hanging Man · Inverted Hammer · Bearish Pin / Shooting Star |
| **Two-candle** | Bullish / Bearish Engulfing · Piercing / Dark-Cloud Cover · Tweezer Bottom / Top · Bullish / Bearish Harami · Bullish / Bearish Counterattack · One White Soldier / One Black Crow |
| **Three-candle** | Morning / Evening Star · Three White Soldiers / Three Black Crows |

> **The four long-tail names collapse to two shapes.** Hammer, Hanging Man,
> Inverted Hammer and Shooting Star are just a long-tail rejection on one side of
> the body; which *name* applies is decided by the tail side **and the trend**. So
> the detector keys them on **(tail side × trend)** — a given candle matches **at
> most one**, never a self-contradicting "bullish and bearish at once".

### The gates — `classify` / `find_all`

1. **Shape** — each pattern has a precise, named-threshold rule (body ≤ 30% of the
   range = "small", a rejection tail ≥ 2× the body, an engulfing body that covers
   the prior body, a star body ≤ 50% of the first candle, "equal" levels within
   0.1% of price, …). Every threshold is a constant, never inline.
2. **Trend context** — `trend_before` reads the 5 bars *before* the formation. A
   bullish reversal needs a **down** read into it, a bearish one an **up** read.
   This gate is **opt-in** (`Require preceding trend` in the backtest), the same
   shape-vs-context split the Bounce detector uses.

### The trade plan

- **Entry** — the **close of the pattern (confirmation) candle**; the candle is
  complete, so there is no look-ahead (`entry_mode="close"`, the Force Strike fill
  model).
- **Stop** — just beyond the formation's extreme: below the lowest low of the
  pattern's candles for a long, above the highest high for a short.
- **Target** — 2R by default; `R = |entry − stop|`.
- **Optional extra exit** — see the **candlestick exit** in [§7](#7-exits).

Wired in `backend/app/services/backtest_service.py` (`_signals_for`, the
`candle_reversal` branch), `strategy_defs.py`, and `routers/strategies.py`. The
backtest exposes a **pattern selector** (trade all, or a chosen subset) and the
**Require preceding trend** toggle.

> **Stability is tested, not asserted.** `backend/tests/test_candles.py` gives
> every pattern a **positive** case, a **near-miss** that sits just outside one
> threshold and must NOT match, and a **wrong-trend** case that must be gated out.
> That is what makes the same logic safe to reuse across the reference, the
> screener and the backtest.

---

## 7. Exits

`backend/app/services/exits.py` — strategy-agnostic, so every strategy gets it.

Baseline exits, always on: **target** at `target_r` × R, **stop** at the
strategy's stop, optional **breakeven** (stop → entry once the trade is +1R),
and a **max-hold** time stop.

### Trailing stop — five modes

| Mode | Level | Use when |
|---|---|---|
| **Give back R** | best price − `N × R` | **the default recommendation** — the strategy already defines R, so the exit stays on the same scale as the entry |
| **ATR (Chandelier)** | best price − `N × ATR(period)` | open-ended trend following; the classic (Chuck LeBeau, 3 × ATR(22)) |
| **Moving average** | an EMA | "stay in while the trend structure holds" |
| **Swing structure** | last swing pivot ± an ATR buffer | long holds where real pivots have time to form |
| **Percent** | best price × (1 ∓ N%) | a baseline; the **only** mode that does not adapt to the stock |

Two controls apply to every mode:

- **Start at +R** — do not trail until the trade is that far in profit.
  Trailing from bar one just tightens the one stop the strategy actually
  reasoned about.
- **Trigger on closes only** — an intrabar spike through the level does not end
  the trade. In testing this flag mattered *more than the trail distance*.

A trail never loosens.

> **"What % should I use for each stock?"** You don't pick one. A fixed 3% is
> suffocating on NVDA and meaningless on KO. **ATR is the per-stock
> normaliser** — `k × ATR` self-scales, and the multiple sets the *trend
> horizon* (≈2× short-term, 3× swing, 4–6× position), not the ticker.
>
> But measured on this app's own data, LeBeau's 3 × ATR barely fires: these
> setups run **1R ≈ 0.83 ATR**, so 3 ATR is ~3.6R — wider than the 2.5R target,
> which always triggers first. That is why the R-based mode exists.

See **[TRAILING_STOP_STUDY.md](TRAILING_STOP_STUDY.md)** for the measured
results across 3 strategies × 2 timeframes × 30 tickers.

### Candlestick exit (optional, any strategy)

An **extra** exit layered on top of the baseline, available on **every** strategy
(not just Candlestick Reversal): when an **opposing** reversal candlestick pattern
prints — a bearish pattern against a long, a bullish one against a short — the
trade is closed at that bar's close (`exit_reason=PATTERN`). It is checked **after**
the stop and target, so those keep precedence within the bar, and it uses the same
`services/candles.py` detector as the Candlestick Reversal strategy. Off by
default; the toggle is **Exit on Bearish Pattern** on the Backtest page. It exists
to protect a runner that reached a gain and then reversed back into its stop —
exactly the situation flagged in several saved-trade remarks.

Two controls shape it:

- **Only after +1R** (`candle_exit_after_1r`, default **on**) — the pattern can
  only close a trade once its peak has already reached **+1R**. That targets the
  "gave a 1R winner back" case; a bearish print before the trade has proven itself
  is ignored. Turn it off to exit on the raw pattern whenever it prints.
- **Exit patterns** (`candle_exit_patterns`, empty = every opposing pattern) —
  choose which reversal formations trigger the exit, from a **sliding drawer of
  checkboxes** opened by *Choose patterns…*. The drawer has a **Bearish / Bullish /
  All** direction filter (a long exits on bearish patterns, a short on bullish, so
  it defaults to the trade's opposing side) and a **named-preset library**
  (`candle_exit_presets`): save the current tick-list as e.g. "Top 5 Bearish" or
  "Favorites" and load it back in one click. Both the active set and the presets
  are **shared, backend-persisted** (`/api/settings/…`, the `app_settings` table),
  so they are edited from the Backtest page **and** the Learn → Patterns page and
  always agree.

The trade also records **which** pattern fired (`exit_pattern` / `exit_pattern_name`),
surfaced in its P&L breakdown drawer (with a link to the pattern's Learn page) so a
PATTERN exit says exactly what closed it.

The exit pattern is detected on the **raw shape** (`require_trend=False`): the
trade's own advance into profit is the "prior trend" a topping pattern needs, so
re-checking a 5-bar trend gate at the peak would only suppress valid exits.

#### Which patterns are worth exiting on — the good-exit rate

Not every bearish print is a good reason to bail: some cap a top, others print
mid-run and holding would have reached the target. `POST
/api/strategies/{id}/pattern_exit_quality` (`run_pattern_exit_quality`) measures
this **over the current setup's baseline run** (the same tickers / timeframe /
window / rules, minus the pattern exit). For each trade, once it is past +1R, the
first bar an opposing pattern prints is a **candidate exit**:

- **good** — exiting there (that bar's close, in R) beats the trade's actual
  held-to-end R (price then decayed to breakeven / stop);
- **bad** — holding beat exiting (price ran on to the target).

Per pattern it returns `good` / `bad` / `neutral` counts, a **good-exit rate**
(`good / (good + bad)`) and **avg R saved** (mean `exit R − held R`). The picker
drawer shows each pattern's score so the choice is data-driven, best-first.

When a **target scale-out** already booked part of the position before the
pattern prints, only the *remainder* can exit on it, so `exit R` blends the
booked target R with the pattern-bar close R rather than scoring a full-position
exit — otherwise a pattern printing above a scaled target is over-credited (it
could rate "good" even when turning the exit on lowers the trade's P&L).

**Lifetime vs current-setup.** The score above is measured **only over the setup
you're testing**. Every backtest run *also* folds its signals into a persistent
board — `pattern_exit_stats` (`GET /api/pattern_exit_stats`, `DELETE` to reset) —
keyed by pattern × strategy × timeframe × ticker and deduped by entry date, so
the **Learn** exit-pattern picker shows a **lifetime** good-rate pooled across all
your runs. That is why the Learn number and the Backtest drawer's ↻ Measure
number differ for the same pattern: Learn is lifetime-pooled across every ticker
you've run; the Backtest drawer is just the current setup's baseline.

> **Measured (bounce_aggressive, LONG, 8 mega-caps, daily, 2022→now).** With no
> trail, the pattern exit (default: after +1R, all opposing) lifted win rate
> **30% → 49%** and net **+1,314 → +1,634**; dropping the +1R gate was *worse*
> (over-trims). With a 1.6×ATR trail, restricting to a curated strong set —
> `evening_star`, `bearish_engulfing`, `dark_cloud`, `shooting_star`,
> `three_crows`, `bearish_kicker` — gave the best net (+1,718 vs +1,517 baseline).
> Per-pattern good-exit rates, re-measured after the scale-out fix across the
> saved + recommended-ticker runs: `dark_cloud`, `bearish_pin` / `shooting_star`,
> `tweezer_top` and `bearish_harami` score highest (~60–70%, ≈ +0.2R saved);
> `bearish_belt_hold`, `bearish_engulfing`, `three_outside_down` and
> `bearish_kicker` score net-negative. Tests: `backend/tests/test_candle_exit.py`.

---

## 8. How the backtest fills and manages a trade

`backend/app/services/backtest_service.py`. Deliberately pessimistic where
there is a choice.

**Entry**

- *Force Strike* enters at the EXE bar's close; management starts the next bar.
- *Bounce Aggressive* enters at the **confirmation candle's close** (§4); same
  close-fill path as Force Strike.
- *Candlestick Reversal* enters at the **pattern candle's close** (§6); same
  close-fill path.
- *BFB* places a **buy-stop** above the breakout candle's high — same stop-order
  fill path as Bounce below.
- *Bounce* (and *Bounce Basic*) places a **stop order** beyond the confirmation
  candle. It fills on a later bar that trades through the trigger, **or at that
  bar's open if the bar gapped past it** — a triggered stop is a market order,
  so you pay the gap. The order is cancelled if untriggered after **3 bars**, or
  if price closes through the stop level first.
- A gap of more than **1R** past the trigger is **not** taken: the stop does not
  move with the gap, so filling there silently buys a much larger risk than the
  setup described.

**Management, each bar**

1. **Stop checked before target** — pessimistic when a bar touches both.
2. A stop that gaps through fills at the **open**, not the stop price.
3. Target.
4. **Candlestick exit** (if enabled) — an opposing reversal pattern closes the
   trade at this bar's close, after the stop/target so those keep precedence
   ([§7](#7-exits)).
5. Breakeven at +1R.
6. Trailing stop updated — applied from the **next** bar, never the current one
   (using a bar's own high to set the stop that same bar is then tested against
   would be looking into the future).

**Position rules**

- **One position per stock at a time** — a new signal while a position is open
  is skipped. This is why a valid setup sometimes has no trade: an earlier,
  equally valid one already took the seat.
- Size = `position_size / entry`, fractional shares allowed. Nothing here ever
  places an order, so it stays independent of share price.
- Indicators warm up on extra history before `start_date`, so early signals are
  scored the same way as the live scan.

**Direction (two-sided strategies)**

- The Bounce family fires **long** off support and **short** off resistance. The
  Backtest page shows a **Long / Short / Both** selector for these; long-only
  strategies (Force Strike, BFB) hide it and always trade long. `BOTH` shares one
  position slot, so long and short trades compete — the total is usually *fewer*
  than long-only + short-only run separately.

**Saving a run**

- **Save results** keeps one row per ticker with the full config **and every
  trade** (core fields — no heavy signal object). Each saved trade takes a
  **pin** and a free-text **remark** for later review, editable inline from the
  expandable saved-library row (persisted immediately). Storage is tiny
  (~300 B/trade). See `saved_backtests` in [DATA_STORAGE.md](DATA_STORAGE.md).

---

## 9. Vocabulary

| Term | Meaning |
|---|---|
| **R** | the trade's risk: `abs(entry − stop)`. "+2R" = twice the amount you risked. |
| **ATR** | Average True Range — the stock's typical bar size. The volatility unit. |
| **1R ≈ 0.83 ATR** | measured for these setups: the risk is slightly *smaller* than one day's normal range. |
| **Profit factor (PF)** | gross wins ÷ gross losses. Above 1.0 makes money. |
| **Expectancy (avg R)** | average R per trade. The number that actually matters. |
| **Mother / baby / strike / EXE** | the four bars of a Force Strike formation. |
| **Reversal / confirmation** | the two bars of a Bounce signal. |
| **SL1 / SL2** | stop beyond the confirmation candle / beyond the reversal candle. |

---

## 10. The annotated chart & criteria overlays

Clicking a signal (Signals page, Screener result, or a backtest trade) opens a
candlestick modal (`StrategyChart`). It **scrolls to zoom** and **drags to
pan**, with `− / Fit / +` buttons — the same interaction as the Backtest and
detail charts. The **trade plan** (entry / stop / target lines + the green
reward / red risk wash) is always drawn; everything else is opt-in.

Under the chart is a **Show criteria** chip row — one chip per criterion the
detector actually **met**. Each chip draws that criterion's own markers on the
price panel, all **off by default** so the chart opens clean and you reveal one
thing at a time:

| Strategy | Chips → what they draw |
|---|---|
| **Bounce** | *Uptrend/Downtrend EMA stack* (18/50/100/200) · *Reversal tests the EMA* (dot where the reversal pierces the tested EMA) · *Confirm > reversal high* (the reversal extreme + a marker on the confirmation) · *Higher lows / Lower highs* (①② on the last two swing pivots + a dashed connector, exactly what `_wave_pivot_points` compared) · *EMA tested N×* (a dot at every prior touch, the `EMA_TESTED_2X` evidence) · *1R in 1–1.5 ATR* (the ATR band around the stop) · *Stochastics* / *MACD* (the oscillator sub-panel) |
| **Force Strike** | *Mother coil / action zone* · *Double bottom (1→2)* · *context test* (marks the tested SMA) |
| **BFB** | *Base / resistance* · *N× resistance touches* (a dot on each swing high that tagged the level) · *Uptrend 20/40 EMA* · *MACD momentum* (sub-panel) |

Markers that live back in history (swing pivots, prior EMA touches, resistance
touches) are shipped by the detector as `(date, price)` points
(`BounceMatch.wave_pivots` / `.ema_touches`, `BfbMatch.resistance_touches`). The
chart widens its bar range to include them, opens on the tight formation, and
**auto-zooms out to bring a criterion's markers into frame** the moment you
toggle it on.

**Which R the plan shows.** The detector fills in a *canonical* target — the
strategy doc's default (Bounce 2.5R, Force Strike / BFB 2R) — so a chart opened
from the **Signals** or **Screener** page shows that textbook plan. Opened from
a **backtest trade**, the modal instead draws *that run's* entry / stop / target
using the run's **Target R** (and the trade's actual fill), so the levels match
the backtest setup rather than the default — the plan lines and the "Trade plan"
box both switch, and a muted note calls it out.

The **oscillator sub-panel** (Stochastics 5,3,3 · MACD) appears beneath the
candles when its chip is on. It shares the price chart's visible window, so it
zooms and pans in lockstep. Its values are the *same* series the detector judged
`STOCH_OS` / `MACD_OK` on — the frontend `lib/indicators.ts` math is a 1:1 port
of `bounce_service.py`.

---

## 11. Tracking a signal (the Signals page)

The Signals page follows one setup per row (`trade_chances`) from first sight to
a scored result. Two evaluators feed it, routed by `strategy_id` in
`routers/trade_chances._evaluate`.

### Stages

| Stage | Force Strike (`force_strike_service.evaluate_setup`) | Bounce / Bounce Basic / Bounce Aggressive / BFB (`signal_tracker.evaluate_plan_setup`) |
|---|---|---|
| **WATCHING** | mother + baby coil, no strike yet | no recent signal on the ticker; each verify looks again |
| **ARMED** | the bear-trap strike printed, waiting for the EXE | the signal bar printed; a stop order at the entry waits to fill |
| **TRIGGERED** | the EXE completed the formation (entry = EXE close) | the order filled (Bounce Aggressive fills at the signal close) |
| **FAILED** | the return window closed with no EXE | cancelled: a close beyond the stop, a gap more than 1R past the entry, or no fill within 3 bars; or the anchored signal no longer qualifies |
| **EXPIRED** | still Watching/Armed after 21 daily / 120 weekly days | same |

A row is **anchored** to one formation (`anchor_mother_date`: the Force Strike
mother bar, or the Bounce/BFB signal bar), so new bars never swap it for a
different setup. The Bounce/BFB fill rules are the backtest's
([§8](#8-how-the-backtest-fills-and-manages-a-trade): `_ENTRY_WINDOW`, the gap fill,
`_MAX_GAP_R`), and the target is the strategy's own R off the **actual fill**:
2R Force Strike / BFB, 2.5R for the Bounce family.

A plan whose **target is at or below zero** — a short after a crash, its stop far
above a low entry (CRWV weekly Bounce Aggressive 2026-10-16: target −18.29) — can't
be traded as drawn: `signal_tracker.plan_problem` marks it `unworkable`, the
suggestions skip it, and a tracked row keeps showing with that reason as its first
Signal Summary blocker and no paper-order button.

### Retiring an untraded signal — `_retire_reason`

A TRIGGERED signal you haven't marked Traded leaves the live list on verify:
**Stopped Out** (the stop came first), **Hit Target** (the target came first — the
move is done), or **Expired** (the fill is more than 10 daily / 4 weekly bars old).
"First" is decided bar by bar after the fill; a bar touching both levels counts
as the stop. Restore pins a row (`pinned`) so it stays.

### Scoring — `services/signal_outcome.score`

Every signal that filled is scored the same way whether you traded it, dismissed
it or it retired: **target first = +target R, stop first = −1R, neither within
40 daily / 12 weekly bars = the R at that bar's close** (timeout). Only bars inside
that horizon count, so a signal checked late scores the same as one checked on
time. The result is frozen on the row and archived rows keep being followed
until it is decided. The Signal Record (`GET /trade_chances/record`) counts a
signal once (ticker + strategy + signal bar); win = a positive result.

### Suggestions — `signal_tracker.suggest`

A cache-only sweep of the watchlist tickers for every trackable strategy:
ARMED, or TRIGGERED within 2 bars and unresolved (`FRESH_BARS`, the funnel's
entry window). Force Strike needs a qualifying context. Pairs already tracked,
and signals already in History, are skipped; stale caches are skipped.

### Forming bars — `kline_service.drop_unsettled`

A daily bar synced before its market closed (US 21:15 / HK 08:30 / SG 09:30 UTC)
is a mid-session snapshot. Every signal read drops it — the tracker and
suggestions above, the Indicator Read, and the Strategies funnels / screener scans
(`bounce_service.scan`, `force_strike_service.scan` + `scan_setups`,
`bfb_service.scan`) and the candlestick pattern scan — and the cache refetches it
once it settles. A confirmation candle that hasn't closed isn't a signal (CRWV
and COIN printed Bounce signals mid-session on 2026-10-02 that were gone at the
close). Display charts and the backtest keep the raw tail.

---

## 12. Thirty Turn (Mentor's EMA30 playbook)

`backend/app/services/thirty_turn_service.py` — **long only**. The only strategy
here that wasn't transcribed from a document: its rules are the pattern
**measured on Mentor Academy's 42 disclosed trades** (`services/trader_service.py`
`RULES`, Insight → Mentor). 39 of his entries were in an EMA20 > 50 > 150 stack, 41
had tested EMA30 in the 5 days before, 40 sat 5-50% under the 52-week high, and
the one rule that separated his wins from his losses was the **Turn-Up Day**
(65% wins when met vs 47% when not). The detector fires within ±2 trading days of
29 of his 42 entries (his dates are themselves estimated from story dates).

### The setup — `_match_at` (all four)

1. **Uptrend stack** at the prior close: EMA20 > EMA50 > EMA150.
2. **Tested EMA30**: a low within `TOUCH_TOL` (1%) of — or under — EMA30 in the
   last `TOUCH_BARS` (6) bars, and the signal bar closes back **above** EMA30.
3. **Below the high**: the close is 5-50% under the 252-bar high.
4. **Turn-Up Day**: the signal bar closes above the prior bar's high — and no
   earlier turn-up close above EMA30 in the 6-bar window (**one signal per
   pullback**; a shallow next-day dip would otherwise re-fire it).

### Context — `valid` = a volatile name (gated by `require_context`)

- `VOLATILE` — ATR(14) ≥ 4% of price. The only context that separated his
  outcomes (62% vs 46%), so it is the one promoted to `valid`; measured in the
  backtest +0.44R a trade with it vs +0.26R without.
- Recorded, not required: `NEAR_EMA20` (close 0-6% above EMA20), `MOMENTUM`
  (+10% over 60 bars), `QUIET_VOL` (volume under its 50-bar average).

### The trade plan

- Entry: the **Turn-Up Day close** (he buys intraday on the turn; the close is
  the honest no-look-ahead fill — `entry_mode="close"`).
- Stop: just under the pullback low (lowest low of the 6 bars, −0.5%), kept
  between `STOP_MIN` 3% and `STOP_MAX` 8% under the entry (his stops sat ~5%).
  The 8% cap measured better than 6% or 10%.
- Exit, measured best: **no fixed target** — breakeven at +1R, then the
  [trailing stop](#7-exits) giving back 1R **on closes**. His own way (sell half
  at 2R ≈ his +11% median win, trail the rest) is the scale-out run.

### Measured (2026-10-14)

93 US names with saved history back to 2021, daily, signals 2021-06 → 2026-10,
valid only, $1,000 a trade, one position per stock (scratchpad study, reproduced
by the Backtest page):

| Exit | Trades | Win | Avg R | PF |
|---|---|---|---|---|
| **No target · BE +1R · trail 1R on closes** | 352 | 40% | **+0.33** | 1.65 |
| Half at 2R · trail a close under EMA30 | 342 | 32% | +0.24 | 1.49 |
| Half at 2R · trail 1R on closes | 351 | 33% | +0.21 | 1.42 |
| Full exit at 2R | 351 | 33% | +0.12 | 1.22 |

Both halves pay (2021-23 +0.11R, 2024-26 +0.41R) and 5 of 6 years are positive;
**2022** (−0.48R on 16 trades) is the hole. A SPY-above-200-EMA gate barely moves
it (+0.34R; only 16 trades fell below), because the stock's own stack already
keeps it out of weak tapes. The median trade loses a little (−0.14R) — the edge
is the right tail (best trades 8-10R, average hold 9 bars). The first run
(2026-10-13, 77 names) read +0.44R; adding 16 more names (mostly Mentor's) brought
it down to +0.33R, a reminder that the edge size moves with the universe. On Mentor's own names the
rules make +0.16R a trade (176 trades) — while he won 57% at +17% average: his
timing and theme picks add what the rules can't. Caveat: 93 cached names is a
survivor-leaning universe (names that were opened in the app); re-test on a wider
one before trusting the size of the edge.

### Checked against his own trades — `verify_entry`

Every Mentor trade is run through the detector (Insight → Mentor, the **Checked
Against Thirty Turn** card and a TT badge per trade): **match** (a signal on his
entry day), **near** (within 2 bars — his dates are estimated from story dates),
**early** (the strategy fired 3-6 bars *before* he bought, same pullback) or
**miss** (with the rules his entry day failed, from `rules_at`). As of
2026-10-14: 2 match, 8 near, 19 early, 13 miss — 29 of 42 sit on a Thirty Turn
pullback, and the common case is that he buys a *later* turn-up than the
strategy's first one (his cost averaged +1.3% above the signal's entry on those).

### Tracking — `signal_tracker` (`thirty_turn` in `PLAN_STRATEGIES`)

A close-entry plan: TRIGGERED on the signal bar at its close, stop under the
pullback low, 2R reported as the first target (the measured exit trails past it).
It feeds Suggested Setups, the Signal Summary and the Dashboard Live Setups like
the Bounce family.

### Funnel — `ThirtyTurnFunnel` (`components/strategies/ThirtyTurn.tsx`)

moomoo's server-side screen (`THIRTY_TURN_FILTERS`: price ≥ $3, market cap ≥
$300M, ≥ $10M a day, EMA20 > EMA60 > EMA120, 5-50% under the 52-week high — no
history quota) → the detector over each name's daily bars, 30 at a time, for a
Turn-Up Day in the last `RECENT_BARS` (3) bars. Cached bars only by default;
**Download Missing** spends one history-quota slot per new stock. **Scan My
Watchlists** runs the same scan over your moomoo watchlists.
