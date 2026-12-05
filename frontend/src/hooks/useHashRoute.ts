import { useEffect, useState } from 'react'
import { displayCode, tradableCode } from '../lib/format'
import type { Account } from '../types'

export type PageView =
  | 'home'
  | 'account'
  | 'alerts'
  | 'watchlist'
  | 'signals'
  | 'screener'
  | 'earnings'
  | 'valuation'
  | 'qmi'
  | 'strategies'
  | 'backtest'
  | 'chart-scan'
  | 'insight'
  | 'accuracy'
  | 'learn'
  | 'news'
  | 'notes'
  | 'mail'
  | 'more'
  | 'preferences'
  | 'themes'
  | 'tools'
  | 'compare'
  | 'rankings'

/** Insight's sub-tabs. The active one is a remembered preference, not part of
 *  the route — Source Accuracy is its own page now ('#/accuracy'). */
export type InsightTab = 'discord' | 'nova' | 'mer' | 'trendfeed' | 'mentor' | 'newsletter'

export type Route =
  | {
      view: PageView
      strategyId?: string
      lessonId?: number
      /** Source Accuracy: which source to pre-filter and highlight. */
      source?: string
      section?: 'patterns' | 'indicators' | 'terms'
      family?: 'candlestick' | 'bounce'
      patternKey?: string
      indicatorKey?: string
      /** Learn → Financial Terms: one term ('#/learn/terms/{key}'). */
      termKey?: string
      /** Insight: open on a specific tab, optionally scrolled to one video. */
      insightTab?: InsightTab
      insightVideo?: string
      /** News: scroll to / highlight one item on arrival. */
      newsFocus?: number
      /** Signals: one ticker's Signal Summary + its tracked rows on top. */
      signalsCode?: string
      /** Backtest: pre-fill this ticker ('#/backtest/{code}', the stock page's button). */
      backtestCode?: string
      /** Signals: the setup to open on ('{strategy_id}-{DAY|WEEK}'). */
      signalsSetup?: string
      /** Watchlist: open on the Chart Signals view. */
      watchView?: 'chart-signals' | 'health' | 'ideas'
      /** Themes: one theme's page ('#/themes/{plate}'); Screener: screen that theme. */
      themeCode?: string
      /** Screener: the Chart Patterns mode, scrolled to this ticker's card ('#/screener/patterns/{code}'). */
      patternCode?: string
      /** Alerts: one stock's alerts, searched for and scrolled to ('#/alerts/{code}'). */
      alertsCode?: string
      /** Account: open on this tab ('#/account/{tab}[/{anchor}]'). */
      accountTab?: 'overview' | 'positions' | 'analyzer' | 'orders' | 'performance' | 'lessons'
      /** Tools: which tool ('#/tools/{tool}'). */
      tool?: import('../components/pages/ToolsPage').ToolKey
      /** Compare: the tickers in the link ('#/compare/AAPL,MSFT'). */
      compareCodes?: string[]
      /** Rankings: the board open on top ('#/rankings/{board}'). */
      rankBoard?: string
      /** Account / Fair Value: scroll to the element with this id on arrival. */
      focusId?: string
      /** Account: the link names its account ('#/account/lessons/trade-1/paper'); the switch follows it. */
      linkAccount?: Account
    }
  | { view: 'stock'; code: string; account: Account }

const PAGES: Record<string, PageView> = {
  '': 'home',
  '#': 'home',
  '#/': 'home',
  '#/account': 'account',
  '#/analytics': 'account', // old bookmark alias
  '#/alerts': 'alerts',
  '#/watchlist': 'watchlist',
  '#/signals': 'signals',
  '#/screener': 'screener',
  '#/earnings': 'earnings',
  '#/valuation': 'valuation',
  '#/qmi': 'qmi',
  '#/strategies': 'strategies',
  '#/backtest': 'backtest',
  '#/chart-scan': 'chart-scan',
  '#/insight': 'insight',
  '#/accuracy': 'accuracy',
  '#/discord': 'insight', // old bookmark alias → Insight (Discord tab)
  '#/learn': 'learn',
  '#/news': 'news',
  '#/notes': 'notes',
  '#/mail': 'mail',
  '#/more': 'more',
  '#/preferences': 'preferences',
  '#/themes': 'themes',
  '#/tools': 'tools',
  '#/compare': 'compare',
  '#/rankings': 'rankings',
}

