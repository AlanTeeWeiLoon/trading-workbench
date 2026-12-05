import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getStockActivity, markStockActivitySeen } from '../../api/client'
import { useDismiss } from '../../hooks/useDismiss'
import { usePolling } from '../../hooks/usePolling'
import { useScrollLock } from '../../hooks/useScrollLock'
import { displayCode } from '../../lib/format'
import { useIsCompact } from '../../lib/viewport'
import type { ActivityItem, ActivityKind, StockActivityFeed } from '../../types'
import { CHART_FOCUS_EVENT, type ChartFocusLevel } from '../charts/Charts'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'

/* The stock page's 🔔: everything new about this ticker in one feed — alerts
 * that fired, what the followed sources said, news, your orders and managed
 * exits, fair-value changes, signals and setups, earnings, Mentor's trades,
 * your notes, Lens, QMI, trading emails (backend services/stock_activity.py,
 * saved data only). The badge counts what arrived since you last opened it;
 * "seen" lives on the server, so the phone and the PC agree. */

export const KIND: Record<ActivityKind, { label: string; icon: string; color: string }> = {
  alert: { label: 'Alerts', icon: '🔔', color: '#ec6fae' },
  insight: { label: 'Insight', icon: '🎙', color: '#a78bfa' },
  social: { label: 'TrendFeed', icon: '📈', color: '#8b5cf6' },
  news: { label: 'News', icon: '📰', color: '#3987e5' },
  order: { label: 'Orders', icon: '🧾', color: '#22b8cf' },
  exit: { label: 'Exits', icon: '🛡', color: '#f59e0b' },
  fairvalue: { label: 'Fair Value', icon: '⚖', color: '#0d9488' },
  signal: { label: 'Signals', icon: '📡', color: '#199e70' },
  setup: { label: 'Setups', icon: '🎯', color: '#22c55e' },
  earnings: { label: 'Earnings', icon: '📊', color: '#a855f7' },
  mentor: { label: 'Mentor', icon: '🎯', color: '#fab219' },
  note: { label: 'Notes', icon: '📝', color: '#9aa4ae' },
  lens: { label: 'Lens', icon: '✦', color: '#7c6cf0' },
  qmi: { label: 'QMI', icon: '🧭', color: '#46b3a3' },
  mail: { label: 'Mail', icon: '✉', color: '#38bdf8' },
}
const TONE: Record<string, string> = { up: 'text-up', down: 'text-down', warn: 'text-warn', neutral: 'text-ink-2' }
const RANGES = [7, 30] as const
// the kinds whose row still leads somewhere (the owner: no hopping to other pages,
// except where the detail lives there — Signals; a news row opens the article)
const LINKED = new Set<ActivityKind>(['signal', 'setup', 'news'])

function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
function dayLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const diff = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function StockActivityBell({ code, compact: small = false }: { code: string; compact?: boolean }) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(7)
  const feed = usePolling(() => getStockActivity(code, days), 120_000, [code, days])
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const seenAt = feed.data?.seen_at ?? null
  const items = feed.data?.items ?? []
  const unread = useMemo(() => items.filter((i) => !seenAt || i.at > seenAt), [items, seenAt])
  const fresh = unread.some((i) => Date.now() - new Date(i.at).getTime() < 86400000)

  const close = () => {
    setOpen(false)
    // everything shown is now read (the unread dots stay visible while it's open)
    if (unread.length) void markStockActivitySeen(code).then(() => feed.refresh()).catch(() => {})
  }
  useEffect(() => setOpen(false), [code])

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-label={`Activity for ${displayCode(code)}${unread.length ? `, ${unread.length} new` : ''}`}
        title={unread.length ? `${unread.length} new since you last looked` : 'Everything new about this stock'}
        className={`relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border transition ${
          small ? 'h-6 w-6' : 'h-7 w-7'
        } ${open ? 'border-brand/60 bg-brand/15 text-brand' : unread.length ? 'border-brand/40 text-brand hover:bg-brand/10' : 'border-edge text-ink-muted hover:border-ink-muted hover:text-ink'}`}
      >
        <svg viewBox="0 0 24 24" className={small ? 'h-3.5 w-3.5' : 'h-4 w-4'} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9a6 6 0 1 1 12 0c0 4.5 1.5 6 2 7H4c.5-1 2-2.5 2-7z" />
          <path d="M10 19a2 2 0 0 0 4 0" />
        </svg>
        {unread.length > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[9.5px] font-bold tabular-nums text-on-brand">
            {fresh && <span className="absolute inset-0 animate-ping rounded-full bg-brand opacity-40 motion-reduce:hidden" />}
            <span className="relative">{unread.length > 99 ? '99+' : unread.length}</span>
          </span>
        )}
      </button>
      {open && (
        <ActivityPanel
          code={code}
          anchor={btn}
          items={items}
          upcoming={feed.data?.upcoming ?? []}
          seenAt={seenAt}
          days={days}
          setDays={setDays}
          loading={feed.data === null && !feed.error}
          error={feed.error}
          onRetry={() => void feed.refresh()}
          onClose={close}
          onMarkRead={() => void markStockActivitySeen(code).then(() => feed.refresh()).catch(() => {})}
        />
      )}
    </>
  )
}

