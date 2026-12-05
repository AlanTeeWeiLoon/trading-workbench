import { useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { checkStockExtras, getCompareMetric, loadCompareHistory, type CompareMetric } from '../../api/client'
import { cmpKey, fmtMetric, metricOption, type ChartMetric } from '../../lib/compare'
import { displayCode } from '../../lib/format'
import { SkeletonBar } from '../ui/Skeleton'
import { ChartLoading } from './PerfChart'

/* The chart's body when a key number is picked (P/E, margins, ROIC…): each
 * ticker's line over the window, and a rail with today's value and where it
 * sits in the ticker's OWN five-year range (low / median / high).
 * Valuation ratios move weekly with the price; business ratios step once a
 * quarter, when the results came out. Saved data only: a ticker with no
 * statement history yet gets a one-time load (backend metric_history). */

type Band = { lo: number; median: number; hi: number; min: number; max: number }
type YMode = 'fit' | 'linear' | 'zoom'
const Y_MODES: { id: YMode; label: string; tip: string }[] = [
  { id: 'fit', label: 'Fit All', tip: 'Every line fully in view (a wide ratio goes on an even, log scale)' },
  { id: 'linear', label: 'Linear', tip: 'A plain scale over the whole range' },
  { id: 'zoom', label: 'Zoom', tip: 'The usual range; extreme values run off the chart' },
]
/** Round tick steps (1, 2, 2.5, 5 x 10^n) covering [a, b], about 8 of them (a fine step keeps the axis close to the lines). */
function niceRange(a: number, b: number) {
  const raw = (b - a) / 8
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw) ?? 10 * mag
  const lo = Math.floor(a / step) * step
  const hi = Math.ceil(b / step) * step
  const ticks: number[] = []
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t * 1e6) / 1e6)
  return { lo, hi, log: false, ticks }
}
const LOG_TICKS = [0.5, 1, 2, 3, 5, 7, 10, 15, 20, 30, 50, 70, 100, 150, 200, 300, 500, 1000]

