/* Growth Projector maths (Tools page). Pure functions, client-side so every
 * slider redraws instantly; the measured inputs (monthly returns) come from
 * backend services/growth_tools.py.
 *
 * Conventions: rates are annual FRACTIONS (0.1 = 10%/yr). Money goes in at the
 * START of each month (a DCA buy on payday), then the month's return applies.
 * The monthly contribution steps up once a year by `stepUp`. `fee` is an
 * annual drag (fund expense ratio / platform fee), taken monthly.
 *
 * Retirement: with `retireAt` set, contributions stop after that many years
 * and `withdraw` comes OUT at the start of every month instead, raised each
 * year by `withdrawGrowth` (e.g. inflation). The pot can't go below zero: the
 * month it would, it's empty ("runs out"). */

export interface GrowthInputs {
  start: number
  monthly: number
  years: number
  stepUp: number
  fee: number
  /** Years of investing before withdrawals start (unset / 0 = never). */
  retireAt?: number
  /** Monthly withdrawal in the first retired year. */
  withdraw?: number
  /** Yearly raise of the withdrawal (fraction). */
  withdrawGrowth?: number
}

export interface YearPoint {
  year: number
  value: number
  contributed: number
  withdrawn: number
}

const monthlyRate = (annual: number, fee: number) => Math.pow((1 + annual) * (1 - fee), 1 / 12) - 1

export const retiring = (inp: Pick<GrowthInputs, 'retireAt' | 'withdraw'>) => !!inp.retireAt && (inp.withdraw ?? 0) > 0

/** Money in (+) or out (−) at the start of month `i` (0-based). */
export function flowAt(inp: Omit<GrowthInputs, 'years'>, i: number): number {
  const y = Math.floor(i / 12)
  if (inp.retireAt && i >= inp.retireAt * 12) {
    return -(inp.withdraw ?? 0) * Math.pow(1 + (inp.withdrawGrowth ?? 0), y - inp.retireAt)
  }
  return inp.monthly * Math.pow(1 + inp.stepUp, y)
}

/** One month: the flow, floored at an empty pot, then the month's return.
 *  Returns [new value, money in, money actually taken out]. */
function step(v: number, flow: number, growth: number): [number, number, number] {
  if (flow >= 0) return [(v + flow) * growth, flow, 0]
  const take = Math.min(v, -flow)
  return [(v - take) * growth, 0, take]
}

/** Deterministic compounding at a fixed annual rate, one point per year (0..years). */
export function project(inp: GrowthInputs, annual: number): YearPoint[] {
  const g = 1 + monthlyRate(annual, inp.fee)
  let v = inp.start
  let put = inp.start
  let out$ = 0
  const out: YearPoint[] = [{ year: 0, value: v, contributed: put, withdrawn: 0 }]
  for (let y = 0; y < inp.years; y++) {
    for (let k = 0; k < 12; k++) {
      const [nv, inn, took] = step(v, flowAt(inp, y * 12 + k), g)
      v = nv
      put += inn
      out$ += took
    }
    out.push({ year: y + 1, value: v, contributed: put, withdrawn: out$ })
  }
  return out
}

/** Months until the value first reaches `goal` at a fixed rate (null = not within 100 years). */
export function monthsToGoal(inp: GrowthInputs, annual: number, goal: number): number | null {
  if (goal <= inp.start) return 0
  const g = 1 + monthlyRate(annual, inp.fee)
  let v = inp.start
  for (let i = 0; i < 1200; i++) {
    v = step(v, flowAt(inp, i), g)[0]
    if (v >= goal) return i + 1
  }
  return null
}

/** With withdrawals: the month the pot runs dry at a fixed rate, looking up to
 *  100 years out (null = it never does). */
export function monthsUntilEmpty(inp: GrowthInputs, annual: number): number | null {
  if (!retiring(inp)) return null
  const g = 1 + monthlyRate(annual, inp.fee)
  let v = inp.start
  for (let i = 0; i < 1200; i++) {
    const f = flowAt(inp, i)
    if (f < 0 && v <= -f) return i + 1
    v = step(v, f, g)[0]
  }
  return null
}

