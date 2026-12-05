import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { autoCompletePage, completeTask, getTasks, TASKS_EVENT } from '../../api/client'
import { pushToast } from '../../lib/toast'
import type { TaskCategory, TaskItem, TaskLine, TasksResponse } from '../../types'
import { InfoTip } from '../ui/Tooltip'
import { useScrollLock } from '../../hooks/useScrollLock'
import { useSheetGestures } from '../../hooks/useSheetGestures'
import { useLocalState, usePersistentState } from '../../hooks/usePersistentState'
import { Collapse, ExpandIcon } from '../ui/Disclosure'
import { useDismiss } from '../../hooks/useDismiss'

// Daily Review — the header task center. A progress-ring button showing how
// much of today's review is done; clicking it opens a drawer (a bottom sheet on
// a phone) of everything waiting on the user. Items are ticked here; many also
// auto-resolve when the underlying thing is handled.
//
// Built to scan, not to read (the patterns of Things' Today list, Linear's
// inbox and phone notification stacks):
// - a slim header: progress bar, Start Review, and To Do / Later / Done tabs
// - one-line rows grouped by category; a tap opens a row in place (its text,
//   its tappable lines, Open / Later / Done) — nothing is a wall of text
// - a busy category folds to its first three, with Clear All
// - every tick can be undone from the toast; on a phone a row swipes right to
//   tick it off and left to move it to tomorrow
// - Start Review steps through the open tasks one at a time, most important
//   first, with keys (Enter open · D done · L later · → skip · Esc)

const POLL_MS = 60_000

// Dwell auto-complete: staying this long on a review page clears its tasks.
const DWELL_MS = 10_000
/** Which logical page a hash maps to for dwell auto-complete (null = no rule). */
function dwellPage(hash: string): string | null {
  if (hash.startsWith('#/insight') || hash.startsWith('#/discord')) return 'insight'
  if (hash.startsWith('#/news')) return 'news'
  if (hash.startsWith('#/learn')) return 'learn'
  if (hash === '#/earnings') return 'earnings'
  // a stock page: clears that stock's post-earnings review
  const m = hash.match(/^#\/stock\/([^/]+)\//)
  if (m) return `stock:${decodeURIComponent(m[1])}`
  return null
}

/** Per category: label, colour, line icon (24-box path), whether it's a
 *  decision ("act") or reading, a rough minutes estimate, and a priority weight. */
type CatMeta = { label: string; color: string; icon: string; act: boolean; mins: number; weight: number }
export const CATEGORY: Record<TaskCategory, CatMeta> = {
  signals: {
    label: 'Signals', color: '#fab219', act: true, mins: 3, weight: 5,
    icon: 'M12 3a9 9 0 1 0 .01 0M12 7a5 5 0 1 0 .01 0M12 11a1 1 0 1 0 .01 0M12 12l6-6',
  },
  orders: {
    label: 'Orders', color: '#ef6b6b', act: true, mins: 1, weight: 5,
    icon: 'M5 2v20l2-1.5L9 22l2-1.5L13 22l2-1.5L17 22l2-1.5V2l-2 1.5L15 2l-2 1.5L11 2 9 3.5 7 2 5 3.5zM8.5 8h7M8.5 12h7M8.5 16h4',
  },
  positions: {
    label: 'Your Positions', color: '#8b9cf6', act: true, mins: 2, weight: 5,
    icon: 'M3 3v18h18M7 15l4-4 3 3 5-6M17 8h2v2',
  },
  trader: {
    label: 'Following Mentor', color: '#f472b6', act: true, mins: 1, weight: 5,
    icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 .01 0M19 8v6M22 11h-6',
  },
  activity: {
    label: 'Your Names', color: '#fab219', act: true, mins: 2, weight: 5,
    icon: 'M3 12h4l3-8 4 16 3-8h4',
  },
  patterns: {
    label: 'Chart Patterns', color: '#60a5fa', act: true, mins: 2, weight: 4,
    icon: 'M3 17l5-7 4 4 4-8 5 9M3 21h18',
  },
  alerts: {
    label: 'Alerts', color: '#ec6fae', act: true, mins: 1, weight: 4,
    icon: 'M6 9a6 6 0 0 1 12 0c0 6.5 2.5 8.5 2.5 8.5h-17S6 15.5 6 9M10.3 21a1.9 1.9 0 0 0 3.4 0',
  },
  earnings: {
    label: 'Earnings', color: '#22d3ee', act: true, mins: 2, weight: 4,
    icon: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2',
  },
  routine: {
    label: 'Routine', color: '#f59e42', act: false, mins: 10, weight: 3,
    icon: 'M12 3v3M5.6 7.6l2.1 2.1M18.4 7.6l-2.1 2.1M3 17h18M7 17a5 5 0 0 1 10 0M5 21h14',
  },
  valuation: {
    label: 'Fair Value', color: '#22c55e', act: false, mins: 3, weight: 3,
    icon: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 6a1.5 1.5 0 1 0 .01 0',
  },
  backtest: {
    label: 'Backtest', color: '#9a6cff', act: false, mins: 5, weight: 3,
    icon: 'M9 3h6M10 3v6l-5.5 9.5A2 2 0 0 0 6.2 21.5h11.6a2 2 0 0 0 1.7-3L14 9V3M7.3 15h9.4',
  },
  mail: {
    label: 'Mail', color: '#a78bfa', act: false, mins: 3, weight: 2,
    icon: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM22 7l-10 7L2 7',
  },
  insight: {
    label: 'Insight', color: '#46b3a3', act: false, mins: 5, weight: 2,
    icon: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
  },
  news: {
    label: 'News', color: '#4f9cf0', act: false, mins: 3, weight: 1,
    icon: 'M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2zm0 0a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2M10 6h8v4h-8zM10 14h8M10 18h5',
  },
  learn: {
    label: 'Learn', color: '#38bdf8', act: false, mins: 5, weight: 1,
    icon: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  },
}
export const CATEGORY_ORDER: TaskCategory[] = [
  'routine', 'positions', 'activity', 'signals', 'orders', 'trader', 'alerts', 'patterns', 'earnings', 'valuation', 'backtest', 'insight', 'mail', 'news', 'learn',
]

const OVERDUE_DAYS = 7
/** A category with more open tasks than this folds to its first few. */
const FOLD_AT = 3

function ageDays(iso: string | null): number | null {
  if (!iso) return null
  const then = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).getTime()
  if (Number.isNaN(then)) return null
  return Math.max(0, Math.floor((Date.now() - then) / 86_400_000))
}
const priority = (t: TaskItem) => CATEGORY[t.category].weight * 10 + Math.min(14, ageDays(t.created_at) ?? 0) * 2
const byPriority = (a: TaskItem, b: TaskItem) => priority(b) - priority(a)

// ---- snooze ("Later"): hidden until tomorrow, on this device ----------------
const SNOOZE_KEY = 'dailyReview.snoozed'
function readSnoozed(date: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SNOOZE_KEY) || 'null')
    return v && v.date === date && Array.isArray(v.keys) ? v.keys : []
  } catch {
    return []
  }
}
function writeSnoozed(date: string, keys: string[]) {
  try {
    localStorage.setItem(SNOOZE_KEY, JSON.stringify({ date, keys }))
  } catch {
    /* private mode — snooze just won't persist */
  }
}

// ---- small pieces --------------------------------------------------------------

