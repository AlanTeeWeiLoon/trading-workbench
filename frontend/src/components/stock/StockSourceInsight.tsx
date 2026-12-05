import { LevelActions } from '../insight/LevelActions'
import { useMemo, useState } from 'react'
import { getSourceCalls } from '../../api/client'
import { insightHref, type InsightTab } from '../../hooks/useHashRoute'
import { usePolling } from '../../hooks/usePolling'
import { usePersistentState } from '../../hooks/usePersistentState'
import type { SourceCall, SourceCallHorizon } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { StockValuationChip } from '../valuation/ValuationChip'
import { ShowMoreButton } from '../ui/ShowMore'

/** Short channel names (mirrors the Source Accuracy page). */
const SHORT: Record<string, string> = {
  'Nova Markets': 'Nova',
  'Ridge Markets': 'Ridge',
  'Atlas Markets': 'Atlas',
  'Meridian': 'Meridian',
  'Sunrise Finance': 'Sunrise',
  'Harbor Stocks': 'Harbor',
  'Lumen Money': 'Lumen',
  'Talk Invest': 'Talk',
  'Cafe Stocks': 'Cafe',
}
const short = (s: string) => SHORT[s] ?? s

const STANCE: Record<string, { label: string; dot: string; cls: string }> = {
  bullish: { label: '看多 Bullish', dot: '#0ca30c', cls: 'border-up/50 bg-up/10 text-up' },
  bearish: { label: '看空 Bearish', dot: '#d03b3b', cls: 'border-down/50 bg-down/10 text-down' },
  neutral: { label: '中性 Neutral', dot: '#898781', cls: 'border-edge text-ink-2' },
  watch: { label: '观望 Watch', dot: '#fab219', cls: 'border-warn/50 bg-warn/10 text-warn' },
}

const OUTCOME: Record<string, { label: string; cls: string }> = {
  hit: { label: '✓', cls: 'border-up/50 bg-up/10 text-up' },
  miss: { label: '✕', cls: 'border-down/50 bg-down/10 text-down' },
  flat: { label: '~', cls: 'border-edge text-ink-muted' },
  pending: { label: '⏳', cls: 'border-hairline text-ink-muted' },
}

const signed = (v: number | null | undefined) =>
  v == null ? '' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`

/** The per-horizon "how it went" chips for one call. */
function OutcomeChips({ horizons }: { horizons: SourceCallHorizon[] }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {horizons.map((h) => {
        const o = OUTCOME[h.outcome] ?? OUTCOME.pending
        return (
          <span
            key={h.horizon}
            title={
              h.outcome === 'pending'
                ? `${h.horizon}d — not resolved yet`
                : `${h.horizon}d — ${h.outcome}${h.move_pct != null ? ` (${signed(h.move_pct)})` : ''}`
            }
            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${o.cls}`}
          >
            {h.horizon}d {o.label}
          </span>
        )
      })}
    </span>
  )
}

/** Which Insight tab a source's call lives on: Meridian, TrendFeed and Mentor have
 *  their own tabs; every YouTube channel shares the YouTube (nova) tab. */
function tabFor(source: string): InsightTab {
  if (source === 'Meridian') return 'mer'
  if (source === 'TrendFeed') return 'trendfeed'
  if (source === 'Mentor Academy') return 'mentor'
  return 'nova'
}

/** One source's take on this stock: its latest call up top (stance + reasoning +
 *  how it went), with any earlier calls foldable below. */
