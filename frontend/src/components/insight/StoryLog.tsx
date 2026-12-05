import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { deleteTraderStory, getTraderStories } from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { usePolling } from '../../hooks/usePolling'
import { useScrollLock } from '../../hooks/useScrollLock'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { Account, StoryLogEntry, StoryMove, StoryMoveKind, TraderStoryLog } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { InfoTip } from '../ui/Tooltip'

/* Every holdings story the owner uploads, kept with its screenshot. His moves are
 * worked out on the server by comparing each story with the one before it
 * (services/trader_storylog.py): Opened, Added, Trimmed, Gone.
 *
 * Laid out as one compact grid: a row per position, a column per story
 * (oldest → newest, scrolled to the newest), each cell the P/L % his screen
 * showed, with a badge where he moved. Tapping a story's column head opens it:
 * the screenshot, caption, rows and Remove. */

/** StoryDrop fires this after an upload so the log refreshes at once. */
export const STORY_EVENT = 'mentor-story-added'

const MOVE: Record<StoryMoveKind, { label: string; mark: string; cls: string; tip: string }> = {
  opened: { label: 'Opened', mark: '●', cls: 'text-up', tip: 'A position that wasn’t in his previous story' },
  added: { label: 'Added', mark: '▲', cls: 'text-brand', tip: 'More shares than his previous story showed' },
  trimmed: { label: 'Trimmed', mark: '▼', cls: 'text-warn', tip: 'Fewer shares than his previous story showed' },
  gone: { label: 'Gone', mark: '✕', cls: 'text-down', tip: 'Missing from a full-screen (5+ row) story: most likely sold' },
}
const KINDS = Object.keys(MOVE) as StoryMoveKind[]

