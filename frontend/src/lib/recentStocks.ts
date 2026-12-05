import { useSyncExternalStore } from 'react'
import { getSetting, putSetting } from '../api/client'

// The stock pages you opened lately, newest first — the Dashboard's Recently
// Viewed strip. Kept locally for an instant read and mirrored to the backend
// setting `recent_stocks` (debounced) so the PC and the phone share one list.

const LS = 'recent.stocks.v1'
const KEY = 'recent_stocks'
const MAX = 12

export type RecentStock = { code: string; at: number }

function readLocal(): RecentStock[] {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || '[]')
    return Array.isArray(v) ? v.filter((r) => r && typeof r.code === 'string') : []
  } catch {
    return []
  }
}

let list: RecentStock[] = readLocal()
const subs = new Set<() => void>()
let timer = 0

function set(next: RecentStock[], sync: boolean) {
  list = next.slice(0, MAX)
  try {
    localStorage.setItem(LS, JSON.stringify(list))
  } catch {
    /* private mode — this session only */
  }
  for (const s of subs) s()
  if (!sync) return
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void putSetting(KEY, list).catch(() => {}), 1500)
}

/** Called by the stock page as it opens. */
export function recordStockView(code: string) {
  set([{ code, at: Date.now() }, ...list.filter((r) => r.code !== code)], true)
}

export function clearRecentStocks() {
  set([], true)
}

// Merge the other device's list once per session (newest visit wins per code).
let pulled = false
function pull() {
  if (pulled) return
  pulled = true
  getSetting<RecentStock[]>(KEY)
    .then((r) => {
      if (!Array.isArray(r.value)) return
      const best = new Map<string, number>()
      for (const x of [...list, ...r.value]) if (x?.code) best.set(x.code, Math.max(best.get(x.code) ?? 0, x.at ?? 0))
      set([...best.entries()].map(([code, at]) => ({ code, at })).sort((a, b) => b.at - a.at), false)
    })
    .catch(() => {})
}

export function useRecentStocks(): RecentStock[] {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      pull()
      return () => subs.delete(cb)
    },
    () => list,
    () => list,
  )
}
