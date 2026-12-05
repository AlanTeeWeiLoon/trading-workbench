import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getActivity, stopActivity } from '../../api/client'
import { useDismiss } from '../../hooks/useDismiss'
import { usePolling } from '../../hooks/usePolling'
import type { BgTask } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'

/* The header's Activity button: what the app is doing in the background right
 * now. Three kinds of work, all from GET /activity (in-memory, no quota):
 *   - jobs: one-off threads (a QMI scan, a stock's financials, an Ask)
 *   - scripts: insight.py runs (video download -> speech-to-text), with a Stop
 *     button since a stuck download otherwise runs until someone kills it
 *   - loops: the timed watchers (sync, alerts, news ...), with last / next run
 * Polls every 20 s closed (for the count) and every 2 s while open. */

const OPEN_MS = 2_000
const CLOSED_MS = 20_000

const ago = (iso: string | null | undefined, now: number) => {
  if (!iso) return null
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  return dur(s)
}
const until = (iso: string | null | undefined, now: number) => {
  if (!iso) return null
  const s = Math.round((Date.parse(iso) - now) / 1000)
  return s <= 0 ? 'any moment' : `in ${dur(s)}`
}
function dur(s: number) {
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, '0')}m`
  return `${Math.round(h / 24)}d`
}
const every = (s: number | null | undefined) =>
  !s ? null : s >= 3600 ? `every ${Math.round(s / 3600)}h` : s >= 60 ? `every ${Math.round(s / 60)} min` : `every ${s}s`

const STAGE: Record<string, string> = {
  starting: 'Starting',
  'looking up': 'Looking Up',
  captions: 'Captions',
  downloading: 'Downloading',
  converting: 'Converting',
  transcribing: 'Speech-to-Text',
}

/** Small pulsing dot: brand while running, red when stalled / failed. */
function Dot({ state }: { state: BgTask['state'] }) {
  const tone =
    state === 'stalled' || state === 'error' ? 'bg-down' : state === 'running' ? 'bg-brand' : state === 'done' ? 'bg-up' : 'bg-edge'
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0">
      {(state === 'running' || state === 'stalled') && (
        <span className={`absolute inset-0 animate-ping rounded-full opacity-60 motion-reduce:hidden ${tone}`} />
      )}
      <span className={`relative h-2 w-2 rounded-full ${tone}`} />
    </span>
  )
}

/** Determinate bar when the total is known, an indeterminate sweep otherwise. */
function Progress({ it }: { it: BgTask }) {
  const pct = it.total && it.done != null ? Math.min(100, (it.done / it.total) * 100) : null
  const bad = it.state === 'stalled' || it.state === 'error'
  return (
    <span className="relative block h-1.5 overflow-hidden rounded-full bg-hairline">
      {pct != null ? (
        <span
          className={`block h-full rounded-full transition-[width] duration-700 ${bad ? 'bg-down' : 'bg-brand'}`}
          style={{ width: `${pct}%` }}
        />
      ) : it.state === 'running' ? (
        <span className="act-sweep absolute inset-y-0 w-1/3 rounded-full bg-brand" />
      ) : (
        <span className={`block h-full w-full rounded-full ${bad ? 'bg-down/60' : 'bg-up'}`} />
      )}
    </span>
  )
}

function amount(it: BgTask) {
  if (it.done == null) return null
  const u = it.unit ? ` ${it.unit}` : ''
  if (it.total) return `${it.done}${u} of ${it.total}${u} · ${Math.round((it.done / it.total) * 100)}%`
  return `${it.done}${u}`
}

function WorkCard({ it, now, onStop }: { it: BgTask; now: number; onStop: (it: BgTask) => void }) {
  const amt = amount(it)
  const stalled = it.state === 'stalled'
  return (
    <li className={`ui-rise rounded-xl border p-3 ${stalled ? 'border-down/50 bg-down/5' : 'border-hairline bg-surface'}`}>
      <div className="flex items-start gap-2">
        <span className="mt-1.5">
          <Dot state={it.state} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[13px] font-semibold text-ink">{it.label}</span>
            {it.stage && (
              <span className="rounded-full bg-hairline px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-ink-2">
                {STAGE[it.stage] ?? it.stage}
              </span>
            )}
            {stalled && <span className="text-[10.5px] font-semibold text-down">Stalled: no progress for 2+ min</span>}
          </div>
          {it.detail && <p className="mt-0.5 truncate text-[11.5px] text-ink-2" title={it.detail}>{it.detail}</p>}
        </div>
        {it.stoppable && (
          <button
            type="button"
            onClick={() => onStop(it)}
            className="shrink-0 cursor-pointer rounded-full border border-hairline px-2.5 py-0.5 text-[11px] font-semibold text-ink-2 hover:border-down hover:text-down"
          >
            Stop
          </button>
        )}
      </div>
      <div className="mt-2">
        <Progress it={it} />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 text-[11px] text-ink-muted tabular-nums">
        <span className="min-w-0 truncate">{[amt, it.note].filter(Boolean).join(' · ') || ' '}</span>
        <span className="shrink-0">
          {it.state === 'running' || stalled ? `Running ${ago(it.started_at, now) ?? ''}` : it.state === 'error' ? 'Failed' : `Finished ${ago(it.finished_at, now)} ago`}
        </span>
      </div>
      {it.error && <p className="mt-1 break-words text-[11px] text-down">{it.error}</p>}
    </li>
  )
}

function LoopRow({ it, now }: { it: BgTask; now: number }) {
  const running = it.state === 'running'
  return (
    <li className="flex items-center gap-2.5 px-1 py-1.5">
      <Dot state={it.state} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-semibold text-ink">{it.label}</p>
        <p className="truncate text-[11px] text-ink-muted" title={it.error ?? undefined}>
          {it.state === 'error' ? <span className="text-down">Last run failed: {it.error}</span> : [every(it.every_s), it.finished_at && `last ${ago(it.finished_at, now)} ago`].filter(Boolean).join(' · ') || 'Waiting for its first run'}
        </p>
      </div>
      <span className={`shrink-0 text-[11px] tabular-nums ${running ? 'font-semibold text-brand' : 'text-ink-2'}`}>
        {running ? `Running ${ago(it.started_at, now)}` : until(it.next_at, now) ?? ''}
      </span>
    </li>
  )
}

export function ActivityPanel() {
  const [open, setOpen] = useState(false)
  const openRef = useRef(open)
  openRef.current = open
  const intervalFn = useRef(() => (openRef.current ? OPEN_MS : CLOSED_MS)).current
  const snap = usePolling(getActivity, intervalFn)
  const [now, setNow] = useState(() => Date.now())
  const confirm = useConfirm()
  const wrap = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const [top, setTop] = useState(64)

  // tick the elapsed times every second while open; refresh at once on open
  useEffect(() => {
    if (!open) return
    snap.refresh?.()
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => {
    if (!open || !btn.current) return
    setTop(btn.current.getBoundingClientRect().bottom + 8)
  }, [open])
  useDismiss(panel, () => setOpen(false), { active: open, also: () => wrap.current, scroll: false })

  const items = snap.data?.items ?? []
  const work = items.filter((i) => i.kind !== 'loop' && (i.state === 'running' || i.state === 'stalled'))
  const recent = items.filter((i) => i.kind !== 'loop' && (i.state === 'done' || i.state === 'error'))
  const loops = items
    .filter((i) => i.kind === 'loop')
    .sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || (a.next_at ?? '~').localeCompare(b.next_at ?? '~'))
  const running = snap.data?.running ?? 0
  const stalled = snap.data?.stalled ?? 0
  const loopErr = loops.some((l) => l.state === 'error')

  const onStop = async (it: BgTask) => {
    const ok = await confirm({
      title: `Stop ${it.label}?`,
      message: `${it.detail ?? ''}${it.detail ? '. ' : ''}Ends the script and everything it started (download, speech-to-text) and deletes its half-downloaded audio. A finished transcript is kept.`,
      confirmLabel: 'Stop',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await stopActivity(it.id)
    } finally {
      snap.refresh?.()
    }
  }

  const tone = stalled ? 'text-down' : running ? 'text-brand' : 'text-ink-muted'
  return (
    <div ref={wrap} className="relative">
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={stalled ? `${stalled} background task stalled` : running ? `${running} running in the background` : 'Background activity'}
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border bg-surface px-2.5 py-1 text-xs font-semibold transition-colors ${
          open ? 'border-ink-muted text-ink' : stalled ? 'border-down/60 text-ink-2' : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
        }`}
      >
        <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 ${tone} ${running && !stalled ? 'act-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
          <path d="M21 12a9 9 0 1 1-3.2-6.9" />
          <path d="M21 4v5h-5" />
        </svg>
        <span className="hidden sm:inline">Activity</span>
        {running > 0 && (
          <span key={running} className={`dr-bump rounded-full px-1.5 py-px text-[11px] font-bold tabular-nums ${stalled ? 'bg-down text-white' : 'bg-brand text-on-brand'}`}>
            {running}
          </span>
        )}
        {running === 0 && loopErr && <span className="h-1.5 w-1.5 rounded-full bg-down" aria-label="a loop's last run failed" />}
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            role="dialog"
            aria-label="Background activity"
            style={{ top }}
            className="ui-rise fixed inset-x-3 z-50 flex max-h-[min(72vh,40rem)] flex-col overflow-hidden rounded-2xl border border-hairline bg-page shadow-2xl sm:inset-x-auto sm:right-4 sm:w-[25rem]"
          >
            <div className="flex items-center gap-2 border-b border-hairline px-4 py-3">
              <p className="text-[14px] font-semibold text-ink">Background Activity</p>
              <span className="text-[11.5px] text-ink-muted">
                {running ? `${running} running` : 'Nothing running'}
                {stalled ? ` · ${stalled} stalled` : ''}
              </span>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="ml-auto cursor-pointer rounded-full p-1 text-ink-muted hover:bg-surface hover:text-ink">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              {snap.error && !snap.data && <p className="px-1 text-xs text-down">Backend not reachable: {snap.error}</p>}
              <Section title="Running Now">
                {work.length ? (
                  <ul className="flex flex-col gap-2">
                    {work.map((it) => (
                      <WorkCard key={it.id} it={it} now={now} onStop={onStop} />
                    ))}
                  </ul>
                ) : (
                  <p className="px-1 text-[12px] text-ink-muted">No one-off jobs or scripts running. The scheduled checks below run on their own.</p>
                )}
              </Section>
              {recent.length > 0 && (
                <Section title="Finished Recently">
                  <ul className="flex flex-col gap-2">
                    {recent.map((it) => (
                      <WorkCard key={it.id} it={it} now={now} onStop={onStop} />
                    ))}
                  </ul>
                </Section>
              )}
              <Section title="Scheduled Checks">
                <ul className="divide-y divide-hairline">
                  {loops.map((it) => (
                    <LoopRow key={it.id} it={it} now={now} />
                  ))}
                </ul>
              </Section>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-3 last:mb-0">
      <h3 className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{title}</h3>
      {children}
    </section>
  )
}
