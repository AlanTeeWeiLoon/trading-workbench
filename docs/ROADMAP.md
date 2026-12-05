# 🗺️ Roadmap — what was deliberately left for a later phase

**Why this file exists.** A lot of features here were scoped as *"phase 1: just
do this bit"* — a good way to ship, and a good way to forget the rest six weeks
later. Every time something is knowingly cut from a first pass, it lands here.
Nothing in this file is a bug or a missing piece of a broken feature; it is all
**work that was consciously deferred**, with enough context to pick it up cold.

> [!NOTE]
> **Rule:** when a request is scoped with *"phase 1 / first we do this / we can do
> that later / for now"*, the deferred half goes in this file **in the same commit
> as the phase that shipped**. If it isn't written down here, it doesn't exist.
>
> **Status key:** 🔴 not started · 🟡 partly done · ⚪ waiting on the user for something

---

## 🔎 Quick scan

| Deferred item | Feature | Asked | Status |
|---|---|---|---|
| Hosted demo (frontend + mock API on GitHub Pages); a README GIF (screenshots shipped) | Public showcase | 2026-12-05 | 🔴 |
| Demo seed for content pages (sample notes, insights, a saved backtest) | Public showcase | 2026-12-05 | 🔴 |
| Screener: scheduled screens; setup check for un-cached results | Screener | 2026-10-14 | 🔴 |
| Preferences phase 2: more customizable pages (Signals, Insight, Account, Watchlist, phone tabs, defaults) | Preferences | 2026-10-14 | 🔴 |
| Rays, boxes, Fibonacci, free text | Chart drawings | 2026-09-01 | 🔴 |
| Strong magnet (snap from any distance) | Chart drawings | 2026-09-01 | 🔴 |
| Drawings on the backtest chart (popup shipped) | Chart drawings | 2026-09-01 | 🟡 |
| Key Metrics: forward P/E, PEG, projected growth, Altman Z for stocks ValueSource hasn't captured (Debt / EBITDA, EV shipped) | Stock page | 2026-10-16 | 🔴 |
| Flows lens (moomoo capital flow) | Ask / Core Assessment | 2026-10-06 | 🔴 |
| QMI scan of the whole S&P 500 | QMI scanner | 2026-10-07 | 🔴 |
| Adam's 8 stock categories per ticker | QMI scanner | 2026-10-07 | 🔴 |
| Own DCF for names ValueSource doesn't cover | QMI scanner | 2026-10-07 | ⚪ parked (keep ValueSource) |
| Buy Zone into the Signal Summary (once measured) | QMI scanner | 2026-10-08 | ⚪ needs data |
| BFB short side (flat-bottom breakdown) | Strategies | 2026-07-29 | 🔴 |
| Confluence-score tiering for the Bounce family | Bounce strategy | 2026-09-08 | 🔴 |
| Per-timeframe max-hold (the ATR stop floor shipped, measured neutral) | Bounce strategy | 2026-09-08 | 🔴 |
| Dynamic EMA (test the EMA the stock respects) | Bounce strategy | 2026-09-08 | 🔴 |
| Email a note to yourself | Notes sharing | 2026-07-23 | 🟡 transport exists |
| Score Discord + Newsletter sources | Source Accuracy | 2026-09-01 | 🔴 |
| QQQ as a second benchmark | Source Accuracy | 2026-09-01 | 🔴 |
| `collapse_repeats` default | Source Accuracy | 2026-09-01 | ⚪ needs a decision |
| Pattern panel on the Screener page | Candlestick patterns | 2026-08-07 | 🔴 |
| Scan patterns from the Stock / Signals charts | Chart Scan | 2026-08-18 | 🔴 |
| Persist chart-scan snapshots | Chart Scan | 2026-08-18 | 🔴 |
| Real-time / streaming intraday candles | Extended hours | 2026-09-03 | 🔴 |
| Fill the intraday future-bar padding gap | Extended hours | 2026-09-03 | ⚪ user passed |
| Wider default intraday view | Extended hours | 2026-09-03 | ⚪ user passed |
| Distinct overnight-session tint / icon | Extended hours | 2026-09-03 | 🔴 |
| Auto-fetch the ValueSource export (no manual save) | Fair Value | 2026-09-03 | ⚪ manual by choice |
| Create / delete a watchlist group from the app | Watchlist | 2026-09-21 | ⚪ chose app-side |
| Mentor Academy members-only videos (会员/实战) | Video Lessons | 2026-09-23 | 🔴 phase 2 |
| Mirror Auto-scan + scan-quota chip to the Force Strike funnel | Strategies | 2026-09-23 | 🔴 |
| "＋ Track" on BFB results (no BFB results list yet) | Signals | 2026-10-03 | 🔴 |
| Fair value / channel calls: wait for the evidence ledger to reach 30 a side | Signal Summary | 2026-10-06 | 🟡 collecting |
| Optional access token + always-on host | Mobile view | 2026-09-26 | 🔴 phase 3 |
| Cap the auto-opened charts in the Watching band | Alerts | 2026-10-01 | 🟡 |
| ETF expense ratio + top holdings | Stock detail | 2026-10-03 | 🔴 no moomoo source |
| Earnings: company guidance vs consensus | Earnings track record | 2026-10-06 | 🔴 no moomoo source |
| "What's Unusual" box (moomoo unusual chart / options / money notes) | Stock detail | 2026-10-10 | ⚪ awaiting the owner's call |
| Thirty Turn: wider-universe re-test + funnel paging past 200 | Thirty Turn | 2026-10-13 | 🔴 |
| Pattern Screener: re-measure the high-volume bull flag lead as data grows | Pattern Screener | 2026-10-27 | 🟡 promising |
| Pattern Screener: more shapes, weekly bars | Pattern Screener | 2026-10-26 | 🔴 |
| Tools: Growth Projector phase 3 (saved plans, tax / FX, % withdrawals and guardrails) | Tools | 2026-10-28 | ⚪ saved plans need a retention answer |
| Tools: Dividend / DRIP Planner, Fee Impact (8 calculators shipped) | Tools | 2026-10-28 | 🔴 |
| Privacy: change the PIN (fixed at 000000), auto-hide after idle | Privacy | 2026-10-28 | 🔴 |
| A detected pattern on the stock page's main chart (pop-up shipped) | Pattern Screener | 2026-10-26 | 🟡 |
| Automatic weekly database backup | Data & storage | 2026-11-14 | ⚪ on hold (the owner) |
| One shared financial-statements store (Financials chart + QMI) | Data & storage | 2026-11-14 | 🔴 |
| Keep one transcript copy (file / `video_notes` / `lessons`) | Data & storage | 2026-11-14 | 🔴 |
| Smaller TrendFeed images; `candles` as WITHOUT ROWID | Data & storage | 2026-11-14 | 🔴 |
| Backend features with no button left (lesson PDF email, pattern scan, QMI read, pick decode) | Data & storage | 2026-11-14 | ⚪ awaiting the owner's call |

---

## Chart drawings

**Phase 1 shipped 2026-09-01** (`caf44bc`): horizontal price lines — saved per
ticker, colour, text label, exact-price edit, delete — plus a transient
date-and-price measure box. **Trend lines and per-line solid/dashed/dotted
styles followed the same day.** `chart_drawings` table ·
`frontend/src/components/charts/ChartDrawings.tsx`.

Deferred:

- 🔴 **More shapes** — ray, rectangle, Fibonacci retracement, free text. The
  trend line added the second anchor (`date1`/`date2`/`price2`) that all of
  these need, so they reuse the same columns; anything further goes in
  `extra_json` rather than a column per shape.
- ✅ **Alerts on a line.** *Horizontal lines shipped 2026-10-13:* the line
  editor's **🔔 Alert Me When Price Crosses** sets a moomoo ONCE price alert at
  the line (≥ above the last close, ≤ below, note `Line: <label>`), shows
  **Alert On** with Remove once one sits at that price, and moving the line moves
  the alert (`alertAt` / `patchLine` in `Charts.tsx`; the link is the price to
  the cent, so an alert set elsewhere at the same level counts). *Trend lines
  shipped 2026-10-29:* an app-side check in the `alert-watch` loop (every 5 min,
  `services/trendline_alerts.py`) projects the line to today in bar index (saved
  daily bars, then weekdays) and compares the live quote; it fires once on the
  cross, keeps the time and price in the drawing's `extra_json`, and shows in
  Stock Activity as an alert, so What's New and phone push pick it up. Moving an
  armed line re-arms it (`POST/DELETE /api/chart_drawings/{id}/alert`).
- 🟡 **Enable on the backtest chart.** *The pop-up chart has them (2026-10-16,
  `StockChartModal` passes `drawingsCode`), and a source's level chip refreshes
  every open chart of that ticker (`lib/chartEvents.ts`).* The backtest chart is
  still off: one prop (`drawingsCode`); lines are stored per ticker, so they
  would appear there with no data changes.
- 🔴 **Strong magnet.** Only the *weak* magnet is built: a point snaps to an
  OHLC value within 12px and is otherwise placed freely, which is what keeps
  manual placement possible. TradingView also offers a **strong** magnet that
  snaps from any distance — the same `snapPoint()` with the radius check
  dropped, so it is a toggle-state change rather than new logic.
- 🔴 **Snap to indicator values** (an MA line, a Bollinger band) as well as OHLC,
  which the platforms also offer.
- 🔴 **Per-timeframe visibility.** Right now a line shows on every timeframe,
  which is the right default (and TradingView's). An opt-out per line is the
  refinement.

## Bounce strategy — enhancements (from the 12-ticker study, 2026-09-08)

**Why this is here.** A validated 72-run comparison (12 tickers × the 3 Bounce
variants × Daily & Weekly, fixed exits: 2R / 50% scale-out / breakeven +1R /
40-bar hold / no trail / $50 risk on $1,000) surfaced two facts worth acting on
later — saved for review, nothing shipped yet. Results file was written to the
user's Desktop (`bounce_backtest_comparison.html` / `.csv`).

**The two findings that motivate the list:**
1. **The Strict trend filter (the rigid `EMA18>50>100>200` stack) *underperforms*
   on Daily** — 30% win, only 5/12 tickers profitable, +0.10 avg R, vs Basic/Aggr
   at ~35% win, 9-10/12 profitable, ~+37% avg ROI. The binary lagging stack cuts
   trades without improving quality.
2. **Weekly ≫ Daily for every variant** — ~52% win and 12/12 profitable on Weekly.
   Aggr ≥ Basic ≥ Strict throughout.

Each item below should ship as an **opt-in, measurable filter** (the same pattern
as the existing `STOCH` / `MACD` / `SKIP_CHOP` / `REQUIRE_TESTED` bounce filters
in `backtest_service._signals_for`), so its lift is A/B-testable one at a time and
recorded on the measured win-rate board. The context flags most of these need are
already produced in `bounce_service._match_at` (`m.contexts`).

Differentiation:

- 🔴 **Confluence-score tiering.** Replace the current "variants differ only by
  (trend-filter on/off, entry timing)" design with ONE detector + a confluence
  score over the existing contexts (`TREND_STACKED`, `STRONG_CONFIRM`, `STOCH_OS`,
  `MACD_OK`, `EMA_TESTED_2X`, `WAVE_TREND`, plus the new gates below). Variants
  become a clean frequency↔conviction spectrum: **Aggr** = score ≥ 1, **Basic** =
  ≥ 2, **Strict** = ≥ 4. Each tier's win rate should then climb monotonically —
  far easier to reason about than today's erratic Strict.

Quality (expected-lift order):

**Measured 2026-10-27** (`backtest_service._bounce_gate`, opt-in `bounce_filters`;
96 tickers with 1,400+ daily bars, longs, 2017-06 → 2026-10, 2R / breakeven / 40
bars, every result re-checked on two halves of the tickers and two halves of time):

| Gate | Daily (Aggr) R / trade | Weekly (Aggr) R / trade | Verdict |
|---|---|---|---|
| none | +0.131 (7,266) | +0.256 (1,676) | baseline |
| Volume Confirm | +0.139 (2,223) | **+0.369** (474), win 35 → 41% | ✅ weekly, all 4 halves |
| RS Leader | +0.136 (4,369) | **+0.318** (946) | ✅ weekly, all 4 halves |
| Market Regime | +0.114 (6,583) | +0.266 (1,491) | ✗ hurts daily |
| ADX Trend | +0.090 (3,922) | +0.257 (1,008) | ✗ hurts daily |
| ATR Stop Floor | +0.137 (7,087) | +0.256 (1,642) | neutral |

Basic shows the same picture (Weekly Volume +0.24 → +0.35, RS +0.31). Every gate
cuts trades, so total R falls even where R per trade rises; they stay opt-in.

- ✅ **Market-regime gate** (2026-10-27, `MARKET_REGIME`) — SPY on the trade's side
  of its 200-day EMA (40-week on the weekly). Measured: NOT the win expected — it
  hurts on daily and is mixed on weekly.
- ✅ **Relative-strength gate** (2026-10-27, `RS_LEADER`: beat SPY over 63 bars /
  13 weeks) — measured +0.06R a trade on weekly. Originally: only long stocks outperforming SPY over a
  trailing window (leaders like NVDA/AVGO carried the results). *Partial, discovery
  side only (2026-09-22):* the Bounce funnel's **High Quality** toggle
  (`BOUNCE_HQ_FILTERS` in `Bounce.tsx`) pre-filters candidates by absolute
  momentum (`CHANGE_RATE` 120d ≥10%) + RSI 40–60. Still to do here: an SPY-relative
  (excess-return) gate, measured in the **backtest** (`bounce_service`), not just
  a live screener pre-filter.
- ✅ **Volume confirmation** (2026-10-27, `VOLUME_CONFIRM`: > 1.2× the 20-bar
  average) — the best gate measured: +0.11R a trade on weekly.
- ✅ **Volume Confirm + RS Leader are the Weekly defaults** (2026-10-29, the owner's
  call). Switching the Backtest timeframe to Weekly turns both on
  (`WEEKLY_DEFAULT_FILTERS` in `BacktestPage.tsx`); leaving Weekly turns them off.
  Daily stays all-off. Each still toggles by hand.
- ✅ **Smarter trend filter** (2026-10-27, `ADX_TREND`: ADX(14) > 20) — measured
  worse on daily, neutral on weekly. A 200-EMA-slope variant is untested.
- 🟡 **ATR stop-floor + per-timeframe max-hold** — the floor shipped 2026-10-27
  (`ATR_STOP_FLOOR`, 1×ATR, measured neutral); the per-timeframe hold cap is still
  open. Originally: a min stop distance of k×ATR
  (the AAPL-Strict −48% was tight-stop whipsaws), and a hold cap scaled to the
  timeframe (40 *weeks* is likely too long on Weekly). Partly a tweak to the
  existing stop/exit plumbing; pairs with the trailing stop (`exits.py`).
- 🔴 **Dynamic EMA** — test whichever EMA the stock actually respects rather than
  a fixed one (EMA200 barely triggers on strong trends; EMA50 was the workhorse).

## Strategies — BFB short side

- 🔴 **Breakout from Base is long only, for now** (2026-07-29, the owner chose
  long-first). The mirror is a flat-*bottom* breakdown short.
  `backend/app/services/bfb_service.py`, rules in `STRATEGIES.md §5`.

## Strategies — funnel parity

- 🔴 **Mirror Auto-scan + the scan-quota chip to the Force Strike funnel**
  (2026-09-23). Both landed on the **Bounce** Screening Funnel only:
  `startAutoScanBounceFunnel`/`stopAutoScanBounceFunnel` + `HistoryQuotaChip` in
  `Bounce.tsx`, driven by `bounceFunnelStore`. The Force Strike funnel
  (`ForceStrike.tsx` + `lib/funnelStore.ts`) is the mirror and would take the same
  `auto` loop + the shared `GET /api/screener/history_quota` chip.

## Notes sharing

- 🟡 **Phase 2 — email a note to yourself.** Phase 0 + 1 (export to a synced
  folder) shipped and verified 2026-07-23. Since then the **SMTP transport has
  landed anyway** — `services/emailer.py`, written for Learn's "Email PDF to me"
  — so what's left is rendering a note as a multipart message with inline images
  and hanging two endpoints off it. Still needs an SMTP app password in
  `backend/.env` to send. Design in `docs/NOTES_SHARING_PLAN.md`, which was
  corrected on 2026-09-01 so it no longer tells you to write a second mailer.

## Insight — Mentor Academy (Instagram trades)

**Shipped 2026-10-09** (`trader_trades`, `services/trader_service.py`, `routers/trader.py`,
`insight.py trader import`, `components/insight/TraderPanel.tsx`): 42 trades from 148 stories
(2025-06-03 → 2026-09-25), 9 measured entry rules, win rate 58% (21 / 15 of 36 known outcomes),
avg win +16.6% vs avg loss -4.8%. Each rule also shows its win rate when met vs not — only Turn-Up
Day separates (70% vs 44%); the EMA30 test is met by 41 / 42, so it's the setup, not an edge.

- ✅ **2025 back-fill** (2026-10-09): 93 stories, Jun-Dec 2025, 28 more trades. Two 2025 positions
  stayed blurred to the end (300 @ 227.85 from 2025-08-08; 500 @ 167.59 from 2025-11-11) and aren't
  logged. More history (before June 2025) would firm up the per-rule win rates further.
- ⚪ **Dividend-adjusted bars.** The candles are QFQ, his cost is raw; `measure` clamps the cost onto
  the entry bar's range (STNE 13.50 raw ≈ 11.2 adjusted). A raw-price series would remove the clamp.
- ✅ **Decode a blurred pick** (2026-10-09): Blurred Picks on the Mentor tab (`trader_pending`,
  `services/trader_decode.py`): one moomoo screen (price band, uptrend EMA20>60>120, 3-55% under the
  52w high, 5-day range 6%+), candidates scored on his pattern, Most Likely + Suggested Setup, and the
  decoder's #1 / top-3 hit rate once he reveals.
- ✅ **Story updates + odds** (2026-10-13): **📸 Story Update** takes any later holdings story;
  Claude reads it (`trader_story.read_story`, headless `claude -p`, no tools), each row is matched to
  a pick by shares + cost (`trader_story_obs`), and every candidate's odds are re-scored against
  each story's price (`trader_story.evidence`: decoder-score prior × bar-holds-the-price likelihood,
  with an "another stock" share so it never claims 100% until a story shows the name). The top 8
  candidates' bars are downloaded on each update, which also settles **Traded At His Cost**.
  Open: the visible name fragment (e.g. "…on…") is stored in the note but not scored.
