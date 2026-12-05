import { useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  BENCH,
  METRIC_OPTIONS,
  RACE_VIEWS,
  WINDOWS,
  cmpKey,
  drawdownRows,
  fromLog,
  logTicks,
  metricOption,
  rebased,
  rollingRows,
  toLog,
  windowOf,
  type ChartMetric,
  type RaceView,
  type WindowId,
} from '../../lib/compare'
import { MetricChart } from './MetricChart'
import { displayCode } from '../../lib/format'
import { useCountUp } from '../../hooks/useCountUp'

/* The big chart, with a metric picker. Price (the race): every line starts
 * at 0% on the same date; "Even" (a log scale, the default) keeps a runaway
 * winner from flattening everyone else, "%" is the plain linear view, and the
 * rail names each line's finish and what $10,000 became. Any other metric
 * (P/E, P/S, margins, ROIC…) draws that number's history (MetricChart) with
 * each ticker against its own five years. Hovering a line, a rail row or any
 * card elsewhere lights that ticker up and dims the rest. */

const fmt = (v: number) => {
  const a = Math.abs(v)
  const s = a >= 1000 ? `${(v / 1000).toFixed(a >= 10000 ? 0 : 1)}k` : v.toFixed(0)
  return `${v > 0 ? '+' : ''}${s}%`
}

