import { LevelActions } from './LevelActions'
import { planTicket } from '../../lib/planTicket'
import type { TicketRequest } from '../../lib/orderTicket'
import { shortSource } from '../../lib/planLevels'
import { useEffect, useMemo, useState } from 'react'
import { deleteVideoNote, getPositions, getVideoNotes } from '../../api/client'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { useCardOpen } from '../../hooks/useCardOpen'
import { displayCode } from '../../lib/format'
import type { Account, SourceScoreboard, VideoNote, VideoPlan } from '../../types'
import { SourceRecord } from './SourceRecord'
import { StockChartModal, type StockChartTarget } from '../charts/StockChartModal'
import { useConfirm } from '../ui/ConfirmDialog'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { CopyPrompt, renderSummary } from './summaryRender'
import { ShowMoreButton, useShowMore } from '../ui/ShowMore'
import { Collapse, ExpandIcon } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'

const DAYS_FIRST = 7

const CHANNEL = 'Meridian'
const ACCENT = '#22b8cf' // cyan — reserved for this source, distinct from the
// violet used by "levels to watch" / newsletter and the down-red YouTube badge.

const symOf = (t: string) => (t.split('.').pop() ?? t).toUpperCase()
const withMkt = (code: string) => (code.includes('.') ? code : `US.${symOf(code)}`)

const STANCE: Record<string, { label: string; cls: string; dot: string }> = {
  bullish: { label: '看多', cls: 'border-up/50 bg-up/10 text-up', dot: 'bg-up' },
  bearish: { label: '看空', cls: 'border-down/50 bg-down/10 text-down', dot: 'bg-down' },
  neutral: { label: '中性', cls: 'border-edge text-ink-2', dot: 'bg-ink-muted' },
  watch: { label: '观望', cls: 'border-warn/50 bg-warn/10 text-warn', dot: 'bg-warn' },
}

/** Relative day label — "Today" / "Yesterday" / "N days ago" reads faster than
 *  a bare date on a feed that's meant to be checked once a day. */
function relativeDay(published: string | null): string {
  if (!published) return ''
  const d = new Date(`${published}T12:00:00`)
  if (isNaN(d.getTime())) return published
  const days = Math.round((Date.now() - d.getTime()) / 86_400_000)
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  return `${days}天前`
}

/** One named call — compact pill with stance colour + the level(s) named, if
 *  any. Expands to the full rationale only when the day card is open. */
