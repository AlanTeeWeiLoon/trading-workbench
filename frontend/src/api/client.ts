import type { SetupMatch } from '../lib/setupRules'
import type {
  AskQuestions,
  WatchlistHealth,
  CotDetail,
  CotSummary,
  PositionAnalysis,
  AssetReturns,
  HistoryCode,
  SourcePortfolio,
  CashFlowSummary,
  AskResult,
  MarketExtras,
  StockExtraKind,
  StockExtras,
  AskStatus,
  CoreScore,
  BuyZoneReport,
  SocialPost,
  TraderBar,
  TraderBoard,
  TraderPick,
  TraderPicks,
  TraderStoryLog,
  TraderJournal,
  StockActivityFeed,
  ThirtyTurnMatch,
  StoryUploadResult,
  QmiResult,
  QmiScanStatus,
  Account,
  AccountSummary,
  Alert,
  AlertIn,
  AlertPatch,
  AlertSuggestionFeed,
  BacktestRequest,
  BacktestResult,
  BacktestStatByStock,
  BacktestStatByStrategy,
  BounceMatch,
  PatternExitQuality,
  DiscordNote,
  DiscordNoteIn,
  EmaRankingTf,
  NewsItem,
  SavedBacktest,
  SavedBacktestIn,
  EarningsInfo,
  EarningsWeek,
  EarningsStockDetail,
  EarningsTrack,
  FinancialSeries,
  FsMatch,
  CandlePoint,
  ChartDrawing,
  OracleCompareRow,
  ClosedTrade,
  Health,
  BgTaskSnapshot,
  MaAlert,
  LedgerResponse,
  OrderRow,
  PaperOrderIn,
  MaxTradeQty,
  OrderPlan,
  ManagedExit,
  ManagedExitIn,
  TradeReview,
  TradeAutopsy,
  TradeCharts,
  TradeChartsJob,
  PositionReview,
  AutopsyNote,
  PaperOrderOut,
  PnlCurvePoint,
  Position,
  Quote,
  ScreenerPreset,
  ScreenerResult,
  HistoryQuota,
  ScreenerSpec,
  Note,
  NoteIn,
  Valuation,
  ValuationSummary,
  ValuationCrossings,
  ValuationHistoryPoint,
  Lesson,
  BounceShapeDef,
  BounceShapeStats,
  CandlePatternDef,
  QuickScreenCatalog,
  PatternScan,
  PatternStatsStatus,
  ActivityBatch,
  ActivityKind,
  ScreenerSetups,
  ChartSignal,
  CandleScanBarHit,
  CandleScanRequest,
  CandleScanRow,
  ScanBar,
  NewsletterNote,
  MailBrief,
  CleanupPreview,
  CleanupResult,
  SetupState,
  TaskCategory,
  TaskLine,
  EarningsDigest,
  EarningsDigestStatus,
  TasksResponse,
  StockInfo,
  ThemeDetail,
  ThemeExposure,
  ThemeMomentum,
  ThemeNewsItem,
  ThemePeer,
  ThemeTag,
  ThemeWhyStatus,
  TechSignal,
  SignalRecord,
  SignalSummary,
  EvidenceReport,
  SetupSuggestion,
  StrategyDef,
  ConsensusItem,
  SourceCall,
  SourceCallResolveResult,
  SourceScoreboard,
  TopStock,
  TradeChance,
  TradeChanceIn,
  VideoNote,
  WatchlistGroup,
  StockQuality,
} from '../types'
import { noteRead } from '../lib/savedReads'
import { markBackendUnreachable, markSynced } from '../lib/pwa'

/* Cap how long a read may hang.
 *
 * When the PC is asleep the phone is still online, so requests into the
 * tailnet don't fail — they hang until TCP gives up (~75s), leaving every
 * panel spinning indefinitely. A bounded wait turns that into a prompt "can't
 * reach the server". GETs only: backtests, screener runs and scans are POSTs
 * and legitimately take minutes. */
const READ_TIMEOUT_MS = 20_000

function withTimeout(init?: RequestInit): RequestInit | undefined {
  const isRead = !init?.method || init.method === 'GET'
  if (!isRead || init?.signal) return init
  if (typeof AbortSignal === 'undefined' || !('timeout' in AbortSignal)) return init
  return { ...init, signal: AbortSignal.timeout(READ_TIMEOUT_MS) }
}

/* Writes are refused while the phone has no connection at all.
 *
 * The single choke point for every mutation in the app: each one goes through
 * api(), so a module added later is covered without anyone remembering to
 * cover it. The UI also disables its own controls (useCanWrite in lib/pwa.ts),
 * but that is the courtesy — this is the guarantee.
 *
 * The test is navigator.onLine and NOT the backend-up flag, on purpose. A
 * false `onLine` is definitive: the request cannot leave the device, so
 * failing instantly with a sentence the user can act on beats a twenty-second
 * timeout. `backendUp` is an inference from an earlier failed request, and
 * blocking a write on an inference would mean refusing a perfectly good edit
 * for as long as the flag stayed stale — a worse failure than the one it
 * prevents. When the PC really is asleep the write still fails, just through
 * the normal path.
 *
 * GETs are untouched: they can be served from the service-worker cache. */
export const OFFLINE_WRITE_MESSAGE =
  "You're offline — changes are paused until the connection is back."

/* ---- read cache -------------------------------------------------------------
 * Landing on a page used to re-read everything it shows, even what was read a
 * few seconds earlier on another page (positions, alerts, lessons…), and
 * widgets asking for the same thing at once each went to the server. A GET is
 * now answered from memory while it is still fresh — how long depends on how
 * fast that kind of data really changes (FRESH) — and concurrent askers share
 * one request. Prices stay live (seconds), stored text keeps for minutes.
 * Any write clears it (the next read is real), `fresh()` skips it (a page's
 * own Refresh button), and Refresh All empties it. Unlisted paths: no cache. */
const FRESH: [RegExp, number][] = [
  // live or just-written: never reuse (orders also covers /orders/open)
  [/^\/(health|activity|ma_alerts|tasks|orders?\b|order_plans|managed_exits|stock_activity|ask|cleanup|learn_progress|screener|qmi\/scan|news\/refresh|earnings\/digests|themes\/why|alerts\/suggestions|earnings\/track|watchlists\/inbox|trade_charts)/, 0],
  [/^\/(positions|account_summary)/, 5_000],
  [/^\/(quotes|trades)/, 10_000],
  [/^\/(ledger|cash_flow|stock_info|extras|market_extras|position_review)/, 30_000],
  // weekly CFTC reports: the server refreshes them itself
  [/^\/cot/, 10 * 60_000],
  [/^\/(alerts|trade_chances|notes|valuation)/, 60_000],
  [/^\/(settings|watchlists|news|social|source_calls|core_score|signal_evidence|pnl_curve|trade_review|trade_autopsy|trader|rankings)/, 120_000],
  [/^\/(candles|tools|earnings|financials|themes|insight|discord_notes|video_notes|mail_briefs|newsletters)/, 300_000],
  [/^\/(lessons|strategies|patterns|pattern_exit_stats|bounce_shapes|backtest_stats|backtests|chart_drawings|qmi)/, 600_000],
]
const freshFor = (path: string) => FRESH.find(([re]) => re.test(path))?.[1] ?? 0
const readCache = new Map<string, { at: number; p: Promise<unknown> }>()
let bypass = 0
/** Run `fn` with the read cache skipped: every GET it starts goes to the
 *  server (a Refresh button). The GETs must start synchronously inside `fn`. */
export function fresh<T>(fn: () => T): T {
  bypass++
  try {
    return fn()
  } finally {
    bypass--
  }
}
function clearReadCache() {
  readCache.clear()
}
/* What a write can change, by its first path segment: its own reads plus these.
 * Everything else stays cached (a Daily Review tick shouldn't drop the lessons). */
