/* Position Size & Risk (Tools): how many shares so a stop-out loses exactly
 * the chosen slice of the account. Pure maths, no I/O, so it's testable. */

export interface SizeInputs {
  account: number // account value the risk % is taken from
  riskPct: number // e.g. 1 = 1% of the account lost if the stop is hit
  long: boolean
  entry: number
  stop: number
  targetR: number // the target as a multiple of the risk per share
  /** Cap the position's cost at this share of the account (100 = no margin). */
  maxPositionPct: number
}

export interface SizeResult {
  ok: boolean
  error: string | null
  riskPerShare: number
  stopPct: number // distance to the stop as % of the entry
  riskBudget: number // $ the account may lose on this trade
  shares: number
  /** True when the max-position cap, not the risk, set the share count. */
  capped: boolean
  cost: number
  costPct: number // position cost as % of the account
  riskDollars: number // $ actually lost at the stop with the rounded shares
  riskPctActual: number
  target: number
  ladder: { r: number; price: number; pnl: number; pctMove: number }[]
}

const EMPTY: Omit<SizeResult, 'ok' | 'error'> = {
  riskPerShare: 0, stopPct: 0, riskBudget: 0, shares: 0, capped: false, cost: 0,
  costPct: 0, riskDollars: 0, riskPctActual: 0, target: 0, ladder: [],
}

export function positionSize(i: SizeInputs): SizeResult {
  const bad = (error: string): SizeResult => ({ ok: false, error, ...EMPTY })
  if (!(i.account > 0)) return bad('Enter the account value.')
  if (!(i.entry > 0)) return bad('Enter an entry price.')
  if (!(i.stop > 0)) return bad('Enter a stop price.')
  if (i.long ? i.stop >= i.entry : i.stop <= i.entry)
    return bad(i.long ? 'A long stop must sit below the entry.' : 'A short stop must sit above the entry.')
  if (!(i.riskPct > 0)) return bad('Enter the risk % per trade.')

  const dir = i.long ? 1 : -1
  const riskPerShare = Math.abs(i.entry - i.stop)
  const riskBudget = (i.account * i.riskPct) / 100
  const byRisk = Math.floor(riskBudget / riskPerShare + 1e-9)
  const byCap = Math.floor((i.account * (i.maxPositionPct > 0 ? i.maxPositionPct : 100)) / 100 / i.entry + 1e-9)
  const shares = Math.max(0, Math.min(byRisk, byCap))
  const cost = shares * i.entry
  const riskDollars = shares * riskPerShare
  const ladder = [1, 2, 3, i.targetR]
    .filter((r, k, a) => r > 0 && a.indexOf(r) === k)
    .sort((a, b) => a - b)
    .map((r) => {
      const price = i.entry + dir * r * riskPerShare
      return { r, price, pnl: shares * r * riskPerShare, pctMove: ((price - i.entry) / i.entry) * 100 }
    })
  return {
    ok: shares > 0,
    error: shares > 0 ? null : 'The risk budget buys less than one share; widen the risk % or tighten the stop.',
    riskPerShare,
    stopPct: (riskPerShare / i.entry) * 100,
    riskBudget,
    shares,
    capped: byCap < byRisk,
    cost,
    costPct: (cost / i.account) * 100,
    riskDollars,
    riskPctActual: (riskDollars / i.account) * 100,
    target: i.entry + dir * i.targetR * riskPerShare,
    ladder,
  }
}

/** Wilder's ATR over the last `n` bars (simple average of true ranges). */
export function atr(bars: { high: number | null; low: number | null; close: number | null }[], n = 14): number | null {
  const tr: number[] = []
  for (let k = 1; k < bars.length; k++) {
    const { high: h, low: l } = bars[k]
    const pc = bars[k - 1].close
    if (h == null || l == null || pc == null) continue
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)))
  }
  if (tr.length < n) return null
  const last = tr.slice(-n)
  return last.reduce((a, b) => a + b, 0) / n
}
