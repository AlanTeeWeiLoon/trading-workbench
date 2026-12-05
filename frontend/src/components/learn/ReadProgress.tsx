// Reading progress for every Learn page — Video Lessons, Patterns, Indicators
// and Financial Terms all share one store (lib/lessonProgress), keyed by the
// lesson id or 'pattern:<key>' / 'bounce:<key>' / 'indicator:<key>' / 'term:<key>'.
// Progress is earned the same way everywhere: time actually spent reading ×
// how far you scrolled, so a quick flick to the bottom doesn't count.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLessonProgressMap, type LessonProgress } from '../../lib/lessonProgress'

/** The spot at the right end of the Learn tab bar where the active tab's
 *  read-progress pill shows - the same place on every tab (LearnPage). */
export const LEARN_PROGRESS_SLOT = 'learn-progress-slot'

/** The active tab's ReadCount, drawn in the tab bar's slot (a portal), so
 *  Video Lessons, Patterns, Indicators and Terms all show it in one place. */
export function TabReadCount({ ids }: { ids: (string | number)[] }) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => setEl(document.getElementById(LEARN_PROGRESS_SLOT)), [])
  return el ? createPortal(<ReadCount ids={ids} />, el) : null
}

const ACCENT = '#46b3a3' // the Learn module's identity colour
const DONE = 'var(--color-up)'

/** The "Your progress" card on a video lesson's side rail. */
export function ReadingProgressCard({ p, what = 'lesson' }: { p: LessonProgress; what?: string }) {
  const started = p.pct > 0 || p.seconds > 0
  const col = p.done ? DONE : ACCENT
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-widest text-ink-muted">Your progress</p>
        <span className="text-[12px] font-semibold tabular-nums" style={{ color: col }}>
          {p.done ? '✓ Completed' : `${p.pct}%`}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-edge">
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${p.pct}%`, backgroundColor: col }} />
      </div>
      <p className="mt-2 text-[11px] leading-snug text-ink-muted">
        {p.done
          ? `You have read this ${what} end to end.`
          : started
            ? 'Progress counts real time spent reading, not just scrolling — keep going.'
            : 'Scroll through and spend a little time to build your progress.'}
      </p>
    </div>
  )
}

/** A slim progress line under a pattern / indicator / term page's header. */
export function ProgressStrip({ p }: { p: LessonProgress }) {
  const col = p.done ? DONE : ACCENT
  return (
    <div
      className="flex items-center gap-3"
      title="Counts real time spent reading × how far you scrolled — a quick scroll to the bottom doesn't complete it"
    >
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-widest text-ink-muted">Your progress</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge">
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${p.pct}%`, backgroundColor: col }} />
      </div>
      <span className="w-20 shrink-0 text-right text-[11px] font-semibold tabular-nums" style={{ color: col }}>
        {p.done ? '✓ Completed' : `${p.pct}%`}
      </span>
    </div>
  )
}

/** The bar along the bottom of a card — only once you've started it. */
export function CardProgress({ id }: { id: string | number }) {
  const p = useLessonProgressMap()[id]
  if (!p || (p.pct <= 0 && !p.done)) return null
  const col = p.done ? DONE : ACCENT
  return (
    <div className="mt-auto flex items-center gap-2 pt-0.5">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge">
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(5, p.pct)}%`, backgroundColor: col }} />
      </div>
      <span className="shrink-0 text-[10px] font-bold tabular-nums" style={{ color: col }}>
        {p.done ? '✓' : `${p.pct}%`}
      </span>
    </div>
  )
}

/** "✓ 3 of 28 read · 2 in progress" over a grid. */
export function ReadCount({ ids }: { ids: (string | number)[] }) {
  const map = useLessonProgressMap()
  if (ids.length === 0) return null
  let done = 0
  let going = 0
  for (const id of ids) {
    const p = map[id]
    if (p?.done) done += 1
    else if (p && p.pct > 0) going += 1
  }
  const pct = done / ids.length
  const all = done === ids.length
  // A compact pill: a ring that fills as lessons are read, then the count —
  // small enough to sit in the same row as the search and filters.
  const R = 7
  const C = 2 * Math.PI * R
  return (
    <div
      className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-hairline bg-surface pl-1.5 pr-3 text-[12px] text-ink-muted"
      title={`${done} of ${ids.length} read${going ? ` · ${going} in progress` : ''}`}
    >
      <svg width="22" height="22" viewBox="0 0 20 20" aria-hidden className="shrink-0 -rotate-90">
        <circle cx="10" cy="10" r={R} fill="none" stroke="var(--color-edge)" strokeWidth="2.6" />
        <circle
          cx="10"
          cy="10"
          r={R}
          fill="none"
          stroke={all ? DONE : ACCENT}
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeDasharray={`${pct * C} ${C}`}
          className="transition-[stroke-dasharray] duration-500"
        />
      </svg>
      <span className="whitespace-nowrap">
        <span className="font-semibold tabular-nums text-ink">{done}</span>/{ids.length} read
        {going > 0 && <span className="hidden sm:inline"> · {going} in progress</span>}
      </span>
    </div>
  )
}