function Icon({ d, className = 'h-4 w-4', strokeWidth = 1.8 }: { d: string; className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}
const CHECK = 'M5 13l4 4L19 7'
const MOON = 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'

// ---- Your Positions: the call (Sell / Add / Review) gets its own look -------
// A position task's key is `position:{account}:{code}:{ACTION}:{since}`; a
// sell and an add must never look alike, so each call has its own colour,
// icon and badge instead of the category's.
type PosCall = { action: string; label: string; color: string; icon: string; hint: string; account: string; ticker: string }
const POS_CALL: Record<string, Omit<PosCall, 'action' | 'account' | 'ticker'>> = {
  SELL: { label: 'Sell', color: 'var(--color-down)', icon: 'M12 5v14M6 13l6 6 6-6', hint: 'Exit rule hit' },
  ADD: { label: 'Add', color: 'var(--color-up)', icon: 'M12 5v14M5 12h14', hint: 'Proven setup to add on' },
  REVIEW: { label: 'Review', color: 'var(--color-warn)', icon: 'M12 8v5M12 16.5h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', hint: 'Business shrinking: recheck the thesis' },
}
/** 'Thu, Nov 6' when a day's "New on your names" (key activity:YYYY-MM-DD) is
 *  left over from an earlier day, so old news doesn't read as today's. Other
 *  dated keys (earnings week anchors) mean something else, so only this one. */
function fromDay(t: TaskItem): string | null {
  const m = /^activity:(\d{4}-\d{2}-\d{2})$/.exec(t.key)
  if (!m) return null
  const d = new Date(`${m[1]}T12:00:00`)
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  if (m[1] >= today) return null
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

function posCall(t: TaskItem): PosCall | null {
  if (t.category !== 'positions') return null
  const [, acct, code, action] = t.key.split(':')
  const m = POS_CALL[action]
  if (!m) return null
  return { ...m, action, account: acct === 'real' ? 'Real' : 'Paper', ticker: (code ?? '').replace(/^[A-Z]+\./, '') }
}
/** Solid badge: ↓ SELL / + ADD / ! REVIEW. */
function CallBadge({ call, big = false }: { call: PosCall; big?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-md font-bold uppercase tracking-wider text-white ${big ? 'px-2 py-1 text-[11px]' : 'px-1.5 py-0.5 text-[9.5px]'}`}
      style={{ backgroundColor: call.color }}
    >
      <Icon d={call.icon} className={big ? 'h-3.5 w-3.5' : 'h-2.5 w-2.5'} strokeWidth={3} />
      {call.label}
    </span>
  )
}
const AccountChip = ({ account }: { account: string }) => (
  <span className="shrink-0 rounded border border-hairline px-1.5 py-px text-[9.5px] font-semibold uppercase tracking-wider text-ink-muted">{account}</span>
)
const ARROW = 'M5 12h14M13 6l6 6-6 6'
const PLAY = 'M7 4.5v15l12-7.5z'

/** Progress ring for the header trigger. */
function Ring({ frac, allDone, size = 16, stroke = 3 }: { frac: number; allDone: boolean; size?: number; stroke?: number }) {
  const r = 12 - stroke / 2
  const c = 2 * Math.PI * r
  return (
    <span className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" className="absolute inset-0 h-full w-full -rotate-90">
        <circle cx="12" cy="12" r={r} fill="none" stroke="var(--color-hairline)" strokeWidth={stroke} />
        <circle
          cx="12"
          cy="12"
          r={r}
          fill="none"
          stroke={allDone ? 'var(--color-up)' : 'var(--color-brand)'}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
    </span>
  )
}

/** The header trigger: mini ring, "Daily review", and the open count (amber)
 *  or a green check when everything is done. */
function TriggerButton({ open, openCount, frac, loaded, onClick }: { open: boolean; openCount: number; frac: number; loaded: boolean; onClick: () => void }) {
  const allDone = loaded && openCount === 0
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      title="Open the daily review checklist"
      className={`inline-flex cursor-pointer items-center gap-2 rounded-full border bg-surface px-3 py-1 text-xs font-semibold transition-colors ${
        open ? 'border-ink-muted text-ink' : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
      }`}
    >
      <Ring frac={frac} allDone={allDone} />
      Daily review
      {!loaded ? null : allDone ? (
        <Icon d={CHECK} className="h-3.5 w-3.5 text-up" strokeWidth={3} />
      ) : (
        <span key={openCount} className="dr-bump rounded-full bg-brand px-1.5 py-px text-[11px] font-bold tabular-nums text-on-brand">
          {openCount}
        </span>
      )}
    </button>
  )
}

function CheckBox({ done, busy, onToggle, size = 'md' }: { done: boolean; busy: boolean; onToggle: () => void; size?: 'md' | 'lg' }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      disabled={busy}
      title={done ? 'Mark as not done' : 'Mark as done'}
      aria-label={done ? 'Mark as not done' : 'Mark as done'}
      className={`group/cb grid shrink-0 cursor-pointer place-items-center rounded-full border-2 transition-all ${size === 'lg' ? 'h-7 w-7' : 'h-5 w-5'} ${
        done ? 'dr-check border-up bg-up' : 'border-edge hover:scale-110 hover:border-up'
      } ${busy ? 'opacity-50' : ''}`}
    >
      <Icon d={CHECK} className={`h-3 w-3 ${done ? 'text-white' : 'text-up opacity-0 group-hover/cb:opacity-80'}`} strokeWidth={3.5} />
    </button>
  )
}

const TONE_TEXT = { up: 'text-up', down: 'text-down', neutral: 'text-ink-2' } as const
const TONE_DOT = { up: 'bg-up', down: 'bg-down', neutral: 'bg-ink-muted' } as const

/** A task's rows (a roundup's tickers): label + result, each tappable. */
function Lines({ items, onNavigate }: { items: TaskLine[]; onNavigate: () => void }) {
  return (
    <ul className="divide-y divide-hairline overflow-hidden rounded-lg border border-hairline bg-page/50">
      {items.map((it, i) => {
        const tone = it.tone ?? 'neutral'
        const body = (
          <>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${TONE_DOT[tone]}`} />
            <span className="w-14 shrink-0 text-[12px] font-bold text-ink">{it.label}</span>
            <span className={`min-w-0 flex-1 truncate text-[11.5px] ${TONE_TEXT[tone]}`}>{it.text}</span>
            {it.href && <Icon d={ARROW} className="h-3 w-3 shrink-0 text-ink-muted transition group-hover/ln:translate-x-0.5 group-hover/ln:text-ink" strokeWidth={2.2} />}
          </>
        )
        return (
          <li key={i}>
            {it.href ? (
              <a href={it.href} onClick={onNavigate} className="group/ln flex items-center gap-2 px-2.5 py-1.5 transition hover:bg-surface">
                {body}
              </a>
            ) : (
              <div className="flex items-center gap-2 px-2.5 py-1.5">{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function OpenButton({ href, onNavigate, big = false }: { href: string; onNavigate: () => void; big?: boolean }) {
  return (
    <a
      href={href}
      onClick={onNavigate}
      className={`inline-flex items-center gap-1 rounded-full bg-brand font-semibold text-on-brand transition hover:brightness-110 ${big ? 'px-4 py-2 text-[13px]' : 'px-2.5 py-1 text-[11.5px]'}`}
    >
      Open
      <Icon d={ARROW} className={big ? 'h-3.5 w-3.5' : 'h-3 w-3'} strokeWidth={2.4} />
    </a>
  )
}

function GhostButton({ onClick, icon, children, big = false }: { onClick: () => void; icon?: string; children: React.ReactNode; big?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className={`inline-flex cursor-pointer items-center gap-1 rounded-full border border-hairline font-semibold text-ink-2 transition hover:border-edge hover:text-ink ${big ? 'px-3.5 py-2 text-[13px]' : 'px-2.5 py-1 text-[11.5px]'}`}
    >
      {icon && <Icon d={icon} className={big ? 'h-3.5 w-3.5' : 'h-3 w-3'} strokeWidth={2.2} />}
      {children}
    </button>
  )
}

/** Horizontal swipe on touch: right past the threshold ticks off, left moves
 *  to tomorrow. Returns the offset to draw and the handlers. */
function useSwipe(onRight: () => void, onLeft: (() => void) | undefined) {
  const [dx, setDx] = useState(0)
  const start = useRef<{ x: number; y: number; id: number; locked: boolean | null } | null>(null)
  const TH = 84
  return {
    dx,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType !== 'touch') return
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, locked: null }
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = start.current
        if (!s || s.id !== e.pointerId) return
        const mx = e.clientX - s.x
        const my = e.clientY - s.y
        if (s.locked == null && (Math.abs(mx) > 10 || Math.abs(my) > 10)) s.locked = Math.abs(mx) > Math.abs(my) * 1.3
        if (s.locked) setDx(onLeft ? mx : Math.max(0, mx))
      },
      onPointerUp: () => {
        const s = start.current
        start.current = null
        if (s?.locked) {
          if (dx > TH) onRight()
          else if (dx < -TH && onLeft) onLeft()
        }
        setDx(0)
      },
      onPointerCancel: () => {
        start.current = null
        setDx(0)
      },
    },
    past: dx > TH ? 'right' : dx < -TH ? 'left' : null,
  }
}

function TaskRow({
  task,
  busy,
  leaving,
  expanded,
  onExpand,
  onToggle,
  onSnooze,
  onNavigate,
  delay,
}: {
  task: TaskItem
  busy: boolean
  leaving: boolean
  expanded: boolean
  onExpand: () => void
  onToggle: () => void
  onSnooze?: () => void
  onNavigate: () => void
  delay: number
}) {
  const meta = CATEGORY[task.category]
  const call = posCall(task)
  const tone = call?.color ?? meta.color
  const days = ageDays(task.created_at)
  const swipe = useSwipe(onToggle, onSnooze)
  const items = task.items ?? []
  // the collapsed second line: the first ticker's result for a roundup, else the detail
  const sub = items.length > 1 ? items.map((i) => i.label).join(' · ') : (task.detail ?? '')
  if (task.done) {
    return (
      <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
        <span style={{ color: meta.color }} className="opacity-50">
          <Icon d={meta.icon} className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-muted line-through">{task.title}</span>
        <CheckBox done busy={busy} onToggle={onToggle} />
      </div>
    )
  }
  return (
    <div className={`dr-card ui-rise relative overflow-hidden rounded-xl ${leaving ? 'dr-leave' : ''}`} style={{ animationDelay: `${delay}ms` }}>
      {/* what a swipe will do, revealed under the row */}
      {swipe.dx !== 0 && (
        <div
          aria-hidden
          className={`absolute inset-0 flex items-center px-4 text-[12px] font-semibold ${
            swipe.dx > 0 ? `justify-start ${swipe.past === 'right' ? 'bg-up text-white' : 'bg-up/20 text-up'}` : `justify-end ${swipe.past === 'left' ? 'bg-[#4f9cf0] text-white' : 'bg-[#4f9cf0]/20 text-[#4f9cf0]'}`
          }`}
        >
          {swipe.dx > 0 ? '✓ Done' : 'Later ☾'}
        </div>
      )}
      <div
        {...swipe.handlers}
        className={`group relative border bg-surface/70 transition-[border-color,background-color] ${expanded ? 'rounded-xl border-edge bg-surface' : 'rounded-xl border-transparent hover:border-hairline hover:bg-surface'}`}
        style={{
          transform: swipe.dx ? `translateX(${swipe.dx}px)` : undefined,
          touchAction: 'pan-y',
          // a position call: a rail + faint wash in its own colour (red sell / green add)
          ...(call && { boxShadow: `inset 3px 0 0 ${call.color}`, backgroundImage: `linear-gradient(90deg, color-mix(in srgb, ${call.color} 9%, transparent), transparent 60%)` }),
        }}
      >
        <div
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={onExpand}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onExpand()
            }
          }}
          className="flex cursor-pointer items-center gap-2.5 px-2.5 py-2"
        >
          <span
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg"
            style={{ color: tone, backgroundColor: `color-mix(in srgb, ${tone} 14%, transparent)` }}
            title={call ? `${meta.label}: ${call.label} (${call.hint})` : meta.label}
          >
            <Icon d={call?.icon ?? meta.icon} className="h-3.5 w-3.5" strokeWidth={call ? 2.6 : 1.8} />
          </span>
          <div className="min-w-0 flex-1">
            {call ? (
              <p className={`flex items-center gap-1.5 text-[13px] font-semibold leading-snug text-ink ${expanded ? 'flex-wrap' : ''}`}>
                <CallBadge call={call} />
                <span className="truncate">{call.ticker}</span>
                <AccountChip account={call.account} />
              </p>
            ) : (
              <p className={`text-[13px] font-semibold leading-snug text-ink ${expanded ? '' : 'truncate'}`}>
                {fromDay(task) && <span className="mr-1.5 rounded border border-warn/40 px-1 py-px text-[10px] font-semibold text-warn">From {fromDay(task)}</span>}
                {task.title}
              </p>
            )}
            {!expanded && sub && <p className="truncate text-[11.5px] leading-snug text-ink-muted">{sub}</p>}
          </div>
          {days != null && days >= 2 && (
            <span className={`shrink-0 text-[10.5px] font-semibold tabular-nums ${days >= OVERDUE_DAYS ? 'text-down' : 'text-ink-muted'}`} title={`Waiting ${days} days`}>
              {days}d
            </span>
          )}
          {/* desktop: Later on hover, beside the tick */}
          {onSnooze && !expanded && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onSnooze()
              }}
              title="Later — hide until tomorrow"
              aria-label="Later"
              className="hidden h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-full text-ink-muted opacity-0 transition hover:bg-page hover:text-ink group-hover:opacity-100 md:grid"
            >
              <Icon d={MOON} className="h-3.5 w-3.5" />
            </button>
          )}
          <CheckBox done={false} busy={busy} onToggle={onToggle} />
        </div>
        <Collapse open={expanded}>
          <div className="space-y-2 px-2.5 pb-2.5 pl-12">
            {task.detail && <p className="text-[12px] leading-relaxed text-ink-2">{task.detail}</p>}
            {items.length > 0 && <Lines items={items} onNavigate={onNavigate} />}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {task.href && <OpenButton href={task.href} onNavigate={onNavigate} />}
              <GhostButton onClick={onToggle} icon={CHECK}>Done</GhostButton>
              {onSnooze && <GhostButton onClick={onSnooze} icon={MOON}>Later</GhostButton>}
              <span className="ml-auto text-[10.5px] text-ink-muted">
                {meta.act ? 'Decide' : 'Read'} · ~{meta.mins} min
              </span>
            </div>
          </div>
        </Collapse>
      </div>
    </div>
  )
}

