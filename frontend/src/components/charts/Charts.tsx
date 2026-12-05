import { useRealMasked } from '../../lib/privacy'
import { nudgeTicket, openTicket, useTicketDraft, type DraftField, type TicketRequest } from '../../lib/orderTicket'
import type { TicketPlan } from '../orders/OrderTicket'
import { QuickTradeButton } from '../orders/QuickTradeButton'
import { useDismiss } from '../../hooks/useDismiss'
import { onLevelAdded, onLinePending, pendingLines, type LineDraft } from '../../lib/chartEvents'
import { ORDERS_CHANGED } from '../orders/OrderWatcher'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  usePlotArea,
  useXAxisDomain,
  useXAxisScale,
  useYAxisScale,
} from 'recharts'
import { displayCode, money } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import { useHints } from '../../lib/hints'
import { bollinger, macd, rsi, stochastic } from '../../lib/indicators'
import {
  DEFAULT_INDICATORS,
  DEFAULT_USER_EMAS,
  DEFAULT_USER_SMAS,
  EMA_DASH,
  INDICATOR_FIELDS,
  USER_EMA_MAX,
  USER_EMA_MAX_N,
  USER_EMA_MIN_N,
  attachMas,
  cleanIndicators,
  cleanPeriods,
  isEma,
  userEmaDefs,
  userSmaDefs,
  type ChartMaDef,
  type IndicatorSettings,
  type MaKey,
} from '../../lib/sma'
import { useEmaPeriods, useIndicatorSettings, useSmaPeriods } from '../../lib/emaPrefs'
import {
  modifyPaperOrder,
  createAlert,
  createChartDrawing,
  deleteAlert,
  deleteChartDrawing,
  armTrendAlert,
  disarmTrendAlert,
  armMaAlert,
  getMaAlerts,
  removeMaAlert,
  getCandles,
  getStockExtras,
  checkStockExtras,
  getChartDrawings,
  getChartSignals,
  scanBars,
  updateAlert,
  updateChartDrawing,
} from '../../api/client'
import { ChartGuide, PositionCard, SIG_BY_ID, SIGNAL_STRATS, SignalCard } from './ChartToolCards'
import { BOUNCE_VARIANTS, useStrategyToggles } from '../../lib/strategyToggle'
import { AlertEditor, type AlertDraft } from '../alerts/AlertEditor'
import { useLocalState } from '../../hooks/usePersistentState'
import { useTickerTags } from '../../hooks/useTickerTags'
import { useConfirm } from '../ui/ConfirmDialog'
import type { Alert, AlertChange, CandlePoint, CandleScanBarHit, ChartDrawing, ChartSignal, ClosedTrade, MaAlert, PnlCurvePoint, Timeframe } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { TermLink } from '../learn/TermLink'
import { CrosshairBox, CrosshairOverlay, crosshairCapture, type ChartGeom } from './ChartCrosshair'
import { MAX_FETCH_DAYS } from './TimeframeRange'
import { PatternLayer, type PatternOverlay } from './PatternOverlay'
import {
  DRAW_COLORS,
  autoLabel,
  DrawToolbar,
  DrawingEditor,
  DrawingHitLayer,
  DrawingLayer,
  TrendHandles,
  dashOf,
  measureStats,
  type DrawTool,
  type Measure,
} from './ChartDrawings'

// Chart chrome tokens (match the app theme / validated palette)
const INK_MUTED = '#898781'
const HAIRLINE = '#2c2c2a'
const BASELINE = '#383835'
const SERIES = '#3987e5' // categorical slot 1 (blue) on dark surface
const SERIES_2 = '#199e70' // categorical slot 2 (aqua) on dark surface
const UP = '#0ca30c'
const DOWN = '#d03b3b'
const WARN = '#fab219' // moved stop (breakeven / trailing)
const FAIR = '#b18aed' // ValueSource fair value (violet — its own analytic slot)
const MSTAR = '#e08a3c' // Morningstar fair value (orange — the second opinion)
/** Banks / insurers: how wide 1 SD is around the fair value, as a share of it
 *  — the P/B history's SD ÷ its average (see StockPriceChart `fairSd`). */
export type FairSd = { pct: number; avgPb: number; sdPb: number; asOf?: string | null }
const COST = '#85bb65' // your average cost line (dollar-bill green — its own colour, not the up/down green)
const ALERT = '#ec6fae' // price alert lines + legend swatch (pink: blue / red are support / resistance)
const SURFACE = '#1a1a19'
// Recharts layer for labelled level lines (Fair Value, alerts, stop/target).
// Recharts 3 paints axis TICK NUMBERS in its label layer (2000), above the
// axis layer (500), so the line's price chip must sit above 2000 to cover the
// tick it lands on rather than have the number show through it.
const LEVEL_Z = 2100
const INK_SOFT = '#c9c7c1' // the Position tool's entry line
const VOL_AVG = '#e0a43c' // the 50-bar volume average on the Volume pane
const RS_LINE = '#4fb3e8' // relative strength vs SPY
const FLOW_BIG = '#3987e5' // big money (large + super-large orders), as on the Money Flow panel
const FLOW_RETAIL = '#a77be0' // retail (small orders)
const HI52 = '#7fb069' // 52-week high
const LO52 = '#c9776b' // 52-week low
const BOLL_UP = '#e6b422' // Bollinger upper band (yellow)
const BOLL_MID = '#e35d9c' // Bollinger basis (pink)
const BOLL_LOW = '#3987e5' // Bollinger lower band (blue)
const MACD_LINE = '#3987e5'
const MACD_SIG = '#fab219'
const OSC = '#c084d8' // RSI / stochastic %K line
const OSC_2 = '#5aa9e6' // stochastic %D line

const tooltipStyle = {
  backgroundColor: SURFACE,
  border: `1px solid ${HAIRLINE}`,
  borderRadius: 8,
  fontSize: 12,
}
const tooltipItemStyle = { color: '#ffffff' }
const tooltipLabelStyle = { color: '#c3c2b7' }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** '2025-05' -> "May '25" */
const fmtMonth = (m: string) => {
  const [y, mm] = m.split('-')
  return `${MONTHS[Number(mm) - 1] ?? mm} '${y.slice(2)}`
}
/** '2025-05-30' -> "May '25" (axis ticks); tooltips keep the full date */
const fmtDateTick = (d: string) => fmtMonth(d.slice(0, 7))
/** Month-label ticks: one on each month's first bar (every k-th month past
 *  `max`). Recharts' every-Nth-bar ticks repeat a month under month labels
 *  ("Mar '26" twice) once bars and labels stop lining up. A window that opens
 *  mid-month gets no tick for that partial month. */
function monthTicks(dates: string[], max = 12): string[] {
  const firsts: string[] = []
  let prev = ''
  for (const d of dates) {
    const m = d.slice(0, 7)
    if (m !== prev) {
      if (prev || Number(d.slice(8, 10)) <= 7) firsts.push(d)
      prev = m
    }
  }
  const k = Math.max(1, Math.ceil(firsts.length / max))
  return firsts.filter((_, i) => i % k === 0)
}
/** '2025-05-30' -> "30 May" (axis ticks on short windows) */
const fmtDayTick = (d: string) => {
  const [, m, day] = d.slice(0, 10).split('-')
  return `${Number(day)} ${MONTHS[Number(m) - 1] ?? m}`
}
// moomoo returns intraday time_keys in US market (Eastern) wall-clock time. The
// axis and tooltip show them in the VIEWER's local timezone (like moomoo/
// TradingView with a local TZ set); the session shading still classifies pre/
// after by the real Eastern time (see sessionOf), so a bar labelled in local
// time is still shaded by its true US session.
const NY_TZ = 'America/New_York'
/** Eastern-zone offset (zone wall − UTC) in ms at the given instant. */
function nyOffsetMs(utcMs: number): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: NY_TZ,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const p: Record<string, string> = {}
  for (const part of dtf.formatToParts(new Date(utcMs))) p[part.type] = part.value
  const hour = p.hour === '24' ? 0 : Number(p.hour)
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, hour, +p.minute, +p.second)
  return asUTC - utcMs
}
/** An Eastern wall-clock string ('YYYY-MM-DD HH:MM:SS') → a real instant. */
function etWallToDate(etStr: string): Date {
  const [d, t = '00:00:00'] = etStr.split(' ')
  const [Y, M, D] = d.split('-').map(Number)
  const [h, mi, s] = t.split(':').map(Number)
  const guess = Date.UTC(Y, M - 1, D, h || 0, mi || 0, s || 0) // ET wall as-if-UTC
  return new Date(guess - nyOffsetMs(guess))
}
const pad2 = (n: number) => String(n).padStart(2, '0')
/** '2026-07-14 09:30:00' (ET) -> "14 Jul 21:30" in the viewer's local time. */
const fmtIntradayTick = (d: string) => {
  const dt = etWallToDate(d)
  return `${dt.getDate()} ${MONTHS[dt.getMonth()] ?? ''} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`
}
/** Bar label for the tooltip: intraday → local date+time; daily/weekly → the date. */
const fmtBarLabel = (d: string) => {
  if (d.length <= 10) return d
  const dt = etWallToDate(d)
  return `${dt.getDate()} ${MONTHS[dt.getMonth()] ?? ''} ${dt.getFullYear()} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`
}

/** Resample daily OHLC rows into ISO-week bars (dated at the last day). */
function weeklyRows<
  T extends { date: string; o: number; h: number; l: number; close: number; v?: number },
>(rows: T[]): T[] {
  const out: T[] = []
  let key = ''
  for (const b of rows) {
    const d = new Date(b.date + 'T00:00:00Z')
    const day = (d.getUTCDay() + 6) % 7
    const thu = new Date(d)
    thu.setUTCDate(d.getUTCDate() - day + 3)
    const wk = `${thu.getUTCFullYear()}-${Math.ceil(((+thu - +new Date(Date.UTC(thu.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7)}`
    if (wk === key && out.length) {
      const last = out[out.length - 1]
      last.h = Math.max(last.h, b.h)
      last.l = Math.min(last.l, b.l)
      last.close = b.close
      last.date = b.date
      last.v = (last.v ?? 0) + (b.v ?? 0) // volume accumulates across the week
    } else {
      key = wk
      out.push({ ...b })
    }
  }
  return out
}

const compact = (v: number) =>
  Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v))

/** Empty "future" bars to reserve to the RIGHT of the last real bar, so a trend
 *  line can be extended past today into clear space — the whitespace every chart
 *  platform (TradingView / moomoo) keeps on the right. They carry a date but no
 *  OHLC, so nothing is plotted on them, the price axis ignores them (only finite
 *  values move the domain), and magnet never snaps to them (snapPoint skips a bar
 *  with no numeric OHLC) — they exist purely to give the x-axis room ahead.
 *
 *  Dates continue the series realistically: daily skips weekends, weekly steps a
 *  week, intraday steps the bar interval and rolls to the next weekday's open
 *  when it runs past the US close, so the projected axis labels read like real
 *  sessions rather than calendar noise. */
function futureBars(lastDate: string, tf: Timeframe, n: number): string[] {
  const out: string[] = []
  if (n <= 0 || !lastDate) return out
  const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6
  if (!lastDate.includes(' ')) {
    // Date-only bar (DAY / WEEK).
    const step = tf === 'WEEK' ? 7 : 1
    let d = new Date(lastDate.slice(0, 10) + 'T00:00:00Z')
    if (Number.isNaN(d.getTime())) return out
    while (out.length < n) {
      d = new Date(d.getTime() + step * 86400000)
      if (tf !== 'WEEK' && isWeekend(d)) continue // trading days only on the daily
      out.push(d.toISOString().slice(0, 10))
    }
    return out
  }
  // Intraday bar ('YYYY-MM-DD HH:MM:SS'): step within the 09:30–16:00 US session.
  const stepMin = tf === '15m' ? 15 : tf === '30m' ? 30 : 60
  const OPEN = 9 * 60 + 30
  const CLOSE = 16 * 60
  const [dPart, tPart] = lastDate.split(' ')
  const [Y, M, D] = dPart.split('-').map(Number)
  const [hh, mm] = (tPart ?? '0:0').split(':').map(Number)
  let day = new Date(Date.UTC(Y, M - 1, D))
  let tod = hh * 60 + mm
  if (Number.isNaN(day.getTime())) return out
  const pad = (v: number) => String(v).padStart(2, '0')
  while (out.length < n) {
    tod += stepMin
    if (tod > CLOSE) {
      do {
        day = new Date(day.getTime() + 86400000)
      } while (isWeekend(day))
      tod = OPEN
    }
    out.push(
      `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())} ` +
        `${pad(Math.floor(tod / 60))}:${pad(tod % 60)}:00`,
    )
  }
  return out
}

/** A real, finite number — used to gate chart geometry so a null/NaN price level
 *  (a trade with no fixed target, no moved stop, …) never renders NaN SVG. */
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// US trading session of one intraday bar, from its time_key (moomoo returns
// intraday keys in market-local / Eastern time, so HH:MM classifies directly).
// Pre 4:00–9:30, Regular 9:30–16:00, After 16:00–20:00. Date-only (daily/weekly)
// bars have no time and return null.
function sessionOf(dateKey: string): 'pre' | 'regular' | 'after' | null {
  const t = dateKey.slice(11, 16) // 'HH:MM'
  if (t.length < 5) return null
  const m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  if (Number.isNaN(m)) return null
  if (m < 570) return 'pre'
  if (m < 960) return 'regular'
  return 'after'
}
// Subtle behind-price tints for the extended sessions — app blue (pre) / purple
// (after), distinct from the up/down price colours.
const PRE_FILL = 'rgba(57, 135, 229, 0.13)'
const AFTER_FILL = 'rgba(192, 132, 216, 0.15)'
// Muted grey for the small session glyph, so it reads as a quiet marker.
const EXT_ICON = 'rgba(200, 200, 205, 0.55)'

// Compact volume for the sub-pane axis (12.3M / 4.5k).
const compactVol = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1e9) return `${(v / 1e9).toFixed(1)}B`
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `${(v / 1e3).toFixed(0)}k`
  return String(Math.round(v))
}

/** Attach the technical-indicator series (Bollinger, MACD, RSI, Stochastic) onto
 *  the price rows, computed over the FULL series so the sub-panes/overlays are
 *  already warmed at the visible left edge. Volume is already on each row (`v`). */
function attachIndicators(rows: PriceRow[], cfg: IndicatorSettings = DEFAULT_INDICATORS) {
  if (rows.length === 0) return
  const closes = rows.map((r) => r.close)
  const bb = bollinger(closes, cfg.bb.period, cfg.bb.mult)
  const m = macd(closes, cfg.macd.fast, cfg.macd.slow, cfg.macd.signal)
  const rs = rsi(closes, cfg.rsi.period)
  const st = stochastic(
    rows.map((r) => ({ h: r.h, l: r.l, c: r.close })),
    cfg.stoch.k,
    cfg.stoch.smooth,
    cfg.stoch.d,
  )
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    r.bbU = bb.upper[i]
    r.bbM = bb.mid[i]
    r.bbL = bb.lower[i]
    const line = m.line[i]
    const sig = m.signal[i]
    r.macdLine = line
    r.macdSignal = sig
    r.macdHist = line != null && sig != null ? line - sig : null
    r.rsi = rs[i]
    r.stochK = st.k[i]
    r.stochD = st.d[i]
  }
}

/** The chart tools' own series, over the FULL (warm-up included) bars:
 *  ATR(14) + ATR % of price, the 50-bar volume average, the rolling 52-week
 *  high / low, and the Trend Template (SMA50 > 150 > 200, the 200 rising over a
 *  month, close above the 50) — the stack the QMI course and Thirty Turn use. */
const ATR_N = 14
const VOL_AVG_N = 50
const VOL_HIGH_X = 1.5 // a bar on 1.5x its average volume counts as "high volume"
function attachTools(rows: PriceRow[], tf: Timeframe) {
  const n = rows.length
  if (n === 0) return
  const daily = tf === 'DAY'
  const yearBars = tf === 'WEEK' ? 52 : daily ? 252 : 0
  let atr: number | null = null
  let trSum = 0
  let vSum = 0
  const sma = (k: number, i: number, sums: number[]) => (i >= k - 1 ? (sums[i + 1] - sums[i + 1 - k]) / k : null)
  const cs = [0]
  for (const r of rows) cs.push(cs[cs.length - 1] + r.close)
  for (let i = 0; i < n; i++) {
    const r = rows[i]
    const prev = i > 0 ? rows[i - 1].close : r.close
    const tr = Math.max(r.h - r.l, Math.abs(r.h - prev), Math.abs(r.l - prev))
    // Wilder's ATR: a plain mean for the first window, then smoothed.
    if (i < ATR_N) {
      trSum += tr
      if (i === ATR_N - 1) atr = trSum / ATR_N
    } else if (atr != null) atr = (atr * (ATR_N - 1) + tr) / ATR_N
    r.atr = atr
    r.atrPct = atr != null && r.close ? (atr / r.close) * 100 : null
    vSum += r.v ?? 0
    if (i >= VOL_AVG_N) vSum -= rows[i - VOL_AVG_N].v ?? 0
    const vAvg = i >= VOL_AVG_N - 1 ? vSum / VOL_AVG_N : null
    r.vAvg = vAvg
    r.vHigh = vAvg != null && (r.v ?? 0) >= VOL_HIGH_X * vAvg
    if (yearBars) {
      let hi = -Infinity
      let lo = Infinity
      for (let k = Math.max(0, i - yearBars + 1); k <= i; k++) {
        if (rows[k].h > hi) hi = rows[k].h
        if (rows[k].l < lo) lo = rows[k].l
      }
      r.hi52 = hi
      r.lo52 = lo
    }
    if (daily) {
      const s50 = sma(50, i, cs)
      const s150 = sma(150, i, cs)
      const s200 = sma(200, i, cs)
      const s200Ago = i >= 21 ? sma(200, i - 21, cs) : null
      r.tmpl =
        s50 != null && s150 != null && s200 != null && s200Ago != null &&
        s50 > s150 && s150 > s200 && s200 > s200Ago && r.close > s50
    }
  }
}

// Indicator catalogue for the toggle chips. `overlay` = drawn on the price pane;
// the rest are stacked sub-panes below it.
const INDICATORS = [
  ['bollinger', 'BB'],
  ['volume', 'Volume'],
  ['macd', 'MACD'],
  ['rsi', 'RSI'],
  ['stoch', 'Stoch'],
  ['atr', 'ATR'],
  ['rs', 'RS vs SPY'],
  ['flow', 'Big Money'],
] as const
type IndicatorKey = (typeof INDICATORS)[number][0]

/** The params as the chips / pane headers show them, e.g. "12,26,9". */
const indParams = (k: string, c: IndicatorSettings): string =>
  k === 'bollinger'
    ? `${c.bb.period}, ${c.bb.mult}σ`
    : k === 'macd'
      ? `${c.macd.fast},${c.macd.slow},${c.macd.signal}`
      : k === 'rsi'
        ? String(c.rsi.period)
        : k === 'stoch'
          ? `${c.stoch.k},${c.stoch.smooth},${c.stoch.d}`
          : k === 'atr'
            ? String(ATR_N)
            : ''
const indTip = (k: string, c: IndicatorSettings): string =>
  k === 'bollinger'
    ? `Bollinger Bands (${indParams(k, c)}) on price`
    : k === 'volume'
      ? 'Volume histogram'
      : k === 'macd'
        ? `MACD (${indParams(k, c)})`
        : k === 'rsi'
          ? `Relative Strength Index (${indParams(k, c)})`
          : k === 'atr'
            ? `Average True Range (${ATR_N}) as a % of price — the dashed line is Thirty Turn's 4% volatility gate`
            : k === 'rs'
              ? 'Relative strength vs SPY — the stock\'s move minus the market\'s, since the left edge of the chart. Rising = beating the market'
              : k === 'flow'
                ? 'Big Money vs Retail — net money from large orders vs small orders (moomoo, daily, about a year), as one running total from the first day of data, like OBV: zooming never restarts it.\nRead the direction, not the number: a rising line = net buying.\nPrice rising while big money falls = they are selling into it'
                : `Stochastic (${indParams(k, c)})`

/** Nice round tick values + a matching formatter for a stock-price y-axis.
 *
 *  A price chart is fitted to its data (it never starts at 0 — that would waste
 *  most of the plot on empty space below the low), so the domain ends land on
 *  ugly padded numbers like 12 and 139. Left to Recharts those become the first
 *  and last labels, mixed with round ones in between → the axis looks random.
 *  Instead we place ticks ourselves on "nice" steps (…1·2·5·10·20·50…) inside
 *  [lo, hi], leaving the padded ends unlabeled — so every label is a clean,
 *  evenly-spaced level (20, 40, 60, …). The step (and the decimals) shrink as
 *  the user zooms into a tighter range, so a close-up shows up to 2 decimals
 *  (151.25) while a zoomed-out view shows whole dollars. Shared by every
 *  stock-price chart. */
/** Round tick values on "nice" steps (…1·2·5·10·20·50…) inside [lo, hi], and the
 *  step used — the shared basis for both the price and percent axes. */
function niceTicks(lo: number, hi: number, target = 7): { ticks: number[]; step: number } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return { ticks: [], step: 0 }
  const rawStep = (hi - lo) / target
  const mag = 10 ** Math.floor(Math.log10(rawStep))
  const norm = rawStep / mag
  const step = (norm >= 5 ? 5 : norm >= 2 ? 2 : norm >= 1 ? 1 : 0.5) * mag
  const ticks: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step)
    ticks.push(Number((Math.round(v / step) * step).toFixed(6)))
  return { ticks, step }
}

export function priceAxis(
  lo: number,
  hi: number,
  target = 7,
): { ticks?: number[]; fmt: (v: number) => string } {
  const s = Number.isFinite(hi - lo) ? Math.abs(hi - lo) : 0
  // Fallback formatter (span-based) when we can't fit real ticks.
  const decBySpan = s >= 100 ? 0 : s >= 10 ? 1 : 2
  const fallback = (v: number) =>
    Math.abs(v) >= 10000
      ? `${(v / 1000).toFixed(1)}k`
      : v.toLocaleString(undefined, {
          minimumFractionDigits: decBySpan,
          maximumFractionDigits: decBySpan,
        })
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return { fmt: fallback }

  const { ticks, step } = niceTicks(lo, hi, target)

  // Decimals follow the step so each label stays distinct without spurious ".00":
  // whole-dollar (or bigger) steps show no decimals, sub-dollar steps up to 2.
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : 2
  const fmt = (v: number) =>
    Math.abs(v) >= 10000
      ? `${(v / 1000).toFixed(1)}k`
      : v.toLocaleString(undefined, {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })
  return { ticks: ticks.length ? ticks : undefined, fmt }
}

/** Percent-change axis for the RIGHT side of a price chart — the TradingView /
 *  moomoo "Percent" scale. Every price is shown as its % move from `base` (the
 *  first bar currently in view), so the left edge reads 0% and the axis answers
 *  "how far has price travelled across what I'm looking at?" It re-bases as the
 *  view scrolls. The domain is the exact linear image of the price domain
 *  [loPrice, hiPrice], so the right axis is pixel-aligned with the left one. */
export function percentAxis(
  loPrice: number,
  hiPrice: number,
  base: number | null | undefined,
  target = 7,
): { domain?: [number, number]; ticks?: number[]; fmt: (v: number) => string } {
  const sign = (v: number) => (v > 0 ? '+' : '')
  if (
    !base ||
    !Number.isFinite(loPrice) ||
    !Number.isFinite(hiPrice) ||
    hiPrice <= loPrice
  )
    return { fmt: (v) => `${sign(v)}${v.toFixed(2)}%` }
  const lo = (loPrice / base - 1) * 100
  const hi = (hiPrice / base - 1) * 100
  const { ticks, step } = niceTicks(lo, hi, target)
  const decimals = step >= 5 ? 0 : step >= 1 ? 1 : 2
  const fmt = (v: number) => `${sign(v)}${v.toFixed(decimals)}%`
  return { domain: [lo, hi], ticks: ticks.length ? ticks : undefined, fmt }
}

const axisTick = { fill: INK_MUTED, fontSize: 11 }
/* Compact charts (the Quick-view drawer, narrow cards) read a smaller axis.
 * The labels there are a handful of characters wide, and every pixel the axes
 * and padding keep is a pixel the candles don't get. */
const axisTickTight = { fill: INK_MUTED, fontSize: 10 }

/** A y-axis just wide enough for its own labels.
 *
 *  The fixed widths (52-56px) are sized for the widest label the app ever draws,
 *  so a four-character axis like "1,100" sat in a column twice its width. This
 *  measures the actual tick labels instead: ~0.6em per character for the
 *  tabular digits at this size, plus the axis' own tick gap. Floors at 28px so
 *  a one-digit axis still has a margin from the card edge. */
function fitAxisWidth(
  ticks: number[] | undefined,
  fmt: ((v: number) => string) | undefined,
  fontSize: number,
): number {
  if (!ticks || ticks.length === 0) return 40
  const longest = Math.max(...ticks.map((t) => (fmt ? fmt(t) : String(t)).length))
  return Math.max(28, Math.ceil(longest * fontSize * 0.62) + 8)
}

/** True while the chart's box is narrow — measured, not guessed from the viewport,
 *  so a chart in a narrow card on a wide screen counts too. Hysteresis (enter
 *  below 560px, leave above 600px) because going compact frees a little width,
 *  and without a gap the chart would flip back and forth across the line. */
function useNarrow(ref: React.RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width
      setNarrow((was) => (was ? w < 600 : w < 560))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return narrow
}

/** A Line Alerts pill: bell + the line's name (+ its price / state). Filled
 *  and tinted in the line's colour while the alert is on. */
function BellPill({
  label,
  color,
  armed,
  busy = false,
  value,
  title,
  onClick,
}: {
  label: string
  color: string
  armed: boolean
  busy?: boolean
  value?: string | null
  title: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      disabled={busy}
      aria-pressed={armed}
      title={title}
      className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-px text-[11px] font-semibold transition disabled:cursor-wait disabled:opacity-60 ${
        armed ? 'text-ink' : 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2'
      }`}
      style={
        armed
          ? { borderColor: `color-mix(in srgb, ${color} 60%, transparent)`, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` }
          : undefined
      }
    >
      <svg viewBox="0 0 24 24" className="h-3 w-3" fill={armed ? color : 'none'} stroke={armed ? color : 'currentColor'} strokeWidth={2} strokeLinejoin="round" aria-hidden>
        <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
        <path d="M10 20a2 2 0 0 0 4 0" fill="none" />
      </svg>
      {label}
      {value && <span className={`text-[10px] font-normal tabular-nums ${armed ? 'text-ink-2' : 'text-ink-muted/80'}`}>{value}</span>}
    </button>
  )
}

function LegendChip({
  color,
  label,
  onClick,
  off = false,
  dashed = false,
  value = null,
  pill = false,
  title,
}: {
  color: string
  label: string
  onClick?: () => void // when set, the chip toggles its series on/off
  off?: boolean
  dashed?: boolean // draw a dashed rule instead of a dot (EMA vs SMA)
  /** Live value at the hovered bar, shown after the label (TradingView-style). */
  value?: React.ReactNode
  /** A bordered toggle pill (the chart's control panel) instead of a bare caption. */
  pill?: boolean
  title?: string
}) {
  if (pill && onClick) {
    // Off still shows its colour (dimmed), so you can see which line a chip
    // draws before turning it on; on gets a tint of that colour.
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={!off}
        title={title ?? (off ? 'Show this line' : 'Hide this line')}
        className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-px text-[11px] font-medium transition ${
          off ? 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2' : 'text-ink'
        }`}
        style={
          off
            ? undefined
            : {
                borderColor: `color-mix(in srgb, ${color} 55%, transparent)`,
                backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)`,
              }
        }
      >
        {dashed ? (
          <span className={`h-0 w-3.5 border-t-2 border-dashed ${off ? 'opacity-50' : ''}`} style={{ borderColor: color }} />
        ) : (
          <span className={`h-2 w-2 rounded-full ${off ? 'opacity-50' : ''}`} style={{ backgroundColor: color }} />
        )}
        <span className="tabular-nums">{label}</span>
        {value != null && (
          <span className="tabular-nums font-semibold" style={{ color }}>
            {value}
          </span>
        )}
      </button>
    )
  }
  const inner = (
    <>
      {dashed ? (
        <span
          className="h-0 w-3.5 border-t-2 border-dashed"
          style={{ borderColor: off ? BASELINE : color }}
        />
      ) : (
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: off ? BASELINE : color }}
        />
      )}
      <span className={off ? 'line-through opacity-60' : ''}>{label}</span>
      {value != null && (
        <span className="tabular-nums font-semibold" style={{ color: off ? BASELINE : color }}>
          {value}
        </span>
      )}
    </>
  )
  if (!onClick) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">{inner}</span>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title="Show / hide this line"
      className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-2 hover:text-ink"
    >
      {inner}
    </button>
  )
}

function GearIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

/** The labelled ⚙ button that opens a settings panel — a real button with a
 *  word on it, so it reads as "change the settings here", not a stray glyph. */
function SettingsButton({
  label,
  open,
  onClick,
  title,
  aria,
}: {
  label: string
  open: boolean
  onClick: () => void
  title: string
  aria: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={aria}
      aria-expanded={open}
      className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-1.5 py-px text-[10.5px] font-semibold transition ${
        open ? 'border-edge bg-edge text-ink' : 'border-dashed border-edge text-ink-2 hover:border-solid hover:text-ink'
      }`}
    >
      <GearIcon />
      {label}
    </button>
  )
}

/** One labelled row of the chart's control panel: the name on the left (on top
 *  when the card is narrow), its chips and buttons on the right. */
function ControlRow({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-3 gap-y-1.5 border-t border-hairline px-2.5 py-1 first:border-t-0 @[34rem]/ctl:grid-cols-[4.75rem_minmax(0,1fr)] @[34rem]/ctl:items-center">
      <span title={hint} className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
        {label}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">{children}</div>
    </div>
  )
}

/** The SMA / EMA legend chips, each showing its LIVE value at the hovered bar
 *  (TradingView-style) for the lines currently switched on. Owns its own hover
 *  state and subscribes to the chart box directly, so moving the cursor
 *  re-renders only this legend — never the (heavy) chart. */
function MaLegend({
  data,
  rows,
  maOn,
  toggleMa,
  emaDefs,
  smaDefs,
  panel,
  boxRef,
  geomRef,
  priceFmt,
}: {
  data: PriceRow[]
  rows: PriceRow[]
  maOn: Set<string>
  toggleMa: (k: string) => void
  emaDefs: ChartMaDef[]
  smaDefs: ChartMaDef[]
  panel: SettingsPanels
  boxRef: React.RefObject<HTMLDivElement | null>
  geomRef: React.RefObject<ChartGeom>
  priceFmt: (v: number) => string
}) {
  const [idx, setIdx] = useState<number | null>(null)
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const move = (e: MouseEvent) => {
      const g = geomRef.current
      if (!g || rows.length === 0) return setIdx(null)
      const x = e.clientX - el.getBoundingClientRect().left
      if (x < g.left || x > g.right) return setIdx(null)
      // Recharts' own scale when it published one — with candles the x axis is
      // a band scale, so an even spread across the plot is half a bar out at
      // the edges (see ChartGeom.xIdx).
      const raw = g.xIdx
        ? g.xIdx(x)
        : Math.round(((x - g.left) / Math.max(1, g.right - g.left)) * (rows.length - 1))
      setIdx(Math.min(rows.length - 1, Math.max(0, raw)))
    }
    const leave = () => setIdx(null)
    el.addEventListener('mousemove', move)
    el.addEventListener('mouseleave', leave)
    return () => {
      el.removeEventListener('mousemove', move)
      el.removeEventListener('mouseleave', leave)
    }
  }, [boxRef, geomRef, rows])

  // Which MA lines exist in the series at all (so a warm-up-only key is hidden).
  const present = useMemo(
    () => new Set([...smaDefs, ...emaDefs].filter((d) => data.some((r) => r[d.key] != null)).map((d) => d.key)),
    [data, emaDefs, smaDefs],
  )
  const row = idx != null ? rows[idx] : null

  // Every period is always on show as a pill (its colour dimmed while off), so
  // there's nothing to discover: click a period to plot it, ⚙ Periods to change
  // the set. The family word turns all of that family's lines off at once.
  const family = (title: 'SMA' | 'EMA', defs: ChartMaDef[]) => {
    const keys = defs.filter((d) => present.has(d.key))
    if (keys.length === 0) return null
    const anyOn = keys.some((d) => maOn.has(d.key))
    // SMA and EMA sit side by side when there's room, and wrap otherwise.
    return (
      <span className="mr-3 inline-flex flex-wrap items-center gap-1">
        <button
          type="button"
          disabled={!anyOn}
          onClick={() => {
            for (const d of keys) if (maOn.has(d.key)) toggleMa(d.key)
          }}
          title={
            anyOn
              ? `Turn every ${title} line off`
              : title === 'SMA'
                ? 'Simple moving averages (solid lines) — click a period to plot it'
                : 'Exponential moving averages (dashed lines) — click a period to plot it'
          }
          className="w-7 cursor-pointer text-left text-[11px] font-semibold text-ink-2 enabled:hover:text-ink disabled:cursor-default"
        >
          {title}
        </button>
        {keys.map((d) => (
          <LegendChip
            key={d.key}
            pill
            color={d.color}
            label={String(d.n)}
            dashed={isEma(d.key)}
            off={!maOn.has(d.key)}
            onClick={() => toggleMa(d.key)}
            title={`${title} ${d.n} — click to ${maOn.has(d.key) ? 'hide' : 'show'}`}
            value={row && maOn.has(d.key) && row[d.key] != null ? priceFmt(row[d.key] as number) : null}
          />
        ))}
        <span className="relative">
          <SettingsButton
            label="Periods"
            open={panel.open === title}
            onClick={() => panel.toggle(title)}
            title={`Choose your own ${title} periods (up to ${USER_EMA_MAX})`}
            aria={`Edit ${title} periods`}
          />
          {panel.open === title && <PeriodEditor family={title} onClose={panel.close} onDismiss={panel.dismiss} onDirty={panel.setDirty} />}
        </span>
      </span>
    )
  }

  const sma = family('SMA', smaDefs)
  const ema = family('EMA', emaDefs)
  return (
    <>
      {sma}
      {ema}
    </>
  )
}

type SettingsPanel = 'SMA' | 'EMA' | 'IND'
const PANEL_NAME: Record<SettingsPanel, string> = { SMA: 'SMA', EMA: 'EMA', IND: 'indicator' }

type SettingsPanels = {
  open: SettingsPanel | null
  toggle: (p: SettingsPanel) => void
  close: () => void
  /** closed by a press outside / page scroll / Esc: says so if edits were unsaved */
  dismiss: () => void
  setDirty: (d: boolean) => void
}

/** One settings panel open at a time per chart. Opening another ⚙ closes the
 *  current one; if it held unsaved edits, a toast says they were discarded. */
function useSettingsPanels(): SettingsPanels {
  const [open, setOpen] = useState<SettingsPanel | null>(null)
  const dirty = useRef(false)
  const close = useCallback(() => {
    dirty.current = false
    setOpen(null)
  }, [])
  const setDirty = useCallback((d: boolean) => {
    dirty.current = d
  }, [])
  const toggle = (p: SettingsPanel) => {
    if (open === p) return close()
    if (open && dirty.current) {
      pushToast(`Your ${PANEL_NAME[open]} changes weren't saved — closed to open ${PANEL_NAME[p]} settings.`, { tone: 'info' })
    }
    dirty.current = false
    setOpen(p)
  }
  const dismiss = useCallback(() => {
    setOpen((cur) => {
      if (cur && dirty.current) pushToast(`Your ${PANEL_NAME[cur]} changes weren't saved.`, { tone: 'info' })
      return null
    })
    dirty.current = false
  }, [])
  return { open, toggle, close, dismiss, setDirty }
}