- ✅ **Decoder: his sector** (2026-11-03): `trader_decode._sector_boost` gives a candidate +10
  (His Sector check) when its moomoo industry plates fall in a sector his recent Journal posts
  call strong (`trader_journal.hot_sectors`, 45 days, a post up to 7 days after the pick counts).
  Still open: the hot *themes* (nuclear, space, quantum) only count when he names them in a post;
  the decoder doesn't yet infer them from the names he already holds.
- ✅ **Timed stories weigh closeness** (2026-11-10, `story_clock.check`, `trader_story._timed_lr`):
  the 1,000 @ 41.58 pick sat at 0.5% after six screenshots because a timed story was pass / fail
  to the cent, and our minute feed is a few cents from his screen after hours (odd-lot prints, a
  different final). A timed check is now a likelihood ratio against an unrelated stock: exact in a
  tight clock is worth up to 25 : 1, 2-9 cents off still supports the name (≈ chip), a loose clock
  counts for less. Also fixed: the first screenshot counted twice, the clock kept the earliest
  minutes instead of the latest, a weekend post now also checks the final prices, and minute bars
  keep downloading for a name whose only misses were timed. Result: TEVA 99.9% (3 exact, 3 near).
  (1) ✅ **Name tail scored** (2026-11-12, `services/trader_namehint.py`): the letters the mosaic
  leaves before the "..." cut-off must END ~12-30 characters into a candidate's moomoo name
  (issuer-first for ETFs, l = I, no "Usd" tag); the ratio comes from how rare that is among all
  ~13.5k listed names ("sd..." 1.1% → 20 : 1, a lone "l..." 74% → 1.2 : 1). A refresh also
  sweeps every listed stock / ETF with the letters near his cost into the pool (snapshots; bars
  for ≤4). A later story's longer hint replaces the first. Replays: TEVA with "l I..." = 91%
  after story 1 (was 0.5% after 6). The 300 @ 121.30 "sd..." pick → BIB (2× biotech ETF) 88%
  after 1 story. Still open: (2) The story chip shows the
  clock's own minute (`clock.at`), which can differ from the minute the leader matched at.
- ✅ **Mentor's Journal** (2026-11-03, `services/trader_journal.py`, `insight/MentorJournal.tsx`):
  every upload is labelled holdings / trade review / monthly recap / market view by the reader,
  and a post's summary, reasoning, tickers, outcome, return, sectors and watch list are pulled
  from its caption. Posts stay out of the Story Log grid and the pick matching; two screenshots
  of one post merge by caption (`caption_key`); a post with no visible age gets no date instead
  of the upload day. Trade reviews show as His Reflection on the trade, recaps as a return trend.
  **Holding Through Earnings** splits his closed trades by whether a report fell inside the hold
  (report dates from moomoo on a Check button): 2026-11-03, 2 of 7 held through a report won (29%)
  vs 22 of 36 that weren't (61%). Kept forever, like the Story Log.
- 🔴 **Journal follow-ups.** The realized-profit line in his captions (e.g. 177,834 → 163,176)
  implies an exit and its price; reading that change into the exit watch would have caught the
  NOW sale the Story Log missed (`trader_watch.apply_story`). Re-measure the earnings habit as
  trades grow (only 6 held through a report so far).
- ✅ **Source Accuracy** (2026-10-09): every trade is a long call (`source_calls`, video_id
  `trader:<id>`, dated the entry day) on the same 0.5×ATR barrier as the video sources. Not in the
  cross-source consensus — a disclosed position, mostly blurred when it's opened, isn't a published call.
- ✅ **Story Log** (2026-10-22): every uploaded story is kept with its screenshot (`trader_stories`,
  `services/trader_storylog.py`, data/trader_stories/<id>/), blurred or not, and his moves are derived
  by comparing each story with the one before (Opened / Added / Trimmed / Gone, with the P/L % shown),
  plus habit tiles and a Holding Now list on the Mentor tab (`components/insight/StoryLog.tsx`). The 6
  saved 2026-10-08 → 10-15 stories were back-filled. Kept forever.
- 🔴 **Story Log phase 2 — learn his behaviour.** Once enough stories pile up: holding period per
  position (`build()` already returns a per-position `timeline`), the P/L % at each trim / exit vs his
  stated rules (first target, 5% stop, EMA30 防线), and turning an Opened / Gone move into a Trade Log
  entry / exit automatically (`trader_trades` is still logged by hand). Back-filling the 148 older
  iCloud stories would seed it at once (one Claude read each). Also: his stories usually crop to 3-4
  rows, so Gone (needs a 5+ row screen, `trader_watch.FULL_SCREEN`) rarely fires; a smarter "is this
  his whole list?" test (e.g. VOO, his last row, visible) would let it count.
- ⚪ **Second-account trades** (the small panel under his main holdings, e.g. the 2026-01-09 buy at
  45.50 that was never revealed) are not logged.

## Insight — TrendFeed (Threads)

**Shipped 2026-10-08** (`services/social_service.py`, `scripts/threads_fetch.mjs`,
`insight.py social fetch|pending|classify`, `components/insight/SocialPanel.tsx`).

- ✅ **Back-fill via HAR** (2026-10-08): The owner scrolls the profile in his own
  logged-in browser with DevTools open, saves "all as HAR with content", and
  `insight.py social import-har <file.har>` imports every post in it (the first
  run brought 301 posts, 2026-09-18 → 10-07; a second filled 2026-09-05 → 09-18,
  so the tab holds every day from 2026-09-05). The HAR also holds his session
  cookies — delete it after importing. No automated login, ever.
- **History older than ~1 day (automatic).** Logged out, Threads shows only
  the newest ~15 posts (then a login wall), and automating a logged-in session
  would break Threads' terms and risk the account — so the daily fetch never
  back-fills; a HAR import (above) is the only way, and it's done.
