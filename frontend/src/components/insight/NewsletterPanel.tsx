import { useEffect, useMemo, useState } from 'react'
import { deleteNewsletter, getNewsletters, getPositions } from '../../api/client'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { displayCode } from '../../lib/format'
import type { Account, NewsletterNote, NewsletterPosition } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { InfoTip } from '../ui/Tooltip'
import { useCardOpen } from '../../hooks/useCardOpen'
import { CopyPrompt, renderSummary } from './summaryRender'
import { ShowMoreButton, useShowMore } from '../ui/ShowMore'
import { Collapse, ReadMoreButton } from '../ui/Disclosure'

const ISSUES_FIRST = 3
const BOARD_FIRST = 10

const symOf = (t: string) => (t.split('.').pop() ?? t).toUpperCase()

// Adam's stance is free text (not an enum), so colour it by keyword rather
// than an exact match — bullish/undervalued reads green, bearish/overvalued
// reads red, anything else (watch, neutral, holding) stays the letter's own
// accent purple.
function stanceCls(stance: string): string {
  const s = stance.toLowerCase()
  if (/\bbearish\b|overvalued|\bsold\b|\bexit\b/.test(s)) return 'text-down'
  if (/\bbullish\b|undervalued|accumulat/.test(s)) return 'text-up'
  return 'text-[#a78bfa]'
}

// Same sign-based colouring used across Consensus/Video chips — no fixed
// stance vocabulary here (the author's own wording varies month to month).
const pctCls = (pct: number | null) =>
  pct == null
    ? 'border-edge text-ink-2'
    : pct > 0
      ? 'border-up/50 bg-up/10 text-up'
      : pct < 0
        ? 'border-down/50 bg-down/10 text-down'
        : 'border-edge text-ink-2'

/** A named call, given room to breathe: ticker + Adam's own rationale sentence
 *  visible without a click — this is the highest-conviction content in the
 *  letter, so it gets the biggest treatment on the page. */
function PositionTile({
  p,
  account,
  held,
}: {
  p: NewsletterPosition
  account: Account
  held: Set<string>
}) {
  const sym = symOf(p.code)
  const pct = p.pct
  return (
    <div className="rounded-lg border border-hairline bg-page/40 p-3 transition hover:border-edge">
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <TickerLink code={p.code} account={account} className="shrink-0 text-[13px] font-bold">
            {displayCode(p.code)}
          </TickerLink>
          {held.has(sym) && (
            <span title="Held in this account" className="shrink-0 text-[10px] text-brand">★</span>
          )}
          {p.name && <span className="truncate text-[11px] text-ink-muted">{p.name}</span>}
        </span>
        {pct != null && (
          <span className={`shrink-0 tabular-nums text-[12px] font-bold ${pct > 0 ? 'text-up' : pct < 0 ? 'text-down' : 'text-ink-2'}`}>
            {pct > 0 ? '+' : ''}{pct}%
          </span>
        )}
      </div>
      {p.stance && (
        <p className={`mt-1 text-[10px] font-semibold uppercase tracking-wider ${stanceCls(p.stance)}`}>{p.stance}</p>
      )}
      {p.note && <p className="mt-1 text-[12.5px] leading-snug text-ink-2">{p.note}</p>}
    </div>
  )
}

/** One row of the "Value Board": ticker + a magnitude bar instead of a bare
 *  number — with 34 names on the real board, a bar reads faster than a column
 *  of digits and makes the biggest discounts pop out at a glance. */
function BoardRow({
  p,
  account,
  held,
}: {
  p: NewsletterPosition
  account: Account
  held: Set<string>
}) {
  const sym = symOf(p.code)
  const pct = p.pct ?? 0
  const width = Math.max(4, Math.min(100, Math.abs(pct) * 2.5))
  const barCls = pct > 0 ? 'bg-up' : pct < 0 ? 'bg-down' : 'bg-ink-muted'
  const pctCls2 = pct > 0 ? 'text-up' : pct < 0 ? 'text-down' : 'text-ink-2'
  return (
    <div className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-page/50">
      <TickerLink
        code={p.code}
        account={account}
        title={p.name ?? undefined}
        className="w-16 shrink-0 truncate text-[12px] font-bold"
      >
        {displayCode(p.code)}
      </TickerLink>
      {held.has(sym) && <span title="Held in this account" className="shrink-0 text-[10px] text-brand">★</span>}
      <div className="relative h-1.5 min-w-[3rem] flex-1 overflow-hidden rounded-full bg-hairline">
        {p.pct != null && (
          <div className={`absolute inset-y-0 left-0 rounded-full ${barCls}`} style={{ width: `${width}%` }} />
        )}
      </div>
      {p.pct != null && (
        <span className={`w-12 shrink-0 text-right tabular-nums text-[11px] font-semibold ${pctCls2}`}>
          {pct > 0 ? '+' : ''}{pct}%
        </span>
      )}
    </div>
  )
}

