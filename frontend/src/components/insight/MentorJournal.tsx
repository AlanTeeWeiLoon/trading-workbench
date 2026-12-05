import { useEffect, useState } from 'react'
import { checkTraderEarnings, getTraderJournal } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { useScrollLock } from '../../hooks/useScrollLock'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { Account, EarningsHabitSide, JournalEntry, JournalKind, TraderJournal } from '../../types'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { InfoTip } from '../ui/Tooltip'
import { STORY_EVENT } from './StoryLog'

/* Mentor's Journal: his posts that aren't a holdings screen — trade reviews,
 * monthly recaps, market views. The screenshot reader sorts every upload and
 * pulls the summary, his reasoning, the tickers, the result and the sectors
 * he likes from the caption (services/trader_journal.py). Two screenshots of
 * one post are one entry. Up top: the sectors he favours lately (they nudge
 * the blurred-pick decoder), his monthly return, and how holding through
 * earnings has gone for him, counted from his own trades. */

const KIND: Record<JournalKind, { label: string; cls: string }> = {
  trade_review: { label: 'Trade Review', cls: 'border-brand/40 bg-brand/10 text-brand' },
  monthly_recap: { label: 'Monthly Recap', cls: 'border-warn/40 bg-warn/10 text-warn' },
  market_view: { label: 'Market View', cls: 'border-up/40 bg-up/10 text-up' },
  other: { label: 'Post', cls: 'border-edge text-ink-2' },
}
const OUTCOME = {
  win: { label: 'Win', cls: 'text-up' },
  loss: { label: 'Loss', cls: 'text-down' },
  open: { label: 'Still Open', cls: 'text-ink-2' },
} as const

const longDate = (d: string | null) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date Unknown'
const month = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
const usd = (v: number) => `${v < 0 ? '−' : '+'}$${Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 0 })}`

function Shots({ images, onClose }: { images: string[]; onClose: () => void }) {
  useScrollLock(true)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="ui-fade fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-3" onClick={onClose}>
      <div role="dialog" aria-label="Post screenshots" className="ui-pop flex max-h-[92dvh] max-w-full gap-3 overflow-x-auto overscroll-contain" onClick={(e) => e.stopPropagation()}>
        {images.map((src) => (
          <img key={src} src={src} alt="post screenshot" className="max-h-[88dvh] w-auto shrink-0 rounded-lg border border-hairline object-contain" />
        ))}
      </div>
      <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 cursor-pointer text-[18px] text-white/80 hover:text-white">
        ✕
      </button>
    </div>
  )
}