- ✅ **A second fetch per day** (2026-10-29). The backend re-reads the profile
  whenever the last read is 6 h old (`main._background_social_fetch`, checked
  every 30 min; `social_service.fetch_due` / `mark_fetched`, a stamp file under
  `data/social/<source>/` so reloads don't reset the clock). /daily's fetch
  resets the same clock; a HAR import doesn't. Classifying stays in /daily.
- 🔴 **Video posts.** Only the thumbnail and caption are read (no transcript).

## Source Accuracy

**Shipped 2026-09-01.** The badge on the Insight panels — listed as a
follow-up in the original plan — is done. Still deliberately out of scope:

- 🔴 **Discord and Newsletter as scored sources.** Discord has no stance field
  at all; the Newsletter's stance is free text with ~45 spellings. The `source`
  column is generic, so this is a harvester change, not a redesign.
- ✅ **Verifying the stated levels** (2026-10-27, `services/source_levels.py`): the
  level card is snapshotted onto `source_calls.levels_json` and played as a trade
  (entry resting 21 sessions, else the next open; their stop; their target or 2R;
  60 sessions) against same-geometry random days, in `level_json`. Free text is
  read as the first number within 30% of the price, so "5日均线" is Bad Levels.
  Only calls whose notes still existed (~the last month) got levels, so the
  sample starts small and grows with every video.
- 🔴 **QQQ as an alternative benchmark** for tech-heavy calls. SPY only today.
- ⚪ **`collapse_repeats` default.** It defaults to OFF (every mention listed, as
  originally asked). I offered to flip the default or show both numbers side by
  side; **the question is still unanswered.**

## Preferences

Phase 1 shipped 2026-10-14 (`components/pages/PreferencesPage.tsx`, `#/preferences`):
Appearance (text size, gradients, animations, hints, currency), Navigation (sidebar mode, hide
menu items), Dashboard widgets, Stock Page layout (`lib/stockLayout.ts`), Charts, Screener and
Daily Review categories — each with a live preview. Identified for phase 2 (each a section on the
same page, same pattern: a hook the page reads + a preview):

- 🔴 **Signals page layout** — order / hide its sections (Setups, Signal Record, Read Evidence,
  Tracked Setups) like the stock page (`SignalsPage.tsx`).
- 🔴 **Insight tabs** — reorder or hide sources (Discord, Nova/YouTube, Meridian, TrendFeed, Mentor,
  Newsletter) and pick the tab it opens on (`InsightPage.tsx`, `InsightTab`).
- 🔴 **Account page panels** — order / hide the equity curve, monthly P&L, positions, history.
- 🔴 **Watchlist** — default view, sort and visible columns (it has `ColumnsToggle` per table today).
- 🔴 **Phone tab bar** — choose which 4 pages sit in the bottom bar (`MobileTabBar.tsx`).
- 🔴 **Defaults** — the account a session opens on (Paper / Real), the stock chart's default
  timeframe and range, the Learn shelf order.
- 🟡 **Sync look-and-feel across devices** — deliberately per device today (a phone and a monitor
  want different text sizes); an opt-in "same everywhere" would move `ui.*` to a backend setting.

## Themes & Concepts (2026-10-15)

Phase 1 shipped 2026-10-15 (`backend/app/services/themes_service.py`,
`routers/themes.py`, `pages/ThemesPage.tsx`): moomoo's ~40 plate tags per stock
sorted into **themes** / **portfolios & lists** / hidden broker clutter, names
tidied, near-duplicates merged; stock-page chips ranked most specific first
(fewest members, dated fads last), top 6 + "+N more"; `#/themes` index +
`#/themes/{plate}` member board (live price, cap, P/E, 52-week, YTD + Fair Value
where covered, "You Hold"); header search finds themes; Screener universe
`theme:<plate>`. Member counts fill in the background (paced 3.2 s — moomoo
allows ~10 plate reads / 30 s). Still open:

Phase 2 shipped 2026-10-15 (`services/theme_why_service.py`,
`stock/ThemeInsight.tsx`): clicking a chip opens a card — **why the stock is in
the theme** (one headless-Claude run per stock explains every theme from the
company's description + revenue segments, with a core / partial / loose
relevance that now leads the chip order; `theme_explanations` table, 20
stocks/day cap, on demand) and **latest headlines** (`get_search_news("<sym>
<theme>")`, flagged when the headline names the stock — `related_securities`
comes back empty).

Phase 3 shipped 2026-10-15: **Theme Momentum** Dashboard widget (hottest /
coldest, today or this week — moomoo's concept heat map is today-only, so the
week compares against levels saved in `theme_daily`), the theme page's **About**
(moomoo's description) + This Week + today's rank, **Exposure by Theme** on the
Account page (holdings' value per theme; uncached holdings read in the
background) and **Peers** (most shared themes) on the stock panel.

- ⚪ **Ranking** before a stock is explained is a heuristic (size + a `_DATED`
  fad list); after, the AI relevance leads.
- ⚪ **`theme_daily` retention** — one row per theme per day, never pruned yet;
  1 year was proposed (the widget only needs a week) but not confirmed. Add a
  `Module` in `cleanup_service.MODULES` once decided.

---

## Rankings (phase 1 shipped 2026-11-17)

`#/rankings` (Research, under Screener): 12 leaderboards built only from saved
data (`services/rankings.py`, `GET /api/rankings`). The earnings boards read
`market_earnings`, harvested from the full-market earnings-calendar days in
`api_cache` (~4,200 stocks); **Fill History** (`POST /api/rankings/backfill`)
fetches the 160 older weeks once, one paced calendar call per week.

Phase 2 shipped 2026-11-17:
- ✅ **Measured boards.** `rankings.measure` rebuilds each board monthly from
  what was known that day (Jul 2024 → Aug 2026, ~450 stocks with saved prices),
  holds the top 20 for 63 sessions and scores them vs the median / average
  stock; block bootstrap over dates. Edge = 55%+ beat the median and range
  above 0. First result: **no board has an edge**; both downtrend boards
  lagged by ~10% / 3 months (beat 35-39%), Earnings Accelerating lagged too
  (the published edge did not show here). Re-runs weekly + after Fill History.
- ✅ Share classes folded (`SECOND_CLASS`, GOOGL kept), Biggest EPS Surprise
  board, Compare Top 5.

Still open:
- 🟡 **Longer test window.** Earnings history starts May 2023, so only 25
  monthly dates; the fair-value board needs more weekly ValueSource history.
- 🟡 **Price coverage.** Downtrend / 1-year / near-high boards only see stocks
  with fresh saved candles (~230 of 774 on 2026-11-17). Candle quota is 300
  stocks / 30 days, so widen only through cache-only syncs that already run.
- ⚪ More boards: margin expansion
  (needs `financial_snapshots` for more stocks), dividend growers, most-held
  by the Insight sources, estimate revisions (`earnings_estimates`).
- ✅ Send to Watchlist (a star per stock + Send Top 3/5/10 to one list) and the
  left/right redesign (board picker, animated rule diagrams, beat-rate ring) - 2026-11-17.

## Screener

Phase 1 shipped 2026-10-14: 21 one-click **Quick Screens** in 5 categories
(`backend/app/screener_quick.py`, `GET /api/screener/quick`, each verified to
return matches against live moomoo), the **Chart pattern** family (moomoo's
`PatternFilter`: MA/EMA alignment, MACD/KDJ/RSI crosses + divergences,
Bollinger breaks), **Sort By** (one field, moomoo's limit), Load more paging,
price / change / market cap on every row, OTC hidden by default, Copy Tickers,
Export CSV. Still open:

Phase 2 shipped 2026-10-14 (`backend/app/services/screener_plus.py`):

- ✅ **Fair-value column** — every result carries `fair_value` / `fair_discount`
  (vs live price) joined from the ValueSource table; **Under Fair Value** quick
  screen runs on the `fair_value` universe (the ~500 S&P names, priced live by
  snapshot; only price / cap / change + extra conditions apply there).
- ✅ **Setup check of the results** — `POST /api/screener/setups`: Thirty Turn +
  Bounce `detect()` on SAVED daily candles only; codes with no cache are
  reported (`no_data`), never downloaded.
- ✅ **Dividend screens** — not `DividendRankFilter`: the market snapshot carries
  `dividend_ratio_ttm` / `dividend_ttm` / `dividend_lfy` (REITs:
  `trust_dividend_yield`), so the new `extra` filter family runs after the scan
  on the top 1,000 candidates. 4 screens in a Dividends category. OTC codes are
  skipped before the snapshot (each one forced a chunk bisect: 65 s → ~20 s).

Still open:

- 🔴 **Setup check for un-cached results** — most screen results (e.g. 90 of 143
  Under Fair Value names) have no saved candles, so the check covers only names
  already cached. Option: a "download & check" for the rest, gated on the
  history quota (`/screener/history_quota`), N names at a time.
- 🔴 **Scheduled screens** — run a saved screen daily and put new matches in
  Daily Review.
- 🔴 **Dividend history / payout ratio** — only TTM vs last-FY growth today;
  a multi-year raise streak ("Dividend Kings") needs per-stock dividend history.
- 🔴 **Candlestick panel** — `/api/patterns/scan` (see below).

### Pattern Screener (phase 1 shipped 2026-10-26)

Screener → **Chart Patterns** mode (`components/screener/PatternScreener.tsx`):
classic multi-week shapes on SAVED daily bars, scanned in seconds with no moomoo
quota. `services/chart_patterns.py` (zigzag swings + one detector per shape,
Bulkowski-style rules: prior trend, troughs within 6%, confirmation close,
measured-move target), `services/pattern_screen.py` + `POST /api/screener/patterns`
(universe = every ticker with fresh saved bars, or a watchlist / the current
screen's results; `fetch` downloads up to 40 missing, always keeping 20 quota
slots). Phase 1 patterns: Double Bottom / Top, Ascending / Descending Triangle,
Bull / Bear Flag, each Forming or Breakout (≤5 sessions, failed breakouts
dropped). Tests: `tests/test_chart_patterns.py` (each shape built bar by bar
plus the near misses).

- 🔴 **More shapes** — Head & Shoulders and its inverse, Cup & Handle,
  symmetrical triangle, rising / falling wedge, channels, triple top / bottom.
  Each is one more `_detector` in `chart_patterns.py` + a diagram entry in
  `PatternScreener.tsx` `PATTERNS` + bar-by-bar tests.
- ✅ **Measured hit rate per pattern** (2026-10-26) — `services/pattern_stats.py`
  walks every saved chart (≥300 bars) bar by bar, takes each breakout on its
  first day, follows it 120 bars (target / stop / expired, stop checked first)
  and draws 5 random days of the same ticker with the SAME target / stop
  distances as the baseline. `GET/POST /api/screener/patterns/stats`, kept in
  `app_settings.pattern_stats`; shown on the picker cards, the Measured Track
  Record panel and the pop-up's Why This Target?. **Finding:** 7,865 breakouts,
  every phase-1 shape within ±1.5 points of its baseline (Double Bottom 63.1%
  vs 62.6%, Bull Flag 31.7% vs 32.8%); the quality score and trading with the
  200-day trend don't separate winners either. The geometry sets the odds.
- ✅ **Find an edge before adding more** (2026-10-27, `services/pattern_edge.py`):
  8 slices (breakout volume, close strength, market side, combined) × 3 entries
  (close, 1.5×ATR stop, retest limit), scored in R against same-geometry random
  days, each verdict re-checked on both halves of the tickers and of time. On
  22,204 trades no long slice is a proven edge; the high-volume bull flag
  (breakout close) is the best lead (42.4% vs 37.4% target-first, +0.53R vs
  +0.41R); bear-side tight stops "lose less" than random. Result cards show the
  Vol / Close / Market chips and any verdict, and Quick Trade uses its entry.
- 🟡 **Re-measure the lead** as saved history grows; promote a slice to a filter
  only once it is an `edge` (every half agrees).
- 🔴 **Weekly timeframe** — the same detectors on weekly bars (resampled from the
  daily cache) for longer bases.
- ✅ **Breakout alerts** (2026-10-27) — 🔔 Alert on a Forming card sets a moomoo
  price alert at the breakout level (`screener/BreakoutAlertButton.tsx`), and
  `screener/PatternBreakoutWatcher.tsx` pushes a daily `patterns` Daily Review task
  when a watchlist / held name breaks out (deep link `#/screener/patterns/{code}`).
- 🟡 **Pattern on the stock chart** — the pop-up draws it (2026-10-26:
  `charts/PatternOverlay.tsx` `PatternLayer` via StockPriceChart's `pattern`
  prop: shape, neckline, measured-move arrows, projected target zone, stop).
  Still open: the stock page's own chart, which would need the page to run
  `chart_patterns.detect` for its ticker and pass the match in.

### Quick Trade (shipped 2026-10-27)

⚡ Quick Trade on every full chart (`Charts.tsx` `quickReq`, `orders/QuickTradeButton.tsx`)
and the strategy pop-up (`strategies/ForceStrike.tsx` `ChartBody`) opens the paper ticket
as a non-blocking `ui/FloatingPanel` (no backdrop, draggable, foldable, phone bottom
sheet). Levels come from the Position tool, then a picked signal, then the caller's
`tradeDefault` (a pattern, a video's levels, the stock page's 1.5×ATR stop). The ticket
publishes its entry / stop / target (`lib/orderTicket` `setTicketDraft`), the chart draws
them and a dragged line nudges the ticket back; an open Modal steps aside on wide screens.

- ✅ **Touch drag of the ticket's lines** (2026-10-27) — a finger on a line drags it
  (16px grab band, capture-phase `touchstart` ahead of pan / pinch).
- ✅ **Draggable lines on the strategy chart** (2026-10-27) — `charts/ticketLines.ts`
  `useTicketLines` (mouse + touch) drawn by `StrategyChart.tsx`.
- ✅ **More pop-ups with a setup** (2026-10-27) — Source Accuracy and the Consensus board
  pass the call's / the sources' majority direction; any ticket without a plan takes a
  1.5×ATR stop from the chart's own bars.

## Candlestick patterns

Phase 1 (detector library + API + backtest) and phase 2 (the Learn resource
library) both shipped in 2026-08.

- 🔴 **Screener panel.** `/api/patterns/scan` exists and works; there is no
  dedicated panel on the Screener page calling it.
- ✅ **Saved `candle_reversal` backtests keep their pattern selection** —
  shipped 2026-10-07: `saved_backtests.candle_patterns` / `candle_require_trend`,
  part of the setup identity (a different pick saves as its own row) and
  replayed by Re-test.

## Chart Scan

Phase 1 shipped 2026-08-18.

- 🔴 Enable **🔎 Scan patterns** on the Stock page and Signals charts — Backtest
  only today.
- 🔴 Persist snapshots (a gallery). Deliberately sessionStorage-only for now,
  which is also why it needs no retention policy.
- 🔴 Capture the live **zoom** view rather than the whole visible window.
- 🔴 CV robustness for non-green/red themes and heavy indicator overlays
  (best-effort today).

## Chart indicators

Phase 1 shipped 2026-08-26 (Volume, MACD, RSI, Stochastic, Bollinger).

- ✅ **Configurable periods** (2026-10-14): the stock chart's SMAs and EMAs are
  the user's own (up to 6 each, ⚙ beside each family) and so are the indicator
  parameters (⚙ on the Indicators row) — `app_settings` `chart_smas` /
  `chart_emas` / `chart_indicators`, `lib/emaPrefs.ts`. The strategy charts and
  detectors keep their fixed settings by design.
- 🔴 More indicators, and applying the indicator stack to `StrategyChart`.

*Not asked for yet — listed so a "can I change the RSI period?" question has an
answer.*

## Extended hours

**Phase 1 shipped 2026-09-03.** The stock-page intraday chart has an **Extended
Hours** toggle (off by default): US pre-market, after-hours **and** the overnight
session (moomoo `Session.ALL`), cached in a separate `…_ETH` period so it never
touches the detectors/backtests. The extended regions are shaded (pre = blue,
after = purple) with a muted ☀/☾ glyph, intraday times show in the viewer's local
timezone, and a pre/after-hours price badge sits by the last price. Intraday bars
refresh ~5 min. `moomoo_client.history_kline` · `kline_service` · `Charts.tsx` ·
`ui/ExtendedHours.tsx`.

Deferred:

- 🔴 **Real-time / streaming candles ("level 2").** Today the chart *polls*
  (~5 min intraday) — it is not tick-by-tick like moomoo, so the currently-forming
  bar lags. True live data needs moomoo's realtime K-line **subscription**
  (`extended_time` / `session` on `subscribe`), a heavier, quota-bound push path
  than the cached history download. This is the big one flagged when the feature
  was scoped as "level 1 = the snapshot/badge, level 2 = live intraday".
- ⚪ **Fill the empty right-hand padding on intraday.** The stock chart reserves
  ~60 blank "future" bars for drawing room, which on intraday sits as empty space
  moomoo doesn't have (and `futureBars` still projects them on *regular* 9:30–16:00
  hours, wrong once extended is on). **the owner passed on this 2026-09-03**; logged so
  the wrong-hours projection isn't mistaken for a bug.
- ⚪ **Wider default intraday view.** Intraday opens windowed to the most recent
  ~150 bars; moomoo shows a wider span. **the owner passed 2026-09-03** (kept the tight,
  responsive default).
- 🔴 **Distinct overnight-session tint / icon.** The overnight block (20:00–04:00
  ET) is currently shaded by the pre/after classifier, which splits it at midnight
  ET (after ☾ before, pre ☀ after) rather than marking it as its own session.

## Valuation History (2026-11-14)

**Phase 1 shipped 2026-11-14.** The stock page's Valuation History panel
(`components/stock/ValuationHistory.tsx`, full row in the Valuation group) asks
"is it cheap against itself?" with up to six measures on one chart over
1Y / 3Y / 5Y / 10Y: P/E, P/S, P/B from moomoo's own ten-year history
(`get_valuation_detail` with `interval_type=YEAR_10`, sampled weekly, saved with
the panel's Check in `market_extras._valuation` as `by[...].long`; the one-year
fields the bank fair-value lines read are unchanged), P/CF and P/FCF rebuilt
weekly from the saved 40 quarters (`metric_history`, Operating Cash Flow now
read too), and dividend yield from saved prices + dividends
(`compare_service.dividend_yield`, `GET /api/stock/valuation_lines`). One
y-axis, three views: vs Own Median (below 0 = cheaper; yield flipped),
Percentile (0 = cheapest week), Actual (one measure with median, ± 1 SD and
the sector line). Chips are the legend and today's "cheaper than X%" tiles;
"N of M say cheap" summary; a log-scale price pane shares the crosshair.

Deferred:

- ✅ **Phase 2 - Compare on moomoo's numbers** (shipped 2026-11-14): the
  Compare chart's P/E, P/S and a new P/B read moomoo's own ten-year history
  where the stock page's valuation check saved it (`metric_history
  .moomoo_history`, TSLA now 437 like the app, rebuilt was 286); P/E and P/S
  fall back to the statement rebuild, every weekly point dated its Friday so
  the two line up. A "Use moomoo's P/E" button loads the rest (the same
  check, `POST /api/extras/{code}/check?kinds=valuation`); a saved copy from
  before the ten-year history counts as stale (`market_extras._outdated_shape`).
- ✅ **Phase 3 - the business behind it** (shipped 2026-11-14): a Business
  pane under the chart (revenue / EPS growth, gross / operating / net margin,
  ROIC; each quarter's figure steps in when reported) on its own axis and the
  same crosshair, so a falling P/E can be read against slowing growth.
  `GET /api/stock/valuation_lines` `business`, from the saved 40 quarters.

## Compare (2026-11-13)

**Phase 1 shipped 2026-11-13.** `#/compare` (Research): up to 8 tickers with a
fixed colour each, quick groups (Mag 7, AI Chips, Cloud & Software, Big Banks,
Payments, Pharma, Retail, Index ETFs) plus "Top 8 in a Sector" from the S&P 500
fair-value table, and the set kept in the link (`#/compare/AAPL,MSFT`).
Performance rebases weekly closes to one start (1Y / 3Y / 5Y / 10Y / Max, SPY
dashed) with $10,000-became, total, CAGR, worst drop and vs-S&P per year; Fair
Value bars (price vs ValueSource, moat); Key Numbers table (valuation, growth,
profitability, health, dividends, best starred, tap a row for its bar chart).
Prices are the saved candle cache only (`compare_service.prices`,
`GET /api/compare/prices`); a ticker with no history gets a one-tap 10-year load
(the only call that spends history quota). `ComparePage.tsx` · `lib/compare.ts`.

How others do it (what this borrows): TradingView / Yahoo overlay % change
from one start; Koyfin and Stock Rover are comp tables with charts of any
metric; Morningstar puts fair value, moat and star rating side by side;
Simply Wall St's snowflake radar and "P/E vs peers vs industry"; Seeking
Alpha's A-F factor grades per peer; Portfolio Visualizer's growth of $10,000.

Deferred:

- ✅ **Phase 2 - deeper side by side** (shipped 2026-11-13): Chart Check
  (Signal Summary verdict, the six Technical Signals readings, RSI gauge,
  52-week range, live setup), Report Card (ValueSource grades + saved EPS beat
  record), What the Sources Say (30-day mood bar + latest 3 calls), the Price vs
  Growth bubble map and Strength Shape radar, and Compare buttons on the stock
  page (this stock + theme peers, filled from its S&P 500 sector), Watchlist
  (the group shown) and Positions (biggest holdings). All cache-only reads
  (`useCompareExtras`). The lower sections now sit in tabs (Overview /
  Valuation / Chart Check / Quality / Sources), each waiting only for its own
  data.
- ✅ **Metric history on the big chart** (shipped 2026-11-13): a metric picker
  (Price, P/E, P/S, P/FCF, revenue / EPS growth, gross / operating / net / FCF
  margin, ROE, ROIC, current ratio, LT debt / equity) drawing 10 years per
  ticker, with a rail of today's value vs its own 5-year range (Low / Median /
  High). moomoo has 40 quarters of statements + key metrics but no past P/E,
  so valuation ratios are rebuilt weekly from price and the trailing four
  quarters public by then (`services/metric_history.py`,
  `GET /api/compare/metric`, one-time `POST /api/compare/history` per ticker,
  three paced statement calls, saved as financial_snapshots basis 'hist40').
  Y-axis: Fit All (log for a wide ratio) / Linear / Zoom.
- ✅ **Phase 3 - projection and history** (shipped 2026-11-13): Outlook tab
  with a 10-year scenario per ticker (`Projection.tsx`, `lib/compare
  scenario`): base = analysts' 3-5Y EPS growth (revenue when none) fading
  straight to 6% by year 10, exit P/E halfway to its own 5-year median
  (rebuilt P/E, clamped 8-60), plus today's yield; bull = growth x1.25 to the
  higher P/E, bear = growth halved to 15% under the lower; measured past 10Y
  CAGR and the S&P's beside it, labelled a scenario. Industry peers from
  moomoo's industry plate, closest in size, micro-caps dropped
  (`themes_service.industry_peers`, `GET /api/compare/peers`; the stock-page
  button and the picker's "Industry Peers of…"). Saved sets (server setting
  `compare_sets`, phone sees them). The race gains Drawdown and Rolling 1Y
  views and a Dividends switch: total return with each cash dividend
  reinvested at the prior close (`splits.dividends`, read off the same
  get_rehab call, `compare_service.total_return`).
## Fair Value

**Phase 1 shipped 2026-09-03.** the course author's ValueSource fair-value model for the
S&P 500 imported from a weekly export (`insight.py valuation` →
`stock_valuations`, whole-table replace). New `#/valuation` page (market-read
bucket bar, per-sector rollup, cheap-wide-moat idea grid, market-cap treemap,
sortable table), a weekly self-clearing refresh reminder, and cross-ref chips on
the stock page, watchlist, source calls and dashboard. `valuation_service` ·
`routers/valuation.py` · `lib/valuation.ts` · `components/valuation/`.

Deferred:

- ✅ **Historical snapshots / a valuation time series** — shipped 2026-10-04:
  `stock_valuation_history` (one row per stock per import, seeded from the
  2026-09-30 import), `GET /valuation/{code}/history`, and a trend line on the
  stock page's Fair Value block. Trimmed to 2 years by the retention cleanup.
- ✅ **Alert on a stock crossing into undervalued** — shipped 2026-10-07:
  `valuation_service.newly_undervalued` compares the two latest imports,
  `GET /valuation/crossings`, a Daily Review task (category `valuation`, your
  watchlist / position names first via the QMI scan list) and a Newly
  Undervalued band on the Fair Value page. ✅ *Big moves without a crossing
  (2026-10-29):* a second Daily Review reminder (`tasks_service._valuation_move_tasks`,
  `valuation_service.gap_moves`) for YOUR names only: ValueSource revised the
  fair value 10%+, or price vs fair value moved 15%+ (relative, so a +969% →
  +860% premium isn't a big move) within the same rating.
- ⚪ **Auto-fetch the export.** The data is saved by hand from the course author's
  ValueSource site over `data/valuation/valuesource_export.txt` (**the user's
  choice, 2026-09-03** — the weekly reminder + one CLI command is the workflow).
  A scraper would need his site's login and is out of scope.
- ✅ **Valuation cross-ref in more places** — shipped 2026-10-07: the chip is
  also on the stock page's What the Sources Say header and the Insight
  consensus cards (+ the phone's per-ticker sheet).
- ✅ **Treemap sector labels / drill-down** — shipped 2026-11-09: each sector's
  last tile draws its name on top (`ValuationPage.tsx` `SectorLabel`), a 1.5px
  `nodeInset` separates the groups, and clicking a label zooms into the sector.
- ✅ **Single-stock fair values + ValueSource capture** — shipped 2026-10-16:
  `singlestock.txt` → `stock_valuation_singles` (any US stock, newer of lookup
  vs weekly export wins), the `tools/valuesource-capture` browser extension
  (→ `POST /valuation/singles/capture`), HAR fallback, and
  `valuesource_details` (QRANK ranks + sub-ranks, ~100 overview metrics,
  revenue by segment / region; latest per stock) feeding the rebuilt
  Company Scorecard (`components/stock/StockScorecard.tsx`).
- ⚪ **More from the captured ValueSource details** (offered 2026-10-16, the
  user asked to be prompted again later; data already stored in
  `valuesource_details` via `GET /valuation/{code}/quality`):
  - ✅ *Shipped 2026-10-30 as the stock page's **ValueSource Details** panel
    (Valuation & Quality group, `components/stock/OracleDetails.tsx`): the next
    three bullets (ranks + Z / F, business trend, revenue mix per year).*
  - ✅ **Quality ranks shown, not hovered**: the QRANK ranks as badges that expand
    to their sub-ranks (ROE / ROIC / margins, revenue / operating income / cash
    flow…), with Altman Z (bankruptcy risk) and Piotroski F (0–9) beside them.
    Today the Company Scorecard folds them into one level per row and the
    detail lives only in each row's hover.
  - ✅ **Is the business getting better?** Margins and returns TTM next to their
    5-year average with ▲ / ▼, and revenue / EPS / FCF growth over 1, 5 and 10
    years side by side (the `… (5-year Average)` and `N-year … Growth Rate`
    metrics; only gross margin and ROIC reach a hover today).
  - ✅ **Revenue breakdown** on the stock page: segment + region mix per year with
    year-on-year change (`segments` / `regions`) — e.g. how much of TSM comes
    from the US vs China, and how that shifted. (A latest-year-only version
    was built in the Profile 2026-10-16 and reverted with that layout.)
  - ✅ **Fair Value page filters** (2026-10-29): High Quality / High Quality +
    Undervalued (≤ −10%) and F-Score 5+ / 7+, plus a Quality column (High ranks
    of 4 + F, ranks and Z in the hover). Rule in `valuesource_details.quality_from`;
    attached to `GET /valuation` rows as `quality`. Captured stocks only (44 today).
  - ✅ **QMI Scanner tie-in** (2026-10-29): a captured stock gets its QRANK rank
    as a check in steps 1 (Predictability), 2 (Growth), 4 (Profitability) and 5
    (Financial Strength), with the sub-ranks; the captured moat rank feeds step 3
    (`qmi_service.qrank_check` / `qrank_moat`). High passes, Low fails, Medium is
    MANUAL (shown, doesn't block); step 2 fails only on Negative. The moomoo-data
    checks stay alongside, so a step can still fail on them.
  - ✅ **Watchlist comparison** (2026-10-30): Fair Value → **Quality Compare**
    (`components/valuation/QualityCompare.tsx`, `GET /api/oracle/compare`,
    `valuesource_details.compare_rows`): every captured stock side by side
    (gap, ranks of 4 + moat, F, Z, margins / ROIC vs 5-year average, 5-year
    growth, forward P/E, PEG), sortable, top 12 or all, My Names Only.
  - Check what `dcF20` (2456 for TSM vs a 373 fair value) means before showing it.
- ⚪ **Back-test the Company Scorecard verdict** against forward returns (like
  Source Accuracy) — today its 40 / 35 / 25 weights are a sourced composite,
  not measured.

## Watchlist

**Add/remove shipped 2026-09-21** (`83f70e0`): the ★ control adds or removes a
ticker in any existing moomoo custom group (`modify_user_security` ADD/DEL), from
the stock page, the Watchlist page rows, and the funnel/scanner hits. Watchlists
are user-level, so it syncs to the moomoo apps. `moomoo_client.modify_watchlist` ·
`routers/watchlists.py` · `ui/WatchlistButton.tsx`.

Deferred:

- ⚪ **Create / delete a group from the app (Option A "＋ New group").** OpenD
  exposes no create- or delete-group call — only `modify_user_security` on an
  existing group — so group management stays in the moomoo app by choice (**the owner
  chose this 2026-09-21**). Open question left untested: whether an ADD to a
  brand-new group name *auto-creates* it (moomoo's docs say the group must exist);
  if it does, a "＋ New group" affordance could wire straight onto the existing
  `modify_watchlist` path, but a created group couldn't be deleted back out via the
  API.

**Watchlist Ideas shipped 2026-11-14:** Watchlist → Ideas lists stocks
worth a look today that aren't listed or held. The hints are Insight consensus,
calls from accurate sources, Chart Ready setups, newly cheap stocks and hot-theme
leaders. Each card names the stage list it fits (Health's rules,
`watchlist_health.entry_stage`), with one click to add it there or to the Inbox;
Dismiss hides it for 30 days. A
Daily Review line lists the ideas each day. See `services/inbox_suggest.py` and
`watchlist/InboxIdeas.tsx`.

Deferred:

- ⚪ **Measure the ideas.** Log each day's list and score it the way Source
  Accuracy scores calls (0.5×ATR barrier, 5/10/21 days). Then weight each hint
  kind by what actually worked, instead of the hand-set points
  (`inbox_suggest.WEIGHT`).
- ⚪ **More of each hot theme.** Today only the theme's leader is suggested
  (from the heat map row). Using the theme's members needs a plate-member
  read (`themes_service.detail`).

## Video transcripts — speech-to-text off Windows (deferred, 2026-11-13)

- ⚪ **Move STT into WSL if Smart App Control blocks it again.** Videos without
  captions (Atlas, Lumen streams, often Ridge / Sunrise / Harbor / Cafe) are transcribed by
  faster-whisper in the system Python 3.14 (`STT_PYTHON`, `scripts/insight.py`).
  Smart App Control blocked newer native builds of its engine: ctranslate2 4.9.0
  and 4.8.5 fail with "An Application Control policy has blocked this file";
  4.7.1 and 4.6.3 load. **Now pinned to ctranslate2 4.7.1 and working** (six
  blocked videos re-ran fine on 2026-11-13), so the move waits. SAC has no
  per-file allow list, so the lasting fix is to run STT where it doesn't look:
  WSL is installed (2026-11-13, Ubuntu). When needed: in WSL create a venv with
  `faster-whisper`, and make insight.py's STT step run
  `wsl -e <venv>/bin/python <script> /mnt/c/...pcm` (paths via `wslpath`),
  falling back to the Windows Python when WSL isn't running. Trigger: any
  /daily report of the `_ext` DLL block. Until then, don't upgrade ctranslate2.

## Video Lessons

- 🔴 **Mentor Academy members-only videos (phase 2).** The public course (39
  videos: indicators, price action, risk, psychology, tools, case studies, market
  foundations) shipped 2026-09-23 as categorized Learn lessons + a flagship
  "How Mentor Academy Trades" methodology deep-dive. **the owner scoped phase 1 to
  non-member videos only**; his ~28 members-only 会员/实战为王 videos (real-trade
  recaps, portfolio updates) are deferred. They need channel-member auth to fetch,
  which the current caption/STT tooling can't do — so phase 2 needs a member-cookie
  path in `insight.py fetch` before those can be summarized. The flagship notes
  that his precise, *current* stock-picking parameters were never disclosed in the
  public set; the member 实战 videos are where that detail would live.

## Signals

Phase 1 (2026-10-03) shipped the fix-and-freshen pass: an untraded TRIGGERED
signal now retires to History on verify as **Stopped Out**, **Hit Target** (which
plan level came first after the EXE — `force_strike_service._stage_from_mother`,
`SetupState.hit`) or **Expired** (EXE older than 10 daily / 4 weekly bars,
`trade_chances._TRIGGER_EXPIRE_BARS`); each card shows a freshness badge, price
now vs entry in % and R, and a plan chart. The rest of the plan:

- ✅ **Phase 2 — more strategies** shipped 2026-10-03: Bounce, Bounce Basic,
  Bounce Aggressive and BFB are trackable (`services/signal_tracker.py`:
  WATCHING → ARMED (stop order waiting) → TRIGGERED, with the backtest's fill
  rules), a strategy picker on the add form, "＋ Track" on Bounce results, and
  buy/sell cards. Still open: **BFB has no results list** on the Strategies page
  (only the Screener), so BFB is tracked from the add form only — add a "＋ Track"
  wherever a BFB results list lands.
- ✅ **Phase 3 — outcomes + win rate** shipped 2026-10-03: every tracked
  signal that fills is scored target / stop / timeout in R
  (`services/signal_outcome.py`, horizon 40 daily / 12 weekly bars) and followed
  even after it is traded, dismissed or retired; a **Signal Record** panel shows
  win rate / avg R per strategy (All Signals vs Traded Only), History rows show
  the result, and Restore now pins a signal (`trade_chances.pinned`) so verify
  doesn't retire it again. Ideas not done: put the backtest's measured win rate
  for the same setup next to each record card, and a per-ticker record.
- ✅ **Phase 4 — automation** shipped 2026-10-03: **Suggested Setups** on the
  Signals page — a cache-only sweep of the watchlists (`POST
  /trade_chances/suggest`, `signal_tracker.suggest`) for every trackable
  strategy, armed or filled within 2 bars, grouped per ticker + signal bar,
  one "＋ Track" per strategy (never auto-tracks); and **🔔 Alerts** on a signal
  card / armed row — moomoo ONCE reminders at the stop + target (filled) or the
  entry trigger + stop (armed), skipping levels already set. Still open: a way
  to dismiss / snooze a suggestion for the day, and surfacing the suggestions
  on the Dashboard (the Live Setups card only shows tracked rows). *Hide for
  today shipped 2026-10-04 (✕ on a suggestion, `lib/hiddenSuggestions.ts`), and
  the Dashboard half the same day: the Live Setups card lists the top three
  untracked suggestions (`DashSuggestions` in `TodayPanels.tsx`), sharing the
  hidden-today store with the Signals page.*
- ✅ **Forming-bar guard for the funnels / scanners too** (2026-10-04). Every
  signal read now ignores a daily bar synced mid-session
  (`kline_service.drop_unsettled`; CRWV/COIN 2026-10-02 printed Bounce signals
  mid-session that vanished at the close): the Signals tracker, Suggested
  Setups, Force Strike verify, Chart Signals, and now the Strategies funnels /
  screener scans (`bounce_service.scan`, `force_strike_service.scan` +
  `scan_setups`, `bfb_service.scan`) and the candlestick pattern scan
  (`routers/patterns.py`). Display charts and the backtest keep the raw tail.
- ✅ **Link the other reads onto a signal card** — shipped 2026-10-04: a
  `CardReads` strip on each live card (Chart Signals vote, fair value, measured
  backtest win rate for the strategy on that ticker + all-stocks fallback, live
  record), amber when a read argues against the trade. The scorecard is left
  out — it needs the live quote. Short-side backtest stats don't exist yet, so
  sell cards say so.
- ✅ **Restore of a retired signal** now pins it (phase 3).

- ✅ **One-click paper order from a triggered signal card** — shipped
  2026-10-04: `PaperOrderButton` in `SignalsPage.tsx` (risk-sized LIMIT/MARKET
  entry via the existing paper-only `POST /order`). Still open: sending the
  stop / target as real paper orders (the order path is LIMIT / MARKET only —
  needs STOP / bracket support in `moomoo_client.place_order`). Original note: The README already
  promises it ("reserved on the card"). The card has the whole plan — entry,
  stop, 2R target — so it is a wiring job onto the existing order path, which is
  hardlocked to the paper account.

## Signal Summary — one verdict per ticker (2026-10-05)

The signal reads had sprawled into nine names for four kinds of information
(Live Signals / Suggested Setups / Live Setups / ★ "live now" are one thing;
Technical Signals = Chart Signals; the "Signal Scorecard" is fundamentals).
Measured first (scratchpad studies, 267 cached US tickers, 2021–26): the
indicator vote alone has **no** forward edge over 5–20 days (Bearish was
slightly *better*); as a filter on Bounce longs a bullish vote at entry averaged
+0.11R vs +0.02–0.06R; on Force Strike it made no difference.

- ✅ **Phase 1** shipped 2026-10-05: `services/signal_summary.py` +
  `GET /signal_summary` + `components/stock/SignalSummary.tsx` at the top of the
  stock page. Verdict READY / WAIT / CAUTION / NO_SETUP from the setup, its
  measured edge (`edge_status`: ≥100 backtest trades and avg R > 0.15 = proven)
  and blockers; unmeasured reads are Background and never move it. Renames:
  Technical / Chart Signals → **Indicator Read** (moved under the chart),
  Signal Scorecard → **Company Scorecard**; the card-reads warning on a
  bearish vote now applies to Bounce longs only. The Signal Record roll-up moved
  to `signal_outcome.record_rows`.
- ✅ **Phase 2 — one list, one row** shipped 2026-10-05:
  `POST /signal_summary/batch` (`signal_summary.build_many`, a shared `_Ctx`,
  detections memoized per code + timeframe in `_DETECTED` until a new or
  re-synced bar lands — ~12 s cold / 0.5 s warm for 104 tickers; earnings via
  `upcoming_earnings`, two cached week calls) + `hooks/useSignalSummaries.ts`.
  Signals page: Live Signals + Suggested Setups → one **Setups** section with
  Tracking / New tabs and verdict chips. Dashboard: `SetupsPanel` replaces Live
  Setups + `DashSuggestions`; `ChartSignalsPanel` removed. Watchlist: sortable
  **Setup** column. Strategies ★ live chips coloured by verdict. Not done: warm
  the detection memo in the background at startup (the first load after a new
  bar pays the cold scan).
- ✅ **Phase 3 — promote only what measures** shipped 2026-10-06, in two parts.
  *Measured now* (scratchpad `phase3.py`: backtests on 267 cached tickers,
  earnings dates from 249 weekly calendar pages 2022-26): **Bounce shorts lose
  money** (−0.09 to −0.12R a trade) — recorded into `backtest_stats` (DAY,
  2.5R) so short setups read "negative edge"; the indicator vote does nothing
  useful on shorts or Force Strike; entering ≤10 days before earnings was
  slightly worse but not significant (the blocker stays, worded as a rule —
  note "earnings inside the hold" looks *better* only because survivors stay
  open long enough to reach it); channel agreement since Aug had 4–38 trades a
  bucket, too few. *Measured going forward*: the **Read Evidence** ledger
  (`setup_evidence`, `services/evidence_service.py`, `GET /signal_evidence`,
  Signals-page panel) logs every live setup once with its reads and scores it;
  a read is promoted into the verdict (as a blocker when against) only at
  `MIN_N` = 30 a side with a 95%-clear gap. Never pruned (owner, 2026-10-06).
  Still open: wait for fair value / channel calls to reach 30 a side; weekly
  short-side stats; ideas — the verdict on Insight level cards, warm the
  detection memo at startup.

## Trading — paper orders (planned 2026-10-05)

**Where we are.** One way to trade: the **Buy / Sell on Paper** ticket on a
live signal card (`PaperOrderButton` in `SignalsPage.tsx`) → `POST /order` →
`moomoo_client.place_order` through `_paper_trade_call` (hardlocked to
SIMULATE + the pinned paper account). `POST /order/{id}/cancel` exists with no
UI. Orders are read from the `orders` cache, re-synced on read but rate-limited
by `sync_service` (10 min unless `force=True`), so a just-placed order can lag.

**What the paper account allows** (moomoo OpenAPI docs, checked 2026-10-05 —
this shapes every phase below):

| Supported on paper | Not supported on paper |
|---|---|
| LIMIT (`NORMAL`) and MARKET orders | STOP, STOP_LIMIT, TRAILING_STOP, *_IF_TOUCHED, TWAP/VWAP |
| Modify price / qty (`ModifyOrderOp.NORMAL`), CANCEL | ENABLE / DISABLE / DELETE, `cancel_all_order` |
| Time in force **DAY** only | GTC / GTD; US pre/post-market + overnight |
| Short selling (US stocks only) | Deals (fills) queries + deal push; order fees; cash flow |
| `acctradinginfo_query` (max buy / sell qty) | — |

Rate limit: **20 trade requests / 30 s per account** (min 0.04 s apart). The
SDK (10.11) has all the order types — the limits are the simulated account's,
so stop / target protection has to be **app-managed** (T3), and every new trade
call must still go through `_paper_trade_call` (the source-scan firewall test
`test_order_calls_only_in_choke_point_and_gated` must keep passing).

### T0 — Plumbing ✅ shipped 2026-10-05
Shared `components/orders/OrderTicket.tsx` (risk / amount / shares sizing, %
of max via `GET /order/max_qty`, the guards below), `GET /orders/open` (live
`order_list_query`, 2 s cache, dropped on every write), `PATCH /order/{id}`
(`moomoo_client.modify_order`, `ModifyOrderOp.NORMAL` inside
`_paper_trade_call`, firewall-tested in `test_order_guard.py`), and a forced
order-cache resync behind every place / modify / cancel. Not done from the
list: the stop isn't yet prefilled from a *drawn* chart level (ATR only).
Original notes:
- **One shared order ticket.** Lift `PaperOrderButton` out of
  `SignalsPage.tsx` into `components/orders/OrderTicket.tsx`, taking an optional
  plan (`side`, `entry`, `stop`, `target`, `source`). With a stop it sizes by
  risk (today's behaviour); without one it sizes by **$ amount** or **% of buying
  power** (25 / 50 / 100% chips), using `acctradinginfo_query` for the max
  buyable / sellable qty (new `GET /order/max_qty?code=&price=`).
- **Pre-trade guards** in the ticket: limit > 5% from last price (fat
  finger), position > N% of equity, an open order already working on the same
  code, market closed (paper is RTH-only — the order waits for the open, say
  so), short sell with no position (US only on paper).
- **Fresh orders.** `GET /orders/open` reading `order_list_query` live (not the
  10-min cache), and a `sync_orders(force=True)` after every place / modify /
  cancel so History and P&L update at once.
- **Modify.** `PATCH /order/{id}` (price / qty) via `ModifyOrderOp.NORMAL`
  inside `_paper_trade_call`; extend the firewall scan's allowlist for it.

### T1 — Where you can trade from (entry points)
Ordered by how often a decision is made there:
- ✅ **Stock page** (2026-10-05) — **Buy** / **Sell** buttons in the header; Sell defaults to
  the held qty ("Close"). Shipped with the position and a 1.5×ATR stop; still
  open: bid / ask in the ticket and a stop from the nearest drawn level.
- ✅ **Price chart** (2026-10-05) — the double-click menu that adds an alert also offers
  **Buy limit here** / **Sell limit here** at that price (same `StockPriceChart`
  menu, `alertsCode` path).
- ✅ **Positions** (2026-10-05) — **Close** / **½** / **+** per paper row in
  `PositionsTable` (desktop table; on a phone the stock page's buttons do it).
- ✅ **Suggested Setups** (Signals page, 2026-10-05; not the Dashboard list yet) — **Buy** next to **Track** for a
  filled suggestion (plan from `SuggestedStrategy`).
- ✅ **Alerts → Recently Triggered** (2026-10-05) — a **Trade** action on a fired level.
- ✅ **Insight level cards** (video plan cards, 2026-10-05) — a video's entry / stop / target as the ticket plan
  (source = the channel, for T5).
- ✅ **Watchlist / Screener / Strategies results** rows (2026-10-05) — `TradeChip`
  (`components/orders/TradeChip.tsx`): on hover in the Watchlist table, beside
  Chart on Screener rows, and on Bounce / Force Strike results with the match's
  entry / stop / target as the plan. Journal sources `watchlist` / `screener` /
  `strategy`.

### T2 — Manage what's working
- ✅ **Open Orders panel** (2026-10-05) — `components/orders/OpenOrders.tsx` on
  the stock page, the Account page and the Dashboard (hidden when empty): live,
  edit price / qty, cancel. Not done: "cancel all for this ticker". Original:
  status (Submitted / Partly filled / Filled / Cancelled / Failed), **edit**
  price / qty, **cancel**, "cancel all for this ticker" (a loop — no
  `cancel_all` on paper — paced under the 20 / 30 s limit).
- ✅ **Working orders on the chart** (2026-10-05) — `orderLines` on
  `StockPriceChart`; drag a line to a new limit, confirm, and it's sent as
  `PATCH /order/{id}` (`startOrderDrag` / `moveOrder`, same gesture as alerts).
- ✅ **Fill notifications** (2026-10-05, polling) — `OrderWatcher.tsx` toasts
  fills / part fills / cancels / rejections and fires `paper-orders-changed` so
  lists and the chart refresh. The push handler below stays an option. Original:
  subscribe a `TradeOrderHandlerBase` on the trade
  context (order-status push; verify it fires on paper — deal push doesn't) →
  toast "Filled 63 AAPL @ 333.60", refresh positions, and a Daily-Review line.
  Fallback: poll `/orders/open` every 15 s while any order is working.
- ✅ The **stale open paper orders** Daily-Review task now links to the Account
  page, whose Open Paper Orders list has Edit / Cancel (2026-10-05).

### T3 — Close and protect positions
- ✅ **Close position** (2026-10-05, Close / ½ on positions) — market or limit for the full held qty (short: buy to
  cover), one click from T1's places.
- ✅ **App-managed exits** shipped 2026-10-05 — `managed_exits` +
  `services/exit_service.py` (pure `evaluate()` + claim-then-send `run_once()`),
  `exit-watch` thread (60 s, US RTH), 🛡 on the ticket and positions, a panel
  with edit / cancel / re-arm / Pause All. Not done: setting the backup 🔔
  alerts automatically. Original plan: (the "bracket" paper can't do). A `managed_exits`
  table (code, qty, stop, target, breakeven_at_r, time_exit_date, source order)
  and a watcher thread (like `alert-watch`, every ~60 s in RTH, off the quotes
  snapshot) that sends the exit as a MARKET / LIMIT order when crossed; **move the
  stop to breakeven at +1R** and the **time exit** mirror the strategy rules in
  STRATEGIES.md. Must say plainly it only runs while the PC + backend are up, so
  the ticket also offers the 🔔 moomoo alerts at the same levels as the phone
  backstop. Idempotent (one exit per position; re-check the position before
  sending) and logged.
- ✅ Trailing stop (% or $ — `trail_type` / `trail_value` / `high_water` on
  `managed_exits`, ratcheting in `exit_service.evaluate`, fires as "trail") and a
  **time exit** (`time_exit_date`, close after N trading days) — 2026-10-05.
- ✅ **Exit before earnings** warning (2026-10-05) — in the ticket and on each
  active managed exit when earnings fall within 10 days or before the time exit.

### T4 — Trade journal ✅ shipped 2026-10-05
`order_plans` (`services/journal_service.py`), written by `POST /order` after
moomoo accepts the order; `GET/PATCH /order_plans`; the ticket sends source,
strategy, levels, risk, note and tags; `ClosedTrade` now carries
`entry_order_id` / `exit_order_id`. The R / adherence half lands with T5.
Original notes:
- `order_plans` table keyed by `order_id`: source (`signal:<trade_chance id>` /
  `manual` / `insight:<channel>` / `chart`), strategy + timeframe, planned entry
  / stop / target, risk $, R size, a note and tags, created_at. Written by every
  ticket at placement. Like the alert fire dates, a trade placed before this
  exists has no plan — so ship it with or right after T0.
- Link a FIFO round trip (`ledger_service` `ClosedTrade`) back to its entry
  order's plan → realized **R**, slippage vs planned entry, followed the plan?
  (exited at stop / target / early / late).

### T5 — Trade Review ✅ shipped 2026-10-05
`services/review_service.py` + `GET /trade_review` + `components/account/
TradeReview.tsx` on the Account page; weekend `trade-review` Daily-Review task.
Not done: mistake tags as a fixed list, and estimated fees. Original notes:
- A **Trade Review** page (or Account tab): win rate, avg R, expectancy and
  total R by **strategy / source / tag / timeframe / weekday / hold time**; an
  equity curve in R; best / worst trades; the **live-vs-backtest** gap per setup
  (the measured stats + Signal Record already exist).
- **MAE / MFE** per trade from the cached candles between entry and exit — how
  far it went against you before working, how much you left on the table.
- ✅ Per-ticker card on the stock page's "Your activity" (2026-10-05) —
  `StockTradeReview` via `GET /trade_review?code=`.
- Weekly **review** Daily-Review task with the week's trades, mistakes tags.
- ⚪ Estimated fees for realism (paper reports none) — a configurable moomoo
  fee schedule; only if wanted.

### T6 — Trade Lessons ✅ phase 1 shipped 2026-11-16
Account → **Trade Lessons** (`#/account/lessons`): every closed position (flat →
flat) graded from its own chart — `services/trade_autopsy.py`,
`GET /trade_autopsy`, `PUT /trade_autopsy/{account}/{id}/note` (table
`trade_notes`, user-written, never pruned), `components/account/TradeLessons.tsx`.
Daily Review: `tasks_service._lessons_tasks` (review new closes; a live signal
on one of your best stocks). Deferred:
- 🟡 **Load charts for the ungraded stocks** — 28 of 80 real-account stocks have
  no cached bars, so 38 trades show P&L only. A Check-style button (on-demand
  rule) downloading them once; costs moomoo history quota (300 stocks / 30 d).
- ✅ **Stop-distance study** (2026-11-16) — `orders` gained `aux_price` /
  `trail_type` / `trail_value` (one-off `POST /ledger/resync?since=`), and
  `trade_autopsy._stop_study` + `StopStudy.tsx` show where the protective stop
  sat, the winners' dip, and the same trades replayed at 0.5-3 ATR / swing low
  in % and R (trimmed + median, so outliers can't pick). First read: median stop
  1.3 ATR; under 1 ATR hit 13/14. **2026-11-17: 3 ATR withdrawn** - the owner trades
  $50-risk brackets (stop + ~2R take-profit with the buy); `_bracket_replay` /
  `_bracket_study` replay the whole bracket (36/36 real outcomes reproduced) and
  suggest a distance only when `proven` (95% bootstrap range > 0 and it holds
  without its top 3). None is yet, so no preset change until one is.
- ✅ **Position Review on the stock page** (2026-11-17) - `GET /position_review`
  (`trade_autopsy.open_review`: entry grade, live working stop from moomoo's
  order list, R / ATR path, record) + `components/stock/PositionReview.tsx`.
- 🟡 **Pre-trade check in the order ticket** — warn when a new buy matches your
  leak patterns (stretched / against the trend / no stop attached), using the
  same `_entry` read on today's bars.
- ⚪ **Market base rate for the flags** — test chase / falling-knife / against-
  trend on all cached stocks (forward 20-day return) so the rules rest on more
  than one account's ~120 trades.
- ⚪ "Your edge" badge on the Signals page and stock page for best stocks.

### Account page redesign ✅ shipped 2026-11-17
the owner: fewer list-style panels, more visual, thin panels combined. Shipped:
`AccountSnapshot.tsx` (Balances + P&L + Trades in one); Share of Your Deposits
as a pie + legend with a money split (invested vs cash, deposits marker - banked
profit shows as cash) - a treemap was tried and the owner preferred the pie;
Exposure by Theme as ring hero cards + filled pills; Performance as one
scoreboard + a Biggest Wins / Losses chart (Chart | Table); Funding entries as
a month timeline, Deposits by Month newest first, last 10, year dividers;
position cards behind Cards | Table on Positions (the owner keeps the table/list as
the default). Still open:
- ⚪ Order History as a day timeline (still a table).

**Suggested order:** T0 → T4 (journal starts recording) → T1 stock page + chart →
T2 → T3 close, then managed exits → T5. Each phase is independently useful.

## 📱 Mobile view

Goal: use the dashboard from a phone, including when away from the PC. The hard
constraint is **moomoo OpenD is desktop-only** — there is no mobile gateway, so
the backend + OpenD must keep running on a machine (the PC) and the phone is only
ever a browser talking to it. Chosen remote path: **Tailscale** (a private VPN
between PC and phone — no public exposure, so no heavy app auth needed).

**Phase 1 — responsive shell + production serving (shipped 2026-09-26).** FastAPI
now serves the built frontend at `/` when `frontend/dist` exists (hash routing, so
no SPA-fallback needed) — one origin, no CORS; `serve.ps1` builds the frontend and
runs uvicorn bound to a chosen host (default `0.0.0.0` for LAN/phone testing). The
app shell went mobile: a slide-in nav drawer, the fixed nav rail hidden below
`lg`, responsive shell gutters (`lib/layout.ts` `SHELL`), and a header that stacks
cleanly. `main.py` docstring updated to describe the deliberate serve mode.
*(The drawer and its `lib/mobileNav.ts` store were later replaced by a real More
page — see phase 1c — so don't go looking for them.)*

**Phase 2 — Tailscale remote access + offline (shipped 2026-09-26).** The PC and
phone share a tailnet, and `tailscale serve --bg 8000` publishes
`https://my-pc.tailnet.ts.net` (tailnet-only — **never `funnel`**). That settled
the open HTTPS question in favour of `tailscale serve`, because a secure context
is what makes the app installable and lets a service worker run at all.

On top of it the app is now an installable PWA with an offline cache: the shell
is precached at install (split critical/background so the install can't be
killed part-way) and reading material is served from cache when the PC is
unreachable, with live figures deliberately never cached. The counter-intuitive
part, written up in `docs/MOBILE_ACCESS.md`: an asleep PC is **not** an offline
phone — requests hang ~75s instead of failing and `navigator.onLine` stays true —
so every fallback is timeout-driven. `frontend/public/sw-check.html` is the
on-phone diagnostic (iOS gives the Home Screen app storage separate from Safari,
so it must be run in the context being debugged).

**Phase 1b - per-page mobile polish (shipped 2026-09-28).** Header, Dashboard,
Insight, the single-stock page, the wide tables (Positions / Orders / Ledger),
Backtest and Strategies all read on a phone now. Two patterns came out of it,
worth reusing: lay out with CSS (`@container/stock`, `md:` breakpoints) and drop
a table's supporting columns below `md`, folding them under the leading cell; and
reach for `lib/viewport.ts` `useIsCompact()` only where a **prop** must differ -
the stock chart's lite mode, and Backtest's Trades table, where `table-fixed` +
`<colgroup>` means the column set has to be decided in JS or the widths desync.

**Phase 1c - the rest of the app, and the escape hatch (shipped 2026-09-28).**
Watchlist, Screener, Valuation, Signals and Source Accuracy got the same
treatment, so every table in the app now has a phone shape; the nav drawer became
`pages/MorePage.tsx` at `#/more` (linkable, back-button-able) and the header
hamburger went with it; Daily Review became a bottom sheet below `md`. Three
reusable pieces came out of it, all in `components/ui/`:

- `FilterPills` — pills at `md`, a one-line dropdown below, for filter rows whose
  option count grows with your data (watchlist groups, Learn sources).
- `ColumnsToggle` + the `cols-all` rules in `index.css` — the **↹ All columns**
  escape hatch. Dropping columns on a phone made them unreachable, which is the
  wrong trade; one class on a container overrides the hiding. The rules are
  deliberately **unlayered** — that, not specificity, is what beats Tailwind v4's
  layered `.hidden`, so moving them into an `@layer` would silently break them.
- `Th`’s `mdOnly` — hide a sortable header with its column. The body `<td>` must
  carry `hidden md:table-cell` too, or every row shifts by one, silently.

Deferred:

- 🔴 **Phase 3 — hardening.** Optional lightweight access-token gate (defense in
  depth if the phone is lost), PC power/sleep settings + OpenD auto-start/login so
  the phone never hits a dead backend, and a decision on an always-on host (mini-PC
  / VM) if PC-must-be-on is too limiting. Blocker to watch: OpenD periodic
  re-login / 2FA can drop the session; never run a second backend (shared history
  quota).

---

## Alerts

- ✅ **Record when an alert fired** — shipped 2026-10-04: `alert_states` +
  `services/alert_history.py`, a 5-minute `alert-watch` thread, *fired 3h ago* chips and a
  **Recently Triggered** list on the Alerts page. Original note: (When it was *set* is now shown — decoded from
  the reminder key, `created_at_from_key` in `routers/market.py` — but that's not
  when it fired.) 153 of the 170 reminders on the account are
  `ONCE` + disabled, which almost certainly means *triggered* — but moomoo
  returns no fire timestamp, so the page can't date them, sort them or tell a
  reminder that fired last week from one switched off in March. The fix is
  backend-side: notice in the reminder poll when a key flips `enable` true →
  false and stamp the date locally. That would also give the page a "recently
  triggered" band worth showing, instead of lumping them all under Paused.
- 🔴 **Alert types beyond price.** The editor offers the four PRICE conditions;
  moomoo also supports volume, turnover and bid/ask-size reminders
  (`ALERT_TYPES` in `routers/market.py`). They were left out because each
  carries rounding rules the UI would have to explain — turnover rounds to 10
  units, A-share volume to 1000 shares — and they stay editable in the moomoo
  app meanwhile.
- 🟡 **Cap the auto-opened charts in the Watching band.** Watching-band cards
  expand their chart on mount (`useState(entry.band === 'watching')` in
  `StockAlertCard`), which is 3 charts in the default Active view but **18** if
  you switch to All — 18 candle fetches at once. Cached per stock, so it is a
  one-off per ticker rather than per poll, but the obvious guards are to open
  only the first N, or only in the Active view. Left as-is pending a call on
  whether the fan-out is actually felt.
- 🔴 **Suggestions from more sources.** `services/alert_suggestions.py` reads the
  video plans and the ValueSource fair value. The Discord digests, the
  newsletter position calls and the user's own drawn chart levels
  (`chart_drawings`) carry levels too and would slot into the same `build()`
  with their own `kind`.

## Stock detail

- 🔴 **ETF expense ratio + top holdings.** The two things ETF guides say to check
  next, after AUM and premium to NAV. moomoo's snapshot (`trust_*` fields read in
  `moomoo_client._QUOTE_FIELDS`) carries neither, and OpenAPI has no holdings
  call. Options: an outside data source, or a small hand-kept table for the ETFs
  actually traded. Would slot into `FundSnapshot.tsx` / the Overview fund grid.
- ⚪ **What's Unusual** (offered 2026-10-10, not yet chosen — the owner skipped it from
  the batch of new moomoo data and asked how it would help). `get_technical_unusual`,
  `get_derivative_unusual`, `get_financial_unusual` return moomoo's own event notes
  (MA breaks / volume spikes, large option trades, abnormal money flow), in
  **Chinese** by default (they take a `language_id`). Plan if wanted: a fourth
  `market_extras` kind + a context box on the stock page, optionally a Daily Review
  nudge for holdings; never a verdict input until measured. Add the three calls to
  `MoomooClient.EXTRA_CALLS`.
- ✅ **Alerts toggle on the phone / drawer chart** — shipped 2026-10-07: a
  🔔 Alerts (N) button beside Line / Candles on the lite chart; the drawer now
  gets the alert list too.

## Earnings track record (2026-10-06)

- ✅ **Phase 1 — the record on the stock page** shipped 2026-10-06:
  `earnings_results` + `services/earnings_track.py` + `GET /api/earnings/track/{code}`,
  `EarningsTrack.tsx`, consensus ticks + next-quarter bar on `FinancialsChart.tsx`.
  Data limits found: moomoo's EPS actual is **GAAP** while its estimate is the
  (usually adjusted) consensus — flagged per report (`basis_gap`), not fixed; the
  same mismatch still drives the existing Earnings card's / weekly board's EPS
  beat-miss chip (`fundamentals_service.earnings_info`, `earnings_service._row_item`).
  Also `earnings_info`'s `next_date` uses the lagging `is_current` flag, so right
  after a report it shows the *past* date (MU on 2026-10-06 showed 2026-09-30).
- ✅ **Phase 2 — estimate revisions** shipped 2026-10-06: `earnings_estimates`
  (one row per ticker / period / day), a daily sweep of the next 13 weeks of
  watchlist + holdings reports (`main._background_earnings_estimates` →
  `earnings_track.sweep_estimates`) plus every next-report lookup; the Next Report
  box shows the change vs 7 / 30 / 90 days ago. Needs a week of history to say
  anything. Idea, not done: the same trend on the weekly Earnings board.
- ✅ **Phase 3 — measured** 2026-10-06 (scratchpad `earn_pull.py` + `earn_study.py`:
  every US report 2022-01..2026-09 from 248 weekly calendar pages, 4,095 matched to
  cached bars, 507 tickers). *Promoted:* report-day **gap risk** vs a 1.5×ATR stop,
  bucketed by the stock's typical move / stop (`earnings_track.GAP_RISK`): 12% gap
  down through the stop at a ratio under 0.5, 26% at 1.5-2.5; worse than −1.5R
  10% → 22-23%. It held in both halves and rises with the ratio. Shown on the
  Track Record and appended to the Signal Summary's earnings blocker (against the
  setup's own stop). *Not promoted:* **post-earnings drift** — every report bucket
  (beat & up, miss & down, double beat, ±5% gaps) drifted about as much as the
  universe's own +3% / 40 days vs SPY (survivor-heavy cached tickers), hit rates
  ~49%; no bucket beat that baseline in both halves. Re-test if the universe
  changes; a fair test needs a non-earnings baseline per ticker.
- 🔴 **Company guidance vs consensus** — not in moomoo's OpenAPI. Options: parse
  headlines (`news_service`), or capture it in the earnings-drawer summary.

## Ask About a stock / Core Assessment (2026-10-06)

- ✅ **Phase 1 — ask from the web app** shipped 2026-10-06: `services/ask_service.py`
  (data pack → headless `claude -p` on the user's subscription, `--tools ""`
  `--strict-mcp-config` `--setting-sources ""`, JSON-schema answer → number check),
  `routers/ask.py`, `ai_assessments`, `CoreAssessment.tsx` on the stock page.
- 🔴 **Flows lens** — the flow data now exists: `market_extras` kind `flow`
  (daily big / mid / small-order net inflow, ~40 sessions, plus today's split;
  no history quota) feeds the stock page's Money Flow panel since 2026-10-10.
  Left: read it in `core_score.gather` / the Ask pack and add a 4th lens to
  `ask_service.LENSES`.
- ✅ **Rule-based score** shipped 2026-10-06: `services/core_score.py`
  (`gather` cache-first → pure `compute`), `GET /api/core_score/{code}`; the card
  shows it before any question, each lens opens to its inputs + points, and an
  answer explains that score (Claude no longer scores). Weights are equal within
  a lens; tune only after the score is measured.
- ⚪ **Measure the score** — log each ticker's daily Core Assessment score and
  check forward returns by band (like the Read Evidence ledger); only a score
  measured to help may move the Signal Summary or get unequal weights.
- ✅ **Lens, the AI analyst on every page** shipped 2026-10-06
  (`components/layout/AiAssistant.tsx`, `GET /api/ask/recent`): edge tab /
  phone button → chat; ticker type-ahead + the four fixed questions.
- ⚪ Free-text questions in Lens, multi-ticker questions ("compare NVDA and AMD"),
  follow-ups that keep the thread's context (resume the saved session).

## QMI course + 7-step scanner (2026-10-07)

- ✅ **Course blocks + Lesson 7** shipped 2026-10-07: `LessonContent` course /
  order / formulas / tables / quiz, `components/learn/CourseBlocks.tsx`, the
  Course Author course sub-tab; sources in `backend/data/lessons/qmi/` (git-ignored,
  paid course). Lesson 7 published as the style sample.
- ✅ **Lessons 1-6 and 8-11** shipped 2026-10-07, authored from the slide decks
  (`C:\Users\user\OneDrive\Trade\Course Author\Slide`, text via PyMuPDF plus the
  image-only slides read as renders). Upsert with `insight.py lesson <file>`
  (video_id `qmi-NN`, url "", content.course "Quality Momentum Investing").
- ✅ **QMI 7-step check + scanner** shipped 2026-10-07: `services/qmi_service.py`,
  `routers/qmi.py`, `#/qmi`, the stock-page panel; scope = watchlists + positions.
- 🔴 **Scan the whole S&P 500** — the user's phase 2. `qmi_service.universe()`
  + the ValueSource list (`stock_valuations`); ~500 × 4 paced statement calls
  ≈ 2-4 h, so run it as a weekly background job, cache-only bars as now.
- 🔴 **The 8 stock categories** (Lesson 8: dividend, predictable, large growth,
  speculative growth, deep cyclical, deep value, turnaround, ETF) — suggest one
  per ticker from the same statements (yield + DPS growth, revenue growth,
  the net-working-capital test for deep value …).
- ⚪ **Own DCF** for names ValueSource doesn't cover (today PEG / P/B / PSG):
  FCF (or OCF − 5-yr avg capex) with stated growth + discount assumptions.
  *Parked 2026-10-08: The owner keeps ValueSource fair value for now.*
- ✅ **Measure the Buy Zone** — logging shipped 2026-10-08 (`qmi_verdict_log`,
  `services/buyzone_service.py`, `GET /qmi/buy-zone`, Buy Zone Record on the
  QMI Scanner page). ⚪ **Still open:** once `report()` says `helps` (30 calls
  scored at 3 months each side), let a Buy Zone verdict move the Signal Summary
  (`signal_summary.py`) the way a promoted Read Evidence read does. Note the
  scoring needs the ticker's daily bars cached; names nobody opens stay open.
- ⚪ Banks' CET1 / NPL aren't in moomoo's data (shown as *Check Yourself*).

## Thirty Turn (Mentor's EMA30 playbook, 2026-10-13)

**Phase 1 shipped 2026-10-13:** detector (`services/thirty_turn_service.py`), strategy card
(`strategy_defs.THIRTY_TURN`, `ThirtyTurnDiagram.tsx`, `ThirtyTurnEvidence`), funnel
(`ThirtyTurnFunnel`), backtest (`_signals_for` "thirty_turn", `tt_signal` on each trade), measured
in STRATEGIES.md §12. Deferred:

- ✅ **Phase 2 — live tracking** (2026-10-14): `thirty_turn` is in `signal_tracker.PLAN_STRATEGIES`
  (close-entry plan, 2R first target), so it flows into Suggested Setups, the Signal Summary and the
  Dashboard Live Setups; ＋ Track on the funnel cards; the Signals add form lists it.
- ✅ **Annotated chart** (2026-10-14): `StrategyChart` `tt` prop — EMA20 + EMA30 (+ EMA50 / 150 on),
  the test bar and the turn bar marked, the prior high it closed over, entry / stop / 2R; backtest
  trades open it via `tt_signal`.
- ✅ **Checked against Mentor** (2026-10-14): `thirty_turn_service.verify_entry` on every trade
  (`trader_service.board` → `thirty_turn` + `thirty_turn_summary`), a TT badge per trade and the
  Checked Against Thirty Turn card on the Mentor tab: 29 of 42 entries sit on a Thirty Turn pullback
  (2 same day, 8 within 2 days, 19 where the strategy fired 3-6 bars earlier).
- 🔴 **Wider universe.** The study ran on 77 cached names (survivor-leaning). Re-run on the screen's
  566 names (downloads ≈ quota) before trusting the edge size; the funnel also only takes the
  screen's first 200 rows (no paging yet).
- ⚪ **Theme tag.** His names cluster in hot themes (nuclear, space, quantum, AI chips); the theme data
  exists now (`themes_service.stock_themes`) but isn't wired into this funnel, so it stays an operator check.

## Done — cleared from this list

Kept short, purely so a re-read doesn't resurrect finished work.

- **Backtest trailing stop** — shipped 2026-07-22 (`8402424`, `services/exits.py`: R / ATR / % / $ / MA / structure modes, activate-at-R, closes-only); measured in `TRAILING_STOP_STUDY.md`. The row lingered here by mistake until 2026-10-13.
- **Line alerts (horizontal)** — shipped 2026-10-13.
- **Drag a saved horizontal line to move it** — shipped 2026-10-17 (`04e25b0`, `hitDrawing` + `startLineDrag` in `charts/Charts.tsx`; an alert on the line moves with it). Trend lines already had end handles.
- **TrendFeed back-fill** — shipped 2026-10-08 via two HAR imports (`insight.py social import-har`).
- **Alert fire dates** — shipped 2026-10-04 (`alert_states`, `alert_history.py`).
- **Fair-value history** — shipped 2026-10-04 (`stock_valuation_history`).
- **Signal card reads + Dashboard suggestions** — shipped 2026-10-04.
- **One-click paper order from a signal card** — shipped 2026-10-04.
- **Trading T0 / T2 / T4 / T5** (ticket, open orders + fill toasts, journal, Trade Review) **T1** (every entry point) and **T3** (close, managed exits with trail / time exit) — small leftovers logged under each — shipped 2026-10-05.
- **Forming-bar guard for the funnels / scanners** — shipped 2026-10-04.
- **Signal Summary phases 1-2** (one verdict per ticker on the stock page, renames; one Setups list + verdict chips on Signals / Dashboard / Watchlist / Strategies) — shipped 2026-10-05.

- **Offline writes — the visible disable pass** — shipped 2026-09-30. Every
  component that calls a mutating endpoint (17 of 17) now greys its controls
  via `useCanWrite()`; `api()` remains the enforcement.
- **Mobile phase 1c — remaining tables, More page, All-columns escape hatch** — shipped 2026-09-28.
- **Mobile phase 1b — per-page polish (single stock, Backtest, Strategies)** — shipped 2026-09-28.
- **Mobile phase 2 — Tailscale remote access + HTTPS + offline PWA** — shipped
  2026-09-26; see the Mobile view section above and `docs/MOBILE_ACCESS.md`.
- **Per-source accuracy badge on the Insight panels** — deferred in the Source
  Accuracy plan, shipped 2026-09-01 (`fdc4c53`).
- **Learn resource-typed library** (candlestick phase 2) — shipped 2026-08-07.
- **Trend line tool** and **per-line style (solid / dashed / dotted)** — the
  first items off the chart-drawings phase-2 list, shipped 2026-09-01.

## Stock page — Key Metrics fallback (2026-10-16)

Shipped: when ValueSource hasn't captured a stock, the Profile's Key Metrics read
moomoo's own figures (`GET /stock_metrics`, `services/moomoo_metrics.py`), and the
Company Scorecard shows the classic five-signal card (`ClassicScorecard.tsx`).

Deferred:

- ✅ **Debt / EBITDA, Debt / Equity, EV, Cash** — shipped 2026-11-09 from moomoo's
  balance sheet + the last 4 quarters' operating profit and D&A
  (`moomoo_metrics.balance_figures`). Banks without standard debt lines stay '—'.
- 🔴 **Forecast metrics without ValueSource.** Forward P/E, PEG, projected revenue /
  EPS growth and Altman Z stay '—'. moomoo's key-metrics statement has no
  forecasts; forward P/E could come from the next-year EPS consensus
  (`earnings_estimates` only holds the next quarter today).
- 🔴 **Non-USD reporters** (TSM in TWD) skip the $ figures and USD ratios; converting
  needs an FX rate per report currency.

## Stock Activity (the stock page's 🔔, 2026-10-22)

**Shipped** (`services/stock_activity.py`, `routers/stock_activity.py`, `components/stock/StockActivity.tsx`):
one feed per ticker from saved data only — alerts fired, source calls, TrendFeed posts, news, orders /
fills, managed exits, fair-value changes, tracked signals + results, scanner setups, earnings, Mentor's
trades, notes, Lens, QMI verdicts, trading emails — with an unread badge (read mark shared by phone and
PC in `app_settings.stock_activity_seen`), "since you last looked", kind filters, 7D (default) / 30D.

- ✅ **Across your names** (2026-10-27) — `POST /api/stock_activity/batch` + `seen_many`; the
  Dashboard's **What's New** widget (`dashboard/WhatsNew.tsx`: kinds filter, news off by default,
  Mark All Read) and an unread count on Watchlist rows.
- ✅ **Push it** — first as a Daily Review task (`dashboard/ActivityWatcher.tsx`, category
  `activity`, every 30 min while the app is open; alert fired / fill / managed exit / a source
  turning bearish, each mutable in Preferences → Daily Review). **Real phone notifications
  shipped 2026-10-29**: Web Push from the backend (`services/push_service.py`, every 5 min,
  `push_subscriptions`, VAPID keys in `data/push_vapid.json`), turned on per device in
  Preferences → Daily Review → Phone Notifications (`system/PhonePush.tsx`, `lib/push.ts`,
  `sw.js` push + notificationclick). Needs the HTTPS URL; on iPhone only the Home Screen app.
  Verified end to end in Chrome and on the owner's iPhone (Home Screen app). Retention: rows go on
  Turn Off or a 404 / 410 from the push service; no time limit (owner, 2026-10-29).
- ✅ **Alert detail** (2026-10-22): `alert_states` now keeps `reminder_type` / `value` / `note`, so a fired
  alert says what hit and **Show on Chart** draws its level (`CHART_FOCUS_EVENT`).
- ✅ **Upcoming events** — shipped 2026-11-09: the panel opens with Coming Up (next earnings,
  next ex-dividend within 60 days; `stock_activity.upcoming`, saved data only).


## Earnings Results Board — follow-ups (2026-10-23)

Shipped: the Earnings page's **Results In** board (`components/earnings/ResultsBoard.tsx`). It shows everything reported this week (Yours / Notable / All) with moomoo's beat-miss numbers. **Key Points** come from Claude on demand: results, guidance, reaction, sources, watch. They're built in `services/earnings_digest.py` on top of `ask_service._run_claude` (no tools, the subscription-only gate, number-checked), saved in `earnings_digests`, capped at 25 a day, and processed one at a time on a worker thread.

- 🟡 **Auto key points for held names.** When `EarningsReviewWatcher` pushes a held stock's review task, it could also queue its digest, so the points are ready before you open it. It's on-demand for now so the subscription is only used when asked.
- ✅ **Key points on the stock page** — shipped 2026-11-09 in the Earnings Track Record (`earnings/EarningsKeyPoints.tsx`; asks only for a report in the last 30 days). Still open: the earnings-review task's expanded row.
- ⚪ **Real guidance / call transcript.** moomoo gives no guidance numbers or call transcript, so Guidance only knows what a headline says ("raises outlook") and otherwise says unknown. A press-release / 8-K fetch would make it reliable.
- ⚪ **Past weeks.** The board follows the week shown. A "last 7 days" mode would keep Monday's view from losing Friday's after-close reports.

## Performance — follow-ups (2026-10-23)

Shipped: the browser read cache (`api/client.ts` `FRESH` / `AFFECTS` / `fresh()`), gzip, a lean
`/video_notes` list (transcripts per note), `useSignalSummaries` reuse, market-paced quote polling
(`lib/marketClock.ts` `QUOTE_POLL`) and an idle-paced offline walk.

- ⚪ **No skeleton flash on return.** `usePolling` starts empty on every mount, so a cached answer still
  shows one frame of skeleton. A keyed stale-while-revalidate (like `hooks/useCachedResource.ts`) on
  the busiest pollers would remove it.
- ✅ **Lean lessons list** — shipped 2026-11-09: `GET /lessons?brief=1` (54 KB vs 584 KB) for the
  Dashboard. Learn keeps the full list because its search looks inside every lesson; a server-side
  search would let it go brief too.
- ⚪ **Session-open catch-up.** A page left open across the US open keeps the 15-min quote pace until its
  next poll; `usePolling` could re-arm when `usTradingNow()` flips.

## Tools (2026-10-28)

Shipped phase 1: the **Tools** page (`#/tools`, `pages/ToolsPage.tsx`, one tab per tool) with the
**Growth Projector** (`components/tools/GrowthProjector.tsx`). It takes a start amount + monthly DCA +
yearly raise + fees + years (+ Today's Money / inflation, a goal) and compares S&P long-run (10%),
SPY measured, one stock, a source's calls, bank, cash and a custom rate. There are three views:
**Projection** (fixed rates), **Range** (800 block-bootstrapped futures, p10–p90) and **Real Past**
(the plan replayed over the saved months). The maths is in `lib/growth.ts`. Measured inputs come from
`services/growth_tools.py` (`/api/tools/*`) and read the saved candle cache only, so there's no quota
cost. A source = every bullish call bought at the next open, held 21 sessions, equal weight, vs SPY
over the same days. Inputs live in the browser only (`tools.growth.*`), so there's nothing to clean up.

**Growth Projector — phase 2**
- ✅ **A portfolio mix** (2026-10-28). The Portfolio Mix card (`tools/MixEditor.tsx`, `lib/growth.ts`
  `mixMonthly`) holds up to 8 tickers with weights, rebalanced yearly, monthly or never, plus presets. It is
  measured over the months all legs share, and feeds Range / Real Past like any measured line.
- ✅ **Project your real holdings** (2026-10-28). The Your Holdings card takes the account's positions,
  weighted by value, as a mix (default buy-and-hold) over the months they all share. Names with under 3
  years of saved history (`HOLD_MIN_YEARS`) are left out and listed, and the card is private on Real.
- ✅ **Withdrawal phase (retirement)** (2026-10-28). "Stop And Withdraw" stops contributions after N years,
  then takes a monthly amount, raised with inflation if chosen (`lib/growth.ts` `flowAt` / `step` /
  `monthsUntilEmpty`). The cards show "Money Lasts" (forever / empty in year X), the hero shows the pot at
  retirement, and Range gives the share of futures where the money lasts. A "Use 4% Rule" button fills the
  amount. Still open: a % of the pot instead of a fixed amount, and guardrail rules (cut spending after a
  bad year).
- ✅ **Longer S&P history** (2026-10-28). `lib/spHistory.ts` holds Damodaran's (NYU Stern) S&P 500
  yearly total returns for 1928–2025, spliced with SPY's saved months after. "S&P 500 · Since 1928" is now
  measured (10.0%/yr) rather than an assumed 10%; Range re-draws from all 1,185 months and Real Past can
  start in any year from 1928. Add each new year in January.
- ✅ **Lump sum vs DCA** (2026-10-28). The "Lump Sum Or DCA?" panel (`tools/LumpVsDca.tsx`) runs every
  start month of a measured series: all at once, or in equal slices over 3 / 6 / 12 / 24 months (the
  waiting cash earns the Bank rate), judged after 1 / 3 / 5 / 10 years. It shows the win share, typical
  and worst gaps, and a histogram. On the S&P since 1928, 12 months / 5 years: the lump sum wins 75% of
  1,126 windows, typically by +4.5%.
- ✅ **Sources, fairer** (2026-10-28). Follow A Source can hold 5 / 10 / 21 sessions and short the bearish
  calls (`growth_tools._simulate` `hold` / `shorts`, `/api/tools/source_portfolio(s)?hold=&shorts=`). Its
  default rate is "S&P + Edge": the S&P since 1928 lifted by what the calls beat SPY by over the same days,
  capped at ±10%/yr (`EDGE_CAP`, about the best long public records). Raw stays uncapped. Re-measure as
  calls grow.
- ⚪ **Saved named plans.** Needs a table plus a retention answer from the owner (ask before storing).
- ⚪ **Tax / FX.** US dividend withholding (30% for SG residents) and an SGD/USD drift scenario.

**More tools (ideas, roughly by value to this app)**
1. ✅ **Position Size & Risk** (2026-10-29, `#/tools/size`, `tools/PositionSize.tsx` + `lib/positionSize.ts`)
   — account, risk %, entry / stop (price or k × ATR(14)), target R, a max-position cap → shares, $ at
   risk, break-even win rate, R ladder; "Open In Quick Trade" prefills the floating ticket.
2. ✅ **Strategy Equity Simulator** (2026-10-30, `#/tools/equity`, `tools/EquitySim.tsx` +
   `lib/equitySim.ts`) — a measured setup from `backtest_stats/by_strategy` (30+ trades) or Custom,
   risk % of current equity, N trades, 2,000 seeded paths → typical / bad / good-luck equity, a band
   chart, worst drawdown, losing streak, chance of ruin, and the same setup at 0.5–10% risk. Only the
   win / loss counts and average R are stored, so a trade is +W R / −1R / 0R with W matching the
   measured average. Still open: draw from each trade's real R once stored.
3. ✅ **Break-Even / Average Down** (2026-10-30, `#/tools/average`, `tools/AverageDown.tsx` +
   `lib/averageDown.ts`) — pick a holding (live shares / average / price) or type one, an add-on buy by
   shares or $ → new average, break-even after fees (buy + final sell), move needed before vs after, a
   price scale, and the shares needed for a target average.
4. ✅ **Drawdown Recovery** (2026-11-09, `#/tools/drawdown`, `lib/drawdown.ts`) — gain needed, years
   at a return, S&P falls that deep since 1928 and how long they took (year-end data), holdings below cost.
5. ✅ **FIRE Number** (2026-11-09, `#/tools/fire`, `lib/fire.ts`) — spending ÷ withdrawal rate, years to
   reach it at a real return, Coast / Lean / Fat FIRE, path chart.
6. 🔴 **Dividend / DRIP Planner** — yield + dividend growth + reinvest → income per month over time;
   yield-on-cost for holdings (moomoo dividend data).
7. ✅ **Rebalancing Helper** (2026-11-09, `#/tools/rebalance`) — targets per account in the browser,
   new cash + buy-only mode, whole-share trades. A plan only.
8. ✅ **Diversification** (2026-11-09, `#/tools/correlation`, `GET /api/tools/correlation`,
   `services/correlation_tool.py`) — heat map, volatility, portfolio volatility, pairs over 0.7.
9. ⚪ **Fee Impact** — what moomoo fees (`sync_fees` data) cost per year at your trading pace.

## Privacy — Real account amounts (2026-10-28)

Shipped: the Real account's money is hidden by default (`lib/privacy.tsx`). Regions that show account
money carry `data-private`. While Real is showing and locked, `html[data-real-mask]` blurs their numbers
(index.css), and tapping one asks for the PIN. These regions are covered: the Account page, the Portfolio /
Holdings / Working Orders widgets, the stock page's Your Activity, the Watchlist P&L chip and the chart's
Your Cost label. The toggle is on the sidebar foot (eye), the Account chip, the phone's More page,
Preferences → Privacy and the Balances eye. Unlocking lasts for the browser tab (sessionStorage), so a
refresh stays shown and a new tab starts hidden.

- 🔴 **Change the PIN.** It's fixed at `REAL_PIN = '000000'` for now. Store a hash in `app_settings` with a
  Preferences → Privacy "Change PIN" (old + new), and verify it on the backend.
- 🔴 **Auto-hide after idle.** Re-lock after N minutes without input, or when the tab is hidden for a while.
- ⚪ **Mask by value, not blur.** Blur is applied in CSS over marked regions; any new panel showing account
  money must add `data-private` (or `data-money` on a plain-text number). A formatter-level `••••` would
  be leak-proof, but every money formatter would need to know the account.
- ⚪ **Daily Review / What's New text.** Task titles that name a held quantity (e.g. "you still hold 6")
  aren't masked.


## Position Analyzer (Account → Analyzer, 2026-11-06)

Shipped: per-holding trend / type / action with proof rows, hourly re-read,
Daily Review `positions` tasks and the `position` phone push
(`services/position_analyzer.py`, `components/account/PositionAnalyzer.tsx`).
Studies behind the rules: scratchpad `trendstudy.py`, `trendstudy2.py`,
`flowstudy.py` (numbers in `position_analyzer.MEASURED` / `FLOW_MEASURED`).

- ⚪ **Live track record** — log each SELL / ADD call with the price, then score
  it 20 / 60 days later (would the exit have saved money vs holding?), like
  `source_calls`. Needs a ledger table + retention decision.
- ✅ **Analyzer chip elsewhere** — shipped 2026-11-09 (`account/AnalyzerChip.tsx`): the Dashboard
  Holdings rows and a held stock's Open Position tile; plus an Auto / Manual tag on "Treat as".
- ✅ **ETF detection** — shipped 2026-11-09: `client.security_type` (moomoo basic info) says ETF;
  a plain ETF is Long-Term, a leveraged / inverse name (`LEVERAGED_NAME`) Speculative.
- ⚪ **Re-measure** — the rules were measured on survivors only (cached, still
  listed stocks). Re-run the studies yearly and when the cache grows.

---

## Data & storage — from the 2026-11-14 audit

The audit's quick wins shipped the same day: `services/housekeeping.py` (leftover
STT audio, orphan transcripts / social images, stale intraday series, candle sync
stamps on the newest bar only) and a one-off VACUUM, 184 → 149 MB. Left for later:

- ⚪ **Automatic database backup** — on hold by the owner's call. Everything lives in
  `backend/data/cache.db` and today's only backup is a manual copy (DATA_STORAGE
  cheat-sheet). Plan: a weekly `VACUUM INTO backend/data/backups/cache-<date>.db`
  from the retention loop (no network, short lock), keep the newest 4 (~600 MB,
  less zipped), and a Preferences line showing the last backup date.
- 🔴 **One statements store** — `financial_snapshots` (`services/financials_cache.py`,
  quarterly series for the Financials chart and `metric_history`) and `qmi_snapshots`
  (`services/qmi_service.py`, ~10 fiscal years for the 7-step check) each download a
  company's statements from moomoo. One parsed store both read would halve those
  calls and the space.
- 🔴 **One transcript copy** — a video's transcript sits in `data/transcripts/<id>.txt`
  (insight.py's fetch cache), in `video_notes.transcript` and in `lessons.transcript`.
  Housekeeping already drops the file once its note / lesson is gone; keeping only
  the DB copy (and letting insight.py read it back) would finish the job. A few MB.
- 🔴 **Smaller TrendFeed images** — `data/social` holds ~65 MB at the 45-day
  window, ~112 KB a JPEG. Re-encoding at save (`social_service`, e.g. 1200 px
  WebP) would save ~40 MB with no visible loss.
- 🔴 **`candles` as WITHOUT ROWID** — the table stores its primary key twice (the
  rowid table plus the autoindex). A one-time rebuild (like the old
  `migrate_candles_raw.py`, run with the backend stopped) should save roughly
  20–30 MB. Estimate, not measured.
- ⚪ **Backend features with no button left** — the frontend's only callers of
  `/lessons/{id}/email` + `/lessons/email_status` (email a lesson PDF),
  `/patterns/scan`, `/qmi/{code}` and `/trader/pending/{id}/decode` are unused
  `api/client.ts` wrappers (`emailLessonPdf`, `getLessonEmailStatus`,
  `scanPatterns`, `getQmi`, `decodeTraderPick`). Either bring a button back or
  remove wrapper + route together.
