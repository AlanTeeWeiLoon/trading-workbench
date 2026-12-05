import type { ChartPatternKey, PatternEdgeCell, PatternEdgeVariant, PatternMatchRow, PatternStats } from '../../types'

/* The edge study (backend services/pattern_edge.py) on the Pattern Screener:
 * which breakout filters / entries beat random days of the same shape, what a
 * scan row shows of them, and the measured cell a row falls into. */

export const VARIANT_LABEL: Record<PatternEdgeVariant, string> = {
  close: 'Buy the breakout close',
  tight: 'Breakout close, 1.5×ATR stop',
  retest: 'Limit at the breakout level (retest)',
}

const NAMES: Record<ChartPatternKey, string> = {
  double_bottom: 'Double Bottom',
  double_top: 'Double Top',
  ascending_triangle: 'Ascending Triangle',
  descending_triangle: 'Descending Triangle',
  bull_flag: 'Bull Flag',
  bear_flag: 'Bear Flag',
}

/** Does a scan row fall in this slice? Mirrors pattern_edge._in. */
export function inSlice(slice: string, r: PatternMatchRow): boolean {
  const v = r.vol_ratio
  const loc = r.close_loc
  const rg = r.with_market
  switch (slice) {
    case 'all':
      return true
    case 'vol_hi':
      return v != null && v >= 1.5
    case 'vol_lo':
      return v != null && v < 1
    case 'strong':
      return loc != null && loc >= 0.7
    case 'weak':
      return loc != null && loc < 0.4
    case 'with':
      return rg === true
    case 'against':
      return rg === false
    case 'best':
      return v != null && v >= 1.5 && loc != null && loc >= 0.7 && rg === true
    default:
      return false
  }
}

export type EdgeMatch = PatternEdgeCell & { pattern: ChartPatternKey; variant: PatternEdgeVariant; slice: string }

/** The best measured cell (edge over promising, a gain over a smaller loss)
 *  that a BREAKOUT row qualifies for. Forming rows have no breakout bar yet. */
export function matchEdge(r: PatternMatchRow, stats: PatternStats | null): EdgeMatch | null {
  if (!stats?.edge_best || r.status !== 'breakout') return null
  return (stats.edge_best.find((c) => c.pattern === r.pattern && inSlice(c.slice, r)) as EdgeMatch | undefined) ?? null
}

export function edgeHint(c: EdgeMatch, sliceLabel?: string): string {
  return [
    `${c.verdict === 'edge' ? 'Measured Edge' : 'Promising'}: ${NAMES[c.pattern]}, ${sliceLabel ?? c.slice}`,
    `Entry: ${VARIANT_LABEL[c.variant]}`,
    `Target First: ${c.target_pct}% vs ${c.base_target_pct}% random`,
    `R Per Trade: ${c.avg_r >= 0 ? '+' : ''}${c.avg_r.toFixed(2)} vs ${c.base_avg_r != null && c.base_avg_r >= 0 ? '+' : ''}${c.base_avg_r?.toFixed(2)} random`,
    `Trades: ${c.n.toLocaleString()}`,
    c.loses_less ? 'Note: still loses on average, only less than a random trade' : c.verdict === 'promising' ? 'Note: not every half of the data agrees yet' : 'Note: holds in every half of the data',
  ].join('\n')
}

/** The breakout bar's read-outs as small chips on a result card. */
export function FeatureChips({ r }: { r: PatternMatchRow }) {
  if (r.status !== 'breakout' && r.with_market == null) return null
  const chip = 'rounded-full border px-1.5 py-px text-[10.5px] font-semibold tabular-nums'
  const on = 'border-brand/50 bg-brand/10 text-brand'
  const off = 'border-hairline text-ink-muted'
  return (
    <span className="flex flex-wrap gap-1">
      {r.vol_ratio != null && (
        <span className={`${chip} ${r.vol_ratio >= 1.5 ? on : off}`} title={`Breakout-day volume vs its 50-day average: ${r.vol_ratio}×`}>
          Vol {r.vol_ratio.toFixed(1)}×
        </span>
      )}
      {r.close_loc != null && (
        <span className={`${chip} ${r.close_loc >= 0.7 ? on : off}`} title={`Where the breakout bar closed in its range: ${Math.round(r.close_loc * 100)}% toward the breakout side`}>
          {r.close_loc >= 0.7 ? 'Strong Close' : r.close_loc < 0.4 ? 'Weak Close' : 'Mid Close'}
        </span>
      )}
      {r.with_market != null && (
        <span className={`${chip} ${r.with_market ? on : off}`} title={r.with_market ? "SPY is on this trade's side of its 200-day average" : "SPY is against this trade (the wrong side of its 200-day average)"}>
          {r.with_market ? 'With Market' : 'Against Market'}
        </span>
      )}
    </span>
  )
}