function periodLabel(period: string): string {
  const d = new Date(`${period}-01T00:00:00`)
  return isNaN(d.getTime()) ? period : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

function NewsletterCard({
  note,
  account,
  held,
  defaultOpen = false,
  focused = false,
  onChanged,
}: {
  note: NewsletterNote
  account: Account
  held: Set<string>
  defaultOpen?: boolean
  /** a deep link points here: open it (Insight scrolls to it) */
  focused?: boolean
  onChanged: () => void
}) {
  const [open, setOpen] = useCardOpen(`insight.newsletter.open.${note.id}`, defaultOpen)
  useEffect(() => {
    if (focused) setOpen(true)
  }, [focused, setOpen])
  const confirm = useConfirm()
  const canWrite = useCanWrite()

  // Preserve first-appearance order of groups; ungrouped rows render first.
  const groups = useMemo(() => {
    const m = new Map<string, NewsletterPosition[]>()
    for (const p of note.watchlist) {
      const key = p.group ?? ''
      if (!m.has(key)) m.set(key, [])
      m.get(key)!.push(p)
    }
    return [...m.entries()]
  }, [note.watchlist])
  // The Value Board can run to 70+ names: the first BOARD_FIRST open, the rest
  // behind Show All (the budget is spent group by group, in order).
  const [boardAll, setBoardAll] = useState(false)
  const [bodyAll, setBodyAll] = useState(false)
  const boardGroups = useMemo(() => {
    if (boardAll) return groups
    let left = BOARD_FIRST
    const out: [string, NewsletterPosition[]][] = []
    for (const [g, rows] of groups) {
      if (left <= 0) break
      out.push([g, rows.slice(0, left)])
      left -= rows.length
    }
    return out
  }, [groups, boardAll])

  return (
    <div
      id={`iv-n-${note.id}`}
      className="overflow-hidden rounded-2xl border border-[#a78bfa]/25 bg-gradient-to-b from-[#a78bfa]/[0.05] to-transparent"
    >
      {/* Masthead — reads like a letterhead, not another feed card. */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#a78bfa]/20 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-base leading-none">📨</span>
          <span className="font-serif text-[13px] font-semibold tracking-wide text-ink">{note.source}</span>
          <span className="text-ink-muted">·</span>
          <span className="text-[13px] text-ink-2">{periodLabel(note.period)}</span>
        </div>
        <div className="flex items-center gap-2">
          {note.portfolio_ytd_pct != null && (
            <span className={`rounded-md border px-2 py-0.5 text-[11px] font-bold tabular-nums ${pctCls(note.portfolio_ytd_pct)}`}>
              Portfolio YTD {note.portfolio_ytd_pct > 0 ? '+' : ''}{note.portfolio_ytd_pct}%
            </span>
          )}
          <button
            type="button"
            onClick={async () => {
              if (
                !(await confirm({
                  title: 'Delete newsletter?',
                  message: `Delete the ${periodLabel(note.period)} newsletter? This can't be undone.`,
                  confirmLabel: 'Delete',
                  tone: 'danger',
                }))
              )
                return
              await deleteNewsletter(note.id).catch(() => {})
              onChanged()
            }}
            disabled={!canWrite}
            title={canWrite ? 'Delete this newsletter' : CANNOT_WRITE_HINT}
            className="cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-down disabled:cursor-not-allowed disabled:opacity-40"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="px-4 pb-3 pt-3">
        {note.title && (
          <p className="font-serif text-[17px] italic leading-snug text-ink">
            <span className="mr-1 text-[#a78bfa]">“</span>
            {note.title}
            <span className="ml-1 text-[#a78bfa]">”</span>
          </p>
        )}

        <ReadMoreButton
          open={open}
          onToggle={() => setOpen((v) => !v)}
          className="mt-3"
          label={`Read Full Letter${note.positions.length > 0 ? ` · ${note.positions.length} named calls` : ''}${note.watchlist.length > 0 ? ` · ${note.watchlist.length}-name Value Board` : ''}`}
          lessLabel="Close Letter"
        />
      </div>

      <Collapse open={open}>
        <div className="space-y-4 border-t border-[#a78bfa]/20 px-4 py-4">
          {note.positions.length > 0 && (
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Named calls this month
              </p>
              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {note.positions.map((p) => (
                  <PositionTile key={p.code} p={p} account={account} held={held} />
                ))}
              </div>
            </div>
          )}

          {/* The letter body can run 70+ paragraphs: a preview with a fade,
              the rest behind Read the Rest. */}
          <div className="relative">
            <div className={bodyAll ? '' : 'max-h-[34rem] overflow-hidden'}>{renderSummary(note.summary, account)}</div>
            {!bodyAll && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-page to-transparent" />
            )}
          </div>
          <ShowMoreButton extra={1} open={bodyAll} onToggle={() => setBodyAll((v) => !v)} label="Read the Rest of the Letter" lessLabel="Show Less of the Letter" />

          {groups.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-[#a78bfa]">
                <span className="h-3 w-1 rounded-full bg-[#a78bfa]/70" />
                Anti-Bubble Value Board
              </p>
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                {boardGroups.map(([group, rows]) => (
                  <div key={group || '_'} className="rounded-lg border border-hairline bg-page/30 p-2">
                    {group && (
                      <p className="mb-1 px-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        {group}
                      </p>
                    )}
                    <div className="space-y-0.5">
                      {rows.map((p) => (
                        <BoardRow key={p.code} p={p} account={account} held={held} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <ShowMoreButton
                extra={note.watchlist.length - BOARD_FIRST}
                open={boardAll}
                onToggle={() => setBoardAll((v) => !v)}
                noun="names"
                className="mt-2"
              />
            </div>
          )}
        </div>
</Collapse>
    </div>
  )
}

/** Monthly portfolio-letter sources (e.g. the course author's QMI Newsletter) — a
 *  thesis + named positions + a scored watchlist, at monthly cadence. The app
 *  has no email access; the assistant reads the PDF the user saves and posts
 *  the entry. Deliberately separate from Cross-source consensus above: a
 *  monthly thesis isn't the same signal as two fast sources agreeing within
 *  days, so this list is simply never one of Consensus's inputs. */
export function NewsletterInsight({ account, focus }: { account: Account; focus?: string }) {
  const [notes, setNotes] = useState<NewsletterNote[] | null>(null)
  const [held, setHeld] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    try {
      setNotes(await getNewsletters())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setNotes([])
    }
  }
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    getPositions(account)
      .then((ps) => setHeld(new Set(ps.filter((p) => p.qty).map((p) => symOf(p.code)))))
      .catch(() => {})
  }, [account])

  const loading = notes === null
  // The 3 latest issues; older months behind Show More.
  const more = useShowMore(notes ?? [], ISSUES_FIRST)

  return (
    <div className="space-y-4">
      {/* Desktop-only: instructions for prompting the assistant, which you
          can't act on from a phone. */}
      <div className="hidden flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-hairline bg-page/40 px-3 py-2 text-xs text-ink-2 sm:flex">
        <span>📨 To add the latest issue, save the PDF and ask me in chat:</span>
        <code className="rounded bg-surface px-1.5 py-0.5 font-semibold text-ink">
          summarize this month's Course Author newsletter — [path to the PDF]
        </code>
        <CopyPrompt text="summarize this month's Course Author newsletter" label="📋 Copy" />
        <InfoTip content="This source is monthly, not a short-term call — it's kept separate from Cross-source consensus above, which only looks at sources agreeing within days of each other." />
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {loading ? (
        <SkeletonBar className="h-40 w-full" />
      ) : notes.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface px-4 py-10 text-center text-sm text-ink-muted">
          No newsletters yet. Save the monthly PDF and ask me to summarize it — it'll appear here
          with the thesis, portfolio return, and named calls.
        </p>
      ) : (
        <div className="space-y-3">
          {more.shown.map((n, i) => (
            <NewsletterCard key={n.id} note={n} account={account} held={held} defaultOpen={i === 0} focused={focus === `n-${n.id}`} onChanged={load} />
          ))}
          <ShowMoreButton extra={more.extra} open={more.open} onToggle={more.toggle} noun="issues" />
        </div>
      )}
    </div>
  )
}
