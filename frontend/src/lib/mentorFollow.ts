// Following Mentor: which of his trades the owner also holds (paper or real), the
// stop alert for them, and the Daily Review reminder when his stories show
// an exit. Positions are live moomoo reads, so this runs in the browser.
import { useEffect, useState } from 'react'
import { getPositions } from '../api/client'
import type { Account, Position, TraderTrade } from '../types'

export type MyHolding = { account: Account; qty: number; cost: number | null; price: number | null; pl: number | null }
export type MyHoldings = Record<string, MyHolding[]>

export async function fetchMyHoldings(): Promise<MyHoldings> {
  const out: MyHoldings = {}
  const res = await Promise.allSettled((['paper', 'real'] as const).map((a) => getPositions(a).then((rows) => [a, rows] as const)))
  for (const r of res) {
    if (r.status !== 'fulfilled') continue
    const [account, rows] = r.value
    for (const p of rows as Position[]) {
      if (!p.qty) continue
      ;(out[p.code] ??= []).push({ account, qty: p.qty, cost: p.cost_price, price: p.current_price, pl: p.pl_ratio })
    }
  }
  return out
}

/** Both accounts' positions by code (refreshed every 2 minutes). */
export function useMyHoldings(): MyHoldings {
  const [h, setH] = useState<MyHoldings>({})
  useEffect(() => {
    let alive = true
    const load = () => fetchMyHoldings().then((x) => alive && setH(x)).catch(() => {})
    load()
    const id = window.setInterval(load, 120_000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [])
  return h
}

/** His stop: the logged one, else his measured habit — ~5% under his cost. */
export const mentorStop = (t: TraderTrade) => t.stop_price ?? Math.round(t.entry_price * 0.95 * 100) / 100

export const WATCH: Record<string, { label: string; verb: string; cls: string }> = {
  sold: { label: 'Sold', verb: 'sold', cls: 'border-down/50 bg-down/10 text-down' },
  trimmed: { label: 'Trimmed', verb: 'trimmed', cls: 'border-warn/50 bg-warn/10 text-warn' },
  maybe_sold: { label: 'Possibly Sold', verb: 'may have sold', cls: 'border-warn/50 bg-warn/10 text-warn' },
}
