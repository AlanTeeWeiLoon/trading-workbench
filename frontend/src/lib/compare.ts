// Compare page: preset groups, the series colours, and the maths that turns
// weekly closes into a rebased line, a total return, a CAGR and a drawdown for
// any window (all in the browser, so changing 1Y / 5Y / 10Y is instant).

export const MAX_COMPARE = 8
export const BENCH = 'US.SPY'

/** One colour per slot, in a fixed order (never cycled); colour follows the
 *  ticker, so removing one doesn't repaint the rest. Green and red are left
 *  out: they mean up / down everywhere else in the app. */
export const SERIES_COLORS = ['#4f9cf0', '#f59e0b', '#a78bfa', '#ec4899', '#22d3ee', '#a3e635', '#fb923c', '#2dd4bf']
export const BENCH_COLOR = '#9ca3af'

export type Preset = { id: string; label: string; codes: string[]; blurb: string }

export const PRESETS: Preset[] = [
  { id: 'mag7', label: 'Magnificent 7', blurb: 'The seven mega-cap tech leaders', codes: ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA'] },
  { id: 'chips', label: 'AI Chips', blurb: 'The chip makers behind AI', codes: ['NVDA', 'AMD', 'AVGO', 'TSM', 'MU', 'ARM'] },
  { id: 'software', label: 'Cloud & Software', blurb: 'Big software and cloud platforms', codes: ['MSFT', 'ORCL', 'CRM', 'ADBE', 'NOW', 'PLTR'] },
  { id: 'banks', label: 'Big Banks', blurb: 'The largest US banks', codes: ['JPM', 'BAC', 'WFC', 'C', 'GS', 'MS'] },
  { id: 'payments', label: 'Payments', blurb: 'Card networks and payment apps', codes: ['V', 'MA', 'AXP', 'PYPL'] },
  { id: 'pharma', label: 'Pharma', blurb: 'Large drug makers', codes: ['LLY', 'NVO', 'JNJ', 'MRK', 'ABBV', 'PFE'] },
  { id: 'retail', label: 'Retail', blurb: 'Big-box and online retail', codes: ['WMT', 'COST', 'AMZN', 'HD', 'TGT'] },
  { id: 'etfs', label: 'Index ETFs', blurb: 'The market itself', codes: ['SPY', 'QQQ', 'DIA', 'IWM'] },
].map((p) => ({ ...p, codes: p.codes.map((c) => `US.${c}`) }))

export const WINDOWS = [
  { id: '1Y', years: 1 },
  { id: '3Y', years: 3 },
  { id: '5Y', years: 5 },
  { id: '10Y', years: 10 },
  { id: 'Max', years: 0 },
] as const
export type WindowId = (typeof WINDOWS)[number]['id']

export type Point = [string, number]
export type WindowStats = {
  code: string
  start: string
  end: string
  years: number
  total: number // fraction
  cagr: number | null
  maxDD: number // fraction (negative)
  /** the window asked for is longer than this ticker's history */
  short: boolean
}

const yearsBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (365.25 * 86_400_000)

/** The points inside the window (the last `years`, or all of them). */
export function windowOf(points: Point[], years: number): Point[] {
  if (!points.length || !years) return points
  const end = Date.parse(points[points.length - 1][0])
  const from = new Date(end - years * 365.25 * 86_400_000).toISOString().slice(0, 10)
  return points.filter(([d]) => d >= from)
}

export function statsOf(code: string, points: Point[], wanted: number): WindowStats | null {
  if (points.length < 2) return null
  const [d0, c0] = points[0]
  const [d1, c1] = points[points.length - 1]
  const years = yearsBetween(d0, d1)
  let peak = 0
  let maxDD = 0
  for (const [, c] of points) {
    peak = Math.max(peak, c)
    maxDD = Math.min(maxDD, c / peak - 1)
  }
  const total = c1 / c0 - 1
  return {
    code,
    start: d0,
    end: d1,
    years,
    total,
    cagr: years >= 0.95 ? Math.pow(c1 / c0, 1 / years) - 1 : null,
    maxDD,
    short: wanted > 0 && years < wanted - 0.15,
  }
}

/** Rows for the chart: one per date, each ticker's % change since the window
 *  start. A ticker that starts later begins at 0 on its own first week. */
export function rebased(series: Record<string, Point[]>): Record<string, number | string>[] {
  const by = new Map<string, Record<string, number | string>>()
  for (const [code, pts] of Object.entries(series)) {
    if (!pts.length) continue
    const base = pts[0][1]
    for (const [d, c] of pts) {
      const row = by.get(d) ?? { d }
      row[code] = Math.round((c / base - 1) * 10000) / 100
      by.set(d, row)
    }
  }
  return [...by.values()].sort((a, b) => String(a.d).localeCompare(String(b.d)))
}

/** "AAPL, msft nvda" → valid codes (US. added). */
export function parseCodes(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .map((s) => (s.includes('.') && /^[A-Z]{2}\./.test(s) ? s : `US.${s}`))
}

/** The codes in the URL ('#/compare/AAPL,MSFT') ↔ the page. */
export const compareHash = (codes: string[]) => `#/compare/${codes.map((c) => c.replace(/^US\./, '')).join(',')}`

// ---- even (log) scale -------------------------------------------------------
// A runaway winner (+700%) squeezes everyone else into a flat band near 0. On
// a log scale equal distances are equal multiples (doubling looks the same
// from any start), so every line keeps its shape.
export const toLog = (pct: number) => Math.log10(Math.max(0.01, 1 + pct / 100))
export const fromLog = (y: number) => (Math.pow(10, y) - 1) * 100
const LOG_STEPS = [-90, -75, -50, -25, 0, 25, 50, 100, 200, 300, 500, 1000, 2000, 5000, 10000, 20000, 50000]
/** Round % ticks inside [lo, hi] (both log values), at most ~7 of them. */
export function logTicks(lo: number, hi: number): number[] {
  const inside = LOG_STEPS.map(toLog).filter((y) => y >= lo - 1e-9 && y <= hi + 1e-9)
  const step = Math.ceil(inside.length / 7)
  return inside.filter((_, i) => i % step === 0 || inside[i] === 0)
}

// ---- strength scores (the radar) -----------------------------------------------
// Each factor is scored 0-100 by RANK inside the group being compared (not an
// absolute scale): the best of these tickers scores 100, the worst 0. A loss
// (negative P/E etc.) ranks last on a lower-is-better metric.
export type Better = 'low' | 'high'
export type FactorDef = { key: string; label: string; metrics: [string, Better][] }
export const FACTORS: FactorDef[] = [
  { key: 'value', label: 'Value', metrics: [['fpe', 'low'], ['peg', 'low'], ['ps', 'low'], ['fv', 'low']] },
  { key: 'growth', label: 'Growth', metrics: [['proj_rev', 'high'], ['proj_eps', 'high'], ['rev5', 'high'], ['eps5', 'high']] },
  { key: 'profit', label: 'Profitability', metrics: [['gm', 'high'], ['om', 'high'], ['nm', 'high'], ['roic', 'high']] },
  { key: 'health', label: 'Health', metrics: [['de', 'low'], ['cr', 'high'], ['z', 'high']] },
  { key: 'momentum', label: 'Momentum', metrics: [['ret', 'high'], ['dd', 'high']] },
]

/** Rank scores (0-100) for one metric across codes; null where missing. */
export function rankScores(values: Record<string, number | null>, better: Better): Record<string, number | null> {
  const key = (v: number) => (better === 'low' ? (v > 0 ? v : Infinity) : v)
  const have = Object.entries(values).filter((e): e is [string, number] => e[1] != null)
  const sorted = [...have].sort((a, b) => (better === 'low' ? key(a[1]) - key(b[1]) : b[1] - a[1]))
  const out: Record<string, number | null> = {}
  for (const c of Object.keys(values)) out[c] = null
  const n = sorted.length
  sorted.forEach(([c], i) => (out[c] = n === 1 ? 50 : Math.round(((n - 1 - i) / (n - 1)) * 100)))
  return out
}

/** Every factor's score per code: the mean of its metrics' rank scores. */
export function factorScores(codes: string[], num: (code: string, id: string) => number | null) {
  const out: Record<string, Record<string, number | null>> = {}
  for (const c of codes) out[c] = {}
  for (const f of FACTORS) {
    const parts = f.metrics.map(([id, better]) => rankScores(Object.fromEntries(codes.map((c) => [c, num(c, id)])), better))
    for (const c of codes) {
      const vs = parts.map((p) => p[c]).filter((v): v is number => v != null)
      out[c][f.key] = vs.length ? Math.round(vs.reduce((a, b) => a + b, 0) / vs.length) : null
    }
  }
  return out
}

// ---- hover highlight ------------------------------------------------------------
// Hovering a ticker lights it up in every chart. Done with ONE style rule
// rewritten on hover (not React state): a state change re-rendered every chart
// on the page — eight 1,000-point lines, the radar, the bubbles — on each
// mouse move, which made the chart lag. Elements opt in with data-cmp="CODE"
// (cards, rows, chips) or the cmpl-/cmpr-/cmps- classes (SVG lines, radar
// shapes, bubbles) keyed by cmpKey(code).
export const cmpKey = (code: string) => code.replace(/[^A-Za-z0-9]/g, '_')
export function focusCss(code: string | null): string {
  if (!code) return ''
  const k = cmpKey(code)
  const q = JSON.stringify(code)
  return [
    `[data-cmp-root] [data-cmp]:not([data-cmp=${q}]){opacity:.32}`,
    `[data-cmp-root] .cmpl:not(.cmpl-${k}){stroke-opacity:.12}`,
    `[data-cmp-root] .cmpl-${k} path{stroke-width:3.4px}`,
    `[data-cmp-root] .cmpd:not(.cmpd-${k}){opacity:.15}`,
    `[data-cmp-root] .cmpr:not(.cmpr-${k}) path{fill-opacity:.02;stroke-opacity:.15}`,
    `[data-cmp-root] .cmpr-${k} path{fill-opacity:.35;stroke-width:2.6px}`,
    `[data-cmp-root] .cmps:not(.cmps-${k}){opacity:.18}`,
    `[data-cmp-root] .cmps-${k} path{stroke:#fff;stroke-width:2px}`,
  ].join('\n')
}

// ---- the chart's metric picker --------------------------------------------------
// 'price' is the race (rebased price). The rest come from GET /compare/metric
// (backend services/metric_history.py METRICS - keep the ids in step).
export type ChartMetric = 'price' | 'pe' | 'ps' | 'pb' | 'pfcf' | 'rev_g' | 'eps_g' | 'gm' | 'om' | 'nm' | 'fcfm' | 'roe' | 'roic' | 'cr' | 'de'
export type MetricOption = { id: ChartMetric; label: string; short: string; group: string; better: 'low' | 'high' | null; unit: 'x' | '%' | '' }
export const METRIC_OPTIONS: MetricOption[] = [
  { id: 'price', label: 'Price Return', short: 'Price', group: 'Price', better: 'high', unit: '' },
  { id: 'pe', label: 'P/E (TTM)', short: 'P/E', group: 'Valuation', better: 'low', unit: 'x' },
  { id: 'ps', label: 'P/S (TTM)', short: 'P/S', group: 'Valuation', better: 'low', unit: 'x' },
  { id: 'pb', label: 'P/B', short: 'P/B', group: 'Valuation', better: 'low', unit: 'x' },
  { id: 'pfcf', label: 'P/FCF (TTM)', short: 'P/FCF', group: 'Valuation', better: 'low', unit: 'x' },
  { id: 'rev_g', label: 'Revenue Growth (TTM, YoY)', short: 'Revenue Growth', group: 'Growth', better: 'high', unit: '%' },
  { id: 'eps_g', label: 'EPS Growth (TTM, YoY)', short: 'EPS Growth', group: 'Growth', better: 'high', unit: '%' },
  { id: 'gm', label: 'Gross Margin (TTM)', short: 'Gross Margin', group: 'Margins', better: 'high', unit: '%' },
  { id: 'om', label: 'Operating Margin (TTM)', short: 'Op Margin', group: 'Margins', better: 'high', unit: '%' },
  { id: 'nm', label: 'Net Margin (TTM)', short: 'Net Margin', group: 'Margins', better: 'high', unit: '%' },
  { id: 'fcfm', label: 'FCF Margin (TTM)', short: 'FCF Margin', group: 'Margins', better: 'high', unit: '%' },
  { id: 'roe', label: 'Return on Equity', short: 'ROE', group: 'Returns', better: 'high', unit: '%' },
  { id: 'roic', label: 'Return on Invested Capital', short: 'ROIC', group: 'Returns', better: 'high', unit: '%' },
  { id: 'cr', label: 'Current Ratio', short: 'Current Ratio', group: 'Health', better: 'high', unit: 'x' },
  { id: 'de', label: 'Long-Term Debt / Equity', short: 'LT Debt/Equity', group: 'Health', better: 'low', unit: '%' },
]
export const metricOption = (id: ChartMetric) => METRIC_OPTIONS.find((m) => m.id === id) ?? METRIC_OPTIONS[0]
/** The Numbers card id -> the chart metric that shows its history. */
export const RACE_TO_CHART: Record<string, ChartMetric> = { pe: 'pe', ps: 'ps', pb: 'pb', pfcf: 'pfcf', gm: 'gm', om: 'om', nm: 'nm', roe: 'roe', roic: 'roic', cr: 'cr' }
export const fmtMetric = (v: number, unit: MetricOption['unit']) =>
  unit === 'x' ? `${v >= 100 ? v.toFixed(0) : v.toFixed(1)}×` : unit === '%' ? `${v.toFixed(1)}%` : v.toFixed(2)

// ---- the race's other views ------------------------------------------------------
export type RaceView = 'growth' | 'drawdown' | 'rolling'
export const RACE_VIEWS: { id: RaceView; label: string; tip: string }[] = [
  { id: 'growth', label: 'Growth', tip: 'Change since the same start' },
  { id: 'drawdown', label: 'Drawdown', tip: 'How far below its own high (inside the window) each one sat' },
  { id: 'rolling', label: 'Rolling 1Y', tip: 'The return over the 12 months before each week' },
]

/** Rows of each line's distance below its running high (%, 0 = at a high). */
export function drawdownRows(series: Record<string, Point[]>): Record<string, number | string>[] {
  const by = new Map<string, Record<string, number | string>>()
  for (const [code, pts] of Object.entries(series)) {
    let peak = 0
    for (const [d, c] of pts) {
      peak = Math.max(peak, c)
      const row = by.get(d) ?? { d }
      row[code] = Math.round((c / peak - 1) * 10000) / 100
      by.set(d, row)
    }
  }
  return [...by.values()].sort((a, b) => String(a.d).localeCompare(String(b.d)))
}

/** Rows of each line's trailing 52-week return (%), drawn from `from` on;
 *  the look-back may reach before the window (the full history). */
export function rollingRows(full: Record<string, Point[]>, from: Record<string, string>): Record<string, number | string>[] {
  const by = new Map<string, Record<string, number | string>>()
  for (const [code, pts] of Object.entries(full)) {
    const start = from[code]
    if (!start) continue
    for (let i = 52; i < pts.length; i++) {
      const [d, c] = pts[i]
      if (d < start) continue
      const row = by.get(d) ?? { d }
      row[code] = Math.round((c / pts[i - 52][1] - 1) * 10000) / 100
      by.set(d, row)
    }
  }
  return [...by.values()].sort((a, b) => String(a.d).localeCompare(String(b.d)))
}

// ---- 10-year scenario ------------------------------------------------------------
// Not a forecast: what the yearly return WOULD be if analysts' growth fades in
// a straight line to the market's long-run pace by year 10 and the P/E moves
// to an exit multiple. Price ratio = EPS growth × exit P/E ÷ today's P/E, so
// no absolute EPS is needed; the dividend yield is added on top.
export const MARKET_GROWTH = 6 // % a year: the S&P 500's long-run EPS growth
const PE_FLOOR = 8
const PE_CAP = 60
const clampPE = (x: number) => Math.min(PE_CAP, Math.max(PE_FLOOR, x))

/** EPS multiple over 10 years, growth g0 % in year 1 fading to MARKET_GROWTH in year 10. */
export function fadedGrowth(g0: number): number {
  let f = 1
  for (let t = 0; t < 10; t++) f *= 1 + (g0 + ((MARKET_GROWTH - g0) * t) / 9) / 100
  return f
}

export type Scenario = {
  /** yearly return, % */
  base: number
  bull: number
  bear: number
  g: number
  peNow: number
  exitBase: number
  exitBull: number
  exitBear: number
  dy: number
}

export function scenario(g0: number, peNow: number, peMedian: number | null, dy: number): Scenario {
  const g = Math.min(50, Math.max(-20, g0))
  const mid = peMedian ?? peNow
  const yearly = (growth: number, exit: number) => (Math.pow((fadedGrowth(growth) * exit) / peNow, 1 / 10) - 1) * 100 + dy
  // halfway back to its own median: a full snap-back is the bull case's
  const exitBase = clampPE((peNow + mid) / 2)
  const exitBull = clampPE(Math.max(peNow, mid))
  const exitBear = clampPE(Math.min(peNow, mid) * 0.85)
  return {
    base: yearly(g, exitBase),
    bull: yearly(g > 0 ? g * 1.25 : g + 5, exitBull),
    bear: yearly(g > 0 ? g * 0.5 : g - 5, exitBear),
    g,
    peNow,
    exitBase,
    exitBull,
    exitBear,
    dy,
  }
}
