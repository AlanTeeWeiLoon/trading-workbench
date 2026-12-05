// Measured backtest win rate for ONE stock — the UNBIASED stats recorded on
// every run (not the curated saved library). Organised as a two-level tree so it
// stays compact even with many buckets:
//   Strategy (collapsible, clearable)
//     └ Timeframe row — Long & Short win rate side by side (clearable)
//         └ (drill-down) the individual setups for that timeframe
import { useState } from 'react'
import { getBacktestStatsByStock, resetBacktestStats } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { useHints } from '../../lib/hints'
import { displayCode } from '../../lib/format'
import type { BacktestStatByStock, BacktestStatSetup } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { SkeletonBar } from '../ui/Skeleton'
import { useSortBy } from '../../hooks/useSortBy'
import { strategyLabel } from '../../lib/trackable'
import { SortTh } from '../ui/SortTh'
import { Collapse, ExpandIcon } from '../ui/Disclosure'

/** Display name, shared with every page (lib/trackable). */
const strategyName = (id: string) => strategyLabel(id) ?? id
const TF_LABEL: Record<string, string> = {
  '15m': '15-min',
  '30m': '30-min',
  '60m': '1-hour',
  DAY: 'Daily',
  WEEK: 'Weekly',
}
const TF_ORDER = ['DAY', 'WEEK', '60m', '30m', '15m']

const pct = (wr: number | null) => (wr == null ? '—' : `${(wr * 100).toFixed(0)}%`)
const nTrades = (n: number) => `${n} trade${n === 1 ? '' : 's'}`
function wrTone(wr: number | null): string {
  if (wr == null) return 'text-ink-muted'
  const p = wr * 100
  return p >= 55 ? 'text-up' : p >= 45 ? 'text-warn' : 'text-down'
}
function wrHex(wr: number | null): string {
  if (wr == null) return '#6b7280'
  const p = wr * 100
  return p >= 55 ? '#16a34a' : p >= 45 ? '#ca8a04' : '#dc2626'
}