function Entry({ e, account, onTrade, tradeLabel }: {
  e: JournalEntry
  account: Account
  onTrade?: (id: number) => void
  tradeLabel?: (id: number) => string
}) {
  const [open, setOpen] = useState(false)
  const [shots, setShots] = useState(false)
  const [more, setMore] = useState(false)
  const k = KIND[e.kind] ?? KIND.other
  return (
    <article className="ui-rise rounded-lg border border-hairline bg-page/30 p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${k.cls}`}>{k.label}</span>
        <span className={`text-[12px] ${e.date_unknown ? 'text-warn' : 'text-ink-2'}`}
          title={e.date_unknown ? 'No screenshot of this post showed when it was posted' : undefined}>
          {longDate(e.date)}
        </span>
        {e.outcome && e.kind === 'trade_review' && <span className={`text-[12px] font-semibold ${OUTCOME[e.outcome].cls}`}>{OUTCOME[e.outcome].label}</span>}
        {e.pnl_usd != null && <span className={`text-[12px] font-semibold tabular-nums ${e.pnl_usd >= 0 ? 'text-up' : 'text-down'}`}>{usd(e.pnl_usd)}</span>}
        {e.tickers.length > 0 && (
          <span className="flex flex-wrap gap-1.5">
            {e.tickers.map((t) => (
              <TickerLink key={t} code={`US.${t}`} account={account} className="text-[12px] font-semibold">
                {t}
              </TickerLink>
            ))}
          </span>
        )}
        {e.images.length > 0 && (
          <button type="button" onClick={() => setShots(true)} className="ml-auto cursor-pointer text-[11.5px] text-ink-muted hover:text-brand">
            {e.images.length} Screenshot{e.images.length > 1 ? 's' : ''}
          </button>
        )}
      </div>

      {e.summary && <p className="mt-2 text-[13px] text-ink read-body">{e.summary}</p>}

      {e.kind === 'monthly_recap' && (e.ytd_return_pct != null || e.pnl_text) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {e.month && <Stat label="Month" value={month(e.month)} />}
          {e.ytd_return_pct != null && <Stat label="Return This Year" value={`${e.ytd_return_pct > 0 ? '+' : ''}${e.ytd_return_pct}%`} tone={e.ytd_return_pct >= 0 ? 'up' : 'down'} />}
          {e.pnl_text && <Stat label="Profit" value={e.pnl_text} />}
        </div>
      )}

      {(e.sectors_bullish.length > 0 || e.sectors_bearish.length > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px]">
          {e.sectors_bullish.map((s) => (
            <span key={s} className="rounded-full border border-up/40 bg-up/10 px-2 py-0.5 font-semibold text-up">▲ {s}</span>
          ))}
          {e.sectors_bearish.map((s) => (
            <span key={s} className="rounded-full border border-down/40 bg-down/10 px-2 py-0.5 font-semibold text-down">▼ {s}</span>
          ))}
        </div>
      )}

      {e.lesson && (
        <div className="mt-2 rounded-md border-l-2 border-brand/60 bg-surface/60 px-3 py-2">
          <p className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">His Reasoning</p>
          {/* folded to a few lines on a phone; a wide screen shows it all */}
          <p className={`text-[12.5px] text-ink-2 read-body ${more ? '' : 'line-clamp-4 md:line-clamp-none'}`}>{e.lesson}</p>
          {e.lesson.length > 220 && (
            <button type="button" onClick={() => setMore(!more)} className="mt-0.5 cursor-pointer text-[11.5px] font-semibold text-brand md:hidden">
              {more ? 'Show Less' : 'Read More'}
            </button>
          )}
        </div>
      )}

      {e.watch.length > 0 && (
        <div className="mt-2">
          <p className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">He's Watching</p>
          <ul className="space-y-0.5 text-[12px] text-ink-2">
            {e.watch.map((w) => (
              <li key={w}>• {w}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
        {onTrade && e.trade_ids.length > 0 && (
          <span className="text-ink-muted">
            Trade Log:{' '}
            {e.trade_ids.map((id, i) => (
              <button key={id} type="button" onClick={() => onTrade(id)} title="Open this trade in the Trade Log"
                className="cursor-pointer font-semibold text-brand hover:underline">
                {i > 0 ? ', ' : ''}{tradeLabel?.(id) ?? `#${id}`}
              </button>
            ))}
          </span>
        )}
        {e.caption && (
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="cursor-pointer text-ink-muted hover:text-brand">
            {open ? 'Hide His Caption' : 'His Caption (Original)'}
          </button>
        )}
      </div>
      {open && e.caption && <p className="mt-1.5 whitespace-pre-line text-[12px] text-ink-2">{e.caption}</p>}
      {shots && <Shots images={e.images} onClose={() => setShots(false)} />}
    </article>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'up' | 'down' }) {
  return (
    <div className="rounded-md border border-hairline bg-surface/60 px-2.5 py-1">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
      <p className={`text-[13px] font-semibold tabular-nums ${tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : 'text-ink'}`}>{value}</p>
    </div>
  )
}

function HabitSide({ title, s }: { title: string; s: EarningsHabitSide }) {
  return (
    <div className="min-w-0 flex-1 rounded-md border border-hairline bg-surface/60 px-3 py-2"
      title={s.trades.map((t) => `${t.code.split('.').pop()}: ${t.status}${t.result_pct != null ? ` ${t.result_pct > 0 ? '+' : ''}${t.result_pct}%` : ''}`).join('\n') || undefined}>
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{title}</p>
      <p className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">
        {s.win_rate != null ? `${s.win_rate}%` : '—'} <span className="text-[11.5px] font-normal text-ink-muted">win rate</span>
      </p>
      <p className="text-[11.5px] tabular-nums text-ink-2">
        {s.wins} won · {s.losses} lost{s.avg_pct != null ? ` · avg ${s.avg_pct > 0 ? '+' : ''}${s.avg_pct}%` : ''}
      </p>
    </div>
  )
}

function EarningsHabit({ trader, j, onChecked }: { trader: string; j: TraderJournal; onChecked: (j: TraderJournal) => void }) {
  const canWrite = useCanWrite()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      onChecked(await checkTraderEarnings(trader))
    } catch (e) {
      pushToast(`Couldn't check earnings: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const h = j.earnings
  return (
    <div className="rounded-lg border border-hairline bg-page/30 p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
          Holding Through Earnings
          <InfoTip content={[
            'Holding Through Earnings: he says keeping a stock through its report works for him more often than not.',
            'How It’s Counted: his closed trades, split by whether an earnings report fell between his entry and his exit. Report dates come from moomoo.',
            'Hover a box to see the trades in it.',
          ].join('\n')} />
        </p>
        <button type="button" disabled={!canWrite || busy} onClick={() => void run()}
          title={canWrite ? 'Fetch the report dates of every stock he traded from moomoo (about 4 s a stock)' : CANNOT_WRITE_HINT}
          className="ml-auto cursor-pointer rounded-md border border-hairline px-2.5 py-1 text-[11.5px] font-semibold text-ink-2 hover:border-brand hover:text-brand disabled:opacity-40">
          {busy ? 'Checking…' : h ? 'Re-Check' : 'Check Earnings'}
        </button>
      </div>
      {h ? (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            <HabitSide title="Held Through A Report" s={h.held} />
            <HabitSide title="No Report In The Hold" s={h.avoided} />
          </div>
          <p className="mt-1.5 text-[11px] text-ink-muted">
            {h.held.n < 10 ? `Only ${h.held.n} trades held through a report, so treat the gap as a hint, not proof. ` : ''}
            {h.open_through.length > 0 && `Open now through a report: ${h.open_through.map((t) => t.code.split('.').pop()).join(', ')}. `}
            {h.unchecked > 0 && `${h.unchecked} trades without report dates left out.`}
          </p>
        </>
      ) : (
        <p className="mt-1.5 text-[12px] text-ink-muted">Not checked yet. It reads each stock’s report dates from moomoo.</p>
      )}
    </div>
  )
}

/** His Journal, newest first. `onTrade` scrolls the Trade Log to a linked trade. */
export function MentorJournal({ trader, account, onTrade, tradeLabel }: {
  trader: string
  account: Account
  onTrade?: (id: number) => void
  /** a trade's name in the links, e.g. "NOW (Oct 8)" */
  tradeLabel?: (id: number) => string
}) {
  const jr = usePolling<TraderJournal>(() => getTraderJournal(trader), 600_000, [trader])
  const [checked, setChecked] = useState<TraderJournal | null>(null)
  const [all, setAll] = useState(false)
  const { refresh } = jr
  useEffect(() => {
    const on = () => void refresh()
    window.addEventListener(STORY_EVENT, on)
    return () => window.removeEventListener(STORY_EVENT, on)
  }, [refresh])
  const j = checked ?? jr.data
  const shown = all ? j?.entries ?? [] : (j?.entries ?? []).slice(0, 2)
  return (
    <section className="rounded-xl border border-hairline bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          Mentor’s Journal
          {(j?.entries.length ?? 0) > 0 && (<InfoTip content={[
            'Mentor’s Journal: his posts that aren’t a holdings screen.',
            'Trade Review: looking back on one trade, win or loss.',
            'Monthly Recap: his month, his return, the sectors he likes.',
            'Market View: his read of the market.',
            'Upload a post through Story Update above. Two screenshots of one post become one entry.',
          ].join('\n')} />)}
        </h3>
        {j && j.hot.sectors.length > 0 && (
          <span className="flex flex-wrap items-center gap-1.5 text-[11.5px]"
            title={`Sectors his posts of the last ${j.hot.days} days call strong. The blurred-pick decoder gives candidates in them a small boost.`}>
            <span className="text-ink-muted">His Sectors Lately:</span>
            {j.hot.sectors.map((s) => (
              <span key={s.sector} className="rounded-full border border-up/40 bg-up/10 px-2 py-0.5 font-semibold text-up">
                {s.sector} <span className="font-normal text-ink-muted">since {new Date(`${s.since}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
              </span>
            ))}
          </span>
        )}
        {j && j.recaps.length > 0 && (
          <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] sm:ml-auto">
            <span className="text-ink-muted">Return This Year:</span>
            {j.recaps.map((r) => (
              <span key={r.id} className="rounded-full border border-hairline px-2 py-0.5 tabular-nums">
                <span className="text-ink-muted">{month(r.month)}</span>{' '}
                <span className={`font-semibold ${(r.ytd_return_pct ?? 0) >= 0 ? 'text-up' : 'text-down'}`}>
                  {r.ytd_return_pct != null ? `${r.ytd_return_pct > 0 ? '+' : ''}${r.ytd_return_pct}%` : '—'}
                </span>
              </span>
            ))}
          </span>
        )}
      </div>

      {jr.error && !j && <ErrorNote onRetry={refresh}>{jr.error}</ErrorNote>}
      {!j && !jr.error && <SkeletonBar className="h-32 w-full rounded-lg" />}
      {j && (
        <div className="@container/jj">
        <div className="grid gap-3 @4xl/jj:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-2.5">
            {j.entries.length === 0 && (
              <p className="text-[12.5px] text-ink-muted">No posts yet. Upload a trade review or monthly recap through Story Update above.</p>
            )}
            {shown.map((e) => (
              <Entry key={e.id} e={e} account={account} onTrade={onTrade} tradeLabel={tradeLabel} />
            ))}
            {j.entries.length > 2 && (
              <button type="button" onClick={() => setAll(!all)} className="cursor-pointer text-[12px] font-semibold text-brand hover:underline">
                {all ? 'Show Fewer' : `Show All ${j.entries.length} Posts`}
              </button>
            )}
          </div>
          <div className="min-w-0">
            <EarningsHabit trader={trader} j={j} onChecked={setChecked} />
          </div>
        </div>
        </div>
      )}
    </section>
  )
}
