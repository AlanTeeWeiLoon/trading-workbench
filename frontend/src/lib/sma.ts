// Shared moving-average definitions + math for the app's price charts, so the
// StrategyChart (annotated FS modal) and the StockPriceChart use the same set,
// colours and labels. Each line is individually show/hide-able in the charts.

export interface SmaDef {
  key: 'sma20' | 'sma50' | 'sma100' | 'sma150' | 'sma200'
  n: number
  label: string // legend / toggle label
  short: string // compact label
  color: string
}

// 20 blue · 50 amber · 100 teal · 150 magenta · 200 violet — distinct on the
// dark surface, and none collide with the up/down/warn status colours.
export const SMA_DEFS: SmaDef[] = [
  { key: 'sma20', n: 20, label: '20 SMA', short: 'MA20', color: '#3987e5' },
  { key: 'sma50', n: 50, label: '50 SMA', short: 'MA50', color: '#c98a2b' },
  { key: 'sma100', n: 100, label: '100 SMA', short: 'MA100', color: '#46b3a3' },
  { key: 'sma150', n: 150, label: '150 SMA', short: 'MA150', color: '#c264d4' },
  { key: 'sma200', n: 200, label: '200 SMA', short: 'MA200', color: '#9a6cff' },
]

export type SmaKey = SmaDef['key']

/** Simple moving average over `closes`; the first n−1 entries are null. */
export function smaSeries(closes: number[], n: number): (number | null)[] {
  const out: (number | null)[] = []
  let sum = 0
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i]
    if (i >= n) sum -= closes[i - n]
    out.push(i >= n - 1 ? sum / n : null)
  }
  return out
}

/** Map a Force Strike context list (TEST_20SMA…) to the SMA keys it tests, so a
 *  chart can default to showing only the tested line(s). */
export function testedSmaKeys(contexts: string[] | undefined): SmaKey[] {
  const map: Record<string, SmaKey> = {
    TEST_20SMA: 'sma20',
    TEST_50SMA: 'sma50',
    TEST_100SMA: 'sma100',
    TEST_150SMA: 'sma150',
    TEST_200SMA: 'sma200',
  }
  return (contexts ?? []).map((c) => map[c]).filter(Boolean) as SmaKey[]
}

// ---- EMAs (Bounce strategy) --------------------------------------------------

export interface EmaDef {
  key: 'ema18' | 'ema50' | 'ema100' | 'ema150' | 'ema200'
  n: number
  label: string
  short: string
  color: string
}

// Same palette family as the SMAs so the chart legend stays coherent;
// 18 gets its own slot (slate) since the SMA set has no 18.
export const EMA_DEFS: EmaDef[] = [
  { key: 'ema18', n: 18, label: '18 EMA', short: 'E18', color: '#7f9db9' },
  { key: 'ema50', n: 50, label: '50 EMA', short: 'E50', color: '#c98a2b' },
  { key: 'ema100', n: 100, label: '100 EMA', short: 'E100', color: '#46b3a3' },
  { key: 'ema150', n: 150, label: '150 EMA', short: 'E150', color: '#c264d4' },
  { key: 'ema200', n: 200, label: '200 EMA', short: 'E200', color: '#9a6cff' },
]

export type EmaKey = EmaDef['key']

/** Exponential moving average seeded with the SMA of the first n closes —
 *  identical to the backend `ema_series`, so annotations line up. */
