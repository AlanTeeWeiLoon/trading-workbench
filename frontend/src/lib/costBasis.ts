import { useCallback, useSyncExternalStore } from 'react'
import type { Position } from '../types'

/** Which cost a position is measured against.
 *  - avg (default): what you paid per share for the shares you still hold.
 *  - diluted: moomoo's own default — also spreads past realized P&L on the
 *    stock over the remaining shares (a loss on earlier round trips raises it).
 *  Device-local, like the other display preferences. */
export type CostBasis = 'avg' | 'diluted'

const KEY = 'positions.costBasis'
const EVT = 'cost-basis'

function read(): CostBasis {
  try {
    return localStorage.getItem(KEY) === 'diluted' ? 'diluted' : 'avg'
  } catch {
    return 'avg'
  }
}

function subscribe(cb: () => void) {
  window.addEventListener(EVT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(EVT, cb)
    window.removeEventListener('storage', cb)
  }
}

export function useCostBasis(): [CostBasis, (b: CostBasis) => void] {
  const basis = useSyncExternalStore(subscribe, read, () => 'avg' as CostBasis)
  const set = useCallback((b: CostBasis) => {
    try {
      localStorage.setItem(KEY, b)
    } catch {
      /* private mode — still switch for this page view */
    }
    window.dispatchEvent(new Event(EVT))
  }, [])
  return [basis, set]
}

/** True when moomoo reports a diluted cost that differs from the average one. */
export function hasDilutedCost(p: Position): boolean {
  return p.diluted_cost != null && p.cost_price != null && Math.abs(p.diluted_cost - p.cost_price) > 1e-6
}

/** The position with cost / P&L / P&L % on the chosen basis. The API's own
 *  fields are the average basis; the diluted ones swap in when asked. */
export function withBasis(p: Position, basis: CostBasis): Position {
  if (basis === 'avg' || !hasDilutedCost(p)) return p
  return {
    ...p,
    cost_price: p.diluted_cost ?? p.cost_price,
    pl_val: p.diluted_pl_val ?? p.pl_val,
    pl_ratio: p.diluted_pl_ratio ?? p.pl_ratio,
  }
}
