import { useEffect } from 'react'
import { getActivityBatch, getPositions, getWatchlists, pushTask } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useLocalState } from '../../hooks/usePersistentState'
import { displayCode } from '../../lib/format'
import type { Account, ActivityBatch } from '../../types'

// The important things that happen on YOUR names (watchlist or held), as one
// Daily Review task a day: a price alert fired, an order filled, a managed
// exit fired (or needs you), a followed source turning bearish. Built from
// the same saved-data feed as the stock page's 🔔 (stock_activity.batch); the
// watchlist and positions are live moomoo reads, so the browser pushes it.
// Each kind can be muted in Preferences → Daily Review.

export type PushKind = 'alert' | 'fill' | 'exit' | 'bearish' | 'position'
export const PUSH_KINDS: [PushKind, string, string][] = [
  ['alert', 'Alert Fired', 'One of your price alerts on a watched or held name fired'],
  ['fill', 'Order Filled', 'A paper order on one of your names filled'],
  ['exit', 'Managed Exit', 'An app-managed exit fired, or needs your attention'],
  ['bearish', 'Source Turned Bearish', 'A followed source made a bearish call on one of your names'],
  ['position', 'Position Analyzer', 'A holding turned Sell, Review or Add in the Position Analyzer'],
]
export const PUSH_KINDS_KEY = 'activity.pushKinds'
const SENT = 'activity.pushed'
const EVERY_MS = 30 * 60_000

type Item = ActivityBatch['items'][number]
const kindOf = (i: Item): PushKind | null =>
  i.kind === 'alert'
    ? 'alert'
    : i.kind === 'order' && / filled /.test(i.title)
      ? 'fill'
      : i.kind === 'exit'
        ? 'exit'
        : i.kind === 'insight' && i.tone === 'down'
          ? 'bearish'
          : null

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 'Nov 5': the day a line is about (a source call's video date, else when it happened). */
const dayOf = (i: Item) => {
  const d = i.date ? new Date(`${i.date}T12:00:00`) : new Date(i.at)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function ActivityWatcher({ account }: { account: Account }) {
  const [on] = useLocalState<PushKind[]>(PUSH_KINDS_KEY, PUSH_KINDS.map((k) => k[0]))
  const key = on.join(',')
  useEffect(() => {
    if (on.length === 0) return
    let alive = true
    const run = async () => {
      try {
        const [groups, held] = await Promise.all([getWatchlists().catch(() => []), getPositions(account).catch(() => [])])
        const codes = [...new Set([...groups.flatMap((g) => g.items.map((i) => i.code)), ...held.map((p) => p.code)])]
        if (!alive || !codes.length) return
        const feed = await getActivityBatch({ codes, days: 1, kinds: ['alert', 'order', 'exit', 'insight'], limit: 200 })
        if (!alive) return
        const today = ymd(new Date())
        const todays = feed.items.filter((i) => i.unread && ymd(new Date(i.at)) === today)
        const picked = todays.filter((i) => {
          const k = kindOf(i)
          return k != null && on.includes(k)
        })
        if (!picked.length) return
        let sent: string[] = []
        try {
          sent = JSON.parse(localStorage.getItem(SENT) ?? '[]')
        } catch {
          sent = []
        }
        const ids = picked.map((i) => `${i.code}|${i.id}`)
        const fresh = ids.some((id) => !sent.includes(id))
        const counts = new Map<PushKind, number>()
        for (const i of picked) counts.set(kindOf(i)!, (counts.get(kindOf(i)!) ?? 0) + 1)
        const label = PUSH_KINDS.filter(([k]) => counts.has(k)).map(([k, l]) => `${counts.get(k)} ${l.toLowerCase()}`)
        await pushTask({
          key: `activity:${today}`,
          category: 'activity',
          title: `New on your names: ${label.join(', ')}`,
          detail: 'Tap a line to open that stock. Mute a kind in Preferences → Daily Review.',
          href: stockHref(picked[0].code, account),
          // a NEW item reopens it; the same items re-pushed keep it ticked off
          reopen: fresh,
          items: picked.slice(0, 15).map((i) => ({
            label: displayCode(i.code),
            text: `${i.title} · ${dayOf(i)}${i.detail ? ` · ${i.detail}` : ''}`.slice(0, 140),
            tone: i.tone === 'up' ? 'up' : i.tone === 'down' ? 'down' : 'neutral',
            href: stockHref(i.code, account),
          })),
        })
        try {
          localStorage.setItem(SENT, JSON.stringify([...new Set([...sent, ...ids])].slice(-300)))
        } catch {
          /* ignore */
        }
      } catch {
        /* quiet background check: next round */
      }
    }
    const first = setTimeout(run, 25_000)
    const every = setInterval(run, EVERY_MS)
    return () => {
      alive = false
      clearTimeout(first)
      clearInterval(every)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, key])
  return null
}
