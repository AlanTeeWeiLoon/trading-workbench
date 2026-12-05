// "Refresh All": every read on the page fetches again, now. The short in-memory
// share cache is dropped first (or a re-read would get the answer from a few
// seconds ago), then every usePolling reader and every useRefreshTick user
// re-runs. Pages that aren't mounted aren't touched.
import { useEffect, useRef, useState } from 'react'
import { clearSharedCache } from '../api/client'
import { usePageVisible } from './pageVisible'

const EVT = 'app-refresh-all'

export function requestRefreshAll() {
  clearSharedCache()
  window.dispatchEvent(new Event(EVT))
}

export function onRefreshAll(fn: () => void): () => void {
  window.addEventListener(EVT, fn)
  return () => window.removeEventListener(EVT, fn)
}

/** A counter that bumps on every Refresh All — put it in a one-shot fetch's deps. */
export function useRefreshTick(): number {
  const [n, setN] = useState(0)
  const visible = useRef(true)
  visible.current = usePageVisible() // a kept-but-hidden page sits it out
  useEffect(() => onRefreshAll(() => visible.current && setN((x) => x + 1)), [])
  return n
}