export function MetricChart({
  codes,
  metric,
  years,
  colorOf,
  setFocus,
}: {
  codes: string[]
  metric: Exclude<ChartMetric, 'price'>
  years: number
  colorOf: (c: string) => string
  setFocus: (c: string | null) => void
}) {
  const opt = metricOption(metric)
  const [data, setData] = useState<CompareMetric | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [loading, setLoading] = useState<string[] | null>(null)
  // the old lines stay (dimmed, under a spinner) until the new metric lands
  const [pending, setPending] = useState(false)
  const [yMode, setYMode] = useState<YMode>('fit')
  const key = codes.join(',')
  useEffect(() => {
    let alive = true
    setErr(null)
    setPending(true)
    getCompareMetric(codes, metric, years)
      .then((d) => alive && setData(d))
      .catch((e: Error) => alive && setErr(e.message))
      .finally(() => alive && setPending(false))
    return () => {
      alive = false
    }
  }, [key, metric, years, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  // `moomoo`: read moomoo's own ten-year P/E / P/S / P/B (the stock page's
  // valuation check) instead of the 40 quarters of statements
  const loadAll = async (list: string[], moomoo = false) => {
    for (let i = 0; i < list.length; i++) {
      setLoading(list.slice(i))
      try {
        if (moomoo) await checkStockExtras(list[i], ['valuation'])
        else await loadCompareHistory(list[i])
      } catch {
        /* the next one still loads; a failed one stays in the list */
      }
    }
    setLoading(null)
    setTick((t) => t + 1)
  }

  const step = data?.kind === 'q'
  const lines = useMemo(() => Object.keys(data?.series ?? {}), [data])
  const rows = useMemo(() => {
    const by = new Map<string, Record<string, number | string | null>>()
    for (const [c, pts] of Object.entries(data?.series ?? {}))
      for (const [d, v] of pts) {
        const r = by.get(d) ?? { d }
        r[c] = v
        by.set(d, r)
      }
    const all = [...by.values()].sort((a, b) => String(a.d).localeCompare(String(b.d)))
    const n = Math.ceil(all.length / 360)
    return n <= 1 ? all : all.filter((_, i) => i % n === 0 || i === all.length - 1)
  }, [data])
  // The y-axis, the reader's choice:
  //   Fit All — every line fully in view: a ratio with a wide spread (P/E 15
  //             next to TSLA's 280) on an even (log) scale so the big one
  //             doesn't flatten the rest; anything else on a plain full range
  //   Linear  — the plain full range, even for a wide ratio
  //   Zoom    — the usual range (5th-95th percentile); outliers run off-chart
  const { lo, hi, log, ticks } = useMemo(() => {
    const vs: number[] = []
    for (const r of rows) for (const c of lines) if (typeof r[c] === 'number') vs.push(r[c] as number)
    if (!vs.length) return { lo: 0, hi: 1, log: false, ticks: undefined }
    vs.sort((x, y) => x - y)
    const pct = (q: number) => vs[Math.min(vs.length - 1, Math.max(0, Math.round(q * (vs.length - 1))))]
    const [a, b] = yMode === 'zoom' ? [pct(0.05), pct(0.95)] : [vs[0], vs[vs.length - 1]]
    if (yMode === 'fit' && opt.unit === 'x' && a > 0 && b / a > 4) {
      const lo = a / 1.06
      const hi = b * 1.06
      const t = LOG_TICKS.filter((x) => x >= lo && x <= hi)
      return { lo, hi, log: true, ticks: t.length >= 2 ? t : undefined }
    }
    const pad = (b - a) * 0.03 || Math.abs(b) * 0.05 || 1
    return niceRange(opt.unit === 'x' && a >= 0 ? Math.max(0, a - pad) : a - pad, b + pad)
  }, [rows, lines, opt.unit, yMode])
  const ticksX = useMemo(() => {
    const out: string[] = []
    let last = ''
    for (const r of rows) {
      const d = String(r.d)
      if (d.slice(0, 4) !== last) {
        if (last) out.push(d)
        last = d.slice(0, 4)
      }
    }
    return out
  }, [rows])
  const rail = lines
    .map((c) => ({ c, now: data?.now[c] ?? null, band: (data?.bands[c] ?? null) as Band | null }))
    .sort((a, b) => {
      if (a.now == null) return 1
      if (b.now == null) return -1
      return opt.better === 'low' ? a.now - b.now : b.now - a.now
    })
  const missing = (data?.missing ?? []).filter((c) => codes.includes(c))
  const mmMissing = (data?.moomoo_missing ?? []).filter((c) => codes.includes(c) && !missing.includes(c))
  const rebuilt = mmMissing.filter((c) => data?.source?.[c] === 'rebuilt')

  return (
    <>
      {err && <p className="mb-2 text-[12px] text-down">{err}</p>}
      {missing.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-brand/30 bg-brand/5 px-3 py-2 text-[12px] text-ink-2">
          <span>
            No statement history saved for {missing.map(displayCode).join(', ')}. A one-time load reads 10 years of quarterly results from moomoo
            (about 10 s a ticker; it doesn&apos;t use the monthly price-history slots).
          </span>
          <button
            type="button"
            disabled={loading != null}
            onClick={() => void loadAll(missing)}
            className="cursor-pointer rounded-full bg-brand px-3 py-1 text-[12px] font-semibold text-on-brand hover:brightness-110 disabled:opacity-60"
          >
            {loading ? `Loading ${displayCode(loading[0])}… (${missing.length - loading.length + 1}/${missing.length})` : `Load ${missing.length === 1 ? displayCode(missing[0]) : `All ${missing.length}`}`}
          </button>
        </div>
      )}
      {mmMissing.length > 0 && !missing.length && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-page px-3 py-2 text-[12px] text-ink-2">
          <span>
            {metric === 'pb' ? (
              <>No P/B history saved for {mmMissing.map(displayCode).join(', ')}. </>
            ) : (
              <>
                {rebuilt.map(displayCode).join(', ')} {rebuilt.length === 1 ? 'uses' : 'use'} a {opt.short} rebuilt from quarterly statements, which can
                differ from moomoo&apos;s (small earnings swing it). Load moomoo&apos;s own ten-year history to match the moomoo app.{' '}
              </>
            )}
            <span className="text-ink-muted">(4 quick calls a ticker; no price-history slots.)</span>
          </span>
          <button
            type="button"
            disabled={loading != null}
            onClick={() => void loadAll(mmMissing, true)}
            className="cursor-pointer rounded-full border border-brand/50 px-3 py-1 text-[12px] font-semibold text-brand hover:bg-brand/10 disabled:opacity-60"
          >
            {loading ? `Loading ${displayCode(loading[0])}… (${mmMissing.length - loading.length + 1}/${mmMissing.length})` : `Use moomoo's ${opt.short}${mmMissing.length > 1 ? ` (${mmMissing.length})` : ''}`}
          </button>
        </div>
      )}
      <div className="mb-2 flex flex-wrap items-center justify-end gap-2 text-[12px]">
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">Y-Axis</span>
        <div className="inline-flex rounded-full border border-hairline bg-page p-0.5">
          {Y_MODES.filter((m) => m.id !== 'linear' || opt.unit === 'x').map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={yMode === m.id}
              onClick={() => setYMode(m.id)}
              title={m.tip}
              className={`cursor-pointer rounded-full px-2.5 py-0.5 font-semibold transition ${yMode === m.id ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'}`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-3 lg:flex-row">
        <div className="relative h-[22rem] w-full min-w-0 sm:h-[28rem] lg:h-auto lg:min-h-[28rem] lg:flex-1 lg:self-stretch" onMouseLeave={() => setFocus(null)}>
          {pending && data && <ChartLoading label={`Loading ${opt.short}…`} />}
          {!data ? (
            <SkeletonBar className="h-full w-full rounded-2xl" />
          ) : !lines.length ? (
            <p className="grid h-full place-items-center text-[13px] text-ink-muted">Load the statement history above to draw this.</p>
          ) : (
            <ResponsiveContainer debounce={80}>
              <LineChart data={rows} margin={{ top: 8, right: 10, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--color-hairline)" vertical={false} strokeDasharray="2 4" />
                <XAxis dataKey="d" ticks={ticksX} interval="preserveStartEnd" tickFormatter={(d: string) => d.slice(0, 4)} tick={{ fill: 'var(--color-ink-muted)', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={28} />
                <YAxis
                  scale={log ? 'log' : 'auto'}
                  domain={[lo, hi]}
                  allowDataOverflow={yMode === 'zoom'}
                  ticks={ticks}
                  tickFormatter={(v: number) => (Number.isInteger(v) ? `${v}${opt.unit === 'x' ? '×' : opt.unit}` : fmtMetric(v, opt.unit))}
                  tick={{ fill: 'var(--color-ink-muted)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={56}
                />
                <Tooltip content={<Tip colorOf={colorOf} unit={opt.unit} better={opt.better} />} cursor={{ stroke: 'var(--color-edge)' }} />
                {lines.map((c) => (
                  <Line
                    key={c}
                    dataKey={c}
                    type={step ? 'stepAfter' : 'monotone'}
                    className={`cmpl cmpl-${cmpKey(c)}`}
                    stroke={colorOf(c)}
                    strokeWidth={2}
                    dot={false}
                    // quarterly steps join across weeks; a valuation gap (a loss) stays a gap
                    connectNulls={step}
                    isAnimationActive={false}
                    onMouseEnter={() => setFocus(c)}
                    activeDot={{ r: 4, strokeWidth: 0 }}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
        {/* today's value and where it sits in its own five years */}
        <ol className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:w-60 lg:grid-cols-1 lg:content-start">
          <li className="col-span-full hidden text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted lg:block">Now · vs own 5 years</li>
          {rail.map((r, i) => (
            <Own key={r.c} code={r.c} now={r.now} band={r.band} color={colorOf(r.c)} unit={opt.unit} better={opt.better} rank={i + 1} setFocus={setFocus} />
          ))}
        </ol>
      </div>
    </>
  )
}

function Own({
  code,
  now,
  band,
  color,
  unit,
  better,
  rank,
  setFocus,
}: {
  code: string
  now: number | null
  band: Band | null
  color: string
  unit: 'x' | '%' | ''
  better: 'low' | 'high' | null
  rank: number
  setFocus: (c: string | null) => void
}) {
  const where = now == null || !band ? null : now < band.lo ? 'low' : now > band.hi ? 'high' : 'usual'
  // for a lower-is-better number (P/E) "low" is the good side
  const good = where == null || where === 'usual' ? null : (where === 'low') === (better === 'low')
  const span = band ? band.max - band.min || 1 : 1
  const at = (v: number) => (band ? Math.max(0, Math.min(100, ((v - band.min) / span) * 100)) : 50)
  return (
    <li
      data-cmp={code}
      onMouseEnter={() => setFocus(code)}
      onMouseLeave={() => setFocus(null)}
      className="sa-rise cursor-default rounded-xl border px-2.5 py-1.5"
      style={{ animationDelay: `${200 + rank * 40}ms`, borderColor: `${color}44`, background: `linear-gradient(90deg, ${color}1a, transparent)` }}
    >
      <div className="flex items-center gap-2">
        <span className="w-4 text-[11px] font-bold tabular-nums text-ink-muted">{rank}</span>
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-ink">{displayCode(code)}</span>
        <span className="text-[14px] font-black tabular-nums text-ink">{now == null ? '—' : fmtMetric(now, unit)}</span>
      </div>
      {band && now != null && (
        <div className="mt-1.5 pl-6">
          <div className="relative h-2 rounded-full bg-hairline/50" title={`5-year range ${fmtMetric(band.min, unit)} – ${fmtMetric(band.max, unit)}, usual ${fmtMetric(band.lo, unit)} – ${fmtMetric(band.hi, unit)}, median ${fmtMetric(band.median, unit)}`}>
            <span className="absolute inset-y-0 rounded-full" style={{ left: `${at(band.lo)}%`, width: `${at(band.hi) - at(band.lo)}%`, background: `${color}55` }} />
            <span className="absolute -top-0.5 h-3 w-px bg-ink-2" style={{ left: `${at(band.median)}%` }} />
            <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface" style={{ left: `${at(now)}%`, background: color }} />
          </div>
          <p className={`mt-1 text-[10.5px] font-semibold ${good == null ? 'text-ink-muted' : good ? 'text-up' : 'text-down'}`}>
            {where === 'low' ? 'Low' : where === 'high' ? 'High' : 'Median'}<span className="font-normal text-ink-muted"> · median {fmtMetric(band.median, unit)}</span>
          </p>
        </div>
      )}
    </li>
  )
}

function Tip({
  active,
  payload,
  label,
  colorOf,
  unit,
  better,
}: {
  active?: boolean
  payload?: { dataKey?: unknown; value?: unknown }[]
  label?: string
  colorOf: (c: string) => string
  unit: 'x' | '%' | ''
  better: 'low' | 'high' | null
}) {
  if (!active || !payload?.length) return null
  const items = payload
    .filter((p) => typeof p.value === 'number')
    .map((p) => ({ c: String(p.dataKey), v: p.value as number }))
    .sort((a, b) => (better === 'low' ? a.v - b.v : b.v - a.v))
  return (
    <div className="pointer-events-none min-w-[10rem] rounded-xl border border-edge bg-surface/95 px-3 py-2 text-[12px] shadow-2xl backdrop-blur">
      <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">{label}</div>
      {items.map(({ c, v }) => (
        <div key={c} className="flex items-center gap-2 py-px">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(c) }} />
          <span className="min-w-0 flex-1 text-ink-2">{displayCode(c)}</span>
          <b className="tabular-nums text-ink">{fmtMetric(v, unit)}</b>
        </div>
      ))}
    </div>
  )
}
