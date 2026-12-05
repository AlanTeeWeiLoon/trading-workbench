// The Profile panel's Key Metrics: a catalogue of every figure the app has for
// a stock (moomoo's live quote + ValueSource's captured overview metrics), and
// the reader's own pick + order of them. Saved to the backend setting
// `profile_metrics` (PC and phone share it), with a local copy for a fast start.
import { useCallback, useEffect, useRef, useState } from 'react'
import { getSetting, putSetting } from '../api/client'
import type { Quote, StockQuality } from '../types'

type Fmt = 'auto' | 'ratio' | 'pct' | 'usdM' | 'sharesM' | 'usd' | 'big' | 'date' | 'int' | 'year'
export type MetricDef = {
  id: string
  label: string
  /** the grid label when the full one won't fit a cell */
  short?: string
  group: string
  /** moomoo quote field, or a ValueSource metric name */
  quote?: keyof Quote
  so?: string
  fmt?: Fmt
  /** colour + / − (growth, performance) */
  signed?: boolean
  desc: string
}

export const METRIC_GROUPS = ['Trading', 'Valuation', 'Growth', 'Profitability', 'Financials', 'Health', 'Dividends', 'Events', 'Performance'] as const

export const METRICS: MetricDef[] = [
  // Trading
  { id: 'mcap', label: 'Market Cap', group: 'Trading', quote: 'market_val', fmt: 'big', desc: 'Share price × shares outstanding.' },
  { id: 'volume', label: 'Volume', group: 'Trading', quote: 'volume', fmt: 'big', desc: 'Shares traded today.' },
  { id: 'avg_vol', label: 'Avg Volume (30D)', short: 'Avg Vol (30D)', group: 'Trading', so: '30-Day Average Volume', fmt: 'sharesM', desc: 'Average shares traded a day over 30 days.' },
  { id: 'traded', label: '$ Traded Today', short: '$ Traded', group: 'Trading', quote: 'turnover', fmt: 'big', desc: 'Dollar value traded today.' },
  { id: 'turnover', label: 'Turnover Rate', short: 'Turnover', group: 'Trading', quote: 'turnover_rate', fmt: 'pct', desc: 'Share of the float traded today.' },
  { id: 'beta', label: 'Beta', group: 'Trading', so: 'Beta', fmt: 'ratio', desc: 'Moves vs the market: 1.4 = about 40% bigger swings than the S&P 500.' },
  { id: 'shares', label: 'Shares Outstanding', short: 'Shares Out', group: 'Trading', so: 'Shares Outstanding (Diluted Average)', fmt: 'sharesM', desc: 'Diluted average share count.' },
  { id: 'ev', label: 'Enterprise Value', short: 'EV', group: 'Trading', so: 'Enterprise Value', fmt: 'usdM', desc: 'Market cap + debt − cash: the price of the whole business.' },
  { id: 'prev', label: 'Prev Close', group: 'Trading', quote: 'prev_close', fmt: 'usd', desc: "Yesterday's closing price." },
  { id: 'open', label: 'Open', group: 'Trading', quote: 'open', fmt: 'usd', desc: "Today's opening price." },
  { id: 'listed', label: 'Listed', group: 'Trading', quote: 'listing_date', fmt: 'year', desc: 'Year the stock listed.' },
  // Valuation
  { id: 'pe', label: 'P/E (TTM)', group: 'Valuation', quote: 'pe_ttm', fmt: 'ratio', desc: 'Price ÷ the last 12 months of earnings per share.' },
  { id: 'fpe', label: 'Forward P/E', group: 'Valuation', so: 'Forward Price to Earnings Ratio (Next Year)', fmt: 'ratio', desc: "Price ÷ next year's forecast EPS." },
  { id: 'peg', label: 'PEG', group: 'Valuation', so: 'Price to Earnings Growth Ratio (TTM)', fmt: 'ratio', desc: 'P/E ÷ expected EPS growth. Under 1 = cheap for its growth.' },
  { id: 'pb', label: 'P/B', group: 'Valuation', quote: 'pb', fmt: 'ratio', desc: 'Price ÷ book value per share.' },
  { id: 'ps', label: 'P/S', group: 'Valuation', so: 'Price to Sales (PS) Ratio', fmt: 'ratio', desc: 'Market cap ÷ yearly revenue.' },
  { id: 'pfcf', label: 'P/FCF', group: 'Valuation', so: 'Price to Free Cash Flow Ratio (TTM)', fmt: 'ratio', desc: 'Market cap ÷ free cash flow.' },
  { id: 'psg', label: 'PSG', group: 'Valuation', so: 'Price to Sales Growth (PSG) Ratio', fmt: 'ratio', desc: 'P/S ÷ revenue growth (for growth stocks without earnings).' },
  { id: 'ey', label: 'Earnings Yield', group: 'Valuation', so: 'Earnings Yield', fmt: 'pct', desc: 'EPS ÷ price: the inverse of P/E.' },
  { id: 'fcfy', label: 'FCF Yield', group: 'Valuation', so: 'Free Cash Flow Yield (TTM)', fmt: 'pct', desc: 'Free cash flow ÷ market cap.' },
  // Growth
  { id: 'proj_rev', label: 'Projected Revenue Growth', short: 'Proj. Rev Growth', group: 'Growth', so: 'Projected Revenue Growth Rate', fmt: 'pct', signed: true, desc: "Analysts' forecast revenue growth." },
  { id: 'proj_eps', label: 'Projected EPS Growth (3-5Y)', short: 'Proj. EPS Growth', group: 'Growth', so: 'Projected 3-5 Years EPS Growth Rate', fmt: 'pct', signed: true, desc: "Analysts' forecast EPS growth a year over 3-5 years." },
  { id: 'rev1', label: 'Revenue Growth (1Y)', short: 'Rev Growth 1Y', group: 'Growth', so: '1-year Revenue Growth Rate', fmt: 'pct', signed: true, desc: 'Revenue growth over the last year.' },
  { id: 'rev5', label: 'Revenue Growth (5Y)', short: 'Rev Growth 5Y', group: 'Growth', so: '5-year Revenue Growth Rate', fmt: 'pct', signed: true, desc: 'Revenue growth a year over 5 years.' },
  { id: 'eps1', label: 'EPS Growth (1Y)', short: 'EPS Growth 1Y', group: 'Growth', so: '1-year EPS Growth Rate', fmt: 'pct', signed: true, desc: 'EPS growth over the last year.' },
  { id: 'eps5', label: 'EPS Growth (5Y)', short: 'EPS Growth 5Y', group: 'Growth', so: '5-year EPS Growth Rate', fmt: 'pct', signed: true, desc: 'EPS growth a year over 5 years.' },
  { id: 'fcf5', label: 'FCF Growth (5Y)', short: 'FCF Growth 5Y', group: 'Growth', so: '5-year Free Cash Flow Growth Rate', fmt: 'pct', signed: true, desc: 'Free cash flow growth a year over 5 years.' },
  { id: 'r40', label: 'Rule of 40', group: 'Growth', so: 'Rule of 40', fmt: 'pct', desc: 'Revenue growth + profit margin. 40%+ is healthy for a growth company.' },
  // Profitability
  { id: 'roe', label: 'ROE', group: 'Profitability', quote: 'roe', fmt: 'pct', desc: 'Return on equity: profit ÷ shareholders’ equity.' },
  { id: 'roic', label: 'ROIC', group: 'Profitability', so: 'Return on Invested Capital (TTM)', fmt: 'pct', desc: 'Return on invested capital (debt + equity).' },
  { id: 'roa', label: 'ROA', group: 'Profitability', so: 'Return on Assets (TTM)', fmt: 'pct', desc: 'Profit ÷ total assets.' },
  { id: 'gm', label: 'Gross Margin', group: 'Profitability', so: 'Gross Profit Margin', fmt: 'pct', desc: 'Revenue left after the direct cost of sales.' },
  { id: 'om', label: 'Operating Margin', short: 'Op Margin', group: 'Profitability', so: 'Operating Profit Margin (TTM)', fmt: 'pct', desc: 'Revenue left after operating costs.' },
  { id: 'nm', label: 'Net Margin', group: 'Profitability', so: 'Net Profit Margin (TTM)', fmt: 'pct', desc: 'Revenue left as net profit.' },
  // Financials
  { id: 'eps', label: 'EPS (TTM)', group: 'Financials', quote: 'eps', fmt: 'usd', desc: 'Earnings per share over the last 12 months.' },
  { id: 'eps_next', label: 'Projected EPS (Next Year)', short: 'EPS Next Year', group: 'Financials', so: 'Projected EPS (Next Year)', fmt: 'usd', desc: "Analysts' EPS forecast for next year." },
  { id: 'revenue', label: 'Revenue (TTM)', short: 'Revenue TTM', group: 'Financials', so: 'Revenue (TTM)', fmt: 'usdM', desc: 'Sales over the last 12 months.' },
  { id: 'ni', label: 'Net Income (TTM)', short: 'Net Income', group: 'Financials', so: 'Net Income (TTM)', fmt: 'usdM', desc: 'Profit over the last 12 months.' },
  { id: 'fcf', label: 'Free Cash Flow (TTM)', short: 'FCF (TTM)', group: 'Financials', so: 'Free Cash Flow (TTM)', fmt: 'usdM', desc: 'Operating cash flow − capital spending.' },
  { id: 'cash', label: 'Cash & ST Investments', short: 'Cash & ST Inv.', group: 'Financials', so: 'Cash, Equivalents & ST Investments (MRQ)', fmt: 'usdM', desc: 'Cash on hand at the last quarter.' },
  // Health
  { id: 'de', label: 'Debt / Equity', group: 'Health', so: 'Total Debt / Equity', fmt: 'ratio', desc: 'Total debt ÷ equity. Under 1 is comfortable for most businesses.' },
  { id: 'debitda', label: 'Debt / EBITDA', group: 'Health', so: 'Total Debt / EBITDA (TTM)', fmt: 'ratio', desc: 'Years of operating profit to repay the debt. Under 3 is healthy.' },
  { id: 'cr', label: 'Current Ratio', group: 'Health', so: 'Current Ratio', fmt: 'ratio', desc: 'Short-term assets ÷ short-term debts. Over 1 can pay its bills.' },
  { id: 'qr', label: 'Quick Ratio', group: 'Health', so: 'Quick Ratio', fmt: 'ratio', desc: 'Like the current ratio, without inventory.' },
  { id: 'ic', label: 'Interest Coverage', short: 'Interest Cover', group: 'Health', so: 'Interest Coverage', fmt: 'ratio', desc: 'Operating profit ÷ interest paid.' },
  { id: 'z', label: 'Altman Z', group: 'Health', so: "Altman's Z Score", fmt: 'ratio', desc: 'Bankruptcy risk: over 3 safe, 1.8-3 grey zone, under 1.8 distress.' },
  { id: 'f', label: 'Piotroski F', group: 'Health', so: 'Piotroski F-Score', fmt: 'int', desc: 'Financial strength, 0-9: 7+ strong, 3 or less weak.' },
  // Dividends
  { id: 'dy', label: 'Dividend Yield', short: 'Div Yield', group: 'Dividends', quote: 'dividend_yield', fmt: 'pct', desc: 'Yearly dividends ÷ price.' },
  { id: 'dps', label: 'Dividend / Share', short: 'Div / Share', group: 'Dividends', so: 'Dividend Per Share (Current)', fmt: 'usd', desc: 'Dividend paid per share a year.' },
  { id: 'payout', label: 'Payout Ratio', group: 'Dividends', so: 'Dividend Payout Ratio', fmt: 'auto', desc: 'Share of earnings paid as dividends.' },
  { id: 'exdiv', label: 'Ex-Dividend Date', short: 'Ex-Div Date', group: 'Events', so: 'Ex-Dividend Date', fmt: 'date', desc: 'Buy before this date to receive the next dividend.' },
  { id: 'buyback', label: 'Buyback (1Y)', short: 'Buyback 1Y', group: 'Dividends', so: '1-year Share Buyback Ratio', fmt: 'pct', signed: true, desc: 'Share count reduced by buybacks over a year.' },
  { id: 'next_earn', label: 'Next Earnings', short: 'Next Earnings', group: 'Events', so: 'Next Earnings Date', fmt: 'date', desc: 'The next scheduled earnings report.' },
  // Performance
  { id: 'p1m', label: 'Return (1M)', group: 'Performance', so: '1-month Performance', fmt: 'pct', signed: true, desc: 'Price change over a month.' },
  { id: 'pytd', label: 'Return (YTD)', group: 'Performance', so: 'Year to Date (YTD) Performance', fmt: 'pct', signed: true, desc: 'Price change this year.' },
  { id: 'p1y', label: 'Return (1Y)', group: 'Performance', so: '1-year Performance', fmt: 'pct', signed: true, desc: 'Price change over a year.' },
]
const BY_ID = Object.fromEntries(METRICS.map((m) => [m.id, m]))