/** Start Review: one task at a time, most important first. */
function ReviewMode({
  queue,
  total,
  onDone,
  onLater,
  onSkip,
  onExit,
  onNavigate,
  active,
}: {
  queue: TaskItem[]
  total: number
  onDone: (t: TaskItem) => void
  onLater: (t: TaskItem) => void
  onSkip: () => void
  onExit: () => void
  onNavigate: () => void
  /** the drawer is open; a review kept while you read a page takes no keys */
  active: boolean
}) {
  const t = queue[0]
  useEffect(() => {
    if (!t || !active) return
    const on = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const k = e.key.toLowerCase()
      if (k === 'd' || k === 'x') onDone(t)
      else if (k === 'l') onLater(t)
      else if (k === 'arrowright' || k === 's') onSkip()
      else if (k === 'enter' && t.href) {
        onNavigate()
        window.location.hash = t.href
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [t, active, onDone, onLater, onSkip, onNavigate])
  if (!t) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <Empty text="That's everything for now — nice work." celebrate />
        <GhostButton onClick={onExit}>Back to the list</GhostButton>
      </div>
    )
  }
  const meta = CATEGORY[t.category]
  const call = posCall(t)
  const pos = total - queue.length + 1
  return (
    <div data-sheet-scroll className="flex flex-1 flex-col overflow-y-auto px-4 py-4">
      <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
        <span className="tabular-nums text-ink-2">
          {pos} of {total}
        </span>
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-hairline">
          <span className="block h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${((pos - 1) / total) * 100}%` }} />
        </span>
        <button type="button" onClick={onExit} className="cursor-pointer normal-case tracking-normal text-ink-muted hover:text-ink">
          Exit
        </button>
      </div>
      <div
        key={t.key}
        className="ui-rise rounded-2xl border border-edge bg-surface p-4"
        style={
          call
            ? {
                borderColor: `color-mix(in srgb, ${call.color} 45%, transparent)`,
                boxShadow: `inset 4px 0 0 ${call.color}`,
                backgroundImage: `linear-gradient(135deg, color-mix(in srgb, ${call.color} 13%, transparent), transparent 65%)`,
              }
            : undefined
        }
      >
        <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: meta.color }}>
          <Icon d={meta.icon} className="h-3.5 w-3.5" strokeWidth={2} />
          {meta.label}
          <span className="font-normal normal-case tracking-normal text-ink-muted">· {meta.act ? 'decide' : 'read'} · ~{meta.mins} min</span>
          {fromDay(t) && (
            <span className="ml-auto rounded border border-warn/40 px-1.5 py-px font-semibold normal-case tracking-normal text-warn" title="Left over from an earlier day">
              From {fromDay(t)}
            </span>
          )}
        </div>
        {call ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <CallBadge call={call} big />
              <span className="text-[20px] font-bold leading-none text-ink">{call.ticker}</span>
              <AccountChip account={call.account} />
            </div>
            <p className="mt-1.5 text-[12px] font-semibold" style={{ color: call.color }}>
              {call.hint}
            </p>
          </>
        ) : (
          <p className="text-[16px] font-semibold leading-snug text-ink [text-wrap:balance]">{t.title}</p>
        )}
        {t.detail && <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{t.detail}</p>}
        {(t.items ?? []).length > 0 && (
          <div className="mt-3">
            <Lines items={t.items!} onNavigate={onNavigate} />
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {t.href && <OpenButton href={t.href} onNavigate={onNavigate} big />}
        <GhostButton onClick={() => onDone(t)} icon={CHECK} big>
          Done
        </GhostButton>
        <GhostButton onClick={() => onLater(t)} icon={MOON} big>
          Later
        </GhostButton>
        <button type="button" onClick={onSkip} className="ml-auto cursor-pointer px-2 py-2 text-[13px] font-semibold text-ink-muted hover:text-ink">
          Skip →
        </button>
      </div>
      <p className="mt-3 hidden text-[11px] text-ink-muted md:block">
        Keys: <Kbd>Enter</Kbd> open · <Kbd>D</Kbd> done · <Kbd>L</Kbd> later · <Kbd>→</Kbd> skip · <Kbd>Esc</Kbd> back
      </p>
    </div>
  )
}

