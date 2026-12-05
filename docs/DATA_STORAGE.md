# 💾 Where your data is stored

Everything this app keeps lives **on your own devices** — nothing is uploaded
to any cloud or third party. There is one local SQLite database, two folders of
pasted screenshots next to it, plus your `.env` config; if you use the app from
a phone, that phone also holds a read-only offline copy of the reading material.
This note tells you where they are and what is inside.

> [!NOTE]
> **100% local.** One SQLite file (`backend/data/cache.db`) holds everything;
> your moomoo login is **not** stored here at all (it lives in the separate OpenD
> gateway). Nothing this app does makes an unattended outbound call.

**Contents**

- [The one file that holds your data](#-the-one-file-that-holds-your-data)
- [Getting a Note onto your phone](#-getting-a-note-onto-your-phone)
- [The phone's offline copy (not in cache.db)](#-the-phones-offline-copy-not-in-cachedb)
- [What's inside (tables)](#️-whats-inside-tables)
- [Automatic cleanup (retention)](#-automatic-cleanup-retention)
- [How to look inside it](#-how-to-look-inside-it)
- [Configuration (not data, but local too)](#️-configuration-not-data-but-local-too)
- [Backup / reset cheat-sheet](#-backup--reset-cheat-sheet)

---

## 📦 The one file that holds your data

```
C:\GitHub\moomoo-paper-dashboard\backend\data\cache.db
```

(relative to the project: `backend/data/cache.db` — set by `DB_PATH` in
`backend/.env`, default `data/cache.db`.)

Next to it you may see two helper files:

| File | What it is | Safe to delete? |
|---|---|---|
| `cache.db` | your actual data | back it up first — see below |
| `cache.db-wal` | write-ahead log (recent, not-yet-merged changes) | no — delete only when the backend is stopped |
| `cache.db-shm` | shared-memory index for the WAL | no — same as above |
| `discord_media/` | screenshots you pasted into Discord digests | no — the digests reference these files |
| `note_media/` | screenshots you pasted into Notes | no — the notes reference these files |

The `-wal` / `-shm` files are normal SQLite bookkeeping (the app runs in WAL
mode so reads never block the background sync). They fold back into `cache.db`
on a clean shutdown. **Always copy all three together** if the backend is
running, or stop the backend first so everything is flushed into `cache.db`.

## 📱 Getting a Note onto your phone

Notes live only in `cache.db` above, which a phone can't reach. The **Export**
button on the Notes page writes every note out as plain Markdown + images into
the folder named by `NOTE_EXPORT_DIR` in `backend/.env` — point it at a folder
OneDrive or Google Drive already syncs and it shows up on every device with no
extra upload step of its own. Empty/unset `NOTE_EXPORT_DIR` disables the button.
It's still true that **nothing is uploaded by this app** — the export writes a
local file; the sync client you already run does the rest. See
`NOTES_SHARING_PLAN.md` for the full design (an email-a-note option is planned
but not yet built).

## 📵 The phone's offline copy (not in cache.db)

Installed to a phone's Home Screen, the app keeps a **second copy of the reading
material** so it still opens when the PC is asleep — Insight, Consensus, Discord,
News, Mail, Learn, Source Accuracy, Notes and Fair Value. Worth knowing where it
sits, because it is the one copy of your data that is *not* in `cache.db`:

- It lives in the **browser's cache on the phone**, written by
  `frontend/public/sw.js`. Nothing is uploaded anywhere; it's a copy of responses
  your own phone already fetched over Tailscale.
- It is **not covered by the retention cleanup below** — that prunes SQLite. The
  phone's copy refreshes whenever the app reaches the PC, and is dropped by
  **Reset cache** on `/sw-check.html`, by clearing Safari website data, or by
  deleting the Home Screen icon.
- Roughly **~12 MB** (app ~6.4 MB + content). It sits unencrypted in the browser
  cache, so the **device passcode** is what protects it, not Tailscale.
- Live figures — quotes, positions, P&L, candles — are **never** stored there.

Full details in [MOBILE_ACCESS.md](MOBILE_ACCESS.md).

## 🗃️ What's inside (tables)

Open the file with any SQLite tool and you'll find:

| Table | Holds | Notes |
|---|---|---|
| `orders` | full order history for the paper **and** real accounts | permanent archive; real orders also store per-order `fee`. Never deleted, only added/updated. |
| `candles` | daily & intraday price bars (K_DAY / K_WEEK / K_15M / K_30M / K_60M) | fetched once per stock/timeframe and kept forever (moomoo rate-limits history downloads). US **extended-hours** bars (pre-market / after-hours / overnight) are cached under a separate `…_ETH` period so they never mix with the regular-session bars the detectors and backtests read — display-only, powering the stock chart's Extended Hours toggle. 1-minute every-session bars for the Blurred Picks **story clock** live under `K_1M_ALL` (anchors + the leading candidates only) and are **pruned after 45 days**. Other intraday series nobody opens for 90 days are dropped, and only the newest bar of a series keeps its `synced_at` (see Housekeeping below). The **candlestick pattern engine** (the Learn reference, the `/api/patterns` scan and the `candle_reversal` backtest) is computed on the fly from these bars — there is **no** separate patterns table. |
| `saved_backtests` | backtest results you clicked **★ Save** on | one row per ticker per run — this is *your* curated library. A row is keyed by strategy + ticker + timeframe **+ the EMA scope, quality filters, trailing stop, direction and whether the candlestick exit is on**, so runs that differ only in those settings stay side by side instead of overwriting each other. Each row also stores **every trade** of the run (`trades_json` — core fields, ~300 B each, including the candlestick pattern that fired a PATTERN exit) with a per-trade **pin** and free-text **remark** you add for later review. (The candlestick **exit** rule's on/off is part of the key — mirroring the measured board, WHICH patterns and the +1R gate are *stored and replayed* when you re-test a row but don't split it into a separate row. A `candle_reversal` run's **entry** picks — `candle_patterns` (sorted keys) and
`candle_require_trend` — are stored too and DO split rows, since a different pick is a different set of trades.) |
| `backtest_stats` | **measured** win-rate stats, recorded on **every** backtest run (not just the ones you Save) | one row per *setup* × ticker × direction, where a "setup" is the run's entry + exit + management rules (position **sizing is excluded** — it only scales P&L). Trades are keyed by entry date so re-runs update instead of double-counting, which keeps the win rate **unbiased**. Drives the Strategies-page "Measured Win Rate" strips and each stock page's "Backtest Win Rate" section. Cleared by the **Reset stats** button (all, or scoped by ticker / strategy / timeframe), never auto-pruned; rebuilds as you run more. |
| `screener_presets` | screens you saved on the Screener page | name + filter criteria as JSON. |
| `app_settings` | small cross-page preferences | a generic `key → JSON value` store. Holds `candle_exit_patterns` (the shared active set of candlestick patterns for the backtest's "Exit on Bearish Pattern" rule) and `candle_exit_presets` (named saved sets, e.g. "Top 5 Bearish"), both edited from the Backtest **and** Learn pages so they stay in sync, `dashboard_layout` (the Dashboard's widget order, favorites, sizes, hidden / collapsed — shared by the PC and the phone), `stock_layout` (the stock page's group and panel order, hidden and folded groups — set from Customize or Preferences), the stock chart's own settings: `chart_emas` / `chart_smas` (up to 6 periods each) and `chart_indicators` (Bollinger, MACD, RSI, Stochastic parameters), `learn_progress` (Learn reading progress merged from every device, each field by its max) `stock_activity_seen` (when you last marked each stock's 🔔 feed read, shared by the phone and the PC) `pattern_stats` (the Pattern Screener's measured track record, replaced whole on every Re-Measure) and `daily_routine_ran` (the date /daily last finished, which clears the routine Daily Review task). Tiny; never auto-pruned. |
| `trade_chances` | setups you track on the **Signals** page (Force Strike, Bounce family, BFB) | stage, formation / signal-bar anchor, your notes, the History reason, and each filled signal's scored result (target / stop / timeout, in R) for the Signal Record. |
| `discord_notes` | Discord digests you pasted into **Insight** | raw text + extracted highlights + assistant summaries; screenshots live in `discord_media/`. |
| `video_notes` | assistant-summarized videos (**Insight**) | transcript, summary, and structured per-ticker trade plans (the list endpoint leaves the transcript out, since it was most of a 4 MB response; a card reads it when its Transcript opens); holds every summarized video source — the YouTube channels (Nova Markets, Ridge Markets, Atlas Markets, Sunrise Finance, Harbor Stocks, Lumen Money, Talk Invest) and Meridian's daily market-wrap (jdbinvesting.com, not YouTube) — the `channel` field tells them apart, and the fast day-to-day channels share the YouTube tab. |
| `pattern_exit_stats` | the **accumulating** per-pattern *exit* good-rate, also recorded on every backtest run | one row per (pattern, strategy, timeframe, ticker). Each time a trade past +1R meets an opposing reversal, exiting on it is compared with holding to the trade's real end — GOOD when exiting beats holding, BAD when it doesn't. Signals are keyed by the trade's entry date, so a longer or overlapping re-run updates rather than double-counts. Aggregated, this is the lifetime good-exit rate the Learn exit-pattern picker reads. Reset by its own DELETE, never auto-pruned. |
| `earnings_results` | the **Earnings Track Record** | one row per past earnings report per ticker (up to the last 12): fiscal period, timing, actual vs consensus EPS and revenue (GAAP EPS — moomoo's estimate is usually adjusted), the options-implied move and IV crush, and the first-session reaction. Filled once per report by `services/earnings_track.py` (about 14 history calls on a first visit, paced 4 s apart, in the background); a past report never changes, so it is kept for good. |
| `earnings_digests` | Claude's **key points** on a stock's latest report (**Earnings → Results In**) | one row per run (`services/earnings_digest.py`): the report date and period, the status (queued → gathering → thinking → done / error), the public facts it could cite (`facts_json`), and the number-checked answer (headline, tone, guidance, points tagged Results / Guidance / Reaction / Sources / Watch). At most 25 a day. **Kept until the stock's next report:** a finished digest deletes the stock's older ones, and the Results board deletes them once it sees the stock has reported again (owner, 2026-10-23). |
| `earnings_estimates` | the consensus for **upcoming** reports, as it stood each day (track record phase 2) | one row per ticker × fiscal period × day: report date, consensus EPS and revenue. Written by a daily sweep of the watchlist + holdings calendar (next 13 weeks) and by every next-report lookup; moomoo only shows today's consensus, so this is the only way revisions ("raised 4% in 30 days") can be seen. Point-in-time, can't be rebuilt — kept for good. |
| `financial_snapshots` | the stock page's **Financials** chart series | one row per ticker × basis (year / quarter), overwritten in place (`services/financials_cache.py`). Statements change once a quarter, so the rule is: re-fetch weekly, every 12 h in the week after an earnings report (new statements land a day or two later), daily for a ticker with none (ETFs); a stale copy is served at once and refreshed in the background. Re-downloadable — safe to clear. |
| `qmi_snapshots` | the **QMI 7-step** statements | one row per ticker, overwritten in place (`services/qmi_service.py`): ~10 fiscal years of income, balance-sheet, cash-flow and key-metric fields parsed from moomoo, refreshed under the Financials rule (weekly; twice a day in the week after a report). Re-downloadable — safe to clear. |
| `qmi_results` | the **QMI Scanner** table | the latest 7-step result per ticker (JSON), overwritten on each check. A cache — safe to clear (a scan rebuilds it). |
| `qmi_verdict_log` | the **Buy Zone Record** (QMI Scanner) | one row per verdict change per ticker, with the price that day and its 1 / 3 / 6-month returns vs SPY, filled in from the cached bars. A measurement ledger like `setup_evidence` — never pruned (clearing it restarts the measurement). |
| `qmi_overrides` | your **moat ratings** (QMI Step 3) | one row per ticker you rated. **Your data** — never pruned. |
| `ai_assessments` | the **Ask About** / **Lens** answers | one row per question (`services/ask_service.py`): the question, status, the public facts the answer could cite (`facts_json` — what the card's numbers come from), the checked answer with the rule-based score snapshot it explained, and the Claude Code `session_id` of its saved transcript. Grows by at most 15 a day. **Kept 60 days** (retention cleanup, `ask`; the question's local Claude Code session file goes with it), or deleted sooner from the card's Earlier Questions list. |
| `api_cache` | restart-proof copy of slow-changing moomoo reads | key → pickled value + absolute expiry (`services/api_cache.py`, `MoomooClient._cached(persist=True)`): sector / industry (7 days; a failed read is never stored), analyst targets (12 h), earnings history and price moves (12 h), earnings-calendar pages (30 days once a day is 3+ days old and final, else 6 h), statements (6 h), a stock's moomoo plates (`plates:<code>`, 7 days) and each theme's member list (`platemem:<plate>`, a week — the theme sizes), and the last good **P&L curve** per account (`pnl_curve:<account>`, 30 days; served instantly, recomputed in the background once 10 min old, kept when a recompute fails). Also `splits:<code>` (moomoo rehab split events, re-read weekly, kept a year — never stored on a failed read) and `curve_closes:<code>` (live-feed daily closes for old holdings, 6 h). Live prices, account, positions and orders are never in it. Expired rows are pruned on write. Pure cache — safe to clear. |
| `cash_flows` | the real account's **funding record** — moomoo's cash-flow ledger | one row per cash movement (account + `cashflow_id`): clearing / settlement date, currency, moomoo's type, direction, signed amount, remark. Stored raw; deposit / FX / dividend / tax / interest / voucher / fund / trade is decided on read (`services/cash_flow_service.py` `kind`), so a better rule reclassifies history. Read one clearing date per call by a resumable background backfill from 30 days before the first order. **Never pruned** — it is the account's funding record. |
| `cash_flow_sync` | how far each account's cash-flow ledger has been read | `synced_through` (the walk resumes the next day; the last 3 days are re-read for late bookings), where it began, last error. |
| `chart_drawings` | what you drew on a chart yourself | one row per drawing: ticker, kind (`hline` / `trendline`), colour, line style, label, and the anchors — a **price** for a level, plus a second price and both **bar dates** for a trend line. Anchored to data and not to pixels or bar indexes, which is why a drawing survives zoom, pan and new bars. A price level needs no timeframe at all, so one row draws on the daily, the 60-minute and the popup chart alike; a trend line's dates snap to the nearest bar on another timeframe. Never auto-pruned. |
| `setup_evidence` | the **Read Evidence** ledger (Signal Summary phase 3) | one row per live setup the app has seen (ticker + strategy + timeframe + signal / mother bar): its plan, the supporting reads **as they stood that day** — indicator vote, fair-value discount, recent channel calls (agree / oppose, proven or not), days to earnings — and its result once scored from the cached bars (`open` → `scored` with target / stop / timeout in R, or `failed` if it never filled). Point-in-time by construction, so it can't be rebuilt; kept for good while it accumulates (see below). |
| `managed_exits` | **app-managed stop / target** exits (🛡 on the ticket / positions) | one row per protected paper position: side, optional qty, entry, current + initial stop, target, breakeven-at-R, trailing stop (% or $, with the best price seen), a time-exit date, and the watcher's state (`active` → `firing` → `fired`, or `done` / `cancelled` / `error` after 3 failed sends), the exit order id and when / why it fired. One active row per ticker. The pause switch is the `exits.paused` key in `app_settings`. Your own record — never pruned. |
| `order_plans` | the **trade journal** (order tickets; Trade Review) | one row per paper order the app placed, written right after moomoo accepts it: where it came from (`source` = signal / stock / chart / position / suggestion / alert / insight, plus a `source_ref` such as the tracked signal's id), strategy + timeframe, the planned entry / stop / target, dollars at risk, a note and tags. A closed round trip links back by its entry order id. **Your own record — never pruned.** |
| `alert_states` | when each **price alert fired** (**Alerts** page) | one row per moomoo reminder key: its last-seen enabled state and frequency, when it was last seen armed, and `fired_at` / `fired_after` once an armed ONCE reminder is seen switched off (moomoo has no fire timestamp). It also keeps each reminder's type, level and note (`reminder_type` / `value` / `note`), so a fired one can say *Price ≤ 324.00 · Ridge 支撑* and be drawn on the chart from Stock Activity. Written by the 5-minute `alert-watch` thread and every Alerts read (`services/alert_history.py`). **Self-cleaning**: a key unseen for 30 days (the reminder was deleted) is dropped. |
| `alert_suggestion_cache` | the computed **Suggested Alerts** shortlist (**Alerts** page) | one row per lookback window: the ranked levels as JSON, plus a `fingerprint` of the inputs it was built from (the newest video note in the window + the fair-value import's stamp) and an in-flight marker. Building the list is a watchlist sweep plus a quote on every followed stock — far past the browser's read timeout — so it is built in the background and the page reads this. **Replaces itself**, so it never grows and is never pruned. |
| `stock_valuation_history` | the **fair-value time series** (stock page Fair Value trend) | one row per stock **per import**: price, fair value, discount % and rating as of that `imported_at`. Written alongside each replace-on-import (a same-day re-import replaces that day's snapshot); seeded once from `stock_valuations` when it first appeared, so history starts at the 2026-09-30 import. ~500 rows a week, **kept 2 years** (retention cleanup, `valuation_history`) — it can't be rebuilt, since each import overwrites the source. |
| `stock_valuations` | the course author's **ValueSource** fair-value model for the S&P 500 (**Fair Value** page) | one row per stock: price, model fair value, discount/premium %, moat and the five-way rating, market cap, sector, return windows. **Reference data you import**, not a moomoo cache — every import **replaces the whole table**, and `imported_at` (same for the batch) is the freshness clock the weekly refresh reminder reads. Loaded from `backend/data/valuation/valuesource_export.txt` via `python scripts/insight.py valuation`. Never auto-pruned (replace-on-import means it never grows). |
| `stock_valuation_singles` | **single-stock** ValueSource fair values for any US stock (stock page, Fair Value page's **Single Lookups**) | one row per symbol: price, fair value, discount %, ValueSource's own `as_of` closing date, and — when the capture extension sent them — sector, industry, moat and the QRANK ranks. **Replaced from `backend/data/valuation/singlestock.txt`** (the file is the source of truth, de-duplicated in place to the newest response per symbol, previous copy kept as `.bak`) by `insight.py valuation-single` or `POST /api/valuation/singles/capture`. Kept apart from `stock_valuations` so the weekly import can't wipe it; a read uses whichever of the two is newer. Never auto-pruned (one row per stock you looked up). |
| `valuesource_details` | ValueSource's **quality data** per stock (the **Company Scorecard**'s Business Quality and PEG) | one row per symbol, overwritten by the next capture: `data_json` holds the QRANK ranks with their sub-ranks, the overview metrics (Altman Z, Piotroski F, margins vs 5-yr averages, PEG, growth rates…) and revenue by segment / region (`services/valuesource_details.py`, `GET /api/valuation/{code}/quality`). Written only by the capture extension. Bounded by the stocks you open on ValueSource, so **not pruned**. |
| `theme_explanations` | the AI **"why it's in this theme"** lines (stock page **Themes & Concepts**) | one row per stock × theme plate: the theme name, a one-line why and its relevance (core / partial / loose, which leads the chip order). One headless-Claude run per stock writes the whole set (`services/theme_why_service.py`, 20 stocks a day, no session file kept). **Kept 90 days** (retention cleanup, `theme_why`). |
| `theme_daily` | each theme's **index level per US trading day** (Theme Momentum widget, a theme's This Week) | one row per plate × day: level and day change, saved whenever the theme heat map is read — moomoo's heat map is today-only, so the week's move is measured against the level saved a week earlier (`themes_service.week_moves`). One small row per theme per day; **not pruned yet** (no retention set). |
| `push_subscriptions` | **Phone Notifications** (Preferences → Daily Review) | one row per device that turned push on: the browser's push endpoint + keys, the kinds it wants, when it subscribed (only items after that are pushed), last send and failures (`services/push_service.py`). A row is **deleted as soon as the push service reports the device gone** (404 / 410), or when you turn it off; the pushed-item ids live in `app_settings.push.sent`, capped at 500. The VAPID signing key is `data/push_vapid.json` (git-ignored). |
| `social_posts` | social-media sources (**Insight → TrendFeed**) | one row per Threads post: caption, New York date, the assistant's category / note / per-ticker plans (VideoPlan shape). Images are files under `data/social/<source>/<code>_<n>.jpg` (~80 KB each, ~15 a day). Setup / signal posts are copied into `source_calls`. Retention: **45 days** by posting date (the `social` cleanup module), images deleted with the row — their `source_calls` stay. |
| `trader_trades` | a followed trader's disclosed trades (**Insight → Mentor**) | one row per position from Mentor's Instagram stories: ticker, entry date (estimated from the first story it appears in), cost, shares, stop, exit date / price / reason, status (win / loss / open / closed-not-shown), the $ he reported and his story trail, and the exit watch (`watch_state` sold / trimmed / maybe_sold, `watch_note`, `watch_at`, `missing` / `last_seen` story counts — `services/trader_watch.py`). Keyed by trader + ticker + cost + entry date (he re-buys a name at the same price). The rule checks are computed from `candles` at read time, never stored. **Never pruned** — kept forever by the owner's choice (2026-10-09); it is the measured record the win rate comes from. |
| `trader_pending` | a followed trader's **blurred** new positions (**Insight → Mentor → Blurred Picks**) | one row per position he posted with the name hidden: story date, shares, cost, the price the story showed, a note, the story screenshots (files under `data/trader_media/<id>/`, deleted with a dropped pick, and 6 months after the story once the pick is no longer open); the last decode (`result_json`: candidates from one moomoo screen, scored on his pattern, + a Suggested Setup when one leads clearly); when he reveals it, the ticker and the decoder's rank for it (its hit rate); `evidence_json` = the candidates' odds from every story + the pool of every name ever listed. **Never pruned** (owner, 2026-10-09). |
| `trader_story_obs` | each later **story sighting** of a blurred pick (**📸 Story Update**) | one row per pick per story: the price his holdings screen showed, the P/L %, the US session(s) that price belongs to (from the story's "3h" / "2 days ago" age + the phone clock), blurred or the ticker it showed, the screenshot file, and `anchors_json` — the names that story showed in the clear with their prices, which time the screenshot (`services/story_clock.py`; the pick's first story keeps its own in `trader_pending.anchors_json`). Read from the screenshot by Claude (`services/trader_story.py`); a candidate whose daily bar never held the price is all but ruled out. Kept with its pick (never pruned). |
| `trader_stories` | the **Story Log**: every holdings story you upload (**Insight → Mentor**) | one row per upload, blurred or not (`services/trader_storylog.py`): the story's own date (from the screenshot's EXIF / XMP time, `taken_at`, or the "7 October" / "3h" on screen), the US session its prices belong to, Claude's read of every row (shares, cost, P/L, blurred or named) and caption, what the upload changed (`result_json`), and the screenshot under `data/trader_stories/<id>/`. `image_hash` stops the same screenshot being logged twice. The log, positions and behaviour stats are built from it at read time. **Rows never pruned** (the record of how he trades), or deleted one by one from the log; the **screenshot files** go after 6 months (`housekeeping.purge_old_mentor_images`, the owner 2026-11-18) with every value read from them kept. |
| `market_extras` | the last answer of each moomoo **data check** | one row per code × kind, overwritten by the next fetch (`services/market_extras.py`) — the panels reload a kind only past its max age, and a refresh within `MIN_REFRESH_S` is answered from this table: per stock — Morningstar rating + fair value, short interest + daily short volume, money flow, each firm's analyst rating, valuation history, revenue segments / dividends / company facts; code `MARKET` — FedWatch odds + economic calendar (`macro`) and the Dashboard's market lists (`lists`). Bounded by the stocks you check × 6, so **not pruned**. None of these calls uses the history-download quota. |
| `source_calls` | every stock call the Insight video sources made, with how it turned out (**Source Accuracy**) | one row per (video, ticker) — or (`social:<post code>`, ticker) for a TrendFeed setup / signal post, or (`trader:<id>`, ticker) for a Mentor Academy trade (a long call dated the day he bought): the stance, the reason they gave, the scored outcome at 5 / 10 / 21 trading days, the call's **stated levels** (`levels_json`: the entry / stop / target numbers read from the level card, plus the raw text) and how that plan played out as a trade (`level_json`, `services/source_levels.py`). Snapshotted out of `video_notes` **precisely because those are purged after a month** — a 21-day call would be deleted around the time it resolves, so this table outlives the digests it came from and is the track record itself. Never auto-pruned. |
| `newsletters` | monthly portfolio-letter sources (**Insight**, e.g. the course author's QMI Newsletter) | thesis summary, portfolio YTD %, named position calls, and a scored watchlist; keyed by `(source, period)`. |
| `lessons` | assistant-authored educational-video breakdowns (**Learn** page, e.g. Course Author) | a rich structured `content_json` (TL;DR, key points, frameworks, rules, data charts, Mermaid concept diagrams, stock ideas, quotes, glossary) plus the transcript; deduped on `video_id`. Evergreen knowledge, deliberately NOT part of Cross-source consensus. |
| `mail_briefs` | classified reads of your trading/investing Gmail labels (**Mail Digest** page) | one row per Gmail thread (deduped by `gmail_thread_id`); category (promo/story/strategy/stock_update/news), headline + summary + tickers. Webinars/offers also store `event_key` (groups the same event across days), `offer_kind` (free/paid/discount), `price`, `webinar_at`/`webinar_status` and `expires_at`. |
| `news_items` | cached headlines for the **News** page | refreshed ~every 12 h; deduped by link. |
| `notes` | everything you captured on the **Notes** page | your quote + comment, source link, tickers, colour, **priority level** (low/normal/important), pin, and an optional **backtest-settings block** (for notes filed under BACKTEST); screenshots in `note_media/`. |
| `task_acks` | which Daily-Review tasks you marked done | tiny; pruned after 60 days. |
| `pushed_tasks` | Daily-Review tasks pushed by the app (e.g. "review this backtest", "TSLA reported: go through it") | `items_json` holds a task's tappable lines (one per ticker in an earnings roundup). A re-push with `reopen: false` refreshes the text without re-opening a ticked task. Dated earnings reminders hide on their own (`earnings-week` after 6 days, `earnings-review` / `earnings-watch` after 5). Pruned after 14 days. |
| `sync_state` | bookkeeping — when each account last synced | not user-facing. |

`orders`, `candles`, `news_items` and `sync_state` are a **rebuildable cache**:
if you delete them the backend re-downloads them from moomoo on the next run
(slowly, because of API quotas). `saved_backtests`, `screener_presets`,
`trade_chances`, `discord_notes`, `video_notes`, `newsletters`, `lessons`,
`mail_briefs`, `source_calls`, `setup_evidence` and `notes` are **your own work** — they cannot be re-downloaded, so back them
up before wiping the database.

## 🧹 Automatic cleanup (retention)

Some modules pile up throwaway data. On app open, if anything is past its
keep-for window, a **consent prompt** lists what would go and deletes only the
modules you tick — nothing is removed without that click. Say **Not now** and it
re-asks the next day (it won't nag twice in one day). The policy lives in one
place, `backend/app/services/cleanup_service.py`:

| Module | Keeps | Judged by | Also deletes |
|---|---|---|---|
| **Mail Digest** (`mail_briefs`) | 1 month | `received_at` | — |
| **Insight** — Discord + the daily videos (`discord_notes`, `video_notes`) | 1 month* | Discord by `note_date`; videos by `created_at` (time in the app) | a removed Discord digest's `discord_media/` screenshots |
| **Insight social posts** — TrendFeed (`social_posts`) | 45 days | `posted_date` (New York) | each post's saved images in `data/social/<source>/`; its `source_calls` stay |
| **News** (`news_items`) | 2 weeks | `published_sort` / `fetched_at` | — |
| **Learn** (`lessons`) | 6 months | `created_at` (time in the app) | — |
| **Fair Value history** (`stock_valuation_history`) | 2 years | `imported_at` | — |
| **Ask / Core Assessment questions** (`ai_assessments`) | 60 days | `created_at` | its Claude Code session transcript (`~/.claude/projects/*ask-sessions/<id>.jsonl`); a question still being answered is never deleted |
| **Theme explanations** (`theme_explanations`) | 90 days | `created_at` | — |

*Videos are judged by when they were **added** (`created_at`), not the video's
publish date, so a freshly summarized old video — a backfill — isn't swept on the
next daily run. Sparse channels get a longer window via a per-channel override
(`_VIDEO_RETENTION`): **Lumen Money** (a stock-pick channel posting only 2-3× a week)
keeps **2 months** instead of 1. Insight is only offered on a **trading day**
(Mon–Fri, `_WEEKDAY_ONLY`): on a weekend the prompt leaves it out.

**Never touched by cleanup:** `newsletters` (a monthly thesis is reference, kept
forever), `chart_drawings` (levels you drew yourself — your own work, removed
only when you delete the line), `source_calls` (the sources' track record — it only becomes
meaningful as it accumulates, and the sample is small enough to keep for good),
`setup_evidence` (the same reasoning: the reads are recorded as they stood that
day and can't be re-created, and a read is only promoted once the sample is big enough),
`earnings_results` (past reports never change and re-fetching costs history quota;
a few hundred small rows), `earnings_estimates` (daily readings that can't be
re-created once the day has passed), `earnings_digests` (it cleans itself: a stock's key
points go when it reports again), `trader_stories` (the Story Log, kept for good),
`notes` and their `note_media/`, `saved_backtests`, `screener_presets`,
`app_settings`, `trade_chances`, `orders`, `candles`, `stock_valuations`
(replace-on-import, so it never accumulates), `stock_valuation_singles` (rebuilt from its
file) and `valuesource_details` (one row per stock, overwritten). `backtest_stats` and
`pattern_exit_stats` are also left alone by the auto-cleanup — each has its
**own** manual reset control instead (and rebuilds by re-running backtests). Every *new* feature that stores data should
decide whether it needs cleanup and, if so, add a row to that policy list.

### Housekeeping (no prompt)

Alongside the retention run, once a day, `services/housekeeping.py` removes what is
temporary, orphaned or re-downloadable, so it needs no consent:

| What | When it goes |
|---|---|
| Speech-to-text audio in `data/transcripts/` (`.pcm`, downloaded audio; 50–110 MB each) | older than a day (a clean run deletes its own; a crashed one used to leave it) |
| Cached transcripts (`data/transcripts/<id>.txt`) | 14 days after no summary or lesson uses that video |
| TrendFeed images in `data/social/` | when no post points to them (7-day grace) |
| Intraday series (`K_15M` / `K_30M` / `K_60M`, `…_ETH`) | the whole series, when nobody opened it for 90 days. **Daily bars are never touched** |
| `candles.synced_at` | blanked on every bar but each series' newest (only that one can still be forming; blank = final) |

## 🔍 How to look inside it

- **Easiest (GUI):** install *DB Browser for SQLite* (free, sqlitebrowser.org),
  open `backend\data\cache.db`, browse the tables.
- **Command line:** `sqlite3 backend/data/cache.db "SELECT * FROM saved_backtests;"`
- **From the app:** the **Export CSV** button on any order table writes the
  order history straight to a spreadsheet-friendly file.

## ⚙️ Configuration (not data, but local too)

```
C:\GitHub\moomoo-paper-dashboard\backend\.env
```

Your settings — OpenD host/port, which accounts to pin, USD/SGD rate, capital
base. See `backend/.env.example` for every key. There is deliberately **no
trading-environment key** here: orders are hardcoded to the paper (SIMULATE)
account and cannot be switched to live via config.

The **Learn** page's **⬇ Save as PDF** button prints a lesson through your
browser's own print engine (choose *Save as PDF* in the dialog) — text stays
selectable vector text, and the Recharts charts and Mermaid diagrams stay crisp
SVG rather than a screenshot. Nothing leaves your machine; the file is written
by the browser, not uploaded. (The old server-side "Email PDF to me" button was
retired in favour of this. The **endpoint behind it still exists** and still
reads `SMTP_*` — `POST /api/lessons/{id}/email`, gated on `settings.email_ready`
— it simply has no button any more.)

Your **price alerts** aren't in here either, and that's the point of them: the
Alerts page creates and edits them straight in **moomoo**, so they fire on your
phone through moomoo's own notifications rather than needing this dashboard to
be running. The suggested levels the page offers are derived from `video_notes`
+ `stock_valuations`; only the **computed shortlist** is stored, in
`alert_suggestion_cache`, and it replaces itself on each rebuild. An alert's
**creation date** isn't stored anywhere either — it is decoded from moomoo's
own reminder id, which has a millisecond epoch in its leading digits. Only the
**fire date** is kept locally (`alert_states`), because moomoo returns none and
it can't be recovered later.

Your moomoo **login/credentials are not stored by this app at all** — they live
in the separate **OpenD** gateway you log into. This dashboard only talks to
OpenD locally over `127.0.0.1:11111`.

## 💾 Backup / reset cheat-sheet

- **Back up everything:** stop the backend, copy `backend\data\cache.db` (and
  the `discord_media\` + `note_media\` folders) somewhere safe.
- **Reset the price/order cache but keep your saved work:** not needed normally —
  the cache self-heals. If a table looks corrupt, export the "your own work"
  tables listed above first, then delete `cache.db*` and restart.
- **Full wipe:** stop the backend, delete `cache.db`, `cache.db-wal`,
  `cache.db-shm`; the next startup rebuilds the schema and re-syncs from moomoo.