/** Today's money: deflate a value `years` out by `inflation`/yr. */
export const real = (value: number, years: number, inflation: number) => value / Math.pow(1 + inflation, years)

/** Seeded RNG (mulberry32) so the range band doesn't shimmer on every redraw. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface BandPoint {
  year: number
  p10: number
  p25: number
  p50: number
  p75: number
  p90: number
  contributed: number
}

export interface Band {
  points: BandPoint[]
  /** Share of paths that end below the money put in. */
  lossChance: number
  /** With withdrawals: share of paths whose money lasts the whole horizon. */
  lastChance: number | null
  paths: number
}

const q = (sorted: number[], p: number) => {
  const i = (sorted.length - 1) * p
  const lo = Math.floor(i)
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (i - lo)
}

/** A range of outcomes by re-drawing history: each path strings together random
 *  12-month BLOCKS of the measured monthly returns (blocks keep a crash's run of
 *  bad months together, which single-month draws would scatter). It assumes the
 *  future looks like a shuffled version of the measured past — no more. */
export function bootstrap(inp: GrowthInputs, monthly: number[], paths = 800, block = 12): Band | null {
  const n = monthly.length
  if (n < 12) return null
  const feeM = Math.pow(1 - inp.fee, 1 / 12)
  const rand = rng(n * 7919 + Math.round(inp.years * 31))
  const years = inp.years
  const byYear: number[][] = Array.from({ length: years + 1 }, () => new Array(paths))
  const contributed: number[] = [inp.start]
  let put = inp.start
  for (let y = 0; y < years; y++) {
    for (let k = 0; k < 12; k++) put += Math.max(0, flowAt(inp, y * 12 + k))
    contributed.push(put)
  }
  const withdrawing = retiring(inp)
  let losses = 0
  let emptied = 0
  for (let p = 0; p < paths; p++) {
    let v = inp.start
    byYear[0][p] = v
    let pos = 0
    let left = 0
    let dry = false
    for (let y = 0; y < years; y++) {
      for (let k = 0; k < 12; k++) {
        if (left === 0) {
          pos = Math.floor(rand() * n)
          left = block
        }
        const f = flowAt(inp, y * 12 + k)
        if (f < 0 && v <= -f) dry = true
        v = step(v, f, (1 + monthly[pos % n]) * feeM)[0]
        pos++
        left--
      }
      byYear[y + 1][p] = v
    }
    if (v < put) losses++
    if (dry) emptied++
  }
  const points = byYear.map((vals, year) => {
    const s = [...vals].sort((a, b) => a - b)
    return { year, p10: q(s, 0.1), p25: q(s, 0.25), p50: q(s, 0.5), p75: q(s, 0.75), p90: q(s, 0.9), contributed: contributed[year] }
  })
  return { points, lossChance: losses / paths, lastChance: withdrawing ? 1 - emptied / paths : null, paths }
}

export interface ReplayPoint {
  m: string
  value: number
  contributed: number
  withdrawn: number
}

/** What really happened: invest `start` at the first month and `monthly` every
 *  month after, through the measured monthly returns in order. */
export function replay(inp: Omit<GrowthInputs, 'years'>, monthly: { m: string; r: number }[]): ReplayPoint[] {
  const feeM = Math.pow(1 - inp.fee, 1 / 12)
  let v = inp.start
  let put = inp.start
  let took = 0
  const out: ReplayPoint[] = []
  monthly.forEach((mr, i) => {
    const [nv, inn, t] = step(v, i === 0 ? 0 : flowAt(inp, i), (1 + mr.r) * feeM)
    v = nv
    put += inn
    took += t
    out.push({ m: mr.m, value: v, contributed: put, withdrawn: took })
  })
  return out
}

