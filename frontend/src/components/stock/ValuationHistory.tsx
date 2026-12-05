import { useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { getComparePrices, getValuationLines, loadCompareHistory, type ValuationLines } from '../../api/client'
import type { ValuationData } from '../../types'
import { Panel, type StockExtrasState } from './MoreData'

/* Valuation History: is this stock cheap against ITSELF? Up to six measures
 * on one chart over 1-10 years:
 *   P/E, P/S, P/B  moomoo's own daily history (get_valuation_detail, ten
 *                  years, sampled weekly) with its sector's line
 *   P/CF, P/FCF    rebuilt weekly from the saved 40 quarters of statements
 *   Div Yield      trailing year's dividends / price, from saved data
 * One y-axis, never three (three scales make lines look close that aren't):
 *   vs Own Median  each line as % above / below its own median in the window,
 *                  so every measure reads the same way: below 0 = cheaper
 *   Percentile     0-100, where each week sat in the window's range
 *   Actual         one measure's real values, its median ± 1 SD and sector
 * Dividend yield is the one where HIGHER means cheaper, so the two relative
 * views flip it (said on its chip) to keep "down = cheaper" for every line.
 * Under it, a Business pane (revenue / EPS growth, a margin or ROIC, stepping
 * once a quarter when reported) answers "did it get cheap because the business
 * slowed?", and a price pane (log scale); all three share one crosshair. */

type MetricId = 'PE' | 'PS' | 'PB' | 'pocf' | 'pfcf' | 'dy'
type BizId = 'rev_g' | 'eps_g' | 'gm' | 'om' | 'nm' | 'roic' | 'off'
const BIZ: { id: BizId; label: string; what: string }[] = [
  { id: 'rev_g', label: 'Revenue Growth', what: 'the last 12 months of sales vs the 12 before' },
  { id: 'eps_g', label: 'EPS Growth', what: 'the last 12 months of earnings per share vs the 12 before' },
  { id: 'gm', label: 'Gross Margin', what: 'sales left after the cost of goods' },
  { id: 'om', label: 'Op Margin', what: 'sales left after running costs' },
  { id: 'nm', label: 'Net Margin', what: 'sales left as profit' },
  { id: 'roic', label: 'ROIC', what: 'profit on the money invested in the business' },
  { id: 'off', label: 'Off', what: '' },
]
const BIZ_COLOR = '#2dd4bf'
type View = 'rel' | 'pct' | 'actual'
type Pt = { d: string; v: number | null; sector?: number | null }

const METRICS: { id: MetricId; label: string; color: string; what: string; unit: 'x' | '%' }[] = [
  { id: 'PE', label: 'P/E', color: '#4f9cf0', what: 'price ÷ the last 12 months of earnings', unit: 'x' },
  { id: 'PS', label: 'P/S', color: '#f59e0b', what: 'price ÷ the last 12 months of sales', unit: 'x' },
  { id: 'PB', label: 'P/B', color: '#a78bfa', what: 'price ÷ book value (assets minus debts)', unit: 'x' },
  { id: 'pocf', label: 'P/CF', color: '#ec4899', what: 'price ÷ the last 12 months of operating cash flow', unit: 'x' },
  { id: 'pfcf', label: 'P/FCF', color: '#22d3ee', what: 'price ÷ the last 12 months of free cash flow', unit: 'x' },
  { id: 'dy', label: 'Div Yield', color: '#a3e635', what: "the last year's dividends ÷ price (higher = cheaper)", unit: '%' },
]
const MOOMOO = ['PE', 'PS', 'PB'] as const
const WINDOWS = [
  { id: '1Y', years: 1 },
  { id: '3Y', years: 3 },
  { id: '5Y', years: 5 },
  { id: '10Y', years: 10 },
] as const
type WindowId = (typeof WINDOWS)[number]['id']
const VIEWS: { id: View; label: string; tip: string }[] = [
  { id: 'rel', label: 'vs Own Median', tip: 'Each measure as % above or below its own median in this window. Below 0 = cheaper than usual.' },
  { id: 'pct', label: 'Percentile', tip: 'Where each week sat in the window: 0 = the cheapest it got, 100 = the dearest.' },
  { id: 'actual', label: 'Actual', tip: 'One measure in its real units, with its median, ± 1 standard deviation and its sector.' },
]

const LS = 'stock.valHistory'
const readPrefs = (): { on?: MetricId[]; view?: View; win?: WindowId; biz?: BizId } => {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}')
  } catch {
    return {}
  }
}

