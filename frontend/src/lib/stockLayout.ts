/**
 * The stock page's layout preferences — group order, panel order inside each
 * group, hidden groups / panels and folded groups. Saved to the backend
 * setting `stock_layout` (so the PC and the phone share one layout), with a
 * localStorage copy so the page opens in your order before the fetch lands.
 * Same pattern as lib/dashboardLayout.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getSetting, putSetting } from '../api/client'

export type StockGroupId = 'overview' | 'chart' | 'technicals' | 'fundamentals' | 'valuation' | 'insight' | 'trading'

/** Every group's panels in their default order. A panel id is unique page-wide. */
export const STOCK_PANELS: Record<StockGroupId, { id: string; label: string }[]> = {
  overview: [{ id: 'profile', label: 'Profile & Scorecard' }],
  chart: [{ id: 'price_chart', label: 'Price Chart' }],
  technicals: [
    { id: 'indicator_read', label: 'Indicator Read' },
    { id: 'backtest_winrate', label: 'Backtest Win Rate' },
    { id: 'short_flow', label: 'Short Interest & Flow' },
  ],
  fundamentals: [
    { id: 'key_metrics', label: 'Key Metrics' },
    { id: 'fin_earnings', label: 'Financials · Earnings & Analysts' },
    { id: 'analysts_business', label: 'Analyst Ratings · Business' },
    { id: 'earnings_track', label: 'Earnings Track Record' },
    { id: 'themes', label: 'Themes & Concepts' },
  ],
  valuation: [
    { id: 'oracle_details', label: 'ValueSource Details' },
    { id: 'morningstar', label: 'Morningstar · Valuation History' },
    { id: 'qmi', label: 'QMI 7-Step Check' },
  ],
  insight: [
    { id: 'ask', label: 'Ask' },
    { id: 'sources_news', label: 'Sources · News' },
  ],
  trading: [{ id: 'activity', label: 'Your Activity' }],
}


export interface StockGroupDef {
  id: StockGroupId
  title: string
  short: string // the jump-bar label
  sub: string
  icon: string // a Sidebar ICONS path key
  color: string
}

/** Each group's title, jump-bar label, blurb, Sidebar icon key and colour. */
export const STOCK_GROUP_META: Record<StockGroupId, StockGroupDef> = {
  overview: { id: 'overview', title: 'Overview', short: 'Overview', sub: 'Profile, key numbers and fair value at a glance', icon: 'dashboard', color: '#46b3a3' },
  chart: { id: 'chart', title: 'Chart', short: 'Chart', sub: 'Price with your averages, indicators, signals and drawings', icon: 'candles', color: '#3987e5' },
  technicals: { id: 'technicals', title: 'Technicals', short: 'Technicals', sub: 'The indicator read, how the strategies did on this stock, short interest', icon: 'signals', color: '#ec6aa0' },
  fundamentals: { id: 'fundamentals', title: 'Fundamentals & Earnings', short: 'Fundamentals', sub: 'Statements, analyst views and the earnings record', icon: 'earnings', color: '#d6a03a' },
  valuation: { id: 'valuation', title: 'Valuation & Quality', short: 'Valuation', sub: "the course author's 7 steps: great business, great price, great entry", icon: 'valuation', color: '#a78bfa' },
  insight: { id: 'insight', title: 'Insight & News', short: 'Insight', sub: 'AI assessment, what the video sources say, and headlines', icon: 'insight', color: '#7cc0ff' },
  trading: { id: 'trading', title: 'Your Trading', short: 'Trading', sub: 'Your position, orders, exits and record in this stock', icon: 'account', color: '#22c55e' },
}

export const DEFAULT_GROUP_ORDER: StockGroupId[] = ['overview', 'chart', 'technicals', 'fundamentals', 'valuation', 'insight', 'trading']

export interface StockLayout {
  v: 1
  order: StockGroupId[]
  panels: Record<StockGroupId, string[]>
  hidden: string[] // group ids and panel ids
  collapsed: StockGroupId[]
}

export function defaultStockLayout(): StockLayout {
  return {
    v: 1,
    order: [...DEFAULT_GROUP_ORDER],
    panels: Object.fromEntries(DEFAULT_GROUP_ORDER.map((g) => [g, STOCK_PANELS[g].map((p) => p.id)])) as StockLayout['panels'],
    hidden: [],
    collapsed: [],
  }
}

const ALL_IDS = new Set<string>([...DEFAULT_GROUP_ORDER, ...Object.values(STOCK_PANELS).flat().map((p) => p.id)])

/** Repair a stored layout: drop unknown ids, append anything new (a panel
 *  added in a later release shows up at the end of its group). */
