/* Break-Even / Average Down (Tools): what an add-on buy does to the average
 * cost, the price that gets you back to even after fees, and how far that is
 * from the market. Pure maths, testable. */

export interface AvgInputs {
  qty: number // shares held now
  avg: number // average cost per share now
  price: number // the market price now
  addQty: number // shares to buy
  addPrice: number // price paid for them
  feePerOrder: number // $ per order (the add-on buy and the final sell)
}

export interface AvgResult {
  ok: boolean
  error: string | null
  newQty: number
  newAvg: number
  avgChange: number // new avg − old avg
  avgChangePct: number
  added: number // $ the add-on costs (incl. its fee)
  totalCost: number // all money in (incl. fees)
  breakEven: number // the sell price that returns every dollar in, after the sell fee
  breakEvenBefore: number // the same without the add-on
  movePct: number // price move needed from `price` to `breakEven`
  moveBeforePct: number
  plNow: number // unrealised P&L at `price` after the add-on (before the sell fee)
}

export function averageDown(i: AvgInputs): AvgResult {
  const empty = { newQty: 0, newAvg: 0, avgChange: 0, avgChangePct: 0, added: 0, totalCost: 0, breakEven: 0, breakEvenBefore: 0, movePct: 0, moveBeforePct: 0, plNow: 0 }
  if (!(i.qty > 0) || !(i.avg > 0)) return { ok: false, error: 'Enter the shares you hold and their average cost.', ...empty }
  if (!(i.price > 0)) return { ok: false, error: 'Enter the current price.', ...empty }
  if (i.addQty < 0 || (i.addQty > 0 && !(i.addPrice > 0))) return { ok: false, error: 'Enter the add-on price.', ...empty }
  const fee = Math.max(0, i.feePerOrder || 0)
  const base = i.qty * i.avg
  const addFee = i.addQty > 0 ? fee : 0
  const added = i.addQty * i.addPrice + addFee
  const newQty = i.qty + i.addQty
  const newAvg = (base + i.addQty * i.addPrice) / newQty
  const totalCost = base + added
  const breakEven = (totalCost + fee) / newQty
  const breakEvenBefore = (base + fee) / i.qty
  return {
    ok: true,
    error: null,
    newQty,
    newAvg,
    avgChange: newAvg - i.avg,
    avgChangePct: (newAvg / i.avg - 1) * 100,
    added,
    totalCost,
    breakEven,
    breakEvenBefore,
    movePct: (breakEven / i.price - 1) * 100,
    moveBeforePct: (breakEvenBefore / i.price - 1) * 100,
    plNow: newQty * i.price - totalCost,
  }
}

/** Shares to buy at `price` so the average becomes `target` (fees aside).
 *  Only possible when the price is on the far side of the target from the
 *  average (buying below to lower it, above to raise it). */
export function sharesForTarget(qty: number, avg: number, price: number, target: number): number | null {
  if (!(qty > 0) || !(avg > 0) || !(price > 0) || !(target > 0)) return null
  const lowering = target < avg
  if (lowering ? !(price < target) : !(price > target)) return null
  return Math.ceil((qty * (avg - target)) / (target - price) - 1e-9)
}
