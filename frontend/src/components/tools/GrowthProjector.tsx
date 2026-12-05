import { useEffect, useMemo, useRef, useState } from 'react'
import { getAccountSummary, getCashFlow, getHistoryCodes, getPositions, getSourcePortfolio, getSourcePortfolios, getToolReturns } from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { useCurrency } from '../../lib/currency'
import { displayCode } from '../../lib/format'
import {
  bootstrap,
  compact,
  mixMonthly,
  seriesStats,
  impliedRate,
  money,
  monthsToGoal,
  monthsUntilEmpty,
  project,
  retiring,
  real,
  replay,
  replayFixed,
  type GrowthInputs,
} from '../../lib/growth'
import type { Account, AssetReturns, CashFlowSummary, HistoryCode, MonthlyReturn, Position, SourcePortfolio } from '../../types'
import { SearchableSelect } from '../ui/SearchableSelect'
import { InfoTip } from '../ui/Tooltip'
import { GrowthChart, type LineSeries } from './GrowthChart'
import { longRunSp, type LongRun } from '../../lib/spHistory'
import { HoldingsSummary, MixEditor } from './MixEditor'
import { LumpVsDca } from './LumpVsDca'
import { DEFAULT_SCENARIOS, META, SCENARIOS, type ScenarioKind, type ScenarioState } from './scenarios'

/* Tools → Growth Projector: "if my money sat here for N years, what would it
 * become?" — the same start + monthly DCA run through every scenario at once
 * (S&P long-run, SPY measured, one stock, a source's calls, bank, cash, a
 * custom rate). Three views: Projection (fixed rates), Range (re-drawn
 * history, how wide the outcomes are) and Real Past (what this plan actually
 * did over the saved history). The maths is lib/growth.ts; measured inputs are
 * backend services/growth_tools.py (saved candles only, no moomoo quota). */

interface Inputs {
  start: number
  monthly: number
  years: number
  stepUp: number // % / yr
  fee: number // % / yr
  inflation: number // % / yr
  realMoney: boolean
  goal: number
  /** Retirement: stop investing after `retireAt` years, then take `withdraw` a month. */
  retire: boolean
  retireAt: number
  withdraw: number
  /** Raise each year's withdrawal by the inflation rate. */
  withdrawInfl: boolean
}

const DEFAULT_INPUTS: Inputs = {
  start: 10000,
  monthly: 100,
  years: 20,
  stepUp: 0,
  fee: 0,
  inflation: 2.5,
  realMoney: false,
  goal: 1_000_000,
  retire: false,
  retireAt: 20,
  withdraw: 2000,
  withdrawInfl: true,
}
type View = 'projection' | 'range' | 'past'
const VIEWS: { key: View; label: string; help: string }[] = [
  { key: 'projection', label: 'Projection', help: 'Projection: every scenario compounding at its fixed yearly rate.' },
  { key: 'range', label: 'Range', help: 'Range: 800 futures made by re-drawing 12-month blocks of the measured history, so a crash year stays a crash year. The band shows how wide real outcomes are; a single line hides it.' },
  { key: 'past', label: 'Real Past', help: 'Real Past: this exact plan run through what really happened, month by month, over the saved history.' },
]

const pct = (v: number | null | undefined, d = 1) => (v == null ? '—' : `${v >= 0 ? '' : '−'}${Math.abs(v * 100).toFixed(d)}%`)

/** Animate a number toward its new value (reduced-motion: jump). */
function useTween(target: number, ms = 650) {
  const [v, setV] = useState(target)
  const from = useRef(target)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      from.current = target
      return setV(target)
    }
    const a = from.current
    const t0 = performance.now()
    let raf = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms)
      const cur = a + (target - a) * (1 - (1 - k) ** 3)
      from.current = cur
      setV(cur)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return v
}

function Tween({ value, cur }: { value: number; cur: string }) {
  return <>{money(useTween(value), cur)}</>
}

/** Net deposits (deposit − withdrawal, USD) from `from` ('YYYY-MM') through
 *  this month, that spread over the months (this month counted), and the net
 *  deposits before `from` (the amount the DCA period started with). */
export function avgDeposit(
  monthly: CashFlowSummary['monthly'] | null,
  from: string,
  now = new Date(),
): { net: number; months: number; avg: number; before: number } | null {
  if (!monthly || !/^\d{4}-\d{2}$/.test(from)) return null
  const [fy, fm] = from.split('-').map(Number)
  const months = (now.getFullYear() - fy) * 12 + (now.getMonth() + 1 - fm) + 1
  if (months < 1) return null
  const net = monthly
    .filter((r) => r.month >= from)
    .reduce((a, r) => a + (r.deposit ?? 0) - Math.abs(r.withdrawal ?? 0), 0)
  const before = monthly
    .filter((r) => r.month < from)
    .reduce((a, r) => a + (r.deposit ?? 0) - Math.abs(r.withdrawal ?? 0), 0)
  return { net, months, avg: Math.max(0, net / months), before }
}