export function normalizeStockLayout(raw: unknown): StockLayout {
  const d = defaultStockLayout()
  if (!raw || typeof raw !== 'object') return d
  const l = raw as Partial<StockLayout>
  const keep = <T extends string>(xs: unknown, all: readonly T[]): T[] => {
    const seen = (Array.isArray(xs) ? xs : []).filter((x): x is T => all.includes(x as T))
    const uniq = [...new Set(seen)]
    return [...uniq, ...all.filter((x) => !uniq.includes(x))]
  }
  const panels = {} as StockLayout['panels']
  for (const g of DEFAULT_GROUP_ORDER) panels[g] = keep(l.panels?.[g], d.panels[g])
  // 2026-10-15: Themes & Concepts moved into Fundamentals and Earnings Track
  // Record moved below Analyst Ratings (the owner asked). A layout saved before that
  // has no Themes in Fundamentals — give it the new Fundamentals order once.
  if (Array.isArray(l.panels?.fundamentals) && !l.panels.fundamentals.includes('themes')) {
    panels.fundamentals = d.panels.fundamentals
  }
  // 2026-10-18: the full Key Metrics panel leads Fundamentals (not appended last).
  if (Array.isArray(l.panels?.fundamentals) && !l.panels.fundamentals.includes('key_metrics')) {
    panels.fundamentals = ['key_metrics', ...panels.fundamentals.filter((p) => p !== 'key_metrics')]
  }
  // 2026-10-30: ValueSource Details leads Valuation & Quality (not appended last).
  if (Array.isArray(l.panels?.valuation) && !l.panels.valuation.includes('oracle_details')) {
    panels.valuation = ['oracle_details', ...panels.valuation.filter((p) => p !== 'oracle_details')]
  }
  // A group added in a later release lands right after its parent (Technicals
  // was split out of Chart on 2026-10-14), not at the bottom.
  let order = keep(l.order, DEFAULT_GROUP_ORDER)
  if (Array.isArray(l.order) && !l.order.includes('technicals')) {
    order = order.filter((g) => g !== 'technicals')
    order.splice(order.indexOf('chart') + 1, 0, 'technicals')
  }
  return {
    v: 1,
    order,
    panels,
    hidden: (Array.isArray(l.hidden) ? l.hidden : []).filter((x) => ALL_IDS.has(x)),
    collapsed: (Array.isArray(l.collapsed) ? l.collapsed : []).filter((x): x is StockGroupId => DEFAULT_GROUP_ORDER.includes(x)),
  }
}

const KEY = 'stock_layout'
const LS = 'stock.layout'

function readLocal(): StockLayout {
  try {
    return normalizeStockLayout(JSON.parse(localStorage.getItem(LS) || 'null'))
  } catch {
    return defaultStockLayout()
  }
}

const move = <T,>(xs: T[], from: number, to: number): T[] => {
  if (from === to || from < 0 || to < 0 || from >= xs.length || to >= xs.length) return xs
  const next = [...xs]
  const [x] = next.splice(from, 1)
  next.splice(to, 0, x)
  return next
}

/** The layout + its edit operations. Saves locally at once and to the backend
 *  after a short pause (a burst of moves is one write). */
export function useStockLayout() {
  const [layout, setLayout] = useState<StockLayout>(readLocal)
  const timer = useRef(0)
  const dirty = useRef(false)

  useEffect(() => {
    let alive = true
    getSetting<StockLayout>(KEY)
      .then((r) => {
        if (alive && r.value && !dirty.current) setLayout(normalizeStockLayout(r.value))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const latest = useRef(layout)
  latest.current = layout
  const update = useCallback((fn: (l: StockLayout) => StockLayout) => {
    const next = fn(latest.current)
    dirty.current = true
    latest.current = next
    setLayout(next)
    try {
      localStorage.setItem(LS, JSON.stringify(next))
    } catch {
      // private mode: the backend copy still saves
    }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void putSetting(KEY, next).catch(() => {}), 600)
  }, [])

  const toggle = (list: 'hidden' | 'collapsed', id: string) =>
    update((l) => {
      const xs = l[list] as string[]
      return { ...l, [list]: xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id] }
    })

  const ops = {
    moveGroup: (from: number, to: number) => update((l) => ({ ...l, order: move(l.order, from, to) })),
    movePanel: (g: StockGroupId, from: number, to: number) =>
      update((l) => ({ ...l, panels: { ...l.panels, [g]: move(l.panels[g], from, to) } })),
    toggleHidden: (id: string) => toggle('hidden', id),
    toggleCollapsed: (g: StockGroupId) => toggle('collapsed', g),
    reset: () => update(() => defaultStockLayout()),
  }
  const isDefault = JSON.stringify(layout) === JSON.stringify(defaultStockLayout())
  return { layout, ops, isDefault }
}
