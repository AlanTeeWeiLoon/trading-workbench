import { useCallback, useEffect, useRef, useState } from 'react'
import { getSetting, putSetting } from '../api/client'

/* The Dashboard's customizable layout: which widgets show, in what order,
 * how wide, which are starred into Favorites (always on top), which are
 * collapsed. Saved to the backend setting `dashboard_layout` (so the PC and
 * the phone share it) with a localStorage copy for an instant first paint. */

export type WidgetId =
  | 'launch'
  | 'portfolio'
  | 'markets'
  | 'fairvalue'
  | 'macro'
  | 'movers'
  | 'heatmap'
  | 'insights'
  | 'news'
  | 'earnings'
  | 'setups'
  | 'working'
  | 'themes'
  | 'recent'
  | 'holdings'
  | 'mymovers'
  | 'radar'
  | 'valuepicks'
  | 'learning'
  | 'plan'
  | 'whatsnew'
  | 'cot'

export type SectionId = 'favorites' | 'overview' | 'mine' | 'today' | 'market' | 'trading'
export type Size = 'third' | 'half' | 'full'

export interface WidgetMeta {
  id: WidgetId
  title: string
  blurb: string
  /** a Sidebar ICONS key */
  icon: string
  accent: string
  section: Exclude<SectionId, 'favorites'>
  size: Size
  /** widths it may take (tables need the full row) */
  sizes: Size[]
  /** spans two rows when Small on a wide screen, so two short widgets stack beside it */
  tall?: boolean
  href?: string
}

export const WIDGETS: Record<WidgetId, WidgetMeta> = {
  launch: { id: 'launch', title: 'Quick Launch', blurb: 'Jump to any feature, with what is new in each', icon: 'dashboard', accent: '#7c6cf0', section: 'overview', size: 'full', sizes: ['full'] },
  portfolio: { id: 'portfolio', title: 'Portfolio', blurb: 'Equity curve, today and open P&L, win rate', icon: 'account', accent: '#6366f1', section: 'overview', size: 'full', sizes: ['half', 'full'], href: '#/account' },
  recent: { id: 'recent', title: 'Recently Viewed', blurb: 'The stocks you opened lately, with today’s move', icon: 'candles', accent: '#38bdf8', section: 'mine', size: 'full', sizes: ['half', 'full'] },
  whatsnew: { id: 'whatsnew', title: "What's New", blurb: 'Everything new on the names you hold or watch: alerts, calls, fills, setups', icon: 'alerts', accent: '#fab219', section: 'mine', size: 'half', sizes: ['third', 'half', 'full'], tall: true },
  holdings: { id: 'holdings', title: 'Holdings', blurb: 'Your biggest positions: weight, today and total P&L', icon: 'account', accent: '#6366f1', section: 'mine', size: 'half', sizes: ['third', 'half', 'full'] },
  mymovers: { id: 'mymovers', title: 'Your Movers', blurb: 'What moved most today among your positions and watchlists', icon: 'signals', accent: '#22c55e', section: 'mine', size: 'half', sizes: ['third', 'half', 'full'] },
  radar: { id: 'radar', title: 'Alerts Radar', blurb: 'Price alerts closest to firing, and the ones that just did', icon: 'alerts', accent: '#ec6fae', section: 'mine', size: 'half', sizes: ['third', 'half', 'full'], href: '#/alerts' },
  valuepicks: { id: 'valuepicks', title: 'Value Picks', blurb: 'Your names trading well below ValueSource fair value', icon: 'valuation', accent: '#0d9488', section: 'mine', size: 'half', sizes: ['third', 'half', 'full'], href: '#/valuation' },
  learning: { id: 'learning', title: 'Continue Learning', blurb: 'Pick up where you left off, plus a term of the day', icon: 'learn', accent: '#46b3a3', section: 'today', size: 'third', sizes: ['third', 'half', 'full'], href: '#/learn' },
  plan: { id: 'plan', title: "Today's Plan", blurb: 'Your Daily Review as a ring: done, open by category, up next', icon: 'qmi', accent: '#fab219', section: 'today', size: 'third', sizes: ['third', 'half', 'full'] },
  markets: { id: 'markets', title: 'Markets', blurb: 'S&P 500, Nasdaq, Dow and the cross-asset pulse', icon: 'signals', accent: '#22b8cf', section: 'overview', size: 'full', sizes: ['half', 'full'] },
  insights: { id: 'insights', title: "Today's Insights", blurb: 'What the followed channels said today', icon: 'insight', accent: '#a78bfa', section: 'today', size: 'third', sizes: ['third', 'half', 'full'], href: '#/insight' },
  news: { id: 'news', title: 'Top News', blurb: 'Headlines, names you track first', icon: 'news', accent: '#3987e5', section: 'today', size: 'third', sizes: ['third', 'half', 'full'], href: '#/news' },
  setups: { id: 'setups', title: 'Live Setups', blurb: 'Strategy setups firing on your names', icon: 'strategies', accent: '#199e70', section: 'today', size: 'third', sizes: ['third', 'half', 'full'], href: '#/signals' },
  earnings: { id: 'earnings', title: 'Earnings This Week', blurb: 'Your names reporting soon', icon: 'earnings', accent: '#a855f7', section: 'today', size: 'third', sizes: ['third', 'half', 'full'], href: '#/earnings' },
  macro: { id: 'macro', title: 'Macro', blurb: 'Fed rate odds and the economic calendar', icon: 'earnings', accent: '#d6a03a', section: 'market', size: 'half', sizes: ['third', 'half', 'full'] },
  movers: { id: 'movers', title: 'Market Movers', blurb: 'Gainers, losers, pre / after hours, sectors, up/downgrades', icon: 'screener', accent: '#c98a2b', section: 'market', size: 'half', sizes: ['half', 'full'] },
  themes: { id: 'themes', title: 'Theme Momentum', blurb: 'The hottest and coldest themes today and this week', icon: 'themes', accent: '#8b5cf6', section: 'market', size: 'half', sizes: ['half', 'full'], href: '#/themes' },
  fairvalue: { id: 'fairvalue', title: 'Market Valuation', blurb: 'How much of the S&P 500 trades cheap vs rich', icon: 'valuation', accent: '#0d9488', section: 'market', size: 'full', sizes: ['half', 'full'], href: '#/valuation' },
  cot: { id: 'cot', title: 'Futures Positioning', blurb: 'Big money vs retail in index, gold, oil, dollar and bond futures (CFTC COT)', icon: 'signals', accent: '#3987e5', section: 'market', size: 'full', sizes: ['half', 'full'] },
  heatmap: { id: 'heatmap', title: 'Heat Map', blurb: 'Your positions and watchlists, last session', icon: 'watchlist', accent: '#f59e0b', section: 'market', size: 'full', sizes: ['half', 'full'], href: '#/watchlist' },
  // Positions, Order History and Performance moved to the Account page's tabs.
  working: { id: 'working', title: 'Working Orders & Exits', blurb: 'Open paper orders and app-managed stops', icon: 'alerts', accent: '#ef4444', section: 'trading', size: 'full', sizes: ['half', 'full'], href: '#/account' },
}

