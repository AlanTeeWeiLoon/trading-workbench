import type { LevelResult, SourceLevelsScore, SourceScoreboard } from '../../types'

/* Stated levels on Source Accuracy (backend services/source_levels.py): each
 * call's entry / stop / target played as a trade, against random sessions of
 * the same stock with the same target and stop distances. */

const n2 = (v: number) => (Math.abs(v) >= 1000 ? v.toFixed(1) : v.toFixed(2))
const sR = (v: number | null | undefined) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`)
const pct = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(0)}%`)

export function StatedLevels({ board, short }: { board: SourceScoreboard; short: (s: string) => string }) {
  const rows = board.sources.filter((s) => s.levels && (s.levels.plans > 0 || s.levels.bad > 0))
  if (rows.length === 0) return null
  return (
    <div className="sa-rise rounded-xl border border-hairline bg-surface" style={{ animationDelay: '320ms' }}>
      <div className="border-b border-hairline px-4 py-3">
        <h3 className="text-sm font-semibold">Stated Levels: Did Their Entry, Stop and Target Work?</h3>
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-muted">
          The win rates above score a call&apos;s direction. This plays the levels the source actually named as a trade: their
          entry as a resting order for 21 sessions (no entry named = the next open), their stop, and their target (2R when they
          named none), then up to 60 sessions. Random Days use the same stocks with the same target and stop distances, so a
          source only earns credit for picking good levels. Levels are read from the video&apos;s level card; a level that
          names a moving average (&quot;跌破10日均线&quot;) or sits far from the price is counted as Bad Levels, not a price.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-[12px] tabular-nums [&_td]:whitespace-nowrap [&_td]:px-3 [&_th]:whitespace-nowrap [&_th]:px-3">
          <thead className="text-[10.5px] uppercase tracking-wider text-ink-muted">
            <tr className="border-b border-hairline text-right">
              <th className="py-2 text-left font-semibold">Source</th>
              <th className="font-semibold">Plans</th>
              <th className="font-semibold">Filled</th>
              <th className="font-semibold">Target First</th>
              <th className="font-semibold">Random</th>
              <th className="font-semibold">Stopped</th>
              <th className="font-semibold">R / Trade</th>
              <th className="font-semibold">Random R</th>
              <th className="font-semibold">Bad Levels</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .sort((a, b) => (b.levels!.decided - a.levels!.decided))
              .map((s) => {
                const l = s.levels as SourceLevelsScore
                const better = l.avg_r != null && l.base_avg_r != null && l.avg_r > l.base_avg_r
                return (
                  <tr key={s.source} className="border-b border-hairline/60 text-right last:border-0">
                    <td className="py-2 text-left font-semibold text-ink">
                      {short(s.source)}
                      {!l.enough && (
                        <span className="ml-1.5 rounded-full border border-hairline px-1.5 py-px text-[10px] font-semibold text-ink-muted" title="Fewer than 10 decided trades: too few to judge">
                          Too Few
                        </span>
                      )}
                    </td>
                    <td>
                      {l.plans}
                      {l.open > 0 && <span className="text-ink-muted"> · {l.open} open</span>}
                    </td>
                    <td>{pct(l.fill_pct)}</td>
                    <td className="font-semibold text-ink">{pct(l.target_pct)}</td>
                    <td>{pct(l.base_target_pct)}</td>
                    <td>{pct(l.stop_pct)}</td>
                    <td className={`font-semibold ${l.avg_r == null ? '' : l.enough && better ? 'text-up' : l.avg_r < 0 ? 'text-down' : 'text-ink'}`}>{sR(l.avg_r)}</td>
                    <td>{sR(l.base_avg_r)}</td>
                    <td className="text-ink-muted">{l.bad}</td>
                  </tr>
                )
              })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const LV: Record<string, { label: string; cls: string }> = {
  target: { label: 'Target', cls: 'border-up/50 text-up' },
  stop: { label: 'Stopped', cls: 'border-down/50 text-down' },
  expired: { label: 'Expired', cls: 'border-edge text-ink-2' },
  open: { label: 'In Trade', cls: 'border-brand/50 text-brand' },
  waiting: { label: 'Waiting Entry', cls: 'border-edge text-ink-muted' },
  nofill: { label: 'No Fill', cls: 'border-edge text-ink-muted' },
  bad: { label: 'Bad Levels', cls: 'border-hairline text-ink-muted' },
}

/** One call's level plan, as a small chip under its outcome. */
export function LevelChip({ r, raw }: { r: LevelResult | null | undefined; raw?: Record<string, string> | null }) {
  if (!r) return null
  const m = LV[r.o] ?? { label: r.o, cls: 'border-edge text-ink-2' }
  const lines = [
    r.e != null ? `Entry: ${n2(r.e)}${r.m ? ' (the next open: no entry named)' : ''}` : null,
    r.s != null ? `Stop: ${n2(r.s)}` : null,
    r.t != null ? `Target: ${n2(r.t)}${r.t2r ? ' (2R, none named)' : ''}` : null,
    r.fd ? `Filled: ${r.fd} @ ${n2(r.fp ?? 0)}` : null,
    r.d ? `Closed: ${r.d}${r.r != null ? `, ${sR(r.r)}` : ''}` : null,
    r.why ? `Why: ${r.why}` : null,
    ...Object.entries(raw ?? {}).map(([k, v]) => `Said (${k}): ${v}`),
  ].filter(Boolean)
  return (
    <span className={`mt-1 inline-block whitespace-nowrap rounded-full border px-1.5 py-px text-[10px] font-semibold ${m.cls}`} title={lines.join('\n')}>
      Levels: {m.label}
      {r.r != null && (r.o === 'target' || r.o === 'stop' || r.o === 'expired') ? ` ${sR(r.r)}` : ''}
    </span>
  )
}