/** Up to six SMA or EMA periods of the user's own — saved for every chart, on
 *  every device (lib/emaPrefs). Blank boxes are unused; Save sorts and de-dupes. */
function PeriodEditor({
  family,
  onClose,
  onDismiss,
  onDirty,
}: {
  family: 'SMA' | 'EMA'
  onClose: () => void
  onDismiss: () => void
  onDirty: (d: boolean) => void
}) {
  const ema = useEmaPeriods()
  const sma = useSmaPeriods()
  const [periods, save] = family === 'EMA' ? ema : sma
  const defaults = family === 'EMA' ? DEFAULT_USER_EMAS : DEFAULT_USER_SMAS
  const [draft, setDraft] = useState<string[]>(() =>
    Array.from({ length: USER_EMA_MAX }, (_, i) => (periods[i] != null ? String(periods[i]) : '')),
  )
  const nums = draft.filter((x) => x.trim() !== '').map(Number)
  const bad = nums.some((n) => !Number.isInteger(n) || n < USER_EMA_MIN_N || n > USER_EMA_MAX_N)
  const dirty = cleanPeriods(nums).join(',') !== periods.join(',')
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  const box = useRef<HTMLDivElement>(null)
  useDismiss(box, onDismiss, { root: () => box.current?.parentElement ?? null })
  return (
    <div
      ref={box}
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute left-0 top-6 z-40 w-60 rounded-lg border border-edge bg-page/95 p-3 shadow-xl backdrop-blur"
    >
      <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-2">Your {family} Periods</p>
      <p className="mt-0.5 text-[10.5px] text-ink-muted">Up to {USER_EMA_MAX} lines, {USER_EMA_MIN_N}–{USER_EMA_MAX_N} bars each. Shared by every chart.</p>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {draft.map((v, i) => (
          <input
            key={i}
            value={v}
            inputMode="numeric"
            placeholder="—"
            aria-label={`${family} period ${i + 1}`}
            onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? e.target.value.replace(/[^0-9]/g, '') : x)))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !bad) {
                save(cleanPeriods(nums))
                onClose()
              }
            }}
            className="w-full rounded border border-hairline bg-surface px-2 py-1 text-center text-xs tabular-nums text-ink outline-none focus:border-edge"
          />
        ))}
      </div>
      {bad && <p className="mt-1.5 text-[10.5px] text-down">Whole numbers from {USER_EMA_MIN_N} to {USER_EMA_MAX_N}.</p>}
      <div className="mt-2.5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setDraft(Array.from({ length: USER_EMA_MAX }, (_, i) => String(defaults[i] ?? '')))}
          title={`Back to ${defaults.join(' · ')}`}
          className="cursor-pointer text-[11px] text-ink-muted hover:text-ink"
        >
          Reset
        </button>
        <button type="button" onClick={onClose} className="ml-auto cursor-pointer text-[11px] text-ink-muted hover:text-ink">
          Cancel
        </button>
        <button
          type="button"
          disabled={bad || nums.length === 0}
          onClick={() => {
            save(cleanPeriods(nums))
            onClose()
          }}
          className="cursor-pointer rounded border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </div>
  )
}

const IND_GROUPS: { group: keyof IndicatorSettings; title: string }[] = [
  { group: 'bb', title: 'Bollinger Bands' },
  { group: 'macd', title: 'MACD' },
  { group: 'rsi', title: 'RSI' },
  { group: 'stoch', title: 'Stochastic' },
]

/** The indicator parameters — saved for every chart on every device. */
function IndicatorEditor({ onClose, onDismiss, onDirty }: { onClose: () => void; onDismiss: () => void; onDirty: (d: boolean) => void }) {
  const [cfg, save] = useIndicatorSettings()
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(INDICATOR_FIELDS.map((f) => [`${f.group}.${f.key}`, String((cfg[f.group] as Record<string, number>)[f.key])])),
  )
  const bad = INDICATOR_FIELDS.filter((f) => {
    const v = Number(draft[`${f.group}.${f.key}`])
    return !Number.isFinite(v) || v < f.min || v > f.max || (f.step >= 1 && !Number.isInteger(v))
  }).map((f) => `${f.group}.${f.key}`)
  const macdBad = Number(draft['macd.fast']) >= Number(draft['macd.slow'])
  const build = (): IndicatorSettings => {
    const out: Record<string, Record<string, number>> = {}
    for (const f of INDICATOR_FIELDS) (out[f.group] ??= {})[f.key] = Number(draft[`${f.group}.${f.key}`])
    return cleanIndicators(out) ?? DEFAULT_INDICATORS
  }
  const dirty = INDICATOR_FIELDS.some(
    (f) => Number(draft[`${f.group}.${f.key}`]) !== (cfg[f.group] as Record<string, number>)[f.key],
  )
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  const box = useRef<HTMLDivElement>(null)
  useDismiss(box, onDismiss, { root: () => box.current?.parentElement ?? null })
  return (
    <div
      ref={box}
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute left-0 top-6 z-40 w-[17rem] rounded-lg border border-edge bg-page/95 p-3 shadow-xl backdrop-blur"
    >
      <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-2">Indicator Settings</p>
      <p className="mt-0.5 text-[10.5px] text-ink-muted">Shared by every chart. The strategies keep their own fixed settings.</p>
      <div className="mt-2 space-y-2">
        {IND_GROUPS.map((g) => (
          <div key={g.group}>
            <p className="mb-1 text-[10.5px] font-semibold text-ink-2">{g.title}</p>
            <div className="grid grid-cols-3 gap-1.5">
              {INDICATOR_FIELDS.filter((f) => f.group === g.group).map((f) => {
                const id = `${f.group}.${f.key}`
                const err = bad.includes(id) || (g.group === 'macd' && macdBad && f.key !== 'signal')
                return (
                  <label key={id} className="block">
                    <span className="block text-[9.5px] uppercase tracking-wider text-ink-muted">{f.label}</span>
                    <input
                      value={draft[id]}
                      inputMode="decimal"
                      title={`${f.min}–${f.max}`}
                      onChange={(e) => setDraft((d) => ({ ...d, [id]: e.target.value.replace(/[^0-9.]/g, '') }))}
                      className={`w-full rounded border bg-surface px-1.5 py-0.5 text-center text-xs tabular-nums text-ink outline-none focus:border-edge ${
                        err ? 'border-down/60' : 'border-hairline'
                      }`}
                    />
                  </label>
                )
              })}
            </div>
          </div>
        ))}
      </div>
      {(bad.length > 0 || macdBad) && (
        <p className="mt-1.5 text-[10.5px] text-down">
          {macdBad ? 'MACD fast must be under slow. ' : ''}
          {bad.length > 0 ? 'A value is out of range (hover a box for its range).' : ''}
        </p>
      )}
      <div className="mt-2.5 flex items-center gap-2">
        <button
          type="button"
          onClick={() =>
            setDraft(
              Object.fromEntries(
                INDICATOR_FIELDS.map((f) => [`${f.group}.${f.key}`, String((DEFAULT_INDICATORS[f.group] as Record<string, number>)[f.key])]),
              ),
            )
          }
          title="Back to BB 20, 2σ · MACD 12,26,9 · RSI 14 · Stoch 14,3,3"
          className="cursor-pointer text-[11px] text-ink-muted hover:text-ink"
        >
          Reset
        </button>
        <button type="button" onClick={onClose} className="ml-auto cursor-pointer text-[11px] text-ink-muted hover:text-ink">
          Cancel
        </button>
        <button
          type="button"
          disabled={bad.length > 0 || macdBad}
          onClick={() => {
            save(build())
            onClose()
          }}
          className="cursor-pointer rounded border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </div>
  )
}

/** Bar index under the cursor, read straight off the chart box + captured plot
 *  bounds — so a hover re-renders only the tiny caller, never the chart. Shared
 *  by the MA legend and every indicator sub-pane so they read the SAME bar. */
function useHoverIdx(
  boxRef: React.RefObject<HTMLDivElement | null>,
  geomRef: React.RefObject<ChartGeom>,
  rows: PriceRow[],
): number | null {
  const [idx, setIdx] = useState<number | null>(null)
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const move = (e: MouseEvent) => {
      const g = geomRef.current
      if (!g || rows.length === 0) return setIdx(null)
      const x = e.clientX - el.getBoundingClientRect().left
      if (x < g.left || x > g.right) return setIdx(null)
      // Recharts' own scale when it published one — with candles the x axis is
      // a band scale, so an even spread across the plot is half a bar out at
      // the edges (see ChartGeom.xIdx).
      const raw = g.xIdx
        ? g.xIdx(x)
        : Math.round(((x - g.left) / Math.max(1, g.right - g.left)) * (rows.length - 1))
      setIdx(Math.min(rows.length - 1, Math.max(0, raw)))
    }
    const leave = () => setIdx(null)
    el.addEventListener('mousemove', move)
    el.addEventListener('mouseleave', leave)
    return () => {
      el.removeEventListener('mousemove', move)
      el.removeEventListener('mouseleave', leave)
    }
  }, [boxRef, geomRef, rows])
  return idx
}

export type IndicatorKind = 'volume' | 'macd' | 'rsi' | 'stoch' | 'atr' | 'rs' | 'flow'

/** What the Big Money pane has to draw from: the saved moomoo flow ('none'
 *  until a Check), and the Check itself. */
export type FlowInfo = { state: 'loading' | 'none' | 'ok' | 'checking' | 'intraday'; error?: string | null; onCheck?: () => void }

