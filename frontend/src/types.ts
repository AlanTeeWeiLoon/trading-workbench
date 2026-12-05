// Mirrors backend/app/schemas.py

export type Account = 'paper' | 'real'

/** A bell on a moving average (GET /ma_alerts): fires once when price crosses it. */
export interface MaAlert {
  id: number
  code: string
  kind: 'ema' | 'sma'
  period: number
  /** 'above' fires at/above the line, 'below' at/below */
  dir: 'above' | 'below'
  armed_at: string
  armed_price: number | null
  line_at_arm: number | null
  fired_at: string | null
  fired_price: number | null
  line_at_fire: number | null
}

/** One row of the header's Activity panel (GET /activity). */
export interface BgTask {
  id: string
  /** loop = timed watcher · job = one-off thread · script = insight.py helper */
  kind: 'loop' | 'job' | 'script'
  label: string
  detail?: string | null
  state: 'running' | 'idle' | 'done' | 'error' | 'stalled'
  stage?: string | null
  started_at?: string | null
  finished_at?: string | null
  updated_at?: string | null
  next_at?: string | null
  every_s?: number | null
  runs?: number
  done?: number | null
  total?: number | null
  unit?: string | null
  note?: string | null
  error?: string | null
  stoppable?: boolean
}

export interface BgTaskSnapshot {
  now: string
  running: number
  stalled: number
  items: BgTask[]
}

export interface Health {
  status: string
  trd_env: string // the environment ORDERS are sent to — always SIMULATE
  // strings: live universal-account ids exceed Number.MAX_SAFE_INTEGER
  paper_acc_id: string
  real_acc_id: string | null
  real_readonly: boolean
  opend_connected: boolean
  demo?: boolean // DEMO_MODE: synthetic data, orders disabled
  security_firm: string
  market: string
  base_currency: string
  usd_sgd_rate: number
}

export interface Position {
  code: string
  name: string | null
  qty: number
  can_sell_qty: number | null
  cost_price: number | null
  current_price: number | null
  market_val: number | null
  pl_val: number | null
  pl_ratio: number | null
  today_pl_val: number | null // day's P&L (last trading session)
  currency: string | null
  // cost_price / pl_val / pl_ratio are on the AVERAGE-cost basis; moomoo's
  // diluted cost (past realized P&L spread over the remaining shares) is here.
  diluted_cost?: number | null
  diluted_pl_val?: number | null
  diluted_pl_ratio?: number | null
  realized_pl?: number | null
}

/** A paper order to place. The backend has no way to target any other
 *  account — POST /order is hardlocked to the SIMULATE environment. */
export type OrderSource =
  | 'signal'
  | 'stock'
  | 'chart'
  | 'position'
  | 'suggestion'
  | 'alert'
  | 'insight'
  | 'watchlist'
  | 'screener'
  | 'strategy'
  | 'api'

/** The trade-journal entry written with an order (T4): why it was placed. */
export interface OrderPlanIn {
  source: OrderSource
  source_ref?: string | null
  strategy_id?: string | null
  timeframe?: string | null
  entry?: number | null
  stop?: number | null
  target?: number | null
  risk_usd?: number | null
  note?: string | null
  tags?: string[]
}

export interface OrderPlan extends OrderPlanIn {
  order_id: string
  created_at: string
  code: string
  side: string
  qty: number
  order_type: string
  limit_price: number | null
  tags: string[]
}

/** An app-managed stop / target on a paper position (roadmap T3). */
export interface ManagedExit {
  id: number
  code: string
  long: boolean
  qty: number | null
  entry: number | null
  stop: number | null
  initial_stop: number | null
  target: number | null
  breakeven_at_r: number | null
  trail_type: 'pct' | 'amount' | 'r' | null
  trail_value: number | null
  trail_activate_r: number | null
  trail_on_close: boolean
  high_water: number | null
  time_exit_date: string | null
  status: 'active' | 'firing' | 'fired' | 'done' | 'cancelled' | 'error'
  seen_position: boolean
  fired_reason: string | null
  fired_at: string | null
  fired_price: number | null
  exit_order_id: string | null
  last_error: string | null
  errors: number
  source_order_id: string | null
  created_at: string
  updated_at: string | null
}

export interface ManagedExitIn {
  code: string
  long: boolean
  qty?: number | null
  entry?: number | null
  stop?: number | null
  target?: number | null
  breakeven_at_r?: number | null
  trail_type?: 'pct' | 'amount' | 'r' | null
  trail_value?: number | null
  trail_activate_r?: number | null
  trail_on_close?: boolean
  time_exit_date?: string | null
  source_order_id?: string | null
}

export interface PaperOrderIn {
  code: string
  side: 'BUY' | 'SELL'
  qty: number
  order_type: 'LIMIT' | 'MARKET'
  price?: number | null
  plan?: OrderPlanIn
}

/** What the PAPER account can trade in one code at one price (shares). */
export interface MaxTradeQty {
  code: string
  price: number
  max_cash_buy: number | null
  max_cash_and_margin_buy: number | null
  max_position_sell: number | null
  max_sell_short: number | null
  max_buy_back: number | null
}

export interface PaperOrderOut {
  order_id: string
  order_status: string | null
  code: string | null
  trd_side: string | null
  qty: number | null
  price: number | null
  trd_env: string // echoed back so the UI can prove SIMULATE
}

export interface WatchlistItem {
  code: string
  name: string | null
}

export interface WatchlistGroup {
  name: string
  items: WatchlistItem[]
  error?: string | null
}

export interface OrderRow {
  order_id: string
  account: Account
  code: string
  stock_name: string | null
  trd_side: string
  order_type: string | null
  order_status: string | null
  qty: number | null
  price: number | null
  dealt_qty: number | null
  dealt_avg_price: number | null
  create_time: string | null
  updated_time: string | null
}

export interface CandlePoint {
  time: string // 'YYYY-MM-DD'
  open: number | null
  high: number | null
  low: number | null
  close: number | null
  volume: number | null
}

export interface Quote {
  code: string
  name: string | null
  last_price: number | null
  prev_close: number | null
  change_pct: number | null // (last − prev_close) / prev_close × 100
  open: number | null
  high: number | null
  low: number | null
  volume: number | null
  turnover: number | null
  turnover_rate: number | null
  amplitude: number | null
  market_val: number | null // total market cap
  pe_ttm: number | null
  pb: number | null
  eps: number | null
  dividend_yield: number | null // TTM %
  week52_high: number | null
  week52_low: number | null
  listing_date: string | null
  // US extended-hours snapshot (null outside pre/after sessions or non-US).
  // change_% is measured against the regular-session close.
  pre_price: number | null
  pre_change_val: number | null
  pre_change_pct: number | null
  after_price: number | null
  after_change_val: number | null
  after_change_pct: number | null
  roe: number | null // return on equity %
  moat: 'WIDE' | 'NARROW' | 'NONE' | null // heuristic moat estimate from ROE
  /** What the security is — 'etf' from moomoo's fund flag, 'index' from the
   *  index code shape. The stock page drops company-only panels otherwise. */
  kind?: 'stock' | 'etf' | 'index'
  etf_aum?: number | null // assets under management, USD
  etf_nav?: number | null // net asset value per unit (often the prior close)
  etf_premium_pct?: number | null // price vs NAV, %; + = premium
  etf_dividend_yield?: number | null // distribution yield, %
  etf_units?: number | null // units outstanding
  etf_asset_class?: string | null
}

export interface AccountSummary {
  account: Account
  cash: number | null
  total_assets: number | null
  market_val: number | null
  currency: string | null
}

export type ScreenerUniverse = 'market' | 'fair_value' | `theme:${string}`

export interface StockInfo {
  code: string
  quote: Quote
  industry: string | null // moomoo INDUSTRY plate (null for ETFs)
  concepts: string[] // CONCEPT/theme plates
  themes: ThemeTag[] // real themes, most specific first
  baskets: ThemeTag[] // famous portfolios / market lists it's in
}

/** A moomoo theme / basket (concept plate). */
export interface ThemeTag {
  code: string // plate code, e.g. US.LIST2548
  name: string
  size: number | null // member count, null until first fetched
  kind?: 'theme' | 'basket' | null
  why?: string | null // AI-written, once the stock's themes are explained
  relevance?: ThemeRelevance | null
}

export type ThemeRelevance = 'core' | 'partial' | 'loose'

export interface ThemeWhyStatus {
  state: 'none' | 'running' | 'done' | 'error'
  error: string | null
  items: { plate_code: string; why: string; relevance: ThemeRelevance; created_at: string }[]
  created_at: string | null
  used_today: number
  daily_cap: number
}

export interface ThemeNewsItem {
  title: string
  source: string | null
  date: string | null // YYYY-MM-DD
  url: string | null
  mentions: boolean // the headline names the stock
}

export interface ThemeMember {
  code: string
  name: string | null
  price: number | null
  change_pct: number | null
  market_val: number | null
  pe_ttm: number | null
  range52_pos: number | null // 0 = 52-week low, 1 = high
  fair_value: number | null
  fair_discount: number | null // % vs fair value (+ = above)
  fair_bucket: string | null
  perf_ytd: number | null // from the weekly ValueSource import
  sector: string | null
}

export interface ThemeDetail {
  code: string
  name: string
  size: number
  avg_change_pct: number | null
  up: number
  down: number
  members: ThemeMember[]
  description: string | null // moomoo's own note on the theme
  rank: number | null // by today's move, 1 = hottest
  rank_of: number | null
  week_pct: number | null
}

export interface ThemeMomentum {
  code: string
  name: string
  kind: 'theme' | 'basket'
  change_pct: number | null
  week_pct: number | null // vs the level saved a week ago (null until a week is saved)
  up: number
  down: number
  leader: string | null
  size: number | null
}

export interface ThemeExposure {
  total_value: number
  covered_pct: number
  pending: string[] // holdings whose themes are still being read
  positions: number
  themes: { code: string; name: string; value: number; pct: number; stocks: string[] }[]
}

export interface ThemePeer {
  code: string
  name: string | null
  count: number
  shared: string[]
}

export interface FinancialPoint {
  period: string // e.g. '2025/FY' or '2026/Q2'
  value: number | null
  yoy: number | null // year-over-year growth %
}

export interface FinancialSeries {
  basis: 'year' | 'quarter'
  periods: string[] // oldest → newest
  currency: string | null
  // keys: revenue, gross_profit, net_income, eps, ocf, fcf
  metrics: Record<string, FinancialPoint[]>
}

export interface EarningsBeat {
  date: string
  period: string | null
  eps_actual: number | null
  eps_predict: number | null
  revenue_actual: number | null
  revenue_predict: number | null
  eps_beat: boolean | null
  revenue_beat: boolean | null
}

export interface AnalystConsensus {
  target_high: number | null
  target_avg: number | null
  target_low: number | null
  rating: number | null // 1 (strong sell) … 5 (strong buy)
  total: number | null // number of analysts
  buy: number | null // % of ratings
  hold: number | null
  sell: number | null
}

export interface EarningsTrackReport {
  /** null: a quarter moomoo's report list skips, filled from the statements */
  date: string | null
  period: string | null
  pub_type: string | null
  eps_actual: number | null
  eps_est: number | null
  eps_surprise: number | null
  rev_actual: number | null
  rev_est: number | null
  rev_surprise: number | null
  implied_move: number | null // options-implied move, in %
  reaction: number | null // first session after, fraction
  basis_gap: boolean // GAAP EPS 'miss' with revenue in line: likely one-off charges
  source?: 'statements' | null // actuals only, from the quarterly statements
}
export interface EarningsTally {
  n: number
  beat: number
  met: number
  missed: number
  beat_rate: number | null
  avg_surprise: number | null
  median_surprise: number | null
}
export interface EarningsNext {
  date: string
  period: string | null
  pub_type: string | null
  eps_est: number | null
  rev_est: number | null
  eps_yoy: number | null
  rev_yoy: number | null
  eps_if_usual: number | null
  rev_if_usual: number | null
  // phase 2: revisions of this report's consensus (fraction vs N days ago)
  est_since: string | null
  est_points: number
  eps_rev_7d: number | null
  eps_rev_30d: number | null
  eps_rev_90d: number | null
  rev_rev_7d: number | null
  rev_rev_30d: number | null
  rev_rev_90d: number | null
  est_history: { as_of: string; eps_est: number | null; rev_est: number | null }[]
}
/** GET /api/earnings/track/{code} - the Earnings Track Record. */
export interface EarningsTrack {
  code: string
  filling: boolean
  reports: EarningsTrackReport[]
  stats: {
    eps: EarningsTally
    rev: EarningsTally
    double_beats: number
    both_n: number
    reaction_n: number
    up_after: number
    avg_abs_reaction: number | null
    avg_implied_move: number | null
    beyond_implied: number
    implied_n: number
    beat_but_fell: number
    typical_move: number | null
    atr_pct: number | null
    gap_risk: { ratio: number; down_past: number; worse_than_1_5r: number } | null
    gap_risk_n: number
    eps_comparable: boolean
    basis_gaps: number
    base_eps_beat: number
    base_rev_beat: number
  }
  next: EarningsNext | null
}

export interface EarningsInfo {
  code: string
  next_date: string | null
  last: EarningsBeat | null
  analyst: AnalystConsensus | null
}