/** True from the `lg` breakpoint up (the desktop header; below it the phone
 *  tab bar shows). */
function useWide() {
  const q = '(min-width: 1024px)'
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

/** The Review Island: while Start Review runs in THIS tab, a small dark
 *  capsule (centred in the desktop header; floating above the tab bar on a
 *  phone) shows the current step. Click it to grow it into a mini review card
 *  (Open / Done / Later / Skip / Prev), so a review goes on page to page
 *  without reopening the drawer. Hidden while the drawer is open. */
function ReviewIsland({
  queue,
  total,
  flash,
  canPrev,
  onDone,
  onLater,
  onSkip,
  onPrev,
  onExit,
  onFull,
}: {
  queue: TaskItem[]
  total: number
  /** a short "✓ Done — Insight" shown in the capsule after an auto-complete */
  flash: string | null
  canPrev: boolean
  onDone: (t: TaskItem) => void
  onLater: (t: TaskItem) => void
  onSkip: () => void
  onPrev: () => void
  onExit: () => void
  onFull: () => void
}) {
  const wide = useWide()
  const [expanded, setExpanded] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => setSlot(document.getElementById('review-island-slot')), [])
  useDismiss(root, () => setExpanded(false), { active: expanded })
  const t = queue[0]
  const finished = !t

  // keys only while it's open, so they never clash with typing on a page
  useEffect(() => {
    if (!expanded || !t) return
    const on = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const k = e.key.toLowerCase()
      if (k === 'd' || k === 'x') onDone(t)
      else if (k === 'l') onLater(t)
      else if (k === 'arrowright' || k === 's') onSkip()
      else if (k === 'arrowleft' && canPrev) onPrev()
      else if (k === 'enter' && t.href) {
        setExpanded(false)
        window.location.hash = t.href
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [expanded, t, canPrev, onDone, onLater, onSkip, onPrev])
  useEffect(() => {
    if (finished) setExpanded(false)
  }, [finished])

  const pos = Math.min(total, total - queue.length + 1)
  const frac = total ? (finished ? 1 : (pos - 1) / total) : 0
  const meta = t ? CATEGORY[t.category] : null
  const call = t ? posCall(t) : null
  const tone = call?.color ?? meta?.color ?? 'var(--color-up)'

  // the capsule takes the task's colour: a position's call (Sell red, Add
  // green, Review amber), else its category; green while a "Done" flashes
  const live = flash ? '#4ade80' : finished ? 'var(--color-up)' : tone
  const tint = (pct: number) => `color-mix(in srgb, ${live} ${pct}%, #0c0c0f)`
  const act = (title: string, label: string, icon: string, color: string, run: () => void) => (
    <button
      type="button"
      title={title}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        run()
      }}
      className="grid h-7 w-7 cursor-pointer place-items-center rounded-full transition hover:bg-white/15"
      style={{ color }}
    >
      <Icon d={icon} className="h-3.5 w-3.5" strokeWidth={2.6} />
    </button>
  )
  // which step's ticker list is opened past the first 4 (keyed, so it
  // collapses again when the island moves on to another step)
  const [allOf, setAllOf] = useState<string | null>(null)
  // what the step says: the call or title, the detail, its ticker lines
  // (shared by the hover preview and the opened card)
  const details = t ? (
      <div key={t.key} className="ri-swap mt-2.5">
        {call ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <CallBadge call={call} big />
              <span className="text-[18px] font-bold leading-none">{call.ticker}</span>
              <span className="rounded border border-white/20 px-1.5 py-px text-[9.5px] font-semibold uppercase tracking-wider text-white/60">{call.account}</span>
            </div>
            <p className="mt-1.5 text-[12px] font-semibold" style={{ color: call.color }}>
              {call.hint}
            </p>
          </>
        ) : (
          <p className="text-[15px] font-semibold leading-snug [text-wrap:balance]">{t.title}</p>
        )}
        {t.detail && <p className="mt-1.5 line-clamp-3 text-[12.5px] leading-relaxed text-white/70">{t.detail}</p>}
        {(t.items ?? []).length > 0 && (
          <ul className="mt-2 max-h-[50vh] divide-y divide-white/10 overflow-y-auto rounded-xl bg-white/5">
            {(t.items ?? []).slice(0, allOf === t.key ? undefined : 4).map((it, i) => {
              const row = (
                <>
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ISLAND_DOT[it.tone ?? 'neutral']}`} />
                  <span className="w-14 shrink-0 text-[12px] font-bold">{it.label}</span>
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/70">{it.text}</span>
                  {it.href && <Icon d={ARROW} className="h-3 w-3 shrink-0 text-white/40" strokeWidth={2.2} />}
                </>
              )
              return (
                <li key={i}>
                  {it.href ? (
                    <a href={it.href} onClick={() => setExpanded(false)} className="flex items-center gap-2 px-2.5 py-1.5 hover:bg-white/10">
                      {row}
                    </a>
                  ) : (
                    <div className="flex items-center gap-2 px-2.5 py-1.5">{row}</div>
                  )}
                </li>
              )
            })}
            {(t.items ?? []).length > 4 && (
              <li>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setAllOf(allOf === t.key ? null : t.key)
                  }}
                  className="w-full px-2.5 py-1 text-left text-[11px] text-white/55 hover:bg-white/10 hover:text-white"
                >
                  {allOf === t.key ? 'Show less' : `+${(t.items ?? []).length - 4} more · Show all`}
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
  ) : null

  // hover preview: only over the capsule's left part (never its buttons), and
  // it stays while the pointer moves onto the preview itself
  const [peek, setPeek] = useState(false)
  const peekTimer = useRef<number | undefined>(undefined)
  const hoverIn = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    window.clearTimeout(peekTimer.current)
    peekTimer.current = window.setTimeout(() => setPeek(true), 220)
  }
  const hoverOut = () => {
    window.clearTimeout(peekTimer.current)
    peekTimer.current = window.setTimeout(() => setPeek(false), 160)
  }
  useEffect(() => () => window.clearTimeout(peekTimer.current), [])
  useEffect(() => {
    if (expanded) setPeek(false)
  }, [expanded])
  const preview = peek && !expanded && t && meta && (
    <div
      onPointerEnter={hoverIn}
      onPointerLeave={hoverOut}
      className={`ri-peek absolute left-1/2 z-20 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl bg-[#0c0c0f] p-3 text-white shadow-[0_18px_50px_-12px_rgba(0,0,0,0.7)] ring-1 ring-white/10 ${
        wide ? 'top-full mt-2 origin-top' : 'bottom-full mb-2 origin-bottom'
      }`}
    >
      <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider">
        <span style={{ color: meta.color }}>{meta.label}</span>
        <span className="font-normal normal-case tracking-normal text-white/45">
          · {meta.act ? 'decide' : 'read'} · ~{meta.mins} min
        </span>
      </div>
      {details}
      <p className="mt-2 text-[10.5px] text-white/40">Click for Open · Done · Later · Skip</p>
    </div>
  )
  const capsule = (
    <div
      className={`ri-capsule flex h-9 max-w-full min-w-0 items-center rounded-full pr-1 text-white transition-[opacity,transform,background,box-shadow] duration-300 ${
        expanded ? 'pointer-events-none scale-90 opacity-0' : ''
      } ${finished ? 'ri-done' : ''}`}
      style={{
        background: `linear-gradient(90deg, ${tint(16)}, #0c0c0f 60%)`,
        boxShadow: `0 6px 22px -6px rgba(0,0,0,0.6), inset 0 0 0 1px ${tint(22)}`,
      }}
    >
      <button
        type="button"
        onClick={() => !finished && setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={finished ? 'Review finished' : 'Show the whole step'}
        onPointerEnter={hoverIn}
        onPointerLeave={hoverOut}
        className="flex h-full min-w-0 cursor-pointer items-center gap-2 rounded-full pl-1.5 pr-1 text-left"
      >
        <span className="grid h-6 w-6 shrink-0 place-items-center">
          <Ring frac={frac} allDone={finished} size={22} stroke={3.5} />
        </span>
        <span key={flash ?? t?.key ?? 'done'} className="ri-swap flex min-w-0 items-center gap-1.5">
          {flash ? (
            <span className="truncate text-[12.5px] font-semibold text-[#4ade80]">{flash}</span>
          ) : finished ? (
            <span className="truncate text-[12.5px] font-semibold">All caught up 🎉</span>
          ) : (
            <>
              <span className="shrink-0 text-[11.5px] font-semibold tabular-nums text-white/60">
                {pos}/{total}
              </span>
              {call ? (
                <span className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold uppercase tracking-wider text-white" style={{ backgroundColor: call.color }}>
                  {call.label}
                </span>
              ) : (
                <span className="shrink-0 text-[10.5px] font-bold uppercase tracking-wider" style={{ color: tone }}>
                  {meta!.label}
                </span>
              )}
              <IslandFacts task={t} call={call} />
            </>
          )}
        </span>
      </button>
      {!finished && (
        <span className="ml-0.5 flex shrink-0 items-center gap-0.5 border-l border-white/10 pl-1">
          {t.href && (
            <a
              href={t.href}
              title="Open its page"
              aria-label="Open"
              className="flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 text-[11.5px] font-semibold text-white transition hover:bg-white/20"
            >
              Open
              <Icon d="M7 17L17 7M9 7h8v8" className="h-3 w-3" strokeWidth={2.8} />
            </a>
          )}
          {act('Done', 'Done', CHECK, '#4ade80', () => onDone(t))}
          {/* a phone's row is narrow: Later stays in the opened card there */}
          {wide && act('Later: move to tomorrow', 'Later', MOON, 'rgba(255,255,255,0.7)', () => onLater(t))}
          {act('Skip', 'Skip', ARROW, 'rgba(255,255,255,0.7)', onSkip)}
        </span>
      )}
    </div>
  )

  const btn = 'inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition'
  const card = t && meta && (
    <div
      aria-hidden={!expanded}
      className={`ri-card z-10 rounded-[26px] bg-[#0c0c0f] p-3.5 text-white shadow-[0_18px_50px_-12px_rgba(0,0,0,0.7)] ring-1 ring-white/10 ${
        wide
          ? 'absolute left-1/2 top-0 w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 origin-top'
          : 'fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+4.4rem)] origin-bottom'
      } ${expanded ? 'ri-open' : 'pointer-events-none invisible'}`}
    >
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-white/55">
        <Ring frac={frac} allDone={false} size={18} stroke={3.5} />
        <span className="tabular-nums text-white/80">
          {pos} of {total}
        </span>
        <span style={{ color: meta.color }}>· {meta.label}</span>
        <span className="font-normal normal-case tracking-normal">· {meta.act ? 'decide' : 'read'} · ~{meta.mins} min</span>
        <button
          type="button"
          onClick={() => {
            setExpanded(false)
            onExit()
          }}
          className="ml-auto cursor-pointer rounded-full px-2 py-0.5 normal-case tracking-normal text-white/60 hover:bg-white/10 hover:text-white"
        >
          ✕ Exit
        </button>
      </div>
      {details}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {t.href && (
          <a href={t.href} onClick={() => setExpanded(false)} className={`${btn} bg-brand text-on-brand hover:brightness-110`}>
            Open
            <Icon d={ARROW} className="h-3.5 w-3.5" strokeWidth={2.4} />
          </a>
        )}
        <button type="button" onClick={() => onDone(t)} className={`${btn} bg-white/10 text-[#4ade80] hover:bg-white/15`}>
          <Icon d={CHECK} className="h-3.5 w-3.5" strokeWidth={2.6} />
          Done
        </button>
        <button type="button" onClick={() => onLater(t)} className={`${btn} bg-white/10 text-white/85 hover:bg-white/15`}>
          <Icon d={MOON} className="h-3.5 w-3.5" strokeWidth={2.2} />
          Later
        </button>
        <button type="button" onClick={onSkip} className={`${btn} ml-auto text-white/70 hover:bg-white/10 hover:text-white`}>
          Skip →
        </button>
      </div>
      <div className="mt-2 flex items-center border-t border-white/10 pt-2 text-[11.5px] font-semibold">
        <button
          type="button"
          onClick={onPrev}
          disabled={!canPrev}
          className="cursor-pointer rounded-full px-2 py-0.5 text-white/60 hover:bg-white/10 hover:text-white disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
        >
          ‹ Prev
        </button>
        {wide && (
          <span className="mx-auto text-[10.5px] font-normal text-white/40">
            Enter open · D done · L later · → skip
          </span>
        )}
        <button
          type="button"
          onClick={() => {
            setExpanded(false)
            onFull()
          }}
          className="ml-auto cursor-pointer rounded-full px-2 py-0.5 text-white/60 hover:bg-white/10 hover:text-white"
        >
          Full Review ▸
        </button>
      </div>
    </div>
  )

  const island = (
    <div ref={root} className="relative flex min-w-0 justify-center">
      {capsule}
      {preview}
      {card}
    </div>
  )
  if (wide) return slot ? createPortal(island, slot) : null
  // phone: floating just above the tab bar, clear of the round buttons at the right
  return createPortal(
    <div data-review-island-phone className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.4rem)] z-[45] flex justify-center pl-3 pr-16">
      <div className="pointer-events-auto min-w-0 max-w-full">{island}</div>
    </div>,
    document.body,
  )
}

const ISLAND_DOT = { up: 'bg-[#4ade80]', down: 'bg-[#f87171]', neutral: 'bg-white/40' } as const
const ISLAND_TXT = { up: 'text-[#4ade80]', down: 'text-[#f87171]', neutral: 'text-white/70' } as const

/** The capsule's key facts, so a step reads without opening it: a position's
 *  ticker; a one-line task (one alert, one signal) as its ticker + the line
 *  itself ("NVDA ≤ 180.00 · now 182.10 (1.2% away)"); a roundup as its title +
 *  the first tickers as chips. */
function IslandFacts({ task, call }: { task: TaskItem; call: PosCall | null }) {
  const items = task.items ?? []
  const name = 'min-w-0 truncate text-[12.5px] font-semibold'
  if (call) return <span className={name}>{call.ticker}</span>
  if (items.length === 1) {
    const it = items[0]
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 text-[12.5px] font-bold">{it.label}</span>
        <span className={`min-w-0 truncate text-[12px] ${ISLAND_TXT[it.tone ?? 'neutral']}`}>{it.text}</span>
      </span>
    )
  }
  if (items.length > 1) {
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className={name}>{task.title}</span>
        {items.slice(0, 3).map((it, i) => (
          <span key={i} className="shrink-0 rounded-md bg-white/10 px-1.5 py-px text-[11px] font-bold">
            {it.label}
          </span>
        ))}
        {items.length > 3 && <span className="shrink-0 text-[11px] font-semibold text-white/50">+{items.length - 3}</span>}
      </span>
    )
  }
  return <span className={name}>{task.title}</span>
}

