import { useEffect, useRef } from 'react'
import { getOpenOrders } from '../../api/client'
import { displayCode } from '../../lib/format'
import { useBackendUp } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { OrderRow } from '../../types'

/** Fired on window whenever a paper order changes state (fill, cancel, place),
 *  so open-order lists, positions and the stock chart refresh themselves. */
export const ORDERS_CHANGED = 'paper-orders-changed'

/* App-wide fill notifications (roadmap T2). Paper has no deal push, so this
 * polls today's orders (GET /orders/open?working=false — a live read, 2 s
 * cached server-side) and toasts what changed since the last look:
 * "Filled 51 AAPL @ 333.60", a part fill, a cancel (incl. a day order moomoo
 * expired at the close) or a rejection. The first read only seeds the
 * baseline, so opening the app doesn't replay the day.
 *
 * Cadence: every 20 s while something is working; every 2 min otherwise, so a
 * fill from another device / the moomoo app still surfaces. Paused while the
 * tab is hidden or the server is unreachable. */

const DONE = new Set(['FILLED_ALL', 'CANCELLED_ALL', 'CANCELLED_PART', 'FAILED', 'SUBMIT_FAILED', 'TIMEOUT', 'DELETED'])
const WORKING = new Set(['WAITING_SUBMIT', 'SUBMITTING', 'SUBMITTED', 'FILLED_PART'])

function describe(o: OrderRow, prev: OrderRow | undefined): { text: string; tone: 'success' | 'error' | 'info' } | null {
  const side = o.trd_side.startsWith('BUY') ? 'Bought' : 'Sold'
  const name = displayCode(o.code)
  const px = o.dealt_avg_price ? ` @ ${o.dealt_avg_price}` : ''
  const st = o.order_status ?? ''
  const dealt = o.dealt_qty ?? 0
  if (st === 'FILLED_ALL') return { text: `Filled · ${side} ${dealt} ${name}${px} (paper)`, tone: 'success' }
  if (st === 'FILLED_PART' && dealt > (prev?.dealt_qty ?? 0))
    return { text: `Part filled · ${side} ${dealt} of ${o.qty} ${name}${px} (paper)`, tone: 'info' }
  if (st === 'CANCELLED_ALL' || st === 'CANCELLED_PART')
    return { text: `Order cancelled · ${o.trd_side} ${o.qty} ${name}${dealt ? ` (${dealt} filled)` : ''}`, tone: 'info' }
  if (st === 'FAILED' || st === 'SUBMIT_FAILED' || st === 'TIMEOUT')
    return { text: `Order rejected · ${o.trd_side} ${o.qty} ${name} — ${st.toLowerCase().replace('_', ' ')}`, tone: 'error' }
  return null
}

export function OrderWatcher() {
  const backendUp = useBackendUp()
  const seen = useRef<Map<string, OrderRow> | null>(null)
  const timer = useRef<number>(0)

  useEffect(() => {
    if (!backendUp) return
    let alive = true
    const schedule = (ms: number) => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(tick, ms)
    }
    const tick = async () => {
      if (!alive) return
      if (document.hidden) return schedule(20_000)
      let rows: OrderRow[]
      try {
        rows = await getOpenOrders(undefined, false)
      } catch {
        return schedule(60_000)
      }
      if (!alive) return
      const prev = seen.current
      const next = new Map(rows.map((o) => [o.order_id, o]))
      if (prev) {
        let changed = false
        for (const o of rows) {
          const before = prev.get(o.order_id)
          const moved =
            !before || before.order_status !== o.order_status || (before.dealt_qty ?? 0) !== (o.dealt_qty ?? 0)
          if (!moved) continue
          changed = true
          // A new working order (placed here or elsewhere) needs no toast.
          if (!before && WORKING.has(o.order_status ?? '')) continue
          if (before && DONE.has(before.order_status ?? '')) continue
          const msg = describe(o, before)
          if (msg) pushToast(msg.text, { tone: msg.tone === 'info' ? 'success' : msg.tone })
        }
        if (changed) window.dispatchEvent(new Event(ORDERS_CHANGED))
      }
      seen.current = next
      schedule(rows.some((o) => WORKING.has(o.order_status ?? '')) ? 20_000 : 120_000)
    }
    void tick()
    const onVisible = () => !document.hidden && schedule(500)
    document.addEventListener('visibilitychange', onVisible)
    // A ticket just placed / edited / cancelled something: look sooner.
    const onChanged = () => schedule(3_000)
    window.addEventListener(ORDERS_CHANGED, onChanged)
    return () => {
      alive = false
      window.clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener(ORDERS_CHANGED, onChanged)
    }
  }, [backendUp])
  return null
}