// ---- earnings calendar (weekly board + per-stock detail) ----
export type EarningsVerdict =
  | 'double_beat'
  | 'single_beat'
  | 'double_miss'
  | 'beat'
  | 'miss'
  | 'reported'
  | 'pending'

export interface EarningsCalItem {
  code: string
  symbol: string
  name: string | null
  date: string | null
  timing: 'before' | 'after' | 'regular'
  period: string | null
  market_cap: number | null
  iv: number | null
  held: boolean
  watched: boolean
  notable: boolean
  released: boolean
  eps_actual: number | null
  eps_predict: number | null
  revenue_actual: number | null
  revenue_predict: number | null
  eps_surprise_pct: number | null
  revenue_surprise_pct: number | null
  eps_beat: boolean | null
  revenue_beat: boolean | null
  verdict: EarningsVerdict
}

/** Claude's key points on one stock's latest report (Earnings → Results). */
export interface EarningsDigestPoint {
  topic: 'Results' | 'Guidance' | 'Reaction' | 'Sources' | 'Watch'
  text: string
}
export interface EarningsDigest {
  id: number
  code: string
  report_date: string | null
  period: string | null
  status: 'queued' | 'gathering' | 'thinking' | 'done' | 'error'
  created_at: string
  finished_at: string | null
  answer: {
    headline: string
    tone: 'bullish' | 'bearish' | 'mixed'
    guidance: 'raised' | 'maintained' | 'cut' | 'none' | 'unknown'
    points: EarningsDigestPoint[]
  } | null
  removed: number
  error: string | null
}
export interface EarningsDigestStatus {
  ready: boolean
  reason: string | null
  used_today: number
  cap: number
  queued: number
  model: string
}

export interface EarningsDay {
  date: string
  weekday: string
  before: EarningsCalItem[]
  after: EarningsCalItem[]
  regular: EarningsCalItem[]
}

export interface EarningsWeek {
  week_start: string
  week_end: string
  days: EarningsDay[]
  counts: Record<string, number>
}

export interface EarningsReactionPoint {
  period: string | null
  date: string | null
  reaction_pct: number | null
}

export interface EarningsLatest {
  date: string | null
  period: string | null
  eps_actual: number | null
  eps_predict: number | null
  revenue_actual: number | null
  revenue_predict: number | null
  eps_beat: boolean | null
  revenue_beat: boolean | null
  eps_surprise_pct: number | null
  revenue_surprise_pct: number | null
  verdict: EarningsVerdict | null
  reaction_pct: number | null
  yoy_revenue: number | null // already a percent (12.07 == +12.07%)
  yoy_eps: number | null
}

export interface EarningsStockDetail {
  code: string
  symbol: string
  name: string | null
  next_date: string | null
  latest: EarningsLatest | null
  highlights: string[]
  history: EarningsReactionPoint[]
  analyst: AnalystConsensus | null
  summarize_prompt: string
}

export interface StrategyDef {
  id: string
  name: string
  style: string // e.g. "Swing trading"
  direction: 'LONG' | 'SHORT' | 'BOTH'
  summary: string
  timeframes: string[]
  formation: string[]
  context: string[]
  entry_trigger: string[]
  screener_criteria: string[]
  management: string[]
  screener_spec: ScreenerSpec | null
  status: Record<string, boolean> // defined / screener / backtest / signals / paper_exec
}

export interface ScreenerFilter {
  family: 'simple' | 'accumulate' | 'financial' | 'indicator' | 'pattern' | 'extra' // extra = applied after the scan (dividends, fair value)
  field?: string | null
  min?: number | null
  max?: number | null
  quarter?: string | null
  days?: number | null // accumulate fields: N-day window (default 1)
  field1?: string | null
  field2?: string | null
  relation?: string | null
  value?: number | null
  ktype?: string | null // indicator / pattern: K_60M | K_DAY | K_WEEK | K_MON
}

export interface ScreenerSpec {
  market: 'US' | 'SG'
  filters: ScreenerFilter[]
  begin?: number
  num?: number
  sort_field?: string | null // moomoo sorts on one field
  sort_dir?: 'ASC' | 'DESC'
  universe?: ScreenerUniverse // fair_value = the ValueSource S&P 500 list, priced live; theme:<plate> = one theme's members
}

/** One-click Quick Screen (backend app/screener_quick.py). */
export interface QuickScreen {
  id: string
  category: string
  art: string
  name: string
  blurb: string
  how: string
  filters: ScreenerFilter[]
  sort_field: string | null
  sort_dir: 'ASC' | 'DESC'
  universe?: ScreenerUniverse
}
export interface QuickScreenCatalog {
  categories: { id: string; label: string; blurb: string }[]
  screens: QuickScreen[]
}

export interface ScreenerRow {
  code: string
  name: string | null
  values: Record<string, number>
}

export interface ScreenerResult {
  all_count: number
  last_page: boolean
  rows: ScreenerRow[]
  scanned?: number | null // extra conditions: candidates checked
  capped?: boolean // the candidate scan hit its cap
  ignored?: string[] // conditions the fair-value list couldn't apply
}

/** Thirty Turn / Bounce setups among screen results — saved candles only. */
export interface ScreenerSetupHit {
  code: string
  strategy: 'thirty_turn' | 'bounce'
  direction: 'LONG' | 'SHORT'
  date: string
  entry: number | null
  stop: number | null
  target: number | null
  valid: boolean
  detail: string
}
export interface ScreenerSetups {
  checked: number
  no_data: string[]
  stale: string[]
  hits: ScreenerSetupHit[]
}

/** moomoo's historical-K-line download quota (distinct stocks). One slot per
 *  NEW stock a scan downloads; cached names re-scan free. */
export interface HistoryQuota {
  used: number
  remain: number
  total: number
}

export interface ScreenerPreset {
  id: number
  name: string
  spec: ScreenerSpec
}

export interface FsMatch {
  code: string
  timeframe: string
  mother_date: string
  strike_date: string // bar with the lowest false-break low
  exe_date: string
  exe_bar: string // PIN / ICE_CREAM / MARK_UP
  bars_used: number
  mother_high: number
  mother_low: number
  strike_low: number // stop reference
  close: number // entry reference (exe close)
  target: number | null // entry + 2R
  contexts: string[] // TEST_20SMA / TEST_50SMA / TEST_200SMA / FORCE_BOTTOM
  valid: boolean
  prior_low: number | null // force-bottom: first bottom's low
  prior_low_date: string | null // force-bottom: first bottom's date
}

/** Backtest / chart timeframes. Intraday steps are native moomoo K-lines;
 *  WEEK is resampled from the daily cache. */
export type Timeframe = '15m' | '30m' | '60m' | 'DAY' | 'WEEK'

// Trade Chances → Signals
export type SetupStage =
  | 'WATCHING'
  | 'ARMED'
  | 'TRIGGERED'
  | 'FAILED'
  | 'EXPIRED'
  | 'NONE'

/** Order + trade plan of a tracked Bounce / BFB signal (backend
 *  services/signal_tracker.py). Force Strike keeps its own `FsMatch`. */
export interface SignalPlan {
  strategy_id: string
  direction: 'LONG' | 'SHORT'
  signal_date: string // confirmation / breakout bar = the tracking anchor
  entry: number // fill price once filled (a gap fills at the open), else planned
  planned_entry: number
  stop: number
  target: number | null
  target_r: number
  entry_mode: 'stop' | 'close'
  fill_date: string | null
  label: string // e.g. "Pin bar off the 50 EMA"
  contexts: string[]
  valid: boolean
  /** why the plan can't be traded as drawn (its target is at or below zero) */
  unworkable?: string | null
}

export type TrackableStrategy =
  | 'bullish_force_strike'
  | 'bounce'
  | 'bounce_basic'
  | 'bounce_aggressive'
  | 'breakout_from_base'
  | 'thirty_turn'

export interface SetupState {
  code: string
  timeframe: string
  stage: SetupStage
  note: string
  as_of: string | null
  mother_date: string | null
  mother_high: number | null
  mother_low: number | null
  strike_low: number | null
  strike_date: string | null
  contexts: string[]
  prior_low: number | null
  prior_low_date: string | null
  match: FsMatch | null // full trade plan when TRIGGERED
  bars_since_exe: number | null // TRIGGERED only: freshness
  stopped_out: boolean // TRIGGERED only: price already hit the stop
  /** TRIGGERED only: the plan level reached FIRST after the EXE (a bar
   *  touching both counts as the stop); null = still open. */
  hit?: 'stop' | 'target' | null
  hit_date?: string | null
  last_close?: number | null // newest bar's close
  /** Bounce / BFB only: the order + trade plan and the raw match (chart). */
  plan?: SignalPlan | null
  bounce?: BounceMatch | null
  bfb?: BfbMatch | null
}

export interface TradeChance {
  id: number
  created_at: string
  updated_at: string | null
  strategy_id: string
  code: string
  timeframe: string
  context_key: string | null
  note: string | null
  dismissed: boolean
  outcome: string | null // removed | traded | failed | expired | stopped | target
  last_checked: string | null
  /** Scored result of a filled signal (frozen once decided). */
  result?: 'target' | 'stop' | 'timeout' | null
  result_r?: number | null
  result_date?: string | null
  /** Restored from History: stays on the live list even though it resolved. */
  pinned?: boolean
  state: SetupState
}

/** One strategy that fires on a suggested setup, with what Track needs. */
export interface SuggestedStrategy {
  strategy_id: TrackableStrategy
  stage: SetupStage
  entry: number | null
  stop: number | null
  target: number | null
  valid: boolean
  bars_since: number | null
  anchor_signal_date: string | null
  anchor_mother_date: string | null
  anchor_mother_low: number | null
}

/** A fresh, untracked setup on a watchlist ticker (POST /trade_chances/suggest). */
export interface SetupSuggestion {
  code: string
  timeframe: 'DAY' | 'WEEK'
  signal_date: string
  direction: 'LONG' | 'SHORT'
  label: string
  stage: SetupStage
  last_close: number | null
  strategies: SuggestedStrategy[]
}

/** Track record of one strategy's filled tracked signals. */
export interface SignalRecordRow {
  strategy_id: string
  signals: number
  open: number
  resolved: number
  wins: number
  losses: number
  targets: number
  stops: number
  timeouts: number
  win_rate: number | null
  avg_r: number | null
  total_r: number
}

export interface SignalRecord {
  all: SignalRecordRow[]
  traded: SignalRecordRow[]
  horizon: Record<string, number>
}

export interface TradeChanceIn {
  code: string
  timeframe: 'DAY' | 'WEEK'
  context_key?: string | null
  note?: string | null
  anchor_mother_date?: string | null
  anchor_mother_low?: number | null
  strategy_id?: TrackableStrategy
  /** Bounce / BFB: follow the signal printed on this bar. */
  anchor_signal_date?: string | null
}

/** Signal Summary (backend services/signal_summary.py): one verdict per
 *  ticker from its live setup, the setup's measured edge and the blockers. */
export type SummaryVerdict = 'READY' | 'WAIT' | 'CAUTION' | 'NO_SETUP'

export interface SummarySetup {
  strategy_id: TrackableStrategy
  strategy: string
  label: string
  timeframe: 'DAY' | 'WEEK'
  direction: 'LONG' | 'SHORT'
  stage: SetupStage
  entry: number | null
  stop: number | null
  target: number | null
  signal_date: string | null
  bars_since: number | null
  valid: boolean
  tracked: boolean
  chance_id: number | null
  anchor_signal_date: string | null
  anchor_mother_date: string | null
  anchor_mother_low: number | null
  last_close: number | null
  as_of: string | null
  verdict: Exclude<SummaryVerdict, 'NO_SETUP'> | null
  blockers: string[] // why this setup is CAUTION
  unworkable?: string | null // the plan can't be traded as drawn
}

export interface SummaryEdge {
  status: 'proven' | 'weak' | 'unproven' | 'negative'
  all_trades: number
  all_win_rate: number | null
  all_avg_r: number | null
  code_trades: number
  code_win_rate: number | null
  code_avg_r: number | null
  live_resolved: number
  live_wins: number
  live_avg_r: number | null
}

export interface SummaryRead {
  key: string // indicators | source:<name> | fair_value
  label: string
  value: string
  tone: 'pro' | 'con' | 'neutral'
  measured: boolean // only measured reads have a proven effect on results
  note: string
}

/** Read Evidence ledger roll-up (backend services/evidence_service.py). */
export interface EvidenceBucket {
  key: 'fav' | 'mid' | 'bad'
  label: string
  n: number
  win_rate: number | null
  avg_r: number | null
  ci: number | null
}

export interface EvidenceRead {
  read: 'indicators' | 'fair_value' | 'channels' | 'earnings'
  label: string
  status: 'collecting' | 'helps' | 'no_effect' | 'backwards'
  note: string
  buckets: EvidenceBucket[]
}

export interface EvidenceReport {
  total: number
  scored: number
  open: number
  failed: number
  since: string | null
  min_n: number
  reads: EvidenceRead[]
}

export interface SignalSummary {
  code: string
  verdict: SummaryVerdict
  headline: string
  setup: SummarySetup | null
  others: SummarySetup[]
  edge: SummaryEdge | null
  blockers: string[]
  reads: SummaryRead[]
  /** the Read Evidence ledger, once for the whole reads list */
  ledger_note?: string | null
  as_of: string | null
}