function ActivityPanel({
  code,
  anchor,
  items,
  upcoming,
  seenAt,
  days,
  setDays,
  loading,
  error,
  onRetry,
  onClose,
  onMarkRead,
}: {
  code: string
  anchor: React.RefObject<HTMLButtonElement | null>
  items: ActivityItem[]
  upcoming: NonNullable<StockActivityFeed['upcoming']>
  seenAt: string | null
  days: number
  setDays: (d: (typeof RANGES)[number]) => void
  loading: boolean
  error: string | null
  onRetry: () => void
  onClose: () => void
  onMarkRead: () => void
}) {
  const sheet = useIsCompact()
  const box = useRef<HTMLDivElement>(null)
  const [kind, setKind] = useState<ActivityKind | 'all' | 'new'>('all')
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  useScrollLock(sheet)
  useDismiss(box, onClose, { also: () => anchor.current, scroll: !sheet })
  useLayoutEffect(() => {
    if (sheet || !anchor.current) return
    const r = anchor.current.getBoundingClientRect()
    // under the bell, its left edge a little before it, kept on-screen
    const w = Math.min(432, window.innerWidth - 24)
    setPos({ top: r.bottom + 8, left: Math.max(12, Math.min(r.left - 48, window.innerWidth - w - 12)) })
  }, [sheet, anchor])

  const isNew = (i: ActivityItem) => !seenAt || i.at > seenAt
  const newOnes = items.filter(isNew)
  const counts = useMemo(() => {
    const m = new Map<ActivityKind, number>()
    for (const i of items) m.set(i.kind, (m.get(i.kind) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [items])
  const shown = kind === 'all' ? items : kind === 'new' ? newOnes : items.filter((i) => i.kind === kind)
  const groups = useMemo(() => {
    const out: { day: string; rows: ActivityItem[] }[] = []
    for (const i of shown.slice(0, 200)) {
      const d = dayLabel(i.at)
      const last = out[out.length - 1]
      if (last && last.day === d) last.rows.push(i)
      else out.push({ day: d, rows: [i] })
    }
    return out
  }, [shown])
  // "since you last looked": the new items by kind
  const sinceLine = useMemo(() => {
    const m = new Map<ActivityKind, number>()
    for (const i of newOnes) m.set(i.kind, (m.get(i.kind) ?? 0) + 1)
    return [...m.entries()].map(([k, n]) => `${n} ${KIND[k].label}`).join(' · ')
  }, [newOnes])

  const chip = (on: boolean) =>
    `inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
      on ? 'border-brand/60 bg-brand/15 text-ink' : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
    }`

  const body = (
    <div
      ref={box}
      role="dialog"
      aria-label={`Activity for ${displayCode(code)}`}
      className={
        sheet
          ? 'ui-sheet fixed inset-x-0 bottom-0 z-[55] flex max-h-[82dvh] flex-col overscroll-contain rounded-t-2xl border border-hairline bg-page pb-[env(safe-area-inset-bottom)] shadow-2xl'
          : 'ui-dock fixed z-[55] flex max-h-[min(40rem,75vh)] w-[min(27rem,calc(100vw-1.5rem))] flex-col rounded-2xl border border-hairline bg-page shadow-2xl'
      }
      style={sheet ? undefined : pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
    >
      {sheet && <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-edge" />}
      <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3">
        <h3 className="text-[15px] font-semibold text-ink">
          Activity <span className="text-ink-muted">· {displayCode(code)}</span>
        </h3>
        <div className="ml-auto inline-flex rounded-full border border-hairline p-0.5 text-[11px]">
          {RANGES.map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d}
              className={`cursor-pointer rounded-full px-2 py-0.5 font-semibold ${days === d ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink'}`}>
              {d}D
            </button>
          ))}
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="cursor-pointer px-1 text-[15px] text-ink-muted hover:text-ink">
          ✕
        </button>
      </div>

      <div className="mx-4 mb-2 flex shrink-0 items-center gap-2 rounded-lg border border-hairline bg-surface/60 px-3 py-2 text-[12px]">
        {newOnes.length ? (
          <>
            <span className="h-2 w-2 shrink-0 rounded-full bg-brand" />
            <span className="min-w-0 flex-1 text-ink-2">
              <b className="text-ink">{newOnes.length} new</b> since you last looked{sinceLine ? `: ${sinceLine}` : ''}
            </span>
            <button type="button" onClick={onMarkRead} className="shrink-0 cursor-pointer font-semibold text-brand hover:underline">
              Mark All Read
            </button>
          </>
        ) : (
          <span className="text-ink-muted">You&apos;re up to date{seenAt ? ` · last looked ${ago(seenAt)}` : ''}.</span>
        )}
      </div>

      {upcoming.length > 0 && (
        <div className="mx-4 mb-2 shrink-0">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-widest text-ink-muted">Coming Up</p>
          <ul className="space-y-1">
            {upcoming.map((u) => {
              const days = Math.round((new Date(u.date + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86400000)
              const color = u.kind === 'earnings' ? KIND.earnings.color : '#eab308'
              return (
                <li key={u.kind + u.date} className="flex items-center gap-2.5 rounded-lg border border-hairline bg-surface/60 px-2 py-1.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[13px]" style={{ backgroundColor: `${color}22`, color }}>
                    {u.kind === 'earnings' ? KIND.earnings.icon : '💵'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-semibold text-ink">{u.title}</span>
                    {u.detail && <span className="block truncate text-[11.5px] text-ink-muted">{u.detail}</span>}
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-[12px] font-semibold tabular-nums text-ink-2">
                      {new Date(u.date + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </span>
                    <span className={`block text-[10.5px] font-semibold ${days <= 7 ? 'text-warn' : 'text-ink-muted'}`}>
                      {days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {items.length > 0 && (
        <div className="mx-4 mb-2 flex shrink-0 flex-wrap gap-1.5">
          <button type="button" className={chip(kind === 'all')} onClick={() => setKind('all')}>All {items.length}</button>
          {newOnes.length > 0 && (
            <button type="button" className={chip(kind === 'new')} onClick={() => setKind('new')}>New {newOnes.length}</button>
          )}
          {counts.map(([k, n]) => (
            <button key={k} type="button" className={chip(kind === k)} onClick={() => setKind(k)}>
              <span style={{ color: KIND[k].color }}>{KIND[k].icon}</span>
              {KIND[k].label} <span className="text-ink-muted">{n}</span>
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3">
        {loading && (
          <div className="space-y-2">
            <SkeletonBar className="h-12 w-full rounded-lg" />
            <SkeletonBar className="h-12 w-full rounded-lg" />
          </div>
        )}
        {error && !items.length && <ErrorNote onRetry={onRetry}>{error}</ErrorNote>}
        {!loading && !error && shown.length === 0 && (
          <p className="py-6 text-center text-[12.5px] text-ink-muted">Nothing in the last {days} days.</p>
        )}
        {groups.map((g) => (
          <div key={g.day} className="mb-2">
            <p className="sticky top-0 z-10 bg-page/95 py-1 text-[10.5px] font-semibold uppercase tracking-widest text-ink-muted backdrop-blur">{g.day}</p>
            <ul className="space-y-1">
              {g.rows.map((i) => {
                const meta = KIND[i.kind]
                const href = i.href && LINKED.has(i.kind) ? i.href : null
                const external = !!href && /^https?:/.test(href)
                // a fired alert with a price level: tap to draw it on this page's chart
                const showOnChart = i.kind === 'alert' && i.level != null
                  ? () => {
                      onClose()
                      const detail: ChartFocusLevel = { code, price: i.level as number, label: 'Alert hit', at: i.at }
                      document.querySelector<HTMLElement>(`[data-page-chart="${CSS.escape(code)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                      window.setTimeout(() => window.dispatchEvent(new CustomEvent(CHART_FOCUS_EVENT, { detail })), 50)
                    }
                  : null
                const inner = (
                  <>
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[13px]" style={{ backgroundColor: `${meta.color}22`, color: meta.color }}>
                      {meta.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className={`min-w-0 flex-1 truncate text-[12.5px] font-semibold ${TONE[i.tone] ?? 'text-ink'}`}>{i.title}</span>
                        <span className="shrink-0 text-[10.5px] tabular-nums text-ink-muted">{ago(i.at)}</span>
                      </span>
                      {i.detail && <span className="line-clamp-2 text-[11.5px] leading-snug text-ink-muted">{i.detail}</span>}
                      {showOnChart && <span className="mt-0.5 inline-block text-[11px] font-semibold text-brand">Show on Chart</span>}
                    </span>
                    {isNew(i) && <span aria-label="new" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />}
                  </>
                )
                const cls = 'flex gap-2.5 rounded-lg border border-transparent px-2 py-1.5 transition'
                return (
                  <li key={i.id}>
                    {showOnChart ? (
                      <button type="button" onClick={showOnChart} className={`${cls} w-full cursor-pointer text-left hover:border-hairline hover:bg-surface`} title="Draw this alert's level on the chart">
                        {inner}
                      </button>
                    ) : href ? (
                      <a
                        href={href}
                        onClick={external ? undefined : onClose}
                        {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
                        className={`${cls} hover:border-hairline hover:bg-surface`}
                        title={meta.label}
                      >
                        {inner}
                      </a>
                    ) : (
                      <div className={cls} title={meta.label}>{inner}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
  return createPortal(
    <>
      {sheet && <div className="ui-fade fixed inset-0 z-[54] touch-none bg-black/50" aria-hidden />}
      {body}
    </>,
    document.body,
  )
}
