import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  Cell,
  ComposedChart,
  Rectangle,
  Scatter,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { EarningsTrack, FinancialSeries } from '../../types'
import { useIsCompact } from '../../lib/viewport'
import { Hint } from '../ui/Hint'
import { SkeletonBar } from '../ui/Skeleton'
import { CrosshairBox, crosshairCapture } from './ChartCrosshair'

const INK_MUTED = '#898781'
const HAIRLINE = '#2c2c2a'
const BASELINE = '#383835'
const SURFACE = '#1a1a19'
const BLUE = '#3987e5'
const DOWN = '#d03b3b'
const UP = '#0ca30c'
const INK = '#e7e5e4'
// Pill bars: Recharts clamps a radius to half the bar, so a big number = fully round.
const PILL = 99
const BAR_W = 26
const TRACK = 'rgba(255,255,255,0.035)'
// Gradients (top -> base), in the app's own palette: blue for the figure,
// green for the beat, red for a negative value.
const GRADS = [
  { id: 'fin-blue', top: '#7cc0ff', bottom: '#2a62b8' },
  { id: 'fin-green', top: '#5fe08f', bottom: '#0b8f0b' },
  { id: 'fin-red', top: '#ff8585', bottom: '#a82424' },
]
const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Compact money: $4.16T, $112.0B, $2.4M. Per-share values stay decimal. A
 *  foreign reporter keeps its own currency (NVO files in DKK: 'DKK 79.1B'). */
function money(v: number | null | undefined, perShare = false, sym = '$'): string {
  if (v == null) return '—'
  if (perShare) return `${v < 0 ? '−' : ''}${sym}${Math.abs(v).toFixed(2)}`
  const a = Math.abs(v)
  const sign = v < 0 ? '−' : ''
  if (a >= 1e12) return `${sign}${sym}${(a / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${sign}${sym}${(a / 1e9).toFixed(1)}B`
  if (a >= 1e6) return `${sign}${sym}${(a / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `${sign}${sym}${(a / 1e3).toFixed(1)}K`
  return `${sign}${sym}${a.toFixed(0)}`
}

const symFor = (currency?: string | null) => (!currency || currency === 'USD' ? '$' : `${currency} `)

const pct = (v: number | null | undefined) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`

/** '2025/FY' → '2025'; '2026/Q2' → "'26 Q2". */
function fmtPeriod(p: string): string {
  const [y, tag] = p.split('/')
  if (!tag || tag === 'FY') return y
  return `'${y.slice(2)} ${tag}`
}

const METRICS: { key: string; label: string; perShare?: boolean }[] = [
  { key: 'revenue', label: 'Revenue' },
  { key: 'net_income', label: 'Net income' },
  { key: 'fcf', label: 'Free cash flow' },
  { key: 'ocf', label: 'Operating cash flow' },
  { key: 'eps', label: 'Diluted EPS', perShare: true },
]

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`cursor-pointer rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        on ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
      }`}
    >
      {children}
    </button>
  )
}

/** Revenue / profit / cash-flow history as magnitude bars — one metric at a
 *  time (single axis), with YoY growth in the tooltip and a headline summary.
 *  Basis (year / quarter) is owned by the parent so the data is re-fetched. */
type Row = {
  period: string
  label: string
  value: number
  yoy: number | null
  est?: number | null // consensus for this quarter (tick)
  beat?: boolean | null
  next?: boolean // the not-yet-reported quarter: the bar IS the consensus
  usual?: number | null // consensus x (1 + median past surprise)
  // Stacked drawing of a quarter vs its consensus: `base` up to the lower of
  // actual / estimate, then the beat (green) or the shortfall (red outline).
  base?: number
  beatPart?: number
  missPart?: number
  top?: number | null // where the surprise label sits
  sur?: number | null // surprise, fraction
  pending?: boolean // reported on the earnings release; the statements aren't in yet
  release?: number | null // the release's figure when it differs from the statement
}