const AFFECTS: Record<string, string[]> = {
  order: ['orders', 'positions', 'account_summary', 'trades', 'ledger', 'pnl_curve', 'managed_exits', 'stock_activity'],
  orders: ['order', 'positions', 'account_summary', 'trades', 'ledger', 'managed_exits'],
  managed_exits: ['orders', 'positions'],
  alerts: ['stock_activity'],
  watchlists: ['trade_chances', 'earnings'],
  // a new line arms a moomoo alert (or a trend-line alert) with it
  chart_drawings: ['alerts', 'stock_activity'],
  trade_chances: ['signal_evidence', 'stock_activity'],
  video_notes: ['insight', 'source_calls', 'trader'],
  social: ['insight', 'source_calls'],
  discord_notes: ['insight'],
  valuation: ['insight'],
  trader: ['insight'],
  notes: ['stock_activity'],
  backtests: ['backtest_stats'],
  // downloaded charts re-grade the trades
  trade_charts: ['trade_autopsy', 'position_review'],
}
const segment = (path: string) => path.replace(/^\//, '').split(/[/?]/)[0]
function invalidate(path: string) {
  const seg = segment(path)
  const hit = new Set([seg, ...(AFFECTS[seg] ?? [])])
  for (const k of readCache.keys()) if (hit.has(segment(k))) readCache.delete(k)
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const isGet = !init?.method || init.method === 'GET'
  if (isGet) {
    const ttl = freshFor(path)
    const hit = readCache.get(path)
    // in flight (at -1) is always shared; a settled answer while still fresh
    if (hit && (hit.at === -1 ? true : !bypass && ttl > 0 && Date.now() - hit.at < ttl)) return hit.p as Promise<T>
    if (ttl > 0 || !hit) {
      const entry = { at: -1, p: undefined as unknown as Promise<unknown> }
      entry.p = request<T>(path, init).then(
        (v) => {
          if (ttl > 0) entry.at = Date.now()
          else if (readCache.get(path) === entry) readCache.delete(path)
          return v
        },
        (e) => {
          if (readCache.get(path) === entry) readCache.delete(path)
          throw e
        },
      )
      readCache.set(path, entry)
      return entry.p as Promise<T>
    }
  }
  try {
    return await request<T>(path, init)
  } finally {
    if (!isGet) invalidate(path) // a write: its own (and related) reads may have changed
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isWrite = !!init?.method && init.method !== 'GET'
  if (isWrite && typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(OFFLINE_WRITE_MESSAGE)
  }
  let res: Response
  try {
    res = await fetch(`/api${path}`, withTimeout(init))
  } catch (err) {
    // Network-level failure (or the timeout above) — the backend is gone, as
    // opposed to an HTTP error status, which means it answered. The offline
    // banner keys off this, since navigator.onLine can't see it.
    markBackendUnreachable()
    throw err
  }
  // Stamp the last time we successfully reached the backend, so the offline
  // banner can say how old the cached reading material is (see lib/pwa.ts).
  // A service-worker cache hit is tagged, and must NOT count as reaching it.
  const fromCache = res.headers.get('X-From-Cache') === '1'
  if (res.ok && !fromCache && (!init?.method || init.method === 'GET')) markSynced()
  // remember which reads are saved copies, so a page can stamp saved prices
  if (res.ok && (!init?.method || init.method === 'GET')) {
    noteRead(path, fromCache, Number(res.headers.get('X-Saved-At')) || null)
  }
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body.detail) {
        detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
      }
    } catch {
      // keep statusText
    }
    throw new Error(`${res.status}: ${detail}`)
  }
  // 204 has no body at all, and res.json() on an empty one throws a
  // SyntaxError that reads like the request failed when it actually succeeded.
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

// JSON-body verbs — every mutating endpoint takes/returns JSON, so the
// method/headers/stringify boilerplate lives here once.
const jsonInit = (method: 'POST' | 'PATCH' | 'PUT', body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
const post = <T>(path: string, body: unknown) => api<T>(path, jsonInit('POST', body))
const patch = <T>(path: string, body: unknown) => api<T>(path, jsonInit('PATCH', body))
const put = <T>(path: string, body: unknown) => api<T>(path, jsonInit('PUT', body))
const del = (path: string) => api<{ ok: boolean }>(path, { method: 'DELETE' })

/* Alerts are moomoo's, and this is the only place the app writes to moomoo.
 * `key` is a STRING throughout: the ids are int64 and a JSON number would
 * round 1763715912130575717 to ...600, so an edit would silently address a
 * different reminder. `code` rides in the query string because moomoo keys a
 * reminder by (code, key), not by key alone. */
/* Cheap: it reads a server-side cache. `refresh` schedules a rebuild behind
 * the response rather than waiting for one — see suggestion_cache.py. */
export const getAlertSuggestions = (days = 21, refresh = false) =>
  api<AlertSuggestionFeed>(
    `/alerts/suggestions?days=${days}${refresh ? '&refresh=1' : ''}`,
  )
export const createAlert = (body: AlertIn) =>
  post<Alert>('/alerts', body).catch((e: Error) => {
    // one alert per price: tell the reader in a pop-up (components/alerts/DuplicateAlertNotice)
    if (e.message.startsWith('409:')) window.dispatchEvent(new CustomEvent('alert-duplicate', { detail: e.message.replace(/^409:\s*/, '') }))
    throw e
  })
export const updateAlert = (key: string, code: string, body: AlertPatch) =>
  api<void>(`/alerts/${key}?code=${encodeURIComponent(code)}`, jsonInit('PATCH', body))
export const deleteAlert = (key: string, code: string) =>
  api<void>(`/alerts/${key}?code=${encodeURIComponent(code)}`, { method: 'DELETE' })

export const getHealth = () => api<Health>('/health')
// What's running in the background (header Activity panel): in-memory, no quota.
export const getActivity = () => api<BgTaskSnapshot>('/activity')
export const stopActivity = (id: string) => post<{ ok: boolean }>(`/activity/${encodeURIComponent(id)}/stop`, {})
export const getPositions = (account: Account) =>
  // live from moomoo: concurrent callers (page, header, order watcher) share one request
  shared(`positions|${account}`, 0, () => api<Position[]>(`/positions?account=${account}`))
export const getWatchlists = () => shared('watchlists', 0, () => api<WatchlistGroup[]>('/watchlists'))
// Add / remove one ticker in a moomoo custom watchlist group. Watchlists are
// user-level, so the change syncs to your moomoo desktop/mobile apps too. Both
// return the updated group list.
// Every list edit announces itself, so a page holding the lists (the
// Watchlist page polls every 2 min) re-reads at once instead of showing a
// stock you just removed.
export const WATCHLISTS_CHANGED = 'watchlists-changed'
/** detail of WATCHLISTS_CHANGED: which stock left / joined which list */
export type WatchlistChange = { code: string; removed: string[]; added: string[] }
const announced = <T,>(p: Promise<T>, change: WatchlistChange) =>
  p.then((r) => {
    window.dispatchEvent(new CustomEvent<WatchlistChange>(WATCHLISTS_CHANGED, { detail: change }))
    return r
  })
export const addToWatchlist = (group: string, code: string) =>
  announced(post<WatchlistGroup[]>('/watchlists/add', { group, code }), { code, removed: [], added: [group] })
export const removeFromWatchlist = (group: string, code: string) =>
  announced(post<WatchlistGroup[]>('/watchlists/remove', { group, code }), { code, removed: [group], added: [] })
/** Re-read every list from moomoo (lists created / renamed / deleted in the app). */
export const syncWatchlists = () => post<WatchlistGroup[]>('/watchlists/refresh', {})
/** Watchlist Ideas: stocks worth a look today, not on a watchlist yet, with why. */
export interface InboxReason { kind: 'consensus' | 'source' | 'chart' | 'value' | 'theme'; weight: number; text: string; date?: string; url?: string }
export interface InboxIdea {
  code: string; symbol: string; name: string | null; score: number; kinds: InboxReason['kind'][]; reasons: InboxReason[]
  /** the stage list the data says it fits straight away (Health's rules), or null = Inbox */
  stage?: string | null
  stage_why?: string | null
}
export interface InboxIdeas { items: InboxIdea[]; built_at: string | null; day: string | null; counts: Record<string, number>; building: boolean }
export const getInboxIdeas = () => api<InboxIdeas>('/watchlists/inbox_suggestions')
export const dismissInboxIdea = (code: string) => post<void>('/watchlists/inbox_suggestions/dismiss', { code })
export const refreshInboxIdeas = () => post<{ started: boolean }>('/watchlists/inbox_suggestions/refresh', {})
/** Watchlist Health: every stock checked against the five-stage funnel rules. */
export const getWatchlistHealth = () => api<WatchlistHealth>('/watchlists/health')
/** Move a ticker between lists (adds first), or remove it (`to` null). */
export const moveWatchlist = (code: string, from: string | null, to: string | null) =>
  announced(post<WatchlistGroup[]>('/watchlists/move', { code, from_group: from, to_group: to }), {
    code,
    removed: from ? [from] : [],
    added: to ? [to] : [],
  })
// limit omitted -> backend returns the FULL local archive (no truncation)
/** Place a PAPER order (SIMULATE only — the server has no other path). */
export const placePaperOrder = (body: PaperOrderIn) => post<PaperOrderOut>('/order', body)
/** Paper orders that can still fill, read live (not the 10-min cache). */
/* Several panels on one page ask for the same thing at the same moment (the
 * stock page and its Open Orders panel both want the open orders; the chart,
 * the Fair Value block and the chip all want the fair value). `shared` gives
 * concurrent callers ONE request, and reuses its answer for `ttlMs` after.
 * ttl 0 = only while the request is in flight (live data stays live). */
const sharedCalls = new Map<string, { at: number; p: Promise<unknown> }>()
/** Forget every shared answer (lib/refreshAll: "Refresh All" re-reads for real). */
export function clearSharedCache() {
  for (const [k, v] of sharedCalls) if (v.at !== -1) sharedCalls.delete(k)
  clearReadCache()
}
function shared<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = sharedCalls.get(key)
  if (hit && (hit.at === -1 || Date.now() - hit.at < ttlMs)) return hit.p as Promise<T>
  const entry = { at: -1, p: undefined as unknown as Promise<unknown> }
  entry.p = fn().then(
    (v) => {
      if (ttlMs > 0) entry.at = Date.now()
      else sharedCalls.delete(key)
      return v
    },
    (e) => {
      sharedCalls.delete(key)
      throw e
    },
  )
  sharedCalls.set(key, entry)
  return entry.p as Promise<T>
}