/** Monday of the date's week: moomoo's every-5th-day points and our Friday
 *  closes land on the same row. */
function weekKey(d: string): string {
  const t = new Date(`${d}T00:00:00Z`)
  const dow = (t.getUTCDay() + 6) % 7
  return new Date(t.getTime() - dow * 86_400_000).toISOString().slice(0, 10)
}
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const fmtV = (v: number, unit: 'x' | '%') => (unit === '%' ? `${v.toFixed(2)}%` : v >= 100 ? v.toFixed(0) : v.toFixed(1))

export function ValuationHistoryPanel({ x, code }: { x: StockExtrasState; code: string }) {
  const saved = x.data?.valuation
  // a copy saved before the ten-year history was read: fetch it once, quietly
  const needsLong = !!saved && !saved.data.empty && !Object.values(saved.data.by ?? {}).some((o) => o?.long)
  useEffect(() => {
    if (needsLong && !x.busy.has('valuation')) void x.check(['valuation'], true)
  }, [needsLong, code]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Panel<ValuationData>
      x={x}
      kinds={['valuation']}
      saved={saved}
      title="Valuation History"
      term="discount-premium"
      tip={
        'Is it cheap against its own past?\nP/E, P/S, P/B: **moomoo**, ten years, with the sector line\nP/CF, P/FCF: rebuilt from the saved quarterly statements\nDiv Yield: last year\'s dividends ÷ price\nvs Own Median: below 0 = cheaper than usual for this stock\nPercentile: 0 = the cheapest it got in the window'
      }
      prompt="Compare today's valuation with its own past ten years and its sector."
    >
      {(base) => <Body base={base} code={code} />}
    </Panel>
  )
}

