import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { LessonChart } from '../../types'

const INK_MUTED = '#898781'
const HAIRLINE = '#2c2c2a'
const BASELINE = '#383835'
const SURFACE = '#1a1a19'
// Distinct, dark-surface-safe series colours (assigned in order).
const SERIES = ['#46b3a3', '#3987e5', '#c98a2b', '#9a6cff', '#c264d4']

/** One assistant-authored data chart in a lesson (e.g. a compounding curve).
 *  Categorical X (the points' `x`), one or more series, line / area / bar. */
export function LessonChartView({ chart }: { chart: LessonChart }) {
  // Merge the series onto a shared x-axis: [{ x, <series name>: y, … }].
  const byX = new Map<string | number, Record<string, string | number>>()
  for (const s of chart.series) {
    for (const p of s.points) {
      const row = byX.get(p.x) ?? { x: p.x }
      row[s.name] = p.y
      byX.set(p.x, row)
    }
  }
  const data = [...byX.values()]
  const fmtY = (v: number) => `${chart.y_prefix ?? ''}${abbr(v)}${chart.y_suffix ?? ''}`

  const axes = (
    <>
      <CartesianGrid stroke={HAIRLINE} vertical={false} />
      <XAxis
        dataKey="x"
        tick={{ fill: INK_MUTED, fontSize: 11 }}
        tickLine={false}
        axisLine={{ stroke: BASELINE }}
        label={
          chart.x_label
            ? { value: chart.x_label, position: 'insideBottom', offset: -2, fill: INK_MUTED, fontSize: 11 }
            : undefined
        }
      />
      <YAxis
        tick={{ fill: INK_MUTED, fontSize: 11 }}
        tickLine={false}
        axisLine={false}
        width={52}
        tickFormatter={fmtY}
      />
      <Tooltip
        contentStyle={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}`, borderRadius: 8, fontSize: 12 }}
        labelStyle={{ color: '#c3c2b7' }}
        itemStyle={{ color: '#ffffff' }}
        formatter={(v) => fmtY(Number(v))}
      />
    </>
  )

  return (
    <figure className="space-y-1.5">
      <figcaption className="text-sm font-semibold text-ink">{chart.title}</figcaption>
      <div className="h-64 w-full">
        <ResponsiveContainer>
          {chart.kind === 'area' ? (
            <AreaChart data={data} margin={{ top: 8, right: 12, bottom: chart.x_label ? 16 : 4, left: 0 }}>
              {axes}
              {chart.series.map((s, i) => (
                <Area
                  key={s.name}
                  dataKey={s.name}
                  stroke={s.color ?? SERIES[i % SERIES.length]}
                  fill={s.color ?? SERIES[i % SERIES.length]}
                  fillOpacity={0.15}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            </AreaChart>
          ) : chart.kind === 'bar' ? (
            <BarChart data={data} margin={{ top: 8, right: 12, bottom: chart.x_label ? 16 : 4, left: 0 }}>
              {axes}
              {chart.series.map((s, i) => (
                <Bar key={s.name} dataKey={s.name} fill={s.color ?? SERIES[i % SERIES.length]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
              ))}
            </BarChart>
          ) : (
            <LineChart data={data} margin={{ top: 8, right: 12, bottom: chart.x_label ? 16 : 4, left: 0 }}>
              {axes}
              {chart.series.map((s, i) => (
                <Line
                  key={s.name}
                  dataKey={s.name}
                  stroke={s.color ?? SERIES[i % SERIES.length]}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>
      {chart.series.length > 1 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
          {chart.series.map((s, i) => (
            <span key={s.name} className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color ?? SERIES[i % SERIES.length] }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      {chart.note && <p className="text-xs text-ink-muted">{chart.note}</p>}
    </figure>
  )
}

/** 1_500_000 → "1.5M" so the y-axis stays readable for big compounding numbers. */
function abbr(v: number): string {
  const a = Math.abs(v)
  if (a >= 1e9) return `${(v / 1e9).toFixed(1).replace(/\.0$/, '')}B`
  if (a >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`
  if (a >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K`
  return `${v}`
}
