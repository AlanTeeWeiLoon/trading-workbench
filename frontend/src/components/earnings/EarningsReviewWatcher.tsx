import { useEffect } from 'react'
import { getEarningsWeek, pushTask } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import type { Account, EarningsCalItem } from '../../types'
import { pctFrac, saneSurprise } from './verdict'

// After a name you hold reports, a Daily Review task asks you to go through it:
// one per stock per report, opening its stock page (where the Earnings Track
// Record opens by itself for a fresh report). Spending a moment on that page
// ticks it off (tasks_service: the `stock:` dwell rule). Watchlist names that
// reported the same day share one task (a long watchlist would otherwise bury
// the list), opening the Earnings page; reading that page ticks it off.
//
// Earnings live on moomoo, not SQLite, so the browser pushes these (the
// Daily Review rule for live data). Mounted in the app shell, not in the
// Dashboard's earnings widget, so it runs on any page and on the phone.

/** How many days after the report the reminder still appears. */
const WINDOW_DAYS = 4
const EVERY_MS = 60 * 60_000

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const mondayOf = (d: Date) => {
  const m = new Date(d)
  m.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return ymd(m)
}

const TIMING = { before: 'before the open', after: 'after the close', regular: '' } as const

function line(label: string, beat: boolean | null, surprise: number | null, est: number | null) {
  if (beat == null) return null
  const s = saneSurprise(surprise, est)
  if (s != null && Math.abs(s) < 0.0005) return `${label} in line`
  return `${label} ${beat ? 'beat' : 'miss'}${s != null ? ` (${pctFrac(s, 1)})` : ''}`
}

const results = (it: EarningsCalItem) =>
  [
    line('EPS', it.eps_beat, it.eps_surprise_pct, it.eps_predict),
    line('Revenue', it.revenue_beat, it.revenue_surprise_pct, it.revenue_predict),
  ].filter(Boolean) as string[]

const dayLabel = (day: string) => new Date(day + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Up both = up, down both = down, mixed / one-sided = neutral. */
const toneOf = (it: EarningsCalItem): 'up' | 'down' | 'neutral' => {
  const v = [it.eps_beat, it.revenue_beat].filter((x) => x != null)
  if (v.length && v.every(Boolean)) return 'up'
  if (v.length && v.every((x) => !x)) return 'down'
  return 'neutral'
}

/** One task for the watchlist names that reported on `day`: a tappable row per
 *  name (its result, opening its stock page). */
function watchTask(day: string, items: EarningsCalItem[], account: Account) {
  const n = items.length
  return {
    key: `earnings-watch:${day}`,
    category: 'earnings' as const,
    title: `${n} watchlist name${n === 1 ? '' : 's'} reported ${dayLabel(day)}`,
    detail: 'Tap a name to open it. Reading the Earnings page ticks this off.',
    href: '#/earnings',
    reopen: false,
    items: items.map((it) => ({
      label: displayCode(it.code),
      text: results(it).join(' · ') || 'Reported',
      tone: toneOf(it),
      href: stockHref(it.code, account),
    })),
  }
}

function reviewTask(it: EarningsCalItem, account: Account) {
  const day = (it.date ?? '').slice(0, 10)
  const when = dayLabel(day)
  const result = results(it)
  return {
    key: `earnings-review:${it.code}:${day}`,
    category: 'earnings' as const,
    title: `${displayCode(it.code)} reported${it.period ? ` ${it.period}` : ''}: go through it`,
    detail:
      `You hold it · reported ${when}${TIMING[it.timing] ? `, ${TIMING[it.timing]}` : ''}. ` +
      'Check: thesis intact? Guidance raised or cut? Stop / target need moving? Fair value changed?',
    href: stockHref(it.code, account),
    reopen: false,
    items: result.length ? [{ label: displayCode(it.code), text: result.join(' · '), tone: toneOf(it), href: stockHref(it.code, account) }] : [],
  }
}

export function EarningsReviewWatcher({ account }: { account: Account }) {
  useEffect(() => {
    let alive = true
    const run = async () => {
      const today = new Date()
      const from = new Date(today)
      from.setDate(today.getDate() - WINDOW_DAYS)
      const weeks = new Set([mondayOf(from), mondayOf(today)])
      const todayIso = ymd(today)
      const fromIso = ymd(from)
      for (const wk of weeks) {
        let res
        try {
          res = await getEarningsWeek(wk, 'position,watchlist', false)
        } catch {
          continue // OpenD down / offline: try again next round
        }
        if (!alive) return
        const watched = new Map<string, EarningsCalItem[]>()
        for (const d of res.days)
          for (const it of [...d.before, ...d.regular, ...d.after]) {
            const day = (it.date ?? d.date).slice(0, 10)
            if (!it.released || !(it.held || it.watched) || day < fromIso || day > todayIso) continue
            if (it.held) pushTask(reviewTask({ ...it, date: day }, account)).catch(() => {})
            else watched.set(day, [...(watched.get(day) ?? []), it])
          }
        for (const [day, items] of watched) pushTask(watchTask(day, items, account)).catch(() => {})
      }
    }
    // a beat after load, so the first paint's own calls go first
    const first = window.setTimeout(run, 8000)
    const t = window.setInterval(run, EVERY_MS)
    return () => {
      alive = false
      window.clearTimeout(first)
      window.clearInterval(t)
    }
  }, [account])
  return null
}
