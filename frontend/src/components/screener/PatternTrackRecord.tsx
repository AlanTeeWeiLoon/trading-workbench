import { useEffect, useState } from 'react'
import { getPatternStats, remeasurePatternStats } from '../../api/client'
import type { ChartPatternKey, PatternStat, PatternStats, PatternStatsStatus } from '../../types'
import { EdgeFindings } from './PatternEdge'

/* Each pattern's measured record (backend services/pattern_stats.py): how often
 * a breakout reached its target before its stop, next to random days of the
 * same stocks with the same target / stop distances. The gap between the two
 * is the pattern's edge; the hit rate alone mostly reflects the geometry. */

export function usePatternStats() {
  const [st, setSt] = useState<PatternStatsStatus | null>(null)
  const [tick, setTick] = useState(0) // bumped by Re-Measure: poll again
  useEffect(() => {
    let live = true
    let t: ReturnType<typeof setTimeout> | undefined
    const load = () =>
      getPatternStats()
        .then((r) => {
          if (!live) return
          setSt(r)
          if (r.running) t = setTimeout(load, 4000) // a run is going: poll until it lands
        })
        .catch(() => live && setSt((s) => s ?? { stats: null, running: false, error: 'Could not load the track record' }))
    void load()
    return () => {
      live = false
      if (t) clearTimeout(t)
    }
  }, [tick])
  const remeasure = () =>
    remeasurePatternStats()
      .then((r) => {
        setSt((cur) => ({ ...r, stats: r.stats ?? cur?.stats ?? null }))
        setTick((n) => n + 1)
      })
      .catch(() => undefined)
  return { status: st, stats: st?.stats ?? null, remeasure }
}

export type Verdict = { text: string; color: string; hint: string }

export function verdict(s: PatternStat | undefined, edgeMin = 5): Verdict | null {
  if (!s || s.edge == null) return null
  if (s.n < 30) return { text: 'Too Few', color: 'var(--color-ink-muted)', hint: `Only ${s.n} breakouts measured` }
  if (s.edge >= edgeMin) return { text: `Edge +${s.edge.toFixed(0)}`, color: 'var(--color-up)', hint: `Hit the target ${s.edge.toFixed(1)} points more often than random days` }
  if (s.edge <= -edgeMin) return { text: 'Worse Than Random', color: 'var(--color-down)', hint: `Hit the target ${Math.abs(s.edge).toFixed(1)} points less often than random days` }
  return { text: 'No Edge', color: 'var(--color-ink-muted)', hint: `Within ${edgeMin} points of random days (${s.edge >= 0 ? '+' : ''}${s.edge.toFixed(1)})` }
}

/** The one-line record under a pattern's picker card. */
export function StatLine({ s, edgeMin }: { s: PatternStat | undefined; edgeMin: number }) {
  const v = verdict(s, edgeMin)
  if (!s || !v) return null
  return (
    <span className="mt-1 flex items-center justify-between gap-1 text-[10.5px] tabular-nums text-ink-muted" title={`Target First: ${s.target_pct}%\nRandom Days: ${s.base_target_pct}%\nBreakouts: ${s.n.toLocaleString()}\n${v.hint}`}>
      <span className="truncate">
        <b className="text-ink-2">{s.target_pct.toFixed(0)}%</b> vs {s.base_target_pct?.toFixed(0)}%
      </span>
      <span className="shrink-0 font-bold" style={{ color: v.color }}>{v.text}</span>
    </span>
  )
}

const NAMES: Record<ChartPatternKey, string> = {
  double_bottom: 'Double Bottom',
  double_top: 'Double Top',
  ascending_triangle: 'Ascending Triangle',
  descending_triangle: 'Descending Triangle',
  bull_flag: 'Bull Flag',
  bear_flag: 'Bear Flag',
}

const pct = (v: number | null | undefined, sign = false) => (v == null ? '—' : `${sign && v > 0 ? '+' : ''}${v.toFixed(1)}%`)