/** One labelled number input with a unit, an optional slider and quick chips. */
export function Field({
  label,
  value,
  onChange,
  prefix,
  suffix,
  min = 0,
  max,
  step = 1,
  slider,
  chips,
  help,
  extra,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  prefix?: string
  suffix?: string
  min?: number
  max?: number
  step?: number
  slider?: [number, number, number?]
  chips?: { v: number; label: string }[]
  help?: string
  extra?: React.ReactNode
}) {
  const [text, setText] = useState(String(value))
  useEffect(() => {
    if (Number(text) !== value) setText(String(value))
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (s: string) => {
    setText(s)
    const n = Number(s)
    if (s.trim() !== '' && Number.isFinite(n)) onChange(Math.max(min, max != null ? Math.min(max, n) : n))
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{label}</span>
        {help && <InfoTip content={help} />}
        {extra && <span className="ml-auto">{extra}</span>}
      </div>
      <label className="flex items-center rounded-lg border border-edge bg-page px-2.5 transition focus-within:border-brand/70 focus-within:ring-2 focus-within:ring-brand/20">
        {prefix && <span className="mr-1 text-sm text-ink-muted">{prefix}</span>}
        <input
          type="number"
          inputMode="decimal"
          step={step}
          min={min}
          max={max}
          value={text}
          onChange={(e) => commit(e.target.value)}
          className="w-full min-w-0 bg-transparent py-1.5 text-[15px] font-semibold tabular-nums text-ink outline-none"
          aria-label={label}
        />
        {suffix && <span className="ml-1 shrink-0 text-xs text-ink-muted">{suffix}</span>}
      </label>
      {slider && (
        <input
          type="range"
          min={slider[0]}
          max={slider[1]}
          step={slider[2] ?? step}
          value={Math.min(slider[1], Math.max(slider[0], value))}
          onChange={(e) => commit(e.target.value)}
          className="w-full accent-brand"
          aria-label={`${label} slider`}
        />
      )}
      {chips && (
        <div className="flex flex-wrap gap-1">
          {chips.map((c) => (
            <button
              key={c.v}
              type="button"
              onClick={() => commit(String(c.v))}
              className={`cursor-pointer rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
                value === c.v ? 'border-brand/60 bg-brand/15 text-brand' : 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${on ? 'bg-brand' : 'bg-edge'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  )
}

function Glyph({ d, color }: { d: string; color: string }) {
  return (
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ background: `${color}22`, color }}>
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={d} />
      </svg>
    </span>
  )
}

const PICK = 'w-full rounded-lg border border-edge bg-page px-2.5 py-1.5 text-left text-[13px] font-semibold text-ink hover:border-ink-muted'

/** A rate past this is flagged on its card: even the best investors of the
 *  last century compounded around 20-30% a year over long stretches. */
const WILD = 0.3
const timesLabel = (x: number) => (x >= 10000 ? `${(x / 1000).toFixed(0)}K×` : x >= 100 ? `${Math.round(x).toLocaleString()}×` : `${x.toFixed(1)}×`)

/** Scenarios whose rate and monthly path come from a measured history. */
const MEASURED_KINDS: ScenarioKind[] = ['sp500', 'spy', 'mix', 'holdings', 'stock', 'source']
/** Your Holdings leaves out names with less saved history than this, so one
 *  recent IPO can't shrink the whole replay window to a few months. */
const HOLD_MIN_YEARS = 3

const yearsLabel = (m: number | null) => (m == null ? '100y+' : m === 0 ? 'Now' : m < 12 ? `${m} mo` : `${(m / 12).toFixed(m % 12 ? 1 : 0)}y`)

/** A source's yearly edge over SPY across the same days (compounded). */
const sourceEdge = (src: SourcePortfolio) => (1 + (src.cagr ?? 0)) / (1 + (src.spy_cagr ?? 0)) - 1
/** The edge the S&P + Edge line may use: the best long public records beat
 *  the S&P by roughly 10% a year, so a few months of calls can't promise more
 *  (or threaten worse) for decades. Raw mode stays uncapped. */
const EDGE_CAP = 0.1
const usableEdge = (src: SourcePortfolio) => Math.max(-EDGE_CAP, Math.min(EDGE_CAP, sourceEdge(src)))

/** Follow A Source as a measured line. Raw = the calls' own return (often a
 *  few months: an annualised fluke). Edge = the S&P since 1928, each month
 *  lifted by the source's edge over SPY, so a short sample moves the line by
 *  what it beat the market by, not by a lucky quarter compounded for decades. */
function sourceMeasured(src: SourcePortfolio, edge: boolean, longRun: LongRun) {
  if (!edge) return { cagr: src.cagr, monthly: src.monthly ?? [], label: src.source }
  const e = usableEdge(src)
  const em = Math.pow(1 + e, 1 / 12) - 1
  return {
    cagr: (1 + longRun.cagr) * (1 + e) - 1,
    monthly: longRun.monthly.map((x) => ({ m: x.m, r: (1 + x.r) * (1 + em) - 1 })),
    label: `S&P + ${src.source}`,
  }
}

/** The Follow A Source card's options: hold length, shorts, raw vs edge. */
function SourceOptions({ sc, color, onChange }: { sc: ScenarioState; color: string; onChange: (p: Partial<ScenarioState>) => void }) {
  const seg = (on: boolean) =>
    `cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${on ? 'text-ink' : 'text-ink-muted hover:text-ink-2'}`
  const bg = (on: boolean) => (on ? { background: `${color}26` } : undefined)
  const hold = sc.hold ?? 21
  const edge = sc.edge !== false
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Hold</span>
        <div className="inline-flex rounded-lg border border-hairline bg-page/50 p-0.5">
          {[5, 10, 21].map((h) => (
            <button key={h} type="button" aria-pressed={hold === h} onClick={() => onChange({ hold: h })} className={seg(hold === h)} style={bg(hold === h)} title={`Hold each call ${h} trading days`}>
              {h}d
            </button>
          ))}
        </div>
        <label className="ml-auto flex cursor-pointer items-center gap-1 text-[11px] text-ink-2" title="Also sell short every bearish call, held the same way">
          <input type="checkbox" checked={!!sc.shorts} onChange={(e) => onChange({ shorts: e.target.checked })} className="accent-brand" />
          Short Bearish
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Rate</span>
        <div className="inline-flex rounded-lg border border-hairline bg-page/50 p-0.5">
          <button type="button" aria-pressed={edge} onClick={() => onChange({ edge: true })} className={seg(edge)} style={bg(edge)} title="The S&P since 1928 plus what the calls beat SPY by over the same days">
            S&amp;P + Edge
          </button>
          <button type="button" aria-pressed={!edge} onClick={() => onChange({ edge: false })} className={seg(!edge)} style={bg(!edge)} title="The calls' own yearly return, however short the sample">
            Raw
          </button>
        </div>
      </div>
    </div>
  )
}

/** Saved-history returns for several tickers at once (cached by api/client);
 *  a ticker without enough history maps to null. */
function useManyReturns(codes: string[]) {
  const [got, setGot] = useState<Record<string, AssetReturns | null>>({})
  const key = [...new Set(codes)].sort().join(',')
  useEffect(() => {
    let alive = true
    const want = key ? key.split(',') : []
    Promise.all(want.map((c) => getToolReturns(c).then((r) => [c, r] as const, () => [c, null] as const))).then((pairs) => {
      if (alive) setGot(Object.fromEntries(pairs))
    })
    return () => {
      alive = false
    }
  }, [key])
  return got
}

export function GrowthProjector({ account }: { account: Account }) {
  const { display, rate: fx } = useCurrency()
  const cur = display === 'SGD' ? 'S$' : '$'
  const [stored, setInputs] = useLocalState<Inputs>('tools.growth.inputs', DEFAULT_INPUTS)
  const inputs = { ...DEFAULT_INPUTS, ...stored }
  const set = (patch: Partial<Inputs>) => setInputs((p) => ({ ...DEFAULT_INPUTS, ...p, ...patch }))
  const [storedSc, setSc] = useLocalState<ScenarioState[]>('tools.growth.scenarios', DEFAULT_SCENARIOS)
  const scenarios = useMemo(
    () => DEFAULT_SCENARIOS.map((d) => ({ ...d, ...(storedSc.find((s) => s.kind === d.kind) ?? {}) })),
    [storedSc],
  )
  const patchSc = (kind: ScenarioKind, patch: Partial<ScenarioState>) =>
    setSc(() => scenarios.map((s) => (s.kind === kind ? { ...s, ...patch } : s)))
  const [view, setView] = useLocalState<View>('tools.growth.view', 'projection')
  const [rangeKind, setRangeKind] = useLocalState<ScenarioKind>('tools.growth.rangeKind', 'sp500')
  const [pastFrom, setPastFrom] = useLocalState<string>('tools.growth.pastFrom', '')

  // ---- measured inputs (saved history; each one-off and cached by api/client)
  const [spy, setSpy] = useState<AssetReturns | null>(null)
  const [stock, setStock] = useState<AssetReturns | null>(null)
  const [stockErr, setStockErr] = useState<string | null>(null)
  const [src, setSrc] = useState<SourcePortfolio | null>(null)
  const [sources, setSources] = useState<SourcePortfolio[]>([])
  const [codes, setCodes] = useState<HistoryCode[]>([])
  const [assets, setAssets] = useState<number | null>(null)
  const stockCode = scenarios.find((s) => s.kind === 'stock')?.code ?? 'US.NVDA'
  const srcSc = scenarios.find((s) => s.kind === 'source') as ScenarioState
  const srcName = srcSc.source ?? ''
  const srcHold = srcSc.hold ?? 21
  const srcShorts = !!srcSc.shorts
  useEffect(() => {
    getToolReturns('US.SPY').then(setSpy).catch(() => setSpy(null))
    getHistoryCodes().then(setCodes).catch(() => setCodes([]))
  }, [])
  useEffect(() => {
    getSourcePortfolios(srcHold, srcShorts).then(setSources).catch(() => setSources([]))
  }, [srcHold, srcShorts])
  useEffect(() => {
    getAccountSummary(account)
      .then((s) => setAssets(s.total_assets))
      .catch(() => setAssets(null))
  }, [account])
  // Real account's deposit history (moomoo cash flow), for the live DCA
  const [flows, setFlows] = useState<CashFlowSummary['monthly'] | null>(null)
  const [flowFx, setFlowFx] = useState<number | null>(null) // the USD/SGD the cash flow converted deposits at
  useEffect(() => {
    if (account !== 'real') {
      setFlows(null)
      return
    }
    getCashFlow('real')
      .then((c) => {
        setFlows(c.monthly)
        setFlowFx(c.usd_sgd || null)
      })
      .catch(() => setFlows(null))
  }, [account])
  useEffect(() => {
    setStockErr(null)
    getToolReturns(stockCode)
      .then(setStock)
      .catch((e: Error) => {
        setStock(null)
        setStockErr(e.message)
      })
  }, [stockCode])
  useEffect(() => {
    if (!srcName) return setSrc(null)
    getSourcePortfolio(srcName, srcHold, srcShorts).then(setSrc).catch(() => setSrc(null))
  }, [srcName, srcHold, srcShorts])

  // Portfolio Mix: each leg's saved monthly returns, combined on its weights
  const mixSc = scenarios.find((s) => s.kind === 'mix') as ScenarioState
  const mixLegs = mixSc.mix ?? []
  const mixReturns = useManyReturns(mixSc.on ? mixLegs.map((l) => l.code) : [])
  const mixSeries = useMemo(
    () =>
      mixMonthly(
        mixLegs.map((l) => ({ monthly: mixReturns[l.code]?.monthly ?? [], weight: mixReturns[l.code] ? l.w : 0 })),
        mixSc.rebalance ?? 'yearly',
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(mixLegs), mixSc.rebalance, mixReturns],
  )
  const mixStats = seriesStats(mixSeries)
  const mixMissing = mixLegs.filter((l) => mixReturns[l.code] === null).map((l) => l.code)

  // Your Holdings: the account's positions by value, as a buy-and-hold mix
  const holdSc = scenarios.find((s) => s.kind === 'holdings') as ScenarioState
  const [positions, setPositions] = useState<Position[] | null>(null)
  useEffect(() => {
    if (!holdSc.on) return
    getPositions(account)
      .then(setPositions)
      .catch(() => setPositions([]))
  }, [account, holdSc.on])
  const holdLegs = useMemo(
    () => (positions ?? []).filter((p) => p.qty > 0 && (p.market_val ?? 0) > 0).map((p) => ({ code: p.code, w: p.market_val as number })),
    [positions],
  )
  const holdReturns = useManyReturns(holdSc.on ? holdLegs.map((l) => l.code) : [])
  const holdUsed = holdLegs.filter((l) => (holdReturns[l.code]?.years ?? 0) >= HOLD_MIN_YEARS).map((l) => l.code)
  const holdSeries = useMemo(
    () =>
      mixMonthly(
        holdLegs.filter((l) => holdUsed.includes(l.code)).map((l) => ({ monthly: holdReturns[l.code]?.monthly ?? [], weight: l.w })),
        holdSc.rebalance ?? 'none',
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [holdLegs, holdReturns, holdSc.rebalance, holdUsed.join(',')],
  )
  const holdStats = seriesStats(holdSeries)

  // Every scenario with a measured history, in one place: its yearly rate and
  // the monthly returns the Range and Real Past views replay.
  const longRun = useMemo(() => longRunSp(spy?.monthly), [spy])
  const measured: Partial<Record<ScenarioKind, { cagr: number | null; monthly: MonthlyReturn[]; label: string }>> = {
    sp500: { cagr: longRun.cagr, monthly: longRun.monthly, label: 'S&P Since 1928' },
    ...(spy ? { spy: { cagr: spy.cagr, monthly: spy.monthly, label: 'SPY' } } : {}),
    ...(stock ? { stock: { cagr: stock.cagr, monthly: stock.monthly, label: displayCode(stockCode) } } : {}),
    ...(src?.monthly ? { source: sourceMeasured(src, srcSc.edge !== false, longRun) } : {}),
  }
  if (mixStats && mixSeries.length >= 12) measured.mix = { cagr: mixStats.cagr, monthly: mixSeries, label: 'My Mix' }
  if (holdStats && holdSeries.length >= 12) measured.holdings = { cagr: holdStats.cagr, monthly: holdSeries, label: 'My Holdings' }
  const measuredRate = (k: ScenarioKind): number | null => measured[k]?.cagr ?? null
  const rateOf = (s: ScenarioState): number | null => {
    if (s.rate != null) return s.rate / 100
    const m = measuredRate(s.kind)
    if (m != null) return m
    const b = META[s.kind].base
    return b == null ? null : b / 100
  }
  const labelOf = (s: ScenarioState) =>
    s.kind === 'mix'
      ? `My Mix (${mixLegs.map((l) => displayCode(l.code)).join(' / ')})`
      : s.kind === 'holdings'
        ? `Your ${holdUsed.length} Holdings`
      : s.kind === 'stock' ? `All In ${displayCode(stockCode)}` : s.kind === 'source' ? `Follow ${srcName || 'A Source'}` : s.kind === 'custom' ? s.name || 'Custom' : META[s.kind].label

  // Real account: the plan comes from the account itself (unless you switch
  // to your own numbers). Start = what you deposited before the DCA month
  // (or the total assets now); monthly = net deposits since that month spread
  // over the months to this one (this month included). Paper keeps the typed
  // amounts, since its balance is play money. While real values drive the
  // plan, its outputs are marked private, so the Real privacy blur covers them.
  const [realLive, setRealLive] = useLocalState<boolean>('tools.growth.realLive', true)
  const [startMode, setStartMode] = useLocalState<'deposits' | 'assets'>('tools.growth.realStart', 'deposits')
  const [realDca, setRealDca] = useLocalState<boolean>('tools.growth.realDca', true)
  const [dcaFrom, setDcaFrom] = useLocalState<string>('tools.growth.dcaFrom', '2025-02')
  const dcaAvg = useMemo(() => avgDeposit(flows, dcaFrom), [flows, dcaFrom])
  // deposits were converted to USD at the cash flow's rate: undo it with the same rate
  const depDisp = (usd: number) => (display === 'SGD' ? usd * (flowFx ?? fx) : usd)
  const startUsd = startMode === 'deposits' && dcaAvg && dcaAvg.before > 0 ? null : assets
  const liveStart =
    account !== 'real' || !realLive
      ? null
      : startMode === 'deposits' && dcaAvg && dcaAvg.before > 0
        ? Math.round(depDisp(dcaAvg.before))
        : startUsd != null && startUsd > 0
          ? Math.round(display === 'SGD' ? startUsd * fx : startUsd)
          : null
  const liveMonthly = account === 'real' && realDca && dcaAvg ? Math.round(depDisp(dcaAvg.avg)) : null
  const priv = liveStart != null || liveMonthly != null ? { 'data-private': true } : {}

  const g: GrowthInputs = {
    start: liveStart ?? inputs.start,
    monthly: liveMonthly ?? inputs.monthly,
    years: Math.max(1, Math.min(60, Math.round(inputs.years))),
    stepUp: inputs.stepUp / 100,
    fee: inputs.fee / 100,
    ...(inputs.retire
      ? { retireAt: Math.max(1, Math.round(inputs.retireAt)), withdraw: inputs.withdraw, withdrawGrowth: inputs.withdrawInfl ? inputs.inflation / 100 : 0 }
      : {}),
  }
  // the horizon always runs past retirement, so the withdrawal years are shown
  if (inputs.retire && g.retireAt && g.years <= g.retireAt) g.years = Math.min(60, g.retireAt + 30)
  const withdrawing = retiring(g)
  const retireMark = withdrawing ? { x: g.retireAt as number, label: 'Withdraw' } : undefined
  const infl = inputs.inflation / 100
  const show = (v: number, yearsOut: number) => (inputs.realMoney ? real(v, yearsOut, infl) : v)

  const active = scenarios.filter((s) => s.on && rateOf(s) != null)
  const runs = useMemo(
    () =>
      active.map((s) => {
        const r = rateOf(s) as number
        const pts = project(g, r)
        return { s, r, pts, final: pts[pts.length - 1], goalM: monthsToGoal(g, r, inputs.goal), emptyM: monthsUntilEmpty(g, r) }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(g), JSON.stringify(active), spy, stock, src, inputs.goal],
  )
  const ranked = [...runs].sort((a, b) => b.final.value - a.final.value)
  const top = ranked[0]
  const put = runs[0]?.final.contributed ?? g.start
  const maxFinal = Math.max(1, ...runs.map((r) => show(r.final.value, g.years)))
  const minFinal = Math.max(1, Math.min(...runs.map((r) => show(r.final.value, g.years))))
  // one scenario so far ahead the rest flatten into the axis: log scale reads better
  const squashed = runs.length > 1 && maxFinal / minFinal > 30
  const [logScale, setLog] = useLocalState('tools.growth.log', false)
  const barLog = squashed
  const barLo = Math.max(1, Math.min(g.start || 1, minFinal) / 2)

  // ---- chart data per view
  const series: LineSeries[] = ranked.map((r) => ({ key: r.s.kind, label: labelOf(r.s), color: META[r.s.kind].color }))
  const projData = useMemo(
    () =>
      Array.from({ length: g.years + 1 }, (_, y) => {
        const row: Record<string, number> = { year: y, contributed: show(runs[0]?.pts[y].contributed ?? g.start, y) }
        runs.forEach((r) => (row[r.s.kind] = show(r.pts[y].value, y)))
        return row
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runs, inputs.realMoney, infl],
  )

  const monthlyOf = (k: ScenarioKind) => measured[k]?.monthly
  const rangeChoices = MEASURED_KINDS.filter((k) => (monthlyOf(k)?.length ?? 0) >= 12)
  const rk = rangeChoices.includes(rangeKind) ? rangeKind : rangeChoices[0]
  const band = useMemo(() => {
    const m = rk ? monthlyOf(rk) : undefined
    return m ? bootstrap(g, m.map((x) => x.r)) : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rk, longRun, spy, stock, src, JSON.stringify(g)])
  const rangeData = band
    ? band.points.map((p) => ({
        year: p.year,
        contributed: show(p.contributed, p.year),
        p50: show(p.p50, p.year),
        outer: [show(p.p10, p.year), show(p.p90, p.year)] as [number, number],
        inner: [show(p.p25, p.year), show(p.p75, p.year)] as [number, number],
      }))
    : []

  // Real Past: the long-run S&P's months (1928 on) are the calendar; other
  // measured series join where their history covers the chosen start.
  const calMonths = longRun.monthly
  const startYears = Array.from(new Set(calMonths.map((m) => m.m.slice(0, 4))))
  const from =
    pastFrom && startYears.includes(pastFrom.slice(0, 4)) ? pastFrom.slice(0, 4) : startYears[Math.max(0, startYears.length - 21)]
  const past = useMemo(() => {
    const months = calMonths.filter((m) => m.m.slice(0, 4) >= (from ?? '0'))
    if (!months.length) return null
    const cal = months.map((m) => m.m)
    const base = { start: g.start, monthly: g.monthly, stepUp: g.stepUp, fee: g.fee }
    // the real S&P path always joins: it's what every assumption is measured against
    const scs: ScenarioState[] = active.some((s) => s.kind === 'sp500' && s.rate == null)
      ? active
      : [{ kind: 'sp500', on: true, rate: null }, ...active.filter((s) => s.kind !== 'sp500')]
    const lines: { s: ScenarioState; pts: { m: string; value: number; contributed: number }[] | null; note?: string }[] = scs.map((s) => {
      const mm = monthlyOf(s.kind)
      if (MEASURED_KINDS.includes(s.kind)) {
        if (s.rate != null && s.kind !== 'spy') return { s, pts: replayFixed(base, cal, s.rate / 100), note: 'your rate' }
        const by = new Map((mm ?? []).map((x) => [x.m, x.r]))
        if (!cal.every((m) => by.has(m))) return { s, pts: null, note: mm?.length ? `history starts ${mm[0].m}` : 'no history' }
        return { s, pts: replay(base, cal.map((m) => ({ m, r: by.get(m) as number }))) }
      }
      return { s, pts: replayFixed(base, cal, rateOf(s) as number) }
    })
    // real dollars as they were (today's-money deflation is for the future)
    const ok = lines.filter((l) => l.pts)
    const data = cal.map((m, i) => {
      const row: Record<string, number | string> = { m, contributed: ok[0]?.pts?.[i].contributed ?? g.start }
      ok.forEach((l) => (row[l.s.kind] = l.pts![i].value))
      return row
    })
    return { cal, lines, data }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [longRun, spy, stock, src, from, JSON.stringify(g), JSON.stringify(active)])

  const heroVal = top ? show(top.final.value, g.years) : g.start
  const growth = top ? top.final.value - top.final.contributed : 0
  const milestones = [1, 3, 5, 10, 15, 20, 25, 30, 40, 50, 60].filter((y) => y < g.years).concat(g.years)

  const xYear = (v: string | number) => (Number(v) === 0 ? 'Now' : `Year ${v}`)
  const xMonth = (v: string | number) => String(v)

  return (
    <div className="space-y-4">
      {/* ---------------------------------------------------------- hero */}
      <section className="ui-rise relative overflow-hidden rounded-2xl border border-hairline bg-surface p-4 sm:p-5" {...priv}>
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full opacity-40 blur-3xl"
          style={{ background: `radial-gradient(circle, ${top ? META[top.s.kind].color : '#2ec5d3'}55, transparent 70%)` }}
        />
        <div className="relative grid gap-4 @container lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-muted">
              In {g.years} Years{inputs.realMoney ? " · Today's Money" : ''}
            </div>
            <div className="mt-1 text-[clamp(2rem,6vw,3.25rem)] font-bold leading-none tracking-tight tabular-nums text-ink">
              <Tween value={heroVal} cur={cur} />
            </div>
            {top && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-semibold" style={{ borderColor: `${META[top.s.kind].color}66`, color: META[top.s.kind].color, background: `${META[top.s.kind].color}14` }}>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: META[top.s.kind].color }} />
                  {labelOf(top.s)} · {pct(top.r)}/yr
                </span>
                <span>
                  from <span data-money>{money(g.start, cur)}</span> + {money(g.monthly, cur)}/mo
                  {withdrawing && `, then ${money(g.withdraw as number, cur)}/mo out from year ${g.retireAt}`}
                </span>
              </div>
            )}
            <div className="mt-4 grid grid-cols-3 gap-2">
              {[
                ...(withdrawing && top
                  ? [
                      { k: 'At Retirement', v: compact(show(top.pts[g.retireAt as number].value, g.retireAt as number), cur), c: 'text-ink' },
                      { k: 'Taken Out', v: compact(top.final.withdrawn, cur), c: 'text-brand' },
                      {
                        k: 'Money Lasts',
                        v: top.emptyM == null ? 'Forever' : `${((top.emptyM - (g.retireAt as number) * 12) / 12).toFixed(0)}y`,
                        c: top.emptyM == null ? 'text-up' : 'text-warn',
                      },
                    ]
                  : [
                      { k: 'You Put In', v: money(show(put, g.years), cur), c: 'text-ink' },
                      { k: 'Growth Earned', v: compact(show(growth, g.years), cur), c: growth >= 0 ? 'text-up' : 'text-down' },
                      { k: 'Multiple', v: timesLabel(top ? top.final.value / Math.max(1, top.final.contributed) : 1), c: 'text-brand' },
                    ]),
              ].map((t, i) => (
                <div key={t.k} className="sa-rise rounded-xl border border-hairline bg-page/40 px-2.5 py-2" style={{ animationDelay: `${120 + i * 70}ms` }}>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{t.k}</div>
                  <div className={`mt-0.5 truncate text-[15px] font-bold tabular-nums ${t.c}`}>{t.v}</div>
                </div>
              ))}
            </div>
          </div>
          {/* the race: every scenario's end value, the put-in share shaded */}
          <div className="min-w-0 space-y-2 self-center">
            {ranked.map((r, i) => {
              const col = META[r.s.kind].color
              const end = show(r.final.value, g.years)
              const putIn = show(r.final.contributed, g.years)
              const w = barLog
                ? 6 + 94 * Math.max(0, Math.log(end / barLo) / Math.log(maxFinal / barLo))
                : Math.max(2, (end / maxFinal) * 100)
              const putW = Math.min(100, (putIn / Math.max(end, 1)) * 100)
              return (
                <div key={r.s.kind} className="sa-rise" style={{ animationDelay: `${i * 60}ms` }}>
                  <div className="mb-1 flex items-baseline gap-2 text-[12px]">
                    <span className="min-w-0 flex-1 truncate font-semibold text-ink-2">{labelOf(r.s)}</span>
                    <span className="shrink-0 text-[11px] text-ink-muted">{pct(r.r)}/yr</span>
                    <b className="w-20 shrink-0 text-right tabular-nums text-ink">{compact(end, cur)}</b>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-page/70">
                    <div
                      className="relative h-full rounded-full transition-[width] duration-700 ease-out"
                      style={{ width: `${w}%`, background: `linear-gradient(90deg, ${col}88, ${col})`, boxShadow: `0 0 12px -2px ${col}88` }}
                    >
                      {!barLog && <span className="absolute inset-y-0 left-0 rounded-full bg-black/25" style={{ width: `${putW}%` }} title="Your own money" />}
                    </div>
                  </div>
                </div>
              )
            })}
            {ranked.length > 0 && (
              <p className="pt-1 text-[10.5px] text-ink-muted">{barLog ? 'One scenario is far ahead, so the bars use a log scale (each step is ×10).' : 'Darker part of each bar = the money you put in; the rest is growth.'}</p>
            )}
          </div>
        </div>
      </section>

      <div className="@container">
        <div className="grid gap-4 @3xl:grid-cols-[300px_minmax(0,1fr)]">
          {/* ------------------------------------------------------ inputs */}
          <section className="ui-rise space-y-4 rounded-2xl border border-hairline bg-surface p-4" style={{ animationDelay: '60ms' }}>
            <h3 className="text-sm font-semibold text-ink">Your Plan</h3>
            {liveStart != null ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Starting Amount</span>
                  <InfoTip content="From your Real account. Deposited: your net deposits before the month the DCA average starts (what you began with). Assets Now: the account's total assets today (cash + positions). Switch to your own number to plan with a different amount." />
                  <button
                    type="button"
                    onClick={() => setRealLive(false)}
                    className="ml-auto cursor-pointer rounded-full border border-hairline px-2 py-0.5 text-[10.5px] font-semibold text-ink-muted transition hover:border-edge hover:text-ink-2"
                  >
                    Own Number
                  </button>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-brand/40 bg-brand/10 px-2.5 py-1.5" data-private>
                  <span className="text-sm text-ink-muted">{cur}</span>
                  <span className="flex-1 text-[15px] font-semibold tabular-nums text-ink" data-money>
                    {liveStart.toLocaleString()}
                  </span>
                  <span className="shrink-0 rounded-full bg-brand/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand">Real</span>
                </div>
                <div className="inline-flex rounded-lg border border-hairline bg-page/50 p-0.5">
                  {(
                    [
                      ['deposits', `Deposited Before ${dcaFrom}`],
                      ['assets', 'Assets Now'],
                    ] as const
                  ).map(([k, l]) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={startMode === k}
                      onClick={() => setStartMode(k)}
                      className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                        startMode === k ? 'bg-brand/20 text-brand' : 'text-ink-muted hover:text-ink-2'
                      }`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <Field
                label="Starting Amount"
                value={inputs.start}
                onChange={(v) => set({ start: v })}
                prefix={cur}
                step={500}
                chips={[
                  { v: 1000, label: '1K' },
                  { v: 10000, label: '10K' },
                  { v: 50000, label: '50K' },
                  { v: 100000, label: '100K' },
                ]}
                extra={
                  account === 'real' && assets != null && assets > 0 ? (
                    <button
                      type="button"
                      onClick={() => setRealLive(true)}
                      className="cursor-pointer rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 text-[10.5px] font-semibold text-brand transition hover:bg-brand/20"
                      title="Start from the Real account's total assets, kept up to date"
                    >
                      Use Real Account
                    </button>
                  ) : undefined
                }
              />
            )}
            {liveMonthly != null && dcaAvg ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Monthly Investment (DCA)</span>
                  <InfoTip content="Your Real account's net deposits (deposits minus withdrawals, from moomoo's cash flow) since the month you pick, divided by the months from then to this one. Switch to your own number to plan a different amount." />
                  <button
                    type="button"
                    onClick={() => setRealDca(false)}
                    className="ml-auto cursor-pointer rounded-full border border-hairline px-2 py-0.5 text-[10.5px] font-semibold text-ink-muted transition hover:border-edge hover:text-ink-2"
                  >
                    Own Number
                  </button>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-brand/40 bg-brand/10 px-2.5 py-1.5" data-private>
                  <span className="text-sm text-ink-muted">{cur}</span>
                  <span className="flex-1 text-[15px] font-semibold tabular-nums text-ink" data-money>
                    {liveMonthly.toLocaleString()}
                  </span>
                  <span className="shrink-0 text-xs text-ink-muted">/ month</span>
                  <span className="shrink-0 rounded-full bg-brand/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand">Real · Avg</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-muted" data-private>
                  <span>Average since</span>
                  <input
                    type="month"
                    value={dcaFrom}
                    max={new Date().toISOString().slice(0, 7)}
                    onChange={(e) => e.target.value && setDcaFrom(e.target.value)}
                    className="rounded-md border border-hairline bg-page px-1.5 py-0.5 text-[11.5px] text-ink-2"
                    aria-label="Average deposits since"
                  />
                  <span>
                    = <span data-money>{money(depDisp(dcaAvg.net), cur)}</span> ÷ {dcaAvg.months} months
                  </span>
                </div>
              </div>
            ) : (
              <Field
                label="Monthly Investment (DCA)"
                value={inputs.monthly}
                onChange={(v) => set({ monthly: v })}
                prefix={cur}
                suffix="/ month"
                step={50}
                help="DCA: the same amount bought every month, whatever the price. It goes in at the start of each month."
                chips={[
                  { v: 0, label: 'None' },
                  { v: 100, label: '100' },
                  { v: 500, label: '500' },
                  { v: 1000, label: '1K' },
                ]}
                extra={
                  account === 'real' && dcaAvg ? (
                    <button
                      type="button"
                      onClick={() => setRealDca(true)}
                      className="cursor-pointer rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 text-[10.5px] font-semibold text-brand transition hover:bg-brand/20"
                      title="Use your Real account's average monthly net deposit"
                    >
                      Use My Average
                    </button>
                  ) : undefined
                }
              />
            )}
            <Field
              label="Years"
              value={inputs.years}
              onChange={(v) => set({ years: Math.round(v) })}
              min={1}
              max={60}
              suffix="years"
              slider={[1, 50, 1]}
              chips={[
                { v: 10, label: '10y' },
                { v: 20, label: '20y' },
                { v: 30, label: '30y' },
                { v: 40, label: '40y' },
              ]}
            />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Yearly Raise" value={inputs.stepUp} onChange={(v) => set({ stepUp: v })} suffix="% / yr" max={50} step={1} help="Yearly raise: grow the monthly amount each year, such as 3% to keep pace with your salary." />
              <Field label="Fees" value={inputs.fee} onChange={(v) => set({ fee: v })} suffix="% / yr" max={5} step={0.05} help="Fees: a fund's expense ratio or a platform fee, taken every year. VOO charges 0.03%; many unit trusts charge 1.5% or more." />
            </div>
            <div className="rounded-xl border border-hairline bg-page/40 p-3">
              <div className="flex items-center gap-2">
                <span className="flex-1 text-[13px] font-semibold text-ink-2">Show In Today&apos;s Money</span>
                <Toggle on={inputs.realMoney} onChange={(v) => set({ realMoney: v })} label="Show in today's money" />
              </div>
              <p className="mt-1 text-[11px] text-ink-muted">Shrinks future values by inflation so {cur}1M in 30 years reads as what it buys today.</p>
              {inputs.realMoney && (
                <div className="ui-rise mt-2">
                  <Field label="Inflation" value={inputs.inflation} onChange={(v) => set({ inflation: v })} suffix="% / yr" max={20} step={0.1} slider={[0, 8, 0.1]} />
                </div>
              )}
            </div>
            <div className={`rounded-xl border p-3 transition ${inputs.retire ? 'border-brand/40 bg-brand/[0.05]' : 'border-hairline bg-page/40'}`}>
              <div className="flex items-center gap-2">
                <span className="flex-1 text-[13px] font-semibold text-ink-2">Stop And Withdraw</span>
                <Toggle on={inputs.retire} onChange={(v) => set({ retire: v, ...(v && inputs.retireAt >= inputs.years ? { years: Math.min(60, inputs.retireAt + 25) } : {}) })} label="Stop investing and withdraw" />
              </div>
              <p className="mt-1 text-[11px] text-ink-muted">Retirement: stop adding money after a number of years, then live off it. Shows how long it lasts.</p>
              {inputs.retire && (
                <div className="ui-rise mt-3 space-y-3">
                  <Field
                    label="Stop Investing After"
                    value={inputs.retireAt}
                    onChange={(v) => set({ retireAt: Math.round(v) })}
                    min={1}
                    max={59}
                    suffix="years"
                    slider={[1, 45, 1]}
                  />
                  <Field
                    label="Withdraw Per Month"
                    value={inputs.withdraw}
                    onChange={(v) => set({ withdraw: v })}
                    prefix={cur}
                    step={100}
                    help="Withdraw: what you take out every month once you stop. With the raise on, it grows with inflation each year so it buys the same."
                    extra={
                      top ? (
                        <button
                          type="button"
                          onClick={() => set({ withdraw: Math.round((0.04 * top.pts[Math.min(g.years, Math.max(1, Math.round(inputs.retireAt)))].value) / 12 / 10) * 10 })}
                          className="cursor-pointer rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 text-[10.5px] font-semibold text-brand transition hover:bg-brand/20"
                          title={`4% rule: take 4% of the pot a year (${labelOf(top.s)} at retirement), a rate that lasted 30 years in almost every US period since 1926`}
                        >
                          Use 4% Rule
                        </button>
                      ) : undefined
                    }
                  />
                  <div className="flex items-center gap-2">
                    <span className="flex-1 text-[12px] text-ink-2">Raise With Inflation ({inputs.inflation}%/yr)</span>
                    <Toggle on={inputs.withdrawInfl} onChange={(v) => set({ withdrawInfl: v })} label="Raise withdrawals with inflation" />
                  </div>
                </div>
              )}
            </div>
            <Field
              label="Goal"
              value={inputs.goal}
              onChange={(v) => set({ goal: v })}
              prefix={cur}
              step={10000}
              help="Goal: how long each scenario takes to reach this amount (nominal), shown on the cards."
              chips={[
                { v: 100000, label: '100K' },
                { v: 500000, label: '500K' },
                { v: 1000000, label: '1M' },
              ]}
            />
          </section>

          {/* ------------------------------------------------------- chart */}
          <section className="ui-rise min-w-0 rounded-2xl border border-hairline bg-surface p-3 sm:p-4" style={{ animationDelay: '120ms' }} {...priv}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-hairline bg-page/50 p-0.5" role="tablist">
                {VIEWS.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    role="tab"
                    aria-selected={view === v.key}
                    onClick={() => setView(v.key)}
                    title={v.help}
                    className={`cursor-pointer rounded-lg px-3 py-1 text-[12.5px] font-semibold transition ${
                      view === v.key ? 'bg-brand text-on-brand shadow' : 'text-ink-muted hover:text-ink-2'
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
              <InfoTip content={VIEWS.find((v) => v.key === view)?.help ?? ''} />
              {view !== 'range' && (
                <button
                  type="button"
                  aria-pressed={logScale}
                  onClick={() => setLog(!logScale)}
                  title="Log scale: equal steps for ×10, so a far-ahead line doesn't flatten the rest"
                  className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                    logScale ? 'border-brand/60 bg-brand/15 text-brand' : squashed ? 'sa-leader border-brand/40 text-brand' : 'border-hairline text-ink-muted hover:text-ink-2'
                  }`}
                >
                  Log Scale
                </button>
              )}
              {view !== 'range' && squashed && !logScale && <span className="text-[11px] text-ink-muted">Lines squashed? Try Log Scale.</span>}
              {view === 'range' && rangeChoices.length > 0 && (
                <div className="ml-auto flex flex-wrap gap-1">
                  {rangeChoices.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setRangeKind(k)}
                      className={`cursor-pointer rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${rk === k ? 'text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'}`}
                      style={rk === k ? { borderColor: `${META[k].color}99`, background: `${META[k].color}1f` } : undefined}
                    >
                      {measured[k]?.label ?? k}
                    </button>
                  ))}
                </div>
              )}
              {view === 'past' && startYears.length > 0 && (
                <label className="ml-auto flex items-center gap-1.5 text-[11.5px] text-ink-muted">
                  Start In
                  <select
                    value={from}
                    onChange={(e) => setPastFrom(e.target.value)}
                    className="cursor-pointer rounded-lg border border-edge bg-page px-2 py-1 text-[12px] font-semibold text-ink"
                  >
                    {startYears.slice(0, -1).map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {view === 'projection' &&
              (runs.length ? (
                <>
                  <GrowthChart key="proj" data={projData} series={series} cur={cur} xKey="year" xLabel={xYear} log={logScale} markX={retireMark} />
                  <ProjectionFacts runs={ranked} labelOf={labelOf} fee={g.fee} />
                </>
              ) : (
                <Empty text="Turn on a scenario below to draw it." />
              ))}

            {view === 'range' &&
              (band && rk ? (
                <>
                  <GrowthChart
                    key={`range-${rk}`}
                    data={rangeData}
                    series={[{ key: 'p50', label: 'Middle Path', color: META[rk].color }]}
                    band={META[rk].color}
                    markX={retireMark}
                    cur={cur}
                    xKey="year"
                    xLabel={xYear}
                  />
                  <RangeFacts band={band} cur={cur} years={g.years} show={show} name={measured[rk]?.label ?? 'S&P'} months={monthlyOf(rk)?.length ?? 0} annual={rk === 'sp500'} />
                </>
              ) : (
                <Empty text="The range needs at least a year of measured monthly returns (SPY, a stock or a source)." />
              ))}

            {view === 'past' &&
              (past && past.data.length ? (
                <>
                  <GrowthChart
                    key={`past-${from}`}
                    data={past.data}
                    series={past.lines.filter((l) => l.pts).map((l) => ({ key: l.s.kind, label: labelOf(l.s), color: META[l.s.kind].color }))}
                    cur={cur}
                    xKey="m"
                    xLabel={xMonth}
                    log={logScale}
                  />
                  <PastFacts past={past} cur={cur} g={g} labelOf={labelOf} withdrawing={withdrawing} />
                </>
              ) : (
                <Empty text="No history to replay." />
              ))}
          </section>
        </div>
      </div>

      {/* ------------------------------------------------------- scenarios */}
      <section className="space-y-2" {...priv}>
        <div className="flex items-baseline gap-2">
          <h3 className="text-sm font-semibold text-ink">Compare Against</h3>
          <span className="text-[11.5px] text-ink-muted">Turn scenarios on and off, or type your own rate.</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {SCENARIOS.map((m, i) => {
            const s = scenarios.find((x) => x.kind === m.kind) as ScenarioState
            const run = runs.find((r) => r.s.kind === m.kind)
            const measured = measuredRate(m.kind)
            const r = rateOf(s)
            return (
              <article
                key={m.kind}
                className={`sa-rise ui-lift relative flex flex-col gap-2.5 overflow-hidden rounded-2xl border bg-surface p-3.5 transition ${s.on ? '' : 'opacity-60'}`}
                style={{ animationDelay: `${i * 50}ms`, borderColor: s.on ? `${m.color}55` : 'var(--color-hairline)' }}
              >
                {s.on && <span aria-hidden className="absolute inset-x-0 top-0 h-0.5" style={{ background: `linear-gradient(90deg, transparent, ${m.color}, transparent)` }} />}
                <div className="flex items-center gap-2">
                  <Glyph d={m.icon} color={m.color} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-ink">{m.kind === 'custom' ? s.name || 'Custom' : m.label}</span>
                  </span>
                  <InfoTip content={m.help} />
                  <Toggle on={s.on} onChange={(v) => patchSc(m.kind, { on: v })} label={`Show ${m.label}`} />
                </div>

                {m.kind === 'stock' && (
                  <SearchableSelect
                    value={stockCode}
                    onChange={(v) => patchSc('stock', { code: v, rate: null, on: true })}
                    options={codes.map((c) => ({ value: c.code, label: displayCode(c.code), sublabel: `${c.years}y saved` }))}
                    placeholder="Pick a stock"
                    buttonClassName={PICK}
                    menuWidth="w-64"
                  />
                )}
                {m.kind === 'source' && (
                  <SearchableSelect
                    value={srcName}
                    onChange={(v) => patchSc('source', { source: v, rate: null, on: true })}
                    options={sources.map((x) => ({
                      value: x.source,
                      label: x.source,
                      sublabel: `${pct(x.cagr, 0)}/yr vs SPY ${pct(x.spy_cagr, 0)} · ${x.calls} calls · ${x.years}y`,
                    }))}
                    placeholder="Pick a source"
                    buttonClassName={PICK}
                    menuWidth="w-80"
                  />
                )}
                {m.kind === 'source' && (
                  <SourceOptions sc={srcSc} color={m.color} onChange={(patch) => patchSc('source', { ...patch, rate: null })} />
                )}
                {m.kind === 'mix' && (
                  <MixEditor
                    legs={mixLegs}
                    rebalance={mixSc.rebalance ?? 'yearly'}
                    codes={codes}
                    color={m.color}
                    missing={mixMissing}
                    onChange={(patch) => patchSc('mix', { ...patch, rate: null, on: true })}
                  />
                )}
                {m.kind === 'holdings' && (
                  <HoldingsSummary
                    legs={holdLegs}
                    used={holdUsed}
                    rebalance={holdSc.rebalance ?? 'none'}
                    color={m.color}
                    minYears={HOLD_MIN_YEARS}
                    onRebalance={(r) => patchSc('holdings', { rebalance: r, rate: null })}
                  />
                )}
                {m.kind === 'custom' && (
                  <input
                    value={s.name ?? ''}
                    onChange={(e) => patchSc('custom', { name: e.target.value })}
                    placeholder="Name it"
                    maxLength={28}
                    className="rounded-lg border border-edge bg-page px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-brand/70"
                    aria-label="Custom scenario name"
                  />
                )}

                <div className="flex items-center gap-2">
                  <label className="flex w-28 items-center rounded-lg border border-edge bg-page px-2 focus-within:border-brand/70">
                    <input
                      type="number"
                      step={0.1}
                      value={r == null ? '' : +(r * 100).toFixed(2)}
                      onChange={(e) => patchSc(m.kind, { rate: e.target.value === '' ? null : Number(e.target.value) })}
                      className="w-full min-w-0 bg-transparent py-1 text-[14px] font-bold tabular-nums text-ink outline-none"
                      aria-label={`${m.label} yearly return`}
                    />
                    <span className="shrink-0 text-[11px] text-ink-muted">%/yr</span>
                  </label>
                  {s.rate != null && (measured != null || m.base != null) && (
                    <button
                      type="button"
                      onClick={() => patchSc(m.kind, { rate: null })}
                      className="cursor-pointer text-[11px] font-semibold text-brand hover:underline"
                      title="Back to the measured / default rate"
                    >
                      ↺ {measured != null ? 'Measured' : 'Default'}
                    </button>
                  )}
                </div>
                <input
                  type="range"
                  min={-10}
                  max={40}
                  step={0.5}
                  value={r == null ? 0 : Math.max(-10, Math.min(40, r * 100))}
                  onChange={(e) => patchSc(m.kind, { rate: Number(e.target.value) })}
                  className="w-full"
                  style={{ accentColor: m.color }}
                  aria-label={`${m.label} yearly return slider`}
                />

                {r != null && r > WILD && (
                  <p className="rounded-lg border border-warn/40 bg-warn/10 px-2 py-1 text-[11px] leading-snug text-warn">
                    Above {WILD * 100}%/yr for decades has no real precedent; read this line as a what-if, not a plan.
                  </p>
                )}
                <MeasuredLine kind={m.kind} spy={spy} stock={stock} stockErr={stockErr} src={src} longRun={longRun} stats={m.kind === 'mix' ? mixStats : m.kind === 'holdings' ? holdStats : null} />

                <div className="mt-auto flex items-end justify-between gap-2 border-t border-hairline pt-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">In {g.years}y</div>
                    <div className="text-[17px] font-bold tabular-nums" style={{ color: run ? m.color : undefined }}>
                      {run ? <Tween value={show(run.final.value, g.years)} cur={cur} /> : '—'}
                    </div>
                  </div>
                  {run && withdrawing ? (
                    <div className="text-right">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">Money Lasts</div>
                      <div className={`text-[13px] font-semibold tabular-nums ${run.emptyM == null ? 'text-up' : 'text-warn'}`}>
                        {run.emptyM == null ? 'Forever' : `Empty Year ${Math.ceil(run.emptyM / 12)}`}
                      </div>
                    </div>
                  ) : run ? (
                    <div className="text-right">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">To {compact(inputs.goal, cur)}</div>
                      <div className="text-[13px] font-semibold tabular-nums text-ink-2">{yearsLabel(run.goalM)}</div>
                    </div>
                  ) : null}
                </div>
              </article>
            )
          })}
        </div>
      </section>

      {/* ------------------------------------------------------ milestones */}
      {runs.length > 0 && (
        <section className="ui-rise rounded-2xl border border-hairline bg-surface p-3 sm:p-4" {...priv}>
          <h3 className="mb-2 text-sm font-semibold text-ink">Year By Year</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-[12.5px] tabular-nums">
              <thead>
                <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
                  <th className="sticky left-0 bg-surface py-1.5 pr-3 font-semibold">Year</th>
                  <th className="py-1.5 pr-3 font-semibold">Put In</th>
                  {ranked.map((r) => (
                    <th key={r.s.kind} className="py-1.5 pr-3 font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: META[r.s.kind].color }} />
                        {r.s.kind === 'stock' ? displayCode(stockCode) : r.s.kind === 'source' ? 'Source' : META[r.s.kind].short}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {milestones.map((y) => (
                  <tr key={y} className="border-t border-hairline">
                    <td className="sticky left-0 bg-surface py-1.5 pr-3 font-semibold text-ink-2">{y}</td>
                    <td className="py-1.5 pr-3 text-ink-muted">{compact(show(ranked[0].pts[y].contributed, y), cur)}</td>
                    {ranked.map((r) => {
                      const v = r.pts[y].value
                      const hit = v >= inputs.goal
                      return (
                        <td key={r.s.kind} className={`py-1.5 pr-3 ${hit ? 'font-bold text-ink' : 'text-ink-2'}`}>
                          {compact(show(v, y), cur)}
                          {hit && r.goalM != null && Math.ceil(r.goalM / 12) === y && <span className="ml-1 text-[10px] text-up">🎯</span>}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div {...priv}>
      <LumpVsDca
        series={MEASURED_KINDS.filter((k) => (monthlyOf(k)?.length ?? 0) >= 24 && k !== 'source').map((k) => ({
          key: k,
          label: measured[k]?.label ?? k,
          color: META[k].color,
          monthly: monthlyOf(k) as MonthlyReturn[],
        }))}
        amount={g.start}
        cur={cur}
        cashRate={(rateOf(scenarios.find((x) => x.kind === 'bank') as ScenarioState) ?? 0)}
      />
      </div>

      <p className="px-1 text-[11px] leading-relaxed text-ink-muted">
        <b className="text-ink-2">Not A Forecast.</b> Fixed rates draw smooth lines that real markets never follow; the Range view shows how wide
        the outcomes really are. Measured rates come from this app&apos;s saved prices (dividend-adjusted closes), so they cover only the years saved
        here, except the S&amp;P since 1928 (Damodaran&apos;s yearly returns, 1928-2025). SPY&apos;s own years are a strong decade. Taxes, FX moves between {cur === 'S$' ? 'SGD and USD' : 'currencies'} and dividend withholding are not
        modelled.
      </p>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="flex h-[280px] @3xl:h-[380px] items-center justify-center rounded-xl border border-dashed border-hairline text-center text-[12.5px] text-ink-muted">{text}</p>
}

/** Under the projection: how fast each scenario doubles, and how much of
 *  the end value is growth rather than your own deposits. */
function ProjectionFacts({
  runs,
  labelOf,
  fee,
}: {
  runs: { s: ScenarioState; r: number; final: { value: number; contributed: number } }[]
  labelOf: (s: ScenarioState) => string
  fee: number
}) {
  return (
    <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
      {runs.map((x, i) => {
        const net = (1 + x.r) * (1 - fee) - 1
        const dbl = net > 0 ? Math.log(2) / Math.log(1 + net) : null
        const share = x.final.value > 0 ? Math.max(0, 1 - x.final.contributed / x.final.value) : 0
        const col = META[x.s.kind].color
        return (
          <div key={x.s.kind} className="sa-rise flex items-center gap-2 rounded-lg border border-hairline bg-page/30 px-2.5 py-1.5 text-[12px]" style={{ animationDelay: `${i * 50}ms` }}>
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: col }} />
            <span className="min-w-0 flex-1 truncate text-ink-2">{labelOf(x.s)}</span>
            <span className="shrink-0 text-[11px] text-ink-muted" title="How long money takes to double at this rate">
              {dbl ? `×2 every ${dbl < 10 ? dbl.toFixed(1) : Math.round(dbl)}y` : 'Never doubles'}
            </span>
            <span className="w-[4.5rem] shrink-0 whitespace-nowrap text-right text-[11px] font-semibold tabular-nums" style={{ color: col }} title="Share of the end value that is growth, not deposits">
              {Math.round(share * 100)}% growth
            </span>
          </div>
        )
      })}
    </div>
  )
}

function MeasuredLine({
  kind,
  spy,
  stock,
  stockErr,
  src,
  longRun,
  stats,
}: {
  kind: ScenarioKind
  spy: AssetReturns | null
  stock: AssetReturns | null
  stockErr: string | null
  src: SourcePortfolio | null
  longRun: LongRun
  /** A combined series' own numbers (the Portfolio Mix). */
  stats: ReturnType<typeof seriesStats>
}) {
  if (kind === 'mix' || kind === 'holdings')
    return stats ? (
      <p className="text-[11px] leading-snug text-ink-muted">
        Measured <b className="text-ink-2">{pct(stats.cagr)}/yr</b> · {stats.start} → {stats.end} ({stats.years.toFixed(1)}y they all have)
        <br />
        Worst drop <b className="text-down">{pct(stats.maxDrawdown, 0)}</b> ({stats.drawdownAt})
      </p>
    ) : (
      <p className="text-[11px] text-ink-muted">Turn it on to measure it from the tickers&apos; saved history.</p>
    )
  const a = kind === 'spy' ? spy : kind === 'stock' ? stock : null
  if (a)
    return (
      <p className="text-[11px] leading-snug text-ink-muted">
        Measured <b className="text-ink-2">{pct(a.cagr)}/yr</b> · {a.start} → {a.end}
        <br />
        Worst drop <b className="text-down">{pct(a.max_drawdown, 0)}</b>
        {a.drawdown_from && ` (${a.drawdown_from.slice(0, 7)})`}
      </p>
    )
  if (kind === 'stock' && stockErr) return <p className="text-[11px] text-warn">Not enough saved history for this stock yet.</p>
  if (kind === 'source' && src)
    return (
      <p className="text-[11px] leading-snug text-ink-muted">
        Raw <b className="text-ink-2">{pct(src.cagr)}/yr</b> vs SPY same days <b className="text-ink-2">{pct(src.spy_cagr)}/yr</b> · edge{' '}
        <b className={sourceEdge(src) >= 0 ? 'text-up' : 'text-down'}>{pct(sourceEdge(src))}/yr</b>
        {Math.abs(sourceEdge(src)) > EDGE_CAP && (
          <span className="text-ink-muted"> (S&amp;P + Edge uses {pct(usableEdge(src), 0)}, the cap)</span>
        )}
        <br />
        {src.calls} calls · {src.start} → {src.end}
        {src.short_sample && (
          <>
            <br />
            <span className="text-warn">Only {src.days} days of calls; too short to project from. Type your own rate.</span>
          </>
        )}
      </p>
    )
  if (kind === 'bank') return <p className="text-[11px] text-ink-muted">Set your bank&apos;s fixed deposit or savings rate.</p>
  if (kind === 'cash') return <p className="text-[11px] text-ink-muted">Idle money: no growth, and inflation eats it.</p>
  if (kind === 'sp500')
    return (
      <p className="text-[11px] leading-snug text-ink-muted">
        Measured <b className="text-ink-2">{pct(longRun.cagr)}/yr</b> · {longRun.start.slice(0, 4)} → {longRun.end}
        <br />
        Worst year <b className="text-down">{pct(longRun.worstYear[1] / 100, 0)}</b> ({longRun.worstYear[0]}) · best{' '}
        <b className="text-up">+{longRun.bestYear[1].toFixed(0)}%</b> ({longRun.bestYear[0]})
      </p>
    )
  return <p className="text-[11px] text-ink-muted">Any rate you want to test.</p>
}

function RangeFacts({
  band,
  cur,
  years,
  show,
  name,
  months,
  annual,
}: {
  band: NonNullable<ReturnType<typeof bootstrap>>
  cur: string
  years: number
  show: (v: number, y: number) => number
  name: string
  months: number
  /** The long-run S&P: its years before 2026 are annual totals spread evenly. */
  annual: boolean
}) {
  const end = band.points[band.points.length - 1]
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[
        { k: 'Bad Luck · 1 In 10', v: compact(show(end.p10, years), cur), c: 'text-down' },
        { k: 'Middle Path', v: compact(show(end.p50, years), cur), c: 'text-ink' },
        { k: 'Good Luck · 1 In 10', v: compact(show(end.p90, years), cur), c: 'text-up' },
        band.lastChance != null
          ? { k: 'Money Lasts', v: `${(band.lastChance * 100).toFixed(0)}% Of Futures`, c: band.lastChance >= 0.9 ? 'text-up' : band.lastChance >= 0.7 ? 'text-warn' : 'text-down' }
          : { k: 'Ends Below Put In', v: `${(band.lossChance * 100).toFixed(band.lossChance < 0.01 ? 1 : 0)}%`, c: band.lossChance > 0.1 ? 'text-warn' : 'text-ink-2' },
      ].map((t, i) => (
        <div key={t.k} className="sa-rise rounded-xl border border-hairline bg-page/40 px-2.5 py-2" style={{ animationDelay: `${i * 60}ms` }}>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{t.k}</div>
          <div className={`mt-0.5 text-[15px] font-bold tabular-nums ${t.c}`}>{t.v}</div>
        </div>
      ))}
      <p className="col-span-2 text-[11px] text-ink-muted sm:col-span-4">
        {band.paths} futures re-drawn from {name}&apos;s {months} measured months in 12-month blocks
        {annual ? ' (yearly totals before 2026, so the swings inside a year are smoothed)' : ''}. A short or unusually strong history makes the
        band look better than the future may be.
      </p>
    </div>
  )
}

function PastFacts({
  past,
  cur,
  g,
  labelOf,
  withdrawing,
}: {
  past: { cal: string[]; lines: { s: ScenarioState; pts: { m: string; value: number; contributed: number }[] | null; note?: string }[] }
  cur: string
  g: GrowthInputs
  labelOf: (s: ScenarioState) => string
  withdrawing: boolean
}) {
  const n = past.cal.length
  const rows = past.lines
    .map((l) => ({ l, end: l.pts ? l.pts[l.pts.length - 1] : null }))
    .sort((a, b) => (b.end?.value ?? -1) - (a.end?.value ?? -1))
  return (
    <div className="mt-3 space-y-1.5">
      <p className="text-[11.5px] text-ink-muted">
        Starting {past.cal[0]} with <span data-money>{money(g.start, cur)}</span>, adding {money(g.monthly, cur)} a month, through {past.cal[n - 1]} ({(n / 12).toFixed(1)} years):
      </p>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {rows.map(({ l, end }) => {
          const col = META[l.s.kind].color
          const irr = end && !withdrawing ? impliedRate({ start: g.start, monthly: g.monthly, stepUp: g.stepUp }, n, end.value) : null
          return (
            <div key={l.s.kind} className="flex items-center gap-2 rounded-lg border border-hairline bg-page/30 px-2.5 py-1.5 text-[12px]">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: col }} />
              <span className="min-w-0 flex-1 truncate text-ink-2">{labelOf(l.s)}</span>
              {end ? (
                <>
                  <span className="text-[11px] text-ink-muted">{pct(irr)}/yr</span>
                  <b className="tabular-nums text-ink">{compact(end.value, cur)}</b>
                </>
              ) : (
                <span className="text-[11px] text-ink-muted">{l.note}</span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