export const SECTIONS: Record<SectionId, { title: string; blurb: string; icon: string; accent: string }> = {
  favorites: { title: 'Favorites', blurb: 'Your starred widgets, always first', icon: 'watchlist', accent: '#fab219' },
  overview: { title: 'Overview', blurb: 'Your account and the market at a glance', icon: 'dashboard', accent: '#7c6cf0' },
  mine: { title: 'Your Stocks', blurb: 'What you opened, hold, watch and set alerts on', icon: 'watchlist', accent: '#38bdf8' },
  today: { title: "Today's Brief", blurb: 'Insights, news, earnings and setups for today', icon: 'insight', accent: '#a78bfa' },
  market: { title: 'Market', blurb: 'Macro, movers, valuation and your heat map', icon: 'signals', accent: '#22b8cf' },
  trading: { title: 'Trading', blurb: 'Working orders and exits (positions, history and performance live on Account)', icon: 'account', accent: '#6366f1' },
}

export interface Layout {
  v: 1
  /** category order (favorites is always first) */
  sections: Exclude<SectionId, 'favorites'>[]
  /** widget order inside each section, favorites included */
  order: Record<SectionId, WidgetId[]>
  favorites: WidgetId[]
  hidden: WidgetId[]
  sizes: Partial<Record<WidgetId, Size>>
  collapsed: WidgetId[]
  collapsedSections: SectionId[]
}

const CATS: Exclude<SectionId, 'favorites'>[] = ['overview', 'mine', 'today', 'market', 'trading']

export function defaultLayout(): Layout {
  const order = { favorites: [] } as unknown as Record<SectionId, WidgetId[]>
  for (const c of CATS) order[c] = (Object.values(WIDGETS) as WidgetMeta[]).filter((w) => w.section === c).map((w) => w.id)
  return { v: 1, sections: [...CATS], order, favorites: [], hidden: [], sizes: {}, collapsed: [], collapsedSections: [] }
}

/** Repair a saved layout against the current widget list: unknown ids dropped,
 *  widgets added since it was saved appended to their home section. */