/** A short horizontal tick at a Scatter point - the consensus marker. */
const Tick = (color: string, dashed = false) =>
  function TickShape(p: any) {
    if (p.cx == null || p.cy == null) return <g />
    return (
      <line
        x1={p.cx - 7}
        x2={p.cx + 7}
        y1={p.cy}
        y2={p.cy}
        stroke={typeof color === 'function' ? (color as any)(p.payload) : color}
        strokeWidth={dashed ? 2 : 2.5}
        strokeDasharray={dashed ? '3 2' : undefined}
        strokeLinecap="round"
      />
    )
  }

/** The surprise % above a quarter's bar, in the beat / miss colour. */
function SurpriseLabel(p: any) {
  const r = p.payload as Row
  if (p.cx == null || p.cy == null) return <g />
  if (r.next)
    return (
      <text x={p.cx} y={p.cy - 6} textAnchor="middle" fontSize={10} fontWeight={700} fill={BLUE}>
        Est.
      </text>
    )
  if (r.sur == null) return <g />
  const v = r.sur * 100
  return (
    <text x={p.cx} y={p.cy - 6} textAnchor="middle" fontSize={10} fontWeight={700} fill={v >= 0 ? UP : DOWN}>
      {`${v >= 0 ? '+' : '−'}${Math.abs(v) >= 10 ? Math.abs(v).toFixed(0) : Math.abs(v).toFixed(1)}%`}
    </text>
  )
}

/** A bar segment plus the consensus line, drawn at the segment's own width so
 *  the line never pokes out of a thin (phone) bar. `edge` says where the
 *  estimate sits on this segment: its top (base of a beat, top of a shortfall). */
function withEstimate(edge: (r: Row) => boolean) {
  return function EstimateBar(p: any) {
    const r = p.payload as Row
    const h = Number(p.height) || 0
    return (
      <g>
        <Rectangle {...p} />
        {r?.est != null && !r.next && h >= 0 && edge(r) && (
          <line
            x1={p.x + 1}
            x2={p.x + p.width - 1}
            y1={p.y}
            y2={p.y}
            stroke={INK}
            strokeWidth={2.5}
            strokeLinecap="round"
            pointerEvents="none"
          />
        )}
      </g>
    )
  }
}
// base segment: its top is the estimate when there is a beat on top, or when
// actual == estimate (no part at all)
const BaseBar = withEstimate((r) => !!r.beatPart || (!r.beatPart && !r.missPart))
const MissBar = withEstimate((r) => !!r.missPart)