// Discord Digest — pasted channel messages + no-AI highlights + a summary.
export interface DiscordHighlights {
  tickers: string[]
  links: string[]
  keywords: string[]
  lines: number
  key_points: string[] // messages from the Sifu (Course Author)
}

export interface DiscordNote {
  id: number
  created_at: string
  updated_at: string | null
  note_date: string
  channel_label: string | null
  raw_text: string
  summary: string | null
  images: string[] // served image URLs
  highlights: DiscordHighlights
}

export interface DiscordNoteIn {
  note_date: string
  channel_label?: string | null
  raw_text: string
  summary?: string | null
  images?: string[] // base64 data URLs to store
}

// Video insights — assistant-summarized YouTube finance videos (e.g. Nova Markets).
/** A social-media Insight post (GET /social) — TrendFeed on Threads. */
/* A followed trader's disclosed trades (Mentor's Instagram), each entry measured
 * against his rules from cached bars — GET /trader/{trader}. */
export interface TraderRuleCheck {
  ok: boolean
  value: string
}
export interface TraderTrade {
  id: number
  trader: string
  code: string
  name: string | null
  entry_date: string
  date_estimated: boolean
  entry_price: number
  qty: number | null
  size: number | null
  stop_price: number | null
  stop_pct: number | null
  exit_date: string | null
  exit_price: number | null
  exit_reason: string | null
  status: 'open' | 'win' | 'loss' | 'closed'
  result_pct: number | null
  pnl: number | null
  revealed_date: string | null
  note: string | null
  /** exit watch from his stories: sold (caption) | trimmed | maybe_sold (missing) */
  watch_state?: 'sold' | 'trimmed' | 'maybe_sold' | null
  watch_note?: string | null
  watch_at?: string | null
  last_seen?: string | null
  measured: {
    rules: Record<string, TraderRuleCheck>
    score: number
    peak_pct: number
    trough_pct: number
    last_close: number
    last_date: string
  } | null
  thirty_turn?: ThirtyTurnCheck | null
  /** his posts about this trade (Journal trade reviews / recaps), newest first */
  reflections?: TraderReflection[]
}
export interface TraderReflection {
  id: number
  kind: JournalKind
  date: string | null
  summary: string | null
  lesson: string | null
  outcome: 'win' | 'loss' | 'open' | null
  pnl_usd: number | null
}
export type JournalKind = 'trade_review' | 'monthly_recap' | 'market_view' | 'other'
/** One of his posts that isn't a holdings screen (services/trader_journal.py). */
export interface JournalEntry {
  id: number
  ids: number[]
  kind: JournalKind
  date: string | null
  date_unknown: boolean
  caption: string | null
  images: string[]
  summary: string | null
  lesson: string | null
  tickers: string[]
  outcome: 'win' | 'loss' | 'open' | null
  pnl_usd: number | null
  month: string | null
  ytd_return_pct: number | null
  pnl_text: string | null
  sectors_bullish: string[]
  sectors_bearish: string[]
  watch: string[]
  trade_ids: number[]
}
export interface EarningsHabitSide {
  n: number
  wins: number
  losses: number
  win_rate: number | null
  avg_pct: number | null
  trades: { id: number; code: string; status: string; result_pct: number | null }[]
}
export interface TraderJournal {
  entries: JournalEntry[]
  recaps: { month: string; ytd_return_pct: number | null; pnl_text: string | null; id: number }[]
  hot: { sectors: { sector: string; since: string; post: number }[]; days: number }
  earnings: {
    held: EarningsHabitSide
    avoided: EarningsHabitSide
    unchecked: number
    open_through: { id: number; code: string }[]
    checked_codes: number
  } | null
}
/** Would the Thirty Turn strategy have taken this entry? (thirty_turn_service.verify_entry) */
export interface ThirtyTurnCheck {
  status: 'match' | 'near' | 'early' | 'miss'
  rules: Record<string, boolean>
  failed: string[]
  signal_date?: string
  offset?: number
  valid?: boolean
  entry?: number
  entry_gap_pct?: number
}
export interface ThirtyTurnBucket {
  n: number
  wins: number
  losses: number
  win_rate: number | null
  avg_pct: number | null
  avg_entry_gap_pct: number | null
}
export interface TraderRuleStat {
  key: string
  label: string
  hint: string
  hits: number
  of: number
  win_hits: number
  loss_hits: number
  met_win_rate: number | null
  met_n: number
  unmet_win_rate: number | null
  unmet_n: number
}
export interface TraderBoard {
  trader: string
  summary: {
    trades: number
    known: number
    wins: number
    losses: number
    open: number
    win_rate: number | null
    avg_win_pct: number | null
    avg_loss_pct: number | null
    payoff: number | null
    rules: TraderRuleStat[]
  }
  trades: TraderTrade[]
  rule_defs: { key: string; label: string; hint: string }[]
  thirty_turn?: {
    match: ThirtyTurnBucket
    near: ThirtyTurnBucket
    early: ThirtyTurnBucket
    miss: ThirtyTurnBucket
    miss_reasons: { rule: string; n: number }[]
    checked: number
  }
}
/* A blurred new pick and its decoded candidates — GET /trader/{trader}/pending. */
export interface DecodeCheck {
  ok: boolean | null
  value: string
}
export interface DecodeCandidate {
  code: string
  name: string | null
  price: number
  score: number
  met: number
  of: number
  checks: Record<string, DecodeCheck>
}
export interface DecodeSuggestion {
  code: string
  name: string | null
  entry: number
  stop: number
  target: number
  rr: number | null
  why: string
}
export interface TraderPick {
  id: number
  trader: string
  story_date: string
  qty: number | null
  cost: number
  last_price: number | null
  note: string | null
  images: string[]
  status: 'open' | 'revealed' | 'dropped'
  revealed_code: string | null
  revealed_rank: number | null
  decoded_at: string | null
  result: {
    decoded_at: string
    band: [number, number]
    screened: number
    size: number | null
    candidates: DecodeCandidate[]
    suggestion: DecodeSuggestion | null
  } | null
  evidence: StoryEvidence | null
}
/** The candidates' odds from every story's price (services/trader_story.py). */
export interface StoryCheck {
  ok: boolean | null
  detail: string
  date: string | null
  price: number | null
  timed?: boolean // checked to the cent at the story-clock minutes
  /** timed, and a few cents off: our feed's prints differ from his screen. Still counts for the name */
  near?: boolean
  /** the leveraged-twin check (no date / price): co-movement with an underlying */
  twin?: boolean
  /** the blurred name's visible letters ("sd...") fit this candidate's name or not (services/trader_namehint.py) */
  name_hint?: boolean
}
export interface StoryCandidate {
  code: string
  name: string | null
  score: number
  prob: number
  matched: number
  missed: number
  /** no price data for any story (e.g. an OTC name moomoo won't quote) */
  unchecked?: boolean
  checks: StoryCheck[]
  /** his pattern checks from saved daily bars, for a front-runner today's screen no longer lists */
  pattern?: (DecodeCandidate & { asof: string }) | null
  /** a 2x / 3x ETF on one of his names, and how its moves track that name */
  twin?: {
    underlying: string
    mult: number
    status: 'match' | 'mismatch' | 'unread'
    fit: { beta: number; corr: number; moves: number; under_move: number } | null
  } | null
}
export interface StoryObservation {
  sessions: string[]
  price: number
  pnl_pct: number | null
  first: boolean
  image?: string | null
  name?: string | null
  /** story clock: when the screenshot was taken, from the names shown in the clear */
  clock?: { at: string; session: string; fit: number; trusted: boolean; anchors: string[] } | null
}
export interface StoryEvidence {
  computed_at: string
  stories: number
  observations: StoryObservation[]
  candidates: StoryCandidate[]
  other_prob: number
  status: 'open' | 'near_certain' | 'confirmed'
  confirmed: string | null
}
export interface StoryUploadResult {
  sessions: string[]
  posted_at: string | null
  read: { posted_ago: string | null; clock: string | null; caption?: string | null }
  summary: {
    matched: number[]
    revealed: { id: number; code: string; rank: number | null }[]
    new: number[]
    known: string[]
    skipped: unknown[]
    touched: number[]
    /** what the upload was: a holdings story, or a post for the Journal */
    kind?: 'holdings' | JournalKind
    story_date?: string | null
  }
  picks: TraderPick[]
}
export type ActivityKind =
  | 'alert' | 'insight' | 'social' | 'news' | 'order' | 'exit' | 'fairvalue' | 'signal'
  | 'setup' | 'earnings' | 'mentor' | 'note' | 'lens' | 'qmi' | 'mail'
export interface ActivityItem {
  id: string
  kind: ActivityKind
  at: string // UTC ISO
  title: string
  detail: string
  tone: 'up' | 'down' | 'warn' | 'neutral'
  href: string | null
  /** a fired price alert's level (Show on Chart) */
  level?: number | null
  /** the day the event is ABOUT, when it differs from `at` (a source call's video date) */
  date?: string | null
}
/** The feed across many tickers (POST /stock_activity/batch). */
export interface ActivityBatch {
  days: number
  unread: Record<string, number>
  total: number
  items: (ActivityItem & { code: string; unread: boolean })[]
}
export interface StockActivityFeed {
  code: string
  days: number
  seen_at: string | null
  items: ActivityItem[]
  /** next earnings report / ex-dividend within 60 days */
  upcoming?: { kind: 'earnings' | 'dividend'; date: string; title: string; detail: string }[]
}

export type StoryMoveKind = 'opened' | 'added' | 'trimmed' | 'gone'
export interface StoryMove {
  key: string // the ticker, or 'cost 7.50' for a blurred row nobody has named yet
  kind: StoryMoveKind
  blurred: boolean
  qty: number | null
  from_qty?: number | null
  said?: string | null // his caption line that announced the sale
  cost: number | null
  price: number | null
  pnl_pct: number | null
}
export interface StoryRowRead {
  ticker: string | null
  blurred: boolean
  qty: number | null
  cost: number | null
  price: number | null
  pnl_pct: number | null
}
export interface StoryLogEntry {
  id: number
  story_date: string | null // the day he posted it
  taken_at: string | null // when the screenshot was taken
  session: string | null
  sessions: string[]
  posted_at: string | null
  created_at: string
  image: string | null
  images?: string[]
  /** holdings stories fill the grid; posts (trade_review / recap / view) are the Journal */
  kind?: 'holdings' | JournalKind
  read: { posted_ago: string | null; clock: string | null; caption?: string | null; rows?: StoryRowRead[] }
  moves: StoryMove[]
  duplicate: boolean
  full: boolean
}
export interface TraderStoryLog {
  stories: StoryLogEntry[]
  holding: string[]
  timeline: Record<string, { session: string | null; story: number; qty: number | null; price: number | null; pnl_pct: number | null }[]>
  stats: Record<StoryMoveKind, { count: number; avg_pnl_pct: number | null }>
}

export interface TraderPicks {
  pending: TraderPick[]
  accuracy: { revealed: number; top1: number; top3: number }
}

export interface TraderBar {
  d: string
  o: number
  h: number
  l: number
  c: number
  v: number
  e20: number
  e30: number
  e50: number
  e150: number
}

export interface SocialPost {
  code: string
  source: string
  platform: string
  url: string
  posted_at: string
  posted_date: string // New York date
  text: string | null
  alt: string | null
  media_type: number | null
  images: { file: string; src: string; width: number | null; height: number | null }[]
  like_count: number | null
  category: string | null // setup | signal | list | view | news | education | promo | meme
  summary: string | null
  plans: VideoPlan[]
  classified_at: string | null
}

export interface VideoPlan {
  code: string // market-prefixed, e.g. US.NFLX
  name: string | null
  stance: string // bullish | bearish | neutral | watch
  support: string | null
  resistance: string | null
  entry: string | null // the entry the presenter is targeting
  stop: string | null
  note: string | null
}

export interface VideoNote {
  id: number
  created_at: string
  updated_at: string | null
  source: string
  channel: string | null
  video_id: string
  url: string
  title: string
  published: string | null
  thumbnail: string | null
  summary: string | null
  transcript: string | null
  /** the list leaves the transcript out; getVideoTranscript(id) reads it */
  has_transcript?: boolean
  plans: VideoPlan[]
  tickers: string[]
}

// Monthly portfolio-letter sources (e.g. the course author's QMI Newsletter) — deliberately
// NOT fed into Cross-source consensus (see ConsensusItem below): a monthly thesis
// isn't the same signal as two fast sources agreeing within days.
export interface NewsletterPosition {
  code: string // market-prefixed, e.g. US.BABA
  name: string | null
  group: string | null // optional cluster label, e.g. a sector, for the watchlist
  pct: number | null // contextual: YTD return, or discount-to-fair-value
  stance: string | null // free text, the author's own words
  note: string | null
}

export interface NewsletterNote {
  id: number
  created_at: string
  updated_at: string | null
  source: string
  period: string // "2026-07"
  published: string | null
  title: string | null
  summary: string
  portfolio_ytd_pct: number | null
  positions: NewsletterPosition[]
  watchlist: NewsletterPosition[]
}