export function PerfChart({
  series,
  shown,
  win,
  setWin,
  bench,
  setBench,
  colorOf,
  setFocus,
  missing,
  pending = false,
  divs,
  setDivs,
  metric,
  setMetric,
  codes: picked,
}: {
  series: Record<string, { points: [string, number][]; withDivs?: boolean }>
  shown: string[]
  win: WindowId
  setWin: (w: WindowId) => void
  bench: boolean
  setBench: (b: boolean) => void
  colorOf: (c: string) => string
  setFocus: (c: string | null) => void
  missing: React.ReactNode
  /** prices for a new ticker set are loading */
  pending?: boolean
  /** total return (dividends reinvested) or price only */
  divs: boolean
  setDivs: (v: boolean) => void
  metric: ChartMetric
  setMetric: (m: ChartMetric) => void
  /** the tickers picked (no S&P line): what a metric chart draws */
  codes: string[]
}) {
  const opt = metricOption(metric)
  const [scale, setScale] = useState<'log' | 'pct'>('log')
  const [view, setView] = useState<RaceView>('growth')
  // the even (log) scale is for growth only; a drop or a 1Y return is plain %
  const logScale = view === 'growth' && scale === 'log'
  const years = WINDOWS.find((w) => w.id === win)!.years
  // Every line starts on the window's own date (1Y-10Y); one with less saved
  // history (a recent listing) joins later at 0% instead of cutting everyone
  // short. Max starts at the latest first week among the lines with 5+ years.
  const aligned = useMemo(() => {
    const w: Record<string, [string, number][]> = {}
    for (const c of shown) if (series[c]) w[c] = windowOf(series[c].points, years)
    if (!years) {
      const span = (p: [string, number][]) => (p.length ? (Date.parse(p[p.length - 1][0]) - Date.parse(p[0][0])) / 31_557_600_000 : 0)
      const long = Object.values(w).filter((p) => span(p) >= 5)
      const starts = (long.length ? long : Object.values(w)).map((p) => p[0]?.[0]).filter(Boolean) as string[]
      const from = starts.length ? starts.reduce((a, b) => (a > b ? a : b)) : ''
      for (const c of Object.keys(w)) w[c] = w[c].filter(([d]) => d >= from)
    }
    return w
  }, [series, shown, years])
  // a line that joined late: the month it starts (its % and $10,000 run from there)
  const since = useMemo(() => {
    const firsts = Object.values(aligned).map((p) => p[0]?.[0]).filter(Boolean) as string[]
    const first = firsts.length ? firsts.reduce((a, b) => (a < b ? a : b)) : ''
    const out: Record<string, string> = {}
    for (const [c, p] of Object.entries(aligned)) {
      const d = p[0]?.[0]
      if (d && Date.parse(d) - Date.parse(first) > 45 * 86_400_000)
        out[c] = new Date(d).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    }
    return out
  }, [aligned])
  // at most ~360 points a line: twenty years of weeks is 1,000+, more than the
  // chart has pixels for, and every point costs on each hover
  const pctRows = useMemo(() => {
    let all: Record<string, number | string>[]
    if (view === 'drawdown') all = drawdownRows(aligned)
    else if (view === 'rolling') {
      const full: Record<string, [string, number][]> = {}
      const from: Record<string, string> = {}
      for (const [c, p] of Object.entries(aligned)) {
        if (!p.length) continue
        full[c] = series[c].points
        from[c] = p[0][0]
      }
      all = rollingRows(full, from)
    } else all = rebased(aligned)
    const step = Math.ceil(all.length / 360)
    return step <= 1 ? all : all.filter((_, i) => i % step === 0 || i === all.length - 1)
  }, [aligned, view, series])
  // The lines draw in ONCE, after every price has arrived. Each ticker's
  // prices land separately, and each arrival rebuilt the rows - restarting
  // the draw-in from scratch several times over (the first-load lag). While
  // prices load: no lines, a loading note. If they take over 2.5 s, the lines
  // show as they come, without the animation.
  const [phase, setPhase] = useState<'wait' | 'draw' | 'static'>('wait')
  useEffect(() => {
    const t = setTimeout(() => setPhase((ph) => (ph === 'wait' ? 'static' : ph)), 2500)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => {
    if (phase === 'wait' && !pending && Object.keys(aligned).length) setPhase('draw')
  }, [phase, pending, aligned])
  // its own effect: in the one above, the phase change itself cleared the
  // timer and the draw-in never ended (no end dots, a replay on every change)
  useEffect(() => {
    if (phase !== 'draw') return
    const t = setTimeout(() => setPhase('static'), 1100)
    return () => clearTimeout(t)
  }, [phase])
  const animate = phase === 'draw'
  // stable between renders: a new array would rebuild the rows and restart
  // the lines' draw-in animation on every parent re-render
  const codes = useMemo(() => Object.keys(aligned), [aligned])
  const rows = useMemo(
    () =>
      pctRows.map((r) => {
        const out: Record<string, number | string> = { d: r.d }
        for (const c of codes) {
          const v = r[c]
          if (typeof v !== 'number') continue
          out[`${c}%`] = v
          out[c] = logScale ? toLog(v) : v
        }
        return out
      }),
    [pctRows, codes, logScale],
  )
  const [lo, hi] = useMemo(() => {
    let a = Infinity
    let b = -Infinity
    for (const r of rows)
      for (const c of codes) {
        const v = r[c]
        if (typeof v !== 'number') continue
        a = Math.min(a, v)
        b = Math.max(b, v)
      }
    return Number.isFinite(a) ? [a, b] : [0, 1]
  }, [rows, codes])
  const pad = (hi - lo) * 0.06
  // plain % on round steps (a drop never goes above 0%); log on its own ticks
  const lin = logScale ? null : niceSteps(lo - pad, view === 'drawdown' ? 0 : hi + pad)
  const ticksY = logScale ? logTicks(lo - pad, hi + pad) : lin!.ticks
  const domainY: [number, number] = lin ? [lin.lo, lin.hi] : [lo - pad, hi + pad]
  // one x tick per year (per quarter on 1Y)
  const ticksX = useMemo(() => {
    const out: string[] = []
    let last = ''
    for (const r of rows) {
      const d = String(r.d)
      const k = years && years <= 1 ? `${d.slice(0, 4)}-${Math.floor((Number(d.slice(5, 7)) - 1) / 3)}` : d.slice(0, 4)
      if (k !== last) {
        if (last) out.push(d)
        last = k
      }
    }
    return out
  }, [rows, years])
  // each line's latest value (and, off growth, its worst and best), for the ranked rail
  const ends = codes
    .map((c) => {
      let v: number | null = null
      let min = Infinity
      let max = -Infinity
      for (let i = pctRows.length - 1; i >= 0; i--) {
        const x = pctRows[i][c]
        if (typeof x !== 'number') continue
        if (v == null) v = x
        min = Math.min(min, x)
        max = Math.max(max, x)
      }
      return { c, v, min, max }
    })
    .filter((e): e is { c: string; v: number; min: number; max: number } => e.v != null)
    .sort((a, b) => (view === 'drawdown' ? b.min - a.min : b.v - a.v))
  const withDivs = divs && codes.some((c) => series[c]?.withDivs)
  const last = rows.length - 1

  const seg = (on: boolean) => `cursor-pointer rounded-full px-2.5 py-0.5 font-semibold transition ${on ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'}`
  return (
    <section className="sa-rise relative overflow-hidden rounded-3xl border border-hairline bg-surface p-4 sm:p-5" style={{ animationDelay: '120ms' }}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="min-w-[12rem] flex-1">
          <h3 className="text-[17px] font-bold text-ink">{metric !== 'price' ? opt.label : view === 'drawdown' ? 'The Drops' : view === 'rolling' ? 'Rolling 1-Year Return' : 'The Race'}</h3>
          <p className="text-[12px] text-ink-muted">
            {metric !== 'price'
              ? `Each company's ${opt.short} over time${opt.better ? ` (${opt.better === 'low' ? 'lower' : 'higher'} is better)` : ''}, and where today sits in its own five years`
              : view === 'drawdown'
                ? 'How far each sat below its own high inside the window; 0% is a new high'
                : view === 'rolling'
                  ? 'The return over the 12 months before each week: how steady the gains were'
                  : `${pctRows[0] ? `From ${pctRows[0].d}, every line starting at 0%` : 'Change from the same start'}${logScale ? ' · even scale: the same gap means the same multiple' : ''}`}
            {metric === 'price' && (withDivs ? ' · dividends reinvested' : ' · price only')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          {metric === 'price' && (
          <>
          <div className="inline-flex rounded-full border border-hairline bg-page p-0.5">
            {RACE_VIEWS.map((v) => (
              <button key={v.id} type="button" aria-pressed={view === v.id} title={v.tip} onClick={() => setView(v.id)} className={seg(view === v.id)}>
                {v.label}
              </button>
            ))}
          </div>
          {view === 'growth' && (
          <div className="inline-flex rounded-full border border-hairline bg-page p-0.5" title="Even: a log scale, so a big winner doesn't flatten the rest. %: plain percent.">
            <button type="button" onClick={() => setScale('log')} className={seg(scale === 'log')}>
              Even
            </button>
            <button type="button" onClick={() => setScale('pct')} className={seg(scale === 'pct')}>
              %
            </button>
          </div>
          )}
          <button
            type="button"
            aria-pressed={divs}
            onClick={() => setDivs(!divs)}
            title={divs ? 'Total return: each dividend reinvested on its ex-date. Click for price only.' : 'Price only. Click to add dividends back (reinvested).'}
            className={`rounded-full border px-2.5 py-0.5 font-semibold transition ${divs ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'}`}
          >
            🪙 Dividends
          </button>
          <button type="button" onClick={() => setBench(!bench)} className={`rounded-full border px-2.5 py-0.5 font-semibold transition ${bench ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'}`}>
            <span className="mr-1 inline-block h-0 w-3 border-t-2 border-dashed align-middle" style={{ borderColor: '#9ca3af' }} />
            S&amp;P 500
          </button>
          </>
          )}
          <div className="inline-flex rounded-full border border-hairline bg-page p-0.5">
            {WINDOWS.map((w) => (
              <button key={w.id} type="button" aria-pressed={win === w.id} onClick={() => setWin(w.id)} className={seg(win === w.id)}>
                {w.id}
              </button>
            ))}
          </div>
        </div>
      </div>
      {/* what to chart: price, or any key number's history */}
      <div className="-mx-1 mb-4 flex items-center gap-1 overflow-x-auto px-1 pb-1" style={{ scrollbarWidth: 'none' }}>
        {METRIC_OPTIONS.map((m, i) => {
          const first = i === 0 || METRIC_OPTIONS[i - 1].group !== m.group
          const on = metric === m.id
          return (
            <span key={m.id} className="flex shrink-0 items-center gap-1">
              {first && i > 0 && <span className="mx-1 h-4 w-px bg-hairline" aria-hidden />}
              {first && m.group !== 'Price' && <span className="mr-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-muted">{m.group}</span>}
              <button
                type="button"
                aria-pressed={on}
                onClick={() => setMetric(m.id)}
                title={m.label}
                className={`cursor-pointer whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                  on ? 'bg-[#f472b6] text-[#1a0610] shadow-[0_6px_18px_-8px_#f472b6]' : 'bg-page text-ink-2 hover:bg-edge hover:text-ink'
                }`}
              >
                {m.short}
              </button>
            </span>
          )
        })}
      </div>
      {metric !== 'price' ? (
        <MetricChart codes={picked} metric={metric} years={years} colorOf={colorOf} setFocus={setFocus} />
      ) : (
      <>
      {missing}
      <div className="flex flex-col gap-3 lg:flex-row">
        <div className="relative h-[22rem] w-full min-w-0 sm:h-[28rem] lg:h-auto lg:min-h-[30rem] lg:flex-1 lg:self-stretch" onMouseLeave={() => setFocus(null)}>
          {(pending || phase === 'wait') && <ChartLoading label="Loading prices…" />}
          <ResponsiveContainer debounce={80}>
            <LineChart data={rows} margin={{ top: 8, right: 10, bottom: 0, left: 0 }} onMouseLeave={() => setFocus(null)}>
              <CartesianGrid stroke="var(--color-hairline)" vertical={false} strokeDasharray="2 4" />
              <XAxis dataKey="d" ticks={ticksX} interval="preserveStartEnd" tickFormatter={(d: string) => (years && years <= 1 ? d.slice(2, 7).replace('-', '/') : d.slice(0, 4))} tick={{ fill: 'var(--color-ink-muted)', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={28} />
              <YAxis
                domain={domainY}
                ticks={ticksY}
                tickFormatter={(v: number) => fmt(logScale ? fromLog(v) : v)}
                tick={{ fill: 'var(--color-ink-muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={56}
              />
              <ReferenceLine y={0} stroke="var(--color-edge)" />
              <Tooltip content={<Tip colorOf={colorOf} />} cursor={{ stroke: 'var(--color-edge)' }} />
              {phase !== 'wait' && codes.map((c) => (
                <Line
                  key={c}
                  dataKey={c}
                  type="monotone"
                  className={`cmpl cmpl-${cmpKey(c)}`}
                  stroke={colorOf(c)}
                  strokeWidth={c === BENCH ? 1.6 : 2}
                  strokeDasharray={c === BENCH ? '6 5' : undefined}
                  connectNulls
                  // drawn in once; a redraw on every change made hovering lag
                  isAnimationActive={animate}
                  animationDuration={900}
                  onMouseEnter={() => setFocus(c)}
                  // the end marker is one ReferenceDot per line below: a dot
                  // callback here built a node for EVERY point on every frame
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 0 }}
                />
              ))}
              {phase === 'static' &&
                codes.map((c) => {
                  const end = rows[last]
                  const y = end?.[c]
                  if (typeof y !== 'number') return null
                  return (
                    <ReferenceDot
                      key={`${c}-end`}
                      x={end.d as string}
                      y={y}
                      ifOverflow="visible"
                      shape={(p: { cx?: number; cy?: number }) =>
                        p.cx == null || p.cy == null ? <g /> : (
                          <g className={`cmpd cmpd-${cmpKey(c)} ui-fade`}>
                            <circle cx={p.cx} cy={p.cy} r={6} fill={colorOf(c)} opacity={0.25} />
                            <circle cx={p.cx} cy={p.cy} r={3.5} fill={colorOf(c)} />
                          </g>
                        )
                      }
                    />
                  )
                })}
            </LineChart>
          </ResponsiveContainer>
        </div>
        {/* the finish line: each ticker's result and what $10,000 became, ranked */}
        <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:w-48 lg:grid-cols-1 lg:content-start">
          <li className="col-span-full hidden text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted lg:block">
            {view === 'drawdown' ? 'Worst Drop (Mildest First)' : view === 'rolling' ? 'Latest 12 Months' : '$10,000 became'}
          </li>
          {ends.map((e, i) =>
            view === 'growth' ? (
              <Finish key={e.c} code={e.c} v={e.v} rank={i + 1} color={colorOf(e.c)} setFocus={setFocus} delay={300 + i * 50} divs={withDivs} since={since[e.c]} />
            ) : (
              <StatRow
                key={e.c}
                code={e.c}
                rank={i + 1}
                color={colorOf(e.c)}
                setFocus={setFocus}
                big={view === 'drawdown' ? e.min : e.v}
                small={view === 'drawdown' ? `Now ${fmt(e.v)}` : `Range ${fmt(e.min)} to ${fmt(e.max)}`}
                tip={view === 'drawdown' ? 'The deepest drop below its own high inside the window, and where it is now' : 'The last 12 months, and the worst and best 12 months inside the window'}
              />
            ),
          )}
        </ol>
      </div>
      </>
      )}
    </section>
  )
}

/** Round % steps (1, 2, 2.5, 5 x 10^n) covering [a, b], about 6 of them. */
function niceSteps(a: number, b: number) {
  const raw = (b - a) / 6 || 1
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw) ?? 10 * mag
  const lo = Math.floor(a / step) * step
  const hi = Math.ceil(b / step) * step
  const ticks: number[] = []
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t * 100) / 100)
  return { lo, hi, ticks }
}

/** One row of the finish line: rank, ticker, % and what $10,000 became
 *  (counting up). The amount is from the chart's common start. */
function Finish({
  code,
  v,
  rank,
  color,
  setFocus,
  delay,
  divs,
  since,
}: {
  code: string
  v: number
  rank: number
  color: string
  setFocus: (c: string | null) => void
  delay: number
  divs: boolean
  /** joined the chart late (less saved history): from this month */
  since?: string
}) {
  const usd = useCountUp(10000 * (1 + v / 100))
  return (
    <li
      data-cmp={code}
      onMouseEnter={() => setFocus(code)}
      onMouseLeave={() => setFocus(null)}
      className="sa-rise cursor-default rounded-xl border px-2.5 py-1.5 transition-all duration-200"
      style={{ animationDelay: `${delay}ms`, borderColor: `${color}44`, background: `linear-gradient(90deg, ${color}1f, transparent)` }}
    >
      <div className="flex items-center gap-2">
        <span className={`w-4 text-[11px] font-bold tabular-nums ${rank === 1 ? 'text-warn' : 'text-ink-muted'}`}>{rank === 1 ? '👑' : rank}</span>
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-ink">{code === BENCH ? 'S&P 500' : displayCode(code)}</span>
        <span className={`text-[12px] font-bold tabular-nums ${v >= 0 ? 'text-up' : 'text-down'}`}>{fmt(v)}</span>
      </div>
      <p className="pl-6 text-[14px] font-black tabular-nums text-ink" title={`What $10,000 put in at the chart's start is worth now (${divs ? 'dividends reinvested' : 'price only'})`}>
        ${Math.round(usd).toLocaleString()}
        {since && (
          <span className="ml-1.5 text-[10.5px] font-semibold text-warn" title={`Saved prices start in ${since}: its % and $10,000 run from then, not the chart's start`}>
            since {since}
          </span>
        )}
      </p>
    </li>
  )
}

/** A rail row off the growth view: the headline % (worst drop, or the latest
 *  12 months) and a line under it. */
function StatRow({ code, rank, color, setFocus, big, small, tip }: { code: string; rank: number; color: string; setFocus: (c: string | null) => void; big: number; small: string; tip: string }) {
  return (
    <li
      data-cmp={code}
      onMouseEnter={() => setFocus(code)}
      onMouseLeave={() => setFocus(null)}
      title={tip}
      className="sa-rise cursor-default rounded-xl border px-2.5 py-1.5 transition-all duration-200"
      style={{ animationDelay: `${120 + rank * 40}ms`, borderColor: `${color}44`, background: `linear-gradient(90deg, ${color}1f, transparent)` }}
    >
      <div className="flex items-center gap-2">
        <span className="w-4 text-[11px] font-bold tabular-nums text-ink-muted">{rank}</span>
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-ink">{code === BENCH ? 'S&P 500' : displayCode(code)}</span>
        <span className={`text-[14px] font-black tabular-nums ${big >= 0 ? 'text-up' : 'text-down'}`}>{fmt(big)}</span>
      </div>
      <p className="pl-6 text-[11px] tabular-nums text-ink-muted">{small}</p>
    </li>
  )
}

/** The overlay while a chart's data is on the way (old lines dimmed under it). */
export function ChartLoading({ label }: { label: string }) {
  return (
    <div className="absolute inset-0 z-10 grid place-items-center rounded-2xl bg-surface/60 backdrop-blur-[2px]" aria-live="polite">
      <span className="flex items-center gap-2 rounded-full border border-hairline bg-surface px-3.5 py-1.5 text-[12.5px] font-semibold text-ink-2 shadow-lg">
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#f472b6] border-t-transparent" />
        {label}
      </span>
    </div>
  )
}

function Tip({ active, payload, label, colorOf }: { active?: boolean; payload?: { dataKey?: unknown; payload?: Record<string, unknown> }[]; label?: string; colorOf: (c: string) => string }) {
  if (!active || !payload?.length) return null
  const row = payload[0].payload ?? {}
  const items = payload
    .map((p) => String(p.dataKey))
    .map((c) => ({ c, v: row[`${c}%`] }))
    .filter((x): x is { c: string; v: number } => typeof x.v === 'number')
    .sort((a, b) => b.v - a.v)
  return (
    <div className="pointer-events-none min-w-[10rem] rounded-xl border border-edge bg-surface/95 px-3 py-2 text-[12px] shadow-2xl backdrop-blur">
      <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">{label}</div>
      {items.map(({ c, v }) => (
        <div key={c} className="flex items-center gap-2 py-px">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(c) }} />
          <span className="min-w-0 flex-1 text-ink-2">{c === BENCH ? 'S&P 500' : displayCode(c)}</span>
          <b className={`tabular-nums ${v >= 0 ? 'text-up' : 'text-down'}`}>{fmt(v)}</b>
        </div>
      ))}
    </div>
  )
}