const flowMoney = (v: number | null | undefined) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  const sign = v < 0 ? '−' : '+'
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(0)}K`
  return `${sign}$${a.toFixed(0)}`
}

/** One stacked indicator sub-pane below the price chart. Shares the SAME x window
 *  (`rows` = the price chart's visible slice) and the SAME left/right insets, so
 *  its bars line up under the candles. A compact header shows the indicator name
 *  and its value at the hovered bar (or the latest bar when not hovering). */
function IndicatorPane({
  kind,
  rows,
  boxRef,
  geomRef,
  showDates,
  dateFmt,
  dateTicks,
  leftW = 56,
  rightW = 52,
  rightMargin = 12,
  cfg = DEFAULT_INDICATORS,
  flow,
}: {
  cfg?: IndicatorSettings
  flow?: FlowInfo
  kind: IndicatorKind
  rows: PriceRow[]
  boxRef: React.RefObject<HTMLDivElement | null>
  geomRef: React.RefObject<ChartGeom>
  showDates: boolean
  dateFmt: (d: string) => string
  dateTicks?: string[]
  /** The price pane's left-axis width, right-axis width (0 when it has
   *  none) and right margin — passed down so the bars stay under the
   *  candles when a compact chart narrows its axes. */
  leftW?: number
  rightW?: number
  rightMargin?: number
}) {
  const idx = useHoverIdx(boxRef, geomRef, rows)
  // Not hovering: the latest REAL bar (the reserved future bars carry no data).
  const lastReal = useMemo(() => {
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].close != null) return rows[i]
    return null
  }, [rows])
  const r = idx != null ? rows[idx] : lastReal
  const tick = { fill: INK_MUTED, fontSize: 10 }
  const num = (v: unknown, dp = 2) =>
    typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: dp, minimumFractionDigits: dp }) : '—'

  // Shared spacer so every pane's plot starts and ends exactly where the
  // price chart's does (its price axis on the left, % axis on the right).
  const rightSpacer =
    rightW > 0 ? (
      <YAxis yAxisId="sp" orientation="right" width={rightW} tick={false} axisLine={false} tickLine={false} />
    ) : null
  const xAxis = (
    <XAxis
      dataKey="date"
      tick={showDates ? tick : false}
      height={showDates ? 18 : 4}
      axisLine={{ stroke: BASELINE }}
      tickLine={false}
      tickFormatter={dateFmt}
      ticks={dateTicks}
      minTickGap={dateTicks ? 12 : 48}
      interval="preserveStartEnd"
    />
  )
  const margin = { top: 2, right: rightMargin, bottom: 0, left: 0 }

  let header: React.ReactNode = null
  let chart: React.ReactNode = null

  if (kind === 'volume') {
    const ratio = r?.v != null && typeof r?.vAvg === 'number' && r.vAvg > 0 ? (r.v as number) / r.vAvg : null
    header = (
      <>
        <span className="font-semibold text-ink-2">Vol</span>{' '}
        <span className="tabular-nums text-ink-2">{r?.v != null ? compactVol(r.v as number) : '—'}</span>{' '}
        <span className="text-ink-muted">· Avg {VOL_AVG_N}</span>{' '}
        <span className="tabular-nums" style={{ color: VOL_AVG }}>{typeof r?.vAvg === 'number' ? compactVol(r.vAvg) : '—'}</span>
        {ratio != null && (
          <span className={`ml-1 tabular-nums ${ratio >= VOL_HIGH_X ? 'font-semibold text-ink' : 'text-ink-muted'}`}>
            {ratio.toFixed(1)}×{ratio >= VOL_HIGH_X ? ' high volume' : ''}
          </span>
        )}
      </>
    )
    chart = (
      <ComposedChart data={rows} margin={margin}>
        <CartesianGrid stroke={HAIRLINE} vertical={false} />
        <YAxis width={leftW} tick={tick} tickLine={false} axisLine={false} tickFormatter={compactVol} tickCount={3} />
        {rightSpacer}
        {xAxis}
        <Bar dataKey="v" isAnimationActive={false} maxBarSize={14}>
          {/* High-volume bars (1.5x their 50-bar average) stand out at full
              strength; the rest are faded so the spikes read at a glance. */}
          {rows.map((row, i) => (
            <Cell key={i} fill={row.close >= row.o ? UP : DOWN} fillOpacity={row.vHigh ? 0.95 : 0.35} />
          ))}
        </Bar>
        <Line dataKey="vAvg" stroke={VOL_AVG} strokeWidth={1.3} dot={false} connectNulls isAnimationActive={false} />
      </ComposedChart>
    )
  } else if (kind === 'atr') {
    const pct = typeof r?.atrPct === 'number' ? r.atrPct : null
    header = (
      <>
        <span className="font-semibold text-ink-2">ATR</span> <span className="text-ink-muted">({ATR_N})</span>{' '}
        <span className="tabular-nums text-ink-2">{num(r?.atr)}</span>{' '}
        <span className="tabular-nums font-semibold" style={{ color: OSC }}>{pct != null ? `${pct.toFixed(2)}%` : '—'}</span>{' '}
        {pct != null && (
          <span className={pct >= 4 ? 'text-up' : 'text-ink-muted'}>
            {pct >= 4 ? '✓ volatile enough for Thirty Turn' : 'under the 4% Thirty Turn gate'}
          </span>
        )}
      </>
    )
    chart = (
      <ComposedChart data={rows} margin={margin}>
        <CartesianGrid stroke={HAIRLINE} vertical={false} />
        <YAxis width={leftW} tick={tick} tickLine={false} axisLine={false} tickCount={3} domain={[0, 'auto']} tickFormatter={(v: number) => `${v}%`} />
        {rightSpacer}
        {xAxis}
        <ReferenceLine y={4} stroke={WARN} strokeDasharray="4 3" strokeOpacity={0.8} />
        <Line dataKey="atrPct" stroke={OSC} strokeWidth={1.4} dot={false} connectNulls isAnimationActive={false} />
      </ComposedChart>
    )
  } else if (kind === 'flow') {
    // One running total from the first day with flow data (set when the rows
    // are built), the way OBV / cumulative flow lines work elsewhere: zooming
    // only scrolls the line, it never restarts at the left edge.
    const flowRows = rows.map((x) => {
      const live = typeof x.fBigRun === 'number' && x.close != null // the reserved future bars stay blank
      return { ...x, fBigRun: live ? x.fBigRun : null, fRetailRun: live ? x.fRetailRun : null }
    })
    const started = flowRows.some((x) => x.fBigRun != null)
    const at = idx != null ? flowRows[idx] : [...flowRows].reverse().find((x) => x.fBigRun != null)
    const st = flow?.state ?? 'loading'
    header = (
      <>
        <span className="font-semibold text-ink-2">Big Money</span>{' '}
        {st === 'ok' && started ? (
          <>
            <span className="tabular-nums font-semibold" style={{ color: FLOW_BIG }}>{flowMoney(at?.fBigRun as number | null)}</span>{' '}
            <span className="text-ink-muted">· Retail</span>{' '}
            <span className="tabular-nums font-semibold" style={{ color: FLOW_RETAIL }}>{flowMoney(at?.fRetailRun as number | null)}</span>{' '}
            <span className="text-ink-muted">running total · watch the direction</span>
          </>
        ) : st === 'intraday' ? (
          <span className="text-ink-muted">daily data: switch to Daily or Weekly</span>
        ) : st === 'loading' ? (
          <span className="text-ink-muted">loading…</span>
        ) : (
          <span className="text-ink-muted">
            {st === 'checking' ? 'checking moomoo…' : st === 'ok' ? 'no flow data in this window (moomoo keeps about a year)' : 'no money-flow data saved for this stock'}
            {flow?.error && <span className="text-down"> · {flow.error}</span>}
            {flow?.onCheck && st !== 'checking' && (
              <button type="button" onClick={flow.onCheck} className="ml-1.5 rounded border border-edge px-1.5 py-px text-[10.5px] font-semibold text-ink-2 hover:text-ink">
                Check
              </button>
            )}
          </span>
        )}
      </>
    )
    chart = (
      <ComposedChart data={flowRows} margin={margin}>
        <CartesianGrid stroke={HAIRLINE} vertical={false} />
        <YAxis width={leftW} tick={tick} tickLine={false} axisLine={false} tickCount={3} tickFormatter={(v: number) => flowMoney(v).replace('+', '')} />
        {rightSpacer}
        {xAxis}
        <ReferenceLine y={0} stroke={BASELINE} />
        <Line dataKey="fRetailRun" stroke={FLOW_RETAIL} strokeWidth={1.3} dot={false} connectNulls isAnimationActive={false} />
        <Line dataKey="fBigRun" stroke={FLOW_BIG} strokeWidth={1.7} dot={false} connectNulls isAnimationActive={false} />
      </ComposedChart>
    )
  } else if (kind === 'rs') {
    // Re-based at the first visible bar: 0% at the left edge, so the line reads
    // "how much better (or worse) than SPY since the start of what I see".
    const first = rows.find((x) => typeof x.rs === 'number')
    const base = first ? (first.rs as number) : null
    const rel = (x: PriceRow) => (base && typeof x.rs === 'number' ? ((x.rs as number) / base - 1) * 100 : null)
    const cur = r ? rel(r) : null
    header = (
      <>
        <span className="font-semibold text-ink-2">RS vs SPY</span>{' '}
        {base == null ? (
          <span className="text-ink-muted">loading SPY…</span>
        ) : (
          <>
            <span className="tabular-nums font-semibold" style={{ color: cur != null && cur >= 0 ? UP : DOWN }}>
              {cur != null ? `${cur >= 0 ? '+' : ''}${cur.toFixed(1)}%` : '—'}
            </span>{' '}
            <span className="text-ink-muted">vs the market since the left edge</span>
          </>
        )}
      </>
    )
    chart = (
      <ComposedChart data={rows} margin={margin}>
        <CartesianGrid stroke={HAIRLINE} vertical={false} />
        <YAxis width={leftW} tick={tick} tickLine={false} axisLine={false} tickCount={3} tickFormatter={(v: number) => `${Math.round(v)}%`} />
        {rightSpacer}
        {xAxis}
        <ReferenceLine y={0} stroke={BASELINE} />
        <Line dataKey={rel} stroke={RS_LINE} strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
      </ComposedChart>
    )
  } else if (kind === 'macd') {
    header = (
      <>
        <span className="font-semibold text-ink-2">MACD</span>{' '}
        <span className="text-ink-muted">({indParams('macd', cfg)})</span>{' '}
        <span className="tabular-nums" style={{ color: MACD_LINE }}>{num(r?.macdLine)}</span>{' '}
        <span className="tabular-nums" style={{ color: MACD_SIG }}>{num(r?.macdSignal)}</span>
      </>
    )
    chart = (
      <ComposedChart data={rows} margin={margin}>
        <CartesianGrid stroke={HAIRLINE} vertical={false} />
        <YAxis width={leftW} tick={tick} tickLine={false} axisLine={false} tickCount={3} />
        {rightSpacer}
        {xAxis}
        <ReferenceLine y={0} stroke={BASELINE} />
        <Bar dataKey="macdHist" isAnimationActive={false} maxBarSize={14}>
          {rows.map((row, i) => (
            <Cell key={i} fill={((row.macdHist as number | null) ?? 0) >= 0 ? UP : DOWN} fillOpacity={0.5} />
          ))}
        </Bar>
        <Line dataKey="macdLine" stroke={MACD_LINE} strokeWidth={1.2} dot={false} connectNulls isAnimationActive={false} />
        <Line dataKey="macdSignal" stroke={MACD_SIG} strokeWidth={1.2} dot={false} connectNulls isAnimationActive={false} />
      </ComposedChart>
    )
  } else if (kind === 'rsi') {
    header = (
      <>
        <span className="font-semibold text-ink-2">RSI</span>{' '}
        <span className="text-ink-muted">({indParams('rsi', cfg)})</span>{' '}
        <span className="tabular-nums" style={{ color: OSC }}>{num(r?.rsi, 1)}</span>
      </>
    )
    chart = (
      <ComposedChart data={rows} margin={margin}>
        <CartesianGrid stroke={HAIRLINE} vertical={false} />
        <YAxis width={leftW} tick={tick} tickLine={false} axisLine={false} domain={[0, 100]} ticks={[30, 50, 70]} />
        {rightSpacer}
        {xAxis}
        <ReferenceLine y={70} stroke={BASELINE} strokeDasharray="3 3" />
        <ReferenceLine y={30} stroke={BASELINE} strokeDasharray="3 3" />
        <Line dataKey="rsi" stroke={OSC} strokeWidth={1.4} dot={false} connectNulls isAnimationActive={false} />
      </ComposedChart>
    )
  } else {
    header = (
      <>
        <span className="font-semibold text-ink-2">Stoch</span>{' '}
        <span className="text-ink-muted">({indParams('stoch', cfg)})</span>{' '}
        <span className="tabular-nums" style={{ color: OSC }}>{num(r?.stochK, 1)}</span>{' '}
        <span className="tabular-nums" style={{ color: OSC_2 }}>{num(r?.stochD, 1)}</span>
      </>
    )
    chart = (
      <ComposedChart data={rows} margin={margin}>
        <CartesianGrid stroke={HAIRLINE} vertical={false} />
        <YAxis width={leftW} tick={tick} tickLine={false} axisLine={false} domain={[0, 100]} ticks={[20, 50, 80]} />
        {rightSpacer}
        {xAxis}
        <ReferenceLine y={80} stroke={BASELINE} strokeDasharray="3 3" />
        <ReferenceLine y={20} stroke={BASELINE} strokeDasharray="3 3" />
        <Line dataKey="stochK" stroke={OSC} strokeWidth={1.4} dot={false} connectNulls isAnimationActive={false} />
        <Line dataKey="stochD" stroke={OSC_2} strokeWidth={1.2} dot={false} connectNulls isAnimationActive={false} />
      </ComposedChart>
    )
  }

  return (
    <div className="relative w-full border-t border-hairline/60" style={{ height: showDates ? 116 : 96 }}>
      <div className="pointer-events-none absolute left-[60px] top-1 z-10 text-[10px]">{header}</div>
      <ResponsiveContainer debounce={80}>{chart}</ResponsiveContainer>
    </div>
  )
}

/** A single vertical crosshair line at the cursor's x, spanning the price chart
 *  AND every stacked sub-pane, so you can read the same bar across all of them. */
function VCrosshair({
  boxRef,
  geomRef,
}: {
  boxRef: React.RefObject<HTMLDivElement | null>
  geomRef: React.RefObject<ChartGeom>
}) {
  const [x, setX] = useState<number | null>(null)
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const move = (e: MouseEvent) => {
      const g = geomRef.current
      if (!g) return setX(null)
      const px = e.clientX - el.getBoundingClientRect().left
      if (px < g.left || px > g.right) return setX(null)
      setX(px)
    }
    const leave = () => setX(null)
    el.addEventListener('mousemove', move)
    el.addEventListener('mouseleave', leave)
    return () => {
      el.removeEventListener('mousemove', move)
      el.removeEventListener('mouseleave', leave)
    }
  }, [boxRef, geomRef])
  if (x == null) return null
  return (
    <div
      className="pointer-events-none absolute inset-y-0 z-20 border-l border-dashed border-ink-muted/50"
      style={{ left: x }}
    />
  )
}

/** Bollinger read-out overlaid on the price pane (its bands live on the price
 *  chart, so its values ride there too). Shows MID / UPPER / LOWER at the hovered
 *  bar — or the latest bar — in the band colours. */
function BollHeader({
  boxRef,
  geomRef,
  rows,
}: {
  boxRef: React.RefObject<HTMLDivElement | null>
  geomRef: React.RefObject<ChartGeom>
  rows: PriceRow[]
}) {
  const idx = useHoverIdx(boxRef, geomRef, rows)
  const r = rows.length ? rows[idx ?? rows.length - 1] : null
  const n = (v: unknown) =>
    typeof v === 'number' ? v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'
  return (
    <div className="pointer-events-none absolute left-[60px] top-1 z-10 text-[10px] tabular-nums">
      <span className="font-semibold text-ink-2">BOLL</span>{' '}
      <span style={{ color: BOLL_MID }}>MID: {n(r?.bbM)}</span>{' '}
      <span style={{ color: BOLL_UP }}>UPPER: {n(r?.bbU)}</span>{' '}
      <span style={{ color: BOLL_LOW }}>LOWER: {n(r?.bbL)}</span>
    </div>
  )
}

function ChartCard({
  title,
  titleExtra,
  loading,
  empty,
  emptyText = 'No data yet',
  legend,
  actions,
  stackHeader = false,
  tight = false,
  children,
  heightClass = 'h-64',
}: {
  title: string
  /** Sits inline after the title. For the fixed marks ("Buy fill" / "Sell fill")
   *  — they name what a dot IS, they aren't toggles, and reading them next to
   *  the ticker is more natural than hunting a row of interactive chips. */
  titleExtra?: React.ReactNode
  loading: boolean
  empty: boolean
  emptyText?: string
  legend?: React.ReactNode
  actions?: React.ReactNode // e.g. a date-range picker
  /** Put the controls on their OWN full-width row under the title (wrapping)
   *  instead of pinning them top-right beside it. For narrow containers (the
   *  Quick-view drawer) where a wide range/timeframe picker would otherwise
   *  overflow and clip off the right edge. */
  stackHeader?: boolean
  /** Compact card: 12px padding instead of 20px, so a drawer-width chart
   *  isn't giving 40px of a ~400px panel to the card's own inset. */
  tight?: boolean
  children: React.ReactNode
  heightClass?: string
}) {
  return (
    <div className={`rounded-xl border border-hairline bg-surface ${tight ? 'p-3' : 'p-5'}`}>
      {/* Two rows: title (left) + controls pinned to the TOP-RIGHT corner on top;
          the legend chips below on their own row, so toggling Line/Candles or an
          SMA can't move the controls. In stackHeader mode the controls drop to
          their own full-width row so a narrow card never clips them. */}
      <div className={`${tight ? 'mb-2' : 'mb-3'} space-y-2`}>
        {stackHeader ? (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="min-w-0 text-sm font-semibold text-ink-2">{title}</h3>
              {titleExtra}
            </div>
            {actions && (
              <div className="flex flex-wrap items-center gap-2">{actions}</div>
            )}
          </>
        ) : (
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="min-w-0 text-sm font-semibold text-ink-2">{title}</h3>
              {titleExtra}
            </div>
            {actions && (
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>
            )}
          </div>
        )}
        {legend && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{legend}</div>
        )}
      </div>
      {loading ? (
        <SkeletonBar className="h-56 w-full" />
      ) : empty ? (
        <p className="py-16 text-center text-sm text-ink-muted">{emptyText}</p>
      ) : (
        <div className={`${heightClass} w-full`}>{children}</div>
      )}
    </div>
  )
}

/** YTD / All / one chip per earlier year — the time-range picker shared by the
 *  Account page's Growth and Monthly P&L panels. */
function YearRangeChips({ years, value, onChange }: { years: string[]; value: string; onChange: (v: string) => void }) {
  const thisYear = String(new Date().getFullYear())
  const chip = (on: boolean) =>
    `cursor-pointer rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold transition ${
      on ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'
    }`
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Time range">
      {['ytd', 'all', ...years.filter((y) => y !== thisYear)].map((r) => (
        <button key={r} type="button" onClick={() => onChange(r)} className={chip(value === r)} aria-pressed={value === r}>
          {r === 'ytd' ? 'YTD' : r === 'all' ? 'All' : r}
        </button>
      ))}
    </div>
  )
}

/** Does a YYYY-MM[-DD] date fall in the picked range? */
function inYearRange(date: string, range: string): boolean {
  if (range === 'all') return true
  return date.startsWith(range === 'ytd' ? String(new Date().getFullYear()) : range)
}

type LabelBox = { x0: number; x1: number; y0: number; y1: number }
type VB = { x?: number; y?: number; width?: number; height?: number }

/** A % value just above a chart point (SVG text with a halo in the card
 *  colour, so a line passing behind never makes it unreadable). `avoid` is a
 *  box already drawn (the other label): if this one would overlap it, it goes
 *  below its point instead. `end` right-aligns it to the point (the last
 *  point sits on the plot's right edge, where centred text would spill). */
function PointLabel({ vb, text, end = false, avoid, onBox }: { vb?: VB; text: string; end?: boolean; avoid?: LabelBox | null; onBox?: (b: LabelBox) => void }) {
  if (!vb || vb.x == null || vb.y == null) return null
  const cx = vb.x + (vb.width ?? 0) / 2
  const cy = vb.y + (vb.height ?? 0) / 2
  const w = text.length * 6.6
  const x0 = end ? cx + 4 - w : cx - w / 2
  const box = (top: number): LabelBox => ({ x0, x1: x0 + w, y0: top, y1: top + 13 })
  let b = box(cy - 22)
  const hit = (q: LabelBox) => !!avoid && q.x0 < avoid.x1 + 4 && q.x1 > avoid.x0 - 4 && q.y0 < avoid.y1 + 2 && q.y1 > avoid.y0 - 2
  if (hit(b)) b = box(cy + 9)
  onBox?.(b)
  return (
    <text
      x={end ? cx + 4 : cx}
      y={b.y0 + 10.5}
      textAnchor={end ? 'end' : 'middle'}
      fontSize={11.5}
      fontWeight={700}
      fill="#ffffff"
      stroke={SURFACE}
      strokeWidth={4}
      strokeLinejoin="round"
      paintOrder="stroke"
      pointerEvents="none"
      style={{ fontVariantNumeric: 'tabular-nums' }}
    >
      {text}
    </text>
  )
}

/** How the account's % return is measured — moomoo's three yield methods. */
export type YieldMethod = 'twr' | 'mwr' | 'simple'
const YIELD_METHODS: { id: YieldMethod; label: string }[] = [
  { id: 'twr', label: 'Time-Weighted' },
  { id: 'mwr', label: 'Money-Weighted' },
  { id: 'simple', label: 'Simple' },
]
const YIELD_HELP = (
  <div className="space-y-1.5">
    <p>Three ways to turn your profit into a %. They only differ when you add or withdraw money.</p>
    <p>
      <b>Time-Weighted:</b> how good your trading was. Each day's gain is a % of what was in the account that day, and the
      days are chained, so when you deposited doesn't matter. The fair match for the S&amp;P line.
    </p>
    <p>
      <b>Money-Weighted:</b> how your money actually did. Profit ÷ your money, where each deposit counts for the share of the
      period it was in the account (a deposit last week barely counts).
    </p>
    <p>
      <b>Simple:</b> profit ÷ (money at the start + half of what you added). A rough shortcut: it treats every deposit as if
      it arrived mid-period, so with many deposits it reads too high.
    </p>
    <p>
      Worked example in Learn:{' '}
      <TermLink term="time-weighted-return">Time-Weighted</TermLink> ·{' '}
      <TermLink term="money-weighted-return">Money-Weighted</TermLink> ·{' '}
      <TermLink term="simple-return">Simple</TermLink>
    </p>
  </div>
)

const DAY_MS = 86_400_000
const dayNo = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS)

/** The account's % return from the window's start to each point, by
 *  `method` — the same three formulas moomoo's P/L Trend offers. `dep` is the
 *  net deposits as of the day (the curve's `base`), `total` the cumulative P&L;
 *  the account's value is dep + total. The window starts from the state at
 *  the end of the point BEFORE it (or an empty account, for the very first
 *  point when deposits are recorded). */
function periodYield(
  pts: PnlCurvePoint[],
  i0: number,
  method: YieldMethod,
  ledger: boolean,
): (number | null)[] {
  const dep = (p: PnlCurvePoint) => p.base ?? 0
  const prev =
    i0 > 0
      ? { dep: dep(pts[i0 - 1]), total: pts[i0 - 1].total, day: dayNo(pts[i0 - 1].date) }
      : { dep: ledger ? 0 : dep(pts[0]), total: 0, day: dayNo(pts[0].date) - 1 }
  const a0 = prev.dep + prev.total
  const out: (number | null)[] = []
  const flows: { day: number; amt: number }[] = [] // inflows inside the window
  let g = 1
  let lastDep = prev.dep
  let lastTotal = prev.total
  for (let j = i0; j < pts.length; j++) {
    const p = pts[j]
    const inflow = dep(p) - lastDep
    const day = dayNo(p.date)
    if (inflow !== 0) flows.push({ day, amt: inflow })
    const pl = p.total - prev.total
    let pct: number | null = null
    if (method === 'twr') {
      const denom = lastDep + lastTotal + inflow / 2
      if (denom > 0) g *= 1 + (p.total - lastTotal) / denom
      pct = (g - 1) * 100
    } else if (method === 'simple') {
      const b = a0 + (dep(p) - prev.dep) / 2
      pct = b > 0 ? (pl / b) * 100 : null
    } else {
      const span = Math.max(1, day - prev.day)
      let b = a0
      for (const f of flows) b += (f.amt * (day - f.day)) / span
      // a deposit on the window's last day weighs ~0: fall back to half of it
      if (b <= 0) b = a0 + (dep(p) - prev.dep) / 2
      pct = b > 0 ? (pl / b) * 100 : null
    }
    out.push(pct == null ? null : Math.round(pct * 100) / 100)
    lastDep = dep(p)
    lastTotal = p.total
  }
  return out
}

/** Account growth % vs the benchmark's % change — moomoo's yield comparison
 *  (Time-Weighted / Money-Weighted / Simple), one % axis. */
export function PnlBenchmarkOverlay({
  curve,
  candles,
  loading,
}: {
  curve: PnlCurvePoint[] | null
  candles: CandlePoint[] | null
  loading: boolean
}) {
  const [showMe, setShowMe] = useState(true)
  const [showSpy, setShowSpy] = useState(true)
  const [range, setRange] = useLocalState<string>('account.growth.range', 'ytd')
  const [method, setMethod] = useLocalState<YieldMethod>('account.growth.method', 'twr')
  const hasYield = (curve ?? []).some((p) => p.yield_pct != null)
  const closes = useMemo(() => (candles ?? []).filter((c) => c.close != null), [candles])
  const years = useMemo(() => {
    const cv = curve ?? []
    return [...new Set(cv.map((p) => p.date.slice(0, 4)))].sort().reverse()
  }, [curve])
  // Both lines start at 0 on the range's first day: the S&P re-based to that
  // close, the account measured from its state the day before.
  const data = useMemo(() => {
    const cv = curve ?? []
    if (cv.length === 0 || closes.length === 0) return []
    const i0 = cv.findIndex((p) => inYearRange(p.date, range))
    if (i0 < 0) return []
    const ledger = new Set(cv.map((p) => p.base)).size > 1
    const ys = periodYield(cv, i0, method, ledger)
    const window = closes.filter((c) => c.time >= cv[i0].date && inYearRange(c.time, range))
    if (window.length === 0) return []
    const base = window[0].close as number
    let i = i0
    let me: number | null = null
    return window.map((c) => {
      while (i < cv.length && cv[i].date <= c.time) {
        me = ys[i - i0]
        i += 1
      }
      return {
        date: c.time,
        me,
        spy: Math.round((((c.close as number) / base - 1) * 100) * 100) / 100,
      }
    })
  }, [curve, closes, range, method])


  // Today (the last point) and the peak of the account line in the range —
  // marked on the chart and named in the header.
  const marks = useMemo(() => {
    const pts = data.filter((d) => d.me != null) as { date: string; me: number; spy: number }[]
    if (pts.length === 0) return null
    const today = pts[pts.length - 1]
    const peak = pts.reduce((a, b) => (b.me > a.me ? b : a), pts[0])
    return { today, peak, off: Math.round((today.me - peak.me) * 100) / 100 }
  }, [data])
  const pctTxt = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`
  const peakBox = useRef<LabelBox | null>(null)

  return (
    <ChartCard
      title="Account Growth % vs S&P 500"
      stackHeader
      actions={
        years.length > 0 && hasYield ? (
          <>
            <YearRangeChips years={years} value={range} onChange={setRange} />
            <span className="inline-flex items-center gap-1">
              <span className="inline-flex rounded-full border border-hairline p-0.5" role="group" aria-label="Return method">
                {YIELD_METHODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMethod(m.id)}
                    aria-pressed={method === m.id}
                    className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold transition ${
                      method === m.id ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </span>
              <InfoTip content={YIELD_HELP} maxWidth="20rem" align="end" interactive />
            </span>
          </>
        ) : undefined
      }
      loading={loading}
      empty={data.length === 0 || !hasYield}
      emptyText={
        hasYield
          ? 'No trade / candle data yet'
          : 'Set BASE_CAPITAL_REAL / BASE_CAPITAL_PAPER (your net deposits, USD) in backend\\.env to plot your account growth %'
      }
      legend={
        <>
          <LegendChip
            color={SERIES}
            label="My Account %"
            off={!showMe}
            onClick={() => setShowMe((v) => !v)}
          />
          <LegendChip
            color={SERIES_2}
            label="S&P 500 %"
            off={!showSpy}
            onClick={() => setShowSpy((v) => !v)}
          />
          {marks && (
            <span className="ml-auto flex flex-wrap gap-x-3 text-[11.5px] tabular-nums text-ink-muted">
              <span>
                Today <b className={marks.today.me >= 0 ? 'text-up' : 'text-down'}>{pctTxt(marks.today.me)}</b>
              </span>
              <span title={`Peak on ${marks.peak.date}`}>
                Peak <b className="text-ink-2">{pctTxt(marks.peak.me)}</b>
                {marks.off < 0 && <span> · {marks.off.toFixed(1)} pts off</span>}
              </span>
            </span>
          )}
        </>
      }
    >
      <CrosshairBox fmt={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`} axisSide="left">
        {(geomRef) => (
      <ResponsiveContainer debounce={80}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={HAIRLINE} vertical={false} />
          <XAxis
            dataKey="date"
            tick={axisTick}
            tickLine={false}
            axisLine={{ stroke: BASELINE }}
            tickFormatter={fmtDateTick}
            minTickGap={48}
          />
          <YAxis
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={48}
            tickFormatter={(v: number) => `${v}%`}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            itemStyle={tooltipItemStyle}
            labelStyle={tooltipLabelStyle}
            formatter={(v, name) => [
              `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(2)}%`,
              name,
            ]}
          />
          <ReferenceLine y={0} stroke={BASELINE} />
          <Line
            type="monotone"
            dataKey="me"
            name="My account %"
            stroke={SERIES}
            strokeWidth={2}
            strokeLinecap="round"
            dot={false}
            connectNulls
            hide={!showMe}
          />
          <Line
            type="monotone"
            dataKey="spy"
            name="S&P 500 %"
            stroke={SERIES_2}
            strokeWidth={2}
            strokeLinecap="round"
            dot={false}
            hide={!showSpy}
          />
          {/* The peak and the latest point, each with its % just above it
              (the peak drawn first so the latest label can step around it). */}
          {showMe && marks && marks.peak.date !== marks.today.date && (
            <ReferenceDot
              x={marks.peak.date}
              y={marks.peak.me}
              r={4}
              fill={SURFACE}
              stroke={SERIES}
              strokeWidth={2}
              ifOverflow="extendDomain"
              label={(p: { viewBox?: VB }) => (
                <PointLabel vb={p.viewBox} text={pctTxt(marks.peak.me)} onBox={(bx) => (peakBox.current = bx)} />
              )}
            />
          )}
          {showMe && marks && (
            <ReferenceDot
              x={marks.today.date}
              y={marks.today.me}
              r={4.5}
              fill={SERIES}
              stroke={SURFACE}
              strokeWidth={2}
              ifOverflow="extendDomain"
              label={(p: { viewBox?: VB }) => (
                <PointLabel
                  vb={p.viewBox}
                  text={pctTxt(marks.today.me)}
                  end
                  avoid={marks.peak.date !== marks.today.date ? peakBox.current : null}
                />
              )}
            />
          )}
          {crosshairCapture(geomRef)}
        </LineChart>
      </ResponsiveContainer>
        )}
      </CrosshairBox>
    </ChartCard>
  )
}

type MonthlyMode = 'realized' | 'unrealized' | 'total'
const MONTHLY_MODES: { key: MonthlyMode; label: string; tip: string }[] = [
  { key: 'realized', label: 'Realized', tip: 'Profit / loss locked in by trades closed that month (FIFO).' },
  {
    key: 'unrealized',
    label: 'Unrealized',
    tip: 'How much the positions you held gained or lost that month (valued at each month-end close).',
  },
  { key: 'total', label: 'Total', tip: 'Realized + unrealized: the change in total P&L over the month.' },
]

/** Monthly P&L bars: realized (closed trades), unrealized (the month's change
 *  in open-position value) or both, over YTD / All / one year. Realized comes
 *  straight from the FIFO trades; unrealized and total are month-over-month
 *  changes of the daily P&L curve (the Growth chart's own data), so the three
 *  views always agree with the curve above. */
export function MonthlyPnl({
  trades,
  curve,
  loading,
}: {
  trades: ClosedTrade[] | null
  curve: PnlCurvePoint[] | null
  loading: boolean
}) {
  const [mode, setMode] = useLocalState<MonthlyMode>('account.monthly.mode', 'realized')
  const [range, setRange] = useLocalState<string>('account.monthly.range', 'ytd')
  const [hot, setHot] = useState<number | null>(null) // hovered month: the rest dim

  // every month with its three numbers (unfiltered, so a range's first month
  // still measures against the month before it)
  const months = useMemo(() => {
    const realized = new Map<string, number>()
    for (const t of trades ?? []) {
      if (!t.exit_time) continue
      const m = t.exit_time.slice(0, 7)
      realized.set(m, (realized.get(m) ?? 0) + t.pnl)
    }
    // the curve's last point in each month
    const endUnreal = new Map<string, number>()
    for (const p of curve ?? []) endUnreal.set(p.date.slice(0, 7), p.unrealized)
    const keys = [...new Set([...realized.keys(), ...endUnreal.keys()])].sort()
    let prevUnreal = 0
    let lastKnown = 0
    return keys.map((m) => {
      const u = endUnreal.get(m)
      if (u !== undefined) lastKnown = u
      const unrealized = (u ?? lastKnown) - prevUnreal
      prevUnreal = u ?? lastKnown
      const r = realized.get(m) ?? 0
      const round = (v: number) => Math.round(v * 100) / 100
      return { month: m, realized: round(r), unrealized: round(unrealized), total: round(r + unrealized) }
    })
  }, [trades, curve])

  const years = useMemo(() => [...new Set(months.map((m) => m.month.slice(0, 4)))].sort().reverse(), [months])
  const thisYear = String(new Date().getFullYear())
  const data = useMemo(() => {
    return months.filter((m) => inYearRange(m.month, range)).map((m) => ({ month: m.month, pnl: m[mode] }))
  }, [months, range, mode])
  const sum = data.reduce((a, d) => a + d.pnl, 0)
  const needsCurve = mode !== 'realized' && !curve?.length
  const label = MONTHLY_MODES.find((m) => m.key === mode)!.label

  const chip = (on: boolean) =>
    `cursor-pointer rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold transition ${
      on ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'
    }`
  const rangeLabel = range === 'all' ? 'All time' : range === 'ytd' ? `YTD ${thisYear}` : range

  return (
    <ChartCard
      title="Monthly P&L (USD)"
      titleExtra={
        data.length > 0 && !needsCurve ? (
          <span className="text-[12px] text-ink-muted">
            {rangeLabel} {label.toLowerCase()}{' '}
            <span className={`font-semibold tabular-nums ${sum >= 0 ? 'text-up' : 'text-down'}`}>
              {sum >= 0 ? '+' : ''}
              {money(sum)}
            </span>
          </span>
        ) : undefined
      }
      stackHeader
      actions={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex gap-1" role="group" aria-label="What to show">
            {MONTHLY_MODES.map((m) => (
              <button key={m.key} type="button" title={m.tip} onClick={() => setMode(m.key)} className={chip(mode === m.key)} aria-pressed={mode === m.key}>
                {m.label}
              </button>
            ))}
          </div>
          <YearRangeChips years={years} value={range} onChange={setRange} />
        </div>
      }
      loading={loading || (mode !== 'realized' && curve === null)}
      empty={data.length === 0 || needsCurve}
      emptyText={needsCurve ? 'The P&L curve is not available yet' : range === 'all' ? 'No P&L yet' : `No P&L in ${rangeLabel}`}
    >
      <CrosshairBox fmt={compact} axisSide="left">
        {(geomRef) => (
      <ResponsiveContainer debounce={80}>
        <BarChart
          data={data}
          margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
          barCategoryGap="28%"
          onMouseMove={(st) => setHot(typeof st?.activeTooltipIndex === 'number' ? st.activeTooltipIndex : null)}
          onMouseLeave={() => setHot(null)}
        >
          {/* gradient pills: full colour at the bar's far end, fading toward 0 */}
          <defs>
            <linearGradient id="mpnl-up" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={UP} stopOpacity={1} />
              <stop offset="100%" stopColor={UP} stopOpacity={0.45} />
            </linearGradient>
            <linearGradient id="mpnl-down" x1="0" x2="0" y1="1" y2="0">
              <stop offset="0%" stopColor={DOWN} stopOpacity={1} />
              <stop offset="100%" stopColor={DOWN} stopOpacity={0.45} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={HAIRLINE} vertical={false} />
          <XAxis
            dataKey="month"
            tick={axisTick}
            tickLine={false}
            axisLine={{ stroke: BASELINE }}
            tickFormatter={fmtMonth}
          />
          <YAxis
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={52}
            tickFormatter={compact}
          />
          <Tooltip
            cursor={false}
            contentStyle={tooltipStyle}
            itemStyle={tooltipItemStyle}
            labelStyle={tooltipLabelStyle}
            labelFormatter={(l) => fmtMonth(String(l))}
            formatter={(v) => [money(Number(v)), `${label} P&L`]}
          />
          <ReferenceLine y={0} stroke={BASELINE} />
          <Bar
            dataKey="pnl"
            maxBarSize={40}
            radius={5}
            animationDuration={500}
          >
            {data.map((d, i) => (
              <Cell
                key={d.month}
                fill={d.pnl >= 0 ? 'url(#mpnl-up)' : 'url(#mpnl-down)'}
                fillOpacity={hot == null || hot === i ? 1 : 0.4}
                style={{ transition: 'fill-opacity 150ms' }}
              />
            ))}
          </Bar>
          {crosshairCapture(geomRef)}
        </BarChart>
      </ResponsiveContainer>
        )}
      </CrosshairBox>
    </ChartCard>
  )
}

export interface AlertLevel {
  value: number
  kind: 'up' | 'down' // trigger direction: price rises above / falls below
}

/** Recent closes with the user's alert prices drawn as dashed levels. */
export function AlertLevelsChart({
  candles,
  levels,
  loading,
  className = 'h-44',
}: {
  candles: CandlePoint[] | null
  levels: AlertLevel[]
  loading: boolean
  /** its height (default h-44); a panel passes flex-1 + a min-h to fill */
  className?: string
}) {
  const data = useMemo(
    () =>
      (candles ?? [])
        .filter((c) => c.close != null)
        .map((c) => ({ date: c.time, close: c.close as number })),
    [candles],
  )
  const values = levels.map((l) => l.value)
  // Nice round ticks fitted to everything on screen (closes + the alert levels),
  // matching the domain's 0.99/1.01 padding below.
  const yAxis = (() => {
    const all = [...data.map((d) => d.close), ...values]
    if (all.length === 0) return priceAxis(NaN, NaN)
    return priceAxis(Math.min(...all) * 0.99, Math.max(...all) * 1.01, 6)
  })()
  return (
    <div className={`w-full ${className}`}>
      {loading ? (
        <SkeletonBar className="h-full w-full" />
      ) : data.length === 0 ? (
        <p className="py-14 text-center text-sm text-ink-muted">No candle data yet</p>
      ) : (
        <CrosshairBox fmt={compact} axisSide="left">
          {(geomRef) => (
        <ResponsiveContainer debounce={80}>
          <LineChart data={data} margin={{ top: 8, right: 48, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={HAIRLINE} vertical={false} />
            <XAxis
              dataKey="date"
              tick={axisTickTight}
              height={22}
              tickLine={false}
              axisLine={{ stroke: BASELINE }}
              tickFormatter={data.length <= 130 ? fmtDayTick : fmtDateTick}
              minTickGap={48}
            />
            {/* A card-sized chart: the compact axis, sized to its labels. */}
            <YAxis
              tick={axisTickTight}
              tickLine={false}
              axisLine={false}
              width={fitAxisWidth(yAxis.ticks, yAxis.fmt, axisTickTight.fontSize)}
              domain={[
                (dataMin: number) =>
                  Math.floor(Math.min(dataMin, ...values) * 0.99),
                (dataMax: number) =>
                  Math.ceil(Math.max(dataMax, ...values) * 1.01),
              ]}
              ticks={yAxis.ticks}
              tickFormatter={yAxis.fmt}
            />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              formatter={(v) => [money(Number(v)), 'Close']}
            />
            {levels.map((l, i) => (
              <ReferenceLine
                key={`${l.value}-${i}`}
                y={l.value}
                stroke={l.kind === 'up' ? UP : DOWN}
                strokeDasharray="5 4"
                label={{
                  value: money(l.value),
                  position: 'right',
                  fill: l.kind === 'up' ? UP : DOWN,
                  fontSize: 10,
                  fontWeight: 600,
                }}
              />
            ))}
            <Line
              type="monotone"
              dataKey="close"
              name="Close"
              stroke={SERIES}
              strokeWidth={2}
              strokeLinecap="round"
              dot={false}
            />
            {crosshairCapture(geomRef)}
          </LineChart>
        </ResponsiveContainer>
          )}
        </CrosshairBox>
      )}
    </div>
  )
}

/** Share count for a fill: whole shares plain, fractional to 4 places. */
const fmtQty = (q: number) => `${q.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${q === 1 ? 'share' : 'shares'}`

/** The bar a fill belongs to. Intraday bars are keyed by their END time
 *  ("09:45:00" is 09:30-09:45), so a timed fill ("2026-10-21 11:57:50", New
 *  York) sits on the first bar of that day at or after it; a daily / weekly
 *  chart reads the date. Undefined when no bar holds it. */
export function fillBarKey(keys: string[], date: string, intraday: boolean): string | undefined {
  if (keys.includes(date)) return date
  if (intraday) {
    if (date.length <= 10) return undefined // a date-only fill can't be placed on an intraday bar
    const day = date.slice(0, 10)
    return keys.find((k) => k.slice(0, 10) === day && k >= date)
  }
  const d = date.slice(0, 10)
  return keys.includes(d) ? d : undefined
}

/** Stock Activity → chart: draw this level on `code`'s stock chart. */
export const CHART_FOCUS_EVENT = 'chart-focus-level'
export interface ChartFocusLevel {
  code: string
  price: number
  label: string
  /** when it happened (UTC ISO) — marks that bar */
  at?: string | null
}

export interface FillMarker {
  date: string // 'YYYY-MM-DD', or a full New York time 'YYYY-MM-DD HH:MM:SS' (placed on its intraday bar)
  price: number
  side: 'BUY' | 'SELL'
  /** Shares filled — shown in the tooltip ("Buy 3 @ 426.96"). */
  qty?: number
  /** Shares, for linking buys to the sell that closed them only — never shown
   *  (a Real-account chart keeps share counts off the tooltip). */
  pairQty?: number
  /** Overrides the default "Buy fill / Sell fill" tooltip line — the backtest
   *  uses it to say which leg this is and why the trade closed. */
  label?: string
}

/** A straight line drawn between two bars — the backtest's entry→exit leg, so
 *  you can see the trade the markers belong to at a glance. */
export interface TradeSegment {
  x1: string
  y1: number
  x2: string
  y2: number
  color: string
}

/** The stop / target plan of ONE selected trade, drawn as shaded zones + level
 *  lines so you can see where the trade could have gone right or wrong. When the
 *  stop moved (breakeven or a trailing stop), both the original stop and the
 *  final trailed stop are shown, plus the peak and the % it gave back. */
export interface TradeLevels {
  x1: string // entry bar
  x2: string // exit bar
  entry: number
  stop: number // initial protective stop
  target: number
  exitStop: number // where the stop stood at exit (== stop unless BE/trail moved it)
  peak: number // best price reached (MFE)
  giveback: number | null // TRAIL only: % handed back from the peak
}

/** A non-editable measure box drawn as an annotation (see `staticMeasures`). */
export type StaticMeasure = Measure & { label?: string; color?: string }

interface PriceRow {
  date: string
  o: number
  h: number
  l: number
  close: number
  hl: [number, number]
  v?: number // volume
  buy?: number
  sell?: number
  buyQty?: number
  sellQty?: number
  buyLabel?: string
  sellLabel?: string
  // Both MA families (sma20…sma200, ema18…ema200) plus indicator series
  // (bbU/bbM/bbL, macdLine/macdSignal/macdHist, rsi, stochK/stochD) attach here.
  [ma: string]: unknown
}

/** Custom candlestick body+wick for the [low, high] range bar. */
/** Every candle of the window as four SVG paths (up / down × wick / body),
 *  drawn straight from the chart's own scales. It was one Recharts <Bar shape>
 *  per candle — two elements plus a wrapper each, all re-created on every
 *  pan / zoom frame — which cost ~450 ms a frame on the All range. Bars with
 *  no price (the reserved future bars) are skipped. */
/** The plot rectangle as a clipPath. The hand-drawn layers (candles, the fast
 *  moving averages, signal marks) paint wherever their scale says; once the
 *  user sets the price scale by hand, data runs past the top / bottom and must
 *  stop at the plot edge instead of painting over the axis. */
const PRICE_CLIP = 'price-plot-clip'
function PlotClip() {
  const p = usePlotArea()
  if (!p) return null
  return (
    <defs>
      <clipPath id={PRICE_CLIP}>
        <rect x={p.x} y={p.y} width={p.width} height={p.height} />
      </clipPath>
    </defs>
  )
}

/** The moving averages as raw SVG paths, one per line — what the chart draws
 *  WHILE you zoom or pan. A Recharts <Line> per average costs ~2-3x the frame
 *  time (measured 2026-10-14: p90 25-38 ms vs 11 ms with 11 averages on), so
 *  during motion they're drawn this cheap way instead of vanishing, and the
 *  real <Line>s (tooltip values, monotone curve) come back when you let go. */
function MaFastLayer({
  rows,
  defs,
}: {
  rows: Record<string, unknown>[]
  defs: { key: string; color: string; dashed: boolean }[]
}) {
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()
  const paths = useMemo(() => {
    if (!xScale || !yScale) return []
    const f = (v: number) => Math.round(v * 10) / 10
    return defs.map((d) => {
      let path = ''
      let pen = false
      for (const r of rows) {
        const v = r[d.key]
        if (typeof v !== 'number' || !Number.isFinite(v)) continue // connectNulls
        const x = xScale(r.date, { position: 'middle' })
        const y = yScale(v)
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue
        path += `${pen ? 'L' : 'M'}${f(x)} ${f(y)}`
        pen = true
      }
      return { ...d, path }
    })
  }, [xScale, yScale, rows, defs])
  return (
    <g pointerEvents="none" clipPath={`url(#${PRICE_CLIP})`}>
      {paths.map((p) =>
        p.path ? <path key={p.key} d={p.path} fill="none" stroke={p.color} strokeWidth={1.2} strokeDasharray={p.dashed ? EMA_DASH : undefined} /> : null,
      )}
    </g>
  )
}

export function CandleLayer({
  rows,
}: {
  rows: { date: string; o: number | null; h: number | null; l: number | null; close: number | null }[]
}) {
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()
  const xDomain = useXAxisDomain()
  // Memoised on the scales + rows: a hover re-renders the chart's children, and
  // rebuilding every path string per mouse move undid much of the saving.
  const parts = useMemo(() => {
    const out = { upW: '', upB: '', dnW: '', dnB: '' }
    if (!xScale || !yScale || !Array.isArray(xDomain) || rows.length === 0) return out
    const mid = (d: unknown) => {
      const v = xScale(d, { position: 'middle' })
      return typeof v === 'number' ? v : NaN
    }
    const step = xDomain.length > 1 ? Math.abs(mid(xDomain[1]) - mid(xDomain[0])) : 14
    const bodyW = Math.max(2, Math.min(14, step * 0.8) * 0.6)
    const f = (v: number) => Math.round(v * 10) / 10
    const upW: string[] = []
    const upB: string[] = []
    const dnW: string[] = []
    const dnB: string[] = []
    for (const r of rows) {
      const { o, h, l, close } = r
      if (h == null || l == null || o == null || close == null) continue
      const cx = mid(r.date)
      const yh = yScale(h)
      const yl = yScale(l)
      const yo = yScale(o)
      const yc = yScale(close)
      if (![cx, yh, yl, yo, yc].every((v) => typeof v === 'number' && Number.isFinite(v))) continue
      const up = close >= o
      const top = Math.min(yo as number, yc as number)
      const bh = Math.max(1, Math.abs((yo as number) - (yc as number)))
      ;(up ? upW : dnW).push(`M${f(cx)} ${f(yh as number)}V${f(yl as number)}`)
      ;(up ? upB : dnB).push(`M${f(cx - bodyW / 2)} ${f(top)}h${f(bodyW)}v${f(bh)}h${f(-bodyW)}z`)
    }
    return { upW: upW.join(''), upB: upB.join(''), dnW: dnW.join(''), dnB: dnB.join('') }
  }, [xScale, yScale, xDomain, rows])
  if (!parts.upW && !parts.dnW) return null
  return (
    <g className="candles" pointerEvents="none" clipPath={`url(#${PRICE_CLIP})`}>
      <path d={parts.upW} stroke={UP} strokeWidth={1} fill="none" />
      <path d={parts.dnW} stroke={DOWN} strokeWidth={1} fill="none" />
      <path d={parts.upB} fill={UP} />
      <path d={parts.dnB} fill={DOWN} />
    </g>
  )
}

/** The buy / sell fill markers as plain SVG off the chart's own scales -
 *  ONLY for the bars that have a fill. They used to be two invisible Recharts
 *  Lines with a custom dot, which wraps EVERY bar in its own <g> (≈2,500
 *  empty groups on a 5-year daily chart), rebuilt and laid out on each pan
 *  frame - the main cost of dragging a long chart. Same look and click. */
function FillLayer({
  rows,
  onSelect,
}: {
  rows: { date: string; buy?: number | null; sell?: number | null }[]
  onSelect?: (date: string) => void
}) {
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()
  const fills = useMemo(() => {
    const out: { date: string; price: number; side: 'buy' | 'sell' }[] = []
    for (const r of rows) {
      if (r.buy != null) out.push({ date: r.date, price: r.buy, side: 'buy' })
      if (r.sell != null) out.push({ date: r.date, price: r.sell, side: 'sell' })
    }
    return out
  }, [rows])
  if (!xScale || !yScale || fills.length === 0) return null
  return (
    <g className="chart-fills">
      {fills.map((f) => {
        const cx = xScale(f.date, { position: 'middle' })
        const cy = yScale(f.price)
        if (typeof cx !== 'number' || typeof cy !== 'number' || !Number.isFinite(cx) || !Number.isFinite(cy)) return null
        const color = f.side === 'buy' ? UP : DOWN
        const key = `${f.side}-${f.date}`
        if (onSelect)
          return (
            <g
              key={key}
              style={{ cursor: 'pointer' }}
              pointerEvents="all"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onSelect(f.date)
              }}
            >
              {/* invisible, larger hit target so the small marker is easy to click */}
              <circle cx={cx} cy={cy} r={10} fill="transparent" />
              <circle cx={cx} cy={cy} r={4} fill={color} stroke={SURFACE} strokeWidth={2} />
            </g>
          )
        return (
          <g key={key} pointerEvents="none">
            {/* soft glow so the mark pops off busy candles */}
            <circle cx={cx} cy={cy} r={9} fill={color} opacity={0.2} />
            <circle cx={cx} cy={cy} r={4.5} fill={color} stroke={SURFACE} strokeWidth={2} />
          </g>
        )
      })}
    </g>
  )
}

/** A line a level chip is still saving, drawn as a normal line meanwhile
 *  (negative id: never sent to the API; replaced by the saved one). */
let draftSeq = 0
const draftLine = (d: LineDraft): ChartDrawing =>
  ({
    id: -1 - draftSeq++,
    code: d.code,
    kind: 'hline',
    price: d.price,
    price2: null,
    date1: null,
    date2: null,
    color: d.color,
    style: d.style,
    label: d.label,
    origin: d.origin ?? null,
    stale: null,
  }) as unknown as ChartDrawing

/** One marker under (or over) a bar — a strategy signal or a candle pattern. */
type ChartMark = {
  key: string
  date: string
  price: number // the bar's low (below) or high (above)
  side: 'below' | 'above'
  color: string
  text: string
  shape: 'tri' | 'dot'
  stack: number // 0 = nearest the bar; a second mark on the same bar sits further out
  faded: boolean
  title: string
  onClick?: () => void
}

/** Every visible marker as plain SVG off the chart's own scales (the same
 *  approach as CandleLayer), so they track zoom and pan exactly. A signal is
 *  an arrow + its short name; a candle pattern a small dot. Hover shows the
 *  detail; a signal marker is clickable (draws its entry / stop / target). */
function MarkLayer({ marks }: { marks: ChartMark[] }) {
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()
  if (!xScale || !yScale || marks.length === 0) return null
  return (
    <g className="chart-marks" clipPath={`url(#${PRICE_CLIP})`}>
      {marks.map((m) => {
        const cx = xScale(m.date, { position: 'middle' })
        const y0 = yScale(m.price)
        if (typeof cx !== 'number' || typeof y0 !== 'number' || !Number.isFinite(cx) || !Number.isFinite(y0)) return null
        const dir = m.side === 'below' ? 1 : -1
        const gap = 7 + m.stack * 17
        const y = y0 + dir * gap
        const op = m.faded ? 0.45 : 1
        return (
          <g
            key={m.key}
            opacity={op}
            onClick={m.onClick}
            onMouseDown={(e) => m.onClick && e.stopPropagation()}
            style={{ cursor: m.onClick ? 'pointer' : 'default' }}
            pointerEvents="all"
          >
            <title>{m.title}</title>
            {m.shape === 'tri' ? (
              <>
                <path
                  d={dir === 1 ? `M${cx} ${y}l-5 8h10z` : `M${cx} ${y}l-5 -8h10z`}
                  fill={m.color}
                  stroke={SURFACE}
                  strokeWidth={1}
                />
                <text
                  x={cx}
                  y={dir === 1 ? y + 17 : y - 11}
                  textAnchor="middle"
                  fontSize={9}
                  fontWeight={800}
                  fill={m.color}
                  stroke={SURFACE}
                  strokeWidth={3}
                  paintOrder="stroke"
                >
                  {m.text}
                </text>
              </>
            ) : (
              <circle cx={cx} cy={y + dir * 2} r={3.2} fill={m.color} stroke={SURFACE} strokeWidth={1} />
            )}
          </g>
        )
      })}
    </g>
  )
}


/** A level label rendered as a solid chip pinned to the LEFT price axis — a
 *  trade's stop / target / trailing prices read like a price tag on the scale
 *  instead of floating over the candles. Recharts passes `viewBox` (the line's
 *  {x,y}); we anchor the chip to the chart's left edge at the line's height so
 *  it never eats plot width, and its opaque fill keeps it legible over whatever
 *  candle or tick sits behind it (this label is drawn after the price series,
 *  so it wins). A colour-matched border and text carry the meaning.
 *
 *  When two levels sit at nearly the same price their chips overlap and the one
 *  drawn last hides the other. SVG has no z-index, so hovering a chip (or its
 *  line) hoists that whole reference-line group to the end of its parent — the
 *  paint order — bringing the label to the front, and thickens its border so the
 *  focused one is obvious. */
function AxisTag(props: any) {
  const { viewBox, value, color, bold = true, tip } = props
  const [hover, setHover] = useState(false)
  if (!viewBox) return null
  const { y } = viewBox as { y: number }
  if (!Number.isFinite(y)) return null
  const text = String(value)
  const padX = 6
  const h = 16
  const w = text.length * 5.9 + padX * 2
  const x0 = 3
  const toFront = (e: React.MouseEvent<SVGGElement>) => {
    setHover(true)
    // Hoist the enclosing reference-line group above its siblings so the chip
    // wins the paint order. Reorders within the same parent, so React's next
    // reconcile just corrects it back — safe for a transient hover effect.
    const g = e.currentTarget.closest('.recharts-reference-line') as Element | null
    if (g?.parentNode) g.parentNode.appendChild(g)
  }
  return (
    <g
      onMouseEnter={toFront}
      onMouseLeave={() => setHover(false)}
      pointerEvents="all"
      style={{ cursor: tip ? 'help' : 'pointer' }}
      // the app tooltip (TitleTooltips) takes over any [title], SVG included
      {...(tip ? { title: tip } : {})}
    >
      <rect
        x={x0}
        y={y - h / 2}
        width={w}
        height={h}
        rx={3}
        fill={SURFACE}
        stroke={color}
        strokeWidth={hover ? 2 : 1}
      />
      <text
        x={x0 + padX}
        y={y}
        dy={3.6}
        textAnchor="start"
        fontSize={10}
        fontWeight={bold ? 700 : 600}
        fill={color}
      >
        {text}
      </text>
    </g>
  )
}

const ET_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const ET_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }) // YYYY-MM-DD
/** Minutes after midnight, New York time. */
const etMinutes = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(d)
  return Number(p.find((x) => x.type === 'hour')?.value) * 60 + Number(p.find((x) => x.type === 'minute')?.value)
}

/** Hover text for a recently-hit alert line. moomoo never says WHEN a reminder
 *  triggered, only that it's off now, so the fire is pinned to a window
 *  (last seen armed → first seen fired). Daily candles are regular hours only
 *  while alerts also watch pre-market / after-hours, so when no regular-session
 *  candle in that window reached the level, the fire was in extended hours. */
function hitAlertTip(a: Alert, up: boolean, candles: CandlePoint[] | null): string {
  const v = a.value as number
  const end = new Date(a.fired_at as string)
  const start = a.fired_after ? new Date(a.fired_after) : null
  const rows = [
    start ? `Armed Until: ${ET_FMT.format(start)} ET` : null,
    `Seen Fired: ${ET_FMT.format(end)} ET`,
  ]
  const daily = (candles ?? []).filter((c) => c.time.length === 10)
  if (start && daily.length) {
    const d1 = ET_DATE.format(start)
    const d2 = ET_DATE.format(end)
    const bars = daily.filter((c) => c.time >= d1 && c.time <= d2)
    const lows = bars.map((c) => c.low).filter((x): x is number => x != null)
    const highs = bars.map((c) => c.high).filter((x): x is number => x != null)
    if (bars.length && (up ? highs.length : lows.length)) {
      const extreme = up ? Math.max(...highs) : Math.min(...lows)
      const reached = up ? extreme >= v : extreme <= v
      const label = up ? 'Session High' : 'Session Low'
      let when = 'Regular session'
      if (!reached) {
        const sm = etMinutes(start)
        const em = etMinutes(end)
        when =
          d1 === d2 && sm >= 570 && em >= 960
            ? 'After-hours'
            : d1 === d2 && em < 570
              ? 'Pre-market'
              : 'Pre-market or after-hours'
      }
      rows.push(`Likely: ${when}`, `${label}: ${money(extreme)}`)
    }
  }
  return [
    `Alert Hit ${up ? '≥' : '≤'} ${money(v)}`,
    rows.filter(Boolean).join(' · '),
    "moomoo doesn't report the exact trigger time, so it fired somewhere in this window. Daily candles show regular hours only; alerts also watch pre-market and after-hours.",
  ].join('\n')
}

/** Rough width of an SVG text run. CJK and other full-width glyphs are about
 *  twice as wide as latin at the same size — a single per-character estimate
 *  either clipped a Chinese label or left a gap after an English one. */
function textWidth(text: string, size: number): number {
  let n = 0
  for (const ch of text) n += /[ᄀ-ᇿ⺀-鿿가-힯＀-｠]/.test(ch) ? 1 : 0.59
  return n * size
}

/** The tag on a user-drawn line: its price, plus the label if it has one.
 *  Clicking it selects the line — the whole line is only 1px tall, so the chip
 *  is the honest hit target. Mirrors AxisTag's paint-order hoist so a chip
 *  under another one can still be reached. */
/** An Insight line's call date as MM-DD ("11-05"), for its tag. */
const lineDay = (d: ChartDrawing) => (d.origin?.date ? d.origin.date.slice(5) : null)
/** The tag text: label, price, the call's date, and "outdated" once the same
 *  source has turned against the plan (backend drawing_origin.py). */