// Mail Digest — a standalone module (own sidebar page, not an Insight source)
// summarizing daily trading/investing Gmail labels. Deduped on gmail_thread_id.
export type MailBriefCategory = 'promo' | 'story' | 'strategy' | 'stock_update' | 'news'

export interface MailBrief {
  id: number
  created_at: string
  updated_at: string | null
  gmail_thread_id: string
  label: string // raw Gmail sub-label, e.g. "Trading/Simply Wall St"
  category: MailBriefCategory
  received_at: string // YYYY-MM-DD
  sender: string | null
  subject: string | null
  headline: string
  summary: string | null
  tickers: string[]
  webinar_at: string | null // ISO datetime, only if a genuine future date was stated
  webinar_status: 'upcoming' | 'past' | null
  link: string | null
  // Webinar/offer extras (promo). event_key groups the same event across days.
  event_key: string | null
  offer_kind: 'free' | 'paid' | 'discount' | null
  price: string | null // free text: "Free", "$497", "50% off"
  expires_at: string | null // YYYY-MM-DD registration deadline / offer expiry
}

// Cross-source consensus — a ticker flagged by >1 source within a tight window.
export interface ConsensusSource {
  source: string
  kind: string // discord | youtube | social
  stance: string | null // bullish|bearish|neutral|watch (videos) | mentioned (discord)
  note: string | null
  date: string | null
  url: string | null
}

export interface ConsensusItem {
  code: string // US.SYM
  symbol: string
  name: string | null
  source_count: number
  latest_date: string | null
  span_days: number
  sources: ConsensusSource[]
}

// ---- Source Accuracy (were the Insight sources' calls followed by the move?) ----
export interface SourceCallHorizon {
  horizon: number // trading days
  outcome: string // hit | miss | flat | pending
  resolved_date: string | null
  move_pct: number | null // signed, so a correct bearish call is positive
  bench_pct: number | null // US.SPY over the same window, signed the same way
  excess_pct: number | null // move_pct - bench_pct
  terminal_pct: number | null // return at the window END (same signing); null until it elapses
  terminal_date: string | null
}

export interface SourceCall {
  id: number
  source: string
  video_id: string
  url: string | null
  code: string // market-prefixed, e.g. US.NVDA
  symbol: string
  name: string | null
  call_date: string // YYYY-MM-DD
  stance: string // bullish | bearish | neutral | watch
  note: string | null // the reason the source gave
  entry_date: string | null
  entry_price: number | null
  atr_pct: number | null
  skip_reason: string | null // set = never scoreable (not merely unresolved)
  horizons: SourceCallHorizon[]
  stated_levels?: { entries: number[]; stop: number; target: number | null; raw: Record<string, string> } | null
  level_result?: LevelResult | null
  /** the call's level card, when the calls were asked for one ticker */
  levels?: { support: string | null; resistance: string | null; entry: string | null; stop: string | null; note: string | null } | null
}

export interface SourceScoreCell {
  horizon: number
  scored: number // hits + misses — the win-rate denominator (flat excluded)
  hits: number
  misses: number
  flat: number
  pending: number
  win_rate: number | null // 0..1
  wilson_lo: number | null // 95% interval — small samples say little
  wilson_hi: number | null
  beat_market: number
  beat_market_rate: number | null // 0..1
  avg_excess_pct: number | null
}

/** One call's stated levels played as a trade (backend services/source_levels.py). */
export interface LevelResult {
  o: 'target' | 'stop' | 'expired' | 'open' | 'waiting' | 'nofill' | 'bad' | string
  e?: number
  s?: number
  t?: number | null
  t2r?: boolean // no target named: 2R assumed
  m?: boolean // no usable entry named: the next open
  fd?: string
  fp?: number
  d?: string
  r?: number
  why?: string
}
export interface SourceLevelsScore {
  plans: number
  bad: number
  decided: number
  nofill: number
  open: number
  fill_pct: number | null
  target_pct: number | null
  stop_pct: number | null
  avg_r: number | null
  base_target_pct: number | null
  base_avg_r: number | null
  edge: number | null
  enough: boolean
}
export interface SourceScore {
  source: string
  calls: number // every call, including watch/neutral
  directional: number
  unique_tickers: number
  first_call: string | null
  last_call: string | null
  overall: SourceScoreCell[]
  bullish: SourceScoreCell[]
  bearish: SourceScoreCell[]
  levels?: SourceLevelsScore | null
}

export interface SourceScoreboard {
  horizons: number[]
  min_scored: number // sample gate below which a source isn't ranked
  collapse_repeats: boolean
  sources: SourceScore[]
  total_calls: number
  total_scored: number
  last_resolved_at: string | null
}

export interface SourceCallResolveResult {
  evaluated: number
  skipped: number
  pending: number
  errors: string[]
}

// Popular financial news (moomoo), refreshed ~every 12h.
export interface NewsItem {
  id: number
  published_raw: string | null
  published_sort: string | null
  source: string | null
  title: string
  link: string
  tickers: string[]
  sentiment: 'good' | 'bad' | 'neutral'
  view_count: number
  analysis: string | null
}

export interface BacktestRequest {
  codes: string[]
  timeframe: Timeframe
  start_date: string
  end_date?: string | null
  position_size: number
  require_context: boolean
  target_r: number
  // Target behaviour: 100 = full exit (default), 0 = no target (trail/stop run
  // the trade), between = scale-out % banked at the target, rest trails.
  target_scale_pct?: number
  // Position sizing: 'notional' = deploy position_size; 'risk' = size so a full
  // stop loses risk_dollars (= 1R). Stop source: 'strategy' vs ATR-based.
  sizing?: 'notional' | 'risk'
  risk_dollars?: number
  stop_source?: 'strategy' | 'atr'
  stop_atr_mult?: number
  stop_atr_period?: number
  breakeven: boolean
  max_hold_bars: number
  direction?: 'LONG' | 'SHORT' | 'BOTH' // bounce only; FS is LONG anyway
  emas?: BounceEma[] // bounce only; omitted / empty = every EMA
  bounce_filters?: BounceFilter[] // bounce only; omitted / empty = no filter
  include_near?: boolean // bounce only: also count near-EMA pullbacks (default off)
  // candle_reversal only — which patterns to trade + the preceding-trend gate.
  candle_patterns?: string[]
  candle_require_trend?: boolean
  // Candlestick EXIT — any strategy. Close on an OPPOSING reversal pattern.
  candle_exit?: boolean
  candle_exit_patterns?: string[] // which opposing patterns fire it; empty = all
  candle_exit_after_1r?: boolean // only arm once the trade has reached +1R
  // Trailing stop — any strategy. See backend/app/services/exits.py.
  trail_mode?: TrailMode
  trail_r?: number
  trail_atr_mult?: number
  trail_atr_period?: number
  trail_pct?: number
  trail_dollar?: number
  trail_ma?: number
  trail_swing?: number
  trail_activate_r?: number
  trail_on_close?: boolean
}

/** How good it would be to EXIT on a given candlestick pattern, measured over a
 *  setup's baseline run. good = holding would decay to BE/stop; bad = holding
 *  would reach the target. Drives the exit-pattern picker's per-pattern scores. */
export interface PatternExitQuality {
  key: string
  name_en: string
  direction: CandleDir
  signals: number // trades where the pattern printed as a candidate exit (past +1R)
  good: number
  bad: number
  neutral: number
  good_rate: number | null // good / (good + bad)
  avg_r_saved: number | null // mean (exit R − held R): net R the exit adds on average
}

/** How to trail a winner. 'off' = plain target/stop/breakeven exit. */
export type TrailMode = 'off' | 'r' | 'atr' | 'percent' | 'dollar' | 'ma' | 'structure'

/** Optional quality screens on a bounce signal. None are required by default —
 *  each one is opt-in so a backtest can measure what it is actually worth. */
export type BounceFilter =
  | 'STOCH'
  | 'MACD'
  | 'STRONG_CONFIRM'
  | 'REQUIRE_TESTED'
  | 'SKIP_CHOP'
  | 'CHOP_BUFFER'
  | 'SKIP_ALL_COILS'
  | 'MARKET_REGIME'
  | 'RS_LEADER'
  | 'VOLUME_CONFIRM'
  | 'ADX_TREND'
  | 'ATR_STOP_FLOOR'

/** The EMAs a bounce may be traded off (mirrors `_BOUNCE_EMAS` in the
 *  backend's bounce_service). */
export type BounceEma = 'EMA18' | 'EMA50' | 'EMA100' | 'EMA150' | 'EMA200'

export interface BounceMatch {
  code: string
  timeframe: string
  direction: 'LONG' | 'SHORT'
  ema: string // EMA18 / EMA50 / EMA100 / EMA150 / EMA200 (the tested MA)
  ema_value: number
  pattern: string // PIN / TWO_CANDLE / TRADE_THROUGH
  reversal_date: string
  confirm_date: string
  reversal_low: number
  reversal_high: number
  confirm_low: number
  confirm_high: number
  entry: number
  stop: number
  stop_kind: string // SL1_CONFIRM / SL2_REVERSAL
  target: number | null
  stoch_k: number | null
  stoch_d: number | null
  atr: number | null
  contexts: string[] // STOCH_OS|STOCH_OB / MACD_OK / EMA_TESTED_2X / WAVE_TREND / RISK_1_1p5_ATR
  valid: boolean
  wave_pivots: PricePoint[] // swing lows/highs the wave-trend check compared (last 2 decide it)
  ema_touches: PricePoint[] // prior touches of the tested EMA (EMA_TESTED_2X evidence)
}

/** A (date, price) marker the chart plots for a criteria overlay. */
export interface PricePoint {
  date: string
  price: number
}

/** One Thirty Turn signal (Mentor's EMA30 playbook, services/thirty_turn_service.py). */
export interface ThirtyTurnMatch {
  code: string
  timeframe: string
  direction: 'LONG'
  signal_date: string
  touch_date: string
  close: number
  prior_high: number
  ema20: number
  ema30: number
  ema50: number
  ema150: number
  pullback_low: number
  high_52w: number
  off_high_pct: number
  atr_pct: number
  to_ema20_pct: number
  momentum_pct: number
  entry: number
  stop: number
  target: number
  risk_pct: number
  contexts: string[]
  valid: boolean
}

export interface BfbMatch {
  code: string
  timeframe: string
  direction: 'LONG'
  base_start_date: string // first touch of the resistance
  base_end_date: string // bar before the breakout candle
  base_bars: number
  resistance: number // flat-top level (stop = 1.5 ATR below it)
  base_low: number
  touches: number // swing highs that tagged the resistance (≥3)
  resistance_touches: PricePoint[] // the swing-high points that tagged R
  breakout_date: string
  breakout_open: number
  breakout_close: number
  breakout_high: number // entry reference
  ema20: number
  ema40: number | null
  atr: number
  entry: number
  stop: number
  target: number | null
  contexts: string[] // UPTREND_EMA / UPTREND_SMA50 / UPTREND_SMA200 / MOM_FORCE / MOM_MACD / MOM_SAR
  valid: boolean
}

export interface BacktestTrade {
  code: string
  direction: 'LONG' | 'SHORT'
  entry_date: string
  entry_price: number
  exit_date: string
  exit_price: number
  qty: number
  pnl: number
  pnl_pct: number
  r_multiple: number
  exit_reason: string // TARGET / STOP / BREAKEVEN / TIME / EOD
  bars_held: number
  stop_price: number // initial protective stop
  target_price: number // take-profit at target_r × R
  exit_stop: number // where the stop actually stood at exit (BE/trail moves it)
  peak_price: number // best price reached while open (MFE)
  trail_giveback_pct: number | null // TRAIL only: % given back from the peak
  // Scale-out first leg: % banked at the target + where/when. Null = exited whole.
  scale_out_pct: number | null
  scale_price: number | null
  scale_date: string | null
  // PATTERN exit only: the candlestick pattern that triggered it (key + name).
  exit_pattern: string | null
  exit_pattern_name: string | null
  signal: FsMatch | null
  bounce_signal: BounceMatch | null
  bfb_signal: BfbMatch | null
  tt_signal?: ThirtyTurnMatch | null
}

export interface EquityPoint {
  date: string
  equity: number
}

export interface BacktestByStock {
  code: string
  trades: number
  wins: number
  losses: number
  win_rate: number | null
  net_pnl: number
  return_pct: number
  profit_factor: number | null
  avg_r: number | null
  max_drawdown: number
  annualized_pct: number | null
}

