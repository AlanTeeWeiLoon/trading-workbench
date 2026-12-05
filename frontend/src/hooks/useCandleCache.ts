import { usePageVisible } from '../lib/pageVisible'
import { useCallback, useEffect, useRef, useState } from 'react'
import { retryDelay } from './usePolling'
import { getCandles } from '../api/client'
import type { CandlePoint } from '../types'

// A small, bounded, session-wide memo of fetched candle series. Flipping between
// timeframes (15m / 30m / 1h / Daily …) you've already opened is then instant:
// the cached array is returned synchronously — no skeleton blank, no refetch, no
// re-parse of a big intraday payload. `usePolling` blanks its data on every dep
// change, which is what made intraday switching stutter even once the backend was
// serving from cache. This keeps the chart on screen and reuses the same array
// reference, so React does the minimum work on a switch.
type Entry = { rows: CandlePoint[]; at: number }
const CACHE = new Map<string, Entry>()
const CAP = 32 // plenty for a few tickers × timeframes; oldest evicted past this

function remember(key: string, rows: CandlePoint[]) {
  CACHE.delete(key) // re-insert so iteration order is roughly least-recently-used
  CACHE.set(key, { rows, at: Date.now() })
  if (CACHE.size > CAP) {
    const oldest = CACHE.keys().next().value
    if (oldest !== undefined) CACHE.delete(oldest)
  }
}

/** Candle series for one (code, days, tf, ext), cached across timeframe switches.
 *  Returns cached data immediately; refreshes in the background only when the
 *  cached copy is older than `intervalMs`. Drop-in shape-compatible with the
 *  `usePolling` result the chart already consumes. */
export function useCandleCache(
  code: string,
  days: number,
  tf: string,
  ext: boolean,
  intervalMs = 600_000,
) {
  const key = `${code}|${days}|${tf}|${ext ? 1 : 0}`
  const [, bump] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const keyRef = useRef(key)
  keyRef.current = key
  // Paused while the page is kept mounted but hidden (lib/pageVisible).
  const pageVisible = usePageVisible()
  const visibleRef = useRef(pageVisible)
  visibleRef.current = pageVisible
  const retryRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    let alive = true
    let fails = 0
    let retryTimer = 0
    const fetchNow = async () => {
      window.clearTimeout(retryTimer)
      try {
        const rows = await getCandles(code, days, tf, ext)
        if (!alive) return
        fails = 0
        remember(key, rows)
        if (keyRef.current === key) {
          setError(null)
          bump((n) => n + 1)
        }
      } catch (e) {
        if (alive && keyRef.current === key) {
          setError(e instanceof Error ? e.message : String(e))
          // a failure retries soon (10 s, 20 s, 40 s … up to the interval)
          fails += 1
          retryTimer = window.setTimeout(() => {
            if (!document.hidden && visibleRef.current) void fetchNow()
          }, retryDelay(fails, intervalMs))
        }
      }
    }
    retryRef.current = fetchNow
    const entry = CACHE.get(key)
    const fresh = entry != null && Date.now() - entry.at < intervalMs
    if (entry) bump((n) => n + 1) // show the cached copy instantly on switch
    if (!fresh) void fetchNow() // fetch only when missing or stale
    const timer = window.setInterval(() => {
      if (!document.hidden && visibleRef.current) void fetchNow()
    }, intervalMs)
    const onVisible = () => {
      const e = CACHE.get(key)
      if (!document.hidden && visibleRef.current && (e == null || Date.now() - e.at >= intervalMs)) void fetchNow()
    }
    staleCheck.current = onVisible
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      window.clearTimeout(retryTimer)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, intervalMs])

  // Back on a kept page: refetch if it went stale while hidden.
  const staleCheck = useRef<() => void>(() => {})
  const wasVisible = useRef(pageVisible)
  useEffect(() => {
    if (pageVisible && !wasVisible.current) staleCheck.current()
    wasVisible.current = pageVisible
  }, [pageVisible])

  const refresh = useCallback(() => retryRef.current(), [])
  return { data: CACHE.get(key)?.rows ?? null, error, refresh }
}