function drawingText(d: ChartDrawing, price: string) {
  const day = lineDay(d)
  const base = d.label ? `${d.label} ${price}` : price
  if (!day) return base
  if (d.stale?.kind === 'contradicted') return `${base} · ${day} · outdated`
  if (d.stale?.kind === 'superseded') return `${base} · ${day} · newer plan ${d.stale.date.slice(5)}`
  return `${base} · ${day}`
}
/** Hover text for an Insight line: where it came from and what changed. */
function drawingWhy(d: ChartDrawing) {
  if (!d.origin) return ''
  const src = d.origin.source
  const lines = [`From ${src}'s call on ${d.origin.date ?? 'an earlier day'}${d.origin.inferred ? ' (matched from the label)' : ''}.`]
  if (d.stale?.kind === 'contradicted')
    lines.push(`Outdated: on ${d.stale.date} ${src} turned ${d.stale.stance}${d.stale.note ? ` - ${d.stale.note}` : ''}.`)
  else if (d.stale?.kind === 'superseded')
    lines.push(`${src} posted a newer plan on ${d.stale.date}${d.stale.note ? `: ${d.stale.note}` : ''}.`)
  return lines.join('\n')
}

function DrawingTag(props: any) {
  const { viewBox, value, color, onPick, faded } = props
  const [hover, setHover] = useState(false)
  if (!viewBox) return null
  const { y } = viewBox as { y: number }
  if (!Number.isFinite(y)) return null
  const text = String(value)
  const h = 16
  const w = textWidth(text, 10) + 20
  return (
    <g
      onMouseEnter={(e: React.MouseEvent<SVGGElement>) => {
        setHover(true)
        const g = e.currentTarget.closest('.recharts-reference-line') as Element | null
        if (g?.parentNode) g.parentNode.appendChild(g)
      }}
      onMouseLeave={() => setHover(false)}
      onClick={(e) => {
        e.stopPropagation()
        onPick?.()
      }}
      pointerEvents="all"
      style={{ cursor: 'pointer', opacity: faded ? 0.6 : 1 }}
    >
      {/* OPAQUE, like AxisTag: the line runs the full width of the plot and is
          painted before the label, so a translucent chip let it strike straight
          through the text. The chip has to hide it. */}
      <rect x={3} y={y - h / 2} width={w} height={h} rx={3} fill={SURFACE} stroke={color} strokeWidth={hover ? 2 : 1} />
      <text x={10} y={y} dy={3.6} textAnchor="start" fontSize={10} fontWeight={700} fill={color}>
        {text}
      </text>
    </g>
  )
}

/** The read-out on a finished measurement: the price move in both dollars and
 *  percent, and the span in bars and calendar days — the four numbers every
 *  platform's range tool shows. */
function MeasureTag(props: any) {
  const { viewBox, m, fmt, label, colorOverride } = props
  if (!viewBox || !m) return null
  const { x, y, width, height } = viewBox as { x: number; y: number; width: number; height: number }
  if (![x, y, width, height].every(Number.isFinite)) return null
  const { move, pct, days, bars } = measureStats(m as Measure)
  const up = move >= 0
  // A static horizon box passes its own colour (so 5d / 10d / 21d are told
  // apart); the interactive measure colours by direction (green up / red down).
  const color = colorOverride ?? (up ? UP : DOWN)
  const l1 = `${up ? '+' : ''}${fmt(move)}  (${up ? '+' : ''}${pct.toFixed(2)}%)`
  const l2 = `${label ? label + ' · ' : ''}${bars} bars · ${days} days`
  const w = Math.max(l1.length, l2.length) * 5.9 + 14
  const cx = x + width / 2 - w / 2
  // Sit the chip just outside the box on the side the move went, so it never
  // covers the bars being measured.
  const cy = up ? y - 34 : y + height + 4
  return (
    <g pointerEvents="none">
      <rect x={cx} y={cy} width={w} height={30} rx={4} fill={SURFACE} stroke={color} />
      <text x={cx + 7} y={cy + 12} fontSize={10.5} fontWeight={700} fill={color}>{l1}</text>
      <text x={cx + 7} y={cy + 24} fontSize={10} fill={INK_MUTED}>{l2}</text>
    </g>
  )
}

/** OHLC tooltip for the price chart — reads the row so the [low,high] range
 *  bar never leaks a raw "hl : NaN" (the default tooltip's failure mode). */

/** The bar's move vs the previous bar's close: "+2.35% (+$0.44)". */
function BarChange({ prev, close, up, down }: { prev: number | null | undefined; close: number; up: string; down: string }) {
  if (prev == null || !(prev > 0)) return null
  const d = close - prev
  const pct = (d / prev) * 100
  const sign = d > 0 ? '+' : d < 0 ? '\u2212' : ''
  return (
    <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-white/10 pt-1 tabular-nums">
      <span className="text-ink-muted">Change</span>
      <span className="font-semibold" style={{ color: d >= 0 ? up : down }}>
        {sign}
        {Math.abs(pct).toFixed(2)}% <span className="font-normal opacity-80">({sign}{Math.abs(d).toFixed(2)})</span>
      </span>
    </div>
  )
}

function PriceTooltip({ active, payload, mode, rows }: any) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload as PriceRow
  // A reserved future bar carries a date but no price — show just the date so
  // the empty right-hand space still reads its projected session.
  if (r.close == null) {
    return (
      <div
        style={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}` }}
        className="rounded-lg px-3 py-2 text-xs"
      >
        <div className="font-semibold text-ink">{fmtBarLabel(r.date)}</div>
        <div className="text-ink-muted">No data yet</div>
      </div>
    )
  }
  return (
    <div
      style={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}` }}
      className="rounded-lg px-3 py-2 text-xs"
    >
      <div className="mb-1 font-semibold text-ink">{fmtBarLabel(r.date)}</div>
      {mode === 'candle' ? (
        // OHLC values tinted by the bar's own direction (up = green, down = red),
        // the same rule the candle body uses — matches TradingView/moomoo, so the
        // whole set reads the bar's polarity at a glance. Labels stay muted.
        <div
          className="grid grid-cols-2 gap-x-3 tabular-nums font-semibold"
          style={{ color: r.close >= r.o ? UP : DOWN }}
        >
          <span>
            <span className="text-ink-muted">O</span> {money(r.o)}
          </span>
          <span>
            <span className="text-ink-muted">H</span> {money(r.h)}
          </span>
          <span>
            <span className="text-ink-muted">L</span> {money(r.l)}
          </span>
          <span>
            <span className="text-ink-muted">C</span> {money(r.close)}
          </span>
        </div>
      ) : (
        <div className="tabular-nums text-ink-2">Close {money(r.close)}</div>
      )}
      {(() => {
        // previous bar from the FULL series, so the first bar on screen has one too
        const i = (rows as { date: string }[] | undefined)?.findIndex((x) => x.date === r.date) ?? -1
        return i > 0 ? <BarChange prev={rows[i - 1].close} close={r.close} up={UP} down={DOWN} /> : null
      })()}
      {r.buy != null && (
        <div className="mt-1 text-up">
          {r.buyLabel ?? (r.buyQty ? `Buy ${fmtQty(r.buyQty)} @` : 'Buy fill')} {money(r.buy)}
        </div>
      )}
      {r.sell != null && (
        <div className="mt-1 text-down">
          {r.sellLabel ?? (r.sellQty ? `Sell ${fmtQty(r.sellQty)} @` : 'Sell fill')} {money(r.sell)}
        </div>
      )}
    </div>
  )
}

/** One stock's price with the user's actual fills marked. Toggles between a
 *  daily-close line and a candlestick (OHLC) view. */
/** A remembered chart toggle that a PREVIEW chart starts at `off` instead, and
 *  changes only locally (the remembered value is left alone). */
function usePreviewOff<T>(
  remembered: readonly [T, (v: T | ((p: T) => T)) => void],
  preview: boolean,
  off: T = false as T,
): readonly [T, (v: T | ((p: T) => T)) => void] {
  const [local, setLocal] = useState<T>(off)
  return preview ? ([local, setLocal] as const) : remembered
}

