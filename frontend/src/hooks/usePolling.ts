import { usePageVisible } from '../lib/pageVisible'
import { onRefreshAll } from '../lib/refreshAll'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fresh } from '../api/client'

/** Poll `fetcher` every `intervalMs`; pauses while the tab is hidden — or
 *  while its page is kept mounted but hidden (lib/pageVisible) — and refetches
 *  immediately when it becomes visible again. Extra `deps`
 *  (e.g. the selected account) reset the data and refetch on change.
 *
 *  `refresh()` is the other kind of refetch: same data, just newer. It keeps
 *  what is on screen while it asks, so a page that refetches after its own
 *  write doesn't blank into skeletons and replay every entrance animation —
 *  which is what bumping a `deps` nonce does, because a dep change means
 *  "this is different data". Resolves true when the fetch succeeded. */
/** How long to wait before retrying after `n` failures in a row: 10 s, 20 s,
 *  40 s … doubling, capped at the poller's own interval. */
export const retryDelay = (n: number, intervalMs: number) => Math.min(intervalMs, 10_000 * 2 ** Math.min(n - 1, 8))

export function usePolling<T>(
  fetcher: () => Promise<T>,
  /** a number, or a STABLE function read at each wait (lib/marketClock's
   *  QUOTE_POLL: fast in the US session, slow outside it) */
  interval: number | (() => number),
  deps: readonly unknown[] = [],
  /** `readyMs`: once data has arrived, poll this (slower) often instead —
   *  check briskly until it's there, then just keep it fresh. `ready` says
   *  what "arrived" means (default: any non-null response). */
  opts: { readyMs?: number; ready?: (d: T) => boolean } = {},
) {
  const intervalMs = typeof interval === 'function' ? interval() : interval
  const intervalFn = typeof interval === 'function' ? interval : null
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  const [refreshing, setRefreshing] = useState(false)
  const pageVisible = usePageVisible()
  const visibleRef = useRef(pageVisible)
  visibleRef.current = pageVisible
  const live = () => visibleRef.current && !document.hidden
  const has = useRef(false)
  // consecutive failures — a failed read retries soon (10 s, 20 s, 40 s …,
  // never later than the normal interval) instead of waiting a whole cycle
  const fails = useRef(0)
  const readyMs = opts.readyMs
  const readyRef = useRef(opts.ready)
  readyRef.current = opts.ready

  // The last response as JSON: a poll that brings back the SAME data keeps the
  // old object, so React skips the re-render. Most polls return unchanged
  // data, and each new object re-rendered the whole page under it - on the
  // stock page every few seconds, which is what made a chart drag hitch.
  const lastJson = useRef<string | null>(null)

  const tick = useCallback(async (): Promise<boolean> => {
    try {
      const d = await fetcherRef.current()
      let j: string | null = null
      try {
        j = JSON.stringify(d) ?? null
      } catch {
        j = null // not serialisable: always take the new value
      }
      if (j == null || j !== lastJson.current) {
        lastJson.current = j
        setData(d)
      }
      has.current = d != null && (readyRef.current ? readyRef.current(d) : true)
      fails.current = 0
      setError(null)
      return true
    } catch (e) {
      fails.current += 1
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }, [])

  const refresh = useCallback(async (): Promise<boolean> => {
    setRefreshing(true)
    try {
      // an asked-for refresh skips the read cache (api/client FRESH)
      return await fresh(() => tick())
    } finally {
      setRefreshing(false)
    }
  }, [tick])

  useEffect(() => {
    setData(null)
    lastJson.current = null
    setError(null)
    has.current = false
    fails.current = 0
    // A chain of timeouts (not one interval), each scheduled AFTER its read
    // finishes, so the wait can be the short retry delay after a failure, or
    // `readyMs` the moment data is in.
    let timer = 0
    let alive = true
    const schedule = () => {
      window.clearTimeout(timer)
      if (!alive) return
      const every = intervalFn ? intervalFn() : intervalMs
      const wait = fails.current > 0 ? retryDelay(fails.current, every) : readyMs && has.current ? readyMs : every
      timer = window.setTimeout(() => void run(), wait)
    }
    const run = async () => {
      if (live()) await tick()
      schedule()
    }
    void run()
    const onVis = () => void run()
    document.addEventListener('visibilitychange', onVis)
    // "Refresh All" (lib/refreshAll) re-reads every mounted, visible poller at once
    const offRefresh = onRefreshAll(() => live() && void refresh())
    return () => {
      alive = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVis)
      offRefresh()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalFn ?? intervalMs, readyMs, tick, ...deps])

  // Back on a kept page: catch up at once, then the interval carries on.
  const wasVisible = useRef(pageVisible)
  useEffect(() => {
    if (pageVisible && !wasVisible.current && !document.hidden) void tick()
    wasVisible.current = pageVisible
  }, [pageVisible, tick])

  return { data, error, refresh, refreshing }
}