export function FinancialsChart({
  data,
  loading,
  basis,
  onBasis,
  track,
}: {
  data: FinancialSeries | null
  loading: boolean
  basis: 'year' | 'quarter'
  onBasis: (b: 'year' | 'quarter') => void
  /** Earnings Track Record: adds the consensus tick on each quarter's Revenue /
   *  EPS bar (green beat, red miss) and the next quarter as a hatched bar. */
  track?: EarningsTrack | null
}) {
  const [metricKey, setMetricKey] = useState('revenue')
  const metric = METRICS.find((m) => m.key === metricKey) ?? METRICS[0]
  // The bar under the pointer glows and the rest dim (hover / tap).
  const [hover, setHover] = useState<number | null>(null)
  const animate = !prefersReducedMotion()
  // Twelve labels don't fit on a phone: label only the latest quarters there
  // (the tooltip still has every one).
  const compact = useIsCompact()
  const estOn = basis === 'quarter' && !!track && (metricKey === 'revenue' || metricKey === 'eps')
  // Recharts draws a custom Scatter shape at once (its animation only moves the
  // points), so the % labels sat over empty tracks while the bars grew. Mount
  // them once the bars are up (750ms), again on each metric / basis switch.
  const [labelsIn, setLabelsIn] = useState(!animate)
  useEffect(() => {
    if (!animate) return
    setLabelsIn(false)
    const t = setTimeout(() => setLabelsIn(true), 700)
    return () => clearTimeout(t)
  }, [animate, metricKey, basis, data])

  const sym = symFor(data?.currency)
  const rows = useMemo<Row[]>(() => {
    const series = data?.metrics[metricKey] ?? []
    const base: Row[] = series
      .filter((p) => p.value != null)
      .map((p) => ({ period: p.period, label: fmtPeriod(p.period), value: p.value as number, yoy: p.yoy, base: p.value as number }))
    if (!estOn || !track) return base
    const isEps = metricKey === 'eps'
    const byPeriod = new Map(track.reports.map((r) => [r.period, r]))
    for (const row of base) {
      const r = byPeriod.get(row.period.replace('/', ''))
      if (!r) continue
      const est = isEps ? r.eps_est : r.rev_est
      const act = isEps ? r.eps_actual : r.rev_actual
      if (est == null || act == null) continue
      // Consensus EPS is often ADJUSTED while this bar is GAAP diluted EPS: only
      // mark a quarter whose reported figure matches the bar, so the tick and
      // the bar are the same measure.
      if (isEps && Math.abs(act - row.value) > Math.max(0.02, Math.abs(act) * 0.02)) continue
      // ...and not when that GAAP figure is set against an adjusted consensus.
      if (isEps && (r.basis_gap || !track.stats.eps_comparable)) continue
      // Revenue too: a statement figure that isn't the release's (NVO '26 Q1:
      // 96.8B on the statement, 70.1B on the release) would show a fake beat.
      if (!isEps && Math.abs(act - row.value) > Math.abs(act) * 0.02) {
        row.release = act
        continue
      }
      row.est = est
      row.beat = act > est
    }
    // Quarters already reported on the earnings release but not yet in moomoo's
    // statements (they lag days to weeks, more for foreign filers): add them from
    // the release, drawn lighter, so the newest report isn't missing.
    const lastStmt = base.length ? base[base.length - 1].period.replace('/', '') : ''
    const epsOk = track.stats.eps_comparable
    for (const r of [...track.reports].sort((a, b) => (a.period ?? '').localeCompare(b.period ?? ''))) {
      if (!r.period || !/^\d{4}Q[1-4]$/.test(r.period) || r.period <= lastStmt) continue
      if (isEps && (!epsOk || r.basis_gap)) continue
      const act = isEps ? r.eps_actual : r.rev_actual
      if (act == null) continue
      const est = isEps ? r.eps_est : r.rev_est
      const period = `${r.period.slice(0, 4)}/${r.period.slice(4)}`
      const ago = base.find((b) => b.period === `${Number(r.period!.slice(0, 4)) - 1}/${r.period!.slice(4)}`)
      base.push({
        period,
        label: fmtPeriod(period),
        value: act,
        yoy: ago && ago.value > 0 ? (act / ago.value - 1) * 100 : null,
        est: est ?? null,
        beat: est != null ? act > est : null,
        base: act,
        pending: true,
      })
    }
    const n = track.next
    const nEst = n ? (isEps ? n.eps_est : n.rev_est) : null
    // The next quarter only on EPS when past quarters matched (same measure).
    const epsComparable = !isEps || base.some((r) => r.est != null)
    if (n?.period && nEst != null && epsComparable && !base.some((r) => r.period.replace('/', '') === n.period)) {
      const period = `${n.period.slice(0, 4)}/${n.period.slice(4)}`
      base.push({
        period,
        label: fmtPeriod(period),
        value: nEst,
        yoy: isEps ? n.eps_yoy : n.rev_yoy,
        next: true,
        usual: isEps ? n.eps_if_usual : n.rev_if_usual,
      })
    }
    for (const r of base) {
      if (r.est != null && r.value > 0 && r.est > 0 && !r.next) {
        r.base = Math.min(r.value, r.est)
        r.beatPart = r.value > r.est ? r.value - r.est : 0
        r.missPart = r.value < r.est ? r.est - r.value : 0
        r.top = Math.max(r.value, r.est)
        r.sur = (r.value - r.est) / r.est
      } else {
        r.base = r.value
        r.beatPart = 0
        r.missPart = 0
        if (r.next) r.top = Math.max(r.value, r.usual ?? r.value)
      }
    }
    return base
  }, [data, metricKey, estOn, track])

  const reported = useMemo(() => rows.filter((r) => !r.next), [rows])
  const hasNeg = rows.some((r) => r.value < 0)
  const anyEst = rows.some((r) => r.est != null || r.next)

  // Headline: latest value + latest YoY, plus an N-year CAGR when annual and
  // both endpoints are positive (CAGR is meaningless across a sign change).
  const summary = useMemo(() => {
    if (reported.length === 0) return null
    const last = reported[reported.length - 1]
    const first = reported[0]
    let cagr: number | null = null
    if (basis === 'year' && reported.length >= 2 && first.value > 0 && last.value > 0) {
      cagr = (Math.pow(last.value / first.value, 1 / (reported.length - 1)) - 1) * 100
    }
    return { last, spanYears: reported.length - 1, cagr }
  }, [reported, basis])

  const BasisToggle = (
    <div className="inline-flex rounded-full border border-hairline bg-surface p-0.5 text-xs">
      <Chip on={basis === 'year'} onClick={() => onBasis('year')}>
        By year
      </Chip>
      <Chip on={basis === 'quarter'} onClick={() => onBasis('quarter')}>
        By quarter
      </Chip>
    </div>
  )

  return (
    <div
      className="h-full rounded-xl border border-hairline bg-surface p-5"
      style={{ backgroundImage: 'radial-gradient(120% 70% at 50% 0%, rgba(57,135,229,0.07), transparent 60%)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {METRICS.map((m) => (
            <Chip key={m.key} on={m.key === metricKey} onClick={() => setMetricKey(m.key)}>
              {m.label}
            </Chip>
          ))}
        </div>
        {BasisToggle}
      </div>

      {summary && (
        <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-lg font-semibold tabular-nums">
            {money(summary.last.value, metric.perShare, sym)}
          </span>
          <span className="text-xs text-ink-muted">latest ({fmtPeriod(summary.last.period)})</span>
          {summary.last.yoy != null && (
            <span
              className={`text-xs font-semibold tabular-nums ${
                summary.last.yoy >= 0 ? 'text-up' : 'text-down'
              }`}
            >
              {pct(summary.last.yoy)} YoY
            </span>
          )}
          {(() => {
            const lr = reported[reported.length - 1]
            return lr?.sur != null ? (
              <span className={`text-xs font-semibold tabular-nums ${lr.sur >= 0 ? 'text-up' : 'text-down'}`}>
                · {lr.sur >= 0 ? 'beat' : 'missed'} consensus {lr.sur >= 0 ? '+' : '−'}
                {Math.abs(lr.sur * 100).toFixed(1)}%
              </span>
            ) : null
          })()}
          {summary.cagr != null && (
            <span className="text-xs text-ink-muted">
              · {summary.spanYears}y CAGR{' '}
              <b className={summary.cagr >= 0 ? 'text-up' : 'text-down'}>{pct(summary.cagr)}</b>
            </span>
          )}
        </div>
      )}

      {loading ? (
        <SkeletonBar className="mt-4 h-64 w-full" />
      ) : reported.length === 0 ? (
        <p className="py-16 text-center text-sm text-ink-muted">
          No financial statements available for this security.
        </p>
      ) : (
        <div className="mt-4 h-64 w-full">
          <CrosshairBox fmt={(v) => money(v, metric.perShare, sym)} axisSide="right">
            {(geomRef) => (
          <ResponsiveContainer debounce={80}>
            <ComposedChart
              // a new metric / basis replays the grow-in animation
              key={`${metricKey}-${basis}`}
              data={rows}
              margin={{ top: 14, right: 8, bottom: 0, left: 0 }}
              onMouseMove={(st: any) => {
                const i = st?.activeTooltipIndex
                setHover(i == null || i === '' ? null : Number(i))
              }}
              onMouseLeave={() => setHover(null)}
            >
              <defs>
                {GRADS.map((g) => (
                  <linearGradient key={g.id} id={g.id} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={g.top} />
                    <stop offset="100%" stopColor={g.bottom} />
                  </linearGradient>
                ))}
                <filter id="fin-glow" x="-60%" y="-20%" width="220%" height="140%">
                  <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#7cc0ff" floodOpacity="0.55" />
                </filter>
                <pattern id="fin-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="6" height="6" fill={BLUE} fillOpacity={0.12} />
                  <line x1="0" y1="0" x2="0" y2="6" stroke={BLUE} strokeWidth="2" strokeOpacity={0.55} />
                </pattern>
              </defs>
              <CartesianGrid stroke={HAIRLINE} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: INK_MUTED, fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: BASELINE }}
                interval="preserveStartEnd"
                minTickGap={16}
              />
              <YAxis
                orientation="right"
                tick={{ fill: INK_MUTED, fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={54}
                tickFormatter={(v: number) => money(v, metric.perShare, sym)}
              />
              {hasNeg && <ReferenceLine y={0} stroke={BASELINE} />}
              <Tooltip
                cursor={false}
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const r = payload[0].payload as Row
                  const sur = r.est != null && r.est !== 0 ? ((r.value - r.est) / Math.abs(r.est)) * 100 : null
                  return (
                    <div
                      style={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}` }}
                      className="rounded-lg px-3 py-2 text-xs"
                    >
                      <div className="mb-1 font-semibold text-ink">
                        {fmtPeriod(r.period)}
                        {r.next && <span className="ml-1 font-normal text-ink-muted">· not reported yet</span>}
                        {r.pending && <span className="ml-1 font-normal text-ink-muted">· from the earnings release</span>}
                      </div>
                      <div className="tabular-nums text-ink-2">
                        {r.next ? 'Consensus' : metric.label}: <b>{money(r.value, metric.perShare, sym)}</b>
                      </div>
                      {r.est != null && (
                        <div className="tabular-nums text-ink-2">
                          Consensus {money(r.est, metric.perShare, sym)} ·{' '}
                          <b className={r.beat ? 'text-up' : 'text-down'}>
                            {r.beat ? 'Beat' : 'Miss'} {sur != null && `${sur > 0 ? '+' : ''}${sur.toFixed(1)}%`}
                          </b>
                        </div>
                      )}
                      {r.pending && <div className="text-ink-muted">moomoo's statements don't have this quarter yet</div>}
                      {r.release != null && (
                        <div className="text-ink-muted">
                          Release said {money(r.release, metric.perShare, sym)}: a different basis, so no consensus check
                        </div>
                      )}
                      {r.next && r.usual != null && (
                        <div className="tabular-nums text-ink-muted">
                          If it beats by its usual margin: <b className="text-ink-2">{money(r.usual, metric.perShare, sym)}</b>
                        </div>
                      )}
                      {r.yoy != null && (
                        <div className={`tabular-nums ${r.yoy >= 0 ? 'text-up' : 'text-down'}`}>
                          {pct(r.yoy)} YoY
                        </div>
                      )}
                    </div>
                  )
                }}
              />
              <Bar
                dataKey="base"
                stackId="v"
                maxBarSize={BAR_W}
                shape={BaseBar}
                background={{ fill: TRACK, radius: PILL } as any}
                isAnimationActive={animate}
                animationDuration={750}
                animationEasing="ease-out"
              >
                {rows.map((r, i) => {
                  const dim = hover != null && hover !== i
                  const glow = hover === i ? 'url(#fin-glow)' : undefined
                  return r.next ? (
                    <Cell
                      key={r.period}
                      fill="url(#fin-hatch)"
                      stroke={BLUE}
                      strokeDasharray="4 3"
                      strokeWidth={1.5}
                      radius={PILL as any}
                      fillOpacity={dim ? 0.45 : 1}
                      filter={glow}
                    />
                  ) : (
                    <Cell
                      key={r.period}
                      fill={r.value < 0 ? 'url(#fin-red)' : 'url(#fin-blue)'}
                      // round at both ends alone; only the bottom when a beat / shortfall sits on top
                      radius={(r.beatPart || r.missPart ? [0, 0, PILL, PILL] : PILL) as any}
                      // lighter, but no dashed edge: that's the next-quarter estimate's look
                      fillOpacity={(dim ? 0.35 : 1) * (r.pending ? 0.6 : 1)}
                      filter={glow}
                      style={{ transition: 'fill-opacity 160ms ease' }}
                    />
                  )
                })}
              </Bar>
              {anyEst && (
                <Bar
                  dataKey="beatPart"
                  stackId="v"
                  radius={[PILL, PILL, 0, 0]}
                  maxBarSize={BAR_W}
                  isAnimationActive={animate}
                  animationDuration={750}
                  animationEasing="ease-out"
                >
                  {rows.map((r, i) => (
                    <Cell
                      key={r.period}
                      fill="url(#fin-green)"
                      fillOpacity={hover != null && hover !== i ? 0.35 : 1}
                      style={{ transition: 'fill-opacity 160ms ease' }}
                    />
                  ))}
                </Bar>
              )}
              {anyEst && (
                <Bar
                  dataKey="missPart"
                  stackId="v"
                  fill={DOWN}
                  fillOpacity={0.18}
                  stroke={DOWN}
                  strokeDasharray="3 2"
                  strokeWidth={1.5}
                  radius={[PILL, PILL, 0, 0]}
                  maxBarSize={BAR_W}
                  shape={MissBar}
                  isAnimationActive={animate}
                  animationDuration={750}
                  animationEasing="ease-out"
                />
              )}
              {anyEst && labelsIn && (
                <Scatter
                  dataKey="top"
                  shape={(p: any) => {
                    if (!compact) return <SurpriseLabel {...p} />
                    const r = p.payload as Row
                    if (r.next) return <g />
                    const back = reported.length - 1 - p.index // 0 = latest reported quarter
                    return back >= 0 && back % 2 === 0 && back <= 6 ? <SurpriseLabel {...p} /> : <g />
                  }}
                  isAnimationActive={false}
                />
              )}
              {anyEst && labelsIn && (
                <Scatter dataKey="usual" shape={Tick(INK, true)} isAnimationActive={false} />
              )}
              {crosshairCapture(geomRef)}
            </ComposedChart>
          </ResponsiveContainer>
            )}
          </CrosshairBox>
        </div>
      )}

      {anyEst && (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3.5 rounded" style={{ background: INK }} /> consensus estimate
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-3 rounded-sm" style={{ background: UP }} /> beat by
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-3 rounded-sm border border-dashed" style={{ borderColor: DOWN, background: `${DOWN}2e` }} /> missed by
          </span>
          <span>% = surprise</span>
          {rows.some((r) => r.pending) && (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-3 rounded-sm" style={{ background: BLUE, opacity: 0.6 }} />
              lighter = reported, from the earnings release (moomoo&apos;s statements not in yet)
            </span>
          )}
          {rows.some((r) => r.next) && (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-3 rounded-sm border border-dashed" style={{ borderColor: BLUE, background: `${BLUE}22` }} />
              next quarter consensus · dashed = its usual beat
            </span>
          )}
        </p>
      )}
      {track && basis === 'year' && (metricKey === 'revenue' || metricKey === 'eps') && (
        <p className="mt-2 text-[11px] text-ink-muted">By quarter shows each report vs consensus and the next quarter's estimate.</p>
      )}
      <Hint className="mt-2">
        Source: moomoo financial statements{data?.currency ? ` · ${data.currency}` : ''}. YoY =
        change vs. the same period a year earlier.
      </Hint>
    </div>
  )
}
