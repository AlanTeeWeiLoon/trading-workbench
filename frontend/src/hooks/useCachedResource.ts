import { usePageVisible } from '../lib/pageVisible'
import { useCallback, useEffect, useRef, useState } from 'react'
import { retryDelay } from './usePolling'

// A generic, bounded, session-wide memo of any fetched value — the same trick
// `useCandleCache` uses for candle series, generalized. `usePolling` blanks its
// data to null on every mount, so a component that remounts (navigating away and
// back to a page) flashes empty until its fetch resolves. This returns the last
// cached value SYNCHRONOUSLY on remount — no blank — and revalidates in the
// background only when the cached copy is older than `intervalMs`. Use it for
// values that don't change much between visits (portfolio equity, a P&L curve).
type Entry = { data: unknown; at: number }
const CACHE = new Map<string, Entry>()
const CAP = 64

// Opt-in browser-storage copy (`persist`), so a value survives a reload / app
// relaunch too: one localStorage key holding the newest PERSIST_CAP entries.
// Wrapped in try/catch everywhere - storage can be full, blocked or private.
const STORE_KEY = 'cached-resource:v1'
const PERSIST_CAP = 40
function loadStore(): Record<string, Entry> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Record<string, Entry>
  } catch {
    return {}
  }
}
function persistEntry(key: string, e: Entry) {
  try {
    const all = loadStore()
    all[key] = e
    const keep = Object.entries(all)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, PERSIST_CAP)
    localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(keep)))
  } catch {
    /* storage full / unavailable: the in-memory copy still works */
  }
}
function fromStore(key: string): Entry | undefined {
  const e = loadStore()[key]
  if (e) CACHE.set(key, e)
  return e
}

function remember(key: string, data: unknown, persist = false) {
  CACHE.delete(key) // re-insert so iteration order is roughly least-recently-used
  const e = { data, at: Date.now() }
  CACHE.set(key, e)
  if (persist) persistEntry(key, e)
  if (CACHE.size > CAP) {
    const oldest = CACHE.keys().next().value
    if (oldest !== undefined) CACHE.delete(oldest)
  }
}

/** Cached async value keyed by `key`. Returns the cached copy immediately (null
 *  only on the very first load, before anything is cached), refreshing in the
 *  background on an interval and when the tab regains focus. Shape-compatible
 *  with the `usePolling` result (`{ data, error }`). */
export function useCachedResource<T>(
  key: string,
  fetcher: () => Promise<T>,
  intervalMs = 60_000,
  opts: { persist?: boolean } = {},
) {
  const persist = !!opts.persist
  // A persisted copy (an earlier visit, even before a reload) shows at once.
  if (persist && !CACHE.has(key)) fromStore(key)
  const [, bump] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const keyRef = useRef(key)
  keyRef.current = key
  // Paused while the page is kept mounted but hidden (lib/pageVisible).
  const pageVisible = usePageVisible()
  const visibleRef = useRef(pageVisible)
  visibleRef.current = pageVisible
  // The fetcher is usually a fresh arrow each render; keep the latest without
  // making it an effect dependency (which would re-subscribe every render).
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const retryRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    let alive = true
    let fails = 0
    let retryTimer = 0
    const fetchNow = async () => {
      window.clearTimeout(retryTimer)
      try {
        const data = await fetcherRef.current()
        if (!alive) return
        fails = 0
        remember(key, data, persist)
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
    if (entry) bump((n) => n + 1) // show the cached copy instantly on remount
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
  }, [key, intervalMs, persist])

  // Back on a kept page: refetch if it went stale while hidden.
  const staleCheck = useRef<() => void>(() => {})
  const wasVisible = useRef(pageVisible)
  useEffect(() => {
    if (pageVisible && !wasVisible.current) staleCheck.current()
    wasVisible.current = pageVisible
  }, [pageVisible])

  const retry = useCallback(() => retryRef.current(), [])
  return { data: (CACHE.get(key)?.data as T | undefined) ?? null, error, retry, refresh: retry }
}