/** The measured verdict for a row, as one chip. */
export function EdgeChip({ m, sliceLabel }: { m: EdgeMatch; sliceLabel?: string }) {
  const good = m.verdict === 'edge' && !m.loses_less
  const color = good ? 'var(--color-up)' : m.loses_less ? 'var(--color-warn)' : 'var(--color-brand)'
  const text = m.loses_less ? 'Loses Less' : m.verdict === 'edge' ? 'Measured Edge' : 'Promising'
  return (
    <span
      className="rounded-full border px-1.5 py-px text-[10.5px] font-bold"
      style={{ color, borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, background: `color-mix(in srgb, ${color} 12%, transparent)` }}
      title={edgeHint(m, sliceLabel)}
    >
      📐 {text}
    </span>
  )
}

/** The Track Record's "What Lifts a Pattern" list. */
export function EdgeFindings({ s }: { s: PatternStats }) {
  const best = s.edge_best ?? []
  const labels = s.edge_slices ?? {}
  if (!s.edge) return <p className="text-[11.5px] text-ink-muted">Re-Measure to run the filter and entry study.</p>
  const winners = best.filter((c) => !c.loses_less)
  return (
    <div className="space-y-2">
      <p className="text-[11.5px] leading-relaxed text-ink-muted">
        Each breakout was also sliced by what its breakout bar showed (volume, where it closed, the market&apos;s side) and
        played three ways (the close, a 1.5×ATR stop, a limit on the retest), {s.edge_trades?.toLocaleString()} trades in all,
        each against random days with the same target and stop distances and scored in R. With 144 slices some pass by luck,
        so a slice is an <b className="text-up">Edge</b> only if it also holds in both halves of the stocks and both halves of
        time; <b className="text-brand">Promising</b> passes overall but not everywhere.{' '}
        <b className={winners.some((c) => c.verdict === 'edge') ? 'text-up' : 'text-warn'}>
          {winners.some((c) => c.verdict === 'edge')
            ? 'Some slices make money and beat random days.'
            : winners.length
              ? 'No winning slice holds everywhere yet; the ones below are leads, not rules.'
              : 'No slice both wins and beats random days.'}
        </b>
      </p>
      {best.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-[11.5px] tabular-nums [&_td]:px-1.5 [&_th]:whitespace-nowrap [&_th]:px-1.5">
            <thead className="text-[10.5px] uppercase tracking-wider text-ink-muted">
              <tr className="border-b border-hairline text-right">
                <th className="py-1.5 text-left font-semibold">Verdict</th>
                <th className="text-left font-semibold">Pattern · Filter</th>
                <th className="text-left font-semibold">Entry</th>
                <th className="font-semibold">Trades</th>
                <th className="font-semibold">Target First</th>
                <th className="font-semibold">Random</th>
                <th className="font-semibold">R / Trade</th>
                <th className="pr-1 font-semibold">Random R</th>
              </tr>
            </thead>
            <tbody>
              {best.map((c) => (
                <tr key={`${c.pattern}-${c.variant}-${c.slice}`} className="border-b border-hairline/60 text-right last:border-0">
                  <td className="py-1.5 text-left">
                    <EdgeChip m={c as EdgeMatch} sliceLabel={labels[c.slice]} />
                  </td>
                  <td className="text-left">
                    <b className="text-ink">{NAMES[c.pattern as ChartPatternKey]}</b>
                    <span className="block text-[10.5px] text-ink-muted">{labels[c.slice] ?? c.slice}</span>
                  </td>
                  <td className="text-left text-ink-2">{VARIANT_LABEL[c.variant as PatternEdgeVariant]}</td>
                  <td>{c.n.toLocaleString()}</td>
                  <td className="font-semibold text-ink">{c.target_pct}%</td>
                  <td>{c.base_target_pct}%</td>
                  <td className={`font-semibold ${c.avg_r >= 0 ? 'text-up' : 'text-down'}`}>{c.avg_r >= 0 ? '+' : ''}{c.avg_r.toFixed(2)}</td>
                  <td className="pr-1">{c.base_avg_r != null ? `${c.base_avg_r >= 0 ? '+' : ''}${c.base_avg_r.toFixed(2)}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-ink-muted">
        Loses Less = beats random trades of that shape but still loses on average (mostly shorts: the saved charts are
        stocks still listed today, which flatters longs). A result card shows the breakout bar&apos;s Vol / Close / Market
        chips and the best verdict it qualifies for; Quick Trade then uses that verdict&apos;s entry.
      </p>
    </div>
  )
}