export function normalize(raw: unknown): Layout {
  const d = defaultLayout()
  if (!raw || typeof raw !== 'object' || (raw as Layout).v !== 1) return d
  const l = raw as Layout
  const known = (id: unknown): id is WidgetId => typeof id === 'string' && id in WIDGETS
  const favorites = (l.favorites ?? []).filter(known)
  const sections = [...new Set((l.sections ?? []).filter((s) => CATS.includes(s)))]
  // 'Your Stocks' (added 2026-10) goes right under Overview for saved layouts
  if (!sections.includes('mine')) sections.splice(Math.max(0, sections.indexOf('overview') + 1), 0, 'mine')
  for (const c of CATS) if (!sections.includes(c)) sections.push(c)
  const order = { favorites: [...new Set((l.order?.favorites ?? []).filter(known))] } as Record<SectionId, WidgetId[]>
  for (const f of favorites) if (!order.favorites.includes(f)) order.favorites.push(f)
  order.favorites = order.favorites.filter((f) => favorites.includes(f))
  for (const c of CATS) {
    const saved = (l.order?.[c] ?? []).filter((id) => known(id) && WIDGETS[id].section === c)
    order[c] = [...new Set([...saved, ...d.order[c]])]
  }
  const sizes: Layout['sizes'] = {}
  for (const [id, s] of Object.entries(l.sizes ?? {})) if (known(id) && WIDGETS[id].sizes.includes(s as Size)) sizes[id] = s as Size
  return {
    v: 1,
    sections,
    order,
    favorites,
    hidden: (l.hidden ?? []).filter(known),
    sizes,
    collapsed: (l.collapsed ?? []).filter(known),
    collapsedSections: (l.collapsedSections ?? []).filter((s) => s === 'favorites' || CATS.includes(s as never)),
  }
}

const KEY = 'dashboard_layout'
const LS = 'dashboard.layout'

function readLocal(): Layout {
  try {
    return normalize(JSON.parse(localStorage.getItem(LS) || 'null'))
  } catch {
    return defaultLayout()
  }
}

/** The layout + its edit operations. Edits save locally at once and to the
 *  backend after a short pause (so a drag doesn't fire a write per frame). */
export function useDashboardLayout() {
  const [layout, setLayout] = useState<Layout>(readLocal)
  const timer = useRef(0)
  const dirty = useRef(false)

  useEffect(() => {
    let alive = true
    getSetting<Layout>(KEY)
      .then((r) => {
        if (alive && r.value && !dirty.current) setLayout(normalize(r.value))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const commit = useCallback((next: Layout) => {
    dirty.current = true
    setLayout(next)
    try {
      localStorage.setItem(LS, JSON.stringify(next))
    } catch {
      // private mode: the backend copy still saves
    }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void putSetting(KEY, next).catch(() => {}), 600)
  }, [])

  const latest = useRef(layout)
  latest.current = layout
  const update = useCallback((fn: (l: Layout) => Layout) => commit(fn(latest.current)), [commit])

  const sizeOf = (id: WidgetId): Size => layout.sizes[id] ?? WIDGETS[id].size

  const ops = {
    toggleFavorite: (id: WidgetId) =>
      update((l) => {
        const fav = l.favorites.includes(id)
        const favorites = fav ? l.favorites.filter((f) => f !== id) : [...l.favorites, id]
        const order = { ...l.order, favorites: fav ? l.order.favorites.filter((f) => f !== id) : [...l.order.favorites, id] }
        return { ...l, favorites, order }
      }),
    toggleHidden: (id: WidgetId) =>
      update((l) => ({ ...l, hidden: l.hidden.includes(id) ? l.hidden.filter((h) => h !== id) : [...l.hidden, id] })),
    toggleCollapsed: (id: WidgetId) =>
      update((l) => ({ ...l, collapsed: l.collapsed.includes(id) ? l.collapsed.filter((h) => h !== id) : [...l.collapsed, id] })),
    toggleSection: (s: SectionId) =>
      update((l) => ({
        ...l,
        collapsedSections: l.collapsedSections.includes(s) ? l.collapsedSections.filter((x) => x !== s) : [...l.collapsedSections, s],
      })),
    setSize: (id: WidgetId, size: Size) => update((l) => ({ ...l, sizes: { ...l.sizes, [id]: size } })),
    reorder: (section: SectionId, ids: WidgetId[]) => update((l) => ({ ...l, order: { ...l.order, [section]: ids } })),
    moveSection: (s: Exclude<SectionId, 'favorites'>, dir: -1 | 1) =>
      update((l) => {
        const i = l.sections.indexOf(s)
        const j = i + dir
        if (i < 0 || j < 0 || j >= l.sections.length) return l
        const sections = [...l.sections]
        ;[sections[i], sections[j]] = [sections[j], sections[i]]
        return { ...l, sections }
      }),
    reset: () => update(() => defaultLayout()),
  }

  /** Widgets to render in a section, in order (favorites leave their home section). */
  const widgetsIn = (s: SectionId): WidgetId[] =>
    s === 'favorites'
      ? layout.order.favorites.filter((id) => !layout.hidden.includes(id))
      : layout.order[s].filter((id) => !layout.hidden.includes(id) && !layout.favorites.includes(id))

  return { layout, ops, sizeOf, widgetsIn }
}
