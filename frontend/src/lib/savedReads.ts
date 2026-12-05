// Which reads were answered from the phone's saved copy (the service worker
// tags them X-From-Cache / X-Saved-At), so a page showing SAVED prices can say
// so: "Saved 4:05 PM · not live". The API client records every read here; a
// live answer to the same path clears it.
import { useEffect, useState } from 'react'

const saved = new Map<string, number | null>() // path → saved-at (ms) or null if unknown
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function noteRead(path: string, fromCache: boolean, savedAt: number | null) {
  const had = saved.has(path)
  if (fromCache) saved.set(path, savedAt)
  else if (had) saved.delete(path)
  else return
  emit()
}

/** The OLDEST saved-at among reads matching `match` that came from the saved
 *  copy (undefined when every matching read was live). */
export function useSavedAt(match: (path: string) => boolean): number | null | undefined {
  const pick = () => {
    let out: number | null | undefined
    for (const [p, at] of saved) {
      if (!match(p)) continue
      if (out === undefined || (at != null && (out == null || at < out))) out = at
    }
    return out
  }
  const [v, setV] = useState(pick)
  useEffect(() => {
    const on = () => setV(pick())
    listeners.add(on)
    on()
    return () => {
      listeners.delete(on)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return v
}

/** True once any PRICE read on this page was answered from a saved copy. */
export const PRICE_PATHS = ['/stock_info', '/candles', '/quotes', '/positions', '/account_summary', '/pnl_curve', '/orders', '/alerts', '/signal_summary']
export const isPricePath = (p: string) => PRICE_PATHS.some((x) => p.startsWith(x))

export function savedLabel(at: number | null): string {
  if (at == null) return 'Saved copy · not live'
  const d = new Date(at)
  const today = new Date().toDateString() === d.toDateString()
  const t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `Saved ${today ? t : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${t}`} · not live`
}