function TickerPill({
  plan,
  account,
  held,
  onChart,
}: {
  plan: VideoPlan
  account: Account
  held: Set<string>
  onChart: (code: string, trade?: TicketRequest | null) => void
}) {
  const sym = symOf(plan.code)
  const st = STANCE[plan.stance] ?? STANCE.watch
  const levels = [plan.entry, plan.support, plan.resistance, plan.stop].filter(Boolean)
  return (
    <div className={`flex flex-col gap-1 rounded-lg border px-2 py-1.5 ${st.cls}`}>
      <div className="flex items-center gap-1.5">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${st.dot}`} />
        <TickerLink
          code={withMkt(plan.code)}
          account={account}
          className="text-[12.5px] font-bold"
        >
          {displayCode(plan.code)}
        </TickerLink>
        {held.has(sym) && <span title="Held in this account" className="text-[10px] text-brand">★</span>}
        <span className="text-[10px] font-semibold opacity-80">{st.label}</span>
        <button
          type="button"
          onClick={() => onChart(withMkt(plan.code), planTicket(plan, 'Meridian'))}
          title="Chart"
          className="ml-auto cursor-pointer text-[11px] leading-none opacity-60 hover:opacity-100"
        >
          📈
        </button>
      </div>
      {levels.length > 0 && (
        <p className="text-[10.5px] tabular-nums opacity-80">{levels.join(' · ')}</p>
      )}
      {plan.note && <p className="text-[12px] leading-snug text-ink-2">{plan.note}</p>}
      <LevelActions code={withMkt(plan.code)} plan={plan} source={shortSource('Meridian')} />
    </div>
  )
}

function DayBrief({
  note,
  account,
  held,
  defaultOpen = false,
  focusVideo,
  onChart,
  onChanged,
}: {
  note: VideoNote
  account: Account
  held: Set<string>
  defaultOpen?: boolean
  focusVideo?: string
  onChart: (code: string, trade?: TicketRequest | null) => void
  onChanged: () => void
}) {
  const [open, setOpen] = useCardOpen(`insight.video.open.${note.id}`, defaultOpen)
  // Deep-linked target → make sure its summary is expanded.
  useEffect(() => {
    if (focusVideo && note.video_id === focusVideo) setOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusVideo, note.video_id])
  const confirm = useConfirm()
  const canWrite = useCanWrite()
  const owned = note.tickers.filter((t) => held.has(symOf(t)))

  return (
    <div className="relative flex gap-3 pb-4 last:pb-0">
      {/* Timeline spine */}
      <div className="flex w-9 shrink-0 flex-col items-center">
        <span
          className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full ring-4"
          style={{ backgroundColor: ACCENT, ['--tw-ring-color' as string]: `${ACCENT}22` }}
        />
        <span className="mt-1 w-px flex-1 bg-hairline" />
      </div>

      <div
        id={`iv-${note.video_id}`}
        className="min-w-0 flex-1 scroll-mt-4 overflow-hidden rounded-xl border border-hairline bg-surface transition-shadow"
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="group flex w-full flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 text-left"
        >
          <span
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums"
            style={{ color: ACCENT, backgroundColor: `${ACCENT}1a` }}
          >
            {relativeDay(note.published)}
          </span>
          <span className="text-xs text-ink-muted">{note.published}</span>
          {owned.length > 0 && (
            <span className="rounded-full border border-warn/50 bg-warn/10 px-2 py-px text-[11px] font-bold uppercase text-warn">
              ★ {owned.map(symOf).join(', ')}
            </span>
          )}
          {!note.summary && (
            <span className="rounded-full border border-up/50 bg-up/10 px-1.5 py-px text-[10px] font-bold uppercase text-up">
              🆕 New
            </span>
          )}
          <ExpandIcon open={open} size="sm" className="ml-auto" />
          <p className="w-full text-sm font-semibold leading-snug text-ink">{note.title}</p>
        </button>

        {!open && note.plans.length > 0 && (
          <div className="flex flex-wrap gap-1 px-4 pb-3">
            {note.plans.map((p) => (
              <span
                key={p.code}
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${
                  (STANCE[p.stance] ?? STANCE.watch).cls
                }`}
              >
                {displayCode(p.code)}
              </span>
            ))}
          </div>
        )}

        <Collapse open={open}>
          <div className="space-y-4 border-t border-hairline px-4 py-4">
            {note.summary ? (
              renderSummary(note.summary, account)
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-ink-muted">
                  No summary yet — ask me to summarize this video and I'll write the key points here.
                </p>
                <CopyPrompt text={`summarize the ${note.published ?? 'latest'} Meridian video`} />
              </div>
            )}

            {note.plans.length > 0 && (
              <div>
                <p
                  className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider"
                  style={{ color: ACCENT }}
                >
                  <span className="h-3 w-1 rounded-full" style={{ backgroundColor: `${ACCENT}b3` }} />
                  今日盯盘 · Tickers in focus
                </p>
                <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {note.plans.map((p) => (
                    <TickerPill key={p.code} plan={p} account={account} held={held} onChart={onChart} />
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-hairline pt-2">
              <GoLink href={note.url} external>
                在美投打开原视频
              </GoLink>
              <button
                type="button"
                onClick={async () => {
                  if (
                    !(await confirm({
                      title: '删除总结？',
                      message: `删除 ${note.published ?? ''} Meridian的这条总结？此操作无法撤销。`,
                      confirmLabel: '删除',
                      cancelLabel: '取消',
                      tone: 'danger',
                    }))
                  )
                    return
                  await deleteVideoNote(note.id).catch(() => {})
                  onChanged()
                }}
                disabled={!canWrite}
                title={canWrite ? 'Delete this day' : CANNOT_WRITE_HINT}
                className="cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-down disabled:cursor-not-allowed disabled:opacity-40"
              >
                ✕
              </button>
            </div>
          </div>
</Collapse>
      </div>
    </div>
  )
}

/** Meridian's daily market-wrap videos — a fourth Insight source, distinct from
 *  the Nova/Ridge YouTube tab (those are on-demand technical calls; this is a
 *  same-day news recap, every trading day, hosted on jdbinvesting.com rather
 *  than YouTube). Rendered as a day-by-day timeline rather than a card feed so
 *  the daily cadence itself is visible at a glance. The assistant reads the
 *  page's transcript with its own tooling (no YouTube captions here) and
 *  writes the summary — same division of labour as every other Insight source. */
export function MeridianInvestingInsight({
  account,
  board,
  focusVideo,
}: {
  account: Account
  /** Measured record per source, fetched once by InsightPage. */
  board?: SourceScoreboard | null
  /** Deep-linked from a stock page: expand (and the page scrolls to) this one. */
  focusVideo?: string
}) {
  const [notes, setNotes] = useState<VideoNote[] | null>(null)
  const [held, setHeld] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [chart, setChart] = useState<StockChartTarget | null>(null)

  const load = async () => {
    try {
      setNotes(await getVideoNotes())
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

  const shown = useMemo(() => (notes ?? []).filter((n) => n.channel === CHANNEL), [notes])
  // The last 7 days; older briefings behind Show More (a deep link to an older
  // day opens the full list).
  const more = useShowMore(shown, DAYS_FIRST)
  const focusIdx = focusVideo ? shown.findIndex((n) => n.video_id === focusVideo) : -1
  const visible = focusIdx >= DAYS_FIRST ? shown : more.shown
  const loading = notes === null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-hairline bg-page/40 px-3 py-2 text-xs text-ink-2">
        {/* Prompt chrome is desktop-only; the measured record below stays. */}
        <span className="hidden sm:inline">📺 To add or refresh, ask me in chat:</span>
        <code className="hidden rounded bg-surface px-1.5 py-0.5 font-semibold text-ink sm:inline">
          summarize the latest Meridian video
        </code>
        <CopyPrompt text="summarize the latest Meridian video" label="📋 Copy" />
        <GoLink href="https://www.jdbinvesting.com/service/video-list/news/daNew-MTOPIC" external className="hidden sm:inline-flex">
          Open the Channel
        </GoLink>
        {/* Meridian's measured record, beside its briefings. */}
        <span className="ml-auto">
          <SourceRecord board={board ?? null} source={CHANNEL} />
        </span>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {loading ? (
        <SkeletonBar className="h-40 w-full" />
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface px-4 py-10 text-center text-sm text-ink-muted">
          No daily briefings yet. Ask me to "summarize the latest Meridian video" and it'll appear here,
          one day at a time.
        </p>
      ) : (
        <div className="flex flex-col">
          {visible.map((n, i) => (
            <DayBrief
              key={n.id}
              note={n}
              account={account}
              held={held}
              defaultOpen={i === 0}
              focusVideo={focusVideo}
              onChart={(code, trade) => setChart({ code, trade })}
              onChanged={load}
            />
          ))}
          {(visible !== shown || more.open) && (
            <ShowMoreButton extra={more.extra} open={more.open} onToggle={more.toggle} noun="days" className="mt-2" />
          )}
        </div>
      )}

      <StockChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}