/** A fixed-rate series over the same months (bank / cash / an assumption), for replay comparisons. */
export function replayFixed(inp: Omit<GrowthInputs, 'years'>, months: string[], annual: number): ReplayPoint[] {
  const r = Math.pow(1 + annual, 1 / 12) - 1
  return replay({ ...inp, fee: 0 }, months.map((m) => ({ m, r })))
}

/** Annualised return of a replay (money-weighted would need IRR; this is the
 *  simple "what rate turns the deposits into the end value" solved by bisection). */
export function impliedRate(inp: Pick<GrowthInputs, 'start' | 'monthly' | 'stepUp'>, months: number, end: number): number | null {
  if (months < 1 || end <= 0) return null
  let lo = -0.95
  let hi = 3
  for (let it = 0; it < 80; it++) {
    const mid = (lo + hi) / 2
    const m = Math.pow(1 + mid, 1 / 12) - 1
    let v = inp.start
    for (let i = 0; i < months; i++) {
      const c = i === 0 ? 0 : inp.monthly * Math.pow(1 + inp.stepUp, Math.floor(i / 12))
      v = (v + c) * (1 + m)
    }
    if (v > end) hi = mid
    else lo = mid
  }
  return (lo + hi) / 2
}

/** Compact money: 1.2K / 3.4M / 5.6B. */
export function compact(v: number, cur = '$'): string {
  const a = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (a >= 1e9) return `${sign}${cur}${(a / 1e9).toFixed(a >= 1e10 ? 1 : 2)}B`
  if (a >= 1e6) return `${sign}${cur}${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`
  if (a >= 1e4) return `${sign}${cur}${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`
  return `${sign}${cur}${Math.round(a).toLocaleString()}`
}

export const money = (v: number, cur = '$') => `${v < 0 ? '-' : ''}${cur}${Math.round(Math.abs(v)).toLocaleString()}`

export type Rebalance = 'yearly' | 'monthly' | 'none'

/** A weighted mix of several monthly-return series, over the months they all
 *  share. `yearly` resets to the target weights every December (the usual
 *  plan), `monthly` every month, `none` lets winners grow (buy and hold). */
export function mixMonthly(assets: { monthly: { m: string; r: number }[]; weight: number }[], rebalance: Rebalance): { m: string; r: number }[] {
  const live = assets.filter((a) => a.weight > 0 && a.monthly.length)
  if (!live.length) return []
  const maps = live.map((a) => new Map(a.monthly.map((x) => [x.m, x.r])))
  const months = live[0].monthly.map((x) => x.m).filter((m) => maps.every((mp) => mp.has(m)))
  const total = live.reduce((s, a) => s + a.weight, 0)
  const target = live.map((a) => a.weight / total)
  let vals = [...target]
  const out: { m: string; r: number }[] = []
  for (const m of months) {
    const before = vals.reduce((s, v) => s + v, 0)
    vals = vals.map((v, i) => v * (1 + (maps[i].get(m) as number)))
    const after = vals.reduce((s, v) => s + v, 0)
    out.push({ m, r: after / before - 1 })
    if (rebalance === 'monthly' || (rebalance === 'yearly' && m.endsWith('-12'))) vals = target.map((w) => w * after)
  }
  return out
}

/** Yearly rate, worst month-end drop and span of a monthly-return series. */
export function seriesStats(monthly: { m: string; r: number }[]) {
  if (!monthly.length) return null
  let v = 1
  let peak = 1
  let dd = 0
  let ddAt = monthly[0].m
  for (const x of monthly) {
    v *= 1 + x.r
    if (v > peak) peak = v
    if (v / peak - 1 < dd) {
      dd = v / peak - 1
      ddAt = x.m
    }
  }
  return { cagr: Math.pow(v, 12 / monthly.length) - 1, maxDrawdown: dd, drawdownAt: ddAt, start: monthly[0].m, end: monthly[monthly.length - 1].m, years: monthly.length / 12 }
}