/** One saved per-ticker backtest result (run params + that ticker's metrics). */
export interface SavedBacktest {
  id: number
  created_at: string
  strategy_id: string
  code: string
  timeframe: string
  start_date: string
  end_date: string | null
  position_size: number
  target_r: number
  target_scale_pct: number // 100 = full exit, 0 = no target, between = scale-out %
  sizing: 'notional' | 'risk' // position-sizing model
  risk_dollars: number // fixed $ risk per trade when sizing = 'risk'
  stop_source: 'strategy' | 'atr' // where the stop comes from
  stop_atr_mult: number // ATR multiple for the ATR stop
  stop_atr_period: number // ATR period for the ATR stop
  breakeven: boolean
  max_hold_bars: number
  require_context: boolean
  emas: string | null // bounce only: comma-joined EMA scope; null = all of them
  bounce_filters: string | null // bounce only: comma-joined context filters
  include_near?: boolean // bounce only: near-EMA setup included in the run
  trail: string | null // trailing-stop settings of the run, e.g. "r 1.0R @1R close"
  direction: string | null // side(s) traded (LONG/SHORT/BOTH); null = long-only strategy
  candle_exit: boolean // candlestick exit rule on/off — part of the saved-run identity
  candle_exit_patterns: string | null // comma-joined selected exit patterns; null = all opposing
  candle_exit_after_1r: boolean // exit only arms after +1R (canonical true when off)
  candle_patterns?: string | null // candle_reversal entry picks, comma-joined sorted; null = all
  candle_require_trend?: boolean // candle_reversal preceding-trend gate (default true)
  saved_trades: SavedTrade[] // this ticker's trades kept with the run, with remarks/pins
  trades: number
  wins: number
  losses: number
  win_rate: number | null
  net_pnl: number
  return_pct: number
  profit_factor: number | null
  avg_r: number | null
  max_drawdown: number
  annualized_pct: number | null
}

/** One trade kept with a saved backtest — core numbers plus a user remark/pin.
 *  Mirrors the backend SavedTrade (the heavy formation signal is not stored). */
export interface SavedTrade {
  code: string
  direction: 'LONG' | 'SHORT'
  entry_date: string
  entry_price: number
  exit_date: string
  exit_price: number
  qty: number
  pnl: number
  pnl_pct: number
  r_multiple: number
  exit_reason: string
  bars_held: number
  stop_price: number
  target_price: number
  exit_stop: number
  peak_price: number
  trail_giveback_pct: number | null
  scale_out_pct: number | null
  scale_price: number | null
  scale_date: string | null
  exit_pattern: string | null
  exit_pattern_name: string | null
  remark: string | null
  pinned: boolean
}

export type SavedBacktestIn = Omit<SavedBacktest, 'id' | 'created_at'>

export interface BacktestSummary {
  trades: number
  wins: number
  losses: number
  win_rate: number | null
  net_pnl: number
  profit_factor: number | null
  avg_win: number | null
  avg_loss: number | null
  avg_r: number | null
  max_drawdown: number
  position_size: number
  return_pct: number // net_pnl / position_size × 100
  annualized_pct: number | null // CAGR over the tested window
}

export interface BacktestResult {
  summary: BacktestSummary
  by_stock: BacktestByStock[]
  trades: BacktestTrade[]
  equity_curve: EquityPoint[]
}

// ---- Measured win-rate stats (auto-recorded on every backtest run) ----------
export interface BacktestStatSetup {
  signature: string
  label: string
  trades: number
  wins: number
  losses: number
  win_rate: number | null
  avg_r: number | null
  last_run_at: string
  best: boolean
  first_entry: string | null // span of actual trades (first → last entry date)
  last_entry: string | null
}

export interface BacktestStatByStock {
  strategy_id: string
  direction: 'LONG' | 'SHORT'
  timeframe: string
  trades: number
  wins: number
  win_rate: number | null
  best_label: string | null
  best_win_rate: number | null
  first_entry: string | null // earliest / latest actual trade across setups
  last_entry: string | null
  setups: BacktestStatSetup[]
}

export interface BacktestStatByStrategy {
  strategy_id: string
  direction: 'LONG' | 'SHORT'
  trades: number
  wins: number
  losses: number
  win_rate: number | null
  avg_r: number | null
  stocks: number
  top_code: string | null
  top_win_rate: number | null
  top_trades: number | null
}

/** One stock in a strategy's measured win-rate ranking — the proven-name
 *  fallback tier for the Strategies page's live recommendations. */
export interface TopStock {
  code: string
  trades: number
  wins: number
  win_rate: number | null
}

/** One EMA's pooled win rate + expectancy on a timeframe, from isolated
 *  per-EMA backtests — feeds the Strategies page's "which EMA works best" board. */
export interface EmaRank {
  ema: string // EMA18 | EMA50 | EMA100 | EMA150 | EMA200
  trades: number
  wins: number
  win_rate: number | null
  avg_r: number | null
}

export interface EmaRankingTf {
  timeframe: string
  rows: EmaRank[] // best expectancy (avg R) first
}

export interface Alert {
  code: string
  /** moomoo's id — a STRING because the keys are int64 and a JS number would
   *  round 1763715912130575717 to ...600, addressing the wrong reminder. */
  key: string | null
  name: string | null
  reminder_type: string | null // e.g. PRICE_UP, PRICE_DOWN
  freq: string | null // ONCE / EVERY_DAY / ALWAYS
  value: number | null
  enabled: boolean | null
  note: string | null
  last_price: number | null // latest snapshot price for % distance
  /** When the alert was created, as ISO-8601 UTC. moomoo returns no such
   *  field; the backend decodes it from the key, whose leading 13 digits are a
   *  millisecond epoch. Null when the key doesn't fit that shape. */
  created_at: string | null
  /** When a ONCE alert fired (ISO UTC) — noticed by the backend's alert watch
   *  when an armed reminder turned itself off, so it's when that was SEEN;
   *  the real fire time is in (fired_after, fired_at]. Null when unknown. */
  fired_at?: string | null
  fired_after?: string | null
}

/** A level worth an alert, from the analyst plans and/or the fair-value
 *  import. `confluence` means both pointed at the same level. */
export interface AlertSuggestion {
  code: string
  name: string | null
  value: number
  reminder_type: string
  kind: 'support' | 'resistance' | 'fair_value'
  reason: string
  sources: string[]
  last_price: number | null
  distance_pct: number | null
  confluence: boolean
}

/** A write the Alerts page applies to its own list the moment moomoo accepts
 *  it — instead of refetching, which blanked the whole page. `alert` is the
 *  row as it was (for the toast's wording); `patch` is what changed. */
export type AlertChange =
  | { kind: 'added'; alert: Alert }
  | { kind: 'patched'; alert: Alert; patch: Partial<Alert> }
  | { kind: 'removed'; alert: Alert }

/** The Suggested Alerts panel's payload. A wrapper rather than a bare list
 *  because the list is served from a server-side cache that may be rebuilding:
 *  building the shortlist takes about a minute, so the panel shows what it has
 *  and says how old it is instead of waiting (and timing out). */
/** One ticker's Technical Signals read: six daily-bar checks voting bullish
 *  (+1) / bearish (-1) / neutral (0). Backend: services/tech_signals.py. */
export interface TechCheck {
  key: string
  label: string
  vote: -1 | 0 | 1
  state: string
  detail: string
}

export interface TechSignal {
  code: string
  available: boolean // false = not enough cached daily history
  stale: boolean // newest cached bar too old to trust
  as_of: string | null
  verdict: string | null
  tone: -1 | 0 | 1
  net: number
  bulls: number
  bears: number
  checks: TechCheck[]
  price: number | null
  day_pct: number | null
  rsi: number | null
  macd: number | null
  signal: number | null
  spark: number[]
  spark_sma: (number | null)[]
}

export interface AlertSuggestionFeed {
  items: AlertSuggestion[]
  generated_at: string | null // ISO UTC; null before the first build
  building: boolean // a rebuild is running right now
  stale: boolean // the levels changed, or the prices aged out
  error: string | null // the last rebuild's failure, if it had one
}

/** A new price reminder. Only the four PRICE types are offered — moomoo's
 *  volume/turnover reminders carry rounding rules this UI doesn't explain. */
export interface AlertIn {
  code: string
  reminder_type: string
  freq: string
  value: number
  note?: string | null
}

/** Edit one reminder. Omitted fields are left alone; `reminder_type` is
 *  required alongside any value/note/freq change because moomoo's MODIFY
 *  rewrites the reminder wholesale. */
export interface AlertPatch {
  value?: number
  note?: string | null
  freq?: string
  enabled?: boolean
  reminder_type?: string
}

export interface PnlCurvePoint {
  date: string // 'YYYY-MM-DD'
  realized: number // cumulative realized P&L up to this date
  unrealized: number // lots open today, valued at this date's close
  total: number
  yield_pct: number | null // total / BASE_CAPITAL × 100; null when unset
  base?: number | null // net deposits as of this day (USD), else BASE_CAPITAL
  income?: number
}

export interface ClosedTrade {
  code: string
  name: string | null
  qty: number
  direction: 'LONG' | 'SHORT'
  entry_price: number
  exit_price: number
  entry_time: string | null
  exit_time: string | null
  pnl: number
  entry_order_id?: string | null // links to the trade journal (order_plans)
  exit_order_id?: string | null
}

export interface SymbolStats {
  code: string
  name: string | null
  realized_pnl: number
  closed_trades: number
  wins: number
  losses: number
  win_rate: number | null
  open_qty: number
}

export interface LedgerSummary {
  realized_pnl: number
  fees_total: number | null // known fees (real only); P&L is already net of them
  closed_trades: number
  wins: number
  losses: number
  win_rate: number | null
  avg_win: number | null
  avg_loss: number | null
  profit_factor: number | null
  last_sync_utc: string | null
}

export interface LedgerResponse {
  summary: LedgerSummary
  by_symbol: SymbolStats[]
}

// ---- Daily Review tasks (header task center) ----

export type TaskCategory =
  | 'routine'
  | 'signals'
  | 'valuation'
  | 'backtest'
  | 'insight'
  | 'learn'
  | 'earnings'
  | 'alerts'
  | 'mail'
  | 'news'
  | 'orders'
  | 'trader'
  | 'patterns'
  | 'activity'
  | 'positions'

/** A row inside a task (a roundup's ticker), tappable when it has an href. */
export interface TaskLine {
  label: string
  text?: string | null
  tone?: 'up' | 'down' | 'neutral'
  href?: string | null
}

export interface TaskItem {
  key: string
  category: TaskCategory
  title: string
  detail: string | null
  href: string | null
  created_at: string | null
  done: boolean
  items?: TaskLine[]
}

export interface TasksResponse {
  date: string
  open_count: number
  done_count: number
  tasks: TaskItem[]
  just_completed?: string[] // titles auto-completed by a dwell call (for a toast)
}

// ---- Data cleanup (retention) ----

export interface CleanupModule {
  key: string // 'mail' | 'insight' | 'news' | 'learn'
  label: string
  period: string // e.g. "2 weeks"
  eligible: number // rows older than the cutoff
  total: number
  cutoff: string // YYYY-MM-DD boundary
  oldest: string | null
}

export interface CleanupPreview {
  modules: CleanupModule[]
  eligible_total: number
}

export interface CleanupResult {
  deleted: Record<string, number>
  files_removed: number
  total: number
}

// ---- Notes (capture anything, from anywhere) ----

export type NoteColor = 'default' | 'idea' | 'warning' | 'bullish' | 'bearish'
export type NoteLevel = 'low' | 'normal' | 'important'

export interface Note {
  id: number
  created_at: string
  updated_at: string | null
  title: string | null
  body: string
  quote: string | null
  source_label: string | null
  source_href: string | null
  backtest_settings: string | null
  tickers: string[]
  images: string[]
  color: NoteColor
  level: NoteLevel
  pinned: boolean
}

export interface NoteIn {
  title?: string | null
  body?: string
  quote?: string | null
  source_label?: string | null
  source_href?: string | null
  backtest_settings?: string | null
  tickers?: string[]
  images?: string[]
  color?: NoteColor
  level?: NoteLevel
  pinned?: boolean
}

// ---- Lessons (educational videos, e.g. Course Author) → the Learn page ----

export interface LessonPoint {
  title: string
  detail: string
  icon?: string | null
}
export interface LessonStep {
  label: string
  detail?: string | null
}
export interface LessonFramework {
  title: string
  steps: LessonStep[]
}
export interface LessonPrinciple {
  rule: string
  why?: string | null
}
export interface LessonChartPoint {
  x: string | number
  y: number
}
export interface LessonSeries {
  name: string
  color?: string | null
  points: LessonChartPoint[]
}
export interface LessonChart {
  title: string
  kind: 'line' | 'area' | 'bar'
  x_label?: string | null
  y_label?: string | null
  y_prefix?: string | null
  y_suffix?: string | null
  series: LessonSeries[]
  note?: string | null
}
export interface LessonDiagram {
  title?: string | null
  mermaid: string
}
export interface LessonLevel {
  label: string
  price: number
}
export interface LessonStockIdea {
  code: string
  name?: string | null
  bias?: 'bullish' | 'bearish' | 'neutral' | null
  thesis: string
  levels: LessonLevel[]
}
export interface LessonGlossaryItem {
  term: string
  definition: string
}
export interface LessonRelated {
  label: string
  href: string
  note?: string | null
}
export interface LessonFormula {
  name: string
  formula: string
  rule?: string | null
  note?: string | null
  example?: string | null
}
export interface LessonTable {
  title: string
  columns: string[]
  rows: string[][]
  note?: string | null
}
export interface LessonQuizItem {
  question: string
  options: string[]
  answer: number
  explain?: string | null
}
export interface LessonContent {
  tldr: string
  category?: string | null
  featured?: boolean
  /** a multi-lesson course this lesson belongs to, ordered by `order` */
  course?: string | null
  order?: number | null
  formulas?: LessonFormula[]
  tables?: LessonTable[]
  quiz?: LessonQuizItem[]
  tags: string[]
  key_points: LessonPoint[]
  frameworks: LessonFramework[]
  principles: LessonPrinciple[]
  charts: LessonChart[]
  diagrams: LessonDiagram[]
  stock_ideas: LessonStockIdea[]
  related?: LessonRelated[]
  quotes: string[]
  glossary: LessonGlossaryItem[]
  takeaways: string[]
  /** 2-4 headline numbers, tiles under the TL;DR */
  stats?: LessonStat[]
  /** a story told in steps (a student's case, a year in review) */
  journey?: LessonJourneyStep[]
  journey_title?: string | null
}
export interface LessonStat {
  value: string
  label: string
  tone?: 'up' | 'down' | 'neutral'
}
export interface LessonJourneyStep {
  when?: string
  title: string
  detail?: string
  tone?: 'up' | 'down' | 'neutral'
}
export interface Lesson {
  id: number
  created_at: string
  updated_at?: string | null
  channel: string
  source: string
  video_id: string
  url: string
  title: string
  published?: string | null
  duration?: string | null
  thumbnail?: string | null
  content: LessonContent
}

