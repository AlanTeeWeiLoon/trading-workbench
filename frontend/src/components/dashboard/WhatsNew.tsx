import { useEffect, useMemo, useState } from 'react'
import { getActivityBatch, markActivitySeenMany } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useLocalState } from '../../hooks/usePersistentState'
import { usePolling } from '../../hooks/usePolling'
import { displayCode } from '../../lib/format'
import { pushToast } from '../../lib/toast'
import type { Account, ActivityKind } from '../../types'
import { KIND } from '../stock/StockActivity'

/* The Dashboard's What's New: the stock page's 🔔 feed across every name you
 * hold or watch (backend stock_activity.batch, saved data only), newest
 * first, with what arrived since you last marked each one read. News is off
 * by default: every big name has dozens of headlines a week. */

const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}
const TONE: Record<string, string> = { up: 'text-up', down: 'text-down', warn: 'text-warn', neutral: 'text-ink-2' }
const ALL = Object.keys(KIND) as ActivityKind[]
const DEFAULT_KINDS = ALL.filter((k) => k !== 'news')

export function WhatsNew({ codes, account }: { codes: string[]; account: Account }) {
  const [kinds, setKinds] = useLocalState<ActivityKind[]>('whatsNew.kinds', DEFAULT_KINDS)
  const [onlyNew, setOnlyNew] = useLocalState('whatsNew.onlyNew', false)
  const [tick, setTick] = useState(0)
  const key = codes.join(',')
  const feed = usePolling(
    () => (codes.length ? getActivityBatch({ codes, days: 7, kinds, limit: 80 }) : Promise.resolve(null)),
    300_000,
    [key, kinds.join(','), tick],
  )
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [kinds.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const d = feed.data
  const unreadTotal = useMemo(() => Object.values(d?.unread ?? {}).reduce((a, b) => a + b, 0), [d])
  const items = (d?.items ?? []).filter((i) => !onlyNew || i.unread)
  const markAll = async () => {
    try {
      await markActivitySeenMany(Object.keys(d?.unread ?? {}))
      setTick((n) => n + 1)
      pushToast('Marked everything read', { tone: 'success' })
    } catch (e) {
      pushToast(`Couldn't mark it read: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    }
  }
  if (!codes.length) return <p className="py-4 text-center text-[12.5px] text-ink-muted">Add names to a watchlist to follow them here.</p>
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <button
          type="button"
          onClick={() => setOnlyNew(!onlyNew)}
          aria-pressed={onlyNew}
          className={`cursor-pointer rounded-full border px-2 py-0.5 font-semibold ${onlyNew ? 'border-brand/60 bg-brand/15 text-brand' : 'border-hairline text-ink-muted hover:text-ink-2'}`}
        >
          {unreadTotal ? `${unreadTotal} New` : 'New Only'}
        </button>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="cursor-pointer rounded-full border border-hairline px-2 py-0.5 font-semibold text-ink-muted hover:text-ink-2"
        >
          Kinds · {kinds.length}/{ALL.length}
        </button>
        {unreadTotal > 0 && (
          <button type="button" onClick={markAll} className="ml-auto cursor-pointer rounded-full border border-hairline px-2 py-0.5 font-semibold text-ink-muted hover:text-ink">
            Mark All Read
          </button>
        )}
      </div>
      {open && (
        <div className="ui-rise flex flex-wrap gap-1">
          {ALL.map((k) => {
            const on = kinds.includes(k)
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => setKinds(on ? kinds.filter((x) => x !== k) : [...kinds, k])}
                className={`cursor-pointer rounded-full border px-2 py-0.5 text-[11px] font-semibold ${on ? 'text-ink' : 'border-hairline text-ink-muted opacity-60'}`}
                style={on ? { borderColor: `${KIND[k].color}88`, background: `${KIND[k].color}18` } : undefined}
              >
                {KIND[k].icon} {KIND[k].label}
              </button>
            )
          })}
        </div>
      )}
      {d === null && feed.data === null && !feed.error ? (
        <div className="space-y-1.5">{[0, 1, 2, 3].map((i) => <div key={i} className="h-9 animate-pulse rounded-lg bg-page/60" />)}</div>
      ) : items.length === 0 ? (
        <p className="py-4 text-center text-[12.5px] text-ink-muted">{onlyNew ? 'Nothing new since you last looked.' : 'Nothing on your names in the last 7 days.'}</p>
      ) : (
        <ul className="max-h-[26rem] min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain pr-0.5">
          {items.map((i) => {
            const k = KIND[i.kind] ?? { icon: '•', color: '#9aa4ae', label: i.kind }
            return (
              <li key={`${i.code}-${i.id}`}>
                <a
                  href={i.href ?? stockHref(i.code, account)}
                  className={`flex items-start gap-2 rounded-lg border px-2 py-1.5 hover:border-edge ${i.unread ? 'border-brand/30 bg-brand/[0.06]' : 'border-hairline bg-page/30'}`}
                >
                  <span className="mt-0.5 text-[13px] leading-none" style={{ color: k.color }} title={k.label} aria-hidden>
                    {k.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <b className="shrink-0 text-[12px] text-ink">{displayCode(i.code)}</b>
                      <span className={`min-w-0 truncate text-[12px] font-semibold ${TONE[i.tone] ?? 'text-ink-2'}`}>{i.title}</span>
                    </span>
                    {i.detail && <span className="block truncate text-[11px] text-ink-muted">{i.detail}</span>}
                  </span>
                  <span className="shrink-0 text-[10.5px] tabular-nums text-ink-muted">
                    {i.unread && <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-brand align-middle" aria-label="new" />}
                    {ago(i.at)}
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      )}
      {d && d.total > items.length && !onlyNew && (
        <p className="px-1 text-[10.5px] text-ink-muted">Latest {items.length} of {d.total} · open a stock&apos;s 🔔 for its full feed</p>
      )}
    </div>
  )
}
