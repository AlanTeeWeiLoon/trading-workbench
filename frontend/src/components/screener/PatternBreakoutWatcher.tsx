import { useEffect } from 'react'
import { completeTask, getPositions, getTasks, getWatchlists, pushTask, scanChartPatterns } from '../../api/client'
import { displayCode } from '../../lib/format'
import type { Account } from '../../types'

// A Daily Review task when one of YOUR names (watchlist or held) breaks out of
// a chart pattern: the Pattern Screener's scan over just those tickers, from
// SAVED daily bars (no quota), at most once a day. The watchlist and positions
// are live moomoo reads, so the browser pushes this (the Daily Review rule for
// live data); mounted in the app shell so it runs on any page and the phone.

const KEY = 'patternWatch.lastRun'
const FRESH = 2 // sessions: a breakout older than this is not news any more

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Weekdays strictly after `from` up to and including `to` (holidays aside). */
function sessionsBetween(from: string, to: string) {
  let n = 0
  const d = new Date(from + 'T00:00:00Z')
  const end = new Date(to + 'T00:00:00Z')
  while (d < end) {
    d.setUTCDate(d.getUTCDate() + 1)
    if (d.getUTCDay() % 6 !== 0) n++
  }
  return n
}

/** Old breakout tasks are stale news: keep only the newest one, and drop even
 *  that once its breakouts have aged out of the Pattern Screener's 5-session
 *  window (they'd point at names the screener no longer lists). */
const AGED = 3 // sessions after the task's day (its breakouts were ≤ FRESH old then)

async function retireOld(today: string) {
  const open = (await getTasks()).tasks
    .filter((t) => !t.done && t.key.startsWith('pattern-breakout:'))
    .sort((a, b) => b.key.localeCompare(a.key))
  const stale = open.filter((t, i) => i > 0 || sessionsBetween(t.key.slice('pattern-breakout:'.length), today) > AGED)
  for (const t of stale) await completeTask(t.key, true)
}

const titleFor = (n: number) => (n === 1 ? 'One of your names broke out of a chart pattern' : `${n} of your names broke out of a chart pattern`)
const codeOf = (href?: string | null) => decodeURIComponent(href?.split('/').pop() ?? '')

/** The task is a snapshot; the next close can undo a breakout (LRCX closed back
 *  over its bear-flag level). Re-scan its names on every load and drop the ones
 *  the screener no longer lists, so the review never points at a missing card. */
async function recheck() {
  const task = (await getTasks()).tasks.find((t) => !t.done && t.key.startsWith('pattern-breakout:'))
  const items = task?.items ?? []
  if (!task || items.length === 0) return
  const scan = await scanChartPatterns({ codes: items.map((i) => codeOf(i.href)), statuses: ['breakout'], fetch: 0 })
  // a name with stale or missing bars can't be judged: leave it in
  const still = new Set([...scan.rows.map((r) => r.code), ...scan.stale, ...scan.no_data])
  const keep = items.filter((i) => still.has(codeOf(i.href)))
  if (keep.length === items.length && task.title === titleFor(keep.length)) return
  if (keep.length === 0) {
    await completeTask(task.key, true)
    return
  }
  await pushTask({ key: task.key, category: 'patterns', title: titleFor(keep.length), detail: task.detail ?? undefined, href: keep[0].href ?? undefined, reopen: false, items: keep })
}

export function PatternBreakoutWatcher({ account }: { account: Account }) {
  useEffect(() => {
    const today = ymd(new Date())
    const retire = setTimeout(() => void retireOld(today).then(recheck).catch(() => {}), 15_000)
    try {
      if (localStorage.getItem(KEY) === today) return () => clearTimeout(retire)
    } catch {
      /* no storage: run every session */
    }
    let alive = true
    const t = setTimeout(async () => {
      try {
        const [groups, held] = await Promise.all([getWatchlists().catch(() => []), getPositions(account).catch(() => [])])
        const codes = [...new Set([...groups.flatMap((g) => g.items.map((i) => i.code)), ...held.map((p) => p.code)])].filter((c) => c.startsWith('US.'))
        if (!alive || codes.length === 0) return
        const scan = await scanChartPatterns({ codes, statuses: ['breakout'], fetch: 0 })
        if (!alive) return
        const fresh = scan.rows.filter((r) => r.breakout_date && sessionsBetween(r.breakout_date, r.last_date) <= FRESH)
        try {
          localStorage.setItem(KEY, today)
        } catch {
          /* ignore */
        }
        if (fresh.length === 0) return
        const heldSet = new Set(held.map((p) => p.code))
        await pushTask({
          key: `pattern-breakout:${today}`,
          category: 'patterns',
          title: titleFor(fresh.length),
          detail: 'Tap a name for its chart, levels and measured record on the Pattern Screener.',
          href: `#/screener/patterns/${encodeURIComponent(fresh[0].code)}`,
          reopen: false,
          items: fresh.map((r) => ({
            label: `${displayCode(r.code)}${heldSet.has(r.code) ? ' ★' : ''}`,
            text: `${r.name} ${r.direction === 'bullish' ? '▲ above' : '▼ below'} ${r.breakout} on ${r.breakout_date?.slice(5)} · target ${r.target}`,
            tone: r.direction === 'bullish' ? 'up' : 'down',
            href: `#/screener/patterns/${encodeURIComponent(r.code)}`,
          })),
        })
        await retireOld(today) // today's list supersedes yesterday's
      } catch {
        /* a quiet background check: try again next session */
      }
    }, 20_000) // after the page's own reads
    return () => {
      alive = false
      clearTimeout(t)
      clearTimeout(retire)
    }
  }, [account])
  return null
}