// ---- Candlestick patterns (Learn reference + screener scan) ----
export type CandleDir = 'bullish' | 'bearish'
export type CandleCat = 'single' | 'dual' | 'triple' | 'multi'
export type CandleRole = 'setup' | 'signal' | 'confirm' | 'context'
export interface CandleBar {
  o: number
  h: number
  l: number
  c: number
  label?: string | null
  role?: CandleRole | null
}
export interface CandleGuide {
  kind: 'support' | 'resistance' | 'neckline' | 'mid' | 'ema'
  price: number
  label?: string | null
}
export interface CandleAnnotation {
  at: number
  text: string
  part?: 'upper' | 'lower' | 'body' | 'top' | 'bottom' | null
}
export interface CandleDiagramSpec {
  candles: CandleBar[]
  guides: CandleGuide[]
  annotations: CandleAnnotation[]
}
export interface CandlePatternDef {
  key: string
  name_en: string
  name_zh: string
  aka: string[]
  direction: CandleDir
  category: CandleCat
  span: number
  trend: 'down' | 'up'
  summary: string
  formation: string[]
  detection: string[]
  how_to_spot: string[]
  diagram: CandleDiagramSpec
  shadow_role: 'key' | 'bonus' | 'ignored'
  shadow_note: string
}
// The four EMA-test reversal shapes the Bounce detector recognises.
export interface BounceShapeDef {
  key: string // pin | two_candle | trade_through | reclaim
  detector_key: string // PIN | TWO_CANDLE | TRADE_THROUGH | RECLAIM
  name: string
  summary: string
  formation: string[]
  detection: string[]
  how_to_spot: string[]
  documented: boolean
  diagram: CandleDiagramSpec
}
export interface BounceShapeStat {
  key: string
  trades: number
  wins: number
  win_rate: number | null
  avg_r: number | null
}
export interface BounceShapeStats {
  from_runs: number
  total_trades: number
  shapes: BounceShapeStat[]
}
export interface CandlePatternHit {
  key: string
  name_en: string
  direction: CandleDir
  category: CandleCat
  span: number
  date: string
  trend: string
  strong: boolean
  contexts: string[]
  bars: CandleBar[]
}
export interface CandleScanRequest {
  codes: string[]
  timeframe?: 'DAY' | 'WEEK'
  keys?: string[]
  require_trend?: boolean
  within?: number
}
export interface CandleScanRow {
  code: string
  name?: string | null
  hits: CandlePatternHit[]
}

/** One OHLC bar the Chart Scan sends to /patterns/scan_bars. */
export interface ScanBar {
  date: string
  o: number
  h: number
  l: number
  c: number
}
/** A pattern match over a supplied bar series, anchored to end_index so the
 *  Chart Scan page can annotate the precise candle(s). */
/** One past strategy signal on a stock (the chart's Signals markers). */
export interface ChartSignal {
  strategy: 'thirty_turn' | 'bounce' | 'breakout_from_base' | 'bullish_force_strike'
  date: string
  direction: 'LONG' | 'SHORT'
  entry: number | null
  stop: number | null
  target: number | null
  valid: boolean
  note: string
  /** the EMA period it played off (Bounce, Thirty Turn) */
  ema?: number | null
}

export interface CandleScanBarHit {
  key: string
  name_en: string
  direction: CandleDir
  category: CandleCat
  span: number
  end_index: number
  date: string
  trend: string
  strong: boolean
}

/** A level the user drew on a chart themselves. Anchored to a price — never a
 *  pixel or a bar index — so it holds through zoom, pan, new bars and a
 *  timeframe switch, and one row draws on every chart of that ticker. */
export interface ChartDrawing {
  id: number
  /** create response only: the alert armed with the new line ("≤ 120.00"),
   *  or why none was ("no alert: …", "an alert at 120 already exists") */
  auto_alert?: string | null
  created_at: string
  updated_at: string | null
  code: string
  /** 'hline' | 'trendline'; the column is open for later shapes. */
  kind: string
  /** hline: the level. trendline: the price at the date1 end. */
  price: number
  price2: number | null
  date1: string | null
  date2: string | null
  color: string
  style: string // solid | dashed | dotted
  label: string | null
  /** Trend lines only: the app-side cross alert (backend trendline_alerts.py). */
  alert?: TrendAlert | null
  /** An Insight line: the source and the date of the call it came from. */
  origin?: { source: string; date?: string | null; level?: string | null; inferred?: boolean } | null
  /** The same source has moved on since: contradicted (turned bearish on a
   *  trade-plan line) or superseded (a newer level card). */
  stale?: { kind: 'contradicted' | 'superseded'; date: string; stance: string; note: string | null } | null
}

export interface TrendAlert {
  dir: 'above' | 'below' // fires when price goes at or above / at or below the line
  armed_at: string
  armed_price?: number
  fired_at?: string
  fired_price?: number
  line_at_fire?: number
}

// --- Stock valuation (the course author's ValueSource fair-value model) -------------
/** ValueSource's five-way rating, ordered cheap → expensive. */
export type ValuationBucket =
  | 'highlyUndervalued'
  | 'undervalued'
  | 'fairlyValued'
  | 'overvalued'
  | 'highlyOvervalued'

/** One stock's fair-value read as of one weekly import (oldest first in a
 *  history list) — the series the replace-on-import table can't keep. */
/** A stock that crossed INTO undervalued between the two latest imports. */
export interface ValuationCrossing {
  code: string
  symbol: string
  name: string | null
  sector: string | null
  moat: string | null
  price: number | null
  oracle_value: number | null
  discount_pct: number | null // now (- = below fair value)
  prev_discount_pct: number | null // at the previous import
  bucket: string | null
  prev_bucket: string | null
  tracked: boolean // on your watchlists / positions (the QMI scan list)
}

export interface ValuationCrossings {
  latest_import: string | null
  previous_import: string | null // null until there are two imports
  items: ValuationCrossing[]
}

export interface ValuationHistoryPoint {
  imported_at: string
  price: number | null
  oracle_value: number | null
  discount_pct: number | null // − = below fair value (cheap)
  bucket: string | null
}

export interface Valuation {
  symbol: string
  code: string
  company_name: string | null
  sector: string | null
  price: number | null
  oracle_value: number | null
  /** - = trades below fair value (undervalued), + = above (overvalued).
   *  Our own: priced off the latest daily close (backend reprice). */
  discount_pct: number | null
  /** ValueSource's own price / discount at its date, before re-pricing */
  oracle_price?: number | null
  oracle_discount_pct?: number | null
  /** the close `price` / `discount_pct` are from */
  price_date?: string | null
  moat: string | null // WIDE | NARROW | NO_MOAT
  bucket: string | null // ValuationBucket
  market_cap: number | null // $M
  change: number | null // day %
  perf_1w: number | null
  perf_1m: number | null
  perf_3m: number | null
  perf_6m: number | null
  perf_ytd: number | null
  perf_1y: number | null
  imported_at: string | null
  /** when this fair value is from (weekly export import / single-stock lookup date) */
  as_of?: string | null
  source?: 'index' | 'single' | null
  /** the same stock at the previous import (null with one import, or a new name) */
  prev_oracle_value?: number | null
  prev_discount_pct?: number | null
  prev_imported_at?: string | null
  /** ValueSource QRANK ranks + Piotroski F / Altman Z, captured stocks only. */
  quality?: ValuationQuality | null
}

/** Fair Value → Quality Compare: one captured stock (GET /oracle/compare). */
export interface OracleCompareRow extends ValuationQuality {
  symbol: string
  gm: number | null
  gm5: number | null
  opm: number | null
  opm5: number | null
  roic: number | null
  roic5: number | null
  rev5: number | null
  eps5: number | null
  fcf5: number | null
  rev_fwd: number | null
  pe: number | null
  fpe: number | null
  peg: number | null
  de: number | null
}

export interface ValuationQuality {
  predictability: string | null
  profitability: string | null
  growth: string | null
  financial_strength: string | null
  moat: string | null
  valuation: string | null
  high_count: number // core ranks that are HIGH, of 4
  high_quality: boolean // >= 3 HIGH, none LOW / NEGATIVE, narrow or wide moat
  f_score: number | null // Piotroski F, 0-9
  z_score: number | null // Altman Z
  captured_at: string | null
}

export interface ValuationBucketCount {
  bucket: string
  count: number
}

export interface SectorValuation {
  sector: string
  count: number
  avg_discount_pct: number
  undervalued: number
  overvalued: number
}

export interface ValuationSummary {
  total: number
  imported_at: string | null
  age_days: number | null
  buckets: ValuationBucketCount[]
  sectors: SectorValuation[]
  top_ideas: Valuation[]
}

// ---- Trade Review (roadmap T5)

export interface ReviewTrade extends ClosedTrade {
  hold_days: number | null
  r: number | null
  adherence: 'target' | 'stop' | 'past_stop' | 'early' | 'no_plan'
  slippage_pct: number | null
  mae: number | null
  mfe: number | null
  excursion_unit: 'R' | '%'
  source: string | null
  strategy_id: string | null
  stop: number | null
  target: number | null
  note: string | null
  tags: string[]
  weekday: string | null
}

export interface ReviewGroup {
  key: string
  trades: number
  wins: number
  win_rate: number | null
  total_pnl: number
  avg_pnl: number | null
  avg_r: number | null
  total_r: number | null
  r_trades: number
  backtest_win_rate: number | null
}

export interface TradeReview {
  account: string
  summary: ReviewGroup
  planned_trades: number
  followed_plan: number
  by_strategy: ReviewGroup[]
  by_source: ReviewGroup[]
  by_tag: ReviewGroup[]
  by_weekday: ReviewGroup[]
  by_hold: ReviewGroup[]
  by_adherence: ReviewGroup[]
  curve: { date: string; cum_pnl: number; cum_r: number }[]
  trades: ReviewTrade[]
}

/* Ask About a Stock — a typed question answered as a Core Assessment card by
 * Claude through the user's own subscription (backend services/ask_service.py). */
export interface AskStatus {
  ready: boolean
  reason: string | null
  plan: string | null
  used_today: number
  cap: number
  busy: boolean
  model: string
}
export interface AskEvidence {
  id: string
  label: string
  value: string
}
export interface AskLens {
  key: 'technicals' | 'fundamentals' | 'catalysts'
  score: number
  label: 'Strong' | 'Constructive' | 'Neutral' | 'Weak' | 'Negative' | 'No Data'
  reason: string
  facts: string[]
  evidence?: AskEvidence[]
}
export interface AskTile {
  fact: string
  label: string
  value: string
  caption: string
}
export interface AskAnswer {
  stance: 'Bullish' | 'Leaning Bullish' | 'Neutral' | 'Mixed' | 'Leaning Bearish' | 'Bearish'
  answer: string
  lenses: AskLens[]
  tiles: AskTile[]
  points: string[]
  risks: string[]
  confidence: 'Low' | 'Medium' | 'High'
  cited?: Record<string, { label: string; value: string }>
  /** the app's rule-based score this answer explained (newer answers) */
  score?: CoreScore
}
/** An earnings question's answer (backend services/earnings_ask.py). */
export interface EarningsAnswer {
  kind: 'earnings'
  mode: 'reported' | 'upcoming'
  headline: string
  tone: 'bullish' | 'bearish' | 'mixed'
  /** only for "one-off or real?" */
  verdict: 'One-Off' | 'Underlying' | 'Mixed' | 'Unclear' | null
  answer: string
  sections: { topic: string; text: string }[]
  tiles: AskTile[]
  confidence: 'Low' | 'Medium' | 'High'
  cited?: Record<string, { label: string; value: string }>
}
export const isEarningsAnswer = (a: AskAnswer | EarningsAnswer | null | undefined): a is EarningsAnswer =>
  !!a && (a as EarningsAnswer).kind === 'earnings'
export interface AskQuestions {
  phase: 'reported' | 'upcoming' | null
  last_date: string | null
  days_since: number | null
  next_date: string | null
  days_until: number | null
  questions: string[]
}
export interface AskResult {
  id: number
  code: string
  question: string
  status: 'gathering' | 'thinking' | 'checking' | 'done' | 'error'
  created_at: string
  finished_at: string | null
  duration_s: number | null
  model: string | null
  answer: AskAnswer | EarningsAnswer | null
  removed: number
  error: string | null
  /** The saved Claude Code session (local), to browse or resume in Claude Code. */
  session_id?: string | null
  session_title?: string
  session_dir?: string
}