const pct = (v: number | null | undefined) => (v == null ? '' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`)
const dayMonth = (d: string | null) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '?'
const longDate = (d: string | null) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '?'
const isCode = (k: string) => !k.startsWith('cost ')
const keyLabel = (k: string) => (isCode(k) ? k : `🔒 ${k.replace('cost ', '@ ')}`)

/** One story opened: screenshot, caption, its rows and moves, Remove. */
function StoryViewer({
  s,
  account,
  onClose,
  onRemove,
}: {
  s: StoryLogEntry
  account: Account
  onClose: () => void
  onRemove: () => void
}) {
  const canWrite = useCanWrite()
  useScrollLock(true)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const rows = (s.read.rows ?? []).filter((r) => r.ticker || r.cost)
  return (
    <div className="ui-fade fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-3" onClick={onClose}>
      <div
        role="dialog"
        aria-label={`Story of ${longDate(s.story_date ?? s.session)}`}
        onClick={(e) => e.stopPropagation()}
        className="ui-pop flex max-h-[92dvh] w-full max-w-3xl flex-col gap-3 overflow-y-auto overscroll-contain rounded-xl border border-hairline bg-surface p-4 sm:flex-row"
      >
        {s.image ? (
          <img src={s.image} alt="story screenshot" className="mx-auto max-h-[60dvh] w-auto rounded-lg border border-hairline object-contain sm:max-h-[80dvh] sm:w-64" />
        ) : (
          <p className="mx-auto flex w-full items-center justify-center rounded-lg border border-dashed border-hairline px-4 py-6 text-center text-[12px] text-ink-muted sm:w-64">
            Screenshot removed after 6 months. Everything read from it is kept.
          </p>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <div>
              <p className="text-[14px] font-semibold text-ink">Story of {longDate(s.story_date ?? s.session)}</p>
              <p className="text-[11.5px] text-ink-muted">
                Prices from the US session of {longDate(s.session)} · {rows.length} row{rows.length === 1 ? '' : 's'}
                {s.taken_at ? ` · screenshot ${new Date(s.taken_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
                {!s.full ? ' · short screenshot, a missing row isn’t counted as sold' : ''}
              </p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="ml-auto cursor-pointer px-1 text-[15px] text-ink-muted hover:text-ink">
              ✕
            </button>
          </div>
          {s.moves.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {s.moves.map((m) => (
                <MoveChip key={m.kind + m.key} m={m} />
              ))}
            </div>
          )}
          {s.read.caption && <p className="mt-2 text-[12.5px] text-ink-2">“{s.read.caption}”</p>}
          <table className="mt-3 w-full text-[12px] tabular-nums">
            <thead className="text-left text-ink-muted">
              <tr>
                <th className="py-1 pr-2 font-medium">Stock</th>
                <th className="py-1 pr-2 text-right font-medium">Shares</th>
                <th className="py-1 pr-2 text-right font-medium">Cost</th>
                <th className="py-1 pr-2 text-right font-medium">Price</th>
                <th className="py-1 text-right font-medium">P/L</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const sym = r.ticker && !r.blurred ? r.ticker.split('.').pop()! : null
                return (
                  <tr key={i} className="border-t border-hairline/60">
                    <td className="py-1 pr-2 text-ink">
                      {sym ? (
                        <TickerLink code={`US.${sym}`} account={account}>
                          {sym}
                        </TickerLink>
                      ) : (
                        '🔒 Blurred'
                      )}
                    </td>
                    <td className="py-1 pr-2 text-right">{r.qty?.toLocaleString() ?? '—'}</td>
                    <td className="py-1 pr-2 text-right">{r.cost ?? '—'}</td>
                    <td className="py-1 pr-2 text-right">{r.price ?? '—'}</td>
                    <td className={`py-1 text-right ${(r.pnl_pct ?? 0) >= 0 ? 'text-up' : 'text-down'}`}>{pct(r.pnl_pct)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              disabled={!canWrite}
              onClick={onRemove}
              title={canWrite ? 'Remove this story from the log (his trades are untouched)' : CANNOT_WRITE_HINT}
              className="cursor-pointer rounded-md border border-down/40 px-2.5 py-1 text-[12px] font-semibold text-down hover:bg-down/10 disabled:opacity-40"
            >
              Remove Story
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function MoveChip({ m }: { m: StoryMove }) {
  const meta = MOVE[m.kind]
  return (
    <span title={m.said ? `His caption: ${m.said}` : meta.tip} className="inline-flex items-center gap-1 rounded-full border border-hairline px-2 py-0.5 text-[11.5px]">
      <span className={`font-semibold ${meta.cls}`}>
        {meta.mark} {meta.label}
      </span>
      <span className="font-semibold text-ink">{keyLabel(m.key)}</span>
      {m.from_qty != null && m.qty != null && (
        <span className="tabular-nums text-ink-2">
          {m.from_qty.toLocaleString()} → {m.qty.toLocaleString()}
        </span>
      )}
      {m.pnl_pct != null && <span className={`tabular-nums ${m.pnl_pct >= 0 ? 'text-up' : 'text-down'}`}>{pct(m.pnl_pct)}</span>}
    </span>
  )
}

// how far back the grid reaches: every story is kept (his behaviour is the
// point of the log), the grid just shows the recent stretch by default
const RANGES = [
  { v: '14', label: '2W' },
  { v: '30', label: '1M' },
  { v: '90', label: '3M' },
  { v: 'all', label: 'All' },
] as const
const MIN_COLS = 5 // a quiet stretch still shows his last few stories

export function StoryLog({ trader, account }: { trader: string; account: Account }) {
  const [range, setRange] = useLocalState<string>('mentor.storylog.range', '30')
  const log = usePolling<TraderStoryLog>(() => getTraderStories(trader), 600_000, [trader])
  const confirm = useConfirm()
  const [openId, setOpenId] = useState<number | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const { refresh } = log
  useEffect(() => {
    const on = () => void refresh()
    window.addEventListener(STORY_EVENT, on)
    return () => window.removeEventListener(STORY_EVENT, on)
  }, [refresh])

  const d = log.data
  // columns oldest → newest (duplicates of another story are left out, and
  // posts — trade reviews, recaps — live in Mentor's Journal, not the grid)
  const allCols = (d?.stories ?? []).filter((s) => !s.duplicate && (s.kind ?? 'holdings') === 'holdings').slice().reverse()
  const since = range === 'all' ? '' : new Date(Date.now() - Number(range) * 86_400_000).toISOString().slice(0, 10)
  const cols = allCols.filter((s, i) => (s.story_date ?? s.session ?? '') >= since || i >= allCols.length - MIN_COLS)
  const shown = new Set(cols.map((c) => c.id))
  // rows: what he holds now first, then names that have gone - only those
  // seen (or that moved) in the stories shown, so old exits drop off
  const inView = (k: string) =>
    (d?.timeline[k] ?? []).some((pt) => shown.has(pt.story)) || cols.some((c) => c.moves.some((m) => m.key === k))
  const keys = d ? [...d.holding, ...Object.keys(d.timeline).filter((k) => !d.holding.includes(k) && inView(k)).sort()] : []
  const moveAt = new Map<string, StoryMove>()
  for (const s of cols) for (const m of s.moves) moveAt.set(`${s.id}|${m.key}`, m)
  const cell = new Map<string, { qty: number | null; pnl_pct: number | null }>()
  for (const [k, pts] of Object.entries(d?.timeline ?? {})) for (const p of pts) cell.set(`${p.story}|${k}`, p)
  const recent = (d?.stories ?? []).filter((s) => s.moves.length).slice(0, 5)

  // start scrolled to the newest story (the right end)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [cols.length, d])

  const opened = cols.find((s) => s.id === openId) ?? null
  const remove = async (s: StoryLogEntry) => {
    const ok = await confirm({
      title: 'Remove this story?',
      message: `The ${longDate(s.story_date ?? s.session)} story and its screenshot leave the log, and his moves are re-worked without it. His trades and blurred picks stay as they are.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await deleteTraderStory(s.id)
      setOpenId(null)
      void refresh()
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    }
  }

  return (
    <section className="rounded-xl border border-hairline bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          Story Log
          {cols.length > 0 && (<InfoTip content="Every holdings story you upload, kept with its screenshot. A row per position, a column per story, dated by the story itself (the date it shows, or its age counted back from when the screenshot was taken), so a story uploaded days later still lands on its own day; each cell is the P/L % his screen showed. Marks: ● Opened (new since the story before) · ▲ Added (more shares) · ▼ Trimmed (fewer) · ✕ Gone (missing from a full 5+ row screen; a short screenshot never counts as a sale). Tap a date to open that story." />)}
        </h3>
        {d && (
          <span className="text-[11.5px] text-ink-muted">
            {cols.length < allCols.length ? `${cols.length} of ${allCols.length}` : cols.length} stor{allCols.length === 1 ? 'y' : 'ies'}
            {cols.length > 0 && ` · ${dayMonth(cols[0].story_date ?? cols[0].session)} → ${dayMonth(cols[cols.length - 1].story_date ?? cols[cols.length - 1].session)}`}
          </span>
        )}
        {d && allCols.length > MIN_COLS && (
          <span className="inline-flex rounded-lg border border-hairline p-0.5" role="group" aria-label="Show stories from">
            {RANGES.map((r) => (
              <button
                key={r.v}
                type="button"
                onClick={() => setRange(r.v)}
                aria-pressed={range === r.v}
                title={r.v === 'all' ? 'Every story you have uploaded' : `Stories from the last ${r.label === '2W' ? '2 weeks' : r.label === '1M' ? 'month' : '3 months'}`}
                className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium ${range === r.v ? 'bg-brand/15 text-brand' : 'text-ink-muted hover:text-ink'}`}
              >
                {r.label}
              </button>
            ))}
          </span>
        )}
        {d && (
          <span className="flex flex-wrap gap-1.5 sm:ml-auto">
            {KINDS.map((k) => {
              const st = d.stats[k]
              return (
                <span key={k} title={`${MOVE[k].tip}${st.avg_pnl_pct != null ? ` · avg P/L at the time ${pct(st.avg_pnl_pct)}` : ''}`}
                  className="inline-flex items-center gap-1 rounded-full border border-hairline px-2 py-0.5 text-[11.5px] tabular-nums">
                  <span className={MOVE[k].cls}>{MOVE[k].mark}</span>
                  <span className="text-ink-2">{MOVE[k].label}</span>
                  <span className="font-semibold text-ink">{st.count}</span>
                  {st.avg_pnl_pct != null && <span className={st.avg_pnl_pct >= 0 ? 'text-up' : 'text-down'}>{pct(st.avg_pnl_pct)}</span>}
                </span>
              )
            })}
          </span>
        )}
      </div>

      {log.error && !d && <ErrorNote onRetry={refresh}>{log.error}</ErrorNote>}
      {!d && !log.error && <SkeletonBar className="h-24 w-full rounded-lg" />}
      {d && cols.length === 0 && <p className="text-[12.5px] text-ink-muted">No stories yet. Add one with Story Update above.</p>}

      {d && cols.length > 0 && (
        <div ref={scroller} className="overflow-x-auto rounded-lg border border-hairline">
          {/* fixed layout: every story column the same width, every cell the
              same block (mark slot + right-aligned P/L), so the % line up
              under each date and across the row */}
          <table className="w-full table-fixed border-collapse text-[12px] tabular-nums" style={{ minWidth: `${6 + cols.length * 5}rem` }}>
            <colgroup>
              <col style={{ width: '6rem' }} />
              {cols.map((s) => (
                <col key={s.id} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th className="sticky left-0 z-10 border-b border-r border-hairline bg-surface px-2 py-1.5 text-left text-[11px] font-medium text-ink-muted">
                  Position
                </th>
                {cols.map((s) => (
                  <th key={s.id} className="border-b border-hairline px-1 py-1 font-medium">
                    <button type="button" onClick={() => setOpenId(s.id)} title={`Open the ${longDate(s.story_date ?? s.session)} story (prices from the US session of ${longDate(s.session)})`}
                      className="group mx-auto flex w-[3.75rem] cursor-pointer flex-col items-center gap-0.5 rounded-md py-1 text-ink-muted hover:bg-page/60 hover:text-brand">
                      {/* a picture icon: tap opens the screenshot */}
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
                        <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" stroke="currentColor" strokeWidth="1.3" />
                        <circle cx="5.5" cy="6.25" r="1.25" fill="currentColor" />
                        <path d="M2.5 12l3.5-3.5 2.5 2.5 2-2 3 3" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                      </svg>
                      <span className={`text-[11px] ${s.moves.length ? 'font-semibold text-ink' : 'text-ink-2'} group-hover:text-brand`}>{dayMonth(s.story_date ?? s.session)}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => {
                const held = d.holding.includes(k)
                return (
                  <tr key={k} className="border-b border-hairline/50 last:border-b-0">
                    <td className={`sticky left-0 z-10 border-r border-hairline bg-surface px-2 py-1 font-semibold ${held ? 'text-ink' : 'text-ink-muted line-through'}`}>
                      {isCode(k) ? (
                        <TickerLink code={`US.${k}`} account={account}>
                          {k}
                        </TickerLink>
                      ) : (
                        keyLabel(k)
                      )}
                    </td>
                    {cols.map((s) => {
                      const c = cell.get(`${s.id}|${k}`)
                      const m = moveAt.get(`${s.id}|${k}`)
                      return (
                        <td key={s.id} title={c ? `${c.qty?.toLocaleString() ?? '?'} shares · ${pct(c.pnl_pct)}${m ? ` · ${MOVE[m.kind].label}` : ''}` : m ? MOVE[m.kind].label : 'Not in this screenshot'}
                          className="px-1 py-1">
                          <div className="mx-auto grid w-[3.75rem] grid-cols-[0.625rem_1fr] items-center">
                            <span className={`text-[10px] leading-none ${m ? MOVE[m.kind].cls : ''}`}>{m ? MOVE[m.kind].mark : ''}</span>
                            {c ? (
                              <span className={`text-right ${c.pnl_pct == null ? 'text-ink-2' : c.pnl_pct >= 0 ? 'text-up' : 'text-down'}`}>
                                {c.pnl_pct == null ? '•' : pct(c.pnl_pct)}
                              </span>
                            ) : (
                              <span className="text-right text-ink-muted/50">{m ? '' : '·'}</span>
                            )}
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {d && cols.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <span className="text-ink-muted">Latest moves:</span>
          {recent.length ? (
            recent.flatMap((s) =>
              s.moves.map((m) => (
                <button key={s.id + m.kind + m.key} type="button" onClick={() => setOpenId(s.id)} className="cursor-pointer">
                  <MoveChip m={m} />
                </button>
              )),
            )
          ) : (
            <span className="text-ink-2">none yet. Every story so far shows the same holdings.</span>
          )}
        </div>
      )}

      {opened && <StoryViewer s={opened} account={account} onClose={() => setOpenId(null)} onRemove={() => void remove(opened)} />}
    </section>
  )
}