export const getOpenOrders = (code?: string, working = true) => {
  const q = new URLSearchParams()
  if (code) q.set('code', code)
  if (!working) q.set('working', 'false')
  const qs = q.toString()
  const path = `/orders/open${qs ? `?${qs}` : ''}`
  return shared(path, 0, () => api<OrderRow[]>(path)) // live from moomoo: dedupe in-flight only
}
export const modifyPaperOrder = (id: string, qty: number, price: number) =>
  patch<PaperOrderOut>(`/order/${encodeURIComponent(id)}`, { qty, price })
export const cancelPaperOrder = (id: string) =>
  api<PaperOrderOut>(`/order/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
/** The trade journal: the plan behind each order the app placed. */
export const getOrderPlans = (code?: string) =>
  api<OrderPlan[]>(`/order_plans${code ? `?code=${encodeURIComponent(code)}` : ''}`)
export const patchOrderPlan = (
  orderId: string,
  body: { note?: string; tags?: string[]; stop?: number; target?: number },
) => patch<OrderPlan>(`/order_plans/${encodeURIComponent(orderId)}`, body)
/** App-managed stop / target exits (the backend's exit-watch thread). */
export const getManagedExits = (code?: string) =>
  api<ManagedExit[]>(`/managed_exits${code ? `?code=${encodeURIComponent(code)}` : ''}`)
export const createManagedExit = (body: ManagedExitIn) => post<ManagedExit>('/managed_exits', body)
export const patchManagedExit = (
  id: number,
  body: {
    stop?: number
    target?: number
    clear_target?: boolean
    breakeven_at_r?: number
    trail_type?: 'pct' | 'amount' | 'r' | 'off'
    trail_value?: number
    trail_activate_r?: number
    trail_on_close?: boolean
    time_exit_date?: string
    cancel?: boolean
    rearm?: boolean
  },
) => patch<ManagedExit>(`/managed_exits/${id}`, body)
export const getExitsPaused = () => api<boolean>('/managed_exits/paused')
export const setExitsPaused = (paused: boolean) =>
  api<boolean>(`/managed_exits/paused?paused=${paused}`, { method: 'PUT' })
/** Closed trades against their journal plans (R, adherence, MAE / MFE). */
export const getTradeAutopsy = (account: Account) => api<TradeAutopsy>(`/trade_autopsy?account=${account}`)
/** Trade Lessons' stocks with no saved chart, the quota a download costs and its progress. */
export const getTradeCharts = (account: Account) => api<TradeCharts>(`/trade_charts?account=${account}`)
/** Download those charts in the background (spends moomoo history quota). */
export const startTradeCharts = (account: Account) => post<TradeChartsJob>(`/trade_charts?account=${account}`, {})
/** The position you hold in one stock, reviewed (stock page Position Review). */
export const getPositionReview = (account: Account, code: string) =>
  api<PositionReview>(`/position_review?account=${account}&code=${encodeURIComponent(code)}`)
export const putTradeNote = (
  account: Account,
  id: string,
  reason: string | null,
  note: string | null,
  setup: string | null = null,
) => put<AutopsyNote>(`/trade_autopsy/${account}/${encodeURIComponent(id)}/note`, { reason, note, setup })
/** Every position as an Excel workbook in the old journal's layout (one sheet per year). */
export const tradeExportUrl = (account: Account) => `/api/trade_autopsy/export?account=${account}`
export const getTradeReview = (account: Account, code?: string) =>
  api<TradeReview>(`/trade_review?account=${account}${code ? `&code=${encodeURIComponent(code)}` : ''}`)
/** Buying power in shares at a price (paper account). */
export const getMaxTradeQty = (code: string, price: number, orderType: 'LIMIT' | 'MARKET' = 'LIMIT') =>
  api<MaxTradeQty>(
    `/order/max_qty?code=${encodeURIComponent(code)}&price=${price}&order_type=${orderType}`,
  )
export const getOrders = (account: Account, code?: string) =>
  api<OrderRow[]>(
    `/orders?account=${account}${code ? `&code=${encodeURIComponent(code)}` : ''}`,
  )
export const getLedger = (account: Account) =>
  api<LedgerResponse>(`/ledger?account=${account}`)
export const getTrades = (account: Account) =>
  api<ClosedTrade[]>(`/trades?account=${account}`)
/** Funding & income (deposits, FX, dividends, interest…) from the cash-flow
 *  ledger; the first call starts the background backfill. */
export const getCashFlow = (account: Account) => api<CashFlowSummary>(`/cash_flow?account=${account}`)
export const getPnlCurve = (account: Account) =>
  api<PnlCurvePoint[]>(`/pnl_curve?account=${account}`)
export const getAlerts = () => api<Alert[]>('/alerts')
/** Technical Signals per ticker. Cache-only for a batch; `fetch` (one code
 *  only) lets the stock page fill missing daily bars first. */
export const getTechSignals = (codes: string[], fetch = false) =>
  api<TechSignal[]>(
    `/tech_signals?codes=${encodeURIComponent(codes.join(','))}${fetch ? '&fetch=true' : ''}`,
  )
export const getQuotes = (codes: string[]) =>
  api<Quote[]>(`/quotes?codes=${encodeURIComponent(codes.join(','))}`)
export const getStockInfo = (code: string) =>
  api<StockInfo>(`/stock_info?code=${encodeURIComponent(code)}`)
/** Every US theme + basket (A–Z), and one theme's members priced live. */
export const getThemes = () => api<ThemeTag[]>('/themes')
/** AI explanations of why a stock is in each theme (one Claude run explains all). */
export const getThemeWhy = (code: string) => api<ThemeWhyStatus>(`/themes/why?code=${encodeURIComponent(code)}`)
export const explainThemes = (code: string) =>
  api<ThemeWhyStatus>(`/themes/why?code=${encodeURIComponent(code)}`, { method: 'POST' })
export const getThemeNews = (code: string, theme: string, name?: string | null) =>
  api<ThemeNewsItem[]>(
    `/themes/news?code=${encodeURIComponent(code)}&theme=${encodeURIComponent(theme)}${name ? `&name=${encodeURIComponent(name)}` : ''}`,
  )
export const getThemeMomentum = () => api<ThemeMomentum[]>('/themes/momentum')
export const getThemeExposure = (account: Account) => api<ThemeExposure>(`/themes/exposure?account=${account}`)
export const getThemePeers = (code: string) => api<ThemePeer[]>(`/themes/peers?code=${encodeURIComponent(code)}`)
export const getTheme = (code: string, name?: string) =>
  api<ThemeDetail>(`/themes/${encodeURIComponent(code)}${name ? `?name=${encodeURIComponent(name)}` : ''}`)
export const getFinancials = (code: string, basis: 'year' | 'quarter') =>
  api<FinancialSeries>(`/financials?code=${encodeURIComponent(code)}&basis=${basis}`)
export const getEarnings = (code: string) =>
  shared(`earnings|${code}`, 60_000, () => api<EarningsInfo>(`/earnings?code=${encodeURIComponent(code)}`))
export const getEarningsDigests = (codes: string[]) =>
  api<{ status: EarningsDigestStatus; items: Record<string, EarningsDigest> }>(
    `/earnings/digests?codes=${encodeURIComponent(codes.join(','))}`,
  )
export const pruneEarningsDigest = (code: string, before: string) =>
  api<{ deleted: number }>(`/earnings/digests/${encodeURIComponent(code)}?before=${before}`, { method: 'DELETE' })
export const startEarningsDigests = (codes: string[], force = false) =>
  post<{ queued: number[]; status: EarningsDigestStatus }>('/earnings/digests', { codes, force })
export const getEarningsWeek = (start: string, lists: string, notable: boolean) =>
  api<EarningsWeek>(
    `/earnings/week?start=${start}&lists=${encodeURIComponent(lists)}&notable=${notable}`,
  )
/* Ask About a Stock (Claude via the user's subscription; see ask_service.py). */
export const getAskStatus = (refresh = false) => api<AskStatus>(`/ask/status${refresh ? '?refresh=1' : ''}`)
export const askQuestion = (code: string, question: string) => post<{ id: number }>('/ask', { code, question })
/* QMI 7-Step check (the course author's formula; see qmi_service.py). */
export const getQmi = (code: string, cached = false) =>
  api<QmiResult>(`/qmi/${encodeURIComponent(code)}${cached ? '?cached=true' : ''}`)
export const checkQmi = (code: string) => post<QmiResult>(`/qmi/${encodeURIComponent(code)}/check`, {})
export const getQmiStored = (code: string) => api<QmiResult | null>(`/qmi/${encodeURIComponent(code)}/stored`)
export const getQmiResults = () => api<QmiResult[]>('/qmi/results')
export const getTraderBoard = (trader: string) => api<TraderBoard>(`/trader/${encodeURIComponent(trader)}`)
export const getTraderPicks = (trader: string) => api<TraderPicks>(`/trader/${encodeURIComponent(trader)}/pending`)
export const addTraderPick = (
  trader: string,
  body: { story_date: string; cost: number; qty?: number | null; last_price?: number | null; note?: string | null; images?: string[] },
) => post<TraderPick>(`/trader/${encodeURIComponent(trader)}/pending`, body)
export const addTraderPickImages = (id: number, images: string[]) =>
  post<TraderPick>(`/trader/pending/${id}/images`, { images })
export const decodeTraderPick = (id: number) => post<TraderPick>(`/trader/pending/${id}/decode`, {})
export const addTraderStory = (trader: string, image: string) =>
  post<StoryUploadResult>(`/trader/${encodeURIComponent(trader)}/story`, {
    image,
    now_local: localIso(),
  })
// The stock page's 🔔 feed (saved data only) and its shared read mark.
/** The activity feed across many tickers: merged items (each tagged with its
 *  code + unread) and an unread count per ticker. Saved data only. */
export const getActivityBatch = (body: { codes: string[]; days?: number; kinds?: ActivityKind[]; limit?: number }) =>
  post<ActivityBatch>('/stock_activity/batch', body)
export const markActivitySeenMany = (codes: string[]) =>
  post<{ codes: number; seen_at: string }>('/stock_activity/seen_many', { codes })
export const getStockActivity = (code: string, days = 30) =>
  api<StockActivityFeed>(`/stock_activity/${encodeURIComponent(code)}?days=${days}`)
export const markStockActivitySeen = (code: string) =>
  post<{ code: string; seen_at: string }>(`/stock_activity/${encodeURIComponent(code)}/seen`, {})
export const getTraderStories = (trader: string) => api<TraderStoryLog>(`/trader/${encodeURIComponent(trader)}/stories`)
// Mentor's Journal: his trade reviews / recaps / views (services/trader_journal.py)
export const getTraderJournal = (trader: string) => api<TraderJournal>(`/trader/${encodeURIComponent(trader)}/journal`)
/** Fetch his stocks' earnings dates from moomoo (~4 s a stock), then the habit. */
export const checkTraderEarnings = (trader: string) =>
  post<TraderJournal>(`/trader/${encodeURIComponent(trader)}/earnings_check`, {})
export const deleteTraderStory = (id: number) => api<{ ok: boolean }>(`/trader/story/${id}`, { method: 'DELETE' })
export const refreshTraderEvidence = (id: number) => post<TraderPick>(`/trader/pending/${id}/evidence`, {})
/** Now as ISO with the local UTC offset (the story's "3h" is read off the phone clock). */
function localIso(): string {
  const d = new Date()
  const off = -d.getTimezoneOffset()
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0')
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19)
  return `${local}${off >= 0 ? '+' : '-'}${pad(off / 60)}:${pad(off % 60)}`
}
export const revealTraderPick = (id: number, code: string) => post<TraderPick>(`/trader/pending/${id}/reveal`, { code })
export const dropTraderPick = (id: number) => api<{ ok: boolean }>(`/trader/pending/${id}`, { method: 'DELETE' })
export const getTraderTradeChart = (id: number) => api<{ bars: TraderBar[] }>(`/trader/trade/${id}/chart`)
export const getSocialPosts = (source: string, days = 14) =>
  api<SocialPost[]>(`/social?source=${encodeURIComponent(source)}&days=${days}`)
/* Menu badges: per module the latest token + how many are newer than `since`. */
export type NavBadge = { latest: string | null; count: number; fresh?: boolean }
export const getNavBadges = (since: Record<string, string>) =>
  api<Record<string, NavBadge>>(`/nav/badges?${new URLSearchParams(since).toString()}`)
export const getBuyZoneReport = () => api<BuyZoneReport>('/qmi/buy-zone')
export const getQmiScan = () => api<QmiScanStatus>('/qmi/scan')
export const startQmiScan = () => post<QmiScanStatus & { started: boolean }>('/qmi/scan', {})
export const setQmiMoat = (code: string, moat: string | null) =>
  put<QmiResult>(`/qmi/${encodeURIComponent(code)}/moat`, { moat })
export const getCoreScore = (code: string) => api<CoreScore>(`/core_score/${encodeURIComponent(code)}`)
export const getAsk = (id: number) => api<AskResult>(`/ask/${id}`)
export const getAskRecent = (limit = 12) => api<AskResult[]>(`/ask/recent?limit=${limit}`)
export const getAskHistory = (code: string, limit = 10) =>
  api<AskResult[]>(`/ask?code=${encodeURIComponent(code)}&limit=${limit}`)
export const deleteAsk = (id: number) => del(`/ask/${id}`)
/* `fetch=false` = saved data only, no moomoo call (the stock page, until Check). */
export const getEarningsTrack = (code: string, fetch = true) =>
  api<EarningsTrack>(`/earnings/track/${encodeURIComponent(code)}${fetch ? '' : '?fetch=false'}`)
/* On-demand moomoo data: GET = saved only (no moomoo call), POST check = fetch fresh. */
export const getStockExtras = (code: string) => api<StockExtras>(`/extras/${encodeURIComponent(code)}`)
export const checkStockExtras = (code: string, kinds: StockExtraKind[]) =>
  post<StockExtras>(`/extras/${encodeURIComponent(code)}/check?kinds=${kinds.join(',')}`, {})
export const getAskQuestions = (code: string) => api<AskQuestions>(`/ask/questions/${code}`)
export const getPositionAnalysis = (account: Account) =>
  api<PositionAnalysis>(`/positions/analysis?account=${account}`)
export const refreshPositionAnalysis = (account: Account) =>
  api<{ started: boolean }>(`/positions/analysis/refresh?account=${account}`, { method: 'POST' })
export const setPositionKind = (account: Account, code: string, kind: 'long' | 'spec' | null) =>
  post<{ overrides: Record<string, string> }>(`/positions/analysis/kind?account=${account}`, { code, kind })
export const getCot = () => api<CotSummary>('/cot')
export const getCotDetail = (key: string, years = 5) => api<CotDetail>(`/cot/${key}?years=${years}`)
export const getMarketExtras = () => api<MarketExtras>('/market_extras')
export const checkMarketExtras = (kinds: ('macro' | 'lists')[]) => post<MarketExtras>(`/market_extras/check?kinds=${kinds.join(',')}`, {})
export const getEarningsStock = (code: string) =>
  api<EarningsStockDetail>(`/earnings/stock/${encodeURIComponent(code)}`)
export const getIndustries = (codes: string[]) =>
  api<Record<string, string | null>>(`/industries?codes=${encodeURIComponent(codes.join(','))}`)
export const getAccountSummary = (account: Account) =>
  api<AccountSummary>(`/account_summary?account=${account}`)
export const getStrategies = () => api<StrategyDef[]>('/strategies')
// The one-Bounce-at-a-time switch (backend services/strategy_toggle.py)
export interface StrategyToggles {
  bounce_active: string | null
  bounce: { id: string; label: string; on: boolean }[]
}
export const getStrategyToggles = () => api<StrategyToggles>('/strategy_toggles')
export const putStrategyToggles = (bounceActive: string | null) =>
  put<StrategyToggles>('/strategy_toggles', { bounce_active: bounceActive })
export const scanForceStrike = (codes: string[], timeframe: 'DAY' | 'WEEK') =>
  post<FsMatch[]>('/strategies/bullish_force_strike/scan', { codes, timeframe })
// strategyId: 'bounce' (with trend filter) | 'bounce_basic' (without)
export const scanBounce = (
  codes: string[],
  timeframe: 'DAY' | 'WEEK',
  strategyId = 'bounce',
) => post<BounceMatch[]>(`/strategies/${strategyId}/scan`, { codes, timeframe })
export const scanThirtyTurn = (codes: string[], timeframe: 'DAY' | 'WEEK', cacheOnly: boolean) =>
  post<ThirtyTurnMatch[]>('/strategies/thirty_turn/scan', { codes, timeframe, cache_only: cacheOnly })
// Actionable chances (fresh triggers + armed/watching coils; stale/failed dropped)
export const scanSetups = (codes: string[], timeframe: 'DAY' | 'WEEK') =>
  post<SetupState[]>('/strategies/bullish_force_strike/scan_setups', { codes, timeframe })
// Any strategy's recent-setup scan, typed to just the fields the live
// recommendations need (the endpoint returns full FsMatch/BounceMatch/BfbMatch).
export const scanStrategyLive = (
  strategyId: string,
  codes: string[],
  timeframe: 'DAY' | 'WEEK',
) =>
  // cache_only: a live "printing now" scan must never trigger a slow OpenD
  // download — it reads whatever's cached so it can't freeze other pages.
  post<{ code: string; valid: boolean }[]>(`/strategies/${strategyId}/scan`, {
    codes,
    timeframe,
    cache_only: true,
  })
export const runBacktest = (strategyId: string, req: BacktestRequest) =>
  post<BacktestResult>(`/strategies/${strategyId}/backtest`, req)
// Per-pattern exit quality over THIS setup's baseline run (good vs bad early exit).
export const getPatternExitQuality = (strategyId: string, req: BacktestRequest) =>
  post<PatternExitQuality[]>(`/strategies/${strategyId}/pattern_exit_quality`, req)
// The ACCUMULATED per-pattern exit win-rate, recorded across every backtest run.
export const getPatternExitStats = (params?: { timeframe?: string; strategyId?: string }) => {
  const q = new URLSearchParams()
  if (params?.timeframe) q.set('timeframe', params.timeframe)
  if (params?.strategyId) q.set('strategy_id', params.strategyId)
  const qs = q.toString()
  return api<PatternExitQuality[]>(`/pattern_exit_stats${qs ? `?${qs}` : ''}`)
}
export const getSavedBacktests = () => api<SavedBacktest[]>('/backtests')
export const saveBacktests = (records: SavedBacktestIn[]) =>
  post<SavedBacktest[]>('/backtests', { records })
export const deleteSavedBacktest = (id: number) => del(`/backtests/${id}`)
// Measured win-rate stats (auto-recorded on every run).
export const getBacktestStatsByStrategy = (timeframe?: string) =>
  api<BacktestStatByStrategy[]>(
    `/backtest_stats/by_strategy${timeframe ? `?timeframe=${encodeURIComponent(timeframe)}` : ''}`,
  )
export const getBacktestStatTimeframes = () => api<string[]>('/backtest_stats/timeframes')
export const getBacktestStatsByStock = (code: string) =>
  api<BacktestStatByStock[]>(`/backtest_stats/by_stock?code=${encodeURIComponent(code)}`)
// Best measured win-rate stocks for a strategy (or a comma-joined family of ids)
// — the proven-name fallback for live recommendations.
export const getTopStrategyStocks = (
  strategyIds: string[],
  opts?: { direction?: string; timeframe?: string; limit?: number },
) => {
  const q = new URLSearchParams({ strategy_id: strategyIds.join(',') })
  if (opts?.direction) q.set('direction', opts.direction)
  if (opts?.timeframe) q.set('timeframe', opts.timeframe)
  if (opts?.limit != null) q.set('limit', String(opts.limit))
  return api<TopStock[]>(`/backtest_stats/top_stocks?${q.toString()}`)
}
// Per-EMA win rate & expectancy by timeframe (from isolated per-EMA runs) — the
// pinned "which EMA works best" board for the Bounce family.
export const getEmaRankings = (strategyIds: string[], direction = 'LONG') =>
  api<EmaRankingTf[]>(
    `/backtest_stats/ema_rankings?strategy_id=${encodeURIComponent(strategyIds.join(','))}&direction=${direction}`,
  )
export const resetBacktestStats = (scope?: {
  code?: string
  strategy_id?: string
  timeframe?: string
}) => {
  const p = new URLSearchParams()
  if (scope?.code) p.set('code', scope.code)
  if (scope?.strategy_id) p.set('strategy_id', scope.strategy_id)
  if (scope?.timeframe) p.set('timeframe', scope.timeframe)
  const qs = p.toString()
  return del(`/backtest_stats${qs ? `?${qs}` : ''}`)
}
export const updateSavedTrade = (
  savedId: number,
  index: number,
  patchBody: { remark?: string | null; pinned?: boolean },
) => patch<SavedBacktest>(`/backtests/${savedId}/trades/${index}`, patchBody)
export const runScreener = (spec: ScreenerSpec) => post<ScreenerResult>('/screener/run', spec)
export const getHistoryQuota = () => api<HistoryQuota>('/screener/history_quota')
export const getScreenerPresets = () => api<ScreenerPreset[]>('/screener/presets')
export const getQuickScreens = () => api<QuickScreenCatalog>('/screener/quick')
export const checkScreenerSetups = (codes: string[]) => post<ScreenerSetups>('/screener/setups', { codes })
// Pattern Screener: chart patterns forming / breaking out, from saved daily bars
// (codes null = every ticker with saved bars; fetch = download up to N missing).
export const scanChartPatterns = (body: { codes?: string[] | null; patterns?: string[]; statuses?: string[]; fetch?: number }) =>
  post<PatternScan>('/screener/patterns', body)
export const getPatternStats = () => api<PatternStatsStatus>('/screener/patterns/stats')
export const remeasurePatternStats = () => post<PatternStatsStatus>('/screener/patterns/stats', {})
export const saveScreenerPreset = (name: string, spec: ScreenerSpec) =>
  post<ScreenerPreset>('/screener/presets', { name, spec })
export const deleteScreenerPreset = (id: number) => del(`/screener/presets/${id}`)

// ---- Trade Chances → Signals ----
export const getTradeChances = (includeDismissed = false) =>
  api<TradeChance[]>(`/trade_chances${includeDismissed ? '?include_dismissed=true' : ''}`)
/** Fresh untracked setups on these tickers (cache-only; suggests, never adds). */
export const suggestSetups = (codes: string[], timeframe: 'DAY' | 'WEEK' = 'DAY') =>
  post<SetupSuggestion[]>('/trade_chances/suggest', { codes, timeframe })
/** The Signals page's own track record (filled signals, scored in R). */
export const getSignalRecord = () => api<SignalRecord>('/trade_chances/record')
/** One verdict for a ticker (READY / WAIT / CAUTION / NO_SETUP). Pure SQLite;
 *  pass the next earnings date when the caller already has it. */
/** The list form: one verdict per ticker, no supporting reads. Cache-only;
 *  the server looks earnings up itself. */
/** Read Evidence: per supporting read, how logged setups turned out. */
export const getSignalEvidence = () => api<EvidenceReport>('/signal_evidence')
export const getSignalSummaries = (codes: string[]) =>
  post<SignalSummary[]>('/signal_summary/batch', { codes })
export const getSignalSummary = (code: string, earnings?: string | null) =>
  api<SignalSummary>(
    `/signal_summary?code=${encodeURIComponent(code)}${earnings ? `&earnings=${earnings.slice(0, 10)}` : ''}`,
  )
export const addTradeChance = (body: TradeChanceIn) =>
  post<TradeChance>('/trade_chances', body)
export const verifyTradeChances = () =>
  api<TradeChance[]>('/trade_chances/verify', { method: 'POST' })
const patchTradeChance = (
  id: number,
  body: { note?: string; dismissed?: boolean; outcome?: string | null },
) => patch<TradeChance>(`/trade_chances/${id}`, body)
// Archive into History (removed/traded) instead of deleting.
export const archiveTradeChance = (id: number, outcome: 'removed' | 'traded') =>
  patchTradeChance(id, { dismissed: true, outcome })
export const restoreTradeChance = (id: number) => patchTradeChance(id, { dismissed: false })
export const deleteTradeChance = (id: number) => del(`/trade_chances/${id}`)

// ---- Discord Digest ----
export const getDiscordNotes = () => api<DiscordNote[]>('/discord_notes')
export const addDiscordNote = (body: DiscordNoteIn) => post<DiscordNote>('/discord_notes', body)
export const patchDiscordNote = (
  id: number,
  body: { summary?: string; raw_text?: string; channel_label?: string },
) => patch<DiscordNote>(`/discord_notes/${id}`, body)
export const deleteDiscordNote = (id: number) => del(`/discord_notes/${id}`)

// ---- Video insights (YouTube) ----
export const getVideoNotes = () => api<VideoNote[]>('/video_notes')
export const getVideoTranscript = (id: number) =>
  api<{ id: number; transcript: string | null }>(`/video_notes/${id}/transcript`)
export const checkVideoNotes = () =>
  api<{ added: string[] }>('/video_notes/check', { method: 'POST' })
export const deleteVideoNote = (id: number) => del(`/video_notes/${id}`)

// ---- Newsletters (monthly portfolio letters, e.g. the course author's QMI) ----
export const getNewsletters = () => api<NewsletterNote[]>('/newsletters')
export const deleteNewsletter = (id: number) => del(`/newsletters/${id}`)

// ---- Lessons (educational videos, e.g. Course Author) → the Learn page ----
export const getLessons = () => api<Lesson[]>('/lessons')
/** Titles + card fields only (no lesson bodies) — for pages that just name lessons. */
export const getLessonsBrief = () => api<Lesson[]>('/lessons?brief=1')
export const getLesson = (id: number) => api<Lesson>(`/lessons/${id}`)
export const deleteLesson = (id: number) => del(`/lessons/${id}`)
/* Also uncalled: the "Email PDF to me" button was retired in favour of the
 * browser's own print-to-PDF, but the endpoints behind these two are still
 * live and still read SMTP_*. Kept until that is decided either way rather
 * than half-removed. */
export const getLessonEmailStatus = () =>
  api<{ email_ready: boolean; to: string }>('/lessons/email_status')
export const emailLessonPdf = (id: number, pdfBase64: string, filename: string) =>
  post<{ ok: boolean; to: string }>(`/lessons/${id}/email`, {
    pdf_base64: pdfBase64,
    filename,
  })

// ---- Candlestick patterns (Learn reference + screener scan) ----
export const getPatterns = () => api<CandlePatternDef[]>('/patterns')
export const getBounceShapes = () => api<BounceShapeDef[]>('/bounce_shapes')
export const getBounceShapeStats = () => api<BounceShapeStats>('/bounce_shapes/stats')
/* No caller yet, and that is deliberate — this is the client half of the
 * Screener pattern panel in docs/ROADMAP.md, whose entry says the endpoint
 * "exists and works; there is no UI". Not dead code; groundwork. */
export const scanPatterns = (req: CandleScanRequest) =>
  post<CandleScanRow[]>('/patterns/scan', req)
// Chart Scan: detect every pattern across an EXACT bar series (no cache/network).
export const scanBars = (
  bars: ScanBar[],
  opts?: { keys?: string[]; requireTrend?: boolean },
) =>
  post<CandleScanBarHit[]>('/patterns/scan_bars', {
    bars,
    keys: opts?.keys ?? [],
    require_trend: opts?.requireTrend ?? true,
  })

// Every past strategy signal on one stock (cache-only) — the chart's Signals markers.
export const getChartSignals = (code: string, timeframe: 'DAY' | 'WEEK') =>
  post<ChartSignal[]>('/chart_signals', { code, timeframe })
// The detector match behind one setup, for the annotated Verify on Chart view.
export const getSetupMatch = (code: string, strategy: string, timeframe: 'DAY' | 'WEEK', date?: string | null) =>
  api<SetupMatch>(
    `/setup_match/${encodeURIComponent(code)}?strategy=${encodeURIComponent(strategy)}&timeframe=${timeframe}${date ? `&date=${date}` : ''}`,
  )

// ---- Generic key → JSON settings (small cross-page prefs) ----
export const getSetting = <T>(key: string) =>
  api<{ key: string; value: T | null }>(`/settings/${encodeURIComponent(key)}`)
export const putSetting = <T>(key: string, value: T) =>
  put<{ key: string; value: T }>(`/settings/${encodeURIComponent(key)}`, { value })

// Learn reading progress: send this device's map, get back the merged one
// (server keeps the larger value per field). Bounded so a sleeping PC can't
// leave it hanging; it runs quietly in the background (lib/lessonProgress.ts).
export const syncLearnProgress = <T>(entries: T) =>
  api<{ entries: T }>('/learn_progress/sync', {
    ...jsonInit('POST', { entries }),
    signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(10_000) : undefined,
  })

// ---- Data cleanup (retention) ----
export const getCleanupPreview = () => api<CleanupPreview>('/cleanup/preview')
export const runCleanup = (keys: string[]) =>
  post<CleanupResult>('/cleanup/run', { keys })

// ---- Mail Digest (daily trading/investing Gmail labels — own sidebar page) ----
export const getMailBriefs = () => api<MailBrief[]>('/mail_briefs')
export const deleteMailBrief = (id: number) => del(`/mail_briefs/${id}`)
export const getConsensus = () => shared('consensus', 60_000, () => api<ConsensusItem[]>('/insight/consensus'))

// ---- Source Accuracy ----
export const getSourceCalls = (params?: {
  source?: string
  stance?: string
  outcome?: string
  code?: string
  horizon?: number
}) => {
  const q = new URLSearchParams()
  if (params?.source) q.set('source', params.source)
  if (params?.stance) q.set('stance', params.stance)
  if (params?.outcome) q.set('outcome', params.outcome)
  if (params?.code) q.set('code', params.code)
  if (params?.horizon) q.set('horizon', String(params.horizon))
  const qs = q.toString()
  return api<SourceCall[]>(`/source_calls${qs ? `?${qs}` : ''}`)
}
export const getSourceScoreboard = (collapseRepeats = false) =>
  api<SourceScoreboard>(`/source_calls/scoreboard?collapse_repeats=${collapseRepeats}`)
export const resolveSourceCalls = () =>
  post<SourceCallResolveResult>('/source_calls/resolve', {})

// ---- Chart drawings ----
/** Omit `code` for every drawing across all tickers — that's what the shared
 *  ticker-tag provider needs to flag which names you've marked up. */
export const getChartDrawings = (code?: string) =>
  api<ChartDrawing[]>(`/chart_drawings${code ? `?code=${encodeURIComponent(code)}` : ''}`)
export const createChartDrawing = (body: {
  code: string
  /** an Insight line: which source / call it came from (backend drawing_origin.py) */
  origin?: { source: string; date?: string | null; level?: string } | null
  kind?: string
  price: number
  price2?: number | null
  date1?: string | null
  date2?: string | null
  color?: string
  style?: string
  label?: string | null
  /** default on: the server arms a cross alert on the new line */
  auto_alert?: boolean
}) => post<ChartDrawing>('/chart_drawings', body)
export const updateChartDrawing = (
  id: number,
  body: { price?: number; color?: string; style?: string; label?: string | null },
) => patch<ChartDrawing>(`/chart_drawings/${id}`, body)
export const deleteChartDrawing = (id: number) => del(`/chart_drawings/${id}`)
/** Trend lines: alert when price crosses (checked by the backend every 5 min). */
// Alerts on a moving average (EMA / SMA): the app checks them every 5 minutes.
export const getMaAlerts = (code: string) => api<MaAlert[]>(`/ma_alerts?code=${encodeURIComponent(code)}`)
export const armMaAlert = (code: string, kind: 'ema' | 'sma', period: number) =>
  post<MaAlert>('/ma_alerts', { code, kind, period })
export const removeMaAlert = (id: number) => del(`/ma_alerts/${id}`)
export const armTrendAlert = (id: number) => post<ChartDrawing>(`/chart_drawings/${id}/alert`, {})
export const disarmTrendAlert = (id: number) => api<ChartDrawing>(`/chart_drawings/${id}/alert`, { method: 'DELETE' })

// ---- News ----
export const getNews = (limit = 40) => api<NewsItem[]>(`/news?limit=${limit}`)
/** One saved item (the #/news/{id} deep link). */
export const getNewsItem = (id: number) => api<NewsItem>(`/news/${id}`)
/* `fetch=false` = the saved news that mentions the ticker, no moomoo search. */
export const getStockNews = (code: string, limit = 12, fetch = true) =>
  api<NewsItem[]>(`/news/stock/${encodeURIComponent(code)}?limit=${limit}${fetch ? '' : '&fetch=false'}`)
export const refreshNews = () => api<NewsItem[]>('/news/refresh', { method: 'POST' })

export const getCandles = (code: string, days?: number, tf?: string, ext?: boolean, cached?: boolean) =>
  api<CandlePoint[]>(
    `/candles?code=${encodeURIComponent(code)}${days ? `&days=${days}` : ''}${
      tf ? `&tf=${tf}` : ''
    }${ext ? '&ext=true' : ''}${cached ? '&cached=true' : ''}`,
  )

// ---- Daily Review tasks ----
/* Every call below answers with the whole list. The newest one is kept and
 * announced (TASKS_EVENT), so the header drawer and the Today's Plan widget
 * show the same list, a tick in one shows in the other at once, and a widget
 * that mounts (or whose own read failed) starts from it instead of blank. */
export const TASKS_EVENT = 'tasks-changed'
let lastTasks: TasksResponse | null = null
export const peekTasks = () => lastTasks
const keepTasks = (p: Promise<TasksResponse>) =>
  p.then((r) => {
    lastTasks = r
    window.dispatchEvent(new CustomEvent(TASKS_EVENT, { detail: r }))
    return r
  })
export const getTasks = () => keepTasks(api<TasksResponse>('/tasks'))
export const completeTask = (key: string, done = true) =>
  keepTasks(post<TasksResponse>('/tasks/complete', { key, done }))
// Dwell auto-complete: viewing a page long enough clears its read/review tasks.
export const autoCompletePage = (page: string) =>
  keepTasks(post<TasksResponse>('/tasks/auto_complete', { page }))
export const pushTask = (body: {
  key: string
  category: TaskCategory
  title: string
  detail?: string
  href?: string
  /** false: refresh the text but keep it done if already ticked off */
  reopen?: boolean
  items?: TaskLine[]
}) => keepTasks(post<TasksResponse>('/tasks/push', body))

// ---- Notes ----
export const getNotes = (params: { q?: string; ticker?: string } = {}) => {
  const qs = new URLSearchParams()
  if (params.q) qs.set('q', params.q)
  if (params.ticker) qs.set('ticker', params.ticker)
  const s = qs.toString()
  return api<Note[]>(`/notes${s ? `?${s}` : ''}`)
}
export const addNote = (body: NoteIn) => post<Note>('/notes', body)
export const patchNote = (id: number, body: NoteIn) => patch<Note>(`/notes/${id}`, body)
export const deleteNote = (id: number) => del(`/notes/${id}`)
export const getNoteShareStatus = () =>
  api<{ export_ready: boolean; export_dir: string | null }>('/notes/share_status')
export const exportNotes = () =>
  api<{ ok: boolean; dir: string; written: number; skipped: number }>('/notes/export', {
    method: 'POST',
  })

// ---- Fair Value (ValueSource valuation) ----
export const getValuations = () => api<Valuation[]>('/valuation')
export const getValuationSummary = () => api<ValuationSummary>('/valuation/summary')
/** Stocks that crossed into undervalued since the previous import. */
export const getValuationCrossings = () => api<ValuationCrossings>('/valuation/crossings')
/** One ticker's valuation for a cross-reference chip; null when not in the S&P 500 set. */
export const getValuation = (code: string) =>
  shared(`valuation|${code}`, 5_000, () => api<Valuation | null>(`/valuation/${encodeURIComponent(code)}`))
/** ValueSource ranks / metrics / revenue mix; `q` is null when the stock was
 *  never opened on ValueSource (wrapped so "none" differs from "loading"). */
/** moomoo's own Key Metrics figures, keyed by ValueSource's metric names (the
 *  fallback for stocks ValueSource hasn't captured). */
export const getStockMetrics = (code: string) =>
  shared(`stock-metrics|${code}`, 600_000, () =>
    api<Record<string, { v: number | string | null; pct: boolean }>>(`/stock_metrics?code=${encodeURIComponent(code)}`),
  )
/** Every stock opened on ValueSource, side by side (Fair Value → Quality Compare). */
export const getOracleCompare = () => api<OracleCompareRow[]>('/oracle/compare')
export const getStockQuality = (code: string) =>
  shared(`stock-quality|${code}`, 5_000, async () => ({
    q: await api<StockQuality | null>(`/valuation/${encodeURIComponent(code)}/quality`),
  }))
export const getValuationHistory = (code: string) =>
  shared(`valuation-history|${code}`, 60_000, () =>
    api<ValuationHistoryPoint[]>(`/valuation/${encodeURIComponent(code)}/history`),
  )
/** Batch lookup keyed by the code passed in (stock page, watchlist, source calls). */
export const lookupValuations = (codes: string[]) =>
  api<Record<string, Valuation>>(
    `/valuation/lookup?codes=${encodeURIComponent(codes.join(','))}`,
  )

// ---- Tools → Growth Projector (saved candle cache only; services/growth_tools.py)
// ---- phone push (services/push_service.py) ----
export const getPushKey = () => api<{ key: string }>('/push/key')
export const getPushStatus = (endpoint: string) =>
  api<{ subscribed: boolean; kinds?: string[]; last_sent_at?: string | null }>(`/push/status?endpoint=${encodeURIComponent(endpoint)}`)
export const pushSubscribe = (subscription: PushSubscriptionJSON, kinds: string[]) =>
  post<{ endpoint: string; kinds: string[] }>('/push/subscribe', { subscription, kinds })
export const pushUnsubscribe = (endpoint: string) => post<{ removed: boolean }>('/push/unsubscribe', { endpoint })
export const pushTest = (endpoint: string) => post<{ status: number; ok: boolean }>('/push/test', { endpoint })

/** Compare page: weekly closes from the saved candle cache (no moomoo call).
 *  `tr` = the same weeks as a total return (dividends reinvested), null when
 *  the dividends haven't been read; `div_yield` = the last year's, in %. */
export interface ComparePrices {
  series: Record<string, { start: string; end: string; years: number; points: [string, number][]; tr?: number[] | null; div_yield?: number | null }>
  missing: string[]
}
/** Stock page Valuation History: the lines moomoo has no history for (weekly,
 *  saved data). `statements` false = the 40 quarters aren't loaded yet. */
export interface ValuationLines {
  code: string
  series: Partial<Record<'pfcf' | 'pocf' | 'dy', [string, number | null][]>>
  /** the business behind the multiple, quarterly (dated when reported), in % */
  business?: Partial<Record<'rev_g' | 'eps_g' | 'gm' | 'om' | 'nm' | 'roic', [string, number | null][]>>
  statements: boolean
}
export const getValuationLines = (code: string) => api<ValuationLines>(`/stock/valuation_lines?code=${encodeURIComponent(code)}`)
/** Compare: the stock and its closest-sized peers in its moomoo industry plate. */
export interface ComparePeers {
  plate: string | null
  plate_code: string | null
  size: number
  codes: string[]
}
export const getComparePeers = (code: string) => api<ComparePeers>(`/compare/peers?code=${encodeURIComponent(code)}`)
export const getComparePrices = (codes: string[]) =>
  api<ComparePrices>(`/compare/prices?codes=${encodeURIComponent(codes.join(','))}`)
/** Compare: one key number over time per ticker (saved statements + prices). */
export interface CompareMetric {
  metric: string
  label: string
  unit: string
  kind: 'val' | 'q'
  series: Record<string, [string, number | null][]>
  bands: Record<string, { lo: number; median: number; hi: number; min: number; max: number } | null>
  now: Record<string, number | null>
  missing: string[]
  /** P/E, P/S, P/B: moomoo's own history, or rebuilt from statements */
  source?: Record<string, 'moomoo' | 'rebuilt'>
  /** P/E, P/S, P/B: tickers whose moomoo history isn't saved yet */
  moomoo_missing?: string[]
}
export const getCompareMetric = (codes: string[], metric: string, years: number) =>
  api<CompareMetric>(`/compare/metric?codes=${encodeURIComponent(codes.join(','))}&metric=${metric}&years=${years}`)
/** Fetch + save one ticker's 40 quarters of statements (a paced moomoo call). */
export const loadCompareHistory = (code: string) =>
  post<{ code: string; quarters: number; fetched_at: string | null; fetched: boolean }>(`/compare/history?code=${encodeURIComponent(code)}`, {})
export const getToolReturns = (code: string) =>
  api<AssetReturns>(`/tools/returns?code=${encodeURIComponent(code)}`)
export const getHistoryCodes = () => api<HistoryCode[]>('/tools/history_codes')
export interface CorrelationResult {
  codes: string[]
  missing: string[]
  days: number
  from?: string
  to?: string
  /** yearly volatility, % */
  vol: Record<string, number>
  corr: number[][]
  /** yearly covariance in %², so wᵀCw is the portfolio variance */
  cov: number[][]
  note?: string
}
export const getCorrelation = (codes: string[], days: number) =>
  api<CorrelationResult>(`/tools/correlation?codes=${encodeURIComponent(codes.join(','))}&days=${days}`)
/** `hold` = sessions each call is held (5 / 10 / 21); `shorts` also sells the bearish calls. */
export const getSourcePortfolios = (hold = 21, shorts = false) =>
  api<SourcePortfolio[]>(`/tools/source_portfolios?hold=${hold}&shorts=${shorts}`)
export const getSourcePortfolio = (source: string, hold = 21, shorts = false) =>
  api<SourcePortfolio>(`/tools/source_portfolio?source=${encodeURIComponent(source)}&hold=${hold}&shorts=${shorts}`)

/* ---- Rankings (#/rankings) ---- */
export const getRankings = (universe: string, minCap: number) =>
  api<import('../types').RankingsPayload>(`/rankings?universe=${universe}&min_cap=${minCap}`)
export const startRankingsBackfill = () =>
  post<import('../types').RankingsPayload['backfill']>('/rankings/backfill', {})