/** The panel under the picker: what was measured, the verdict, and the table. */
export function TrackRecord({ status, onRemeasure }: { status: PatternStatsStatus | null; onRemeasure: () => void }) {
  const [open, setOpen] = useState(false)
  const s: PatternStats | null = status?.stats ?? null
  const running = !!status?.running
  const keys = (Object.keys(NAMES) as ChartPatternKey[]).filter((k) => s?.patterns[k])
  const edges = keys.map((k) => s!.patterns[k]!.edge ?? 0)
  const anyEdge = edges.some((e) => e >= (s?.edge_min ?? 5))
  return (
    <section className="rounded-2xl border border-hairline bg-surface px-3 py-2.5 sm:px-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="text-sm font-semibold text-ink">Measured Track Record</h3>
        {s ? (
          <span className="order-last min-w-0 basis-full text-[11.5px] text-ink-muted lg:order-none lg:basis-0 lg:flex-1">
            {s.breakouts.toLocaleString()} past breakouts on {s.tickers} saved charts ({s.from?.slice(0, 4)}–{s.to?.slice(0, 4)}): target before stop within {s.horizon} bars, against random days with the same distances.{' '}
            <b className={anyEdge ? 'text-up' : 'text-warn'}>
              {anyEdge ? 'Some shapes beat random days.' : 'No shape beats random days by more than ' + s.edge_min + ' points.'}
            </b>
          </span>
        ) : (
          <span className="flex-1 text-[11.5px] text-ink-muted">
            {running ? 'Measuring every saved chart, about a minute…' : status?.error ?? 'Not measured yet'}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {s && (
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="cursor-pointer rounded-lg border border-edge px-2 py-0.5 text-[11.5px] font-semibold text-ink-2 hover:text-ink">
              {open ? 'Hide Details' : 'Details'}
            </button>
          )}
          <button
            type="button"
            onClick={onRemeasure}
            disabled={running}
            className="cursor-pointer rounded-lg border border-edge px-2 py-0.5 text-[11.5px] font-semibold text-ink-2 hover:text-ink disabled:cursor-wait disabled:opacity-60"
            title="Re-run the study over the saved daily bars (about a minute of CPU, no moomoo quota)"
          >
            {running ? 'Measuring…' : s ? 'Re-Measure' : 'Measure'}
          </button>
        </span>
      </div>
      {s && open && (
        <div className="ui-rise mt-2.5 space-y-2">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-[11.5px] tabular-nums [&_td]:px-1.5 [&_th]:whitespace-nowrap [&_th]:px-1.5">
              <thead className="text-[10.5px] uppercase tracking-wider text-ink-muted">
                <tr className="border-b border-hairline text-right">
                  <th className="py-1.5 text-left font-semibold">Pattern</th>
                  <th className="font-semibold">Breakouts</th>
                  <th className="font-semibold">Target First</th>
                  <th className="font-semibold">Random Days</th>
                  <th className="font-semibold">Edge</th>
                  <th className="font-semibold">Stop First</th>
                  <th className="font-semibold">Avg Return</th>
                  <th className="font-semibold">Random Avg</th>
                  <th className="font-semibold">Days To Target</th>
                  <th className="pr-1 font-semibold">Forming → Breakout</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => {
                  const p = s.patterns[k]!
                  const v = verdict(p, s.edge_min)
                  return (
                    <tr key={k} className="border-b border-hairline/60 text-right last:border-0">
                      <td className="py-1.5 text-left font-semibold text-ink">{NAMES[k]}</td>
                      <td>{p.n.toLocaleString()}</td>
                      <td className="font-semibold text-ink">{pct(p.target_pct)}</td>
                      <td>{pct(p.base_target_pct)}</td>
                      <td className="font-bold" style={{ color: v?.color }} title={v?.hint}>
                        {p.edge == null ? '—' : `${p.edge > 0 ? '+' : ''}${p.edge.toFixed(1)}`}
                      </td>
                      <td>{pct(p.stop_pct)}</td>
                      <td className={p.avg_ret >= 0 ? 'text-up' : 'text-down'}>{pct(p.avg_ret, true)}</td>
                      <td>{pct(p.base_avg_ret, true)}</td>
                      <td>{p.median_days ?? '—'}</td>
                      <td className="pr-1">{pct(p.forming_broke_pct)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <h4 className="pt-2 text-[12.5px] font-semibold text-ink">What Lifts a Pattern</h4>
          <EdgeFindings s={s} />
          <h4 className="pt-1 text-[12.5px] font-semibold text-ink">How It Was Measured</h4>
          <p className="text-[11px] leading-relaxed text-ink-muted">
            Each breakout is entered at its first breakout close and followed bar by bar; the stop is checked before the target inside a bar. Random Days uses the same stocks with the same target and stop distances, so the hit rate there shows what the geometry alone gives. Avg Return is per trade in the pattern's direction (a short for bearish shapes). The saved charts are mostly stocks still listed today, which flatters long setups and hurts short ones. Measured {new Date(s.measured_at).toLocaleDateString()}.
          </p>
        </div>
      )}
    </section>
  )
}
