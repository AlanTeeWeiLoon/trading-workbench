import { SP500_ANNUAL } from './spHistory'

/* Drawdown Recovery maths: a -X% loss needs +Y% to get back, and how long
 * that takes at a given yearly return. The S&P's own record (1928-2025
 * yearly total returns) says how long real falls took to recover. */

/** Gain needed to undo a loss: -50% needs +100%. `lossPct` is positive (50 = -50%). */
export const gainNeeded = (lossPct: number) => (lossPct >= 100 ? Infinity : (1 / (1 - lossPct / 100) - 1) * 100)

/** Years to recover a loss at `ratePct` a year (compounding). */
export function yearsToRecover(lossPct: number, ratePct: number): number {
  if (lossPct <= 0) return 0
  if (lossPct >= 100 || ratePct <= 0) return Infinity
  return Math.log(1 / (1 - lossPct / 100)) / Math.log(1 + ratePct / 100)
}

export interface SpEpisode {
  peakYear: number // the last year-end at the old high
  troughYear: number
  depthPct: number // positive
  recoveredYear: number | null // the year-end back at (or above) the old high
  years: number | null // peak to recovery, in years
}

/** Every S&P fall from a year-end high, measured on year-end values (total
 *  return), with when it was made back. Yearly data hides the intra-year low,
 *  so depths are shallower than the daily record (2020's -34% never shows). */
export function spEpisodes(): SpEpisode[] {
  const out: SpEpisode[] = []
  let value = 1
  let peak = 1
  let peakYear = SP500_ANNUAL[0][0] - 1
  let cur: SpEpisode | null = null
  for (const [year, ret] of SP500_ANNUAL) {
    value *= 1 + ret / 100
    if (value >= peak) {
      if (cur) {
        cur.recoveredYear = year
        cur.years = year - cur.peakYear
        out.push(cur)
        cur = null
      }
      peak = value
      peakYear = year
    } else {
      const depth = (1 - value / peak) * 100
      if (!cur) cur = { peakYear, troughYear: year, depthPct: depth, recoveredYear: null, years: null }
      else if (depth > cur.depthPct) {
        cur.depthPct = depth
        cur.troughYear = year
      }
    }
  }
  if (cur) out.push(cur)
  return out
}

/** The S&P falls at least as deep as `lossPct`, and the typical years they took. */
export function spRecoveryFor(lossPct: number) {
  const eps = spEpisodes().filter((e) => e.depthPct >= Math.max(lossPct, 1) - 1e-9)
  const done = eps.filter((e) => e.years != null).map((e) => e.years as number).sort((a, b) => a - b)
  const median = done.length ? done[Math.floor((done.length - 1) / 2)] : null
  return { episodes: eps, median, longest: done.length ? done[done.length - 1] : null }
}
