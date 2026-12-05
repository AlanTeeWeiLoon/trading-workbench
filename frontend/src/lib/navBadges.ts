import { useEffect, useSyncExternalStore } from 'react'
import { getNavBadges, type NavBadge } from '../api/client'

/* Menu badges — "new since you last opened it" per module (backend
 * services/nav_badges.py). One shared poll feeds the desktop rail, the phone
 * tab bar and the More page.
 *
 * Seen-tracking is token based: the server hands each module a `latest` token
 * from its own table; opening the page stores that token, and the badge counts
 * only what's newer. A module never seen before starts at "seen = latest", so
 * a first load doesn't light every badge at once. */

export type BadgeKind = 'count' | 'dot' | 'new'

/** view → how its badge reads. `dot` for busy feeds where a number is noise. */
export const BADGE_KIND: Record<string, BadgeKind> = {
  insight: 'count',
  mail: 'count',
  alerts: 'count',
  signals: 'count',
  qmi: 'count',
  news: 'dot',
  learn: 'new',
  valuation: 'new',
  earnings: 'count',
  watchlist: 'count',
}

/** What a badge is counting, for its hover title. */
export const BADGE_TITLE: Record<string, (n: number) => string> = {
  insight: (n) => `${n} new summar${n === 1 ? 'y' : 'ies'}`,
  mail: (n) => `${n} new mail brief${n === 1 ? '' : 's'}`,
  alerts: (n) => `${n} alert${n === 1 ? '' : 's'} fired`,
  signals: (n) => `${n} signal${n === 1 ? '' : 's'} filled on the latest bar`,
  qmi: (n) => `${n} new Buy Zone call${n === 1 ? '' : 's'}`,
  news: () => 'New headlines',
  learn: () => 'New lessons',
  valuation: (n) => (n ? `${n} newly undervalued` : 'Fresh fair-value import'),
  earnings: (n) => `${n} of your stocks report this week`,
  watchlist: (n) => `${n} watchlist name${n === 1 ? '' : 's'} moving 5%+ today`,
}

const SEEN_KEY = 'nav.seen'
const POLL_MS = 60_000

function readSeen(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') ?? {}
  } catch {
    return {}
  }
}
function writeSeen(s: Record<string, string>) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(s))
  } catch {
    // best-effort
  }
}

let data: Record<string, NavBadge> = {}
let current: string | null = null // the view on screen: its badge stays clear
const listeners = new Set<() => void>()
let timer = 0
const emit = () => listeners.forEach((l) => l())

async function refresh() {
  const seen = readSeen()
  try {
    const res = await getNavBadges(seen)
    let changed = false
    for (const [k, b] of Object.entries(res)) {
      // first sight, or the page is open: you've seen everything up to now
      // ('' = seen, nothing there yet — so the first new item still counts)
      if (seen[k] === undefined || k === current) {
        const tok = b.latest ?? seen[k] ?? ''
        if (seen[k] !== tok) {
          seen[k] = tok
          changed = true
        }
        res[k] = { ...b, count: 0, fresh: false }
      }
    }
    if (changed) writeSeen(seen)
    data = res
    emit()
  } catch {
    // offline / backend down: keep the last badges
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  if (listeners.size === 1) {
    refresh()
    timer = window.setInterval(refresh, POLL_MS)
  }
  return () => {
    listeners.delete(cb)
    if (listeners.size === 0) window.clearInterval(timer)
  }
}

/** Mark the open page's module as seen (clears its badge). */
function markSeen(view: string) {
  current = view
  const b = data[view]
  if (!b?.latest) return
  const seen = readSeen()
  if (seen[view] !== b.latest) writeSeen({ ...seen, [view]: b.latest })
  if (b.count || b.fresh) {
    data = { ...data, [view]: { ...b, count: 0, fresh: false } }
    emit()
  }
}

/** All badges; pass the current view to clear its badge while it's open. */
export function useNavBadges(view?: string): Record<string, NavBadge> {
  const snap = useSyncExternalStore(subscribe, () => data, () => data)
  useEffect(() => {
    if (view) markSeen(view)
  }, [view, snap])
  return snap
}

/** Whether a module has something to show. */
export function hasBadge(b: NavBadge | undefined): boolean {
  return !!b && (b.count > 0 || !!b.fresh)
}