export function StockPriceChart({
  candles,
  fills,
  loading,
  title,
  actions,
  timeframe = 'DAY',
  segments = [],
  levels = null,
  focusRange = null,
  forceMa = null,
  visibleFrom = null,
  legendExtra,
  buyLabel = 'Buy fill',
  sellLabel = 'Sell fill',
  emptyText = 'No candle data yet',
  zoomable = false,
  fitInitial = false,
  heightClass,
  drawingsCode,
  initialMeasure = null,
  staticMeasures = [],
  pattern = null,
  tradeDefault = null,
  simple = false,
  markExtendedHours = false,
  fairValue = null,
  msFairValue = null,
  fairSd = null,
  costBasis = null,
  alerts = null,
  alertCode,
  onFillSelect,
  orderLines = [],
  maximizable = false,
  actionsBelow = false,
  fitTo = null,
}: {
  /** The whole card's height budget in px (a pop-up passes the space under
   *  its header): the price pane takes what the title, tool rows, indicator
   *  panes and range row leave, so nothing scrolls. The card goes tight too. */
  fitTo?: number | null
  /** Render `actions` (e.g. the timeframe / range picker) and Fit all in a row
   *  UNDER the chart instead of in the header. */
  actionsBelow?: boolean
  /** Show a maximize button: the chart opens full screen (an overlay sized to
   *  the window, re-fitted on resize / rotation); Esc or the button restores it. */
  maximizable?: boolean
  candles: CandlePoint[] | null
  fills: FillMarker[]
  loading: boolean
  title: string
  actions?: React.ReactNode
  timeframe?: Timeframe
  segments?: TradeSegment[]
  /** Stop/target plan of the one selected trade to shade + annotate. */
  levels?: TradeLevels | null
  /** Pre-draw a measure box on open (the Source Accuracy popup uses it to mark a
   *  scored call's entry → resolved move). It seeds the same `measure` state the
   *  Measure tool writes, so it reads out identically and the user can clear or
   *  redraw it. Pass a STABLE object (memoize it) — it re-seeds when it changes. */
  initialMeasure?: Measure | null
  /** Read-only measure boxes drawn as annotations (the Source Accuracy popup uses
   *  them to plot a FLAT call's 5d / 10d / 21d drift at once). Each carries its
   *  own colour + label; unlike `initialMeasure` they aren't editable. */
  staticMeasures?: StaticMeasure[]
  /** A detected chart pattern to draw (the Pattern Screener's pop-up): its
   *  shape, breakout level, measured move, target zone and stop. */
  pattern?: PatternOverlay | null
  /** What Quick Trade opens when the chart itself holds no plan (no Position
   *  tool box, no picked signal): the caller's setup, e.g. a pattern's
   *  breakout / stop / target or a video's levels. Without it, a blank ticket
   *  at the last price. */
  tradeDefault?: TicketRequest | null
  /** Scroll/zoom the window so these two bars are framed with a little padding
   *  — used to jump straight to a trade picked from the ledger. */
  focusRange?: { x1: string; x2: string } | null
  /** An MA line to switch on automatically — the backtest passes the EMA a
   *  selected Bounce trade actually bounced off, so it lights up on the chart. */
  forceMa?: MaKey | null
  /** Warm-up trim: when the caller pre-loads history BEFORE this date purely to
   *  seed the long moving averages, pass the real window start here. The MAs are
   *  computed over the full padded series, then bars before this date are dropped
   *  from the view — so EMA/SMA 150 & 200 already carry a value at the left edge
   *  instead of being blank for their whole warm-up. */
  visibleFrom?: string | null
  legendExtra?: React.ReactNode
  buyLabel?: string
  sellLabel?: string
  emptyText?: string
  /** Enable scroll-to-zoom + drag-to-pan over a sliding window of bars. */
  zoomable?: boolean
  /** With zoomable on: start showing ALL bars (still zoomable) instead of
   *  opening on the most recent ~150. Use when the caller already picked the
   *  range (e.g. the stock page's timeframe presets). */
  fitInitial?: boolean
  heightClass?: string
  /** Turn on the drawing tools, saving every line against this ticker. Omit and
   *  the chart has no toolbar at all — the backtest's synthetic charts and the
   *  small preview charts have nothing to draw on. */
  drawingsCode?: string
  /** Lite chart: keep only the line/candle toggle and the timeframe/range
   *  picker (passed via `actions`), and drop the whole controls row — moving
   *  averages, indicator toggles and the drawing toolbar. For the Quick-view
   *  drawer, where the cramped width can't fit the full workstation; the full
   *  toolset lives on the stock detail page ("Open full page ↗"). */
  simple?: boolean
  /** Shade the US pre-market / after-hours bars behind price (intraday only), so
   *  it's obvious which part of the chart is extended-hours trading. Paired with
   *  the stock page's "Extended Hours" toggle. */
  markExtendedHours?: boolean
  /** ValueSource's estimated fair value for this ticker — drawn as a violet
   *  horizontal line (toggleable, on by default) so it reads against price at a
   *  glance. Null when the ticker isn't in the covered S&P 500 valuation set, and
   *  the chip is then hidden entirely. */
  fairValue?: number | null
  /** Your average cost on this ticker (the account the page shows) — a solid
   *  line, green while price is above it and red below, labelled with the gap. */
  costBasis?: { price: number; qty: number; last?: number | null } | null
  /** Morningstar's fair value (saved by the stock page's Morningstar Check) —
   *  an orange line beside ValueSource's, toggled with the same chip state. */
  msFairValue?: number | null
  /** Banks / insurers: lines 1 and 2 standard deviations either side of the
   *  fair value, 1 SD being the P/B history's spread as a share of its
   *  average — one chip toggles all four. */
  fairSd?: FairSd | null
  /** Working paper orders on this ticker (limit price + side + qty), drawn as
   *  blue dashed lines with a "BUY 51 @ 333.69" chip — in the lite chart too,
   *  since on a phone it's the only chart. */
  orderLines?: { id: string; side: string; qty: number; price: number }[]
  /** This ticker's moomoo price alerts, drawn as horizontal lines behind an
   *  "Alerts" legend toggle. Null/empty hides the toggle entirely. */
  alerts?: Alert[] | null
  /** Which ticker the Alerts toggle is remembered under. */
  alertCode?: string
  /** Click-through on the fill markers: fires with the bar date of the clicked
   *  buy/sell dot, so a caller (the backtest) can select the trade whose entry
   *  or exit sits on that bar. When set, the dots show a pointer cursor. */
  onFillSelect?: (date: string) => void
}) {
  // your cost on the Real account is private until unlocked (lib/privacy.tsx)
  const realMasked = useRealMasked()
  const [type, setType] = useState<'line' | 'candle'>('candle')
  const hintsOn = useHints()
  // Per-line visibility across BOTH families — all hidden by default; the user
  // toggles the ones they want via the legend chips.
  const [maOn, setMaOn] = useState<Set<string>>(new Set())
  // The user's EMA periods, plus the one a backtest trade bounced off if it isn't
  // among them (so the auto-lit line always exists).
  const [userEmas] = useEmaPeriods()
  // A clicked signal marker draws its entry / stop / target, and lights the EMA
  // it played off (a Bounce or Thirty Turn), like a picked backtest trade.
  const [pickedSig, setPickedSig] = useState<ChartSignal | null>(null)
  const autoMa: MaKey | null = forceMa ?? (pickedSig?.ema ? (`ema${pickedSig.ema}` as MaKey) : null)
  const forcedN = autoMa && autoMa.startsWith('ema') ? Number(autoMa.slice(3)) : null
  const emaPeriods = useMemo(
    () => (forcedN && !userEmas.includes(forcedN) ? [...userEmas, forcedN].sort((a, b) => a - b) : userEmas),
    [userEmas, forcedN],
  )
  const emaKey = emaPeriods.join(',')
  const emaDefs = useMemo(() => userEmaDefs(emaPeriods), [emaKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const [smaPeriods] = useSmaPeriods()
  const smaKey = smaPeriods.join(',')
  const smaDefs = useMemo(() => userSmaDefs(smaPeriods), [smaKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const maDefs = useMemo<ChartMaDef[]>(() => [...smaDefs, ...emaDefs], [smaDefs, emaDefs])
  const [indCfg] = useIndicatorSettings()
  const indKey = JSON.stringify(indCfg)
  const panel = useSettingsPanels()
  const toggleMa = (k: string) =>
    setMaOn((cur) => {
      const next = new Set(cur)
      next.has(k) ? next.delete(k) : next.add(k)
      return next
    })
  // The R-multiple rungs (+1R / +2R) are opt-in — they clutter the plan for
  // anyone not thinking in R, so they start hidden and toggle from the legend.
  const [showR, setShowR] = useState(false)
  // 52-week high / low lines (the Levels row).
  const [show52, setShow52] = useState(false)
  // The Signals row: strategy markers, candle patterns, Trend Template shading.
  const [sigOn, setSigOn] = useState<Set<string>>(new Set())
  const toggleSig = (k: string) =>
    setSigOn((cur) => {
      const next = new Set(cur)
      next.has(k) ? next.delete(k) : next.add(k)
      return next
    })
  const [guideOpen, setGuideOpen] = useState(false)
  // Compact control panel: Averages + Draw only, the rest behind "All Tools".
  const [toolsOpen, setToolsOpen] = useLocalState('chart.tools.expanded', false)
  const [maxed, setMaxed] = useState(false)
  const [maxH, setMaxH] = useState<number | null>(null)
  // A short window (a phone on its side) can't fit the control rows AND a chart:
  // full screen there folds them behind a Tools button.
  const [shortMax, setShortMax] = useState(false)
  const [shortToolsOpen, setShortToolsOpen] = useState(false)
  const maxWrapRef = useRef<HTMLDivElement>(null)
  const mainHRef = useRef(0)
  const holdH = useRef(0) // the inline card's height, kept as a placeholder while maximized
  const fitRef = useRef<HTMLDivElement>(null)
  const [fitH, setFitH] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = fitRef.current
    if (!fitTo || maxed || !el) return
    // overhead = the card minus its price pane; independent of the pane, so it converges
    const fit = () => {
      const next = Math.max(240, Math.floor(fitTo - (el.offsetHeight - mainHRef.current)))
      setFitH((h) => (h === next ? h : next))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [fitTo, maxed])
  useLayoutEffect(() => {
    if (!maxed) {
      setMaxH(null)
      setShortToolsOpen(false)
      return
    }
    const el = maxWrapRef.current
    if (!el) return
    // overhead = everything in the card that isn't the price pane; it doesn't
    // depend on the pane's height, so one pass converges
    const fit = () => {
      const pad = 2 * (window.innerWidth < 640 ? 8 : 16)
      const vh = window.visualViewport?.height ?? window.innerHeight
      setShortMax(vh < 560)
      const next = Math.max(180, Math.floor(vh - pad - (el.offsetHeight - mainHRef.current)))
      setMaxH((h) => (h === next ? h : next))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    window.addEventListener('resize', fit)
    // Capture phase + stop: inside a popup (StockChartModal) Esc leaves full
    // screen first instead of also closing the popup underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopPropagation()
      setMaxed(false)
    }
    window.addEventListener('keydown', onKey, true)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', fit)
      window.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = prev
    }
  }, [maxed])
  // The Position tool's plan (entry + stop), and the dollar risk it sizes for.
  const [pos, setPos] = useState<{ date: string; entry: number; stop: number } | null>(null)
  const [posRisk, setPosRisk] = useLocalState<number>('chart.posRisk', 500)
  // Technical indicators the user has switched on (all off by default). BB is a
  // price overlay; the rest are stacked sub-panes below the chart.
  const [inds, setInds] = useState<Set<IndicatorKey>>(new Set())
  const toggleInd = (k: IndicatorKey) =>
    setInds((cur) => {
      const next = new Set(cur)
      next.has(k) ? next.delete(k) : next.add(k)
      return next
    })
  const bbOn = inds.has('bollinger')
  // The stacked sub-panes, in display order (volume first, then the oscillators).
  const subPanes = (['volume', 'macd', 'rsi', 'stoch', 'atr', 'rs', 'flow'] as const).filter((k) => inds.has(k))
  // Strategy signals and relative strength are daily / weekly ideas.
  const sigTf = timeframe === 'DAY' || timeframe === 'WEEK' ? timeframe : null
  // RS vs SPY: SPY's daily bars over the same span, fetched once it's switched on.
  const rsOn = inds.has('rs')
  const [spy, setSpy] = useState<CandlePoint[] | null>(null)
  useEffect(() => {
    if (!rsOn || spy || !candles?.length) return
    const first = new Date(candles[0].time.slice(0, 10)).getTime()
    const days = Math.min(MAX_FETCH_DAYS, Math.ceil((Date.now() - first) / 86400000) + 7)
    getCandles('US.SPY', days)
      .then(setSpy)
      .catch(() => setSpy([]))
  }, [rsOn, spy, candles])
  // Big Money: moomoo's daily capital flow, as saved by the stock page's Money
  // Flow panel (no moomoo call). Nothing saved yet: the pane offers a Check,
  // the same on-demand fetch the panel uses. Only on a one-stock chart.
  const flowOn = inds.has('flow') && !!alertCode
  const [flowDays, setFlowDays] = useState<{ date: string; main: number | null; small: number | null }[] | null>(null)
  const [flowState, setFlowState] = useState<FlowInfo['state']>('loading')
  const [flowErr, setFlowErr] = useState<string | null>(null)
  useEffect(() => {
    setFlowDays(null)
    setFlowState('loading')
    setFlowErr(null)
  }, [alertCode])
  useEffect(() => {
    if (!flowOn || !alertCode || flowDays) return
    getStockExtras(alertCode)
      .then((x) => {
        const d = x.flow?.data
        if (d && !d.empty && d.days?.length) {
          setFlowDays(d.days)
          setFlowState('ok')
        } else setFlowState('none')
      })
      .catch(() => setFlowState('none'))
  }, [flowOn, alertCode, flowDays])
  const checkFlow = () => {
    if (!alertCode) return
    setFlowState('checking')
    setFlowErr(null)
    checkStockExtras(alertCode, ['flow'])
      .then((x) => {
        const d = x.flow?.data
        if (d && !d.empty && d.days?.length) {
          setFlowDays(d.days)
          setFlowState('ok')
        } else {
          setFlowState('none')
          setFlowErr(x._errors?.flow ?? 'moomoo has no flow data for this stock')
        }
      })
      .catch((e) => {
        setFlowState('none')
        setFlowErr(String(e?.message ?? e))
      })
  }
  // Light up the EMA a selected Bounce trade bounced off. Only ONE auto-lit line
  // at a time: switching trades removes the previously forced EMA before adding
  // the new one, so two setups' EMAs don't pile up. Lines the user toggled by
  // hand are untouched (only the remembered auto-lit key is cleared).
  const lastForcedMa = useRef<string | null>(null)
  useEffect(() => {
    setMaOn((cur) => {
      const prev = lastForcedMa.current
      if (prev === autoMa) return cur
      const next = new Set(cur)
      if (prev) next.delete(prev)
      if (autoMa) next.add(autoMa)
      lastForcedMa.current = autoMa
      return next
    })
  }, [autoMa])
  const intraday = timeframe === '15m' || timeframe === '30m' || timeframe === '60m'
  const data = useMemo<PriceRow[]>(() => {
    const clean = (candles ?? []).filter(
      (c) => c.open != null && c.high != null && c.low != null && c.close != null,
    )
    if (clean.length === 0) return []
    let rows: PriceRow[] = clean.map((c) => ({
      date: c.time,
      o: c.open as number,
      h: c.high as number,
      l: c.low as number,
      close: c.close as number,
      hl: [c.low as number, c.high as number] as [number, number],
      v: c.volume ?? 0,
    }))
    // /api/candles serves daily bars for WEEK — resample here.
    if (timeframe === 'WEEK') rows = weeklyRows(rows)
    // Moving averages over the (resampled) close series — SMAs and EMAs both,
    // so either family can be switched on without a refetch. Computed over the
    // FULL series (incl. any warm-up history) so the long MAs are already seeded…
    attachMas(rows, emaPeriods, smaPeriods)
    // Technical indicators (Bollinger / MACD / RSI / Stochastic) over the same
    // full series, so a sub-pane is already warmed at the visible left edge.
    attachIndicators(rows, indCfg)
    // ATR, the volume average, 52-week high/low, the Trend Template.
    attachTools(rows, timeframe)
    // Relative strength = the stock's close over SPY's on the same date.
    if (spy && spy.length && (timeframe === 'DAY' || timeframe === 'WEEK')) {
      let sp: PriceRow[] = spy
        .filter((c) => c.close != null)
        .map((c) => ({ date: c.time, o: c.close as number, h: c.close as number, l: c.close as number, close: c.close as number, hl: [0, 0], v: 0 }))
      if (timeframe === 'WEEK') sp = weeklyRows(sp)
      const byDay = new Map(sp.map((x) => [x.date.slice(0, 10), x.close]))
      for (const r of rows) {
        const c = byDay.get(r.date.slice(0, 10))
        r.rs = c ? r.close / c : null
      }
    }
    // Big Money: each day's net flow onto its bar (a weekly bar sums its days).
    if (flowDays && (timeframe === 'DAY' || timeframe === 'WEEK')) {
      let j = 0
      for (const f of flowDays) {
        while (j < rows.length && rows[j].date.slice(0, 10) < f.date) j++
        if (j >= rows.length) break
        const row = rows[j]
        if (timeframe === 'DAY' && row.date.slice(0, 10) !== f.date) continue
        row.fBig = ((row.fBig as number) ?? 0) + (f.main ?? 0)
        row.fRetail = ((row.fRetail as number) ?? 0) + (f.small ?? 0)
      }
      // one running total from the first day moomoo has flow for (like OBV):
      // fixed to the data, not the view, so zooming only scrolls the line
      let big = 0
      let retail = 0
      let started = false
      for (const r of rows) {
        if (typeof r.fBig === 'number') {
          started = true
          big += r.fBig as number
          retail += (r.fRetail as number) ?? 0
        }
        if (started) {
          r.fBigRun = big
          r.fRetailRun = retail
        }
      }
    }
    // …then the warm-up bars are dropped from the view, leaving the visible
    // window unchanged but its long MAs populated from the very first bar.
    if (visibleFrom) rows = rows.filter((r) => r.date >= visibleFrom)
    const byDate = new Map(rows.map((r) => [r.date, r]))
    // Intraday bars are keyed by their END time ("09:45:00" is 09:30-09:45),
    // so a fill with a time ("2026-10-21 11:57:50", New York) belongs to the
    // first bar of that day whose key is at or after it.
    const keys = rows.map((r) => r.date)
    const barFor = (f: FillMarker): PriceRow | undefined => {
      const k = fillBarKey(keys, f.date, intraday)
      return k ? byDate.get(k) : undefined
    }
    for (const f of fills) {
      const row = barFor(f)
      if (!row) continue
      // Several fills on one bar merge into one mark: total shares at their
      // share-weighted average price (the last one used to overwrite the rest).
      const k = f.side === 'BUY' ? 'buy' : 'sell'
      const qk = f.side === 'BUY' ? 'buyQty' : 'sellQty'
      const prevQ = row[qk] as number | undefined
      const prevP = row[k] as number | undefined
      if (prevP != null && prevQ && f.qty) {
        row[k] = (prevP * prevQ + f.price * f.qty) / (prevQ + f.qty)
        row[qk] = prevQ + f.qty
      } else {
        row[k] = f.price
        row[qk] = f.qty
      }
      if (f.side === 'BUY') row.buyLabel = f.label
      else row.sellLabel = f.label
    }
    for (const r of byDate.values()) r.hl = [r.l, r.h]
    const out = [...byDate.values()]
    // Reserve empty "future" bars to the right so a trend line can be drawn past
    // the last bar into clear space (only on a chart that actually has the
    // drawing tools). Count scales with the window and is capped, so a short
    // range gets a modest margin and a long one never a runaway one.
    if (drawingsCode && out.length > 0) {
      const cap = timeframe === 'WEEK' ? 26 : 60
      const n = Math.min(cap, Math.max(16, Math.round(out.length * 0.25)))
      const last = out[out.length - 1]
      for (const date of futureBars(last.date, timeframe, n)) {
        // Null OHLC → nothing drawn, domain unaffected, magnet ignores it.
        out.push({ date, o: null, h: null, l: null, close: null, hl: [null, null] } as unknown as PriceRow)
      }
    }
    return out
  }, [candles, fills, timeframe, visibleFrom, drawingsCode, emaKey, smaKey, indKey, spy, flowDays]) // eslint-disable-line react-hooks/exhaustive-deps

  // "Show on Chart" from Stock Activity: a fired alert's level drawn as a
  // highlighted line, with a marker on the bar it fired in, until cleared.
  const [focusLevel, setFocusLevel] = useState<{ price: number; label: string; at: string | null } | null>(null)
  useEffect(() => {
    setFocusLevel(null)
    if (!drawingsCode) return
    const on = (e: Event) => {
      const d = (e as CustomEvent<ChartFocusLevel>).detail
      if (d && d.code === drawingsCode && Number.isFinite(d.price)) setFocusLevel({ price: d.price, label: d.label, at: d.at ?? null })
    }
    window.addEventListener(CHART_FOCUS_EVENT, on)
    return () => window.removeEventListener(CHART_FOCUS_EVENT, on)
  }, [drawingsCode])
  const focusBar = useMemo(() => {
    if (!focusLevel?.at) return undefined
    const ny = new Date(focusLevel.at).toLocaleString('sv-SE', { timeZone: 'America/New_York' })
    return fillBarKey(data.map((r) => r.date), ny, intraday)
  }, [focusLevel, data, intraday])
  // The latest real bar (the reserved future bars carry no price).
  const lastBar = useMemo(() => {
    for (let i = data.length - 1; i >= 0; i--) if (data[i].close != null) return data[i]
    return null
  }, [data])
  const hi52 = lastBar && fin(lastBar.hi52) ? (lastBar.hi52 as number) : null
  const lo52 = lastBar && fin(lastBar.lo52) ? (lastBar.lo52 as number) : null
  const offHighPct = hi52 && lastBar ? (lastBar.close / hi52 - 1) * 100 : null
  const tmplNow = lastBar && typeof lastBar.tmpl === 'boolean' ? (lastBar.tmpl as boolean) : null
  // The Position tool's numbers: risk per share, shares for the dollar risk,
  // and the 1R / 2R / 3R targets.
  const posLv = useMemo(() => {
    if (!pos) return null
    const risk = Math.abs(pos.entry - pos.stop)
    if (!(risk > 0)) return null
    const dir = pos.entry > pos.stop ? 1 : -1
    const shares = Math.floor(Math.max(0, posRisk) / risk)
    return {
      dir,
      risk,
      shares,
      value: shares * pos.entry,
      stopPct: ((pos.stop - pos.entry) / pos.entry) * 100,
      t: [1, 2, 3].map((k) => pos.entry + dir * k * risk),
    }
  }, [pos, posRisk])

  // ── Zoom / pan (opt-in) ───────────────────────────────────────────────
  // A sliding [start,end] window of bar indices; null = show everything. On a
  // long backtest the whole range is unreadably dense, so when zoomable we open
  // on a legible slice of the most recent bars and let the user scroll/drag.
  type Win = { start: number; end: number } | null
  const MIN_BARS = 8
  const DEFAULT_BARS = 150
  const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const [view, setView] = useState<Win>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const geomRef = useRef<ChartGeom>(null)
  const dragRef = useRef<{ x: number; y: number; start: number; end: number; moved: boolean; y0: [number, number] | null } | null>(null)
  // The window is updated on every wheel/drag event, but React state is flushed
  // at most once per animation frame — a raw setState per mousemove is what made
  // panning stutter. `viewRef` holds the synchronous latest so rapid events
  // still compound correctly between frames.
  const viewRef = useRef<Win>(view)
  const rafRef = useRef<number | null>(null)
  const commitView = (v: Win) => {
    const cur = viewRef.current
    if (cur === v || (cur && v && cur.start === v.start && cur.end === v.end)) return
    viewRef.current = v
    if (rafRef.current == null)
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        setView(viewRef.current)
      })
  }
  const setViewNow = (v: Win) => {
    viewRef.current = v
    setView(v)
  }
  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    },
    [],
  )

  // Reset the window whenever the underlying series changes (new ticker, new
  // timeframe, a fresh poll that changes the bar count or endpoints). Done during
  // render — NOT in an effect — so the very first paint of the new series is
  // already framed. An effect runs after paint, so a switch used to paint one
  // frame with the PREVIOUS window: daily→intraday briefly rendered the whole new
  // intraday series (the lurch), and switching between small timeframes flashed a
  // mis-framed slice before correcting.
  // ── Price scale (opt-in, like the date window) ────────────────────────
  // null = auto-fit the framed bars (the default). A [lo, hi] set by dragging
  // the price axis / scrolling over it / panning while it's manual. Same
  // once-per-frame flush as the date window. Drawings, alerts and orders are
  // anchored to a PRICE, so they follow whatever the scale is.
  type YWin = [number, number] | null
  const [yView, setYView] = useState<YWin>(null)
  const yViewRef = useRef<YWin>(null)
  const yRafRef = useRef<number | null>(null)
  const commitY = (v: YWin) => {
    const cur = yViewRef.current
    if (cur === v || (cur && v && cur[0] === v[0] && cur[1] === v[1])) return
    yViewRef.current = v
    if (yRafRef.current == null)
      yRafRef.current = requestAnimationFrame(() => {
        yRafRef.current = null
        setYView(yViewRef.current)
      })
  }
  const setYNow = (v: YWin) => {
    yViewRef.current = v
    setYView(v)
  }
  useEffect(
    () => () => {
      if (yRafRef.current != null) cancelAnimationFrame(yRafRef.current)
    },
    [],
  )
  // The ceiling: 5x the stock's all-time high (the owner: "if the ATH is $100 the
  // user can reach $500"), the floor 0. Read from the RAW candles — the whole
  // loaded history incl. the MA warm-up — not the visible window, which can
  // start after the peak. The narrowest range is 0.2% of the ATH so a runaway
  // drag can't collapse it to a point.
  const yLimits = useMemo(() => {
    let ath = 0
    for (const c of candles ?? []) {
      const v = typeof c.high === 'number' && Number.isFinite(c.high) ? c.high : c.close
      if (typeof v === 'number' && Number.isFinite(v) && v > ath) ath = v
    }
    for (const r of data) if (typeof r.h === 'number' && Number.isFinite(r.h) && r.h > ath) ath = r.h // weekly / resampled
    return ath > 0 ? { cap: ath * 5, minSpan: Math.max(ath * 0.002, 0.01) } : null
  }, [candles, data])
  const clampY = (lo: number, hi: number): [number, number] => {
    const cap = yLimits?.cap ?? Infinity
    const span = Math.min(Math.max(hi - lo, yLimits?.minSpan ?? 0.01), cap)
    let a = Math.max(0, lo)
    let b = a + span
    if (b > cap) {
      b = cap
      a = Math.max(0, cap - span)
    }
    return [a, b]
  }

  const dataKey = data.length ? `${data.length}:${data[0].date}:${data[data.length - 1].date}` : ''
  const [viewKey, setViewKey] = useState(dataKey)
  if (viewKey !== dataKey) {
    setViewKey(dataKey)
    setView(null) // drop the previous series' window; initialView frames this one
    yViewRef.current = null
    setYView(null) // and the previous series' price scale
  }
  // The window shown until the user explicitly zooms/pans THIS series: fit-all for
  // daily/weekly, else the most recent DEFAULT_BARS so a long (intraday) series
  // opens light and stays zoomable out to the rest. Memoised so a stable identity
  // keeps the viewData/domain memos from recomputing on every render.
  const initialView = useMemo<Win>(
    () =>
      zoomable && !fitInitial && data.length > DEFAULT_BARS
        ? { start: data.length - DEFAULT_BARS, end: data.length - 1 }
        : null,
    [zoomable, fitInitial, data.length],
  )
  const effectiveView = view ?? initialView
  // Wheel/drag handlers start from whatever is actually on screen right now.
  viewRef.current = effectiveView

  // Frame a picked trade: when the caller sets focusRange (and both of its bars
  // are in the loaded series), slide the window to sit around that trade with a
  // little context on each side. Runs after the reset effect above so a fresh
  // ticker's data settles first; the guard skips ranges that aren't in view
  // (e.g. focus still points at the previously-charted ticker).
  useEffect(() => {
    if (!zoomable || !focusRange || data.length === 0) return
    const i1 = data.findIndex((r) => r.date === focusRange.x1)
    const i2 = data.findIndex((r) => r.date === focusRange.x2)
    if (i1 < 0 || i2 < 0) return
    const lo = Math.min(i1, i2)
    const hi = Math.max(i1, i2)
    const pad = Math.max(MIN_BARS, Math.round((hi - lo + 1) * 0.6) + 4)
    const start = clampInt(lo - pad, 0, data.length - 1)
    const end = clampInt(hi + pad, 0, data.length - 1)
    setViewNow(start <= 0 && end >= data.length - 1 ? null : { start, end })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRange, dataKey, zoomable])

  // every bar's date (the reserved future bars too) and the latest real one,
  // for the pattern overlay to place bars outside the window by index
  const allDates = useMemo(() => data.map((r) => r.date), [data])
  const lastRealIdx = useMemo(() => {
    for (let i = data.length - 1; i >= 0; i--) if (data[i].close != null) return i
    return data.length - 1
  }, [data])

  const viewData = useMemo(
    () => (zoomable && effectiveView ? data.slice(effectiveView.start, effectiveView.end + 1) : data),
    [zoomable, effectiveView, data],
  )

  // Strategy signals for this ticker + timeframe — fetched once a strategy chip
  // is switched on (cache-only on the server, so it never costs quota).
  // The Bounce marker follows the ONE Bounce variant switched on (named after
  // it) and is hidden when all are off (lib/strategyToggle).
  const { active: bounceVariant } = useStrategyToggles()
  const sigStrats = SIGNAL_STRATS.filter((x) => x.id !== 'bounce' || bounceVariant).map((x) =>
    x.id === 'bounce' ? { ...x, label: BOUNCE_VARIANTS.find((v) => v.id === bounceVariant)?.label ?? x.label } : x,
  )
  const stratOn = sigStrats.some((x) => sigOn.has(x.id))
  const sigKey = drawingsCode && sigTf ? `${drawingsCode}:${sigTf}:${bounceVariant ?? 'off'}` : null
  const [sigs, setSigs] = useState<{ key: string; rows: ChartSignal[] } | null>(null)
  const [sigBusy, setSigBusy] = useState(false)
  useEffect(() => {
    if (!stratOn || !sigKey || !drawingsCode || !sigTf || sigs?.key === sigKey) return
    let dead = false
    setSigBusy(true)
    getChartSignals(drawingsCode, sigTf)
      .then((rows) => !dead && setSigs({ key: sigKey, rows }))
      .catch((e) => {
        if (dead) return
        setSigs({ key: sigKey, rows: [] })
        pushToast(`Couldn't load the strategy signals: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
      })
      .finally(() => !dead && setSigBusy(false))
    return () => {
      dead = true
    }
  }, [stratOn, sigKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const sigRows = sigs && sigs.key === sigKey ? sigs.rows : null
  // A picked signal from another ticker / timeframe no longer applies.
  useEffect(() => setPickedSig(null), [sigKey])

  // Candlestick patterns across the loaded bars (the same detector as Learn and
  // Chart Scan), run once per series when the chip is on.
  const candleOn = sigOn.has('candles')
  const [hits, setHits] = useState<{ key: string; rows: CandleScanBarHit[] } | null>(null)
  useEffect(() => {
    if (!candleOn || !dataKey || hits?.key === dataKey) return
    let dead = false
    const bars = data.filter((r) => r.close != null).map((r) => ({ date: r.date, o: r.o, h: r.h, l: r.l, c: r.close }))
    scanBars(bars)
      .then((rows) => !dead && setHits({ key: dataKey, rows }))
      .catch(() => !dead && setHits({ key: dataKey, rows: [] }))
    return () => {
      dead = true
    }
  }, [candleOn, dataKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const hitRows = hits && hits.key === dataKey ? hits.rows : null

  // Trend Template runs in the window, shaded faint green behind price.
  const tmplOn = sigOn.has('template') && timeframe === 'DAY'
  const tmplSegments = useMemo(() => {
    const segs: { x1: string; x2: string }[] = []
    if (!tmplOn) return segs
    let cur: { x1: string; x2: string } | null = null
    for (const r of viewData) {
      if (r.close == null) continue
      if (r.tmpl) {
        if (cur) cur.x2 = r.date
        else cur = { x1: r.date, x2: r.date }
      } else if (cur) {
        segs.push(cur)
        cur = null
      }
    }
    if (cur) segs.push(cur)
    return segs
  }, [tmplOn, viewData])

  // Contiguous pre-/after-market runs in the visible window, for the behind-price
  // shading. Only computed when asked and on an intraday series.
  const extSegments = useMemo(() => {
    if (!markExtendedHours || !intraday) return [] as { x1: string; x2: string; kind: 'pre' | 'after' }[]
    const segs: { x1: string; x2: string; kind: 'pre' | 'after' }[] = []
    let cur: { x1: string; x2: string; kind: 'pre' | 'after' } | null = null
    for (const r of viewData) {
      if (r.close == null) continue // skip reserved future bars
      const s = sessionOf(r.date)
      if (s === 'pre' || s === 'after') {
        if (cur && cur.kind === s) cur.x2 = r.date
        else {
          if (cur) segs.push(cur)
          cur = { x1: r.date, x2: r.date, kind: s }
        }
      } else if (cur) {
        segs.push(cur)
        cur = null
      }
    }
    if (cur) segs.push(cur)
    return segs
  }, [markExtendedHours, intraday, viewData])
  // Real price bars (the reserved future bars carry a date but no price) — used
  // only for the honest "N/M bars" read-out, so empty right-hand slots aren't
  // counted as data.
  const realLen = useMemo(() => data.reduce((n, r) => n + (r.close != null ? 1 : 0), 0), [data])
  const viewRealLen = useMemo(
    () => viewData.reduce((n, r) => n + (r.close != null ? 1 : 0), 0),
    [viewData],
  )

  const shownYRef = useRef<() => [number, number] | null>(() => null)
  const clampYRef = useRef(clampY)
  clampYRef.current = clampY
  // Scroll = zoom around the cursor. One stable native (non-passive, so we can
  // preventDefault) listener that reads viewRef — no re-subscribe per frame.
  useEffect(() => {
    const el = boxRef.current
    if (!el || !zoomable || data.length === 0) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const g = geomRef.current
      const box = el.getBoundingClientRect()
      if (g && e.clientX - box.left < g.left) {
        // over the price axis: stretch / squeeze the price scale around the
        // price under the cursor (down = squeeze = see more range)
        const cur = yViewRef.current ?? shownYRef.current()
        if (!cur) return
        const y = Math.min(g.bottom, Math.max(g.top, e.clientY - box.top))
        const at = g.invert(y)
        const f = e.deltaY > 0 ? 1.12 : 1 / 1.12
        poke()
        commitY(clampYRef.current(at - (at - cur[0]) * f, at + (cur[1] - at) * f))
        return
      }
      const n = data.length
      const cur = viewRef.current ?? { start: 0, end: n - 1 }
      const span = cur.end - cur.start + 1
      const factor = e.deltaY > 0 ? 1.2 : 1 / 1.2 // down = zoom out
      const nextSpan = clampInt(Math.round(span * factor), MIN_BARS, n)
      if (nextSpan === span) return
      const rect = el.getBoundingClientRect()
      const frac = clampInt(Math.round(((e.clientX - rect.left) / rect.width) * 1000), 0, 1000) / 1000
      const anchor = cur.start + frac * (span - 1)
      const start = clampInt(Math.round(anchor - frac * (nextSpan - 1)), 0, n - nextSpan)
      poke()
      commitView(nextSpan >= n ? null : { start, end: start + nextSpan - 1 })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomable, data.length, maxed]) // maxed: full screen re-mounts the box in a portal

  // Drag = pan the window. Track the grab on the box; follow the pointer even
  // when it leaves the box via window listeners, release on mouseup anywhere.
  useEffect(() => {
    if (!zoomable) return
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current
      const el = boxRef.current
      if (!d || !el) return
      // Until the pointer actually travels a few px this is a click, not a pan —
      // leave the surface interactive so a click reaches the fill-marker dots.
      // Only once it's a real drag do we mute the chart (so Recharts stops
      // re-rendering its tooltip on every move) and show the grab cursor.
      if (!d.moved) {
        if (Math.abs(e.clientX - d.x) < 3 && !(d.y0 && Math.abs(e.clientY - d.y) >= 3)) return
        d.moved = true
        if (boxRef.current) boxRef.current.style.pointerEvents = 'none'
        document.body.style.cursor = 'grabbing'
      }
      const n = data.length
      const span = d.end - d.start + 1
      const barsPerPx = span / (el.clientWidth || 1)
      const shift = Math.round(-(e.clientX - d.x) * barsPerPx)
      const start = clampInt(d.start + shift, 0, n - span)
      poke()
      commitView({ start, end: start + span - 1 })
      // A manual price scale pans with the hand too (TradingView): drag down,
      // the chart content follows down = the range moves up.
      const g = geomRef.current
      if (d.y0 && g && g.bottom > g.top) {
        const perPx = (d.y0[1] - d.y0[0]) / (g.bottom - g.top)
        const dp = (e.clientY - d.y) * perPx
        commitY(clampYRef.current(d.y0[0] + dp, d.y0[1] + dp))
      }
    }
    const onUp = () => {
      const d = dragRef.current
      if (!d) return
      dragRef.current = null
      if (boxRef.current) {
        boxRef.current.style.cursor = ''
        boxRef.current.style.pointerEvents = '' // re-arm hover/tooltip
      }
      document.body.style.cursor = ''
      // A plain click on empty plot area (no pan drag) clears the current line
      // selection — the way clicking blank space deselects on TradingView. A
      // click ON a line/handle/editor never reaches here: those stop the
      // mousedown from setting dragRef; a level tag's own click re-selects after
      // this fires (mouseup precedes click).
      if (!d.moved) setPicked(null)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomable, data.length, maxed]) // maxed: full screen re-mounts the box in a portal

  // Touch: pinch = zoom around the fingers' midpoint, a sideways one-finger
  // swipe = pan. A vertical swipe is left to the browser (touch-action: pan-y on
  // the box) so the page still scrolls past the chart on a phone. Unlike the
  // mouse drag, the surface is never muted (pointer-events) here: a lost
  // touchend would leave the chart dead to the next touch.
  useEffect(() => {
    const el = boxRef.current
    if (!el || !zoomable || data.length === 0) return
    type Pinch = { kind: 'pinch'; dist: number; frac: number; start: number; end: number }
    type Swipe = { kind: 'swipe'; x: number; y: number; start: number; end: number; panning: boolean }
    type YScale = { kind: 'yscale'; y: number; y0: [number, number] }
    let g: Pinch | Swipe | YScale | null = null
    const n = data.length
    const fracAt = (x: number) => {
      const r = el.getBoundingClientRect()
      return clampInt(Math.round(((x - r.left) / (r.width || 1)) * 1000), 0, 1000) / 1000
    }
    const begin = (e: TouchEvent) => {
      const cur = viewRef.current ?? { start: 0, end: n - 1 }
      if (e.touches.length >= 2) {
        const [a, b] = [e.touches[0], e.touches[1]]
        g = { kind: 'pinch', dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, frac: fracAt((a.clientX + b.clientX) / 2), ...cur }
      } else if (e.touches.length === 1) {
        const t = e.touches[0]
        const geo = geomRef.current
        const y0 = yViewRef.current ?? shownYRef.current()
        if (geo && y0 && t.clientX - el.getBoundingClientRect().left < geo.left) {
          g = { kind: 'yscale', y: t.clientY, y0 } // finger on the price axis
          return
        }
        g = { kind: 'swipe', x: t.clientX, y: t.clientY, panning: false, ...cur }
      }
    }
    const move = (e: TouchEvent) => {
      if (!g) return
      if (g.kind === 'yscale' && e.touches.length === 1) {
        e.preventDefault()
        const f = Math.exp((e.touches[0].clientY - g.y) * 0.006) // down = squeeze
        const mid = (g.y0[0] + g.y0[1]) / 2
        const half = ((g.y0[1] - g.y0[0]) / 2) * f
        poke()
        commitY(clampYRef.current(mid - half, mid + half))
        return
      }
      if (g.kind === 'pinch' && e.touches.length >= 2) {
        e.preventDefault()
        const [a, b] = [e.touches[0], e.touches[1]]
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1
        const span = g.end - g.start + 1
        const nextSpan = clampInt(Math.round(span * (g.dist / dist)), MIN_BARS, n) // apart = zoom in
        const anchor = g.start + g.frac * (span - 1)
        const start = clampInt(Math.round(anchor - g.frac * (nextSpan - 1)), 0, n - nextSpan)
        poke()
        commitView(nextSpan >= n ? null : { start, end: start + nextSpan - 1 })
      } else if (g.kind === 'swipe' && e.touches.length === 1) {
        const dx = e.touches[0].clientX - g.x
        const dy = e.touches[0].clientY - g.y
        if (!g.panning) {
          if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return
          g.panning = true
        }
        e.preventDefault()
        const span = g.end - g.start + 1
        const start = clampInt(g.start + Math.round(-dx * (span / (el.clientWidth || 1))), 0, n - span)
        poke()
        commitView({ start, end: start + span - 1 })
      }
    }
    const end = (e: TouchEvent) => {
      // Lifting one finger of a pinch hands off to a fresh swipe from the other.
      if (e.touches.length > 0) return begin(e)
      g = null
    }
    el.addEventListener('touchstart', begin, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', begin)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomable, data.length, maxed]) // maxed: full screen re-mounts the box in a portal

  const onGrab = (e: React.MouseEvent) => {
    if (!zoomable || data.length === 0) return
    const cur = viewRef.current ?? { start: 0, end: data.length - 1 }
    // Record the grab but DON'T mute the surface yet — that happens in onMove
    // once it's clearly a drag, so a plain click still reaches the fill dots.
    dragRef.current = { x: e.clientX, y: e.clientY, start: cur.start, end: cur.end, moved: false, y0: yViewRef.current }
  }
  const zoomed =
    zoomable && effectiveView != null && (effectiveView.start > 0 || effectiveView.end < data.length - 1)

  // ---- drawings ------------------------------------------------------------
  // Saved lines for this ticker, plus the transient measurement. The tool and
  // the pen colour are remembered across visits; the SELECTION is not (you
  // shouldn't come back to a chart with an editor already open).
  const [drawings, setDrawings] = useState<ChartDrawing[]>([])
  /* A PREVIEW chart shows the caller's own lines - a pattern's breakout /
   * target / stop, a trade's plan, a call's measured move - so your drawings,
   * fair value, cost and alert lines start hidden there (they compete with the
   * thing being previewed). The toggles still work, but only for this chart:
   * a preview never rewrites the stock chart's remembered choices. */
  const preview = !!pattern || !!levels || staticMeasures.length > 0 || !!initialMeasure
  // Hide every drawing at once (kept, just not drawn) — remembered on this device
  // for every chart. Drawing a new line, or adding one from a source, shows them again.
  const [hideDrawings, setHideDrawingsState] = useState(() => {
    if (preview) return true
    try {
      return localStorage.getItem('chart.hideDrawings') === '1'
    } catch {
      return false
    }
  })
  const setHideDrawings = (v: boolean) => {
    setHideDrawingsState(v)
    if (v) setPicked(null)
    if (preview) return
    try {
      localStorage.setItem('chart.hideDrawings', v ? '1' : '0')
    } catch {
      /* private mode: this session only */
    }
  }
  const shownDrawings = hideDrawings ? [] : drawings
  const [tool, setTool] = useState<DrawTool>('none')
  const [penColor, setPenColor] = useLocalState('chart.draw.color', DRAW_COLORS[0].hex)
  const [penStyle, setPenStyle] = useLocalState('chart.draw.style', 'dashed')
  // Weak magnet, ALWAYS on by default: a trend line is almost always meant to
  // touch wicks, and a point dropped away from the candles is still placed
  // freely. Key bumped to v2 so it resets on (a point placed off a wick is the
  // exception, not the rule); a later toggle-off still persists from then on.
  const [magnet, setMagnet] = useLocalState('chart.draw.magnet.v2', true)
  const [picked, setPicked] = useState<number | null>(null)
  // Connect each buy fill to the sell that closed it with a dashed leg (like the
  // backtest chart), so a round-trip reads at a glance. On by default but
  // user-dismissable — the backtest supplies its own explicit segments and never
  // shows this toggle.
  const [showTradeLines, setShowTradeLines] = useLocalState('chart.fills.connect', true)
  // ValueSource fair-value line — on by default (it's the point of the feature),
  // togglable from the legend, and only offered when a fair value was supplied.
  const [showFairValue, setShowFairValue] = usePreviewOff(useLocalState('chart.fairvalue.show', true), preview)
  const [showCost, setShowCost] = usePreviewOff(useLocalState('chart.cost.show', true), preview)
  const [showMsFair, setShowMsFair] = usePreviewOff(useLocalState('chart.msfair.show', true), preview)
  const [showFairSd, setShowFairSd] = usePreviewOff(useLocalState('chart.fairsd.show', true), preview)
  // ±1 / ±2 SD around the fair value, top to bottom (a negative rung is dropped)
  const sdLines = useMemo(
    () =>
      fairSd && fairValue != null && fairValue > 0
        ? ([2, 1, -1, -2] as const)
            .map((k) => ({ k, price: fairValue * (1 + k * fairSd.pct) }))
            .filter((l) => l.price > 0 && Number.isFinite(l.price))
        : [],
    [fairSd, fairValue],
  )
  const sdOn = showFairSd && showFairValue
  /* Alert lines — OFF by default and remembered PER TICKER. A level you set
   * on one stock is a decision about that stock, so wanting them drawn on
   * NVDA says nothing about AMD. One map in localStorage (rather than a key
   * per ticker) so the choice re-reads correctly when the page switches
   * ticker without remounting the chart. */
  const [alertPrefs, setAlertPrefs] = usePreviewOff(
    useLocalState<Record<string, boolean>>('chart.alerts.byTicker', {}),
    preview,
    {} as Record<string, boolean>,
  )
  const alertKey = alertCode?.toUpperCase() ?? ''
  const showAlerts = !!alertKey && !!alertPrefs[alertKey]
  /* Edits made from the chart, applied on top of the server's list until the
   * refreshed list arrives (it replaces them). Without this a dragged line
   * would snap back for the second the refetch takes. */
  const [alertEdits, setAlertEdits] = useState<{
    byKey: Record<string, Partial<Alert> & { deleted?: boolean }>
    added: Alert[]
  }>({ byKey: {}, added: [] })
  useEffect(() => setAlertEdits({ byKey: {}, added: [] }), [alerts])
  const effectiveAlerts = useMemo(() => {
    const base = (alerts ?? [])
      .filter((a) => !(a.key && alertEdits.byKey[a.key]?.deleted))
      .map((a) => (a.key && alertEdits.byKey[a.key] ? { ...a, ...alertEdits.byKey[a.key] } : a))
    const have = new Set(base.map((a) => a.key))
    return [...base, ...alertEdits.added.filter((a) => !have.has(a.key))]
  }, [alerts, alertEdits])
  const alertLines = useMemo(
    () =>
      effectiveAlerts
        // Active alerts only. moomoo keeps a fired ONCE alert (and a paused
        // one) on the list as disabled; drawing those made "Alerts (3)" mostly
        // history. Paused / fired ones are still managed on the Alerts page.
        .filter((a) => a.enabled !== false && a.value != null && Number.isFinite(a.value))
        .map((a) => {
          const t = (a.reminder_type ?? '').toUpperCase()
          return {
            key: a.key ?? `${t}:${a.value}`,
            value: a.value as number,
            up: !t.includes('DOWN'),
            paused: a.enabled === false,
            alert: a,
          }
        }),
    [effectiveAlerts],
  )
  /* Alerts that FIRED in the last 7 days (a ONCE alert turns itself off when
   * it triggers; services/alert_history stamps fired_at). Drawn faded with an
   * intermittent blink so a level that just hit is noticed, then dropped once
   * a week old. Display only: not draggable, never stretches the axis. */
  const hitAlertLines = useMemo(() => {
    const cutoff = Date.now() - 7 * 86_400_000
    return effectiveAlerts
      .filter(
        (a) =>
          a.enabled === false &&
          a.fired_at &&
          Date.parse(a.fired_at) >= cutoff &&
          a.value != null &&
          Number.isFinite(a.value),
      )
      .map((a) => {
        const t = (a.reminder_type ?? '').toUpperCase()
        const days = Math.floor((Date.now() - Date.parse(a.fired_at as string)) / 86_400_000)
        const up = !t.includes('DOWN')
        return {
          key: a.key ?? `${t}:${a.value}`,
          value: a.value as number,
          up,
          ago: days <= 0 ? 'today' : days === 1 ? '1d ago' : `${days}d ago`,
          tip: hitAlertTip(a, up, candles),
        }
      })
  }, [effectiveAlerts, candles])
  // The line being dragged, and where it is right now. Rendering reads this;
  // the axis domain deliberately does NOT, or the scale would shift under the
  // cursor mid-drag.
  const [alertDrag, setAlertDrag] = useState<{ key: string; price: number } | null>(null)
  const shownAlertLines = useMemo(
    () =>
      alertDrag
        ? alertLines.map((l) => (l.key === alertDrag.key ? { ...l, value: alertDrag.price } : l))
        : alertLines,
    [alertLines, alertDrag],
  )
  // The double-click menu, and the full editor it can open.
  const [alertMenu, setAlertMenu] = useState<{
    x: number
    y: number
    price: number
    alert: Alert | null
  } | null>(null)
  const [alertDraft, setAlertDraft] = useState<AlertDraft | null>(null)
  const [measure, setMeasure] = useState<Measure | null>(initialMeasure)
  const confirm = useConfirm()
  const canWrite = useCanWrite()
  /* Drawings are saved server-side per ticker, so the pen is a write.
   * Guarded at the four mutating helpers rather than on the toolbar
   * buttons: a level placed by clicking the chart itself never passes
   * through a button at all, so disabling the toolbar would leave the
   * main way of drawing one ungated. */
  const blockedOffline = () => {
    if (canWrite) return false
    pushToast(CANNOT_WRITE_HINT, { tone: 'error' })
    return true
  }
  // The star/bell/pencil glyphs in every stock table come from one shared
  // source; nudge it so the pencil shows up the instant you draw rather than
  // on its next five-minute poll.
  const { refreshDrawings, refreshAlerts } = useTickerTags()

  /* ---- alerts, edited on the chart -------------------------------------
   *
   * The pattern TradingView popularised: the chart IS the alert editor. You
   * see the level against the candles you are setting it on, so you set it
   * there — double-click a price to add one, drag a line to move it,
   * double-click a line to edit, pause or delete it. Every write still goes
   * straight to moomoo (so it fires on your phone) and through the same api()
   * offline guard as everywhere else. Full page only, and never while a
   * drawing tool is active (those own the clicks then). */
  const alertsInteractive = !simple && !!alertCode && tool === 'none'
  // the latest REAL close — the reserved future bars at the end carry none
  // (reading data[length-1] gave null, so every line alert defaulted to ≥)
  const lastClose = lastBar?.close ?? null
  // the price the cost line's gap reads against: the page's live price, else the last bar
  const costLast: number | null = costBasis?.last ?? lastClose
  const round2 = (p: number) => Math.round(p * 100) / 100
  // Fires on the way up if set above the last price, on the way down below
  // it — derived from the geometry, the same rule the suggestions use.
  const dirFor = (price: number) => (lastClose != null && price < lastClose ? 'PRICE_DOWN' : 'PRICE_UP')

  const priceToY = (p: number): number | null => {
    const g = geomRef.current
    if (!g) return null
    const pt = g.invert(g.top)
    const pb = g.invert(g.bottom)
    if (!Number.isFinite(pt) || !Number.isFinite(pb) || pt === pb) return null
    return g.top + ((pt - p) / (pt - pb)) * (g.bottom - g.top)
  }
  /** The alert line under the cursor, within a 6px grab band. */
  const hitAlert = (clientY: number) => {
    if (!showAlerts || !alertsInteractive) return null
    const el = boxRef.current
    if (!el) return null
    const y = clientY - el.getBoundingClientRect().top
    let best: { line: (typeof alertLines)[number]; d: number } | null = null
    for (const l of alertLines) {
      const ly = priceToY(l.value)
      if (ly == null) continue
      const d = Math.abs(ly - y)
      if (d <= 6 && (!best || d < best.d)) best = { line: l, d }
    }
    return best?.line ?? null
  }
  const describe = (a: Partial<Alert>) =>
    `${displayCode(alertCode ?? '')} ${(a.reminder_type ?? '').includes('DOWN') ? '≤' : '≥'} ${money(a.value ?? null)}`
  const showAlertsHere = () => {
    if (alertKey) setAlertPrefs((p) => (p[alertKey] ? p : { ...p, [alertKey]: true }))
  }
  const applyAlertChange = (c: AlertChange) => {
    if (c.kind === 'added') setAlertEdits((e) => ({ ...e, added: [...e.added, c.alert] }))
    else if (c.kind === 'removed' && c.alert.key)
      setAlertEdits((e) => ({ ...e, byKey: { ...e.byKey, [c.alert.key as string]: { deleted: true } } }))
    else if (c.kind === 'patched' && c.alert.key)
      setAlertEdits((e) => ({
        ...e,
        byKey: { ...e.byKey, [c.alert.key as string]: { ...e.byKey[c.alert.key as string], ...c.patch } },
      }))
    refreshAlerts()
  }

  const quickAddAlert = async (price: number, lineLabel?: string | null) => {
    if (!alertCode || blockedOffline()) return
    setAlertMenu(null)
    const reminder_type = dirFor(price)
    const note = lineLabel !== undefined ? `Line${lineLabel ? `: ${lineLabel}` : ''}` : 'Set from chart'
    try {
      const made = await createAlert({ code: alertCode, reminder_type, freq: 'ONCE', value: price, note: note.slice(0, 60) })
      applyAlertChange({ kind: 'added', alert: { ...made, last_price: made.last_price ?? lastClose } })
      showAlertsHere()
      pushToast(`Alert set \u00b7 ${describe({ reminder_type, value: price })}`, { tone: 'success' })
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    }
  }

  const moveAlert = async (a: Alert, price: number) => {
    if (!alertCode || !a.key || blockedOffline()) return
    const wasType = a.reminder_type ?? 'PRICE_UP'
    // Only the plain price conditions follow the geometry; a bid/ask alert keeps its type.
    const reminder_type = wasType.startsWith('PRICE_') ? dirFor(price) : wasType
    const patch = { value: price, reminder_type }
    applyAlertChange({ kind: 'patched', alert: a, patch })
    try {
      await updateAlert(a.key, alertCode, {
        value: price,
        reminder_type,
        freq: a.freq ?? 'ONCE',
        note: a.note ?? '',
      })
      const flipped = reminder_type !== wasType
      pushToast(
        `Alert moved \u00b7 ${displayCode(alertCode)} ${money(a.value)} \u2192 ${money(price)}` +
          (flipped ? ` \u2014 now fires on the way ${reminder_type === 'PRICE_UP' ? 'up' : 'down'}` : ''),
        { tone: 'success' },
      )
    } catch (e) {
      applyAlertChange({ kind: 'patched', alert: a, patch: { value: a.value, reminder_type: wasType } })
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    }
  }

  const toggleAlert = async (a: Alert) => {
    if (!alertCode || !a.key || blockedOffline()) return
    setAlertMenu(null)
    const enabled = a.enabled === false
    try {
      await updateAlert(a.key, alertCode, { enabled })
      applyAlertChange({ kind: 'patched', alert: a, patch: { enabled } })
      pushToast(`${enabled ? 'Re-armed' : 'Paused'} \u00b7 ${describe(a)}`, { tone: 'success' })
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    }
  }

  const removeAlert = async (a: Alert) => {
    if (!alertCode || !a.key || blockedOffline()) return
    setAlertMenu(null)
    const ok = await confirm({
      title: 'Delete this alert?',
      message: `${describe(a)} will be removed from moomoo.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await deleteAlert(a.key, alertCode)
      applyAlertChange({ kind: 'removed', alert: a })
      pushToast(`Deleted \u00b7 ${describe(a)}`, { tone: 'success' })
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    }
  }

  /* ---- Line Alerts row: a bell on every line the chart shows ----------------
   * Fixed-price lines (Fair Value, 52W High / Low, your cost) become a moomoo
   * ONCE alert at that price, so moomoo itself notifies at once. A moving
   * average changes every day, which a moomoo alert can't follow: those are
   * app-side (/ma_alerts, checked every 5 min, like an armed trend line). Both
   * show in Stock Activity, so phone push covers them. */
  const [maAlerts, setMaAlerts] = useState<MaAlert[]>([])
  const [maBusy, setMaBusy] = useState<string | null>(null)
  const loadMaAlerts = useCallback(() => {
    if (!alertCode || simple) return
    getMaAlerts(alertCode).then(setMaAlerts, () => setMaAlerts([]))
  }, [alertCode, simple])
  useEffect(loadMaAlerts, [loadMaAlerts])
  const maAlertFor = (d: ChartMaDef) => {
    const kind = d.key.startsWith('ema') ? 'ema' : 'sma'
    return maAlerts.find((a) => a.kind === kind && a.period === d.n) ?? null
  }
  const toggleMaAlert = async (d: ChartMaDef) => {
    if (!alertCode || blockedOffline()) return
    const kind = d.key.startsWith('ema') ? 'ema' : 'sma'
    const cur = maAlertFor(d)
    setMaBusy(d.key)
    try {
      if (cur && !cur.fired_at) {
        await removeMaAlert(cur.id)
        pushToast(`Alert off · ${displayCode(alertCode)} ${d.label}`, { tone: 'success' })
      } else {
        const a = await armMaAlert(alertCode, kind, d.n)
        pushToast(
          `Alert set · ${displayCode(alertCode)} crosses ${a.dir === 'above' ? 'above' : 'below'} the ${d.label} (now ${money(a.line_at_arm)}) · checked every 5 min`,
          { tone: 'success' },
        )
        if (!maOn.has(d.key)) toggleMa(d.key)
      }
      loadMaAlerts()
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    } finally {
      setMaBusy(null)
    }
  }
  /** A fixed line's bell: set a moomoo alert at its price, or remove the one there. */
  const toggleLevelAlert = (price: number, label: string) => {
    const a = alertAt(round2(price))
    if (a) void removeAlert(a)
    else void quickAddAlert(round2(price), label)
  }

  // Drag an alert line: follows the cursor (clamped to the plot), writes on
  // release. A press that never moves is not a drag — it falls through so a
  // double-click can still open the line's menu.
  const startAlertDrag = (line: (typeof alertLines)[number], e: React.MouseEvent) => {
    const el = boxRef.current
    if (!el) return
    e.preventDefault()
    let moved = false
    let price = line.value
    const onMove = (ev: MouseEvent) => {
      const g = geomRef.current
      if (!g) return
      const y = Math.min(g.bottom, Math.max(g.top, ev.clientY - el.getBoundingClientRect().top))
      const p = round2(g.invert(y))
      if (!moved && Math.abs((priceToY(p) ?? 0) - (priceToY(line.value) ?? 0)) < 3) return
      moved = true
      price = p
      setAlertDrag({ key: line.key, price: p })
      document.body.style.cursor = 'ns-resize'
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      setAlertDrag(null)
      if (moved && Math.abs(price - line.value) >= 0.005) void moveAlert(line.alert, price)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  /* ---- your own horizontal lines, dragged to a new price ----------------
   *
   * Same gesture as an alert line: press on the line, drag, let go — the new
   * price saves (and an alert set on it moves too, via patchLine). A press that
   * never moves is a click: it selects the line and opens its editor. Only the
   * lines YOU drew move; fair value, Morningstar, your cost, the 52-week marks
   * and strategy levels are facts, so they stay fixed. */
  const [lineDrag, setLineDrag] = useState<{ id: number; price: number } | null>(null)
  const hitDrawing = (clientY: number) => {
    if (!drawingsCode || tool !== 'none') return null
    const el = boxRef.current
    if (!el) return null
    const y = clientY - el.getBoundingClientRect().top
    let best: { d: ChartDrawing; dist: number } | null = null
    for (const d of shownDrawings) {
      if (d.kind === 'trendline') continue
      const ly = priceToY(d.price)
      if (ly == null) continue
      const dist = Math.abs(ly - y)
      if (dist <= 6 && (!best || dist < best.dist)) best = { d, dist }
    }
    return best?.d ?? null
  }
  const startLineDrag = (line: ChartDrawing, e: React.MouseEvent) => {
    const el = boxRef.current
    if (!el) return
    e.preventDefault()
    let moved = false
    let price = line.price
    const onMove = (ev: MouseEvent) => {
      const g = geomRef.current
      if (!g) return
      const y = Math.min(g.bottom, Math.max(g.top, ev.clientY - el.getBoundingClientRect().top))
      const p = round2(g.invert(y))
      if (!moved && Math.abs((priceToY(p) ?? 0) - (priceToY(line.price) ?? 0)) < 3) return
      moved = true
      price = p
      setLineDrag({ id: line.id, price: p })
      document.body.style.cursor = 'ns-resize'
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      setLineDrag(null)
      if (moved && Math.abs(price - line.price) >= 0.005) patchLine(line.id, { price })
      else setPicked(line.id) // a click, not a drag: open its editor
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  /* ---- working paper orders, dragged on the chart (roadmap T2) ----------
   *
   * Same gesture as an alert line: grab a blue order line, drop it at the new
   * limit. Unlike an alert it changes a live (paper) order, so the drop asks
   * before sending the modify; a refused edit snaps the line back. */
  const [orderDrag, setOrderDrag] = useState<{ id: string; price: number } | null>(null)
  const shownOrderLines = useMemo(
    () => (orderDrag ? orderLines.map((o) => (o.id === orderDrag.id ? { ...o, price: orderDrag.price } : o)) : orderLines),
    [orderLines, orderDrag],
  )
  const hitOrder = (clientY: number) => {
    if (tool !== 'none' || orderLines.length === 0) return null
    const el = boxRef.current
    if (!el) return null
    const y = clientY - el.getBoundingClientRect().top
    let best: { line: (typeof orderLines)[number]; d: number } | null = null
    for (const o of orderLines) {
      const ly = priceToY(o.price)
      if (ly == null) continue
      const d = Math.abs(ly - y)
      if (d <= 6 && (!best || d < best.d)) best = { line: o, d }
    }
    return best?.line ?? null
  }
  const moveOrder = async (o: (typeof orderLines)[number], price: number) => {
    if (blockedOffline()) return
    const side = o.side.startsWith('BUY') ? 'Buy' : 'Sell'
    const ok = await confirm({
      title: `Move this paper order?`,
      message: `${side} ${o.qty} ${displayCode(alertCode ?? '')}: limit ${money(o.price)} → ${money(price)}.`,
      confirmLabel: 'Move Order',
      cancelLabel: 'Keep',
    })
    if (!ok) return
    setOrderDrag({ id: o.id, price }) // hold the line where it was dropped while the edit lands
    try {
      await modifyPaperOrder(o.id, o.qty, price)
      pushToast(`Order moved · ${side} ${o.qty} @ ${money(price)} (paper)`, { tone: 'success' })
      window.dispatchEvent(new Event(ORDERS_CHANGED))
    } catch (e) {
      pushToast(`Order not moved: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setOrderDrag(null)
    }
  }
  const startOrderDrag = (line: (typeof orderLines)[number], e: React.MouseEvent) => {
    const el = boxRef.current
    if (!el) return
    e.preventDefault()
    let moved = false
    let price = line.price
    const onMove = (ev: MouseEvent) => {
      const g = geomRef.current
      if (!g) return
      const y = Math.min(g.bottom, Math.max(g.top, ev.clientY - el.getBoundingClientRect().top))
      const p = round2(g.invert(y))
      if (!moved && Math.abs((priceToY(p) ?? 0) - (priceToY(line.price) ?? 0)) < 3) return
      moved = true
      price = p
      setOrderDrag({ id: line.id, price: p })
      document.body.style.cursor = 'ns-resize'
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      if (moved && Math.abs(price - line.price) >= 0.005) void moveOrder(line, price)
      else setOrderDrag(null)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  /* ---- the floating ticket's levels (Quick Trade) --------------------
   *
   * While a floating order ticket for THIS ticker is open, its entry / stop /
   * target are drawn here; dragging one sends the new price back to the
   * ticket (nothing is placed until you press Place there). */
  const ticketDraft = useTicketDraft()
  const draftHere = ticketDraft && alertCode && ticketDraft.code === alertCode ? ticketDraft : null
  const [draftDrag, setDraftDrag] = useState<{ f: DraftField; price: number } | null>(null)
  const draftLines = useMemo(() => {
    if (!draftHere) return []
    const out: { f: DraftField; price: number }[] = []
    for (const f of ['entry', 'stop', 'target'] as const) {
      const v = draftDrag?.f === f ? draftDrag.price : draftHere[f]
      if (v != null && v > 0) out.push({ f, price: v })
    }
    return out
  }, [draftHere, draftDrag])
  const hitDraft = (clientY: number, reach = 7) => {
    if (tool !== 'none' || draftLines.length === 0) return null
    const el = boxRef.current
    if (!el) return null
    const y = clientY - el.getBoundingClientRect().top
    let best: { line: (typeof draftLines)[number]; d: number } | null = null
    for (const l of draftLines) {
      const ly = priceToY(l.price)
      if (ly == null) continue
      const d = Math.abs(ly - y)
      if (d <= reach && (!best || d < best.d)) best = { line: l, d }
    }
    return best?.line ?? null
  }
  // Touch: a finger that lands on one of the ticket's lines drags it (a wider
  // grab band than the mouse), instead of panning the chart. Caught in the
  // capture phase on the box, ahead of the pan / pinch handler.
  const hitDraftRef = useRef(hitDraft)
  hitDraftRef.current = hitDraft
  const hasDraft = draftLines.length > 0
  useEffect(() => {
    const el = boxRef.current
    if (!el || !hasDraft) return
    let drag: { f: DraftField; price: number; moved: boolean } | null = null
    const move = (e: TouchEvent) => {
      const g = geomRef.current
      if (!drag || !g || e.touches.length !== 1) return
      e.preventDefault()
      const y = Math.min(g.bottom, Math.max(g.top, e.touches[0].clientY - el.getBoundingClientRect().top))
      drag.price = round2(g.invert(y))
      drag.moved = true
      setDraftDrag({ f: drag.f, price: drag.price })
    }
    const end = () => {
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', end)
      window.removeEventListener('touchcancel', end)
      if (drag?.moved) nudgeTicket(drag.f, drag.price)
      drag = null
      setTimeout(() => setDraftDrag(null), 60)
    }
    const begin = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      const hit = hitDraftRef.current(e.touches[0].clientY, 16)
      if (!hit) return
      e.stopImmediatePropagation() // not a pan
      e.preventDefault()
      drag = { f: hit.f, price: hit.price, moved: false }
      setDraftDrag({ f: hit.f, price: hit.price })
      window.addEventListener('touchmove', move, { passive: false })
      window.addEventListener('touchend', end)
      window.addEventListener('touchcancel', end)
    }
    el.addEventListener('touchstart', begin, { capture: true, passive: false })
    return () => {
      el.removeEventListener('touchstart', begin, { capture: true })
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', end)
      window.removeEventListener('touchcancel', end)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasDraft, maxed])
  const startDraftDrag = (line: (typeof draftLines)[number], e: React.MouseEvent) => {
    const el = boxRef.current
    if (!el) return
    e.preventDefault()
    let moved = false
    let price = line.price
    const onMove = (ev: MouseEvent) => {
      const g = geomRef.current
      if (!g) return
      const y = Math.min(g.bottom, Math.max(g.top, ev.clientY - el.getBoundingClientRect().top))
      const p = round2(g.invert(y))
      if (!moved && Math.abs((priceToY(p) ?? 0) - (priceToY(line.price) ?? 0)) < 3) return
      moved = true
      price = p
      setDraftDrag({ f: line.f, price: p })
      document.body.style.cursor = 'ns-resize'
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      if (moved) nudgeTicket(line.f, price)
      // hold the line where it was dropped until the ticket republishes it
      setTimeout(() => setDraftDrag(null), 60)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // Mouse on the price-axis strip (left of the plot): drag up = stretch the
  // scale (zoom in on price), down = squeeze it (see more range), around the
  // middle of what's shown. Double-click there = back to auto-fit.
  const onAxis = (clientX: number, clientY: number) => {
    const el = boxRef.current
    const g = geomRef.current
    if (!el || !g || !zoomable) return false
    const r = el.getBoundingClientRect()
    const x = clientX - r.left
    const y = clientY - r.top
    return x < g.left && y >= g.top && y <= g.bottom
  }
  const startAxisScale = (e: React.MouseEvent) => {
    const y0 = yViewRef.current ?? shownY()
    if (!y0) return
    e.preventDefault()
    const startY = e.clientY
    const onMove = (ev: MouseEvent) => {
      const f = Math.exp((ev.clientY - startY) * 0.006)
      const mid = (y0[0] + y0[1]) / 2
      const half = ((y0[1] - y0[0]) / 2) * f
      poke()
      commitY(clampYRef.current(mid - half, mid + half))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'ns-resize'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  // A line beats the price axis inside its grab band: a line's tag sits over
  // the axis, and pressing it is how you grab or edit the line. Anywhere else
  // on the axis still scales price.
  const onBoxMouseDown = (e: React.MouseEvent) => {
    if (e.button === 0) {
      const d = hitDraft(e.clientY)
      if (d) {
        startDraftDrag(d, e)
        return // the ticket's own line, not a pan
      }
    }
    if (e.button === 0 && canWrite) {
      const orderHit = hitOrder(e.clientY)
      if (orderHit) {
        startOrderDrag(orderHit, e)
        return // an order line, not a pan
      }
      const hit = hitAlert(e.clientY)
      if (hit) {
        startAlertDrag(hit, e)
        return // an alert line, not a pan
      }
    }
    if (e.button === 0) {
      const line = hitDrawing(e.clientY)
      if (line) {
        startLineDrag(line, e)
        return // your own line, not a pan
      }
    }
    if (e.button === 0 && onAxis(e.clientX, e.clientY)) {
      startAxisScale(e)
      return // the price axis, not a pan
    }
    // Switch to the light chart on the PRESS, not on the first move: the
    // switch is one full re-render (~150 ms on a long chart), and paid here it
    // lands before the hand moves instead of as a jolt at the start of the pan.
    if (e.button === 0 && zoomable) poke()
    onGrab(e)
  }
  // Show the line is grabbable before you grab it.
  const onBoxHover = (e: React.MouseEvent) => {
    const el = boxRef.current
    if (!el || alertDrag || orderDrag || lineDrag || draftDrag || dragRef.current) return
    const hit = hitDraft(e.clientY) ?? (canWrite ? hitOrder(e.clientY) ?? hitAlert(e.clientY) : null) ?? hitDrawing(e.clientY) ?? onAxis(e.clientX, e.clientY)
    el.style.cursor = hit ? 'ns-resize' : ''
  }
  const onBoxDoubleClick = (e: React.MouseEvent) => {
    const hit = alertsInteractive ? hitAlert(e.clientY) : null
    if (!hit && onAxis(e.clientX, e.clientY)) {
      setYNow(null) // double-click the price axis = auto-fit again
      return
    }
    if (!alertsInteractive) return
    const el = boxRef.current
    const g = geomRef.current
    if (!el || !g) return
    const r = el.getBoundingClientRect()
    // an alert's tag over the axis opens its menu too, placed at the plot's edge
    const x = hit ? Math.max(g.left, e.clientX - r.left) : e.clientX - r.left
    const y = e.clientY - r.top
    if (y < g.top || y > g.bottom || (!hit && x < g.left) || x > g.right) return
    setAlertMenu({ x, y, price: round2(hit ? hit.value : g.invert(y)), alert: hit?.alert ?? null })
  }

  useEffect(() => {
    setPicked(null)
    setMeasure(initialMeasure)
    setTool('none')
    if (!drawingsCode) return setDrawings([])
    let live = true
    getChartDrawings(drawingsCode)
      // + a line a level chip is still saving (the chart opened mid-save)
      .then((d) => live && setDrawings([...d, ...pendingLines(drawingsCode).map(draftLine)]))
      .catch(() => live && setDrawings([]))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawingsCode])

  // A level chip is saving a line on this ticker: draw it now, the real one
  // replaces it when the save (which also arms its alert) comes back.
  useEffect(() => {
    if (!drawingsCode) return
    return onLinePending((d) => {
      if (d.code.toUpperCase() !== drawingsCode.toUpperCase()) return
      setHideDrawings(false)
      setDrawings((cur) => [...cur, draftLine(d)])
    })
  }, [drawingsCode])

  // A source's level chip saved a line on this ticker: show it without a reload.
  useEffect(() => {
    if (!drawingsCode) return
    return onLevelAdded(({ code, what }) => {
      if (what === 'line' && code.toUpperCase() === drawingsCode.toUpperCase()) {
        setHideDrawings(false)
        getChartDrawings(drawingsCode).then(setDrawings).catch(() => {})
      }
    })
  }, [drawingsCode])

  // Re-seed the pre-drawn measure when the caller hands over a new one (e.g. a
  // different scored call). Caller memoizes it so this fires only on a real change.
  useEffect(() => {
    setMeasure(initialMeasure)
  }, [initialMeasure])

  // Optimistic on purpose: a line must appear under the cursor the instant you
  // click it. The reload on failure is what keeps the view honest if the write
  // didn't land.
  const reload = () => {
    if (drawingsCode) getChartDrawings(drawingsCode).then(setDrawings).catch(() => {})
  }
  const r2 = (v: number) => Math.round(v * 100) / 100
  const addDrawing = (body: Parameters<typeof createChartDrawing>[0]) => {
    if (blockedOffline()) return
    setTool('none')
    setHideDrawings(false)
    createChartDrawing(body)
      .then((d) => {
        setDrawings((cur) => [...cur, d])
        setPicked(d.id) // straight into the editor, so naming it is one step
        refreshDrawings()
        // every new line comes with a cross alert (server side)
        if (d.auto_alert) {
          const armed = /^[≥≤]/.test(d.auto_alert)
          if (armed) refreshAlerts()
          pushToast(armed ? `Line saved · alert ${d.auto_alert}` : `Line saved · ${d.auto_alert}`, { tone: armed ? 'success' : 'info' })
        }
      })
      .catch(reload)
  }
  const placeLine = (price: number, color = penColor) => {
    if (!drawingsCode) return
    addDrawing({ code: drawingsCode, price: r2(price), color, style: penStyle, label: autoLabel(color, null) })
  }
  const placeTrend = (t: { date1: string; date2: string; price1: number; price2: number }) => {
    if (!drawingsCode) return
    addDrawing({
      code: drawingsCode,
      kind: 'trendline',
      price: r2(t.price1),
      price2: r2(t.price2),
      date1: t.date1,
      date2: t.date2,
      color: penColor,
      style: penStyle,
      label: autoLabel(penColor, null),
    })
  }
  const patchLine = (
    id: number,
    body: {
      price?: number
      price2?: number
      date1?: string
      date2?: string
      color?: string
      style?: string
      label?: string | null
    },
  ) => {
    if (blockedOffline()) return
    // An alert set on a horizontal line moves with it, so the level you see
    // and the level that fires never drift apart.
    const before = drawings.find((d) => d.id === id)
    if (body.price != null && before && before.kind !== 'trendline') {
      const linked = alertAt(before.price)
      if (linked && body.price !== before.price) void moveAlert(linked, body.price)
    }
    setDrawings((cur) => cur.map((d) => (d.id === id ? { ...d, ...body } as ChartDrawing : d)))
    // A moved trend line with a live alert re-arms from today's price, so the
    // side it fires on matches where the line now is.
    const moved = body.price != null || body.price2 != null || body.date1 != null || body.date2 != null
    if (moved && before?.kind === 'trendline' && before.alert && !before.alert.fired_at) {
      updateChartDrawing(id, body)
        .then(() => armTrend(id))
        .catch(reload)
      if (body.color) setPenColor(body.color)
      if (body.style) setPenStyle(body.style)
      return
    }
    // Recolouring a line also sets the pen, so the next one you draw comes out
    // the colour you last chose — the toolbar no longer carries a picker.
    if (body.color) setPenColor(body.color)
    if (body.style) setPenStyle(body.style)
    updateChartDrawing(id, body).catch(reload)
  }
  const armTrend = (id: number) =>
    armTrendAlert(id)
      .then((d) => setDrawings((cur) => cur.map((x) => (x.id === id ? d : x))))
      .catch((e: Error) => pushToast(`Couldn't set the trend-line alert: ${e.message}`, { tone: 'error' }))
  const disarmTrend = (id: number) =>
    disarmTrendAlert(id)
      .then((d) => setDrawings((cur) => cur.map((x) => (x.id === id ? d : x))))
      .catch(reload)
  /** A line's own moomoo alert (the one armed with it, noted "Line…") goes
   *  with it. An alert set by hand at the same price stays. */
  const dropLineAlert = (d: ChartDrawing | undefined) => {
    if (!d || d.kind !== 'hline' || !alertCode) return Promise.resolve()
    const a = alertAt(d.price)
    // the line's own alert ("Line…"), or the one set from the same source level
    // ("Ridge 入场 160 · 11-05" for the line labelled "Ridge 入场")
    const note = a?.note ?? ''
    const mine = note.startsWith('Line') || (!!d.label && note.startsWith(d.label))
    if (!a?.key || !mine) return Promise.resolve()
    // hide its alert line now, with the line: the moomoo delete takes a moment
    // and the alert used to linger on the chart until it came back
    const key = a.key
    setAlertEdits((e) => ({ ...e, byKey: { ...e.byKey, [key]: { ...e.byKey[key], deleted: true } } }))
    return deleteAlert(key, alertCode)
      .then(() => refreshAlerts())
      .catch(() => {
        // not deleted after all: show it again
        setAlertEdits((e) => {
          const byKey = { ...e.byKey }
          delete byKey[key]
          return { ...e, byKey }
        })
        pushToast("Couldn't delete the line's alert - it is still set", { tone: 'error' })
      })
  }
  const removeLine = (id: number) => {
    if (blockedOffline()) return
    const gone = drawings.find((d) => d.id === id)
    setDrawings((cur) => cur.filter((d) => d.id !== id))
    if (picked === id) setPicked(null)
    // the line and its alert leave together, at once (the alert used to wait
    // for the line's delete to come back first)
    void dropLineAlert(gone)
    deleteChartDrawing(id)
      .then(() => refreshDrawings())
      .catch(reload)
  }
  const clearLines = async () => {
    if (blockedOffline()) return
    const n = drawings.length
    if (
      !(await confirm({
        title: `Remove ${n} line${n > 1 ? 's' : ''}?`,
        message: 'Every level you drew on this ticker will be deleted, with the alerts they set. This cannot be undone.',
        confirmLabel: 'Delete all',
        tone: 'danger',
      }))
    )
      return
    const all = drawings
    const ids = all.map((d) => d.id)
    setDrawings([])
    setPicked(null)
    await Promise.allSettled(ids.map((id) => deleteChartDrawing(id)))
    await Promise.allSettled(all.map((d) => dropLineAlert(d)))
    refreshDrawings()
    reload()
  }
  // Insight lines the source has since turned against, grouped per source:
  // one notice above the chart with a one-tap removal (Keep hides it for these
  // lines on this device).
  const [keptStale, setKeptStale] = useLocalState<number[]>('chart.keptStaleLines', [])
  const staleGroups = (() => {
    const g = new Map<string, ChartDrawing[]>()
    for (const d of shownDrawings) {
      if (d.stale?.kind !== 'contradicted' || keptStale.includes(d.id) || !d.origin) continue
      const k = `${d.origin.source}|${d.origin.date ?? ''}`
      g.set(k, [...(g.get(k) ?? []), d])
    }
    return [...g.values()]
  })()
  const removeStale = async (lines: ChartDrawing[]) => {
    if (blockedOffline()) return
    const ids = new Set(lines.map((d) => d.id))
    setDrawings((cur) => cur.filter((d) => !ids.has(d.id)))
    if (picked != null && ids.has(picked)) setPicked(null)
    await Promise.allSettled(lines.map((d) => deleteChartDrawing(d.id)))
    await Promise.allSettled(lines.map((d) => dropLineAlert(d)))
    refreshDrawings()
    pushToast(`Removed ${lines.length} outdated line${lines.length > 1 ? 's' : ''}`, { tone: 'success' })
  }
  const pickedDrawing = drawings.find((d) => d.id === picked) ?? null
  /** The active moomoo price alert sitting on a drawn level (same price to the
   *  cent) — that match is the whole link, so an alert set from the Alerts
   *  page at the same level counts too. */
  function alertAt(price: number) {
    return (
      effectiveAlerts.find(
        (a) =>
          a.enabled !== false &&
          a.value != null &&
          (a.reminder_type ?? '').startsWith('PRICE_') &&
          Math.abs(a.value - price) < 0.005,
      ) ?? null
    )
  }

  // A trend line is pinned to two BARS, so unlike a price level it has to be
  // clipped to the visible window: Recharts can't map a date that isn't in the
  // current slice (it yields NaN), and simply dropping the line the moment one
  // end scrolls away would make it vanish exactly when you zoom in to study it.
  // So the price where the line crosses the window edge is interpolated and the
  // segment is drawn between the visible ends instead.
  //
  // Anchors are matched to the NEAREST bar, not by exact date: a trend line
  // drawn on the daily has 'YYYY-MM-DD' anchors that don't exist verbatim in an
  // intraday series, and snapping to the closest bar is what every platform
  // does rather than hiding the drawing on other timeframes.
  const trendSegments = useMemo(() => {
    const trends = shownDrawings.filter(
      (d) => d.kind === 'trendline' && d.date1 && d.date2 && d.price2 != null,
    )
    if (trends.length === 0 || data.length === 0) return []
    const ms = (d: string) => Date.parse(d.length > 10 ? d.replace(' ', 'T') : d)
    const stamps = data.map((r) => ms(r.date))
    const near = (date: string): number => {
      const t = ms(date)
      if (!Number.isFinite(t)) return -1
      let lo = 0
      let hi = data.length - 1
      if (t <= stamps[lo]) return lo
      if (t >= stamps[hi]) return hi
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1
        if (stamps[mid] <= t) lo = mid
        else hi = mid
      }
      return t - stamps[lo] <= stamps[hi] - t ? lo : hi
    }
    const vs = view ? view.start : 0
    const ve = view ? view.end : data.length - 1
    const out: { d: ChartDrawing; x1: string; y1: number; x2: string; y2: number }[] = []
    for (const d of trends) {
      const i1 = near(d.date1 as string)
      const i2 = near(d.date2 as string)
      if (i1 < 0 || i2 < 0 || i1 === i2) continue
      const lo = Math.min(i1, i2)
      const hi = Math.max(i1, i2)
      if (hi < vs || lo > ve) continue // entirely off screen
      const a = Math.max(lo, vs)
      const b = Math.min(hi, ve)
      const at = (i: number) => d.price + ((d.price2 as number) - d.price) * ((i - i1) / (i2 - i1))
      out.push({ d, x1: data[a].date, y1: at(a), x2: data[b].date, y2: at(b) })
    }
    return out
  }, [drawings, hideDrawings, data, view]) // eslint-disable-line react-hooks/exhaustive-deps

  // While actively panning/zooming we shed only the overlays that are costly
  // to redraw — the trade legs (20-plus ReferenceLines), the fill-marker dot
  // lines, measures, the tooltip / crosshair capture and the drag handles.
  // Everything you read the chart BY stays put: the moving averages,
  // Bollinger bands, 52-week lines, your drawings and trend lines, alerts,
  // fair value and the position / trade levels (measured 2026-10-14: keeping
  // them costs ~1-2 ms a frame, well inside a 16 ms frame, and they no longer
  // blink out). Full detail snaps back ~160 ms after you let go.
  // `poke()` is called from the wheel/drag handlers; it flips the flag on once
  // (not per frame) and arms an idle timer to flip it back.
  const interactingRef = useRef(false)
  const [interacting, setInteracting] = useState(false)
  const idleTimer = useRef<number | null>(null)
  const poke = () => {
    if (!interactingRef.current) {
      interactingRef.current = true
      setInteracting(true)
    }
    if (idleTimer.current != null) clearTimeout(idleTimer.current)
    // Full detail comes back 160 ms after the last move - but NOT while the
    // mouse is still held: one slow frame (a GC, a long chart) used to flip it
    // back mid-drag, and that full re-render made the next frame slow too, so
    // a long chart stuttered in a loop. Held = keep waiting.
    const settle = () => {
      if (dragRef.current) {
        idleTimer.current = window.setTimeout(settle, 160)
        return
      }
      interactingRef.current = false
      setInteracting(false)
    }
    idleTimer.current = window.setTimeout(settle, 160)
  }
  useEffect(
    () => () => {
      if (idleTimer.current != null) clearTimeout(idleTimer.current)
    },
    [],
  )
  const lite = zoomable && interacting

  /* Compact layout — the Quick-view drawer (`simple`) or any narrow box.
   * The plot gets back what the chrome was taking: a smaller axis font, a
   * left axis sized to its own labels, almost no right margin, and no
   * right-hand % axis (its numbers are still on the crosshair read-out on
   * the full page; at this width it was 52px of a ~400px panel). */
  const narrow = useNarrow(boxRef)
  const tight = simple || narrow

  // Trade legs whose entry OR exit bar is scrolled out of the window can't be
  // mapped to an x coordinate (Recharts yields NaN and warns) — only draw legs
  // that sit entirely inside the visible slice.
  const visibleDates = useMemo(() => new Set(viewData.map((r) => r.date)), [viewData])
  // Derive trade legs from the buy/sell fills by FIFO-pairing each sell with the
  // earliest still-open buy — a round-trip drawn as one entry→exit line, green if
  // it closed up, red if down. Only when the chart didn't get explicit segments
  // (the backtest passes its own); user-dismissable via the Trades toggle.
  // Paired by SHARES: one sell that closes two buys links back to both (a
  // buy + an add, sold together, used to leave the add unlinked); a partial
  // sell links to the lots it ate into. With no share counts at all, a sell
  // closes every buy still open.
  const fillSegments = useMemo<TradeSegment[]>(() => {
    if (onFillSelect || segments.length) return []
    const keys = data.map((r) => r.date)
    const sorted = [...fills].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    const shares = (f: FillMarker) => f.qty ?? f.pairQty ?? null
    const open: { f: FillMarker; left: number | null }[] = []
    const segs: TradeSegment[] = []
    const link = (b: FillMarker, f: FillMarker) => {
      // drawn between the BARS the two fills sit on (a timed fill → its bar)
      const x1 = fillBarKey(keys, b.date, intraday)
      const x2 = fillBarKey(keys, f.date, intraday)
      if (x1 && x2) segs.push({ x1, y1: b.price, x2, y2: f.price, color: f.price >= b.price ? UP : DOWN })
    }
    for (const f of sorted) {
      if (f.side === 'BUY') {
        open.push({ f, left: shares(f) })
        continue
      }
      if (!open.length) continue // a sell with no matching buy in view — nothing to connect
      let need = shares(f)
      if (need == null || open.some((o) => o.left == null)) {
        for (const o of open) link(o.f, f) // no counts: it closes them all
        open.length = 0
        continue
      }
      while (need > 1e-9 && open.length) {
        const o = open[0]
        link(o.f, f)
        const used = Math.min(need, o.left as number)
        o.left = (o.left as number) - used
        need -= used
        if ((o.left as number) <= 1e-9) open.shift()
      }
    }
    return segs
  }, [fills, segments, onFillSelect, data, intraday])
  const shownSegments = useMemo(() => {
    const all = [...segments, ...(showTradeLines ? fillSegments : [])]
    return all.filter((s) => visibleDates.has(s.x1) && visibleDates.has(s.x2))
  }, [segments, fillSegments, showTradeLines, visibleDates])
  // The selected trade's plan, pre-derived. Note the reference components below
  // are rendered as DIRECT children of the chart (not wrapped in a fragment) —
  // Recharts only scans its own immediate children for ReferenceArea/Line, so a
  // fragment would silently hide them (same rule as the trade legs above).
  const lv = useMemo(() => {
    if (!levels) return null
    // A trade may lack some levels (no fixed target, no moved stop, no peak) —
    // those come through as null/NaN. `moved` only counts when exitStop is a
    // real number different from the stop, so a missing exitStop never fabricates
    // a NaN trailing line. R rungs need a finite entry+stop.
    const moved = fin(levels.exitStop) && fin(levels.stop) && Math.abs(levels.exitStop - levels.stop) > 1e-6
    const isBE = fin(levels.exitStop) && fin(levels.entry) && Math.abs(levels.exitStop - levels.entry) < 1e-6
    const dir = (levels.target ?? levels.entry) >= levels.entry ? 1 : -1
    const r = fin(levels.entry) && fin(levels.stop) ? Math.abs(levels.entry - levels.stop) : NaN
    const r1 = levels.entry + dir * r
    const r2 = levels.entry + dir * 2 * r
    return { ...levels, moved, isBE, r1, r2 }
  }, [levels])
  const lvInView = !!lv && visibleDates.has(lv.x1) && visibleDates.has(lv.x2)

  const marks = useMemo<ChartMark[]>(() => {
    const out: ChartMark[] = []
    if (lite) return out
    const byDate = new Map(viewData.map((r) => [r.date, r]))
    const below = new Map<string, number>()
    const above = new Map<string, number>()
    const slot = (m: Map<string, number>, d: string) => {
      const k = m.get(d) ?? 0
      m.set(d, k + 1)
      return k
    }
    for (const sg of sigRows ?? []) {
      if (!sigOn.has(sg.strategy)) continue
      const row = byDate.get(sg.date)
      if (!row || row.close == null) continue
      const meta = SIG_BY_ID[sg.strategy]
      const long = sg.direction === 'LONG'
      const picked = pickedSig?.date === sg.date && pickedSig.strategy === sg.strategy
      out.push({
        key: `s-${sg.strategy}-${sg.date}-${sg.direction}`,
        date: sg.date,
        price: long ? row.l : row.h,
        side: long ? 'below' : 'above',
        color: meta.color,
        text: meta.short + (sg.strategy === 'bounce' && sg.ema ? sg.ema : '') + (long ? '' : '↓'),
        shape: 'tri',
        stack: slot(long ? below : above, sg.date),
        faded: !sg.valid && !picked,
        title:
          `${meta.label}${long ? '' : ' (short)'} · ${fmtBarLabel(sg.date)}\n${sg.note}\n` +
          `Entry ${sg.entry != null ? money(sg.entry) : '—'} · Stop ${sg.stop != null ? money(sg.stop) : '—'} · Target ${sg.target != null ? money(sg.target) : '—'}\n` +
          (sg.valid ? '✓ Every rule held' : 'Faded: the pattern formed but a context rule was missing') +
          '\nClick to draw its plan',
        onClick: () => setPickedSig((cur) => (cur && cur.date === sg.date && cur.strategy === sg.strategy ? null : sg)),
      })
    }
    if (candleOn)
      for (const h of hitRows ?? []) {
        const row = byDate.get(h.date)
        if (!row || row.close == null) continue
        const bull = h.direction === 'bullish'
        out.push({
          key: `c-${h.key}-${h.date}`,
          date: h.date,
          price: bull ? row.l : row.h,
          side: bull ? 'below' : 'above',
          color: bull ? UP : DOWN,
          text: '',
          shape: 'dot',
          stack: slot(bull ? below : above, h.date),
          faded: !h.strong,
          title: `${h.name_en} — ${bull ? 'bullish' : 'bearish'} candle pattern${h.strong ? ' (strong)' : ''}\nLearn → Candlestick Patterns explains how to trade it`,
        })
      }
    return out
  }, [lite, viewData, sigRows, sigOn, pickedSig, candleOn, hitRows])

  const hasMa = (k: string) => data.some((r) => r[k] != null)
  const autoFit = useMemo<{ domain: [number, number] | [string, string]; band: [number, number] | null }>(() => {
    // Fit candles / MAs / a selected trade's stop+target so none is ever clipped.
    // Always resolve to explicit numeric bounds (even a plain line) so the right
    // percent axis can be the exact linear image of this domain and stay aligned.
    if (viewData.length === 0) return { domain: ['auto', 'auto'], band: null }
    let lo = Infinity
    let hi = -Infinity
    // Only FINITE values may move the bounds — a single NaN/undefined (e.g. a
    // warm-up MA, or a trade level a stop hasn't set) would otherwise poison
    // Math.min/max and collapse the whole domain to NaN (blank chart).
    const take = (v: unknown) => {
      if (typeof v === 'number' && Number.isFinite(v)) {
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
    }
    for (const r of viewData) {
      if (type === 'candle') {
        take(r.l)
        take(r.h)
      } else {
        take(r.close)
      }
      for (const d of maDefs) if (maOn.has(d.key)) take(r[d.key])
      // Bollinger bands can sit outside the candle range — keep them on-screen.
      if (bbOn) {
        take(r.bbU)
        take(r.bbL)
      }
    }
    // Keep the selected trade's plan on-screen — its stop or target may sit
    // outside the price action of the framed window.
    if (lv) {
      take(lv.stop)
      take(lv.target)
      take(lv.peak)
      take(lv.exitStop)
      if (showR) {
        take(lv.r1)
        take(lv.r2)
      }
    }
    if (pickedSig) {
      take(pickedSig.entry)
      take(pickedSig.stop)
      take(pickedSig.target)
    }
    if (pos && posLv) {
      take(pos.stop)
      take(posLv.t[1])
    }
    // a level you asked to see ("Show on Chart") is always in view
    if (focusLevel) take(focusLevel.price)
    // ...and so is a box the caller pre-drew (a pattern's target, a call's horizons)
    for (const m of staticMeasures) {
      take(m.price1)
      take(m.price2)
    }
    if (draftHere) for (const v of [draftHere.entry, draftHere.stop, draftHere.target]) if (v != null && v > 0) take(v)
    if (pattern) {
      take(pattern.target)
      take(pattern.stop)
      for (const p of pattern.points) take(p.p)
    }
    // Context levels (fair values, ±SD, your cost, alerts, working orders, the
    // 52-week marks) only stretch the fit while they're NEAR the price action:
    // on a 15m chart a fair value 160% away used to squash two weeks of candles
    // into a sliver. A level within reach still extends the scale; one further
    // out is hidden and listed as an off-scale tag instead (fitBand / offScale).
    let band: [number, number] | null = null
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      const reach = Math.max((hi - lo) * 0.75, ((hi + lo) / 2) * 0.04)
      band = [lo - reach, hi + reach]
      const near = (v: unknown) => {
        if (typeof v === 'number' && Number.isFinite(v) && v >= band![0] && v <= band![1]) take(v)
      }
      if (showFairValue && fairValue != null) near(fairValue)
      if (showCost && costBasis) near(costBasis.price)
      if (showMsFair && msFairValue != null) near(msFairValue)
      if (sdOn) for (const l of sdLines) near(l.price)
      if (showAlerts) for (const l of alertLines) if (!l.paused) near(l.value)
      for (const o of orderLines) near(o.price)
      if (show52) {
        near(hi52)
        near(lo52)
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { domain: ['auto', 'auto'], band: null }
    const pad = (hi - lo) * 0.04 || 1
    return { domain: [lo - pad, hi + pad], band }
  }, [type, viewData, maOn, lv, showR, bbOn, showFairValue, fairValue, showMsFair, msFairValue, sdOn, sdLines, showCost, costBasis, showAlerts, alertLines, orderLines, show52, hi52, lo52, pickedSig, pos, posLv, focusLevel, staticMeasures, pattern, draftHere])
  // A hand-set price scale replaces the fit; the levels that normally stretch
  // the fit (alerts, orders, fair value...) then simply clip at the edge.
  const autoDomain = autoFit.domain
  const domain: [number, number] | [string, string] = yView ?? autoDomain
  const yManual = yView != null
  // a context level only extends the fit while it's near the price (autoFit.band)
  const fitBand = autoFit.band
  const ovFor = (v: number): 'hidden' | 'extendDomain' =>
    yManual || !fitBand || v < fitBand[0] || v > fitBand[1] ? 'hidden' : 'extendDomain'
  // the switched-on levels that sit off the fitted scale, tagged at the plot's edge
  const offScale = useMemo(() => {
    if (yManual || !fitBand) return [] as { label: string; value: number; up: boolean; color: string }[]
    const out: { label: string; value: number; up: boolean; color: string }[] = []
    const add = (label: string, v: number | null | undefined, color: string) => {
      if (v != null && Number.isFinite(v) && (v < fitBand[0] || v > fitBand[1])) out.push({ label, value: v, up: v > fitBand[1], color })
    }
    if (showFairValue) add('Fair Value', fairValue, FAIR)
    if (showMsFair) add('Morningstar', msFairValue, MSTAR)
    if (showCost && costBasis) add('Cost', costBasis.price, '#9aa4ae')
    if (showAlerts) for (const l of alertLines) if (!l.paused) add('Alert', l.value, '#ec6fae')
    for (const o of orderLines) add('Order', o.price, '#3987e5')
    if (show52) {
      add('52W High', hi52, '#9aa4ae')
      add('52W Low', lo52, '#9aa4ae')
    }
    return out
  }, [yManual, fitBand, showFairValue, fairValue, showMsFair, msFairValue, showCost, costBasis, showAlerts, alertLines, orderLines, show52, hi52, lo52])
  // The numeric range on screen right now - where every price gesture starts.
  const shownY = (): [number, number] | null =>
    typeof domain[0] === 'number' && typeof domain[1] === 'number' ? [domain[0], domain[1]] : null
  shownYRef.current = shownY

  // Left axis: nice round price ticks fitted to what's framed — clean, evenly-
  // spaced levels that densify (and gain decimals) as you zoom in. Right axis:
  // the same range as a % move from the first visible bar (TradingView "Percent"
  // scale) — pixel-aligned because it's the linear image of the SAME domain.
  const { yAxis, pctAxis, pctBase } = useMemo(() => {
    let lo = typeof domain[0] === 'number' ? (domain[0] as number) : Infinity
    let hi = typeof domain[1] === 'number' ? (domain[1] as number) : -Infinity
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      lo = Infinity
      hi = -Infinity
      for (const r of viewData) {
        const a = type === 'candle' ? r.l : r.close
        const b = type === 'candle' ? r.h : r.close
        if (a < lo) lo = a
        if (b > hi) hi = b
      }
    }
    const base = viewData.length ? viewData[0].close : null
    return { yAxis: priceAxis(lo, hi), pctAxis: percentAxis(lo, hi, base), pctBase: base }
  }, [domain, viewData, type])
  // Month ticks, memoised: a fresh array each render made Recharts re-lay the
  // date axis on every crosshair move / drag frame (lag on the All range).
  const monthMode = !intraday && viewData.length > 130
  const dateTicks = useMemo(
    () => (monthMode ? monthTicks(viewData.map((r) => r.date)) : undefined),
    [monthMode, viewData],
  )

  // Insets shared by the price pane and every sub-pane under it.
  const leftW = tight ? fitAxisWidth(yAxis.ticks, yAxis.fmt, axisTickTight.fontSize) : 56
  const rightMargin = tight ? 4 : 12
  const showPct = !tight && !!pctAxis.domain

  // Read-outs (the crosshair price tag + the hovered MA values) always show 2
  // decimals — the axis ticks drop decimals when zoomed out, but a value the
  // user is reading off a specific bar wants full cents.
  const readout = (v: number) =>
    Math.abs(v) >= 10000
      ? `${(v / 1000).toFixed(2)}k`
      : v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  // Shared date-tick formatter for the main x-axis and the sub-panes.
  const dateFmt = intraday ? fmtIntradayTick : viewData.length <= 130 ? fmtDayTick : fmtDateTick

  // Explicit pixel height for the price pane so ResponsiveContainer always has a
  // resolved parent height (never a NaN plot). Parsed from the heightClass.
  const baseH = ((): number => {
    const hc = heightClass || 'h-64'
    let m = hc.match(/h-\[(\d+(?:\.\d+)?)rem\]/)
    if (m) return Math.round(parseFloat(m[1]) * 16)
    m = hc.match(/h-\[(\d+)px\]/)
    if (m) return parseInt(m[1], 10)
    m = hc.match(/h-(\d+)/) // Tailwind spacing: h-N = N × 4px
    if (m) return parseInt(m[1], 10) * 4
    return 384
  })()
  // Maximized: the price pane takes whatever height the window leaves after the
  // card's own header / control rows / indicator sub-panes. `fitTo` does the
  // same inside a given budget (the chart pop-up).
  const mainH = maxed && maxH ? maxH : fitTo && fitH ? fitH : baseH
  mainHRef.current = mainH

  // Non-clickable buy/sell fill marker (the stock page). The plain 4px dot was
  // hard to spot on a busy candle chart, so keep the dot but wrap it in a soft
  // colour glow so it pops. Renders nothing on bars without this fill.
  const typeToggle = (
    <div className="inline-flex rounded-full border border-hairline bg-surface p-0.5 text-xs">
      {(
        [
          ['line', 'Line'],
          ['candle', 'Candles'],
        ] as const
      ).map(([t, lbl]) => (
        <button
          key={t}
          type="button"
          aria-pressed={type === t}
          onClick={() => setType(t)}
          className={`cursor-pointer rounded-full px-2 py-0.5 font-semibold ${
            type === t ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
          }`}
        >
          {lbl}
        </button>
      ))}
    </div>
  )

  // the shaded reward / risk bands between the ticket's lines
  const draftEntryPx = draftLines.find((l) => l.f === 'entry')?.price ?? null
  const draftZones = draftEntryPx == null
    ? []
    : draftLines.filter((l) => l.f !== 'entry').map((l) => ({ f: l.f, y1: draftEntryPx, y2: l.price }))

  // Quick Trade: a floating paper ticket prefilled from what the chart shows
  // now — your Position tool box first, then a picked signal's plan, then the
  // caller's setup (a pattern, a video's levels), else a blank ticket.
  const fromChart: { plan: TicketPlan; from: string; strategyId?: string } | null =
    pos && posLv
      ? { plan: { long: posLv.dir > 0, entry: pos.entry, stop: pos.stop, target: posLv.t[1], targetR: 2 }, from: 'your Position tool (2R target)' }
      : pickedSig && pickedSig.entry != null
        ? {
            plan: { long: pickedSig.direction === 'LONG', entry: pickedSig.entry, stop: pickedSig.stop, target: pickedSig.target },
            from: `the picked ${SIG_BY_ID[pickedSig.strategy]?.short ?? 'signal'} signal`,
            strategyId: pickedSig.strategy,
          }
        : null
  // No plan anywhere: a buy still gets a stop, 1.5x the 14-bar ATR under the
  // last close (the stock page's rule), from the bars on this chart.
  const atrStop = (() => {
    const real = data.filter((r) => r.close != null && r.h != null && r.l != null)
    if (real.length < 15 || lastClose == null) return null
    let sum = 0
    for (let i = real.length - 14; i < real.length; i++) {
      const r = real[i]
      const pc = real[i - 1].close
      sum += Math.max(r.h - r.l, Math.abs(r.h - pc), Math.abs(r.l - pc))
    }
    return Math.round((lastClose - 1.5 * (sum / 14)) * 100) / 100
  })()
  const blankFrom = (side: 'BUY' | 'SELL') =>
    side === 'BUY' && atrStop != null ? 'the last price, 1.5×ATR stop' : 'the last price (no plan on the chart)'
  const quickFrom =
    fromChart?.from ??
    tradeDefault?.context ??
    (tradeDefault?.plan ? 'this setup' : blankFrom(tradeDefault?.side ?? 'BUY'))
  const quickReq = (): TicketRequest | null => {
    if (!alertCode) return null
    const base: TicketRequest = fromChart
      ? { code: alertCode, side: fromChart.plan.long ? 'BUY' : 'SELL', source: 'chart', plan: fromChart.plan, strategyId: fromChart.strategyId ?? null, timeframe }
      : tradeDefault ?? { code: alertCode, side: 'BUY', source: 'chart' }
    const stop = !base.plan && base.side === 'BUY' ? base.suggestedStop ?? atrStop : base.suggestedStop
    return { ...base, code: alertCode, lastPrice: base.lastPrice ?? lastClose, suggestedStop: stop ?? null, context: quickFrom }
  }
  const quickTradeButton = alertCode && <QuickTradeButton req={quickReq} from={quickFrom} />

  const maxButton = maximizable && (
    <button
      type="button"
      onClick={(e) => {
        if (!maxed) holdH.current = (e.currentTarget.closest('[data-chart-card]') as HTMLElement | null)?.offsetHeight ?? 0
        setMaxed((m) => !m)
      }}
      aria-pressed={maxed}
      aria-label={maxed ? 'Exit full screen' : 'Full screen'}
      title={maxed ? 'Exit full screen (Esc)' : 'Full screen'}
      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-hairline bg-surface text-ink-muted hover:border-edge hover:text-ink"
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {maxed ? (
          <path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" />
        ) : (
          <path d="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6" />
        )}
      </svg>
    </button>
  )

  // Click any EMPTY part of the control panel to show all tool rows / fewer.
  // Real controls (buttons, inputs, links, menus) keep their own clicks, and a
  // click inside a portalled popover isn't in the panel's DOM, so it never folds it.
  const onPanelClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement
    if (!e.currentTarget.contains(t)) return
    if (t.closest('button, a, input, select, textarea, label, [role="menu"], [role="dialog"], [role="listbox"]')) return
    if (window.getSelection()?.toString()) return
    setToolsOpen((o) => !o)
  }
  const hideAllButton = drawings.length > 0 && (
    <button
      type="button"
      onClick={() => setHideDrawings(!hideDrawings)}
      aria-pressed={hideDrawings}
      title={hideDrawings ? 'Show every drawing on the chart again' : 'Hide every drawing from the chart (they stay saved)'}
      // a visibility switch, not a tool or a line chip: square-ish, brand-tinted,
      // amber while the lines are hidden so the state can't be missed
      className={`ml-auto inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide transition ${
        hideDrawings
          ? 'border-warn bg-warn/20 text-warn hover:bg-warn/30'
          : 'border-brand/60 bg-brand/10 text-brand hover:bg-brand/20'
      }`}
    >
      {hideDrawings ? `👁 Show All · ${drawings.length} hidden` : '🙈 Hide All'}
    </button>
  )
  const hideTools = simple || (maxed && shortMax && !shortToolsOpen)
  const toolsButton = maxed && shortMax && !simple && (
    <button
      type="button"
      aria-pressed={shortToolsOpen}
      onClick={() => setShortToolsOpen((o) => !o)}
      className={`inline-flex cursor-pointer items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${
        shortToolsOpen ? 'border-edge bg-edge text-ink' : 'border-hairline bg-surface text-ink-muted hover:text-ink-2'
      }`}
    >
      Tools
    </button>
  )

  const fitAll = zoomable && (
            <span className="inline-flex items-center gap-2 text-[11px] text-ink-muted">
              {/* Instruction + bar count are help text — only shown with Help on.
                  Fit all is a control, so it always stays. */}
              {hintsOn && (
                <>
                  <span className="hidden sm:inline">scroll = zoom · drag = pan · drag price axis = scale</span>
                  <span className="sm:hidden">pinch = zoom · swipe = pan · drag price axis = scale</span>
                  <span className="tabular-nums">
                    {viewRealLen}/{realLen} bars
                  </span>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setViewNow(null)
                  setYNow(null)
                }}
                disabled={!zoomed && !yManual}
                title="Show every bar, price scale back to auto"
                className="cursor-pointer rounded border border-edge px-1.5 py-0.5 font-semibold text-ink-2 hover:text-ink disabled:cursor-default disabled:opacity-40"
              >
                Fit all
              </button>
            </span>
          )

  const card = (
    <ChartCard
      title={title}
      loading={loading}
      empty={data.length === 0}
      emptyText={emptyText}
      // The main pane carries its own fixed height (below); sub-panes stack under
      // it and grow the card, so ChartCard must not cap the height here.
      heightClass=""
      actions={
        <>
          {quickTradeButton}
          {/* The lite chart (phone, drawer) has no legend row, so its Alerts
              toggle sits here, beside Line / Candles. Same per-ticker choice. */}
          {simple && (alertLines.length > 0 || hitAlertLines.length > 0) && alertKey && (
            <button
              type="button"
              aria-pressed={showAlerts}
              onClick={() => setAlertPrefs((p) => ({ ...p, [alertKey]: !p[alertKey] }))}
              title={showAlerts ? 'Hide your price alert lines' : 'Show your active price alerts as lines'}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${
                showAlerts
                  ? 'border-edge bg-edge text-ink'
                  : 'border-hairline bg-surface text-ink-muted hover:text-ink-2'
              }`}
            >
              <span aria-hidden>🔔</span>
              <span className="sr-only">Alerts</span>
              {alertLines.length}
            </button>
          )}
          {/* The lite chart has no Draw row, so its Hide / Show Drawings toggle sits here. */}
          {simple && drawings.length > 0 && (
            <button
              type="button"
              aria-pressed={!hideDrawings}
              onClick={() => setHideDrawings(!hideDrawings)}
              title={hideDrawings ? 'Show your drawn lines' : 'Hide all your drawn lines (they stay saved)'}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${
                !hideDrawings
                  ? 'border-edge bg-edge text-ink'
                  : 'border-hairline bg-surface text-ink-muted hover:text-ink-2'
              }`}
            >
              <span aria-hidden>📏</span>
              <span className="sr-only">Lines</span>
              {drawings.length}
            </button>
          )}
          {/* Connect buy→sell fills with a leg (stock page etc.); hidden on the
              backtest chart, which draws its own trade segments. */}
          {!onFillSelect && fillSegments.length > 0 && (
            <button
              type="button"
              aria-pressed={showTradeLines}
              onClick={() => setShowTradeLines((v) => !v)}
              title={showTradeLines ? 'Hide the buy→sell trade lines' : 'Connect each buy to the sell that closed it'}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${
                showTradeLines
                  ? 'border-edge bg-edge text-ink'
                  : 'border-hairline bg-surface text-ink-muted hover:text-ink-2'
              }`}
            >
              Trades
            </button>
          )}
          {typeToggle}
          {toolsButton}
          {/* actionsBelow: the timeframe / range picker and Fit all sit under the
              chart instead, leaving the header to the view toggles */}
          {!actionsBelow && actions}
          {!actionsBelow && fitAll}
          {/* always the last control, so it sits top-right */}
          {maxButton}
        </>
      }
      // the lite chart (phone / drawer) always gives its controls their own,
      // wrapping row: beside the title they overflowed a phone (Alerts + Lines + Trades + Line / Candles + ⤢)
      stackHeader={simple}
      // Card padding follows `simple` only, not the measured width: the
      // padding change itself moves the width, and keying it off that
      // measurement would make it feed back into its own trigger.
      tight={simple || !!fitTo}
      // What the marks MEAN sits with the ticker, not in the chip rows: these
      // are captions, never toggles, and mixing them in among interactive
      // chips made them look clickable. In simple mode (the drawer) the fill
      // legend is dropped — no room, and it names markers the lite chart omits.
      titleExtra={
        hideTools ? null : (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {type === 'line' && <LegendChip color={SERIES} label="Close" />}
            {/* Only name a fill marker when one is actually plotted — a chart with
                no buys/sells (most tickers) shouldn't carry a "Buy fill" caption. */}
            {fills.some((f) => f.side === 'BUY') && <LegendChip color={UP} label={buyLabel} />}
            {fills.some((f) => f.side === 'SELL') && <LegendChip color={DOWN} label={sellLabel} />}
            {legendExtra}
          </span>
        )
      }
      legend={
        hideTools ? null : (
        <>
          {/* The control panel: one labelled row per job — what lines are on
              the price (Moving Averages, Levels), what panes sit under it
              (Indicators), and what your next click does (Draw). Each row's
              settings live on a labelled ⚙ button at its end. */}
          <div
            onClick={onPanelClick}
            title={toolsOpen ? 'Click an empty spot to show fewer tool rows' : 'Click an empty spot to show all tool rows (Levels, Indicators, Signals)'}
            className="@container/ctl w-full basis-full cursor-pointer rounded-lg border border-hairline bg-page/40 transition-colors hover:bg-page/60"
          >
            <ControlRow label="Averages" hint="Click a period to plot it. Solid = SMA, dashed = EMA. ⚙ Periods picks your own.">
              <MaLegend
                data={data}
                rows={viewData}
                maOn={maOn}
                toggleMa={toggleMa}
                emaDefs={emaDefs}
                smaDefs={smaDefs}
                panel={panel}
                boxRef={boxRef}
                geomRef={geomRef}
                priceFmt={readout}
              />
            </ControlRow>
            {toolsOpen && (lv || costBasis || fairValue != null || msFairValue != null || hi52 != null || ((alertLines.length > 0 || hitAlertLines.length > 0) && alertKey) || alertsInteractive) && (
              <ControlRow label="Levels" hint="Price levels drawn across the chart: fair values, your trade's R rungs, your alerts.">
                {/* R-multiple rungs — only offered while a trade's plan is on screen. */}
                {lv && (
                  <LegendChip pill color={SERIES} label="1R / 2R" dashed off={!showR} onClick={() => setShowR((v) => !v)} />
                )}
                {/* Your average cost — only while you hold it. */}
                {costBasis && (
                  <LegendChip
                    pill
                    color={COST}
                    label="Your Cost"
                    off={!showCost}
                    value={showCost ? (realMasked ? '••••' : money(costBasis.price)) : null}
                    onClick={() => setShowCost((v) => !v)}
                  />
                )}
                {/* Fair value — only offered when the ticker is in the covered set. */}
                {fairValue != null && (
                  <LegendChip
                    pill
                    color={FAIR}
                    label="Fair Value"
                    dashed
                    off={!showFairValue}
                    value={showFairValue ? money(fairValue) : null}
                    onClick={() => setShowFairValue((v) => !v)}
                  />
                )}
                {/* Banks / insurers: ±1 / 2 SD around the fair value. */}
                {fairSd && sdLines.length > 0 && (
                  <LegendChip
                    pill
                    color={FAIR}
                    label="Fair Value ±SD"
                    dashed
                    off={!sdOn}
                    value={sdOn ? `±${(fairSd.pct * 100).toFixed(1)}%` : null}
                    title={`1 SD: ±${(fairSd.pct * 100).toFixed(1)}% of the fair value
How: the P/B history's SD (${fairSd.sdPb.toFixed(2)}×) ÷ its average (${fairSd.avgPb.toFixed(2)}×)
Lines: fair value × (1 ± 1 SD) and × (1 ± 2 SD)
History: moomoo Valuation History${fairSd.asOf ? ` (${fairSd.asOf})` : ''}`}
                    onClick={() => {
                      if (!showFairValue) {
                        setShowFairValue(true)
                        setShowFairSd(true)
                      } else setShowFairSd((v) => !v)
                    }}
                  />
                )}
                {msFairValue != null && (
                  <LegendChip
                    pill
                    color={MSTAR}
                    label="Morningstar FV"
                    dashed
                    off={!showMsFair}
                    value={showMsFair ? money(msFairValue) : null}
                    onClick={() => setShowMsFair((v) => !v)}
                  />
                )}
                {/* 52-week high / low — the chip reads how far price sits under the high. */}
                {hi52 != null && (
                  <LegendChip
                    pill
                    color={HI52}
                    label="52W High / Low"
                    dashed
                    off={!show52}
                    value={offHighPct != null ? `${offHighPct.toFixed(1)}%` : null}
                    title={`The highest high and lowest low of the last 52 weeks. Price is ${offHighPct != null ? offHighPct.toFixed(1) : '—'}% from the high — Thirty Turn wants 5–50% under it.`}
                    onClick={() => setShow52((v) => !v)}
                  />
                )}
                {/* Price alerts — only offered when this ticker has an ACTIVE one. */}
                {(alertLines.length > 0 || hitAlertLines.length > 0) && alertKey && (
                  <LegendChip
                    pill
                    color={ALERT}
                    label={`Alerts (${alertLines.length})${hitAlertLines.length ? ` · ${hitAlertLines.length} Hit` : ''}`}
                    dashed
                    off={!showAlerts}
                    onClick={() => setAlertPrefs((p) => ({ ...p, [alertKey]: !p[alertKey] }))}
                  />
                )}
                {alertsInteractive && (
                  <span
                    className="text-[11px] text-ink-muted @[34rem]/ctl:ml-auto"
                    title="Double-click an empty spot to set an alert or draw a line at that price. With Alerts on, drag an alert line to move it, or double-click it to edit, pause or delete."
                  >
                    Double-click the chart to add an alert{showAlerts && alertLines.length > 0 ? ' \u00b7 drag a line to move it' : ''}
                  </span>
                )}
              </ControlRow>
            )}
            {/* Line Alerts: a bell for every line on the chart. Averages are
                checked by the app every 5 min; fixed levels become moomoo alerts. */}
            {toolsOpen && alertCode && !simple && (
              <ControlRow
                label="Line Alerts"
                hint="Bell a line to be notified (phone too) when price crosses it. Averages: the app checks every 5 min. Fair Value, 52W, your cost: a moomoo alert at that price. Each fires once, then turns off."
              >
                {maDefs
                  .filter((d) => maOn.has(d.key) || maAlertFor(d))
                  .map((d) => {
                    const a = maAlertFor(d)
                    const armed = !!a && !a.fired_at
                    const now = lastBar ? (lastBar as Record<string, unknown>)[d.key] : null
                    return (
                      <BellPill
                        key={d.key}
                        label={d.label}
                        color={d.color}
                        armed={armed}
                        busy={maBusy === d.key}
                        value={armed ? `${a.dir === 'above' ? '≥' : '≤'} line` : a?.fired_at ? 'Fired' : typeof now === 'number' ? money(now) : null}
                        title={
                          armed
                            ? `Alert on: fires when price crosses ${a.dir} the ${d.label} (it was ${money(a.line_at_arm)} when set; the line moves daily, the app checks every 5 min). Click to turn off.`
                            : a?.fired_at
                              ? `Fired ${new Date(a.fired_at).toLocaleString()} at ${money(a.fired_price)} (line ${money(a.line_at_fire)}). Click to set it again.`
                              : `Notify me when price crosses the ${d.label}. The line moves every day, so the app checks it every 5 minutes.`
                        }
                        onClick={() => void toggleMaAlert(d)}
                      />
                    )
                  })}
                {(
                  [
                    ['Fair Value', fairValue, FAIR],
                    ['Morningstar FV', msFairValue, MSTAR],
                    ['52W High', hi52, HI52],
                    ['52W Low', lo52, HI52],
                    ['Your Cost', costBasis && !realMasked ? costBasis.price : null, COST],
                  ] as [string, number | null | undefined, string][]
                )
                  .flatMap(([label, p, color]) => (p != null && Number.isFinite(p) && p > 0 ? [{ label, price: p, color }] : []))
                  .map(({ label, price, color }) => {
                    const a = alertAt(round2(price))
                    return (
                      <BellPill
                        key={label}
                        label={label}
                        color={color}
                        armed={!!a}
                        value={money(price)}
                        title={
                          a
                            ? `moomoo alert on at ${money(price)} (${(a.reminder_type ?? '').includes('DOWN') ? 'on the way down' : 'on the way up'}). Click to delete it.`
                            : `Set a moomoo price alert at the ${label} (${money(price)}): it fires once when price gets there, on your phone too.`
                        }
                        onClick={() => toggleLevelAlert(price, label)}
                      />
                    )
                  })}
                {hintsOn && maDefs.every((d) => !maOn.has(d.key) && !maAlertFor(d)) && (
                  <span className="text-[11px] text-ink-muted">Turn on an average above to bell it too.</span>
                )}
              </ControlRow>
            )}
            {/* Bollinger overlays the price; Volume/MACD/RSI/Stochastic each open
                a synced sub-pane below. Each chip shows its live parameters. */}
            {toolsOpen && (
            <ControlRow label="Indicators" hint="Bollinger draws on the price; the others open a pane under the chart. ⚙ Settings changes their periods.">
              {INDICATORS.filter(([key]) => key !== 'flow' || !!alertCode).map(([key, label]) => {
                const on = inds.has(key)
                const params = indParams(key, indCfg)
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleInd(key)}
                    title={`${indTip(key, indCfg)} — click to ${on ? 'hide' : 'show'}`}
                    aria-pressed={on}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-px text-[11px] font-semibold transition ${
                      on ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2'
                    }`}
                  >
                    {label}
                    {params && (
                      <span className={`text-[10px] font-normal tabular-nums ${on ? 'text-ink-2' : 'text-ink-muted/80'}`}>{params}</span>
                    )}
                  </button>
                )
              })}
              <span className="relative">
                <SettingsButton
                  label="Settings"
                  open={panel.open === 'IND'}
                  onClick={() => panel.toggle('IND')}
                  title="Indicator settings — periods for Bollinger, MACD, RSI and Stochastic"
                  aria="Edit indicator settings"
                />
                {panel.open === 'IND' && <IndicatorEditor onClose={panel.close} onDismiss={panel.dismiss} onDirty={panel.setDirty} />}
              </span>
            </ControlRow>
            )}
          {/* Drawing tools on their own row UNDER the line controls: they change
              what you're doing with the chart rather than what's plotted on it,
              and they were competing with the timeframe picker up in the
              top-right controls. */}
            {toolsOpen && (
            <ControlRow label="Signals" hint="Mark where each strategy fired on this stock, the candlestick patterns, and when the Trend Template held.">
              {drawingsCode &&
                sigStrats.map((x) => {
                  const on = sigOn.has(x.id)
                  const n = sigRows ? sigRows.filter((g) => g.strategy === x.id).length : null
                  return (
                    <button
                      key={x.id}
                      type="button"
                      disabled={!sigTf}
                      onClick={() => toggleSig(x.id)}
                      aria-pressed={on}
                      title={
                        sigTf
                          ? `${x.label}: mark every bar where ${x.what}.${on && n != null ? ` ${n} on this chart.` : ''}${x.id === 'bounce' ? ' The marker names the EMA (B50 = off the 50 EMA); click one to show that line.' : ''} Faded markers = the pattern formed but a rule was missing. Click a marker to draw its plan.`
                          : 'Strategy signals are daily / weekly — switch to Daily or Weekly'
                      }
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-px text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                        on ? 'text-ink' : 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2'
                      }`}
                      style={
                        on
                          ? {
                              borderColor: `color-mix(in srgb, ${x.color} 55%, transparent)`,
                              backgroundColor: `color-mix(in srgb, ${x.color} 14%, transparent)`,
                            }
                          : undefined
                      }
                    >
                      <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden>
                        <path d="M5 1l4 8H1z" fill={x.color} opacity={on ? 1 : 0.6} />
                      </svg>
                      {x.label}
                      {on && n != null && <span className="text-[10px] font-normal tabular-nums text-ink-2">{n}</span>}
                    </button>
                  )
                })}
              <button
                type="button"
                onClick={() => toggleSig('candles')}
                aria-pressed={candleOn}
                title="Candlestick patterns (hammer, engulfing, star…) with a trend before them: green dot under a bullish one, red dot over a bearish one. Bright = strong. Hover a dot for its name."
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-px text-[11px] font-semibold transition ${
                  candleOn ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2'
                }`}
              >
                <span className="inline-flex gap-0.5" aria-hidden>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: UP }} />
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: DOWN }} />
                </span>
                Candles
                {candleOn && hitRows && <span className="text-[10px] font-normal tabular-nums text-ink-2">{hitRows.length}</span>}
              </button>
              <button
                type="button"
                disabled={timeframe !== 'DAY'}
                onClick={() => toggleSig('template')}
                aria-pressed={tmplOn}
                title={
                  timeframe === 'DAY'
                    ? 'Trend Template: SMA 50 above 150 above 200, the 200 rising for a month, and price above the 50. Shades every bar where it held. The QMI course and Thirty Turn only buy in this kind of trend.'
                    : 'The Trend Template is a daily check — switch to Daily'
                }
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-px text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  tmplOn ? 'border-up/50 bg-up/10 text-ink' : 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2'
                }`}
              >
                Trend Template
                {tmplNow != null && (
                  <span className={`text-[10px] font-semibold ${tmplNow ? 'text-up' : 'text-down'}`}>{tmplNow ? '✓ now' : '✗ now'}</span>
                )}
              </button>
              {sigBusy && <span className="text-[10.5px] text-ink-muted">finding signals…</span>}
              <button
                type="button"
                onClick={() => setGuideOpen(true)}
                title="How every tool on this chart works"
                className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-edge px-2 py-px text-[10.5px] font-semibold text-ink-2 hover:border-solid hover:text-ink"
              >
                ? How To Use
              </button>
            </ControlRow>
            )}
          {drawingsCode && (
            <ControlRow label="Draw" hint="Mark levels and trend lines on this ticker (saved on every timeframe), or measure a move.">
              <DrawToolbar
                tool={tool}
                setTool={(t) => {
                  setTool(t)
                  if (t !== 'none') setPicked(null)
                  if (t !== 'measure') setMeasure(null)
                }}
                magnet={magnet}
                setMagnet={setMagnet}
                count={drawings.length}
                onClear={clearLines}
                hidden={hideDrawings}
              >
                {/* One chip per saved drawing. A price level can be grabbed by
                    its own tag on the chart, but a trend line is a 2px diagonal
                    with no tag — and either can be scrolled off screen. This is
                    the reliable way to reach one. */}
                {drawings.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setTool('none')
                      setPicked(d.id === picked ? null : d.id)
                    }}
                    title={drawingWhy(d) || `Edit this ${d.kind === 'trendline' ? 'trend line' : 'level'}`}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] transition ${
                      d.id === picked
                        ? 'border-edge bg-edge text-ink'
                        : 'border-hairline text-ink-muted hover:text-ink-2'
                    } ${d.stale?.kind === 'contradicted' ? 'line-through decoration-down/70' : ''}`}
                  >
                    <svg width="12" height="8" aria-hidden style={{ color: d.color }}>
                      <line
                        x1="1"
                        y1={d.kind === 'trendline' ? 7 : 4}
                        x2="11"
                        y2={d.kind === 'trendline' ? 1 : 4}
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeDasharray={dashOf(d.style)}
                      />
                    </svg>
                    <span className="tabular-nums">
                      {d.label || (d.kind === 'trendline' ? 'trend' : readout(d.price))}
                      {lineDay(d) && <span className="ml-1 text-ink-muted">{lineDay(d)}</span>}
                    </span>
                  </button>
                ))}
              </DrawToolbar>
              {hideAllButton}
            </ControlRow>
          )}
          </div>
        </>
        )
      }
    >
      {staleGroups.length > 0 && !simple && (
        <div className="mb-2 space-y-1.5">
          {staleGroups.map((g) => {
            const o = g[0].origin!
            const st = g[0].stale!
            return (
              <div key={g[0].id} role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px]">
                <span className="min-w-0 flex-1 text-ink-2">
                  <b className="text-warn">Outdated lines:</b> {o.source}'s {o.date} plan ({g.map((d) => readout(d.price)).join(' / ')}). On {st.date} {o.source} turned{' '}
                  <b className={st.stance === 'bearish' ? 'text-down' : 'text-up'}>{st.stance}</b>
                  {st.note ? ` - ${st.note}` : ''}.
                </span>
                <span className="flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void removeStale(g)}
                    className="rounded-md bg-warn px-2.5 py-1 text-[12px] font-semibold text-page hover:opacity-90"
                  >
                    Remove {g.length > 1 ? `These ${g.length} Lines` : 'This Line'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setKeptStale((k) => [...k, ...g.map((d) => d.id)])}
                    className="rounded-md border border-hairline px-2.5 py-1 text-[12px] text-ink-2 hover:border-edge"
                    title="Keep them on the chart (faded) and stop asking"
                  >
                    Keep
                  </button>
                </span>
              </div>
            )
          })}
        </div>
      )}
      <div
        ref={boxRef}
        onMouseDown={onBoxMouseDown}
        onMouseMove={onBoxHover}
        onDoubleClick={onBoxDoubleClick}
        className={`relative w-full ${zoomable ? 'cursor-grab select-none' : ''}`}
        style={zoomable ? { touchAction: 'pan-y' } : undefined}
      >
      {/* Fixed-pixel wrapper + a default (100%) ResponsiveContainer — the exact
          pattern the indicator sub-panes use and which renders reliably. Passing
          an explicit numeric height to ResponsiveContainer here left it blank. */}
      <div className="relative w-full" style={{ height: mainH }}>
      {/* Manual price scale: one tap back to auto-fit (also: double-click the
          price axis, or Fit all). Sits just inside the plot's top-left corner. */}
      {yManual && (
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={() => setYNow(null)}
          title="Price scale is set by hand — back to auto-fit (or double-click the price axis)"
          className="ui-rise absolute z-10 inline-flex items-center gap-1 rounded-full border border-brand/40 bg-surface/90 px-2 py-0.5 text-[10.5px] font-semibold text-brand shadow-sm backdrop-blur transition hover:bg-brand/15"
          style={{ left: leftW + 6, top: 12 }}
        >
          <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M6 1.5v9M3.5 4 6 1.5 8.5 4M3.5 8 6 10.5 8.5 8" />
          </svg>
          Auto
        </button>
      )}
      {focusLevel && (
        <button
          type="button"
          onClick={() => setFocusLevel(null)}
          onMouseDown={(e) => e.stopPropagation()}
          title="Hide this level"
          className="ui-pop absolute z-10 inline-flex items-center gap-1 rounded-full border border-[#ec6fae]/50 bg-surface/90 px-2 py-0.5 text-[10.5px] font-semibold text-[#ec6fae] shadow-sm backdrop-blur hover:bg-[#ec6fae]/10"
          style={{ right: rightMargin + 8, top: 12 }}
        >
          {focusLevel.label} {money(focusLevel.price)} <span aria-hidden>✕</span>
        </button>
      )}
      {/* Levels switched on but too far from the price to fit (a fair value
          160% away on a 15m chart): tagged at the plot's top / bottom edge
          instead of squashing the candles. */}
      {offScale.length > 0 && !lite && (['up', 'down'] as const).map((side) => {
        const tags = offScale.filter((t) => (side === 'up' ? t.up : !t.up))
        if (!tags.length) return null
        return (
          <div
            key={side}
            className="pointer-events-none absolute z-10 flex flex-wrap gap-1"
            style={{ left: leftW + 6, ...(side === 'up' ? { top: 12 } : { bottom: subPanes.length ? 12 : tight ? 30 : 36 }) }}
          >
            {tags.map((t) => (
              <span
                key={t.label + t.value}
                title={`${t.label} ${money(t.value)} is off this scale — zoom out the price axis (drag it) to see it`}
                className="pointer-events-auto inline-flex items-center gap-1 rounded-full border bg-surface/90 px-1.5 py-px text-[10.5px] font-semibold tabular-nums shadow-sm backdrop-blur"
                style={{ borderColor: `${t.color}66`, color: t.color }}
              >
                {side === 'up' ? '↑' : '↓'} {t.label} {money(t.value)}
              </span>
            ))}
          </div>
        )
      })}
      <ResponsiveContainer debounce={80}>
        <ComposedChart data={viewData} margin={{ top: 8, right: rightMargin, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={HAIRLINE} vertical={false} />
          {/* Extended-hours shading behind price: pre-market (blue) / after-hours
              (purple), each marked with a small, muted glyph at the bottom of its
              region (☀ pre / ☾ after) — subtle, not a bright emoji. Drawn first so
              candles/indicators sit on top. */}
          {extSegments.map((seg, i) => (
            <ReferenceArea
              key={`ext-${i}`}
              x1={seg.x1}
              x2={seg.x2}
              fill={seg.kind === 'pre' ? PRE_FILL : AFTER_FILL}
              fillOpacity={1}
              stroke="none"
              ifOverflow="hidden"
              label={{
                // ︎ forces the sun to render as a monochrome glyph, not a
                // colour emoji.
                value: seg.kind === 'pre' ? '☀︎' : '☾',
                position: 'insideBottom',
                fontSize: 15,
                fill: EXT_ICON,
                dy: -10,
              }}
            />
          ))}
          {/* Trend Template runs: faint green behind every bar where the
              SMA 50 > 150 > 200 stack holds (Signals → Trend Template). */}
          {tmplSegments.map((seg, i) => (
            <ReferenceArea key={`tmpl-${i}`} x1={seg.x1} x2={seg.x2} fill={UP} fillOpacity={0.07} stroke="none" ifOverflow="hidden" />
          ))}
          <XAxis
            dataKey="date"
            // Band, as the per-candle <Bar> used to make it: each bar owns a slot.
            scale={type === 'candle' ? 'band' : undefined}
            // Hide the date labels on the price pane when sub-panes are open — the
            // bottom-most sub-pane carries the shared date axis instead. Always a
            // concrete height (an `undefined` height rendered a NaN plot rect and
            // blanked the chart until a sub-pane forced a relayout).
            tick={subPanes.length ? false : tight ? axisTickTight : axisTick}
            height={subPanes.length ? 6 : tight ? 22 : 28}
            tickLine={false}
            axisLine={{ stroke: BASELINE }}
            tickFormatter={dateFmt}
            ticks={dateTicks}
            // Month ticks are already one per month; a wide gap only drops some.
            minTickGap={dateTicks ? 12 : intraday ? 64 : 48}
          />
          <YAxis
            tick={tight ? axisTickTight : axisTick}
            tickLine={false}
            axisLine={false}
            width={leftW}
            domain={domain}
            allowDataOverflow={yManual}
            ticks={yAxis.ticks}
            tickFormatter={yAxis.fmt}
          />
          <PlotClip />
          {/* No right-hand % axis: it reserved a 52px strip that drew no labels
              (an axis no series binds to gets no ticks). The % move from the
              first visible bar still shows on the crosshair's right tag, which
              slides over the plot's edge. */}
          {!lite && <Tooltip content={<PriceTooltip mode={type} rows={data} />} />}
          {/* Bollinger Bands overlay (drawn before the candles so they sit
              behind price): middle = SMA(20), upper/lower = ±2σ. */}
          {bbOn && (
            <Line dataKey="bbU" name="BB upper" stroke={BOLL_UP} strokeWidth={1} dot={false} connectNulls isAnimationActive={false} />
          )}
          {bbOn && (
            <Line dataKey="bbL" name="BB lower" stroke={BOLL_LOW} strokeWidth={1} dot={false} connectNulls isAnimationActive={false} />
          )}
          {bbOn && (
            <Line dataKey="bbM" name="BB basis" stroke={BOLL_MID} strokeWidth={1} strokeDasharray="4 3" dot={false} connectNulls isAnimationActive={false} />
          )}
          {type === 'line' ? (
            <Line
              type="monotone"
              dataKey="close"
              name="Close"
              stroke={SERIES}
              strokeWidth={2}
              strokeLinecap="round"
              dot={false}
              isAnimationActive={false}
            />
          ) : (
            // Invisible close series: it carries the hover tooltip's payload
            // (the candles themselves are one plain SVG layer). An array, not a
            // fragment, so Recharts still sees the Line as its own child.
            [
              <Line
                key="tip"
                dataKey="close"
                stroke="transparent"
                strokeWidth={0}
                dot={false}
                activeDot={false}
                isAnimationActive={false}
                legendType="none"
              />,
              <CandleLayer key="candles" rows={viewData} />,
            ]
          )}
          {/* Moving averages (longest first so shorter draw on top). EMAs are
              dashed so they can share the SMA's per-period colour. While
              interacting they're drawn by the cheap MaFastLayer instead. */}
          {lite && (
            <MaFastLayer
              rows={viewData as unknown as Record<string, unknown>[]}
              defs={[...maDefs].reverse().filter((d) => maOn.has(d.key) && hasMa(d.key)).map((d) => ({ key: d.key, color: d.color, dashed: isEma(d.key) }))}
            />
          )}
          {!lite &&
            [...maDefs].reverse().map((d) =>
            maOn.has(d.key) && hasMa(d.key) ? (
              <Line
                key={d.key}
                type="monotone"
                dataKey={d.key}
                name={d.short}
                stroke={d.color}
                strokeWidth={1.2}
                strokeDasharray={isEma(d.key) ? EMA_DASH : undefined}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            ) : null,
            )}
          {/* 52-week high / low as of the latest bar (Levels → 52W High / Low). */}
          {show52 && hi52 != null && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={hi52}
              stroke={HI52}
              strokeWidth={1.2}
              strokeDasharray="7 3"
              label={<AxisTag value={`52W High ${money(hi52)}${offHighPct != null ? ` (${offHighPct.toFixed(1)}%)` : ''}`} color={HI52} />}
            />
          )}
          {show52 && lo52 != null && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={lo52}
              stroke={LO52}
              strokeWidth={1.2}
              strokeDasharray="7 3"
              label={
                <AxisTag
                  value={`52W Low ${money(lo52)}${lastBar ? ` (+${((lastBar.close / lo52 - 1) * 100).toFixed(0)}%)` : ''}`}
                  color={LO52}
                />
              }
            />
          )}
          {/* A clicked signal marker's plan: its entry, stop and target. */}
          {pickedSig && fin(pickedSig.entry) && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={pickedSig.entry}
              stroke={SIG_BY_ID[pickedSig.strategy].color}
              strokeWidth={1.4}
              strokeDasharray="5 3"
              label={<AxisTag value={`${SIG_BY_ID[pickedSig.strategy].short} Entry ${money(pickedSig.entry)}`} color={SIG_BY_ID[pickedSig.strategy].color} />}
            />
          )}
          {pickedSig && fin(pickedSig.stop) && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={pickedSig.stop}
              stroke={DOWN}
              strokeDasharray="5 3"
              label={<AxisTag value={`${SIG_BY_ID[pickedSig.strategy].short} Stop ${money(pickedSig.stop)}`} color={DOWN} />}
            />
          )}
          {pickedSig && fin(pickedSig.target) && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={pickedSig.target}
              stroke={UP}
              strokeDasharray="5 3"
              label={<AxisTag value={`${SIG_BY_ID[pickedSig.strategy].short} Target ${money(pickedSig.target)}`} color={UP} />}
            />
          )}
          {/* The Position tool: the risk box (entry → stop) and the 2R reward
              box, from the entry bar ~25 bars on, plus the level lines. */}
          {pos && posLv && (() => {
            const i = data.findIndex((r) => r.date === pos.date)
            const end = data[Math.min(data.length - 1, Math.max(0, i) + 25)]?.date
            return i >= 0 && end && visibleDates.has(pos.date) && visibleDates.has(end)
          })() && [
            <ReferenceArea
              key="pos-risk"
              x1={pos!.date}
              x2={data[Math.min(data.length - 1, data.findIndex((r) => r.date === pos!.date) + 25)].date}
              y1={pos!.entry}
              y2={pos!.stop}
              fill={DOWN}
              fillOpacity={0.14}
              stroke={DOWN}
              strokeOpacity={0.4}
              ifOverflow="hidden"
            />,
            <ReferenceArea
              key="pos-reward"
              x1={pos!.date}
              x2={data[Math.min(data.length - 1, data.findIndex((r) => r.date === pos!.date) + 25)].date}
              y1={pos!.entry}
              y2={posLv!.t[1]}
              fill={UP}
              fillOpacity={0.1}
              stroke={UP}
              strokeOpacity={0.35}
              ifOverflow="hidden"
            />,
          ]}
          {pos && posLv && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={pos.entry}
              stroke={INK_SOFT}
              strokeWidth={1.3}
              label={<AxisTag value={`Entry ${money(pos.entry)}`} color={INK_SOFT} />}
            />
          )}
          {pos && posLv && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={pos.stop}
              stroke={DOWN}
              strokeWidth={1.3}
              strokeDasharray="5 3"
              label={<AxisTag value={`Stop ${money(pos.stop)} (${posLv.stopPct.toFixed(1)}%)`} color={DOWN} />}
            />
          )}
          {
            pos &&
            posLv &&
            posLv.t.map((t, k) => (
              <ReferenceLine
                key={`pos-t${k}`}
                zIndex={LEVEL_Z}
                y={t}
                stroke={UP}
                strokeOpacity={k === 1 ? 1 : 0.55}
                strokeDasharray={k === 1 ? '5 3' : '2 4'}
                label={
                  <AxisTag
                    value={`${k + 1}R ${money(t)} (${(((t - pos.entry) / pos.entry) * 100 >= 0 ? '+' : '')}${(((t - pos.entry) / pos.entry) * 100).toFixed(1)}%)`}
                    color={UP}
                    bold={k === 1}
                  />
                }
              />
            ))}
          {/* Strategy-signal and candle-pattern markers (Signals row). */}
          {marks.length > 0 && <MarkLayer marks={marks} />}
          {pattern && <PatternLayer o={pattern} dates={allDates} lastReal={lastRealIdx} clipId={PRICE_CLIP} />}
          {/* Selected trade's stop / target plan — drawn AFTER the candles so
              the translucent reward/risk bands tint over price and the axis
              tags stay legible on top. Reward (entry→target, green) and risk
              (entry→stop, red) zones cover the trade's own bars; full-width
              level lines carry a price tag pinned to the left axis. A moved
              stop (breakeven / trailing) fades the original and adds an amber
              band + line. Each reference component is a DIRECT child (never in
              a fragment) — Recharts only discovers its own immediate children.
              All dropped while panning/zooming to keep motion cheap. */}
          {lv && lvInView && fin(lv.entry) && fin(lv.target) && (
            <ReferenceArea
              x1={lv.x1}
              x2={lv.x2}
              y1={lv.entry}
              y2={lv.target}
              fill={UP}
              fillOpacity={0.13}
              stroke={UP}
              strokeOpacity={0.3}
              ifOverflow="hidden"
            />
          )}
          {lv && lvInView && fin(lv.entry) && fin(lv.stop) && (
            <ReferenceArea
              x1={lv.x1}
              x2={lv.x2}
              y1={lv.entry}
              y2={lv.stop}
              fill={DOWN}
              fillOpacity={lv.moved ? 0.05 : 0.13}
              stroke={DOWN}
              strokeOpacity={lv.moved ? 0.22 : 0.3}
              strokeDasharray={lv.moved ? '4 3' : undefined}
              ifOverflow="hidden"
            />
          )}
          {lv && lvInView && lv.moved && fin(lv.entry) && fin(lv.exitStop) && (
            <ReferenceArea
              x1={lv.x1}
              x2={lv.x2}
              y1={lv.entry}
              y2={lv.exitStop}
              fill={WARN}
              fillOpacity={0.16}
              stroke={WARN}
              strokeOpacity={0.5}
              ifOverflow="hidden"
            />
          )}
          {/* R-multiple rungs: +1R and +2R off the entry (0R), the same unit the
              stop (−1R) and target are measured in. Subtle blue so they read as a
              measuring grid, not another signal line. 2R is skipped when it would
              land on the target line (a 2R target already marks it). */}
          {lv && showR && fin(lv.r1) && (
            <ReferenceLine
              // Above the tick numbers (see LEVEL_Z): the chip covers them.
              zIndex={LEVEL_Z}
              y={lv.r1}
              stroke={SERIES}
              strokeOpacity={0.45}
              strokeDasharray="2 4"
              label={<AxisTag value="1R" color={SERIES} bold={false} />}
            />
          )}
          {lv && showR && fin(lv.r2) && fin(lv.target) && Math.abs(lv.r2 - lv.target) > Math.abs(lv.r1 - lv.entry) * 0.02 && (
            <ReferenceLine
              // Above the tick numbers (see LEVEL_Z): the chip covers them.
              zIndex={LEVEL_Z}
              y={lv.r2}
              stroke={SERIES}
              strokeOpacity={0.45}
              strokeDasharray="2 4"
              label={<AxisTag value="2R" color={SERIES} bold={false} />}
            />
          )}
          {lv && fin(lv.target) && (
            <ReferenceLine
              // Above the tick numbers (see LEVEL_Z): the chip covers them.
              zIndex={LEVEL_Z}
              y={lv.target}
              stroke={UP}
              strokeDasharray="5 4"
              label={<AxisTag value={`Take Profit ${money(lv.target)}`} color={UP} />}
            />
          )}
          {lv && fin(lv.stop) && (
            <ReferenceLine
              // Above the tick numbers (see LEVEL_Z): the chip covers them.
              zIndex={LEVEL_Z}
              y={lv.stop}
              stroke={DOWN}
              strokeDasharray="5 4"
              strokeOpacity={lv.moved ? 0.55 : 1}
              label={<AxisTag value={`${lv.moved ? 'Initial Stop' : 'Stop Loss'} ${money(lv.stop)}`} color={DOWN} />}
            />
          )}
          {lv && lv.moved && fin(lv.exitStop) && (
            <ReferenceLine
              // Above the tick numbers (see LEVEL_Z): the chip covers them.
              zIndex={LEVEL_Z}
              y={lv.exitStop}
              stroke={WARN}
              strokeWidth={1.4}
              strokeDasharray="4 3"
              label={<AxisTag value={`${lv.isBE ? 'Breakeven' : 'Trailing'} ${money(lv.exitStop)}`} color={WARN} />}
            />
          )}
          {lv && lv.giveback != null && fin(lv.peak) && (
            <ReferenceLine
              // Above the tick numbers (see LEVEL_Z): the chip covers them.
              zIndex={LEVEL_Z}
              y={lv.peak}
              stroke={INK_MUTED}
              strokeDasharray="1 4"
              label={<AxisTag value={`Peak ${money(lv.peak)}`} color={INK_MUTED} bold={false} />}
            />
          )}
          {/* Your average cost — solid dollar green, with the gap to the price. */}
          {showCost && costBasis && fin(costBasis.price) && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={costBasis.price}
              stroke={COST}
              strokeWidth={1.6}
              ifOverflow={ovFor(costBasis.price)}
              label={
                <AxisTag
                  value={`Cost ${realMasked ? '••••' : money(costBasis.price)}${
                    costLast != null ? ` · ${costLast >= costBasis.price ? '+' : ''}${((costLast / costBasis.price - 1) * 100).toFixed(1)}%` : ''
                  }`}
                  color={COST}
                />
              }
            />
          )}
          {/* Stock Activity's "Show on Chart": the fired alert's level, bold
              and pink, plus a marker on the bar it fired in. */}
          {focusLevel && fin(focusLevel.price) && (
            <ReferenceLine
              y={focusLevel.price}
              stroke="#ec6fae"
              strokeWidth={2}
              strokeDasharray="6 3"
              ifOverflow="extendDomain"
              label={<AxisTag value={`${focusLevel.label} ${money(focusLevel.price)}`} color="#ec6fae" />}
            />
          )}
          {focusLevel && focusBar && (
            <ReferenceLine x={focusBar} stroke="#ec6fae" strokeOpacity={0.55} strokeDasharray="2 4" ifOverflow="hidden" />
          )}
          {/* the hit itself: a ringed dot where the level met the bar it fired in
              (visible even when one of your own lines sits on the same price) */}
          {focusLevel && focusBar && fin(focusLevel.price) && (
            <ReferenceDot x={focusBar} y={focusLevel.price} r={6} fill="#ec6fae" stroke="var(--color-page)" strokeWidth={2.5} ifOverflow="hidden" />
          )}
          {/* ValueSource fair value — a violet rule the price is read against.
              A direct child (see the fragment note above); extends the domain
              when on (above) so it stays on-screen even far from price. */}
          {showFairValue && fairValue != null && fin(fairValue) && (
            <ReferenceLine
              // Above the tick numbers (see LEVEL_Z): the chip covers them.
              zIndex={LEVEL_Z}
              y={fairValue}
              stroke={FAIR}
              strokeWidth={1.4}
              strokeDasharray="6 3"
              ifOverflow={ovFor(fairValue)}
              label={<AxisTag value={`Fair Value ${money(fairValue)}`} color={FAIR} />}
            />
          )}
          {showMsFair && msFairValue != null && fin(msFairValue) && (
            <ReferenceLine
              zIndex={LEVEL_Z}
              y={msFairValue}
              stroke={MSTAR}
              strokeWidth={1.4}
              strokeDasharray="2 3"
              ifOverflow={ovFor(msFairValue)}
              label={<AxisTag value={`Morningstar ${money(msFairValue)}`} color={MSTAR} />}
            />
          )}
          {/* Banks / insurers: ±1 SD (dashed, fainter) and ±2 SD (dotted,
              faintest) around the fair value. A mapped array. */}
          {sdOn &&
            sdLines.map((l) => (
              <ReferenceLine
                key={`sd${l.k}`}
                zIndex={LEVEL_Z}
                y={l.price}
                stroke={FAIR}
                strokeWidth={1.1}
                strokeOpacity={Math.abs(l.k) === 1 ? 0.7 : 0.45}
                strokeDasharray={Math.abs(l.k) === 1 ? '4 4' : '1 4'}
                ifOverflow={ovFor(l.price)}
                label={<AxisTag value={`${l.k > 0 ? '+' : '−'}${Math.abs(l.k)} SD ${money(l.price)}`} color={FAIR} bold={false} />}
              />
            ))}
          {/* Working paper orders: where the limit sits. A mapped array is a
              fine direct child (see the legs note below). */}
          {shownOrderLines.map((o) => (
            <ReferenceLine
              // Above the tick numbers (see LEVEL_Z): the chip covers them.
              zIndex={LEVEL_Z}
              key={`order-${o.id}`}
              y={o.price}
              stroke={SERIES}
              strokeWidth={1.5}
              strokeDasharray="8 4"
              strokeOpacity={orderDrag?.id === o.id ? 1 : 0.9}
              // The dragged line must not stretch the axis under the cursor.
              ifOverflow={orderDrag?.id === o.id ? 'hidden' : ovFor(o.price)}
              label={<AxisTag value={`${o.side.startsWith('BUY') ? 'BUY' : 'SELL'} ${o.qty} @ ${money(o.price)}${orderDrag?.id === o.id ? ' ↕' : ''}`} color={SERIES} />}
            />
          ))}
          {/* The floating ticket's plan: reward (entry → target) and risk
              (entry → stop) shaded, each line draggable. */}
          {draftZones.map((z) => (
            <ReferenceArea key={`draft-zone-${z.f}`} y1={z.y1} y2={z.y2} fill={z.f === 'target' ? UP : DOWN} fillOpacity={0.08} ifOverflow="hidden" />
          ))}
          {draftLines.map((l) => {
            const c = l.f === 'entry' ? INK_SOFT : l.f === 'stop' ? DOWN : UP
            const name = l.f === 'entry' ? (draftHere?.long ? 'Buy' : 'Sell') : l.f === 'stop' ? 'Stop' : 'Target'
            return (
              <ReferenceLine
                zIndex={LEVEL_Z}
                key={`draft-${l.f}`}
                y={l.price}
                stroke={c}
                strokeWidth={1.6}
                strokeDasharray={l.f === 'entry' ? undefined : '6 3'}
                ifOverflow="hidden"
                label={<AxisTag value={`${name} ${money(l.price)} ↕`} color={c} />}
              />
            )
          })}
          {/* Price alerts: pink (blue / red drawn lines are support / resistance),
              ≥ / ≤ and a bell on the price tag. Paused ones stay in grey so you can
              still see the level, and don't stretch the axis. A mapped array is
              fine as a direct child (see the fragment note on the legs below). */}
          {
            showAlerts &&
            shownAlertLines.map((l) => (
              <ReferenceLine
                // Above the tick numbers (see LEVEL_Z): the chip covers them.
                zIndex={LEVEL_Z}
                key={`alert-${l.key}`}
                y={l.value}
                stroke={l.paused ? INK_MUTED : ALERT}
                strokeOpacity={alertDrag?.key === l.key ? 1 : l.paused ? 0.5 : 0.9}
                strokeWidth={1.3}
                strokeDasharray="2 3"
                // The dragged line must not stretch the axis under the cursor.
                ifOverflow={l.paused || alertDrag?.key === l.key ? 'hidden' : ovFor(l.value)}
                label={
                  <AxisTag
                    value={`🔔 ${l.up ? '≥' : '≤'} ${money(l.value)}${l.paused ? ' (paused)' : ''}`}
                    color={l.paused ? INK_MUTED : ALERT}
                    bold={!l.paused}
                  />
                }
              />
            ))}
          {/* Recently HIT alerts (≤ 7 days): faded pink, blinking now and then
              (index.css .alert-hit-blink, reduced-motion safe). */}
          {
            showAlerts &&
            hitAlertLines.map((l) => (
              <ReferenceLine
                zIndex={LEVEL_Z}
                key={`alert-hit-${l.key}`}
                className="alert-hit-blink"
                y={l.value}
                stroke={ALERT}
                strokeOpacity={0.45}
                strokeWidth={1.3}
                strokeDasharray="6 4"
                ifOverflow="hidden"
                label={<AxisTag value={`🔔 Hit ${l.up ? '≥' : '≤'} ${money(l.value)} · ${l.ago}`} color={ALERT} tip={l.tip} />}
              />
            ))}
          {/* Entry→exit legs. Each ReferenceLine must be a DIRECT child of the
              chart (Recharts scans its own children for reference components —
              a fragment wrapper would hide them; a mapped array is fine). Kept
              while zooming / panning / resizing like the drawings — hiding them
              for speed made them blink off and back on with every drag. */}
          {
            shownSegments.map((s, i) => (
              <ReferenceLine
                key={`${s.x1}-${s.x2}-${i}`}
                segment={[
                  { x: s.x1, y: s.y1 },
                  { x: s.x2, y: s.y2 },
                ]}
                stroke={s.color}
                strokeWidth={1.5}
                strokeDasharray="4 3"
                strokeOpacity={0.85}
                ifOverflow="hidden"
              />
            ))}
          {/* The user's own price levels. Drawn by Recharts rather than by the
              overlay precisely so they can't drift: the chart owns the price→y
              mapping, so a line stays welded to its price through every zoom,
              pan and new bar. A mapped array, not a fragment (see above). */}
          {
            shownDrawings
              .filter((d) => d.kind !== 'trendline')
              .map((d) => (lineDrag?.id === d.id ? { ...d, price: lineDrag.price } : d))
              .map((d) => (
              <ReferenceLine
                key={d.id}
                zIndex={LEVEL_Z}
                y={d.price}
                stroke={d.color}
                strokeWidth={d.id === picked ? 2.6 : 1.4}
                strokeOpacity={d.stale?.kind === 'contradicted' && d.id !== picked ? 0.35 : 1}
                strokeDasharray={d.stale?.kind === 'contradicted' ? '2 4' : dashOf(d.style)}
                ifOverflow="hidden"
                label={
                  <DrawingTag
                    value={drawingText(d, readout(d.price))}
                    faded={d.stale?.kind === 'contradicted' && d.id !== picked}
                    color={d.color}
                    onPick={() => {
                      setTool('none')
                      setPicked(d.id)
                    }}
                  />
                }
              />
            ))}
          {/* Trend lines, already clipped to the window above. Selection shows
              as a thicker stroke — the style is the user's choice now, so it
              can't double as the selected cue. */}
          {
            trendSegments.map(({ d, x1, y1, x2, y2 }) => (
              <ReferenceLine
                key={d.id}
                segment={[
                  { x: x1, y: y1 },
                  { x: x2, y: y2 },
                ]}
                stroke={d.color}
                strokeWidth={d.id === picked ? 2.8 : 1.6}
                strokeDasharray={dashOf(d.style)}
                ifOverflow="hidden"
              />
            ))}
          {/* A finished measurement, handed over from the overlay in data
              coordinates so it tracks a later zoom instead of sliding off. Only
              while both of its bars are in the window — Recharts yields NaN for
              an x it can't map (the same guard the trade legs use). */}
          {measure && visibleDates.has(measure.date1) && visibleDates.has(measure.date2) && (
            <ReferenceArea
              x1={measure.date1}
              x2={measure.date2}
              y1={measure.price1}
              y2={measure.price2}
              fill={measure.price2 >= measure.price1 ? UP : DOWN}
              fillOpacity={0.12}
              stroke={measure.price2 >= measure.price1 ? UP : DOWN}
              strokeOpacity={0.5}
              ifOverflow="hidden"
              label={<MeasureTag m={measure} fmt={readout} />}
            />
          )}
          {/* Read-only measure boxes (Source Accuracy's flat-call 5d/10d/21d).
              Each a DIRECT child (see the fragment note above), shown only while
              both of its bars are in the window. Colour-coded + labelled per
              horizon so the nested boxes are told apart. */}
          {
            staticMeasures.map((sm, i) =>
              visibleDates.has(sm.date1) && visibleDates.has(sm.date2) ? (
                <ReferenceArea
                  key={`sm-${i}`}
                  x1={sm.date1}
                  x2={sm.date2}
                  y1={sm.price1}
                  y2={sm.price2}
                  fill={sm.color ?? SERIES}
                  fillOpacity={0.06}
                  stroke={sm.color ?? SERIES}
                  strokeOpacity={0.7}
                  ifOverflow="hidden"
                  label={<MeasureTag m={sm} fmt={readout} label={sm.label} colorOverride={sm.color} />}
                />
              ) : null,
            )}
          {/* fill markers stay up while interacting too (they blinked out before) */}
          <FillLayer rows={viewData} onSelect={onFillSelect} />
          {!lite && crosshairCapture(geomRef)}
        </ComposedChart>
      </ResponsiveContainer>
      {!lite && (
        <CrosshairOverlay
          boxRef={boxRef}
          geomRef={geomRef}
          fmt={readout}
          axisSide="left"
          // Mirror the price read-out on the right % axis: same cursor height,
          // shown as its % move from the first visible bar.
          rightFmt={showPct && pctBase ? (price) => pctAxis.fmt((price / pctBase - 1) * 100) : undefined}
        />
      )}
      {!lite && bbOn && <BollHeader boxRef={boxRef} geomRef={geomRef} rows={viewData} />}
      {pickedSig && <SignalCard sig={pickedSig} onClose={() => setPickedSig(null)} />}
      {pos && posLv && (
        <PositionCard
          entry={pos.entry}
          stop={pos.stop}
          lv={posLv}
          risk={posRisk}
          setRisk={setPosRisk}
          onClose={() => setPos(null)}
        />
      )}
      {drawingsCode && (
        <DrawingLayer
          boxRef={boxRef}
          geomRef={geomRef}
          height={mainH}
          rows={viewData}
          tool={tool}
          color={penColor}
          style={penStyle}
          magnet={magnet}
          priceFmt={readout}
          onPlace={placeLine}
          onTrend={placeTrend}
          onMeasure={(m) => {
            setMeasure(m)
            setTool('none')
          }}
          onPosition={(p) => {
            setPos(p)
            setTool('none')
          }}
          onCancel={() => {
            setTool('none')
            setMeasure(null)
          }}
        />
      )}
      {/* Click the line itself to select it — an axis tag only exists for a
          price level, and a 1.4px diagonal is not a hit target. Suppressed
          while a tool is armed (the click belongs to the tool) and while
          panning. */}
      {drawingsCode && !lite && tool === 'none' && (
        <DrawingHitLayer
          geomRef={geomRef}
          rows={viewData}
          drawings={shownDrawings}
          segments={trendSegments.map(({ d, x1, y1, x2, y2 }) => ({ id: d.id, x1, y1, x2, y2 }))}
          onGrabLevel={(id, e) => {
            const d = drawings.find((x) => x.id === id)
            if (d) startLineDrag(d, e)
          }}
          onPick={(id) => setPicked((cur) => (cur === id ? null : id))}
        />
      )}
      {/* Drag either end of the selected trend line. Hidden while panning or
          zooming, when the geometry under it is in motion anyway. */}
      {!lite && pickedDrawing?.kind === 'trendline' && (
        <TrendHandles
          boxRef={boxRef}
          geomRef={geomRef}
          rows={viewData}
          drawing={pickedDrawing}
          magnet={magnet}
          onCommit={(body) => patchLine(pickedDrawing.id, body)}
        />
      )}
      {pickedDrawing && (
        <DrawingEditor
          drawing={pickedDrawing}
          onPatch={(body) => patchLine(pickedDrawing.id, body)}
          onDelete={() => removeLine(pickedDrawing.id)}
          onClose={() => setPicked(null)}
          priceFmt={readout}
          trendAlert={
            !simple && pickedDrawing.kind === 'trendline'
              ? { onArm: () => void armTrend(pickedDrawing.id), onDisarm: () => void disarmTrend(pickedDrawing.id) }
              : undefined
          }
          alert={
            alertCode && !simple
              ? (() => {
                  const a = alertAt(pickedDrawing.price)
                  return {
                    set: a ? { up: !(a.reminder_type ?? '').includes('DOWN') } : null,
                    onSet: () => void quickAddAlert(pickedDrawing.price, pickedDrawing.label),
                    onRemove: () => a && void removeAlert(a),
                  }
                })()
              : undefined
          }
        />
      )}
      </div>
      {/* Stacked indicator sub-panes — share the SAME visible slice + insets, so
          their bars line up under the candles. The last one shows the date axis. */}
      {subPanes.map((k, i) => (
        <IndicatorPane
          key={k}
          kind={k}
          rows={viewData}
          boxRef={boxRef}
          geomRef={geomRef}
          showDates={i === subPanes.length - 1}
          dateFmt={dateFmt}
          dateTicks={dateTicks}
          leftW={leftW}
          rightW={0}
          rightMargin={rightMargin}
          cfg={indCfg}
          flow={k === 'flow' ? { state: intraday ? 'intraday' : flowState, error: flowErr, onCheck: checkFlow } : undefined}
        />
      ))}
      {actionsBelow && (actions || zoomable) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>
          {fitAll}
        </div>
      )}
      <ChartGuide open={guideOpen} onClose={() => setGuideOpen(false)} />
      {/* One vertical crosshair across the price pane and every sub-pane. */}
      {!lite && subPanes.length > 0 && <VCrosshair boxRef={boxRef} geomRef={geomRef} />}
      {alertMenu && (
        <AlertActionMenu
          menu={alertMenu}
          boxRef={boxRef}
          lastClose={lastClose}
          canWrite={canWrite}
          canDraw={!!drawingsCode}
          onClose={() => setAlertMenu(null)}
          onQuickAdd={(p) => void quickAddAlert(p)}
          onOptions={(p) => {
            setAlertMenu(null)
            setAlertDraft({ code: alertCode ?? '', name: null, last: lastClose, value: p, reminder_type: dirFor(p) })
          }}
          onDraw={(p) => {
            setAlertMenu(null)
            // the double-click menu reads the level for you: above the last
            // price is a red Resistance line, below it a blue Support line
            placeLine(p, lastClose == null ? penColor : p >= lastClose ? '#d03b3b' : '#3987e5')
          }}
          onEdit={(a) => {
            setAlertMenu(null)
            setAlertDraft({ code: alertCode ?? '', name: a.name, last: lastClose, existing: a })
          }}
          onToggle={(a) => void toggleAlert(a)}
          onDelete={(a) => void removeAlert(a)}
          onTrade={
            alertCode
              ? (p, side) => {
                  setAlertMenu(null)
                  openTicket({ code: alertCode, side, source: 'chart', limitPrice: p, lastPrice: lastClose })
                }
              : undefined
          }
        />
      )}
      </div>
      <AlertEditor
        draft={alertDraft}
        onClose={() => setAlertDraft(null)}
        onSaved={(c) => {
          applyAlertChange(c)
          showAlertsHere()
          pushToast(`${c.kind === 'added' ? 'Alert set' : 'Alert updated'} \u00b7 ${describe({ ...c.alert, ...(c.kind === 'patched' ? c.patch : {}) })}`, { tone: 'success' })
        }}
      />
    </ChartCard>
  )
  if (!maxed) return <div ref={fitRef} data-chart-card>{card}</div>
  // Portalled to <body> so no transformed / overflow-clipped ancestor can trap
  // the fixed overlay; the hooks live here, so zoom / indicators survive.
  return (
    <>
      <div style={{ height: holdH.current || undefined }} aria-hidden />
      {createPortal(
        <div
          className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-page p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${title} chart, full screen`}
        >
          <div ref={maxWrapRef} data-chart-card>
            {card}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}


/** The chart's double-click menu: what to do at this price, or with this alert.
 *  Anchored where you clicked, kept inside the chart box, closed by Escape or
 *  a click anywhere else. */
function AlertActionMenu({
  menu,
  boxRef,
  lastClose,
  canWrite,
  canDraw,
  onClose,
  onQuickAdd,
  onOptions,
  onDraw,
  onEdit,
  onToggle,
  onDelete,
  onTrade,
}: {
  menu: { x: number; y: number; price: number; alert: Alert | null }
  boxRef: React.RefObject<HTMLDivElement | null>
  lastClose: number | null
  canWrite: boolean
  canDraw: boolean
  onClose: () => void
  onQuickAdd: (price: number) => void
  onOptions: (price: number) => void
  onDraw: (price: number) => void
  onEdit: (a: Alert) => void
  onToggle: (a: Alert) => void
  onDelete: (a: Alert) => void
  /** Open the paper order ticket with a limit at this price (stock charts). */
  onTrade?: (price: number, side: 'BUY' | 'SELL') => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const box = boxRef.current
    const m = ref.current
    if (!box || !m) return
    const w = m.offsetWidth
    const h = m.offsetHeight
    const left = Math.max(4, Math.min(menu.x + 8, box.clientWidth - w - 4))
    const top = Math.max(4, Math.min(menu.y - h / 2, box.clientHeight - h - 4))
    setPos({ left, top })
  }, [menu, boxRef])
  useDismiss(ref, onClose)

  const a = menu.alert
  const p = menu.price
  const up = lastClose == null || p >= lastClose
  const dist = lastClose ? ((p - lastClose) / lastClose) * 100 : null
  const item =
    'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-ink-2 hover:bg-edge hover:text-ink disabled:cursor-not-allowed disabled:opacity-40'
  const noWrite = canWrite ? undefined : CANNOT_WRITE_HINT

  return (
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      className="absolute z-30 w-60 rounded-lg border border-edge bg-page p-1 shadow-xl"
    >
      <div className="flex items-baseline justify-between gap-2 border-b border-hairline px-2.5 pb-1.5 pt-1">
        <span className="text-sm font-semibold tabular-nums text-ink">
          {a ? `🔔 ${(a.reminder_type ?? '').includes('DOWN') ? '≤' : '≥'} ` : ''}
          {money(p)}
        </span>
        {a ? (
          a.enabled === false && <span className="text-[11px] text-ink-muted">paused</span>
        ) : (
          dist != null && (
            <span className={`text-[11px] tabular-nums ${up ? 'text-up' : 'text-down'}`}>
              {dist > 0 ? '+' : ''}
              {dist.toFixed(1)}% from last
            </span>
          )
        )}
      </div>
      {a ? (
        <>
          <button type="button" className={item} disabled={!canWrite} title={noWrite} onClick={() => onEdit(a)}>
            ✎ Edit alert…
          </button>
          <button type="button" className={item} disabled={!canWrite} title={noWrite} onClick={() => onToggle(a)}>
            {a.enabled === false ? '▶ Re-arm' : '⏸ Pause'}
          </button>
          <button
            type="button"
            className={`${item} text-down hover:text-down`}
            disabled={!canWrite}
            title={noWrite}
            onClick={() => onDelete(a)}
          >
            ✕ Delete alert
          </button>
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-ink-muted">Tip: drag the line to move it.</p>
        </>
      ) : (
        <>
          <button type="button" className={item} disabled={!canWrite} title={noWrite} onClick={() => onQuickAdd(p)}>
            <span className={up ? 'text-up' : 'text-down'}>🔔</span>
            Alert when price {up ? 'rises to' : 'falls to'} {money(p)}
          </button>
          <button type="button" className={item} disabled={!canWrite} title={noWrite} onClick={() => onOptions(p)}>
            ⚙ Alert with options…
          </button>
          {canDraw && (
            <button type="button" className={item} disabled={!canWrite} title={noWrite} onClick={() => onDraw(p)}>
              <span className={lastClose == null ? '' : up ? 'text-down' : 'text-[#3987e5]'}>—</span>
              {lastClose == null ? 'Draw a line here' : `Draw ${up ? 'Resistance' : 'Support'} line here`}
            </button>
          )}
          {onTrade && (
            <div className="mt-1 grid grid-cols-2 gap-1 border-t border-hairline pt-1">
              <button
                type="button"
                className={`${item} justify-center font-semibold text-up hover:text-up`}
                disabled={!canWrite}
                title={noWrite ?? `Paper buy limit at ${money(p)}`}
                onClick={() => onTrade(p, 'BUY')}
              >
                ▲ Buy limit
              </button>
              <button
                type="button"
                className={`${item} justify-center font-semibold text-down hover:text-down`}
                disabled={!canWrite}
                title={noWrite ?? `Paper sell limit at ${money(p)}`}
                onClick={() => onTrade(p, 'SELL')}
              >
                ▼ Sell limit
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