// ---- date-span helpers -------------------------------------------------------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 'YYYY-MM-DD' → 'Mon YYYY'. */
function mon(d: string): string {
  const [y, m] = d.split('-')
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`
}
/** A traded-period label from first/last entry dates, or null when unknown. */
function fmtSpan(first: string | null | undefined, last: string | null | undefined): string | null {
  if (!first || !last) return null
  return first.slice(0, 7) === last.slice(0, 7) ? mon(first) : `${mon(first)} → ${mon(last)}`
}
/** Combined span across several buckets (e.g. Long + Short of a timeframe). */
function spanOf(cells: (Cell | undefined)[]): string | null {
  const fs = cells.flatMap((c) => (c?.first_entry ? [c.first_entry] : []))
  const ls = cells.flatMap((c) => (c?.last_entry ? [c.last_entry] : []))
  if (!fs.length || !ls.length) return null
  return fmtSpan(fs.reduce((a, b) => (a < b ? a : b)), ls.reduce((a, b) => (a > b ? a : b)))
}

// What the compact setup-label tokens mean — shown once as a legend so "BE",
// "ctx" etc. aren't cryptic. Only the common ones; the rarer stop/filter tokens
// are self-descriptive enough.
const LABEL_LEGEND: [string, string][] = [
  ['2R scale 50%', 'target 2R, take half off there'],
  ['BE', 'stop to breakeven once +1R'],
  ['trail ATR×1.6', 'ATR trailing stop'],
  ['E18 / E50 …', 'the EMA price bounced off'],
  ['ctx', 'trend-context filter required'],
]

function LabelLegend() {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 rounded-lg border border-hairline bg-page/30 px-3 py-2 text-[10.5px] text-ink-muted">
      <span className="font-semibold uppercase tracking-wider text-ink-2">Setup labels</span>
      {LABEL_LEGEND.map(([term, mean]) => (
        <span key={term}>
          <span className="font-semibold text-ink-2">{term}</span> {mean}
        </span>
      ))}
    </div>
  )
}

// ---- data shaping ------------------------------------------------------------
type Cell = BacktestStatByStock // one (strategy, direction, timeframe) bucket
type TfBucket = { tf: string; long?: Cell; short?: Cell }
type StratBucket = { strategy_id: string; tfs: TfBucket[]; bestWr: number | null; trades: number }

function build(groups: BacktestStatByStock[]): StratBucket[] {
  const byStrat = new Map<string, Map<string, TfBucket>>()
  for (const g of groups) {
    let tfMap = byStrat.get(g.strategy_id)
    if (!tfMap) byStrat.set(g.strategy_id, (tfMap = new Map()))
    let tb = tfMap.get(g.timeframe)
    if (!tb) tfMap.set(g.timeframe, (tb = { tf: g.timeframe }))
    if (g.direction === 'LONG') tb.long = g
    else tb.short = g
  }
  const out: StratBucket[] = []
  for (const [sid, tfMap] of byStrat) {
    const tfs = [...tfMap.values()].sort(
      (a, b) => TF_ORDER.indexOf(a.tf) - TF_ORDER.indexOf(b.tf),
    )
    let trades = 0
    let bestWr: number | null = null
    for (const tb of tfs) {
      for (const c of [tb.long, tb.short]) {
        if (!c) continue
        trades += c.trades
        const wr = c.best_win_rate ?? c.win_rate
        if (wr != null && c.trades >= 3 && (bestWr == null || wr > bestWr)) bestWr = wr
      }
    }
    out.push({ strategy_id: sid, tfs, bestWr, trades })
  }
  out.sort((a, b) => (b.bestWr ?? -1) - (a.bestWr ?? -1) || b.trades - a.trades)
  return out
}

/** Small "clear these stats" control (a trash affordance). */
function ClearButton({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      title={title}
      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted transition hover:bg-down/10 hover:text-down"
    >
      Clear
    </button>
  )
}

// ---- pieces ------------------------------------------------------------------
/** One side's stat inside a timeframe row (dim when there's no data). */
function DirStat({ dir, cell }: { dir: 'LONG' | 'SHORT'; cell?: Cell }) {
  const long = dir === 'LONG'
  const label = long ? 'Long' : 'Short'
  if (!cell || cell.trades === 0)
    return (
      <div className="flex min-w-[150px] items-center gap-2 opacity-40">
        <span className={`text-[11px] font-bold uppercase tracking-wide ${long ? 'text-up' : 'text-down'}`}>
          {label}
        </span>
        <span className="text-xs text-ink-muted">no trades</span>
      </div>
    )
  const wr = cell.best_win_rate ?? cell.win_rate
  return (
    <div className="flex min-w-[150px] items-center gap-2">
      <span className={`text-[11px] font-bold uppercase tracking-wide ${long ? 'text-up' : 'text-down'}`}>
        {label}
      </span>
      <span className={`text-[15px] font-bold tabular-nums ${wrTone(wr)}`}>{pct(wr)}</span>
      <span className="text-[11px] text-ink-muted">· {nTrades(cell.trades)}</span>
    </div>
  )
}

/** A timeframe row within a strategy — Long & Short summary, expandable to the
 *  setups behind those numbers, with a clear control. */
function TfRow({ tb, onClear }: { tb: TfBucket; onClear: () => void }) {
  const [open, setOpen] = useState(false)
  const rows: { dir: 'LONG' | 'SHORT'; s: BacktestStatSetup }[] = [
    ...(tb.long?.setups ?? []).map((s) => ({ dir: 'LONG' as const, s })),
    ...(tb.short?.setups ?? []).map((s) => ({ dir: 'SHORT' as const, s })),
  ]
  const span = spanOf([tb.long, tb.short])
  const sort = useSortBy(rows, {
    side: (r) => r.dir,
    setup: (r) => r.s.label,
    win: (r) => r.s.win_rate,
    trades: (r) => r.s.trades,
    r: (r) => r.s.avg_r,
    range: (r) => r.s.last_entry ?? null,
  })
  return (
    <div className="border-t border-hairline/70 first:border-t-0">
      <div className="flex items-center gap-3 px-3 py-2 hover:bg-page/40">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="group flex flex-1 cursor-pointer items-center gap-3 text-left"
        >
          <span className="w-16 shrink-0 rounded bg-edge px-1.5 py-0.5 text-center text-[11px] font-semibold text-ink-2">
            {TF_LABEL[tb.tf] ?? tb.tf}
          </span>
          <div className="flex flex-1 flex-wrap items-center gap-x-6 gap-y-1">
            <DirStat dir="LONG" cell={tb.long} />
            <DirStat dir="SHORT" cell={tb.short} />
          </div>
          {span && (
            <span
              className="hidden shrink-0 text-[10.5px] text-ink-muted md:inline"
              title="Date range of the actual trades behind these stats (first → last entry)"
            >
              {span}
            </span>
          )}
          <span className="shrink-0 text-[11px] text-ink-muted">
            {rows.length} setup{rows.length === 1 ? '' : 's'}
          </span>
          <ExpandIcon open={open} size="sm" />
        </button>
        <ClearButton onClick={onClear} title={`Clear the ${TF_LABEL[tb.tf] ?? tb.tf} stats for this ticker`} />
      </div>
      {open && rows.length > 0 && (
        <div className="overflow-x-auto bg-page/30 px-3 pb-2">
          <table className="w-full text-xs tabular-nums">
            <thead className="text-[10px] uppercase tracking-wider text-ink-muted">
              <tr>
                <SortTh label="Side" k="side" sort={sort} className="px-1.5 py-1 text-left font-medium" />
                <SortTh label="Setup" k="setup" sort={sort} className="px-1.5 py-1 text-left font-medium" />
                <SortTh label="Win Rate" k="win" sort={sort} align="right" className="px-1.5 py-1 text-right font-medium" />
                <SortTh label="Trades" k="trades" sort={sort} align="right" className="hidden px-1.5 py-1 text-right font-medium md:table-cell" />
                <SortTh label="Avg R" k="r" sort={sort} align="right" className="hidden px-1.5 py-1 text-right font-medium md:table-cell" />
                <SortTh label="Range" k="range" sort={sort} align="right" className="hidden px-1.5 py-1 text-right font-medium md:table-cell" />
              </tr>
            </thead>
            <tbody>
              {sort.sorted.map(({ dir, s }) => (
                <tr key={`${dir}-${s.signature}`} className="border-t border-hairline/50">
                  <td className="px-1.5 py-1.5">
                    <span className={`text-[11px] font-bold ${dir === 'LONG' ? 'text-up' : 'text-down'}`}>
                      {dir === 'LONG' ? 'Long' : 'Short'}
                    </span>
                  </td>
                  <td className="px-1.5 py-1.5">
                    <span className="text-ink-2">{s.label}</span>
                    {s.best && (
                      <span className="ml-1.5 rounded bg-up/10 px-1 py-0.5 text-[9px] font-bold uppercase text-up">
                        Best
                      </span>
                    )}
                    {/* Six columns don't fit a phone, and this table is the
                        reason the panel used to scroll sideways. Below md the
                        last three columns are dropped and folded in here, so
                        Side / Setup / Win Rate still line up as a table. */}
                    <span className="mt-0.5 block text-[10px] text-ink-muted md:hidden">
                      {s.wins} / {s.trades} trades
                      {s.avg_r != null && ` · ${s.avg_r > 0 ? '+' : ''}${s.avg_r.toFixed(2)}R`}
                      {fmtSpan(s.first_entry, s.last_entry) &&
                        ` · ${fmtSpan(s.first_entry, s.last_entry)}`}
                    </span>
                  </td>
                  <td className={`px-1.5 py-1.5 text-right font-semibold ${wrTone(s.win_rate)}`}>
                    {pct(s.win_rate)}
                  </td>
                  <td className="hidden px-1.5 py-1.5 text-right text-ink-2 md:table-cell">
                    {s.wins} / {s.trades}
                  </td>
                  <td className="hidden px-1.5 py-1.5 text-right text-ink-2 md:table-cell">
                    {s.avg_r != null ? `${s.avg_r > 0 ? '+' : ''}${s.avg_r.toFixed(2)}` : '—'}
                  </td>
                  <td
                    className="hidden whitespace-nowrap px-1.5 py-1.5 text-right text-[11px] text-ink-muted md:table-cell"
                    title="First → last actual trade in this setup"
                  >
                    {fmtSpan(s.first_entry, s.last_entry) ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** One strategy — collapsible, its timeframes stacked inside, clearable. */
function StrategyCard({
  sb,
  defaultOpen,
  onClearStrategy,
  onClearTf,
}: {
  sb: StratBucket
  defaultOpen: boolean
  onClearStrategy: () => void
  onClearTf: (tf: string) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  const name = strategyName(sb.strategy_id)
  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-surface">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="group flex flex-1 cursor-pointer items-center gap-3 text-left"
        >
          <span className="text-sm font-semibold text-ink">{name}</span>
          <div className="hidden flex-wrap gap-1 sm:flex">
            {sb.tfs.map((t) => (
              <span key={t.tf} className="rounded bg-edge/60 px-1.5 py-px text-[10px] font-semibold text-ink-muted">
                {TF_LABEL[t.tf] ?? t.tf}
              </span>
            ))}
          </div>
          <ExpandIcon open={open} size="sm" className="ml-auto" />
        </button>
        <span
          className="rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
          style={{ backgroundColor: `${wrHex(sb.bestWr)}22`, color: wrHex(sb.bestWr) }}
          title="Best setup win rate across this strategy's timeframes"
        >
          {pct(sb.bestWr)} best
        </span>
        <span className="text-[11px] text-ink-muted">{nTrades(sb.trades)}</span>
        <ClearButton onClick={onClearStrategy} title={`Clear all ${name} stats for this ticker`} />
      </div>
      <Collapse open={open}>
        <div className="border-t border-hairline">
          {sb.tfs.map((tb) => (
            <TfRow key={tb.tf} tb={tb} onClear={() => onClearTf(tb.tf)} />
          ))}
        </div>
</Collapse>
    </div>
  )
}

export function BacktestWinRate({ code }: { code: string }) {
  const confirm = useConfirm()
  const hintsOn = useHints()
  const [version, setVersion] = useState(0)
  const stats = usePolling(() => getBacktestStatsByStock(code), 600_000, [code, version])
  const sym = displayCode(code)

  const clear = async (
    scope: { strategy_id?: string; timeframe?: string },
    what: string,
  ) => {
    if (
      !(await confirm({
        title: `Clear ${what} stats?`,
        message: `Removes the measured backtest win rate for ${what} on ${sym}. Re-runs rebuild it; your saved backtests are untouched.`,
        confirmLabel: 'Clear',
        cancelLabel: 'Cancel',
        tone: 'danger',
      }))
    )
      return
    await resetBacktestStats({ code, ...scope }).catch(() => {})
    setVersion((v) => v + 1)
  }

  if (stats.data === null && !stats.error) return <SkeletonBar className="h-24 w-full" />
  const groups = stats.data ?? []
  if (groups.length === 0)
    return (
      <div className="rounded-xl border border-dashed border-hairline bg-surface/40 px-4 py-3 text-[12px] text-ink-muted">
        No backtests recorded for {sym} yet — run one on the{' '}
        <a href={`#/backtest/${encodeURIComponent(code)}`} className="text-ink-2 underline decoration-edge hover:text-ink">
          Backtest page
        </a>{' '}
        and every run’s win rate (by setup, long/short, and timeframe) shows up here automatically.
      </div>
    )
  const strats = build(groups)
  return (
    <div className="space-y-2">
      {hintsOn && (
        <p className="text-[11px] text-ink-muted">
          Unbiased win rate from <span className="text-ink-2">every</span> backtest you’ve run on this
          ticker. Open a strategy for its timeframes (Long / Short side by side); open a timeframe for
          the setups behind the numbers. Use <span className="text-ink-2">Clear</span> to reset a
          strategy or a single timeframe for {sym}. The <span className="text-ink-2">Range</span> on
          each row is the period of the actual trades behind its win rate.
        </p>
      )}
      <LabelLegend />
      {strats.map((sb, i) => (
        <StrategyCard
          key={sb.strategy_id}
          sb={sb}
          defaultOpen={i === 0}
          onClearStrategy={() =>
            clear({ strategy_id: sb.strategy_id }, strategyName(sb.strategy_id))
          }
          onClearTf={(tf) =>
            clear(
              { strategy_id: sb.strategy_id, timeframe: tf },
              `${strategyName(sb.strategy_id)} · ${TF_LABEL[tf] ?? tf}`,
            )
          }
        />
      ))}
    </div>
  )
}