/* Core Assessment score: three lenses scored by FIXED RULES from the app's own
 * data (backend services/core_score.py). 50 + sum(points) = the lens score. */
export interface CoreScoreInput {
  key: string
  label: string
  value: string
  sub: number
  points: number
  rule: string
}
export interface CoreScoreLens {
  key: 'technicals' | 'fundamentals' | 'catalysts'
  title: string
  score: number | null
  label: AskLens['label']
  inputs: CoreScoreInput[]
  thin?: boolean
}
export interface CoreScore {
  code: string
  as_of: string
  score: number | null
  stance: AskAnswer['stance']
  lenses: CoreScoreLens[]
  watch: string[]
}

/* QMI 7-Step check (the course author's Quality Momentum Investing; backend
 * services/qmi_service.py). */
export type QmiStatus = 'pass' | 'fail' | 'na' | 'nodata' | 'manual'
export interface QmiCheck {
  label: string
  status: QmiStatus
  value: string
  rule: string
}
export interface QmiStep {
  n: number
  title: string
  group: 'business' | 'price' | 'entry'
  status: QmiStatus
  checks: QmiCheck[]
}
export type QmiVerdict = 'buy_zone' | 'great_price' | 'watchlist' | 'not_great' | 'incomplete'
export interface QmiResult {
  code: string
  kind: string
  kind_label: string
  verdict: QmiVerdict
  headline: string
  steps: QmiStep[]
  valuation: { method: string | null; value: number | null; source: string | null }
  trend: string
  price: number | null
  years: string[]
  series: Record<'revenue' | 'net_income' | 'ocf', (number | null)[]>
  industry?: string | null
  statements_at?: string | null
  checked_at: string
  moat_override?: string | null
}
/** Measuring the Buy Zone (GET /qmi/buy-zone): returns after each QMI verdict change. */
export interface BuyZoneStat {
  n: number
  avg: number | null
  beat_rate: number | null
  ci: number | null
}
export interface BuyZoneGroup {
  verdict: QmiVerdict
  calls: number
  horizons: Record<'1m' | '3m' | '6m', { ret: BuyZoneStat; excess: BuyZoneStat }>
}
export interface BuyZoneCall {
  code: string
  logged_on: string
  price: number | null
  value_gap: number | null
  trend: string | null
  base_date: string | null
  bars: number | null
  ret_now: number | null
  excess_now: number | null
  r1m: number | null
  r3m: number | null
  r6m: number | null
  x1m: number | null
  x3m: number | null
  x6m: number | null
}
export interface BuyZoneReport {
  total: number
  open: number
  done: number
  since: string | null
  min_n: number
  benchmark: string
  status: 'collecting' | 'helps' | 'no_effect' | 'backwards'
  note: string
  groups: BuyZoneGroup[]
  buy_zone_calls: BuyZoneCall[]
}

export interface QmiScanStatus {
  running: boolean
  done: number
  total: number
  current: string | null
  started_at: string | null
  finished_at: string | null
  errors: number
}

/* ---- On-demand moomoo data (services/market_extras.py) ---- */
export interface Saved<T> { data: T & { empty?: boolean }; fetched_at: string }
export interface MorningstarData {
  type: string | null; stars: number | null; stars_date: string | null
  fair_value: number | null; fair_value_date: string | null
  moat: string | null; uncertainty: string | null; capital_allocation: string | null; financial_health: string | null
  bull: string[]; bear: string[]
  note_title: string | null; note: string | null; note_date: string | null
  thesis: string | null; moat_text: string | null; fair_value_text: string | null; pdf_url: string | null
}
export interface ShortData {
  interest: { date: string; shares: number | null; pct: number | null; days_to_cover: number | null; close: number | null }[]
  volume: { date: string; shares: number | null; pct: number | null; volume: number | null; avg_pct: number | null }[]
}
export interface FlowDay { date: string; net: number | null; main: number | null; super: number | null; big: number | null; mid: number | null; small: number | null }
export interface FlowData { days: FlowDay[]; today: Record<string, number | string | null> | null }
export interface RatingFirm { firm: string; rating: string | null; target: number | null; date: string | null; prev_rating: string | null; prev_target: number | null; url: string | null }
export interface RatingsData { firms: RatingFirm[] }
export interface ValuationData {
  metric: string; current: number | null; average: number | null; low_band: number | null; high_band: number | null
  percentile: number | null; forward: number | null; history: { d: string; v: number | null; sector: number | null }[]
  sector: string | null; sector_average: number | null; sector_rank: number | null; sector_count: number | null
  growth_verdict: string | null; as_of: string | null
  /** every metric moomoo returned (P/E, P/S, P/B) — the top level is its own pick */
  by?: Partial<Record<ValuationMetric, ValuationData>>
  /** ten years of it (weekly) with that decade's own average, ± 1 SD band and percentile */
  long?: { average: number | null; low_band: number | null; high_band: number | null; percentile: number | null; history: { d: string; v: number | null; sector: number | null }[] } | null
}
export type ValuationMetric = 'PE' | 'PS' | 'PB'
export interface BusinessData {
  revenue?: { period: string; currency: string; groups: { type: string; items: { name: string; revenue: number | null; pct: number | null }[] }[] }
  dividends?: { ex_date: string; pay_date: string; statement: string }[]
  profile?: { name: string; value: string }[]
}
export interface StockExtras {
  morningstar?: Saved<MorningstarData>; short?: Saved<ShortData>; flow?: Saved<FlowData>
  ratings?: Saved<RatingsData>; valuation?: Saved<ValuationData>; business?: Saved<BusinessData>
  _errors?: Record<string, string>
  /** kinds answered from the database because they were fetched too recently */
  _up_to_date?: string[]
  _next_in?: Record<string, number>
}
export type StockExtraKind = 'morningstar' | 'short' | 'flow' | 'ratings' | 'valuation' | 'business'
export interface MacroData {
  fed: { date: string; odds: { range: string; prob: number | null }[] }[]
  events: { title: string; ts: number | null; importance: string; previous: string | null; consensus: string | null; actual: string | null }[]
}
export interface MoverRow { code: string; name: string | null; price: number | null; change: number | null; turnover: number | null; cap: number | null }
export interface ListsData {
  pre_market: MoverRow[]; after_hours: MoverRow[]; gainers: MoverRow[]; losers: MoverRow[]
  hot: { code: string; name: string | null; heat: number | null; news: string | null; news_url: string | null }[]
  sectors: { name: string; change: number | null; up: number | null; down: number | null; leader: string | null; cap: number | null }[]
  rating_changes: { code: string; name: string | null; firm: string | null; type: string; rating: string | null; prev_rating: string | null; target: number | null; prev_target: number | null; date: string | null }[]
}
export interface MarketExtras { macro?: Saved<MacroData>; lists?: Saved<ListsData>; _errors?: Record<string, string>; _up_to_date?: string[]; _next_in?: Record<string, number> }

/** One cash movement from moomoo's ledger, classified by the backend. */
export type CashFlowKind =
  | 'deposit' | 'withdrawal' | 'fx' | 'dividend' | 'tax' | 'interest' | 'coupon'
  | 'fund_sub' | 'fund_redeem' | 'transfer' | 'trade' | 'other'
export interface CashFlowRow {
  date: string
  kind: CashFlowKind
  currency: string
  amount: number
  type: string
  remark: string | null
}
/** /api/cash_flow — the account's funding & income record. */
export interface CashFlowSummary {
  synced_through: string | null
  first_date: string | null
  updated_at: string | null
  last_error: string | null
  running: boolean
  rows: number
  usd_sgd: number
  net_deposits_usd: number | null
  totals: Partial<Record<CashFlowKind, Record<string, number>>>
  counts: Partial<Record<CashFlowKind, number>>
  monthly: ({ month: string } & Partial<Record<CashFlowKind, number>>)[]
  dividends_by_stock: { name: string; usd: number }[]
  recent: CashFlowRow[]
}

/** ValueSource details captured by the browser extension (latest per stock). */
export interface StockQuality {
  symbol: string
  captured_at: string
  ranks: { name: string; value: string; details: { name: string; value: string }[] }[]
  metrics: Record<string, { v: number | string | null; pct: boolean }>
  segments: { year: number; label: string; revenue: number | null; pct: number | null; yoy: number | null }[]
  regions: { year: number; label: string; revenue: number | null; pct: number | null; yoy: number | null }[]
}


// ---- Pattern Screener (backend services/pattern_screen.py) ----
export type ChartPatternKey =
  | 'double_bottom'
  | 'double_top'
  | 'ascending_triangle'
  | 'descending_triangle'
  | 'bull_flag'
  | 'bear_flag'
export interface PatternMatchRow {
  code: string
  pattern: ChartPatternKey
  name: string
  direction: 'bullish' | 'bearish'
  status: 'forming' | 'breakout'
  /** broke out, now back at (just under) the level */
  retest: boolean
  breakout: number
  target: number
  stop: number
  height_pct: number
  quality: number
  start: string
  breakout_date: string | null
  last: number
  last_date: string
  to_breakout_pct: number
  upside_pct: number
  risk_pct: number
  note: string
  /** the breakout bar: volume vs its 50-day average, where it closed in its
   *  range (1 = at the breakout-side extreme); null while still forming */
  vol_ratio: number | null
  close_loc: number | null
  /** SPY on this trade's side of its 200-day SMA (null = unknown) */
  with_market: boolean | null
  atr: number
  points: { d: string; p: number; label: string }[]
  lines: { kind: 'level' | 'trend'; p0: number; p1: number; d0: string; d1: string }[]
  /** [date, open, high, low, close], the last ~140 daily bars */
  bars: [string, number, number, number, number][]
}
/** One pattern's measured record (backend services/pattern_stats.py). */
export interface PatternStat {
  n: number
  target_pct: number
  stop_pct: number
  expired_pct: number
  avg_ret: number
  median_days: number | null
  /** random days of the same tickers with the same target / stop distances */
  base_target_pct: number | null
  base_avg_ret: number | null
  /** target_pct minus base_target_pct, in points */
  edge: number | null
  forming_n: number
  forming_broke_pct: number | null
}
export type PatternEdgeVariant = 'close' | 'tight' | 'retest'
/** One slice of the edge study (backend services/pattern_edge.py). */
export interface PatternEdgeCell {
  n: number
  fill_pct: number
  target_pct: number
  base_target_pct: number | null
  edge: number | null
  avg_r: number
  base_avg_r: number | null
  verdict: 'edge' | 'promising' | null
  loses_less: boolean
  splits: ({ n: number; edge: number | null; avg_r: number; base_avg_r: number | null } | null)[]
}
export interface PatternStats {
  measured_at: string
  tickers: number
  breakouts: number
  from: string | null
  to: string | null
  horizon: number
  edge_min: number
  patterns: Partial<Record<ChartPatternKey, PatternStat>>
  edge?: Partial<Record<ChartPatternKey, Partial<Record<PatternEdgeVariant, Record<string, PatternEdgeCell>>>>>
  edge_best?: (PatternEdgeCell & { pattern: ChartPatternKey; variant: PatternEdgeVariant; slice: string })[]
  edge_slices?: Record<string, string>
  edge_trades?: number
}
export interface PatternStatsStatus {
  stats: PatternStats | null
  running: boolean
  error: string | null
}
export interface PatternScan {
  checked: number
  universe: number
  no_data: string[]
  stale: string[]
  fetched: string[]
  counts: Partial<Record<ChartPatternKey, number>>
  rows: PatternMatchRow[]
}

/** Tools → Growth Projector: one ticker's measured return profile
 *  (backend growth_tools.asset_returns, month-end closes, QFQ-adjusted). */
export interface MonthlyReturn {
  m: string // YYYY-MM
  r: number // fraction
}
export interface AssetReturns {
  code: string
  start: string
  end: string
  months: number
  years: number
  cagr: number | null
  total: number
  vol: number
  worst_month: number | null
  best_month: number | null
  up_months: number | null
  max_drawdown: number
  drawdown_from: string | null
  drawdown_to: string | null
  monthly: MonthlyReturn[]
  yearly: { y: number; r: number }[]
  last_close: number
}
export interface HistoryCode {
  code: string
  start: string
  years: number
}
/** "Buy every bullish call" for one Insight source, vs SPY over the same window. */
export interface SourcePortfolio {
  source: string
  start: string
  end: string
  days: number
  years: number
  calls: number
  total: number
  cagr: number | null
  spy_total: number | null
  spy_cagr: number | null
  invested_share: number
  short_sample: boolean
  hold?: number
  shorts?: boolean
  monthly?: MonthlyReturn[]
  curve?: { d: string; v: number }[]
}