function Body({ base, code }: { base: ValuationData; code: string }) {
  const prefs = useMemo(readPrefs, [])
  const [view, setView] = useState<View>(prefs.view ?? 'rel')
  const [win, setWin] = useState<WindowId>(prefs.win ?? '10Y')
  const [on, setOn] = useState<MetricId[]>(prefs.on?.length ? prefs.on : ['PE', 'PS', 'PB', 'pocf'])
  const [solo, setSolo] = useState<MetricId>(prefs.on?.[0] ?? 'PE')
  const [biz, setBiz] = useState<BizId>(prefs.biz ?? 'rev_g')
  useEffect(() => {
    try {
      localStorage.setItem(LS, JSON.stringify({ on, view, win, biz }))
    } catch {
      /* private mode */
    }
  }, [on, view, win, biz])

  const [lines, setLines] = useState<ValuationLines | null>(null)
  const [price, setPrice] = useState<[string, number][] | null>(null)
  const [loadingStmts, setLoadingStmts] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    getValuationLines(code)
      .then((d) => alive && setLines(d))
      .catch(() => alive && setLines({ code, series: {}, statements: false }))
    getComparePrices([code])
      .then((d) => alive && setPrice(d.series[code]?.points ?? []))
      .catch(() => alive && setPrice([]))
    return () => {
      alive = false
    }
  }, [code, tick])
  const loadStatements = async () => {
    setLoadingStmts(true)
    try {
      await loadCompareHistory(code)
      setTick((t) => t + 1)
    } finally {
      setLoadingStmts(false)
    }
  }

  // every measure as points (multiples at or below 0 = a loss: no reading)
  const raw = useMemo(() => {
    const out: Partial<Record<MetricId, Pt[]>> = {}
    for (const id of MOOMOO) {
      const o = base.by?.[id] ?? (base.metric === id ? base : null)
      if (!o) continue
      const pts: Pt[] = o.long?.history ?? o.history
      out[id] = pts.map((p) => ({ d: p.d, v: p.v != null && p.v > 0 ? p.v : null, sector: p.sector }))
    }
    for (const id of ['pocf', 'pfcf', 'dy'] as const) {
      const s = lines?.series[id]
      if (s?.length) out[id] = s.map(([d, v]) => ({ d, v: v != null && (id === 'dy' ? v >= 0 : v > 0) ? v : null }))
    }
    return out
  }, [base, lines])
  const have = METRICS.filter((m) => raw[m.id]?.some((p) => p.v != null))
  const years = WINDOWS.find((w) => w.id === win)!.years
  const from = new Date(Date.now() - years * 365.25 * 86_400_000).toISOString().slice(0, 10)
  const shown = view === 'actual' ? have.filter((m) => m.id === solo).slice(0, 1) : have.filter((m) => on.includes(m.id))
  const soloM = have.find((m) => m.id === solo) ?? have[0]

  // per measure: the window's values, median, mean ± 1 SD, today's cheapness
  const stats = useMemo(() => {
    const out: Partial<Record<MetricId, { vals: number[]; med: number; mean: number; sd: number; now: number | null; cheaper: number | null; sector: number | null }>> = {}
    for (const m of have) {
      const pts = (raw[m.id] ?? []).filter((p) => p.d >= from)
      const vals = pts.map((p) => p.v).filter((v): v is number => v != null)
      if (vals.length < 4) continue
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length)
      const last = [...pts].reverse().find((p) => p.v != null)
      const now = last?.v ?? null
      // share of the window's weeks that were DEARER than today (a yield: lower)
      const cheaper = now == null ? null : (vals.filter((v) => (m.id === 'dy' ? v < now : v > now)).length / vals.length) * 100
      const sector = [...pts].reverse().find((p) => p.sector != null)?.sector ?? null
      out[m.id] = { vals, med: median(vals), mean, sd, now, cheaper, sector }
    }
    return out
  }, [raw, have.map((m) => m.id).join(), from]) // eslint-disable-line react-hooks/exhaustive-deps

  // one row per week: each shown measure in the view's units, + the price
  const rows = useMemo(() => {
    const by = new Map<string, Record<string, number | string | null>>()
    const row = (d: string) => {
      const k = weekKey(d)
      let r = by.get(k)
      if (!r) by.set(k, (r = { k, d }))
      if (d > String(r.d)) r.d = d
      return r
    }
    for (const m of shown) {
      const st = stats[m.id]
      if (!st) continue
      const sorted = [...st.vals].sort((a, b) => a - b)
      for (const p of raw[m.id] ?? []) {
        if (p.d < from) continue
        const r = row(p.d)
        r[`${m.id}_v`] = p.v
        if (p.v == null) {
          r[m.id] = null
          continue
        }
        if (view === 'actual') {
          r[m.id] = p.v
          if (p.sector != null) r.sector = p.sector
        } else if (view === 'rel') {
          const rel = (p.v / st.med - 1) * 100
          r[m.id] = Math.round((m.id === 'dy' ? -rel : rel) * 10) / 10
        } else {
          // rank in the window: 0 = cheapest week
          let lo = 0
          while (lo < sorted.length && sorted[lo] < p.v) lo++
          const rank = (lo / Math.max(1, sorted.length - 1)) * 100
          r[m.id] = Math.round(m.id === 'dy' ? 100 - rank : rank)
        }
      }
    }
    for (const [d, c] of price ?? []) if (d >= from) row(d).px = c
    const out = [...by.values()].sort((a, b) => String(a.k).localeCompare(String(b.k)))
    // the business line steps: each quarter's figure holds until the next report
    const q = biz !== 'off' ? (lines?.business?.[biz] ?? []) : []
    let j = -1
    let carry: number | null = null
    for (const r of out) {
      while (j + 1 < q.length && weekKey(q[j + 1][0]) <= String(r.k)) carry = q[++j][1]
      r.biz = carry
    }
    return out
  }, [shown.map((m) => m.id).join(), stats, raw, view, price, from, biz, lines]) // eslint-disable-line react-hooks/exhaustive-deps
  const bizM = BIZ.find((b) => b.id === biz)!
  const bizHave = BIZ.filter((b) => b.id === 'off' || (lines?.business?.[b.id]?.length ?? 0) > 0)
  const bizOn = biz !== 'off' && rows.some((r) => typeof r.biz === 'number')

  const cheapCount = have.filter((m) => on.includes(m.id) && (stats[m.id]?.cheaper ?? 0) >= 60).length
  const dearCount = have.filter((m) => on.includes(m.id) && stats[m.id]?.cheaper != null && stats[m.id]!.cheaper! <= 40).length
  const counted = have.filter((m) => on.includes(m.id) && stats[m.id]?.cheaper != null).length
  const yearTick = (d: string) => (years <= 1 ? `${d.slice(5, 7)}/${d.slice(2, 4)}` : d.slice(0, 4))
  const st = soloM ? stats[soloM.id] : undefined
  const unitFmt = (v: number) => (view === 'rel' ? `${v > 0 ? '+' : ''}${v.toFixed(0)}%` : view === 'pct' ? `${v.toFixed(0)}` : soloM ? fmtV(v, soloM.unit) : String(v))

  const seg = (onState: boolean) => `cursor-pointer rounded-full px-2.5 py-0.5 font-semibold transition ${onState ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'}`
  const toggle = (id: MetricId) => {
    if (view === 'actual') return setSolo(id)
    setOn((cur) => (cur.includes(id) ? (cur.length > 1 ? cur.filter((x) => x !== id) : cur) : [...cur, id]))
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* controls: view, window */}
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <div className="inline-flex rounded-full border border-hairline bg-page p-0.5" role="group" aria-label="Chart view">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" title={v.tip} aria-pressed={view === v.id} onClick={() => setView(v.id)} className={seg(view === v.id)}>
              {v.label}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-full border border-hairline bg-page p-0.5" role="group" aria-label="Window">
          {WINDOWS.map((w) => (
            <button key={w.id} type="button" aria-pressed={win === w.id} onClick={() => setWin(w.id)} className={seg(win === w.id)}>
              {w.id}
            </button>
          ))}
        </div>
        {counted > 0 && view !== 'actual' && (
          <span
            className={`ml-auto rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${cheapCount > dearCount ? 'border-up/40 bg-up/10 text-up' : dearCount > cheapCount ? 'border-down/40 bg-down/10 text-down' : 'border-hairline text-ink-2'}`}
            title="A measure counts as cheap when today is cheaper than at least 60% of the window's weeks, dear when at most 40%"
          >
            {cheapCount} of {counted} say cheap{dearCount ? ` · ${dearCount} dear` : ''}
          </span>
        )}
      </div>

      {/* the measures: chips double as the legend and the today-tiles */}
      <div className="grid grid-cols-2 gap-1.5 @xl/stock:grid-cols-3 @4xl/stock:grid-cols-6">
        {METRICS.map((m) => {
          const s = stats[m.id]
          const avail = have.some((h) => h.id === m.id)
          const active = avail && (view === 'actual' ? soloM?.id === m.id : on.includes(m.id))
          const needsLoad = !avail && (m.id === 'pocf' || m.id === 'pfcf') && lines && !lines.statements
          return (
            <button
              key={m.id}
              type="button"
              disabled={!avail}
              aria-pressed={active}
              onClick={() => toggle(m.id)}
              title={`${m.label} = ${m.what}${m.id === 'dy' && view !== 'actual' ? '. Flipped on this view so down = cheaper, like the others.' : ''}`}
              className={`min-w-0 rounded-xl border px-2.5 py-1.5 text-left transition ${
                active ? 'bg-surface shadow-sm' : 'border-hairline bg-page/40 opacity-60 hover:opacity-90'
              } ${avail ? 'cursor-pointer' : 'cursor-default'}`}
              style={active ? { borderColor: `${m.color}88`, background: `linear-gradient(160deg, ${m.color}1c, transparent 70%)` } : undefined}
            >
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: m.color }} />
                <span className="text-[11.5px] font-bold text-ink-2">
                  {m.label}
                  {m.id === 'dy' && view !== 'actual' && <span className="ml-0.5 font-normal text-ink-muted">↕</span>}
                </span>
                {s?.now != null && <span className="ml-auto text-[12.5px] font-black tabular-nums text-ink">{fmtV(s.now, m.unit)}</span>}
              </span>
              {s?.cheaper != null ? (
                <span className={`block truncate text-[10.5px] tabular-nums ${s.cheaper >= 60 ? 'text-up' : s.cheaper <= 40 ? 'text-down' : 'text-ink-muted'}`}>
                  Cheaper than {s.cheaper.toFixed(0)}% of {win}
                </span>
              ) : needsLoad ? (
                <span
                  role="link"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (!loadingStmts) void loadStatements()
                  }}
                  className="block cursor-pointer truncate text-[10.5px] font-semibold text-warn hover:underline"
                  title="Fetch 10 years of quarterly statements from moomoo (3 paced calls, about 12 s; not the price-history quota)"
                >
                  {loadingStmts ? 'Loading…' : 'Load statements'}
                </span>
              ) : (
                <span className="block truncate text-[10.5px] text-ink-muted">{m.id === 'dy' && lines ? 'No dividend' : !avail ? 'No data' : 'Too little history'}</span>
              )}
            </button>
          )
        })}
      </div>

      {/* the chart + the price pane, one crosshair */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="relative h-60 min-h-60 flex-1 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} syncId={`vh-${code}`} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--color-hairline)" vertical={false} strokeDasharray="2 4" />
              {view === 'actual' && st && <ReferenceArea y1={Math.max(0, st.mean - st.sd)} y2={st.mean + st.sd} fill={soloM!.color} fillOpacity={0.08} stroke="none" />}
              {view === 'actual' && st && <ReferenceLine y={st.med} stroke={soloM!.color} strokeOpacity={0.6} strokeDasharray="4 3" />}
              {view === 'rel' && <ReferenceLine y={0} stroke="var(--color-edge)" strokeWidth={1.5} />}
              {view === 'pct' && <ReferenceArea y1={0} y2={20} fill="#0ca30c" fillOpacity={0.06} stroke="none" />}
              {view === 'pct' && <ReferenceArea y1={80} y2={100} fill="#d03b3b" fillOpacity={0.06} stroke="none" />}
              <XAxis dataKey="k" hide />
              <YAxis
                domain={view === 'pct' ? [0, 100] : ['auto', 'auto']}
                ticks={view === 'pct' ? [0, 20, 50, 80, 100] : undefined}
                tickFormatter={unitFmt}
                tick={{ fill: 'var(--color-ink-muted)', fontSize: 10.5 }}
                axisLine={false}
                tickLine={false}
                width={44}
              />
              <Tooltip content={<Tip view={view} shown={shown} biz={bizOn ? bizM.label : null} />} cursor={{ stroke: 'var(--color-edge)' }} />
              {view === 'actual' && <Line dataKey="sector" stroke="var(--color-ink-muted)" strokeWidth={1.2} strokeDasharray="5 4" dot={false} connectNulls isAnimationActive={false} />}
              {shown.map((m) => (
                <Line key={m.id} dataKey={m.id} stroke={m.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
          {view === 'rel' && (
            <span className="pointer-events-none absolute bottom-1 left-12 text-[10.5px] font-semibold text-up/80">↓ cheaper than usual</span>
          )}
        </div>
        {/* the business behind the multiple: its own small chart and axis */}
        <div className="flex flex-wrap items-center gap-1 border-t border-hairline/60 pt-1.5 text-[11px]">
          <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">Business</span>
          {bizHave.map((b) => (
            <button
              key={b.id}
              type="button"
              aria-pressed={biz === b.id}
              onClick={() => setBiz(b.id)}
              title={b.what ? `${b.label}: ${b.what}. Steps once a quarter, when reported.` : 'Hide the business pane'}
              className={`cursor-pointer rounded-full px-2 py-0.5 font-semibold transition ${biz === b.id ? 'bg-[#2dd4bf]/15 text-[#2dd4bf]' : 'text-ink-muted hover:text-ink-2'}`}
            >
              {b.label}
            </button>
          ))}
          {bizHave.length <= 1 && lines && !lines.statements && <span className="text-ink-muted">Load statements (on the P/CF chip) to see the business.</span>}
        </div>
        {bizOn && (
          <div className="h-24">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} syncId={`vh-${code}`} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--color-hairline)" vertical={false} strokeDasharray="2 4" />
                {(biz === 'rev_g' || biz === 'eps_g') && <ReferenceLine y={0} stroke="var(--color-edge)" />}
                <XAxis dataKey="k" hide />
                <YAxis
                  domain={['auto', 'auto']}
                  tickFormatter={(v: number) => `${v.toFixed(0)}%`}
                  tick={{ fill: 'var(--color-ink-muted)', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                  tickCount={3}
                />
                <Tooltip content={() => null} cursor={{ stroke: 'var(--color-edge)' }} />
                <Line dataKey="biz" type="stepAfter" stroke={BIZ_COLOR} strokeWidth={1.8} dot={false} connectNulls isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        {/* price, on its own small chart (one axis per chart, shared dates) */}
        <div className="h-20 border-t border-hairline/60">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} syncId={`vh-${code}`} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
              <XAxis
                dataKey="k"
                tickFormatter={yearTick}
                interval="preserveStartEnd"
                minTickGap={36}
                tick={{ fill: 'var(--color-ink-muted)', fontSize: 10.5 }}
                axisLine={false}
                tickLine={false}
              />
              {/* log: a stock that grew 20x isn't a flat line for its first years */}
              <YAxis
                scale="log"
                domain={['dataMin', 'dataMax']}
                allowDataOverflow
                tickFormatter={(v: number) => `$${v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v >= 10 ? v.toFixed(0) : v.toFixed(1)}`}
                tick={{ fill: 'var(--color-ink-muted)', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                width={44}
                tickCount={3}
              />
              <Tooltip content={() => null} cursor={{ stroke: 'var(--color-edge)' }} />
              <Line dataKey="px" stroke="var(--color-ink-2)" strokeWidth={1.4} dot={false} connectNulls isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <p className="text-[11px] text-ink-muted">
        {view === 'actual' && soloM && st
          ? `${soloM.label}: ${soloM.what}. Dashed line = its ${win} median (${fmtV(st.med, soloM.unit)}), shaded = ± 1 SD${st.sector != null ? `, grey dashed = ${base.sector ?? 'sector'} (${fmtV(st.sector, soloM.unit)} now)` : ''}.`
          : view === 'rel'
            ? `Each line is % above or below its own ${win} median; below 0 = cheaper than usual. Div Yield is flipped so down = cheaper too. Price below.`
            : `0 = the cheapest week in the ${win} window, 100 = the dearest (green and red bands = the bottom and top fifth). Price below.`}
        {' '}P/E, P/S, P/B: moomoo · P/CF, P/FCF, yield: saved statements and prices.
      </p>
    </div>
  )
}

function Tip({
  active,
  payload,
  view,
  shown,
  biz,
}: {
  active?: boolean
  payload?: { payload?: Record<string, unknown> }[]
  view: View
  shown: typeof METRICS
  /** the business pane's label, when it's on */
  biz: string | null
}) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload ?? {}
  return (
    <div className="pointer-events-none min-w-[11rem] rounded-xl border border-edge bg-surface/95 px-3 py-2 text-[12px] shadow-2xl backdrop-blur">
      <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">Week of {String(r.d)}</div>
      {shown.map((m) => {
        const v = r[`${m.id}_v`] as number | null | undefined
        const shownV = r[m.id] as number | null | undefined
        return (
          <div key={m.id} className="flex items-center gap-2 py-px">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: m.color }} />
            <span className="min-w-0 flex-1 text-ink-2">{m.label}</span>
            <b className="tabular-nums text-ink">{v != null ? fmtV(v, m.unit) : '-'}</b>
            {view !== 'actual' && shownV != null && (
              <span className={`w-12 text-right tabular-nums ${view === 'rel' ? (shownV < 0 ? 'text-up' : 'text-down') : shownV <= 40 ? 'text-up' : shownV >= 60 ? 'text-down' : 'text-ink-muted'}`}>
                {view === 'rel' ? `${shownV > 0 ? '+' : ''}${shownV.toFixed(0)}%` : `P${shownV}`}
              </span>
            )}
          </div>
        )
      })}
      {typeof r.sector === 'number' && view === 'actual' && <div className="mt-0.5 text-[11px] text-ink-muted">Sector {(r.sector as number).toFixed(1)}</div>}
      {biz && typeof r.biz === 'number' && (
        <div className="mt-0.5 flex items-center gap-2 border-t border-hairline pt-0.5 text-[11px]">
          <span className="h-0.5 w-2 shrink-0 rounded-full" style={{ background: BIZ_COLOR }} />
          <span className="flex-1 text-ink-muted">{biz}</span>
          <b className="tabular-nums text-ink-2">{(r.biz as number).toFixed(1)}%</b>
        </div>
      )}
      {typeof r.px === 'number' && <div className="mt-0.5 border-t border-hairline pt-0.5 text-[11px] text-ink-muted">Price ${(r.px as number).toFixed(2)}</div>}
    </div>
  )
}
