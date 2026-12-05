/* Strategy Equity Simulator (Tools): Monte Carlo of an account trading one
 * setup at a fixed risk % of CURRENT equity (so it compounds both ways).
 *
 * Each trade is a win of +winR, a loss of −1R or a scratch (0R), drawn with
 * the measured rates. backtest_stats keeps only the summary (win / loss
 * counts and the average R), not every trade's R, so the win size is set so
 * the expectancy equals the measured average R:
 *   avgR = pWin·winR − pLoss  →  winR = (avgR + pLoss) / pWin
 * Seeded, so the same inputs always draw the same paths. */

export interface SimInputs {
  pWin: number // 0-1
  pLoss: number // 0-1; the rest are scratches at 0R
  winR: number // R gained on a win
  riskPct: number // % of current equity risked per trade
  trades: number // trades per path
  start: number
  ruinPct: number // "ruin" = equity at or below this % of the start, at any point
  paths?: number
  seed?: number
}

export interface SimResult {
  expectancy: number // R per trade
  bands: { t: number; p10: number; p25: number; p50: number; p75: number; p90: number }[]
  final: { p10: number; p50: number; p90: number }
  ddMedian: number // worst peak-to-trough drop on a typical path, %
  ddBad: number // the same on a bad path (90th percentile), %
  ruin: number // share of paths that hit the ruin level
  loseMoney: number // share of paths that end below the start
  streakMedian: number // longest run of losses on a typical path
  streakBad: number
}

function mulberry32(a: number) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const q = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]

/** The win size that reproduces a measured average R. */
export const winRFor = (pWin: number, pLoss: number, avgR: number) => (pWin > 0 ? (avgR + pLoss) / pWin : 0)

export function simulate(i: SimInputs): SimResult {
  const paths = i.paths ?? 2000
  const rnd = mulberry32(i.seed ?? 42)
  const n = Math.max(1, Math.round(i.trades))
  const risk = i.riskPct / 100
  const ruinAt = i.start * (i.ruinPct / 100)
  const step = Math.max(1, Math.floor(n / 60)) // ~60 points on the chart
  const ticks: number[] = []
  for (let t = 0; t <= n; t += step) ticks.push(t)
  if (ticks[ticks.length - 1] !== n) ticks.push(n)
  const at: number[][] = ticks.map(() => [])
  const finals: number[] = []
  const dds: number[] = []
  const streaks: number[] = []
  let ruined = 0
  for (let p = 0; p < paths; p++) {
    let eq = i.start
    let peak = eq
    let dd = 0
    let run = 0
    let worstRun = 0
    let hit = false
    let k = 0
    if (ticks[0] === 0) at[k++].push(eq)
    for (let t = 1; t <= n; t++) {
      const u = rnd()
      const r = u < i.pWin ? i.winR : u < i.pWin + i.pLoss ? -1 : 0
      eq = Math.max(0, eq * (1 + risk * r))
      if (r < 0) {
        run++
        worstRun = Math.max(worstRun, run)
      } else if (r > 0) run = 0
      peak = Math.max(peak, eq)
      dd = Math.max(dd, peak > 0 ? 1 - eq / peak : 0)
      if (eq <= ruinAt) hit = true
      if (k < ticks.length && ticks[k] === t) at[k++].push(eq)
    }
    finals.push(eq)
    dds.push(dd * 100)
    streaks.push(worstRun)
    if (hit) ruined++
  }
  const sort = (a: number[]) => [...a].sort((x, y) => x - y)
  const fs = sort(finals)
  const ds = sort(dds)
  const ss = sort(streaks)
  return {
    expectancy: i.pWin * i.winR - i.pLoss,
    bands: ticks.map((t, j) => {
      const s = sort(at[j])
      return { t, p10: q(s, 0.1), p25: q(s, 0.25), p50: q(s, 0.5), p75: q(s, 0.75), p90: q(s, 0.9) }
    }),
    final: { p10: q(fs, 0.1), p50: q(fs, 0.5), p90: q(fs, 0.9) },
    ddMedian: q(ds, 0.5),
    ddBad: q(ds, 0.9),
    ruin: ruined / paths,
    loseMoney: finals.filter((f) => f < i.start).length / paths,
    streakMedian: q(ss, 0.5),
    streakBad: q(ss, 0.9),
  }
}