// ---- Futures positioning (CFTC Commitments of Traders, services/cot_service.py)
export type CotGroup = 'comm' | 'large' | 'small'
export interface CotRead { net: number; change: number | null; index: number | null; extreme: 'high' | 'low' | null }
export interface CotMarket { key: string; name: string; group: string; date: string; comm: CotRead; large: CotRead; small: CotRead }
export interface CotSummary { markets: CotMarket[]; refreshing: boolean; expected: string }
export interface CotPoint { date: string; comm: number; large: number; small: number; oi: number | null; comm_idx: number | null; small_idx: number | null; price: number | null }
export interface CotDetail {
  key: string; name: string; group: string; proxy: string; cftc_code?: string
  series: CotPoint[]; reads: Record<CotGroup, CotRead> | null; has_price?: boolean
}

// ---- Watchlist Health (backend services/watchlist_health.py)
export type HealthFlagKind = 'held' | 'duplicate' | 'legacy' | 'no_alert' | 'stale' | 'stage'
export interface HealthFlag { kind: HealthFlagKind; text: string; to?: string; from?: string }
export interface HealthItem {
  code: string; name: string | null; lists: string[]; held: boolean; has_alert: boolean
  discount: number | null; moat: string | null; verdict: string | null
  days: Record<string, number>; flags: HealthFlag[]
}
export interface HealthStage { name: string; cap: number; max_days: number; needs_alert: boolean; blurb: string; exists: boolean; count: number; over: number }
export interface WatchlistHealth {
  score: number; stocks: number; entries: number; flagged: number
  counts: Partial<Record<HealthFlagKind, number>>
  stages: HealthStage[]; legacy_lists: { name: string; count: number }[]
  stages_ready: boolean; items: HealthItem[]; groups: string[]
}


// ---- Position Analyzer (backend services/position_analyzer.py) -------------
export type PaAction = 'SELL' | 'WATCH' | 'REVIEW' | 'ADD' | 'HOLD' | 'NO_DATA'
export type PaLean = 'sell' | 'hold' | 'buy' | 'neutral'
export interface PaEvidence {
  group: string
  label: string
  value: string
  lean: PaLean
  measured: boolean
  note: string
}
export interface PaTrend {
  state: 'Uptrend' | 'Pullback' | 'Recovering' | 'Downtrend' | 'Sideways'
  direction: 'up' | 'down' | 'flat'
  close: number
  sma50: number
  sma200: number
  sma50_up: boolean
  sma200_up: boolean
  exit_hit: boolean
  warn: boolean
  vol: number | null
  off_high: number | null
  spark?: { d: string | null; c: number; s50: number | null; s200: number | null }[]
}
export interface PaSourceRead {
  key: string
  label: string
  value: string
  tone: 'pro' | 'con' | 'neutral'
  measured: boolean
  note: string
}
export interface PaFacts {
  rev_yoy: number | null
  ni_yoy: number | null
  ni4: number | null
  fcf4: number | null
  fin_period: string | null
  discount: number | null
  fair_value: number | null
  moat: string | null
  eps_beat: [number, number] | null
  eps_comparable: boolean | null
  verdict: string | null
  verdict_headline: string | null
  indicator: string | null
  next_report: string | null
  next_days: number | null
  flow: { label: string; ratio20: number; ratio60: number | null; small20: number | null; main20: number; as_of: string } | null
  sources: PaSourceRead[]
  setup: { strategy?: string; direction?: string } | null
  broken: boolean
}
export interface PaRule {
  key: 'spec_exit' | 'core_hold'
  sample: string
  rule: string
  text: string
}
export interface PaReview {
  code: string
  name?: string | null
  account: 'paper' | 'real'
  action: PaAction
  action_since: string
  prev_action: PaAction | null
  updated_at: string
  kind: 'long' | 'spec' | null
  kind_why?: string[]
  trend: PaTrend | null
  headline: string
  exit_level?: number | null
  facts?: PaFacts
  evidence: PaEvidence[]
  rule: PaRule | null
  leans?: { sell: number; hold: number; buy: number }
  pl_ratio?: number | null
  price?: number | null
  bars_as_of?: string | null
}
export interface PaMeasuredNote {
  text: string
}
export interface PositionAnalysis {
  account: 'paper' | 'real'
  running: boolean
  updated_at: string | null
  reviews: PaReview[]
  measured: Record<string, PaMeasuredNote>
  flow_rule: { edge: boolean; text: string }
}

// ---- Trade Lessons (backend services/trade_autopsy.py) ----
export interface AutopsyStats {
  key: string
  trades: number
  wins: number
  win_rate: number | null
  win_lo: number | null
  avg_ret: number | null
  avg_win: number | null
  avg_loss: number | null
  sum_ret: number | null
  profit_factor: number | null
  pnl: number | null
  name?: string | null
  edge?: boolean
}
export interface AutopsyEvidence extends AutopsyStats {
  rest_win_rate: number | null
  rest_avg_ret: number | null
  gap: number | null
  enough: boolean
}
export interface AutopsyEntry {
  trend: 'up' | 'down' | 'mixed'
  ext_atr: number | null
  run5_pct: number | null
  rsi: number | null
  day_pos: number | null
  day_pct: number | null
  gap_pct: number | null
  vol_ratio: number | null
  atr_pct: number | null
  fomo: boolean
  fomo_flags: string[]
  pullback: boolean
  breakout: boolean
  knife: boolean
  type: string
  grade: 'good' | 'fair' | 'poor'
  strategies: string[]
}
export interface AutopsyExit {
  verdict: string
  why: string
  mfe_pct: number | null
  mae_pct: number | null
  mfe_atr: number | null
  loss_atr: number | null
  captured: number | null
  after10_pct: number | null
  after20_pct: number | null
  run_after_atr: number | null
}
export interface AutopsyRule {
  key: string
  label: string
  ok: boolean | null
  why: string
}
export interface AutopsyAlt {
  ret_pct: number | null
  bars: number
  done: boolean
}
export interface AutopsyNote {
  reason: string | null
  /** the setup in your own words (the old Excel journal's Strategy column) */
  setup: string | null
  note: string | null
  updated_at: string | null
}
export interface AutopsyTrade {
  id: string
  code: string
  name: string | null
  direction: 'LONG' | 'SHORT'
  status: 'closed' | 'open'
  avg_entry: number | null
  avg_exit: number | null
  first_entry: number | null
  entry_time: string | null
  exit_time: string | null
  exit_type: string | null
  adds: number
  trims: number
  pnl: number | null
  ret_pct: number | null
  hold_days: number | null
  win: boolean
  averaged_down: boolean
  fills: { side: 'open' | 'close'; qty: number; price: number; time: string; type: string }[]
  had_stop: boolean | null
  exit_kind: string | null
  sources: { source: string; date: string }[]
  entry: AutopsyEntry | null
  exit: AutopsyExit | null
  alt: Record<'actual' | 'trail3' | 'ema20' | 'fixed2r' | 'hold20', AutopsyAlt> | null
  chart: boolean
  rules: AutopsyRule[]
  rule_score: number | null
  lesson: string
  tags: string[]
  my?: AutopsyNote | null
  stop: AutopsyStop | null
  mae_atr: number | null
}
export interface AutopsyStop {
  kind: 'fixed' | 'trailing' | 'lock_only'
  locked: boolean
  after_days?: number | null
  price?: number | null
  dist_pct?: number | null
  dist_atr?: number | null
  below_swing?: boolean
  swing_low?: number | null
  trail?: string | null
}
export interface StopReplayRow {
  key: string
  label: string
  trades: number
  avg_ret: number | null
  win_rate: number | null
  avg_r: number | null
  trim_r?: number | null
  med_r?: number | null
  trim_ret?: number | null
  med_ret?: number | null
  top3_share?: number | null
  stopped: number
  r_trades?: number
}
export interface StopStudy {
  trades: number
  with_stop: number
  fixed: number
  trailing: number
  median_atr: number | null
  median_pct: number | null
  below_swing: number
  late: number
  lock_only: number
  no_stop: number
  buckets: (AutopsyStats & { stop_hit: number; shaken: number; hit_rate: number | null; shaken_rate: number | null })[]
  winner_dip: { n: number; p50: number | null; p75: number | null; p90: number | null }
  replay: StopReplayRow[]
  best: StopReplayRow | null
  best_r: StopReplayRow | null
  typical_atr_pct: number | null
  extra_days: number
  /** your bracket trades (stop + take-profit placed with the buy) replayed whole */
  bracket?: BracketStudy | null
}
/** GET /position_review: the position you hold in one stock, reviewed. */
export interface PositionReview {
  code: string
  /** false: shares bought before the order archive - only the live checks */
  tracked: boolean
  stops_known: boolean
  now: { price: number | null; as_of: string | null; atr: number | null; atr_pct: number | null; sma50: number | null; sma200: number | null; trend: 'up' | 'down' | 'mixed' }
  /** stop / trailing-stop sells working right now; a trailing level is about */
  stops: { kind: 'fixed' | 'trailing'; price: number | null; approx: boolean; qty: number | null; trail: string | null; created: string | null }[]
  position?: {
    id: string
    direction: 'LONG' | 'SHORT'
    entry_time: string
    first_entry: number
    avg_entry: number
    qty: number
    adds: number
    trims: number
    hold_days: number | null
    fills: { side: 'open' | 'close'; qty: number; price: number; time: string; type: string }[]
  }
  entry?: AutopsyEntry
  first_stop?: AutopsyStop | null
  path?: { mae_atr: number; mfe_atr: number; now_atr: number | null; atr0: number }
  r_now?: number | null
  sources?: { source: string; date: string }[]
  history: {
    stats: (AutopsyStats & { edge?: boolean }) | null
    trades: { id: string; entry_time: string; exit_time: string; ret_pct: number | null; win: boolean; entry_type: string | null; verdict: string | null; lesson: string }[]
  }
}
export interface BracketRow {
  key: string
  label: string
  trades: number
  win_rate: number
  avg_r: number
  pf: number | null
  stopped: number
  dollars: number | null
  /** vs your own bracket, per trade in R; 95% bootstrap range */
  edge?: number
  lo?: number
  hi?: number
  p_better?: number
  edge_wo_top3?: number | null
  proven?: boolean
}
export interface BracketStudy {
  trades: number
  risk: number | null
  hold_cap: number
  validated: number
  validated_of: number
  rows: BracketRow[]
  best: string
  pick: string | null
  halves: { label: string; trades: number; yours: number; best: number }[]
  your_target_r: number | null
}
export interface TradeChartsJob {
  running: boolean
  done: number
  total: number
  filled: string[]
  empty: string[]
  error: string | null
  finished_at: string | null
}
export interface TradeCharts {
  codes: string[]
  /** null when OpenD is offline (cost unknown) */
  quota: { remain: number; total: number; cost: number } | null
  job: TradeChartsJob
}

export interface TradeAutopsy {
  account: Account
  built_at: string
  summary: AutopsyStats
  graded: number
  ungraded_codes: string[]
  open: AutopsyTrade[]
  trades: AutopsyTrade[]
  by_entry: AutopsyStats[]
  by_grade: AutopsyStats[]
  by_exit: AutopsyStats[]
  by_exit_kind: AutopsyStats[]
  by_hold: AutopsyStats[]
  by_month: AutopsyStats[]
  by_source: AutopsyStats[]
  by_reason: AutopsyStats[]
  evidence: AutopsyEvidence[]
  leaks: AutopsyEvidence[]
  strengths: AutopsyEvidence[]
  exits: { key: string; label: string; trades: number; avg_ret: number | null; win_rate: number | null; sum_ret: number | null }[]
  stocks: AutopsyStats[]
  rules: { key: string; label: string; kept: number; broken: number; kept_avg: number | null; broken_avg: number | null; kept_win: number | null; broken_win: number | null }[]
  stop_study: StopStudy
  curve: { date: string; cum_ret: number; code: string }[]
  reasons: Record<string, string>
  labelled: number
}

/** Rankings page (GET /rankings): one leaderboard row. `value` is the board's
 *  own measure (see components/pages/RankingsPage BOARDS for its unit). */
export type RankRow = {
  code: string
  name: string | null
  sector: string | null
  moat: string | null
  cap: number | null
  /** ValueSource price vs fair value, in % (negative = below fair value) */
  fv_gap: number | null
  latest: string | null
  from_high: number | null
  value: number | null
  pips?: ('hit' | 'miss' | 'none')[] | null
  growth?: number | null
  rev?: number | null
  series?: (number | null)[] | null
  next_date?: string | null
  since?: string | null
  capped?: boolean | null
  eps?: number | null
  eps_est?: number | null
  report_date?: string | null
}

export type RankingsPayload = {
  boards: Record<string, RankRow[]>
  pool: number
  coverage: { earnings: number; prices: number; moat: number; since: string | null }
  built_at: string
  backfill: { running: boolean; done: number; total: number; error: string | null; missing: number; window: number }
  measure: RankMeasure
}

/** One board replayed at past dates (services/rankings.measure). */
export type BoardMeasure = {
  verdict: 'edge' | 'weak' | 'none' | 'thin' | 'na'
  why?: string
  picks?: number
  dates?: number
  /** share of picks that beat the median stock over the hold */
  beat_rate?: number
  /** average return vs the average stock over the hold (fraction) */
  avg_excess?: number | null
  lo?: number | null
  hi?: number | null
}
export type RankMeasure = {
  boards?: Record<string, BoardMeasure>
  hold?: number
  picks_per_date?: number
  first?: string | null
  last?: string | null
  universe?: number
  computed_at?: string
  running: boolean
  error: string | null
}
