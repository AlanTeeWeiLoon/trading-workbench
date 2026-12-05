import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { compact, money } from '../../lib/growth'

/* The Growth Projector's chart. One component, three shapes of data:
 *   lines — one series per scenario + the dashed "money put in" baseline
 *   band  — a p10–p90 / p25–p75 range around a median (the Range view)
 * X is a year number (projection / range) or a 'YYYY-MM' month (real past). */

export interface LineSeries {
  key: string
  label: string
  color: string
}

type Row = Record<string, number | string | [number, number] | null>

function TipBox({ active, payload, label, series, cur, xLabel }: {
  active?: boolean
  payload?: { dataKey?: unknown; value?: unknown; payload?: Row }[]
  label?: string | number
  series: LineSeries[]
  cur: string
  xLabel: (x: string | number) => string
}) {
  if (!active || !payload?.length) return null
  const row = payload[0].payload ?? {}
  const put = typeof row.contributed === 'number' ? row.contributed : null
  const items = series
    .map((s) => ({ s, v: row[s.key] }))
    .filter((x): x is { s: LineSeries; v: number } => typeof x.v === 'number')
    .sort((a, b) => b.v - a.v)
  const band = Array.isArray(row.outer) ? (row.outer as [number, number]) : null
  return (
    <div className="pointer-events-none min-w-[11rem] rounded-xl border border-edge bg-surface/95 px-3 py-2 text-[12px] shadow-2xl backdrop-blur">
      <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">{label != null ? xLabel(label) : ''}</div>
      {items.map(({ s, v }) => (
        <div key={s.key} className="flex items-center gap-2 py-px">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
          <span className="min-w-0 flex-1 truncate text-ink-2">{s.label}</span>
          <b className="tabular-nums text-ink">{money(v, cur)}</b>
        </div>
      ))}
      {band && (
        <div className="flex items-center gap-2 py-px">
          <span className="h-2 w-2 shrink-0 rounded-sm bg-brand/40" />
          <span className="flex-1 text-ink-2">9 In 10 Paths</span>
          <b className="tabular-nums text-ink">
            {compact(band[0], cur)} – {compact(band[1], cur)}
          </b>
        </div>
      )}
      {put != null && (
        <div className="mt-1 flex items-center gap-2 border-t border-hairline pt-1">
          <span className="h-0.5 w-2 shrink-0 bg-ink-muted" />
          <span className="flex-1 text-ink-muted">You Put In</span>
          <b className="tabular-nums text-ink-2">{money(put, cur)}</b>
        </div>
      )}
    </div>
  )
}

export function GrowthChart({
  data,
  series,
  cur,
  xKey,
  xLabel,
  band,
  heightClass = 'h-[280px] @3xl:h-[380px]',
  log = false,
  markX,
}: {
  data: Row[]
  series: LineSeries[]
  cur: string
  xKey: string
  xLabel: (x: string | number) => string
  /** Colour of the range band (the Range view), drawn from row.outer / row.inner. */
  band?: string
  /** Height classes (container queries: the projector's wrapper is an @container). */
  heightClass?: string
  log?: boolean
  /** A labelled vertical line (the year withdrawals start). */
  markX?: { x: number | string; label: string }
}) {
  const many = data.length > 40
  // a log axis can't show 0 (a fresh start of $0, cash at 0%): floor at 1
  const rows = log
    ? data.map((r) =>
        Object.fromEntries(
          Object.entries(r).map(([k, v]) => [k, typeof v === 'number' && k !== xKey ? Math.max(1, v) : Array.isArray(v) ? v.map((x) => Math.max(1, x)) : v]),
        ),
      )
    : data
  // log ticks on 1 / 3 steps of each decade ($10K, $30K, $100K…), not Recharts' odd picks
  let ticks: number[] | undefined
  if (log) {
    const nums = rows.flatMap((r) => Object.entries(r).flatMap(([k, v]) => (k === xKey ? [] : typeof v === 'number' ? [v] : Array.isArray(v) ? v : [])))
    const lo = Math.max(1, Math.min(...nums))
    const hi = Math.max(...nums)
    ticks = []
    for (let d = Math.pow(10, Math.floor(Math.log10(lo))); d <= hi * 3; d *= 10) {
      for (const m of [1, 3]) if (d * m >= lo / 3 && d * m <= hi * 3) ticks.push(d * m)
    }
    if (ticks.length > 9) ticks = ticks.filter((t) => Math.log10(t) % 1 === 0)
  }
  return (
    <div className={`w-full ${heightClass}`}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 22, bottom: 0, left: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`gp-fill-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.22} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke="var(--color-hairline)" strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey={xKey}
            tickFormatter={(v) => xLabel(v)}
            stroke="var(--color-ink-muted)"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: 'var(--color-hairline)' }}
            minTickGap={many ? 28 : 12}
          />
          <YAxis
            scale={log ? 'log' : 'auto'}
            domain={log && ticks?.length ? [ticks[0], ticks[ticks.length - 1]] : [0, 'auto']}
            ticks={ticks}
            allowDataOverflow={false}
            tickFormatter={(v) => compact(Number(v), cur)}
            stroke="var(--color-ink-muted)"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={58}
          />
          <Tooltip
            cursor={{ stroke: 'var(--color-edge)', strokeWidth: 1 }}
            content={(p) => <TipBox {...(p as object)} series={series} cur={cur} xLabel={xLabel} />}
          />
          {band && (
            <>
              <Area type="monotone" dataKey="outer" stroke="none" fill={band} fillOpacity={0.14} isAnimationActive animationDuration={700} />
              <Area type="monotone" dataKey="inner" stroke="none" fill={band} fillOpacity={0.24} isAnimationActive animationDuration={700} />
            </>
          )}
          {/* the leading series gets a soft area under it, the rest stay lines */}
          {series.slice(0, 1).map((s) =>
            band ? null : (
              <Area
                key={`a-${s.key}`}
                type="monotone"
                dataKey={s.key}
                stroke="none"
                fill={`url(#gp-fill-${s.key})`}
                isAnimationActive
                animationDuration={800}
                tooltipType="none"
              />
            ),
          )}
          {markX && (
            <ReferenceLine
              x={markX.x}
              stroke="var(--color-brand)"
              strokeDasharray="4 4"
              label={{ value: markX.label, position: 'insideTopLeft', fill: 'var(--color-brand)', fontSize: 11 }}
            />
          )}
          <Line
            type="monotone"
            dataKey="contributed"
            stroke="var(--color-ink-muted)"
            strokeDasharray="5 4"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              stroke={s.color}
              strokeWidth={s.key === 'p50' ? 2.5 : 2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--color-surface)' }}
              isAnimationActive
              animationDuration={800}
            />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