export const DEFAULT_METRICS = ['mcap', 'pe', 'fpe', 'peg', 'proj_rev', 'proj_eps', 'roe', 'roic', 'debitda', 'dy', 'eps', 'volume']
export const MAX_METRICS = 18

const big = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1e12) return `${(v / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(Math.round(v))
}

export type MetricMap = Record<string, { v: number | string | null; pct: boolean }>
export type MetricSource = 'moomoo' | 'ValueSource'

/** Where a ValueSource-named metric's value comes from: ValueSource's capture
 *  first, else moomoo's own figure for it (GET /stock_metrics), else nothing. */
export function metricSource(m: MetricDef, so: StockQuality | null, mm: MetricMap | null): MetricSource | null {
  if (m.quote) return 'moomoo'
  if (!m.so) return null
  const x = so?.metrics[m.so]?.v
  if (x != null && x !== '') return 'ValueSource'
  const y = mm?.[m.so]?.v
  return y != null && y !== '' ? 'moomoo' : null
}

/** One metric's displayed value for this stock, or null when there's no data. */
export function metricValue(
  m: MetricDef,
  q: Quote,
  so: StockQuality | null,
  mm: MetricMap | null = null,
): { text: string; tone?: 'up' | 'down' } | null {
  let raw: unknown
  let isPct = false
  if (m.quote) raw = q[m.quote]
  else if (m.so) {
    const src = metricSource(m, so, mm)
    const x = src === 'ValueSource' ? so?.metrics[m.so] : src === 'moomoo' ? mm?.[m.so] : undefined
    raw = x?.v
    isPct = !!x?.pct
  }
  if (raw == null || raw === '') return null
  if (m.fmt === 'date' || m.fmt === 'year') {
    const s = String(raw).split(' ')[0]
    if (m.fmt === 'year') return { text: s.slice(0, 4) }
    const d = new Date(s)
    return { text: Number.isNaN(d.getTime()) ? s : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) }
  }
  const v = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(v)) return null
  const tone = m.signed ? (v > 0 ? 'up' : v < 0 ? 'down' : undefined) : undefined
  const fmt = m.fmt === 'auto' ? (isPct ? 'pct' : 'ratio') : m.fmt
  switch (fmt) {
    case 'pct':
      return { text: `${m.signed && v > 0 ? '+' : ''}${v.toFixed(2)}%`, tone }
    case 'usdM':
      return { text: `$${big(v * 1e6)}` }
    case 'sharesM':
      return { text: big(v * 1e6) }
    case 'big':
      return { text: m.id === 'mcap' || m.id === 'traded' ? `$${big(v)}` : big(v) }
    case 'usd':
      return { text: `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` }
    case 'int':
      return { text: v.toFixed(0) }
    default:
      return { text: Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2) }
  }
}

export const metricDef = (id: string): MetricDef | undefined => BY_ID[id]

/** The metric's raw number (for a rating), or null — dates / missing / text. */
export function metricNumber(m: MetricDef, q: Quote, so: StockQuality | null, mm: MetricMap | null = null): number | null {
  if (m.fmt === 'date' || m.fmt === 'year') return null
  let raw: unknown
  if (m.quote) raw = q[m.quote]
  else if (m.so) {
    const src = metricSource(m, so, mm)
    raw = (src === 'ValueSource' ? so?.metrics[m.so] : src === 'moomoo' ? mm?.[m.so] : undefined)?.v
  }
  if (raw == null || raw === '') return null
  const v = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(v) ? v : null
}

const KEY = 'profile_metrics'
const LS = 'profile.metrics'
const EVT = 'profile-metrics'
const clean = (ids: unknown): string[] =>
  Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === 'string' && x in BY_ID))].slice(0, MAX_METRICS) : DEFAULT_METRICS

function readLocal(): string[] {
  try {
    const v = localStorage.getItem(LS)
    return v ? clean(JSON.parse(v)) : DEFAULT_METRICS
  } catch {
    return DEFAULT_METRICS
  }
}

/** The reader's metric list (ids, in order) and a setter that saves it. */
export function useProfileMetrics(): [string[], (ids: string[]) => void] {
  const [ids, setIds] = useState<string[]>(readLocal)
  const dirty = useRef(false)
  const timer = useRef(0)
  useEffect(() => {
    let alive = true
    getSetting<string[]>(KEY)
      .then((r) => {
        if (alive && r.value && !dirty.current) setIds(clean(r.value))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  // another copy of the hook (the Profile vs the Key Metrics panel) saved
  useEffect(() => {
    const on = (e: Event) => {
      dirty.current = true
      setIds((e as CustomEvent<string[]>).detail)
    }
    window.addEventListener(EVT, on)
    return () => window.removeEventListener(EVT, on)
  }, [])
  const save = useCallback((next: string[]) => {
    const v = clean(next)
    dirty.current = true
    setIds(v)
    window.dispatchEvent(new CustomEvent(EVT, { detail: v }))
    try {
      localStorage.setItem(LS, JSON.stringify(v))
    } catch {
      /* private mode: the backend copy still saves */
    }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void putSetting(KEY, v).catch(() => {}), 500)
  }, [])
  return [ids, save]
}