function SourceCard({ calls, code }: { calls: SourceCall[]; code: string }) {
  // Remembered for the tab session, per stock + source, so coming back to the
  // stock page (scroll restored) finds the earlier calls still unfolded.
  const [openMap, setOpenMap] = usePersistentState<Record<string, boolean>>('stock.sources.earlier', {})
  const openKey = `${code}|${calls[0]?.source ?? ''}`
  const open = !!openMap[openKey]
  const setOpen = (f: (v: boolean) => boolean) => setOpenMap((m) => ({ ...m, [openKey]: f(!!m[openKey]) }))
  const latest = calls[0]
  const earlier = calls.slice(1)
  const st = STANCE[latest.stance] ?? STANCE.neutral
  const tab = tabFor(latest.source)
  return (
    <a
      href={insightHref(tab, latest.video_id)}
      title={`Read ${short(latest.source)}'s ${latest.call_date} summary`}
      style={{ borderLeftColor: st.dot }}
      className="ui-lift block rounded-lg border border-hairline border-l-[3px] bg-surface p-3 hover:border-edge"
    >
      {/* Line 1 — who + stance, with the date pushed right. */}
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-semibold text-ink">{short(latest.source)}</span>
        <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${st.cls}`}>
          {st.label}
        </span>
        <span className="ml-auto text-[11px] tabular-nums text-ink-muted">{latest.call_date} ›</span>
      </div>

      {/* Line 2 — the key point they made. */}
      {latest.note ? (
        <p className="mt-1.5 text-[13px] read-body">{latest.note}</p>
      ) : (
        <p className="mt-1.5 text-[12px] italic text-ink-muted">No reason given.</p>
      )}

      {/* The levels they named: tap one for an alert or a line on the chart. */}
      {latest.levels && (
        <div className="mt-2">
          <LevelActions code={latest.code} plan={latest.levels} source={short(latest.source)} date={latest.call_date} />
        </div>
      )}

      {/* Line 3 — how it went + where it was called from, one muted meta row. */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
        {!latest.skip_reason && <OutcomeChips horizons={latest.horizons} />}
        {latest.entry_price != null && (
          <span className="tabular-nums">
            from ${latest.entry_price.toFixed(2)}
            {latest.entry_date ? ` · ${latest.entry_date}` : ''}
          </span>
        )}
        {earlier.length > 0 && (
          <button
            type="button"
            onClick={(e) => {
              // Stay on the stock page — this only toggles the history, it isn't
              // the card's navigate-to-Insight action.
              e.preventDefault()
              setOpen((v) => !v)
            }}
            className="ml-auto cursor-pointer font-semibold text-ink-muted hover:text-ink-2"
          >
            {open ? '− hide' : `+${earlier.length} earlier`}
          </button>
        )}
      </div>

      {open && earlier.length > 0 && (
        <ul className="mt-2 space-y-1.5 border-t border-hairline/60 pt-2">
          {earlier.map((c) => {
            const s = STANCE[c.stance] ?? STANCE.neutral
            return (
              <li key={c.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12px]">
                <span className="tabular-nums text-ink-muted">{c.call_date}</span>
                <span className="shrink-0 font-semibold" style={{ color: s.dot }}>
                  {s.label.split(' ')[0]}
                </span>
                <span className="min-w-0 flex-1 text-ink-2">{c.note || '—'}</span>
                {!c.skip_reason && <OutcomeChips horizons={c.horizons} />}
              </li>
            )
          })}
        </ul>
      )}
    </a>
  )
}

const SHOW_FIRST = 4

/** "What the Sources Say" — every Insight source that has called this stock,
 *  its stance (bullish / bearish), reasoning, and how the call went. Reads the
 *  never-pruned source_calls ledger, so the record persists after the digests
 *  age out. */
export function StockSourceInsight({ code }: { code: string }) {
  const calls = usePolling(() => getSourceCalls({ code }), 300_000, [code])

  const bySource = useMemo(() => {
    const m = new Map<string, SourceCall[]>()
    for (const c of calls.data ?? []) {
      const arr = m.get(c.source)
      if (arr) arr.push(c)
      else m.set(c.source, [c])
    }
    for (const arr of m.values()) arr.sort((a, b) => b.call_date.localeCompare(a.call_date))
    // Sources ordered by their most-recent mention.
    return [...m.values()].sort((a, b) => b[0].call_date.localeCompare(a[0].call_date))
  }, [calls.data])

  // Collapsed to the 4 most recent sources (2 on a phone); the rest behind Show More.
  const [first] = useState(() => (window.matchMedia('(max-width: 639px)').matches ? 2 : SHOW_FIRST))
  // Show More is remembered per stock for the tab session: back to the stock
  // page = the list still expanded (it used to snap back to the first few).
  const [allMap, setAllMap] = usePersistentState<Record<string, boolean>>('stock.sources.showAll', {})
  const showAll = !!allMap[code]
  const setShowAll = (f: boolean | ((v: boolean) => boolean)) =>
    setAllMap((m) => ({ ...m, [code]: typeof f === 'function' ? f(!!m[code]) : f }))
  const shown = showAll ? bySource : bySource.slice(0, first)
  const extra = bySource.length - first

  const loading = calls.data === null && !calls.error
  const totalCalls = bySource.reduce((n, arr) => n + arr.length, 0)
  return (
    <section className="space-y-3">
      {/* Header + the source/call count beside the title. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {/* same title style as the stock page's other panels (its group colour) */}
        <h3 data-toc="" className="flex items-center gap-2 text-[13.5px] font-semibold text-ink-2" style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}>
          <span className="h-3.5 w-1 shrink-0 rounded-full" style={{ background: 'var(--grp, #c084d8)' }} />
          What the Sources Say
        </h3>
        {!loading && bySource.length > 0 && (
          <span className="flex items-center gap-1.5 text-[11px] text-ink-muted">
            {bySource.length} {bySource.length === 1 ? 'source' : 'sources'} · {totalCalls} call
            {totalCalls === 1 ? '' : 's'}
            <InfoTip content="Every Insight source (Nova / Ridge / Atlas / Sunrise / Harbor / Lumen / Talk / Cafe / Meridian) that named this stock bullish or bearish, with the reason they gave and how the call went (✓ hit / ✕ miss / ~ flat / ⏳ pending, at 5 / 10 / 21 trading days). Kept permanently — it outlives the video summaries." />
          </span>
        )}
        {/* the calls read beside the stock's valuation (S&P 500 names only) */}
        {!loading && bySource.length > 0 && (
          <span className="ml-auto">
            <StockValuationChip code={code} size="sm" />
          </span>
        )}
      </div>

      {loading ? (
        <SkeletonBar className="h-28 w-full" />
      ) : bySource.length === 0 ? (
        <div className="rounded-xl border border-dashed border-hairline bg-surface/40 px-4 py-6 text-center text-sm text-ink-muted">
          No Insight source has called this stock yet. When one of the followed channels names it
          bullish or bearish, their take shows up here — and is scored on the{' '}
          <a href="#/accuracy" className="text-ink-2 underline decoration-edge hover:text-ink">
            Source Accuracy
          </a>{' '}
          page.
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map((arr) => (
            <SourceCard key={arr[0].source} calls={arr} code={code} />
          ))}
          {extra > 0 && (
            <ShowMoreButton
              extra={extra}
              open={showAll}
              onToggle={() => setShowAll((v) => !v)}
              noun="sources"
              detail={bySource.slice(first).map((a) => short(a[0].source)).join(', ')}
            />
          )}
        </div>
      )}
    </section>
  )
}