export function emaSeries(closes: number[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null)
  if (closes.length < n) return out
  const k = 2 / (n + 1)
  let prev = closes.slice(0, n).reduce((a, b) => a + b, 0) / n
  out[n - 1] = prev
  for (let i = n; i < closes.length; i++) {
    prev = closes[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

/** 'EMA50' (BounceMatch.ema) → the chart key 'ema50'. */
export function bounceEmaKey(ema: string | undefined): EmaKey | null {
  const map: Record<string, EmaKey> = {
    EMA18: 'ema18',
    EMA50: 'ema50',
    EMA100: 'ema100',
    EMA150: 'ema150',
    EMA200: 'ema200',
  }
  return ema ? (map[ema] ?? null) : null
}

// ---- both families on one chart ---------------------------------------------

/** SMA and EMA share a colour per period on purpose: the HUE tells you the
 *  period and the LINE STYLE tells you which average, so a chart showing both
 *  stays readable. EMAs are the dashed ones. */
export const EMA_DASH = '5 3'

export type MaKey = SmaKey | EmaKey
export type MaDef = SmaDef | EmaDef

/** Every moving average a price chart can draw, SMAs first. */
export const MA_DEFS: MaDef[] = [...SMA_DEFS, ...EMA_DEFS]

export const isEma = (k: string): boolean => k.startsWith('ema')

// ---- user-chosen EMAs (the stock price chart) ---------------------------------

/** A moving-average line on the stock chart. SMAs are the fixed set; EMAs are
 *  the user's own periods (keys `ema<n>`), so the def is looser than EmaDef. */
export interface ChartMaDef {
  key: string
  n: number
  label: string
  short: string
  color: string
}

export const USER_EMA_MAX = 6
export const USER_EMA_MIN_N = 2
export const USER_EMA_MAX_N = 400
// 30 joins the set for the Thirty Turn strategy (Mentor's EMA30 playbook).
export const DEFAULT_USER_EMAS = [18, 30, 50, 100, 150, 200]

// A period keeps one colour wherever it appears (the SMA of the same period
// shares it; EMAs are dashed). Other periods take the spare hues in turn.
const PERIOD_COLOR: Record<number, string> = {
  18: '#7f9db9',
  20: '#3987e5',
  30: '#5fb3f0',
  50: '#c98a2b',
  100: '#46b3a3',
  150: '#c264d4',
  200: '#9a6cff',
}
const SPARE = ['#e0679b', '#d9c34a', '#8bc34a', '#f08a5d', '#5fd3c4', '#b39ddb']

/** Clean a period list: whole numbers in range, no repeats, ascending, ≤ 6. */
export function cleanPeriods(ps: unknown): number[] {
  const arr = Array.isArray(ps) ? ps : []
  const out = [
    ...new Set(
      arr
        .map((x) => Math.round(Number(x)))
        .filter((n) => Number.isFinite(n) && n >= USER_EMA_MIN_N && n <= USER_EMA_MAX_N),
    ),
  ].sort((a, b) => a - b)
  return out.slice(0, USER_EMA_MAX)
}

export const DEFAULT_USER_SMAS = [20, 50, 100, 150, 200]

/** The user's SMA lines (keys `sma<n>`, solid). */
export function userSmaDefs(periods: number[]): ChartMaDef[] {
  let spare = 0
  return periods.map((n) => ({
    key: `sma${n}`,
    n,
    label: `${n} SMA`,
    short: `MA${n}`,
    color: PERIOD_COLOR[n] ?? SPARE[spare++ % SPARE.length],
  }))
}

export function userEmaDefs(periods: number[]): ChartMaDef[] {
  let spare = 0
  return periods.map((n) => ({
    key: `ema${n}`,
    n,
    label: `${n} EMA`,
    short: `E${n}`,
    color: PERIOD_COLOR[n] ?? SPARE[spare++ % SPARE.length],
  }))
}

/** Attach the SMAs and the EMAs (the fixed strategy sets, or the user's
 *  `emaPeriods` / `smaPeriods`) to `rows` under their keys (`sma<n>` / `ema<n>`). */
export function attachMas<T extends { close: number }>(rows: T[], emaPeriods?: number[], smaPeriods?: number[]): T[] {
  const closes = rows.map((r) => r.close)
  for (const n of smaPeriods ?? SMA_DEFS.map((d) => d.n)) {
    const s = smaSeries(closes, n)
    rows.forEach((r, i) => ((r as Record<string, unknown>)[`sma${n}`] = s[i]))
  }
  for (const n of emaPeriods ?? EMA_DEFS.map((d) => d.n)) {
    const s = emaSeries(closes, n)
    rows.forEach((r, i) => ((r as Record<string, unknown>)[`ema${n}`] = s[i]))
  }
  return rows
}

// ---- indicator parameters (the stock chart) ----------------------------------

export interface IndicatorSettings {
  bb: { period: number; mult: number }
  macd: { fast: number; slow: number; signal: number }
  rsi: { period: number }
  stoch: { k: number; smooth: number; d: number }
}

/** The values traders expect by default (MACD 12/26/9 — the general indicator,
 *  not the bounce detector's 50/100/9). */
export const DEFAULT_INDICATORS: IndicatorSettings = {
  bb: { period: 20, mult: 2 },
  macd: { fast: 12, slow: 26, signal: 9 },
  rsi: { period: 14 },
  stoch: { k: 14, smooth: 3, d: 3 },
}

/** Each field and its allowed range (shared with the editor's inputs). */
export const INDICATOR_FIELDS: {
  group: keyof IndicatorSettings
  key: string
  label: string
  min: number
  max: number
  step: number
}[] = [
  { group: 'bb', key: 'period', label: 'Period', min: 2, max: 200, step: 1 },
  { group: 'bb', key: 'mult', label: 'Std Dev', min: 0.5, max: 5, step: 0.1 },
  { group: 'macd', key: 'fast', label: 'Fast', min: 2, max: 200, step: 1 },
  { group: 'macd', key: 'slow', label: 'Slow', min: 3, max: 400, step: 1 },
  { group: 'macd', key: 'signal', label: 'Signal', min: 2, max: 100, step: 1 },
  { group: 'rsi', key: 'period', label: 'Period', min: 2, max: 100, step: 1 },
  { group: 'stoch', key: 'k', label: '%K', min: 2, max: 100, step: 1 },
  { group: 'stoch', key: 'smooth', label: 'Smooth', min: 1, max: 20, step: 1 },
  { group: 'stoch', key: 'd', label: '%D', min: 1, max: 20, step: 1 },
]

/** A clean settings object (unknown / out-of-range fields fall back to the
 *  default; MACD's fast must sit under its slow), or null when it isn't one. */
export function cleanIndicators(v: unknown): IndicatorSettings | null {
  if (!v || typeof v !== 'object') return null
  const src = v as Record<string, Record<string, unknown>>
  const out = JSON.parse(JSON.stringify(DEFAULT_INDICATORS)) as IndicatorSettings
  for (const f of INDICATOR_FIELDS) {
    const raw = Number(src[f.group]?.[f.key])
    if (!Number.isFinite(raw)) continue
    const val = f.step >= 1 ? Math.round(raw) : Math.round(raw * 10) / 10
    if (val >= f.min && val <= f.max) (out[f.group] as Record<string, number>)[f.key] = val
  }
  if (out.macd.fast >= out.macd.slow) out.macd = { ...DEFAULT_INDICATORS.macd }
  return out
}