const VIEW_LABEL: Record<PageView, string> = {
  home: 'Dashboard',
  account: 'Account',
  alerts: 'Alerts',
  watchlist: 'Watchlist',
  signals: 'Signals',
  screener: 'Screener',
  earnings: 'Earnings',
  valuation: 'Valuation',
  qmi: 'Valuation',
  strategies: 'Strategies',
  backtest: 'Backtest',
  'chart-scan': 'Chart Scan',
  insight: 'Insight',
  accuracy: 'Source Accuracy',
  learn: 'Learn',
  news: 'News',
  notes: 'Notes',
  mail: 'Mail Digest',
  more: 'More',
  preferences: 'Preferences',
  themes: 'Themes',
  tools: 'Tools',
  compare: 'Compare',
  rankings: 'Rankings',
}

/** Parse a hash into a route (pure — also used for the back-button label). */
export function routeOf(hash: string): Route {
  // '#/watchlist/chart-signals' opens the Watchlist on its Chart Signals view
  // (where the Dashboard's signal panel links).
  if (hash === '#/watchlist/chart-signals') return { view: 'watchlist', watchView: 'chart-signals' }
  // '#/watchlist/health' opens Watchlist Health (the weekly review task)
  if (hash === '#/watchlist/health') return { view: 'watchlist', watchView: 'health' }
  // '#/watchlist/ideas' opens Watchlist Ideas (the daily ideas task)
  if (hash === '#/watchlist/ideas') return { view: 'watchlist', watchView: 'ideas' }
  // '#/signals/{code}' opens Signals focused on one ticker (the stock page's
  // Signal Summary links here).
  // '#/signals/{code}/{strategy_id}-{DAY|WEEK}' also opens that one setup
  // (Activity rows, Daily Review tasks, notifications).
  const sg = hash.match(/^#\/signals\/([^/]+)(?:\/([a-z0-9_]+-(?:DAY|WEEK)))?$/)
  if (sg) return { view: 'signals', signalsCode: decodeURIComponent(sg[1]), signalsSetup: sg[2] }
  const m = hash.match(/^#\/stock\/([^/]+)\/(paper|real)$/)
  if (m) {
    return { view: 'stock', code: tradableCode(decodeURIComponent(m[1])), account: m[2] as Account }
  }
  // '#/themes/{plate}' = one theme; '#/screener/theme/{plate}' screens it.
  const tm = hash.match(/^#\/themes\/(US\.[A-Z0-9]+)$/)
  if (tm) return { view: 'themes', themeCode: tm[1] }
  const sp = hash.match(/^#\/screener\/patterns\/([^/]+)$/)
  if (sp) return { view: 'screener', patternCode: decodeURIComponent(sp[1]) }
  const st = hash.match(/^#\/screener\/theme\/(US\.[A-Z0-9]+)$/)
  if (st) return { view: 'screener', themeCode: st[1] }
  // '#/screener/{strategyId}' pre-loads that strategy's screen guide
  const sm = hash.match(/^#\/screener\/([\w-]+)$/)
  if (sm) {
    return { view: 'screener', strategyId: sm[1] }
  }
  // '#/learn/patterns/bounce/{key}' = one EMA-bounce shape (checked first).
  const bm = hash.match(/^#\/learn\/patterns\/bounce\/([\w-]+)$/)
  if (bm) {
    return { view: 'learn', section: 'patterns', family: 'bounce', patternKey: bm[1] }
  }
  // '#/learn/patterns' = the pattern library; '/patterns/{key}' = one candlestick pattern
  const pm = hash.match(/^#\/learn\/patterns(?:\/([\w-]+))?$/)
  if (pm) {
    return { view: 'learn', section: 'patterns', patternKey: pm[1] }
  }
  // '#/learn/indicators' = the indicator reference; '/indicators/{key}' = one indicator
  const im = hash.match(/^#\/learn\/indicators(?:\/([\w-]+))?$/)
  if (im) {
    return { view: 'learn', section: 'indicators', indicatorKey: im[1] }
  }
  // '#/learn/terms' = the Financial Terms guide; '/terms/{key}' = one term
  const lt = hash.match(/^#\/learn\/terms(?:\/([\w-]+))?$/)
  if (lt) {
    return { view: 'learn', section: 'terms', termKey: lt[1] }
  }
  // '#/learn/{id}' opens one lesson (deep-linkable + back-button friendly)
  const lm = hash.match(/^#\/learn\/(\d+)$/)
  if (lm) {
    return { view: 'learn', lessonId: Number(lm[1]) }
  }
  // '#/accuracy/{source}' opens Source Accuracy already filtered to (and with
  // the board row picked out for) one source — where the per-source badges on
  // Insight point. '#/insight/accuracy' is the old in-tab bookmark.
  const am = hash.match(/^#\/(?:insight\/)?accuracy(?:\/(.+))?$/)
  if (am) {
    return { view: 'accuracy', source: am[1] ? decodeURIComponent(am[1]) : undefined }
  }
  // '#/insight/{tab}[/{videoId}]' opens Insight on a tab, optionally scrolled to
  // one video — where the stock page's per-source insight cards point.
  const iv = hash.match(/^#\/insight\/(discord|nova|mer|trendfeed|mentor|newsletter)(?:\/(.+))?$/)
  if (iv) {
    return {
      view: 'insight',
      insightTab: iv[1] as InsightTab,
      insightVideo: iv[2] ? decodeURIComponent(iv[2]) : undefined,
    }
  }
  // '#/backtest/{code}' opens Backtest with that one ticker filled in.
  const bt = hash.match(/^#\/backtest\/([^/]+)$/)
  if (bt) return { view: 'backtest', backtestCode: decodeURIComponent(bt[1]) }
  // '#/alerts/{code}' opens Alerts on one stock's card (a Daily Review alert task).
  const al = hash.match(/^#\/alerts\/([^/]+)$/)
  if (al) return { view: 'alerts', alertsCode: decodeURIComponent(al[1]) }
  // '#/account/{tab}[/{anchor}]': a tab, optionally scrolled to one panel
  // (open-orders, trade-review), where the order and review tasks point.
  const ac = hash.match(/^#\/account\/(overview|positions|analyzer|orders|performance|lessons)(?:\/([\w.-]+))?(?:\/(paper|real))?$/)
  if (ac) return { view: 'account', accountTab: ac[1] as 'overview', focusId: ac[2], linkAccount: ac[3] as Account | undefined }
  // '#/compare/AAPL,MSFT' opens Compare on those tickers
  const cmp = hash.match(/^#\/compare\/([A-Za-z0-9.,-]+)$/)
  if (cmp) return { view: 'compare', compareCodes: cmp[1].split(',').filter(Boolean).map((c) => (/^[A-Z]{2}\./.test(c.toUpperCase()) ? c.toUpperCase() : `US.${c.toUpperCase()}`)) }
  // '#/rankings/{board}' opens Rankings on one leaderboard.
  const rk = hash.match(/^#\/rankings\/([\w-]+)$/)
  if (rk) return { view: 'rankings', rankBoard: rk[1] }
  // '#/tools/{tool}' opens one tool.
  const tl = hash.match(/^#\/tools\/(growth|size|average|equity|drawdown|fire|rebalance|correlation)$/)
  if (tl) return { view: 'tools', tool: tl[1] as import('../components/pages/ToolsPage').ToolKey }
  // '#/valuation/new' = Fair Value scrolled to Newly Undervalued.
  if (hash === '#/valuation/new') return { view: 'valuation', focusId: 'newly-undervalued' }
  // '#/news/{id}' opens the News page scrolled to / highlighting one item.
  const nm = hash.match(/^#\/news\/(\d+)$/)
  if (nm) {
    return { view: 'news', newsFocus: Number(nm[1]) }
  }
  return { view: PAGES[hash] ?? 'home' }
}

const labelOf = (r: Route) => (r.view === 'stock' ? displayCode(r.code) : VIEW_LABEL[r.view])

const titleCase = (s: string) => s.replace(/(^|[-_\s])(\w)/g, (_, sep, c) => (sep ? ' ' : '') + c.toUpperCase())

/** The browser-tab title for a route: the specific thing first (a ticker, a
 *  page, then its sub-view) so it survives the tab's truncation, e.g.
 *  "NVDA", "Alerts · AMD", "Learn · Patterns", "Tools · Growth". Only
 *  URL-driven sub-views count; in-page tabs (Insight, Account) would go stale. */
export function pageTitle(r: Route): string {
  if (r.view === 'stock') return displayCode(r.code)
  const base = VIEW_LABEL[r.view]
  let sub: string | undefined
  switch (r.view) {
    case 'home':
      return 'Dashboard'
    case 'alerts':
      sub = r.alertsCode && displayCode(r.alertsCode)
      break
    case 'signals':
      sub = r.signalsCode && displayCode(r.signalsCode)
      break
    case 'backtest':
      sub = r.backtestCode && displayCode(r.backtestCode)
      break
    case 'accuracy':
      sub = r.source
      break
    case 'learn':
      sub =
        r.section === 'patterns'
          ? r.patternKey ? titleCase(r.patternKey) : 'Patterns'
          : r.section === 'indicators'
            ? r.indicatorKey ? titleCase(r.indicatorKey) : 'Indicators'
            : r.section === 'terms'
              ? r.termKey ? titleCase(r.termKey) : 'Financial Terms'
              : r.lessonId != null ? 'Lesson' : undefined
      break
    case 'tools':
      sub = r.tool && titleCase(r.tool)
      break
  }
  return sub ? `${base} · ${sub}` : base
}

// Remember the page navigated away from, so a detail page can offer a real
// "back to where I was" instead of always dumping the user on the dashboard.
// Registered once at import time — before React mounts — so it always sees a
// hashchange before the router re-renders on it.
let prevHash: string | null = null
let curHash = window.location.hash
// A back/forward navigation (browser buttons or previousPage's history.back())
// fires popstate immediately before hashchange; on those we let the browser
// restore the old scroll position. Any other hash change is a forward navigation
// (a link / window.location.hash =) and should land at the top of the new page.
// A TIMESTAMP, not a sticky boolean: a stray popstate (some browsers fire one on
// load, or other history use) would otherwise leave a boolean stuck true and
// swallow the next forward scroll.
/** The key a page's scroll is saved under: its view, except that Learn's list
 *  tabs each get their own (`learn:videos`, `learn:patterns`, `learn:indicators`)
 *  and its detail pages none, so reading a lesson never overwrites the list's
 *  position. */
export function scrollKeyOf(hash: string): string {
  const r = routeOf(hash)
  if (r.view === 'themes') return r.themeCode ? 'themes:detail' : 'themes'
  if (r.view !== 'learn') return r.view
  if (r.lessonId != null || r.patternKey || r.indicatorKey || r.termKey) return 'learn:detail'
  return `learn:${r.section ?? 'videos'}`
}

/* ---- back to the stock page you just left, at the same spot --------------
 *
 * Leaving a stock page for another page (a source on Insight, a term, the Fair
 * Value page …) keeps that stock page mounted but hidden (App.tsx renders
 * keptStockPage()), with where you were on it. Coming STRAIGHT back to that
 * same stock — by ← back, the browser back, or a link — just shows it again
 * and scrolls to that spot: nothing reloads, so nothing jumps. Only one hop:
 * going on to a third page, or opening a different stock, drops it. Moving
 * around inside the page you went to (its tabs, a video) isn't a hop. */
let stockReturn: { code: string; account: Account; y: number; via: string } | null = null
let pendingStockScroll: { code: string; y: number } | null = null

function trackStockReturn(from: string, to: string) {
  pendingStockScroll = null // good for the one arrival it was set for
  const a = routeOf(from)
  const b = routeOf(to)
  if (a.view === 'stock' && b.view !== 'stock') {
    stockReturn = { code: a.code, account: a.account, y: Math.round(window.scrollY), via: b.view }
    return
  }
  if (!stockReturn) return
  if (b.view === 'stock') {
    if (b.code === stockReturn.code && a.view === stockReturn.via) pendingStockScroll = { code: b.code, y: stockReturn.y }
    stockReturn = null
    return
  }
  if (b.view !== stockReturn.via) stockReturn = null // a second hop
}

/** The scroll to return to on arriving back at `code`. Not consumed here
 *  (StrictMode runs effects twice in dev); the next navigation clears it. */
export function takeStockReturnScroll(code: string): number | null {
  const p = pendingStockScroll
  return p && p.code === code ? p.y : null
}

/** The stock page to keep mounted (hidden) behind the current one, if any. */
export function keptStockPage(): { code: string; account: Account } | null {
  return stockReturn ? { code: stockReturn.code, account: stockReturn.account } : null
}

// Telling Back / Forward apart from a link: Chrome fires popstate for EVERY
// hash change, a plain link click included, so "a popstate just happened" can't
// mean "history traversal" — it made every link land mid-page (the old scroll,
// clamped to the new page: on a phone, a lesson opened at its BOTTOM). Instead
// each entry is stamped with a number as we arrive on it; a popstate onto an
// entry that already HAS a stamp is a real traversal, one onto a fresh entry
// (state null) is a link.
let navIdx = typeof history.state?.navIdx === 'number' ? (history.state.navIdx as number) : 0
const stamp = (n: number) => {
  try {
    history.replaceState({ ...(history.state ?? {}), navIdx: n }, '')
  } catch {
    /* replaceState can throw in odd embeds — then we just don't stamp */
  }
}
stamp(navIdx)

/* ---- this tab's own history: each entry's page and scroll ----------------
 * Keyed by the entry's navIdx stamp, kept in sessionStorage (per tab, survives
 * a reload just like the browser's history). It names the page "← Back" goes
 * to (the real previous entry, however deep) and remembers where you were on
 * each, so going back to a stock page any number of steps later lands at the
 * same spot. */
type NavEntry = { hash: string; y: number }
const NAV_KEY = 'nav.entries.v1'
let entries: Record<number, NavEntry> = {}
try {
  entries = JSON.parse(sessionStorage.getItem(NAV_KEY) || '{}') ?? {}
} catch {
  /* blocked storage — in-memory only */
}
const saveEntries = () => {
  try {
    sessionStorage.setItem(NAV_KEY, JSON.stringify(entries))
  } catch {
    /* blocked storage */
  }
}
let curIdx = navIdx
entries[curIdx] = { hash: curHash, y: entries[curIdx]?.hash === curHash ? entries[curIdx].y : 0 }
saveEntries()
/** True when the latest navigation was Back / Forward (not a link). */
let lastWasPop = false
/** Bumped on every navigation — a stable effect dependency for "a new arrival". */
export let navSeq = 0

let lastPopAt = 0
window.addEventListener('popstate', (e) => {
  if (typeof e.state?.navIdx === 'number') {
    lastPopAt = Date.now()
    navIdx = e.state.navIdx
  }
})
window.addEventListener('hashchange', () => {
  const next = window.location.hash
  if (next === curHash) return
  // Remember the OUTGOING page's scroll position (keyed by its view) BEFORE we
  // reset scroll below — so a page using useScrollMemory can restore it when the
  // user comes back. Captured here, at nav time, because the forced scroll-to-top
  // fires while the old page is still mounted (a scroll listener would otherwise
  // save 0 and wipe the real position). See hooks/useScrollMemory.ts.
  try {
    sessionStorage.setItem(`scroll:${scrollKeyOf(curHash)}`, String(Math.round(window.scrollY)))
  } catch {
    /* private mode / blocked storage */
  }
  entries[curIdx] = { hash: curHash, y: Math.round(window.scrollY) }
  navSeq++
  trackStockReturn(curHash, next)
  // Don't record a stock page as the thing to go "back" to when hopping
  // between tickers — keep pointing at the last real page.
  if (routeOf(curHash).view !== 'stock' || routeOf(next).view !== 'stock') {
    prevHash = curHash
  }
  curHash = next
  // A pop within the last ~100ms means this hashchange came from history
  // traversal → leave the scroll for the browser to restore.
  if (Date.now() - lastPopAt < 100) {
    lastWasPop = true
    curIdx = navIdx
    entries[curIdx] = { hash: next, y: entries[curIdx]?.hash === next ? entries[curIdx].y : 0 }
    saveEntries()
    return
  }
  lastWasPop = false
  stamp(++navIdx) // a new entry (link / location.hash =): stamp it
  curIdx = navIdx
  // a new entry discards the old forward branch
  for (const k of Object.keys(entries)) if (Number(k) >= curIdx) delete entries[Number(k)]
  entries[curIdx] = { hash: next, y: 0 }
  saveEntries()
  // Forward navigation: start the new page at the top. Scroll now (the old page
  // is still mounted) AND again after the new page commits, so nothing that
  // reflows during the route swap leaves us stranded mid-page.
  window.scrollTo(0, 0)
  requestAnimationFrame(() => window.scrollTo(0, 0))
})

/** Arrived back (Back / Forward, any number of steps) on stock page `code`:
 *  where you were on it then. Not consumed (StrictMode); cleared by the next
 *  navigation. */
export function stockPopScroll(code: string): number | null {
  if (!lastWasPop) return null
  const r = routeOf(curHash)
  if (r.view !== 'stock' || r.code !== code) return null
  const y = entries[curIdx]?.y ?? 0
  return y > 2 ? y : null
}

/** Where "← back" should go: the page the user came from, or the dashboard if
 *  they landed here directly (fresh tab, bookmark, reload). Read during render;
 *  the app re-renders on every hashchange, so it is always current. */
export function previousPage(): { label: string; go: () => void } {
  // the real previous history entry — what history.back() lands on
  const prev = curIdx > 0 ? entries[curIdx - 1] : undefined
  if (prev) return { label: labelOf(routeOf(prev.hash)), go: () => window.history.back() }
  if (prevHash == null) {
    return { label: 'Dashboard', go: () => { window.location.hash = '#/' } }
  }
  const hash = prevHash
  return {
    label: labelOf(routeOf(hash)),
    // history.back() rather than assigning the hash: it pops the entry instead
    // of pushing a new one, so the browser can restore the previous scroll
    // position and the back button doesn't accumulate a loop.
    go: () => window.history.back(),
  }
}

/** Tiny hash router: '#/' = dashboard, '#/account' etc., and
 *  '#/stock/{code}/{account}' = stock detail. */
export function useHashRoute(): Route {
  const [hash, setHash] = useState(window.location.hash)

  useEffect(() => {
    const onChange = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  return routeOf(hash)
}

export const themeHref = (code: string) => `#/themes/${code}`

export const stockHref = (code: string, account: Account) =>
  `#/stock/${encodeURIComponent(tradableCode(code))}/${account}`

/** Deep link to an Insight tab, optionally scrolled to one video. */
export const insightHref = (tab: InsightTab, videoId?: string) =>
  `#/insight/${tab}${videoId ? `/${encodeURIComponent(videoId)}` : ''}`