const Kbd = ({ children }: { children: React.ReactNode }) => (
  <kbd className="rounded border border-hairline bg-page px-1 font-sans text-[10px] font-semibold text-ink-2">{children}</kbd>
)

type Tab = 'todo' | 'later' | 'done'
type Kind = 'all' | 'act' | 'read' | 'overdue'

export function DailyTasks() {
  const [data, setData] = useState<TasksResponse | null>(null)
  const [open, setOpen] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [leaving, setLeaving] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('todo')
  const [kind, setKind] = useState<Kind>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set())
  // Start Review survives opening a task: the drawer closes for the page and
  // reopens on the same step (this tab only; a new day starts over).
  const [reviewing, setReviewing] = usePersistentState('dailyReview.reviewing', false)
  const [reviewDate, setReviewDate] = usePersistentState<string | null>('dailyReview.reviewDate', null)
  const [skipped, setSkipped] = usePersistentState<string[]>('dailyReview.skipped', [])
  const [snoozed, setSnoozed] = useState<string[]>([])
  const [celebrate, setCelebrate] = useState(false)
  // the Review Island's brief "✓ Done — …" after a page auto-completes a task
  const [flash, setFlash] = useState<string | null>(null)
  const flashTimer = useRef<number | undefined>(undefined)
  const showFlash = useCallback((text: string) => {
    setFlash(text)
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), 2200)
  }, [])
  useScrollLock(open) // freeze the page behind the drawer
  // Phone (< md, a bottom sheet): drag down to close like Lens, and the page
  // behind can't scroll (iOS ignores the lock above). Its two bodies (the list,
  // Review mode) are tagged data-sheet-scroll.
  const overlay = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLElement>(null)
  const noScroller = useRef<HTMLDivElement>(null)
  useSheetGestures(open && !window.matchMedia('(min-width: 768px)').matches, overlay, sheet, noScroller, () => setOpen(false))

  const refresh = useCallback(async () => {
    try {
      setData(await getTasks())
    } catch {
      // header widget: fail silently, retry on the next poll
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, POLL_MS)
    const onVisible = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    // any newer list (a push from the earnings watcher, the widget's own poll)
    const onTasks = (e: Event) => setData((e as CustomEvent<TasksResponse>).detail)
    window.addEventListener(TASKS_EVENT, onTasks)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener(TASKS_EVENT, onTasks)
    }
  }, [refresh])

  // Snoozes belong to one day; a new day's list starts with none.
  useEffect(() => {
    if (data?.date) setSnoozed(readSnoozed(data.date))
  }, [data?.date])
  // ...and so does a review left open overnight
  useEffect(() => {
    if (data?.date && reviewing && reviewDate !== data.date) setReviewing(false)
  }, [data?.date, reviewing, reviewDate, setReviewing])

  // the Dashboard's Today's Plan widget opens the drawer
  useEffect(() => {
    const on = () => setOpen(true)
    window.addEventListener('open-daily-review', on)
    return () => window.removeEventListener('open-daily-review', on)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (reviewing) setReviewing(false)
      else setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, reviewing, setReviewing])

  // Dwell auto-complete: on a review page (tab visible) for DWELL_MS → mark its
  // read/review tasks done. Re-arms on navigation and tab visibility changes, so
  // it needs a continuous visible dwell — leaving or hiding the tab cancels it.
  useEffect(() => {
    let timer: number | undefined
    const arm = () => {
      window.clearTimeout(timer)
      const page = dwellPage(window.location.hash)
      if (!page || document.hidden) return
      timer = window.setTimeout(() => {
        autoCompletePage(page)
          .then((next) => {
            setData(next)
            const done = next.just_completed ?? []
            if (done.length === 1) {
              pushToast(`✓ Task completed — ${done[0]}`, { tone: 'success' })
              showFlash(`✓ Done — ${done[0]}`)
            } else if (done.length > 1) {
              pushToast(`✓ ${done.length} review tasks auto-completed`, { tone: 'success' })
              showFlash(`✓ ${done.length} done`)
            }
          })
          .catch(() => {})
      }, DWELL_MS)
    }
    arm()
    window.addEventListener('hashchange', arm)
    document.addEventListener('visibilitychange', arm)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('hashchange', arm)
      document.removeEventListener('visibilitychange', arm)
    }
  }, [showFlash])

  // Preferences → Daily Review: categories you turned off never show or count.
  const [hiddenCats] = useLocalState<string[]>('dailyReview.hiddenCats', [])
  const tasks = useMemo(() => (data?.tasks ?? []).filter((t) => !hiddenCats.includes(t.category)), [data, hiddenCats])
  const openTasks = tasks.filter((t) => !t.done && !snoozed.includes(t.key))
  const snoozedTasks = tasks.filter((t) => !t.done && snoozed.includes(t.key))
  const doneTasks = tasks.filter((t) => t.done)
  const counted = openTasks.length + doneTasks.length
  const frac = counted === 0 ? 1 : doneTasks.length / counted
  const allDone = data != null && openTasks.length === 0
  const minsLeft = openTasks.reduce((n, t) => n + CATEGORY[t.category].mins, 0)
  const actN = openTasks.filter((t) => CATEGORY[t.category].act).length
  const readN = openTasks.length - actN
  const overdueN = openTasks.filter((t) => (ageDays(t.created_at) ?? 0) >= OVERDUE_DAYS).length

  /** Write ticks to the server; `quiet` skips the Undo toast (an undo itself). */
  const setDone = async (list: TaskItem[], done: boolean, quiet = false) => {
    if (!list.length) return
    const keys = new Set(list.map((t) => t.key))
    const wasLast = done && openTasks.every((t) => keys.has(t.key))
    if (done && list.length === 1) {
      // let the row play its "done" animation before it moves to Done
      setLeaving(list[0].key)
      await new Promise((r) => setTimeout(r, 320))
      setLeaving(null)
    }
    setData((cur) => (cur ? { ...cur, tasks: cur.tasks.map((t) => (keys.has(t.key) ? { ...t, done } : t)) } : cur))
    if (wasLast) {
      setCelebrate(true)
      window.setTimeout(() => setCelebrate(false), 2200)
    }
    if (done && !quiet) {
      pushToast(list.length === 1 ? `Done — ${list[0].title}` : `Cleared ${list.length} tasks`, {
        tone: 'success',
        timeout: 5000,
        action: { label: 'Undo', run: () => void setDone(list, false, true) },
      })
    }
    setBusyKey(list.length === 1 ? list[0].key : null)
    try {
      let last: TasksResponse | null = null
      for (const t of list) last = await completeTask(t.key, done)
      if (last) setData(last)
    } catch {
      void refresh() // roll back to server truth
    } finally {
      setBusyKey(null)
    }
  }
  const toggle = (t: TaskItem) => void setDone([t], !t.done)

  const snooze = (task: TaskItem, on: boolean) => {
    if (!data) return
    const next = on ? [...new Set([...snoozed, task.key])] : snoozed.filter((k) => k !== task.key)
    setSnoozed(next)
    writeSnoozed(data.date, next)
    if (on)
      pushToast(`Moved to tomorrow — ${task.title}`, {
        tone: 'info',
        timeout: 4000,
        action: { label: 'Undo', run: () => snooze(task, false) },
      })
  }

  const matches = (t: TaskItem) =>
    kind === 'all' ||
    (kind === 'act' && CATEGORY[t.category].act) ||
    (kind === 'read' && !CATEGORY[t.category].act) ||
    (kind === 'overdue' && (ageDays(t.created_at) ?? 0) >= OVERDUE_DAYS)
  const shown = openTasks.filter(matches)
  const cats = CATEGORY_ORDER.filter((c) => shown.some((t) => t.category === c))
  const queue = useMemo(
    () => [...openTasks].sort(byPriority).filter((t) => !skipped.includes(t.key)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, snoozed, skipped, hiddenCats],
  )
  const [reviewTotal, setReviewTotal] = usePersistentState('dailyReview.total', 0)
  const startReview = () => {
    setSkipped([])
    setReviewTotal(openTasks.length)
    setReviewDate(data?.date ?? null)
    setReviewing(true)
  }
  // a review finished with the drawer closed: the island shows "All caught
  // up", then the review ends and the island shrinks away
  const islandDone = reviewing && !open && data != null && queue.length === 0
  useEffect(() => {
    if (!islandDone) return
    const id = window.setTimeout(() => setReviewing(false), 2600)
    return () => window.clearTimeout(id)
  }, [islandDone, setReviewing])
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  const close = () => setOpen(false)

  let delay = 0
  const nextDelay = () => Math.min(300, (delay += 25))
  const row = (t: TaskItem) => (
    <TaskRow
      key={t.key}
      task={t}
      busy={busyKey === t.key}
      leaving={leaving === t.key}
      expanded={expanded === t.key}
      onExpand={() => setExpanded((k) => (k === t.key ? null : t.key))}
      delay={open ? nextDelay() : 0}
      onToggle={() => toggle(t)}
      onSnooze={t.done ? undefined : () => snooze(t, true)}
      onNavigate={close}
    />
  )

  const TABS: { id: Tab; label: string; n: number }[] = [
    { id: 'todo', label: 'To Do', n: openTasks.length },
    { id: 'later', label: 'Later', n: snoozedTasks.length },
    { id: 'done', label: 'Done', n: doneTasks.length },
  ]
  const KINDS: { id: Kind; label: string; n: number; tone?: string }[] = [
    { id: 'all', label: 'All', n: openTasks.length },
    { id: 'act', label: 'Decide', n: actN },
    { id: 'read', label: 'Read', n: readN },
    ...(overdueN ? [{ id: 'overdue' as Kind, label: 'Overdue', n: overdueN, tone: 'var(--color-down)' }] : []),
  ]

  // The drawer is PORTALED to <body>: the sticky header's backdrop-blur makes
  // the header a containing block for fixed-position children, which would
  // trap the drawer inside the header box (a ~150px sliver). Portaling makes
  // `fixed` mean the viewport again — same geometry as the watchlist drawer.
  const drawer = createPortal(
    <div ref={overlay} className="contents">
      {/* Backdrop */}
      <div
        onClick={close}
        aria-hidden
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      />
      {/* Panel: a bottom sheet on a phone (thumb reach, page visible above),
          the right-hand drawer from `md` up. */}
      <aside
        ref={sheet}
        aria-hidden={!open}
        aria-label="Daily review"
        className={`fixed inset-x-0 bottom-0 z-50 flex max-h-[88vh] flex-col rounded-t-2xl border-t border-hairline bg-page shadow-2xl transition-transform duration-200 md:inset-x-auto md:right-0 md:top-0 md:h-full md:max-h-none md:w-[27rem] md:max-w-[94vw] md:rounded-t-none md:border-l md:border-t-0 ${
          open ? 'translate-y-0 md:translate-x-0' : 'pointer-events-none translate-y-full md:translate-y-0 md:translate-x-full'
        }`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <button type="button" data-sheet-handle onClick={close} aria-label="Close" className="mx-auto mt-2 mb-1 h-1 w-10 shrink-0 cursor-pointer rounded-full bg-edge md:hidden" />
        {/* ── header: who / progress / start / tabs ── */}
        <div data-sheet-handle className="shrink-0 border-b border-hairline px-4 pb-2.5 pt-3">
          <div className="flex items-center gap-2">
            <p className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
              {allDone ? 'All caught up 🎉' : 'Daily Review'}
              <InfoTip
                side="bottom"
                content="Tasks tick off on their own: review items (Insight, News, Learn, a stock's earnings) complete after ~10s on their page; signals complete when you trade or dismiss them, orders when they fill or cancel. Tap a row to see it in full. Tick any off by hand (undo from the toast), or Later to move it to tomorrow (this device only). On a phone, swipe a row right to tick it, left for later."
              />
            </p>
            <span className="text-[11.5px] text-ink-muted">{dateLabel}</span>
            <button type="button" onClick={close} title="Close" aria-label="Close" className="ml-auto hidden cursor-pointer rounded-full p-1 text-ink-muted hover:bg-surface hover:text-ink md:block">
              <Icon d="M6 6l12 12M18 6L6 18" />
            </button>
          </div>
          {data && counted > 0 && (
            <div className="mt-2 flex items-center gap-2.5">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-hairline">
                <span className={`block h-full rounded-full transition-[width] duration-700 ${allDone ? 'bg-up' : 'bg-brand'}`} style={{ width: `${frac * 100}%` }} />
              </span>
              <span className="shrink-0 text-[11.5px] tabular-nums text-ink-muted">
                <span className="font-semibold text-ink-2">{doneTasks.length}</span>/{counted} done
                {minsLeft > 0 && <> · ~{minsLeft} min</>}
              </span>
            </div>
          )}
          {openTasks.length > 0 && !reviewing && (
            <button
              type="button"
              onClick={startReview}
              className="mt-2.5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-3 py-2 text-[13px] font-semibold text-on-brand transition hover:brightness-110"
            >
              <Icon d={PLAY} className="h-3.5 w-3.5" strokeWidth={2.4} />
              Start Review
              <span className="font-normal opacity-80">· one at a time, most important first</span>
            </button>
          )}
          {!reviewing && (
            <div className="mt-2.5 flex items-center gap-3">
              <div role="tablist" className="inline-flex rounded-full border border-hairline bg-surface/60 p-0.5">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    type="button"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold transition ${tab === t.id ? 'bg-ink text-page' : 'text-ink-muted hover:text-ink-2'}`}
                  >
                    {t.label} <span className="tabular-nums opacity-70">{t.n}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {!reviewing && tab === 'todo' && openTasks.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {KINDS.map((k) => {
                const on = kind === k.id
                return (
                  <button
                    key={k.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setKind(on && k.id !== 'all' ? 'all' : k.id)}
                    className={`cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${on ? 'bg-surface text-ink ring-1 ring-edge' : 'text-ink-muted hover:text-ink-2'}`}
                    style={!on && k.tone ? { color: k.tone } : undefined}
                  >
                    {k.label} <span className="tabular-nums opacity-70">{k.n}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* ── body ── */}
        {reviewing ? (
          <ReviewMode
            queue={queue}
            total={Math.max(reviewTotal, queue.length)}
            onDone={(t) => void setDone([t], true)}
            onLater={(t) => snooze(t, true)}
            onSkip={() => queue[0] && setSkipped((s) => [...s, queue[0].key])}
            onExit={() => setReviewing(false)}
            onNavigate={close}
            active={open}
          />
        ) : (
          <div data-sheet-scroll className="relative flex-1 overflow-y-auto px-2.5 py-2.5">
            {celebrate && <Confetti />}
            {data == null ? (
              <div className="space-y-2 p-1.5">
                <div className="skeleton h-12 w-full rounded-xl" />
                <div className="skeleton h-12 w-full rounded-xl" />
                <div className="skeleton h-12 w-3/4 rounded-xl" />
              </div>
            ) : tab === 'todo' ? (
              openTasks.length === 0 ? (
                <Empty
                  text={tasks.length === 0 ? 'Nothing needs your review right now — new tasks appear here as news, insights, signals and backtests come in.' : 'All caught up for today — nice work.'}
                  celebrate={tasks.length > 0}
                />
              ) : shown.length === 0 ? (
                <Empty text="Nothing in this filter." />
              ) : (
                <div className="space-y-3">
                  {cats.map((cat) => {
                    const meta = CATEGORY[cat]
                    const items = shown.filter((t) => t.category === cat).sort(byPriority)
                    const folded = items.length > FOLD_AT && !unfolded.has(cat)
                    const visible = folded ? items.slice(0, FOLD_AT) : items
                    return (
                      <section key={cat}>
                        <div className="mb-0.5 flex items-center gap-1.5 px-2 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.color }} />
                          {meta.label}
                          <span className="tabular-nums font-normal">{items.length}</span>
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => void setDone(items, true)}
                              className="ml-auto cursor-pointer rounded-full px-1.5 normal-case tracking-normal text-ink-muted hover:bg-surface hover:text-ink-2"
                              title={`Tick off all ${items.length} (undo from the toast)`}
                            >
                              Clear All
                            </button>
                          )}
                        </div>
                        <div className="space-y-0.5">{visible.map(row)}</div>
                        {items.length > FOLD_AT && (
                          <button
                            type="button"
                            onClick={() =>
                              setUnfolded((s) => {
                                const n = new Set(s)
                                if (n.has(cat)) n.delete(cat)
                                else n.add(cat)
                                return n
                              })
                            }
                            className="mt-0.5 flex w-full cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold text-ink-muted hover:bg-surface hover:text-ink-2"
                          >
                            <ExpandIcon open={!folded} size="sm" />
                            {folded ? `${items.length - FOLD_AT} more ${meta.label.toLowerCase()}` : 'Show fewer'}
                          </button>
                        )}
                      </section>
                    )
                  })}
                </div>
              )
            ) : tab === 'later' ? (
              snoozedTasks.length === 0 ? (
                <Empty text="Nothing moved to tomorrow. Press Later on a task (or swipe it left) to park it until tomorrow." />
              ) : (
                <div className="space-y-0.5">
                  {snoozedTasks.map((t) => (
                    <div key={t.key} className="flex items-center gap-2.5 rounded-lg px-2 py-2 text-[12.5px]">
                      <span style={{ color: posCall(t)?.color ?? CATEGORY[t.category].color }}>
                        <Icon d={posCall(t)?.icon ?? CATEGORY[t.category].icon} className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-ink-2">{t.title}</span>
                      <GhostButton onClick={() => snooze(t, false)}>Bring Back</GhostButton>
                    </div>
                  ))}
                </div>
              )
            ) : doneTasks.length === 0 ? (
              <Empty text="Nothing ticked off yet today." />
            ) : (
              <div className="space-y-0.5">{doneTasks.map(row)}</div>
            )}
          </div>
        )}
      </aside>
    </div>,
    document.body,
  )

  return (
    <>
      <TriggerButton
        open={open}
        loaded={data != null}
        openCount={openTasks.length}
        frac={frac}
        onClick={() => {
          setOpen((v) => !v)
          if (!open) void refresh()
        }}
      />
      {drawer}
      {reviewing && !open && data != null && (
        <ReviewIsland
          queue={queue}
          total={Math.max(reviewTotal, queue.length)}
          flash={flash}
          canPrev={skipped.length > 0}
          onDone={(t) => void setDone([t], true)}
          onLater={(t) => snooze(t, true)}
          onSkip={() => queue[0] && setSkipped((s) => [...s, queue[0].key])}
          onPrev={() => setSkipped((s) => s.slice(0, -1))}
          onExit={() => setReviewing(false)}
          onFull={() => setOpen(true)}
        />
      )}
    </>
  )
}

/** A short burst when the last task is ticked off. Pure CSS; skipped under
 *  reduced motion. */
function Confetti() {
  const colors = ['#fab219', '#22c55e', '#4f9cf0', '#ec6fae', '#9a6cff', '#22d3ee']
  return (
    <div className="dr-confetti pointer-events-none absolute inset-x-0 top-0 z-10 h-0" aria-hidden>
      {Array.from({ length: 28 }, (_, i) => (
        <span
          key={i}
          style={{
            left: `${(i * 37) % 100}%`,
            backgroundColor: colors[i % colors.length],
            animationDelay: `${(i % 7) * 60}ms`,
            ['--dx' as string]: `${((i * 53) % 120) - 60}px`,
          }}
        />
      ))}
    </div>
  )
}

function Empty({ text, celebrate }: { text: string; celebrate?: boolean }) {
  return (
    <div className="ui-rise flex flex-col items-center gap-2 px-6 py-8 text-center">
      <span className={`grid h-12 w-12 place-items-center rounded-full ${celebrate ? 'dr-glow bg-up/15' : 'bg-hairline'}`}>
        {celebrate ? (
          <Icon d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" className="h-6 w-6 text-up" strokeWidth={2} />
        ) : (
          <Icon d={CHECK} className="h-5 w-5 text-ink-muted" strokeWidth={2.5} />
        )}
      </span>
      <p className="max-w-64 text-xs leading-relaxed text-ink-muted">{text}</p>
    </div>
  )
}
