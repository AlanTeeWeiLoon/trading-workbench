import { usePageVisible } from '../lib/pageVisible'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getSignalSummaries } from '../api/client'
import type { SignalSummary } from '../types'
import { onRefreshAll } from '../lib/refreshAll'

/** How long a ticker set's verdicts are reused: they move with the daily bar
 *  (cache-only candles), so a few minutes old is as good as new. */
const FRESH_MS = 5 * 60_000
/** Last answer per ticker set, kept across pages: landing back on the
 *  Dashboard / Signals / Watchlist shows it at once instead of a skeleton and
 *  a re-run of the whole batch. */
const memo = new Map<string, { at: number; map: Map<string, SignalSummary> }>()
onRefreshAll(() => memo.clear())

/** Signal Summary verdicts for a list of tickers (the batch form, no
 *  supporting reads), keyed by code. Refetches when the ticker set changes,
 *  when `refreshKey` changes (e.g. after a Track), and every 10 minutes —
 *  reusing a fresh answer for the same set (FRESH_MS).
 *  `null` while the first answer is on its way. */
export function useSignalSummaries(codes: string[], refreshKey: unknown = 0) {
  const key = useMemo(() => [...new Set(codes)].sort().join(','), [codes])
  // The answer is tagged with the ticker set it was for, so a changed set
  // reads as loading (null) rather than briefly showing the old one.
  const [state, setState] = useState<{ key: string; map: Map<string, SignalSummary> } | null>(() => {
    const m = memo.get(key)
    return m ? { key, map: m.map } : null
  })
  const [tick, setTick] = useState(0)
  const pageVisible = usePageVisible() // paused on a kept-but-hidden page
  useEffect(() => {
    if (!pageVisible) return
    const t = window.setInterval(() => !document.hidden && setTick((n) => n + 1), 600_000)
    return () => window.clearInterval(t)
  }, [pageVisible])
  // a refreshKey change or the 10-minute tick means "re-ask", not "reuse"
  const forced = useRef({ refreshKey, tick })
  useEffect(() => {
    if (!key) {
      setState({ key, map: new Map() })
      return
    }
    const force = forced.current.refreshKey !== refreshKey || forced.current.tick !== tick
    forced.current = { refreshKey, tick }
    const m = memo.get(key)
    if (m) setState((st) => (st?.key === key && st.map === m.map ? st : { key, map: m.map }))
    if (m && !force && Date.now() - m.at < FRESH_MS) return
    let alive = true
    getSignalSummaries(key.split(',').slice(0, 300))
      .then((rows) => {
        const map = new Map(rows.map((r) => [r.code, r]))
        memo.set(key, { at: Date.now(), map })
        if (alive) setState({ key, map })
      })
      .catch(() => alive && setState((st) => (st?.key === key ? st : { key, map: new Map() })))
    return () => {
      alive = false
    }
  }, [key, refreshKey, tick])
  return state?.key === key ? state.map : null
}
