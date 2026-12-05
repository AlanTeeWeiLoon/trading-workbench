import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { NavIcon } from '../layout/Sidebar'
import { Pager, usePager } from '../ui/Pager'
import { PageIcon } from '../ui/PageIcon'
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  deleteSavedBacktest,
  getCandles,
  getPatternExitQuality,
  getSavedBacktests,
  getStrategies,
  getPatterns,
  getWatchlists,
  runScreener,
  saveBacktests,
  updateSavedTrade,
} from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useStrategyToggles } from '../../lib/strategyToggle'
import { usePersistentState } from '../../hooks/usePersistentState'
import { usePolling } from '../../hooks/usePolling'
import { useSort } from '../../hooks/useSort'
import { ErrorNote } from '../ui/ErrorNote'
import { runBacktestJob, useBacktest, type RunConfig } from '../../lib/backtestStore'
import { useCandleExitSet, setCandleExitSet } from '../../lib/candleExitSetStore'
import { candlesToScanBars, setChartScanSnapshot } from '../../lib/chartScanStore'
import { pushToast } from '../../lib/toast'
import { PatternExitDrawer } from '../patterns/PatternExitDrawer'
import { usePnlFmt } from '../../lib/currency'
import { useIsCompact } from '../../lib/viewport'
import { useHints } from '../../lib/hints'
import { displayCode, withMarket } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { EMA_DEFS, bounceEmaKey, type MaKey } from '../../lib/sma'
import type {
  BacktestByStock,
  Account,
  BacktestRequest,
  BacktestResult,
  BacktestTrade,
  BounceEma,
  BounceFilter,
  EquityPoint,
  PatternExitQuality,
  SavedBacktest,
  SavedBacktestIn,
  SavedTrade,
  Timeframe,
  TrailMode,
} from '../../types'
import { StockPriceChart, type FillMarker, type TradeLevels, type TradeSegment } from '../charts/Charts'
import { CrosshairBox, crosshairCapture } from '../charts/ChartCrosshair'
import { BOUNCE_UP_STACK, isBounceStrategy } from '../strategies/Bounce'
import { FS_BASE, FS_CONTEXTS, StrategyChartModal, type ChartTarget } from '../strategies/ForceStrike'
import { THIRTY_TURN_SCREEN } from '../strategies/ThirtyTurn'
import { useConfirm } from '../ui/ConfirmDialog'
import { SearchableSelect } from '../ui/SearchableSelect'
import { Hint } from '../ui/Hint'
import { InfoTip, Tooltip as UiTooltip } from '../ui/Tooltip'
import { FilterDiagram } from '../backtest/FilterDiagram'
import { SkeletonBar } from '../ui/Skeleton'
import { StatTile } from '../ui/StatTile'
import { Th } from '../ui/Th'
import { useSortBy } from '../../hooks/useSortBy'
import { SortTh } from '../ui/SortTh'
import { Collapse, ExpandIcon } from '../ui/Disclosure'

/** A live backtest trade → the core fields we keep with a saved run (drops the
 *  heavy formation-signal object; starts with no remark, unpinned). */
const toSavedTrade = (t: BacktestTrade): SavedTrade => ({
  code: t.code,
  direction: t.direction,
  entry_date: t.entry_date,
  entry_price: t.entry_price,
  exit_date: t.exit_date,
  exit_price: t.exit_price,
  qty: t.qty,
  pnl: t.pnl,
  pnl_pct: t.pnl_pct,
  r_multiple: t.r_multiple,
  exit_reason: t.exit_reason,
  bars_held: t.bars_held,
  stop_price: t.stop_price,
  target_price: t.target_price,
  exit_stop: t.exit_stop,
  peak_price: t.peak_price,
  trail_giveback_pct: t.trail_giveback_pct,
  scale_out_pct: t.scale_out_pct,
  scale_price: t.scale_price,
  scale_date: t.scale_date,
  exit_pattern: t.exit_pattern,
  exit_pattern_name: t.exit_pattern_name,
  remark: null,
  pinned: false,
})

// Fields that make two runs the "same backtest". `codesText` is handled apart
// (trimmed), and `mode` is deliberately omitted — it's only how tickers are
// entered, not a different run.
const CONFIG_FIELDS: (keyof RunConfig)[] = [
  'strategyId', 'timeframe', 'start', 'end', 'size', 'targetR', 'targetScalePct',
  'sizing', 'riskDollars', 'stopSource', 'stopAtrMult', 'stopAtrPeriod', 'breakeven',
  'maxHold', 'requireContext', 'emas', 'bounceFilters', 'includeNear', 'direction', 'candlePatterns',
  'candleRequireTrend', 'candleExit', 'candleExitPatterns', 'candleExitAfter1r', 'trailLabel',
]

/** Do two run configs describe the same backtest? Gates Save, the "Edited" flag
 *  and Revert on the live settings still matching the result on screen. `b` is
 *  the TESTED run's snapshot: any field it never recorded (`undefined` — e.g. a
 *  result produced before that field existed) can't have been edited, so it's
 *  skipped rather than read as a permanent difference. Without this, a legacy
 *  result with no `codesText`/candle snapshot reads as forever-edited and the
 *  Revert button could never settle back to disabled. */
/* What makes a saved run "the same run" — mirrors _MERGE_KEYS + _NULLABLE_KEYS in
 * backend/app/routers/backtests.py, which is what actually decides on save.
 * A run matching a saved row on ALL of these merges into it; differing on ANY
 * one saves a new row beside it. The date range and the candle-exit pattern
 * set are deliberately NOT here: a longer/newer run extends the same row, and
 * a different pattern set just refreshes the stored patterns. */
type IdentityField = {
  label: string
  saved: (r: SavedBacktest) => unknown
  now: (c: RunConfig) => unknown
  fmt?: (v: unknown) => string
}
const onOff = (v: unknown) => (v ? 'on' : 'off')
const SAVE_IDENTITY: IdentityField[] = [
  { label: 'Timeframe', saved: (r) => r.timeframe, now: (c) => c.timeframe },
  { label: 'Position size', saved: (r) => r.position_size, now: (c) => c.size },
  { label: 'Target R', saved: (r) => r.target_r, now: (c) => c.targetR },
  { label: 'Scale-out %', saved: (r) => r.target_scale_pct ?? 100, now: (c) => c.targetScalePct },
  { label: 'Sizing', saved: (r) => r.sizing ?? 'notional', now: (c) => c.sizing },
  { label: 'Risk $', saved: (r) => r.risk_dollars ?? 50, now: (c) => c.riskDollars },
  { label: 'Stop', saved: (r) => r.stop_source ?? 'strategy', now: (c) => c.stopSource },
  { label: 'Stop ATR ×', saved: (r) => r.stop_atr_mult ?? 1.5, now: (c) => c.stopAtrMult },
  { label: 'ATR period', saved: (r) => r.stop_atr_period ?? 14, now: (c) => c.stopAtrPeriod },
  { label: 'Breakeven', saved: (r) => r.breakeven, now: (c) => c.breakeven, fmt: onOff },
  { label: 'Max hold', saved: (r) => r.max_hold_bars, now: (c) => c.maxHold },
  { label: 'Require context', saved: (r) => r.require_context, now: (c) => c.requireContext, fmt: onOff },
  { label: 'EMAs', saved: (r) => r.emas ?? null, now: (c) => c.emas, fmt: (v) => (v ? String(v) : 'all') },
  { label: 'Bounce filters', saved: (r) => r.bounce_filters ?? null, now: (c) => c.bounceFilters, fmt: (v) => (v ? String(v) : 'none') },
  { label: 'Near-EMA', saved: (r) => r.include_near ?? false, now: (c) => c.includeNear, fmt: onOff },
  { label: 'Trailing stop', saved: (r) => r.trail ?? null, now: (c) => c.trailLabel, fmt: (v) => (v ? String(v) : 'none') },
  { label: 'Direction', saved: (r) => r.direction ?? null, now: (c) => c.direction, fmt: (v) => (v ? String(v) : '—') },
  { label: 'Candle exit', saved: (r) => r.candle_exit ?? false, now: (c) => c.candleExit, fmt: onOff },
  { label: 'Entry patterns', saved: (r) => r.candle_patterns ?? null, now: (c) => c.candlePatterns, fmt: (v) => (v ? String(v) : 'all') },
  { label: 'Trend gate', saved: (r) => r.candle_require_trend ?? true, now: (c) => c.candleRequireTrend, fmt: onOff },
]

type IdentityDiff = { label: string; was: string; now: string }

/** How a result differs from one saved row, field by field. Empty = same setup. */
function identityDiffs(r: SavedBacktest, c: RunConfig): IdentityDiff[] {
  const out: IdentityDiff[] = []
  for (const f of SAVE_IDENTITY) {
    const a = f.saved(r)
    const b = f.now(c)
    if (a === b) continue
    const fmt = f.fmt ?? ((v: unknown) => (v == null ? '—' : String(v)))
    out.push({ label: f.label, was: fmt(a), now: fmt(b) })
  }
  return out
}

const sameConfig = (a: RunConfig, b: RunConfig): boolean => {
  // The universe matters (a ticker edit makes the result stale), but only when
  // the tested run actually recorded it.
  if (b.codesText != null && (a.codesText ?? '').trim() !== b.codesText.trim()) return false
  return CONFIG_FIELDS.every((f) => b[f] === undefined || a[f] === b[f])
}

/** Reconstruct the structured trailing-stop controls from a saved run's trail
 *  LABEL — the only trail info stored on a saved row. Mirrors the label format
 *  built by `trailLabel` above, so a retest reproduces the same run AND the
 *  re-derived label round-trips to the identical string (keeping Save gated). */
function parseTrail(label: string | null | undefined): {
  mode: TrailMode
  r: number
  atr: number
  pct: number
  dollar: number
  ma: number
  activate: number
  onClose: boolean
} {
  const base = { mode: 'off' as TrailMode, r: 1, atr: 3, pct: 8, dollar: 5, ma: 20, activate: 1, onClose: false }
  if (!label) return base
  const activate = Number(label.match(/@\+([\d.]+)R/)?.[1] ?? 1)
  const out = { ...base, activate, onClose: / on close$/.test(label) }
  let m: RegExpMatchArray | null
  if ((m = label.match(/^\$([\d.]+) give-back/))) return { ...out, mode: 'dollar', dollar: Number(m[1]) }
  if ((m = label.match(/^([\d.]+)R give-back/))) return { ...out, mode: 'r', r: Number(m[1]) }
  if ((m = label.match(/^([\d.]+)× ATR/))) return { ...out, mode: 'atr', atr: Number(m[1]) }
  if ((m = label.match(/^([\d.]+)%/))) return { ...out, mode: 'percent', pct: Number(m[1]) }
  if ((m = label.match(/^([\d.]+) EMA/))) return { ...out, mode: 'ma', ma: Number(m[1]) }
  if (/^swing structure/.test(label)) return { ...out, mode: 'structure' }
  return out
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtDateTick = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1] ?? ''} '${d.slice(2, 4)}`
const iso = (d: Date) => d.toISOString().slice(0, 10)
const daysAgo = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return iso(d)
}

const TF_OPTIONS: [Timeframe, string][] = [
  ['15m', '15-min'],
  ['30m', '30-min'],
  ['60m', '1-hour'],
  ['DAY', 'Daily'],
  ['WEEK', 'Weekly'],
]

// Intraday history is quota-limited on moomoo, so smaller timeframes offer
// (and default to) shorter ranges.
const RANGE_PRESETS: Record<Timeframe, [string, number][]> = {
  '15m': [['5D', 5], ['2W', 14], ['1M', 31]],
  '30m': [['2W', 14], ['1M', 31], ['3M', 92]],
  '60m': [['1M', 31], ['3M', 92], ['6M', 183]],
  DAY: [['1Y', 365], ['2Y', 730], ['3Y', 1095], ['5Y', 1825]],
  WEEK: [['2Y', 730], ['5Y', 1825], ['10Y', 3650]],
}
const TF_DEFAULT_DAYS: Record<Timeframe, number> = {
  '15m': 14,
  '30m': 31,
  '60m': 92,
  DAY: 730,
  WEEK: 1825,
}

/** "nvda, US.AMD  arm" -> ["US.NVDA","US.AMD","US.ARM"] (US. default, ≤30, dedup). */
function parseCodes(text: string): string[] {
  const out = text
    .split(/[\s,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .map((s) => (withMarket(s)))
  return [...new Set(out)].slice(0, 30)
}

const REASON_TONE: Record<string, string> = {
  TARGET: 'text-up',
  TRAIL: 'text-up',
  STOP: 'text-down',
  BREAKEVEN: 'text-ink-2',
  PATTERN: 'text-warn',
  TIME: 'text-ink-muted',
  EOD: 'text-ink-muted',
}

function EquityCurve({ points }: { points: EquityPoint[] }) {
  if (points.length === 0) return null
  const data = points.map((p, i) => ({ ...p, i }))
  return (
    <div className="h-64 w-full">
        <CrosshairBox fmt={(v) => `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`} axisSide="right">
          {(geomRef) => (
        <ResponsiveContainer debounce={80}>
          <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#2c2c2a" vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fill: '#898781', fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: '#383835' }}
              tickFormatter={fmtDateTick}
              minTickGap={44}
            />
            <YAxis
              orientation="right"
              tick={{ fill: '#898781', fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={56}
              tickFormatter={(v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 0 })}
            />
            <Tooltip
              contentStyle={{ backgroundColor: '#1a1a19', border: '1px solid #2c2c2a', borderRadius: 8, fontSize: 12 }}
              itemStyle={{ color: '#fff' }}
              labelStyle={{ color: '#c3c2b7' }}
              formatter={(v) => [`$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`, 'Equity']}
            />
            <ReferenceLine y={0} stroke="#383835" />
            <Line
              type="monotone"
              dataKey="equity"
              stroke="#3987e5"
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
            {crosshairCapture(geomRef)}
          </LineChart>
        </ResponsiveContainer>
          )}
        </CrosshairBox>
    </div>
  )
}

const today = () => new Date().toISOString().slice(0, 10)
// Days a [start, end] window spans; an empty/'latest' end counts as today. Used
// to light the matching Range chip by DURATION, so a retested saved run (whose
// start is an absolute past date, not `daysAgo(N)`) still selects its preset.
const spanDays = (s: string, e: string) => {
  if (!s) return NaN
  const endMs = e ? new Date(e).getTime() : Date.now()
  return Math.round((endMs - new Date(s).getTime()) / 86_400_000)
}
// "2026-07-24" → "Jul 24 '26" — the trades table repeats a date on every row
// next to a price, so it's shortened and set in a small muted type so the
// price it labels stays the thing the eye lands on.
const shortDate = (d: string) => {
  const [y, m, day] = d.split('-')
  return `${MONTHS[Number(m) - 1] ?? ''} ${Number(day)} '${y.slice(2)}`
}
const TF_SHORT: Record<string, string> = { '15m': '15m', '30m': '30m', '60m': '1h', DAY: 'D', WEEK: 'W' }

// How long ago a saved run was created, plus how many whole days — so a stale
// saved backtest (newer bars, hence possibly new valid trades, have landed
// since) can be flagged for a re-run.
const SAVED_STALE_DAYS = 7
function savedAgo(iso: string): { text: string; days: number } {
  const ms = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(ms / 60000)
  const days = Math.floor(ms / 86_400_000)
  let text: string
  if (mins < 1) text = 'just now'
  else if (mins < 60) text = `${mins}m ago`
  else if (mins < 1440) text = `${Math.floor(mins / 60)}h ago`
  else if (days < 30) text = `${days}d ago`
  else if (days < 365) text = `${Math.floor(days / 30)}mo ago`
  else text = `${Math.floor(days / 365)}y ago`
  return { text, days }
}

const UP = '#0ca30c'
const DOWN = '#d03b3b'

// The EMAs a bounce may be traded off, in the detector's own priority order.
// Selecting none means "all of them" — the default, and what the backend does
// with an empty list.
// Trailing-stop modes. Order is deliberate: 'r' first because it is the one
// scaled to the strategy's own risk unit, which is what makes it fire at all
// on a setup with a fixed R target (an ATR trail sized for open-ended trend
// following can be wider than the whole trade).
const TRAIL_MODES: [TrailMode, string, string][] = [
  ['off', 'Off', 'Exit only on the target, the stop, or breakeven'],
  ['r', 'Give back R', 'Trail so at most N × R is handed back from the best price'],
  ['atr', 'ATR (Chandelier)', "Chuck LeBeau's standard — hangs N × ATR under the highest high since entry, so it self-scales per stock"],
  ['ma', 'Moving average', 'Trail at an EMA — stay in while the trend structure holds'],
  ['structure', 'Swing structure', 'Trail behind the last swing low / high, plus an ATR buffer'],
  ['percent', 'Percent', 'Fixed % give-back — broker-native, but it does NOT adapt to the stock'],
  ['dollar', 'Dollar', 'Flat $ give-back off the peak (e.g. sell $5 below the best price) — simplest "let it run" rule'],
]

// Optional quality screens on a bounce signal. All OFF by default: they are
// context, not the setup, and gating on them silently hides valid formations.
const BOUNCE_FILTERS: [BounceFilter, string, string][] = [
  ['STOCH', 'Stochastics', '(5,3,3) oversold <30 for longs / overbought >70 for shorts, at the reversal'],
  ['MACD', 'MACD on side', 'MACD(50,100,9) on the trade\u2019s side, or no adverse cross in the last 5 bars'],
  ['STRONG_CONFIRM', 'Strong confirmation', 'the confirmation closed beyond the reversal\u2019s high/low, not just its body'],
  ['REQUIRE_TESTED', 'Require Proven Support', 'only take a bounce off an EMA that has already held as support (in the trade\u2019s direction) at least twice in the prior ~60 bars \u2014 trading proven levels. Measured to 2.5\u00d7 the net and 4\u00d7 the per-trade expectancy on the recommended universe (it subsumes Skip Weak Bounce)'],
  ['SKIP_CHOP', 'Skip Weak Bounce', 'skip a bounce that coiled ON the EMA (price glued within ~2% for the last 4 bars) when the line has no proven support yet (fewer than 2 prior tests) \u2014 the sideways, weak-support case that whipsaws the stop'],
  ['CHOP_BUFFER', 'Chop Buffer Bar', 'same weak coil, but instead of skipping, wait ONE bar and enter only if it breaks OUT decisively above the confirmation high (a buffer candle to confirm the move resolves up)'],
  // Market / quality gates (backtest_service._bounce_gate). Measured 2026-10-27,
  // longs, 96 long-history tickers, 2017-06 to 2026-10, 2R / breakeven / 40 bars.
  ['VOLUME_CONFIRM', 'Volume Confirm', 'the confirmation bar\u2019s volume is over 1.2\u00d7 its 20-bar average. Measured on WEEKLY: +0.26 \u2192 +0.37R a trade on Aggressive (+0.24 \u2192 +0.35R Basic), win rate 35% \u2192 41%, better in all four halves of the data; about 70% fewer trades. Daily: no clear gain'],
  ['RS_LEADER', 'RS Leader', 'the stock beat SPY over the last 63 bars (13 weeks); a short needs it to have lagged. Measured on weekly: +0.26 \u2192 +0.32R a trade, better in all four halves, about 45% fewer trades. Daily: flat on Aggressive, +0.12 \u2192 +0.15R on Basic'],
  ['MARKET_REGIME', 'Market Regime', 'SPY on the trade\u2019s side of its 200-day EMA (40-week on the weekly). Measured: it HURTS on daily (+0.13 \u2192 +0.11R a trade) and is mixed on weekly, so the market\u2019s trend is not where the bounce losses come from. Dates before SPY\u2019s saved history pass'],
  ['ADX_TREND', 'ADX Trend', 'ADX(14) over 20 on the signal bar: trending, not ranging. Measured: hurts on daily (+0.13 \u2192 +0.09R a trade), neutral on weekly'],
  ['ATR_STOP_FLOOR', 'ATR Stop Floor', 'a stop closer than 1\u00d7ATR is widened to 1\u00d7ATR (a whipsaw guard) instead of skipping the trade. Measured: neutral (about +0.006R a trade)'],
  ['SKIP_ALL_COILS', 'Skip All Coils', 'skip EVERY coil on the EMA \u2014 tested or not (the broader form of Skip Weak Bounce). Portfolio-neutral on the recommended set but cleans up sideways-chop losers on individual names; it also drops the profitable coils on a proven EMA, so total net is a touch lower than Skip Weak Bounce'],
]
// The measured Weekly defaults (2026-10-27: better R a trade in all four halves
// of the data). Switching the timeframe to Weekly turns them on, and switching
// back off Weekly turns them off; either can still be toggled by hand.
const WEEKLY_DEFAULT_FILTERS: BounceFilter[] = ['VOLUME_CONFIRM', 'RS_LEADER']
// key \u2192 [friendly label, why] so saved-row chips can name a raw filter key.
const FILTER_META = new Map(BOUNCE_FILTERS.map(([k, l, why]) => [k, { label: l, why }]))

// The three coil filters overlap: a broader one makes narrower ones redundant.
// Precedence SKIP_ALL_COILS > CHOP_BUFFER > SKIP_CHOP \u2014 mirrors backtest_service
// (SKIP_ALL_COILS skips every coil first; CHOP_BUFFER wins over SKIP_CHOP on the
// weak subset). A superseded filter is still "on" but has no effect, so the UI
// dims it. Returns the superseding filter key, or null.
const FILTER_SUPERSEDES: Partial<Record<BounceFilter, BounceFilter[]>> = {
  SKIP_ALL_COILS: ['CHOP_BUFFER', 'SKIP_CHOP'],
  CHOP_BUFFER: ['SKIP_CHOP'],
}
function supersededBy(key: BounceFilter, active: readonly BounceFilter[]): BounceFilter | null {
  for (const broader of Object.keys(FILTER_SUPERSEDES) as BounceFilter[]) {
    if (active.includes(broader) && FILTER_SUPERSEDES[broader]?.includes(key)) return broader
  }
  return null
}

/** A compact icon + value chip for the saved-run settings strip \u2014 replaces the
 *  old plain-text "\u00b7 target 1.7R" run so each setting reads at a glance. */
function SettingChip({
  icon,
  children,
  tone = 'default',
}: {
  icon: React.ReactNode
  children: React.ReactNode
  tone?: 'default' | 'warn' | 'up'
}) {
  const toneCls =
    tone === 'warn'
      ? 'border-warn/40 bg-warn/10 text-warn'
      : tone === 'up'
        ? 'border-up/40 bg-up/10 text-up'
        : 'border-hairline bg-page/60 text-ink-2'
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${toneCls}`}
    >
      <span className="opacity-80" aria-hidden>
        {icon}
      </span>
      {children}
    </span>
  )
}

const FunnelIcon = () => (
  <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden>
    <path d="M1 2h10l-3.6 4.2V10L4.6 8.4V6.2z" fill="currentColor" opacity={0.85} />
  </svg>
)

const BOUNCE_EMAS: [BounceEma, string][] = [
  ['EMA18', '18'],
  ['EMA50', '50'],
  ['EMA100', '100'],
  ['EMA150', '150'],
  ['EMA200', '200'],
]

/** Price chart for ONE backtested ticker with every simulated entry and exit
 *  marked — the same chart component the stock page uses for real fills, so a
 *  backtest reads exactly like live activity does: line / candlestick toggle,
 *  per-SMA legend toggles, and the OHLC tooltip. On top of that each trade gets
 *  an entry→exit leg, green when it made money and red when it didn't, so the
 *  buy and the sell that belong together are obvious at a glance.
 *
 *  Marker colour follows the SIDE, not the outcome (a short's entry is a sell),
 *  matching the stock page; the leg colour carries the outcome. */
function TradeChart({
  result,
  timeframe,
  start,
  stratLabel,
  selected,
  onSelectTrade,
  runEmas,
  strategyId,
}: {
  result: BacktestResult
  timeframe: Timeframe
  start: string
  stratLabel: string
  selected: BacktestTrade | null
  /** Toggle the selected trade — called when a fill marker is clicked on the
   *  chart, so the Trades panel selects it (same behaviour as a row click). */
  onSelectTrade: (t: BacktestTrade) => void
  runEmas: string | null // the run's EMA filter, e.g. "EMA50" or "EMA50,EMA100"
  strategyId: string
}) {
  const codes = useMemo(() => result.by_stock.map((b) => b.code), [result])
  // Survives navigation like the rest of the page; falls back to the first
  // ticker whenever the remembered one isn't in the current result.
  const [picked, setPicked] = usePersistentState('bt.chartCode', '')
  const code = codes.includes(picked) ? picked : codes[0]

  // Picking a trade from the ledger jumps the chart to that trade's ticker.
  useEffect(() => {
    if (selected && codes.includes(selected.code) && selected.code !== picked) {
      setPicked(selected.code)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  // Enough history to cover the whole tested window (+ a little context), PLUS a
  // warm-up buffer BEFORE the window start so the long moving averages are
  // already seeded at the left edge instead of blank for their warm-up. A
  // 200-period EMA is seeded with the SMA and then converges, so it needs ~1000
  // bars (not just its 200) before it settles on its true value — too little and
  // the plotted 200-EMA reads low and disagrees with the detector that generated
  // the trades. Bars → calendar days depends on the tf. Capped at the backend's
  // 4000-day ceiling, which clears a multi-year span plus this warmup.
  const days = useMemo(() => {
    const from = new Date(`${start}T00:00:00Z`).getTime()
    const base = Math.ceil((Date.now() - from) / 86_400_000) + 5
    // Calendar days per bar: daily ≈ 7/5; weekly = 7; intraday packs many bars
    // per trading day, so far fewer calendar days seed the same bar count.
    const calPerBar =
      timeframe === 'WEEK' ? 7 : timeframe === 'DAY' ? 1.4
        : timeframe === '60m' ? 0.22 : timeframe === '30m' ? 0.11 : 0.06
    // ~1000 target bars = the 200-period seed + enough runway for EMA200 to
    // converge, matching the backend detectors' warmup so the lines agree.
    const warmup = Math.ceil(1000 * calPerBar)
    return Math.min(4000, Math.max(7, base + warmup))
  }, [start, timeframe])
  const candles = usePolling(
    () => getCandles(code, days, timeframe),
    600_000,
    [code, days, timeframe],
  )

  // Only trades whose bars are actually on the chart: a trade older than the
  // loaded history has no x position, and plotting it would put the marker (and
  // its leg) at an undefined coordinate.
  const trades = useMemo(() => {
    const bars = new Set((candles.data ?? []).map((c) => c.time))
    return result.trades.filter(
      (t) => t.code === code && bars.has(t.entry_date) && bars.has(t.exit_date),
    )
  }, [result.trades, code, candles.data])

  const fills = useMemo<FillMarker[]>(() => {
    const out: FillMarker[] = []
    for (const t of trades) {
      const long = t.direction !== 'SHORT'
      const r = `${t.r_multiple > 0 ? '+' : ''}${t.r_multiple.toFixed(2)}R`
      out.push({
        date: t.entry_date,
        price: t.entry_price,
        side: long ? 'BUY' : 'SELL',
        label: `Entry (${long ? 'long' : 'short'})`,
      })
      out.push({
        date: t.exit_date,
        price: t.exit_price,
        side: long ? 'SELL' : 'BUY',
        label: `Exit · ${t.exit_reason} · ${r} ·`,
      })
    }
    return out
  }, [trades])

  const segments = useMemo<TradeSegment[]>(
    () =>
      trades.map((t) => ({
        x1: t.entry_date,
        y1: t.entry_price,
        x2: t.exit_date,
        y2: t.exit_price,
        color: t.pnl >= 0 ? UP : DOWN,
      })),
    [trades],
  )

  // The selected trade's stop/target plan, but only while the chart is showing
  // that trade's ticker (the plan prices are meaningless on another stock's
  // axis). Framing the trade is left to focusRange.
  const levels = useMemo<TradeLevels | null>(() => {
    if (!selected || selected.code !== code) return null
    return {
      x1: selected.entry_date,
      x2: selected.exit_date,
      entry: selected.entry_price,
      stop: selected.stop_price,
      target: selected.target_price,
      exitStop: selected.exit_stop,
      peak: selected.peak_price,
      giveback: selected.trail_giveback_pct,
    }
  }, [selected, code])
  // Memoised so its identity is stable across unrelated re-renders (e.g. the
  // health poll refreshing `account`). A fresh object each render would retrigger
  // the chart's focus effect and snap the user's zoom/pan back every poll.
  const focusRange = useMemo(
    () =>
      selected && selected.code === code
        ? { x1: selected.entry_date, x2: selected.exit_date }
        : null,
    [selected, code],
  )
  // Which EMA to auto-light on the chart. A selected trade wins — show the line
  // it bounced off. With nothing selected, if the whole run was filtered to a
  // SINGLE EMA, light that one so the setup's reference average is visible right
  // after the run without having to click a trade first.
  const forceMa = useMemo<MaKey | null>(() => {
    if (selected && selected.code === code && selected.bounce_signal)
      return bounceEmaKey(selected.bounce_signal.ema)
    // Thirty Turn is built on one line: the EMA30 it tests and turns up from.
    if (strategyId === 'thirty_turn') return 'ema30' as MaKey // chart keys are ema<n> for every EMA period shown
    const only = (runEmas ?? '').split(',').filter(Boolean)
    return only.length === 1 ? bounceEmaKey(only[0]) : null
  }, [selected, code, runEmas, strategyId])

  // Send the EXACT bars this chart drew to the Chart Scan page — the same
  // visible window (warm-up trimmed), so the pattern scan sees what you see.
  const scanChart = () => {
    const all = candlesToScanBars(candles.data, timeframe, start)
    if (all.length === 0) return
    // A selected trade → window the capture around ITS bars (± context) and pass
    // the trade window as `focus`, so the scan page can point out only the
    // pattern(s) inside that trade. Otherwise cap to the most recent ~200 bars —
    // the legible window the chart opens on — instead of a multi-year wall.
    let bars = all.slice(-200)
    let focus: { x1: string; x2: string; label: string } | null = null
    if (selected && selected.code === code) {
      const i1 = all.findIndex((b) => b.date === selected.entry_date)
      const i2 = all.findIndex((b) => b.date === selected.exit_date)
      if (i1 >= 0 && i2 >= 0) {
        const lo = Math.max(0, Math.min(i1, i2) - 40)
        const hi = Math.min(all.length - 1, Math.max(i1, i2) + 40)
        bars = all.slice(lo, hi + 1)
        focus = { x1: selected.entry_date, x2: selected.exit_date, label: `${displayCode(code)} trade` }
      }
    }
    setChartScanSnapshot({
      code,
      title: `${displayCode(code)} — ${stratLabel}`,
      timeframe: timeframe === 'WEEK' ? 'WEEK' : 'DAY',
      bars,
      createdAt: Date.now(),
      focus,
    })
    window.location.hash = '#/chart-scan'
  }

  return (
    <StockPriceChart
      candles={candles.data}
      fills={fills}
      segments={segments}
      levels={levels}
      focusRange={focusRange}
      forceMa={forceMa}
      visibleFrom={start}
      loading={candles.data === null && !candles.error}
      title={displayCode(code)}
      timeframe={timeframe}
      zoomable
      onFillSelect={(d) => {
        // Click a buy/sell dot → select that trade in the Trades panel. Match
        // its entry bar first (the "entry ploy"), else its exit bar.
        const t =
          trades.find((x) => x.entry_date === d) ?? trades.find((x) => x.exit_date === d)
        if (t) onSelectTrade(t)
      }}
      heightClass="h-[34rem]"
      buyLabel="Buy"
      sellLabel="Sell"
      emptyText={
        candles.error
          ? `Chart unavailable: ${candles.error}`
          : 'No candle data for this ticker yet'
      }
      legendExtra={
        <>
          <LegendLine color={UP} label="Winning Trade" />
          <LegendLine color={DOWN} label="Losing Trade" />
        </>
      }
      actions={
        <>
          {codes.length > 1 && (
            <SearchableSelect
              value={code}
              onChange={setPicked}
              options={codes.map((c) => ({ value: c, label: displayCode(c) }))}
              title="Which backtested ticker to chart"
              menuWidth="w-44"
              buttonClassName="rounded-lg border border-hairline bg-page px-2 py-1 text-xs font-semibold text-ink-2 focus:border-edge focus:outline-none"
            />
          )}
          <button
            type="button"
            onClick={scanChart}
            disabled={!candles.data || candles.data.length === 0}
            title="Scan these bars for candlestick patterns on the Chart Scan page"
            className="cursor-pointer rounded-lg border border-edge px-2 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            🔎 Scan patterns
          </button>
        </>
      }
    />
  )
}

/** Dashed swatch — a trade leg is a line, not a dot, so its legend says so. */
function LegendLine({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">
      <span
        className="h-0 w-4 border-t-2 border-dashed"
        style={{ borderColor: color }}
      />
      {label}
    </span>
  )
}

// ─── Trade Detail drawer ─────────────────────────────────────────────────────
// A right-side drawer that breaks one trade down in words and numbers: the
// timeline, the stop's journey, how the P&L was computed (blended legs for a
// scale-out; peak → give-back for a trailing stop) and the run settings it came
// from. The page chart stays behind it (the row is already highlighted) and the
// annotated formation is one click away via the row's 📈 button.

/** The formation-annotation target for a trade, honouring the RUN's Target R. */
function formationTarget(t: BacktestTrade, timeframe: Timeframe, targetR: number): ChartTarget {
  return {
    code: t.code,
    match: t.signal ?? undefined,
    bounce: t.bounce_signal ?? undefined,
    bfb: t.bfb_signal ?? undefined,
    tt: t.tt_signal ?? undefined,
    timeframe,
    plan: { entry: t.entry_price, stop: t.stop_price, target: t.target_price, rLabel: `${targetR}R` },
  }
}

function DetailRow({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="shrink-0 text-ink-muted">{label}</span>
      <span className={`text-right tabular-nums ${tone ?? 'text-ink-2'}`}>{value}</span>
    </div>
  )
}

function DetailCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-hairline bg-page/30 p-3">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{title}</p>
      {children}
    </div>
  )
}

function TradeDetailPanels({ trade: t, config }: { trade: BacktestTrade; config: RunConfig }) {
  const { fmt } = usePnlFmt()
  const px = (p: number) => p.toFixed(2)
  const long = t.direction !== 'SHORT'
  const scaled = t.scale_out_pct != null && t.scale_price != null

  // ── P&L maths (matches the engine: risk = |entry−stop|, 1R in dollars) ──
  const riskPerShare = Math.abs(t.entry_price - t.stop_price)
  const oneR = riskPerShare * t.qty
  const peakR = riskPerShare > 0 ? (long ? t.peak_price - t.entry_price : t.entry_price - t.peak_price) / riskPerShare : 0
  const leg1Qty = scaled ? (t.qty * (t.scale_out_pct as number)) / 100 : 0
  const leg2Qty = t.qty - leg1Qty
  const legPnl = (exit: number, qty: number) => (long ? exit - t.entry_price : t.entry_price - exit) * qty
  const leg1Pnl = scaled ? legPnl(t.scale_price as number, leg1Qty) : 0
  const leg2Pnl = legPnl(t.exit_price, leg2Qty)

  const story = (() => {
    switch (t.exit_reason) {
      case 'TARGET':
        return scaled
          ? `Tagged the +${config.targetR}R target at ${px(t.target_price)} and banked ${t.scale_out_pct}%; the runner then exited at ${px(t.exit_price)}.`
          : `Tagged the +${config.targetR}R target at ${px(t.target_price)} and closed the whole position.`
      case 'STOP':
        return `Hit the initial stop at ${px(t.stop_price)} — a full −1R loss.`
      case 'BREAKEVEN':
        return `Advanced, then pulled back to the breakeven stop (${px(t.exit_stop)}) and closed roughly flat.`
      case 'TRAIL':
        return `Ran to a peak of ${px(t.peak_price)} (+${peakR.toFixed(2)}R MFE), then the trailing stop ${
          t.trail_giveback_pct != null ? `gave back ${t.trail_giveback_pct}% from the peak and ` : ''
        }closed it at ${px(t.exit_price)} (stop trailed up to ${px(t.exit_stop)}).`
      case 'PATTERN':
        return `${t.exit_pattern_name ?? 'An opposing candlestick reversal'} printed at ${px(t.exit_price)}${
          t.peak_price ? ` (after a +${peakR.toFixed(2)}R peak)` : ''
        } — closed early to protect the open gain before it could round-trip to the stop.`
      case 'TIME':
        return `Reached the ${config.maxHold}-bar max hold still open; marked out at ${px(t.exit_price)}.`
      case 'EOD':
        return `Still open at the end of the tested data; marked out at ${px(t.exit_price)}.`
      default:
        return `Closed at ${px(t.exit_price)}.`
    }
  })()

  const targetMode =
    config.targetScalePct >= 100 ? 'Full exit at target'
      : config.targetScalePct <= 0 ? 'No fixed target (trail only)'
        : `Scale ${config.targetScalePct}% at target, trail the rest`
  const pnlTone = t.pnl > 0 ? 'text-up' : t.pnl < 0 ? 'text-down' : 'text-ink-2'
  const beMoved = Math.abs(t.exit_stop - t.stop_price) > 1e-6

  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-ink-2">{story}</p>

        <DetailCard title="Result">
          <div className="flex items-end justify-between gap-3">
            <span className={`text-2xl font-bold tabular-nums ${pnlTone}`}>
              {t.pnl > 0 ? '+' : ''}{fmt(t.pnl)}
            </span>
            <span className={`text-right text-sm tabular-nums ${pnlTone}`}>
              {t.r_multiple > 0 ? '+' : ''}{t.r_multiple.toFixed(2)}R
              <span className="ml-1 text-ink-muted">· {t.pnl_pct > 0 ? '+' : ''}{t.pnl_pct.toFixed(1)}%</span>
            </span>
          </div>
          <div className={`mt-1 text-xs font-semibold uppercase ${REASON_TONE[t.exit_reason] ?? 'text-ink-2'}`}>
            {t.exit_reason}{t.direction === 'SHORT' ? ' · short' : ''}
          </div>
        </DetailCard>

        <DetailCard title="Timeline">
          <DetailRow label="Entry" value={`${px(t.entry_price)} · ${shortDate(t.entry_date)}`} />
          {scaled && t.scale_date && (
            <DetailRow label={`Scale ${t.scale_out_pct}%`} value={`${px(t.scale_price as number)} · ${shortDate(t.scale_date)}`} tone="text-up" />
          )}
          <DetailRow label="Peak (MFE)" value={`${px(t.peak_price)} · +${peakR.toFixed(2)}R`} tone="text-up" />
          <DetailRow label="Exit" value={`${px(t.exit_price)} · ${shortDate(t.exit_date)}`} />
          {t.exit_reason === 'PATTERN' && (
            <DetailRow
              label="Exit trigger"
              tone="text-warn"
              value={
                t.exit_pattern_name ? (
                  <a
                    href={`#/learn/patterns/${t.exit_pattern}`}
                    className="hover:underline"
                    title="Open this pattern in the Learn library"
                  >
                    🕯️ {t.exit_pattern_name} ↗
                  </a>
                ) : (
                  'opposing reversal (re-run to name it)'
                )
              }
            />
          )}
          <DetailRow label="Held" value={`${t.bars_held} bar${t.bars_held === 1 ? '' : 's'}`} />
        </DetailCard>

        <DetailCard title="Stop Journey">
          <DetailRow label="Initial Stop" value={px(t.stop_price)} tone="text-down" />
          <DetailRow
            label={beMoved ? (t.exit_reason === 'BREAKEVEN' ? 'Moved to Breakeven' : 'Trailed to') : 'Stop at Exit'}
            value={px(t.exit_stop)}
            tone={beMoved ? 'text-warn' : 'text-ink-2'}
          />
          {t.trail_giveback_pct != null && (
            <DetailRow label="Give-back from peak" value={`${t.trail_giveback_pct}%`} tone="text-warn" />
          )}
          <DetailRow label="Target" value={px(t.target_price)} tone="text-up" />
        </DetailCard>

        <DetailCard title="How the P&L Was Calculated">
          <div className="space-y-0.5 text-[13px] tabular-nums text-ink-2">
            <DetailRow label="Shares" value={t.qty.toFixed(2)} />
            <DetailRow label="Notional" value={fmt(t.qty * t.entry_price)} />
            <DetailRow label={`Risk / share (|entry−stop|)`} value={px(riskPerShare)} />
            <DetailRow label="1R (total risk)" value={fmt(oneR)} />
            <div className="my-1.5 border-t border-hairline" />
            {scaled ? (
              <>
                <DetailRow
                  label={`Leg 1 · ${t.scale_out_pct}% (${leg1Qty.toFixed(2)} shares)`}
                  value={`(${px(t.scale_price as number)}−${px(t.entry_price)}) → ${t.pnl >= 0 ? '' : ''}${fmt(leg1Pnl)}`}
                  tone={leg1Pnl >= 0 ? 'text-up' : 'text-down'}
                />
                <DetailRow
                  label={`Leg 2 · ${100 - (t.scale_out_pct as number)}% (${leg2Qty.toFixed(2)} shares)`}
                  value={`(${px(t.exit_price)}−${px(t.entry_price)}) → ${fmt(leg2Pnl)}`}
                  tone={leg2Pnl >= 0 ? 'text-up' : 'text-down'}
                />
              </>
            ) : (
              <DetailRow
                label={`${long ? 'exit − entry' : 'entry − exit'} × shares`}
                value={`(${px(long ? t.exit_price : t.entry_price)}−${px(long ? t.entry_price : t.exit_price)}) × ${t.qty.toFixed(2)}`}
              />
            )}
            <DetailRow label="Net P&L" value={`${t.pnl > 0 ? '+' : ''}${fmt(t.pnl)}`} tone={pnlTone} />
            <DetailRow label="R = P&L ÷ 1R" value={`${t.r_multiple > 0 ? '+' : ''}${t.r_multiple.toFixed(2)}R`} tone={pnlTone} />
          </div>
        </DetailCard>

        <DetailCard title="Run Settings">
          <DetailRow label="Target" value={`${config.targetR}R`} />
          <DetailRow label="At Target" value={targetMode} />
          <DetailRow label="Trailing Stop" value={config.trailLabel ?? 'off'} />
          <DetailRow
            label="Risk Model"
            value={config.sizing === 'risk' ? `Fixed risk ${fmt(config.riskDollars)}/trade` : 'Notional (fixed position $)'}
          />
          <DetailRow
            label="Stop Source"
            value={config.stopSource === 'atr' ? `${config.stopAtrMult}× ATR(${config.stopAtrPeriod})` : 'Strategy stop'}
          />
          <DetailRow label="Breakeven" value={config.breakeven ? 'on' : 'off'} />
          <DetailRow label="Max Hold" value={`${config.maxHold} bars`} />
        </DetailCard>
    </div>
  )
}

function TradeDetailSidePanel({
  trade,
  config,
  stratLabel,
  onClose,
}: {
  trade: BacktestTrade | null
  config: RunConfig
  stratLabel: string
  onClose: () => void
}) {
  // An in-flow column (not an overlay): it sits beside the page and shrinks it,
  // so the trade's numbers can be read against the chart / trades / settings.
  // Sticky so it stays in view while the page scrolls; Esc closes it.
  useEffect(() => {
    if (!trade) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [trade, onClose])

  if (!trade) return null
  return (
    <aside className="sticky top-4 flex max-h-[calc(100vh-2rem)] w-80 shrink-0 flex-col self-start overflow-hidden rounded-xl border border-hairline bg-surface shadow-xl xl:w-96">
      <div className="flex items-start justify-between gap-4 border-b border-hairline px-4 py-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-ink">
            {displayCode(trade.code)} · {trade.direction} · {trade.exit_reason}
          </div>
          <div className="mt-0.5 text-xs text-ink-muted">
            {stratLabel} · {shortDate(trade.entry_date)} → {shortDate(trade.exit_date)}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close (Esc)"
          className="shrink-0 cursor-pointer rounded-lg border border-edge px-2 py-1 text-sm text-ink-muted hover:text-ink"
        >
          ✕
        </button>
      </div>
      <div className="overflow-y-auto p-4">
        <TradeDetailPanels trade={trade} config={config} />
      </div>
    </aside>
  )
}

const NO_BY_STOCK: BacktestByStock[] = []

export function BacktestPage({ account, focusCode }: { account: Account; focusCode?: string }) {
  // The Trades table is `table-fixed` inside `overflow-x-hidden`, so it never
  // scrolls sideways - it SQUEEZES. Ten columns in a phone's ~360px is ~36px
  // each, unreadable. CSS-hiding cells would desync the <colgroup> widths, so
  // the column set is decided here instead and the colgroup built to match.
  const compact = useIsCompact()
  const { fmt, cur } = usePnlFmt()
  const confirm = useConfirm()
  const canWrite = useCanWrite()
  /** The saved-result library is the only part of this page that writes;
   *  running a backtest is a POST but produces nothing to store. */
  const blockedOffline = () => {
    if (canWrite) return false
    pushToast(CANNOT_WRITE_HINT, { tone: 'error' })
    return true
  }
  const hintsOn = useHints()

  const strategies = usePolling(getStrategies, 600_000)
  const backtestable = useMemo(
    () => (strategies.data ?? []).filter((s) => s.status.backtest),
    [strategies.data],
  )
  const stratName = (id: string) =>
    (strategies.data ?? []).find((s) => s.id === id)?.name ?? id
  const watchlists = usePolling(getWatchlists, 300_000)
  const [strategyId, setStrategyId] = usePersistentState('bt.strategyId', 'bullish_force_strike')
  // A remembered strategy that's since been switched off (a Bounce variant —
  // lib/strategyToggle) falls to the one that's on, else Force Strike.
  const { active: bounceOn, isOn } = useStrategyToggles()
  useEffect(() => {
    if (!isOn(strategyId)) setStrategyId(bounceOn ?? 'bullish_force_strike')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strategyId, bounceOn])

  // Persist config + result across navigation (the page unmounts on route
  // change) so a backtest isn't lost and re-run every time. Keyed `bt.*`.
  // Single-stock is the default, cleaner focus (no cross-stock breakdown);
  // multi-stock brings back the universe input + the By-stock table.
  const [mode, setMode] = usePersistentState<'single' | 'multi'>('bt.mode', 'single')
  const [codesText, setCodesText] = usePersistentState('bt.codesText', '')
  // Arrived from a stock page ('#/backtest/{code}'): test just that ticker.
  useEffect(() => {
    if (!focusCode) return
    setMode('single')
    setCodesText(displayCode(focusCode))
  }, [focusCode]) // eslint-disable-line react-hooks/exhaustive-deps
  const [timeframe, setTimeframe] = usePersistentState<Timeframe>('bt.timeframe', 'DAY')
  const [start, setStart] = usePersistentState('bt.start', daysAgo(730))
  const [end, setEnd] = usePersistentState('bt.end', today())
  const [size, setSize] = usePersistentState('bt.size', 1000)
  // Position sizing. 'notional' = deploy `size` per trade; 'risk' = size so a
  // full stop loses `riskDollars` (= 1R), and `size` becomes the account base
  // for return %. Stop source: the formation's own stop, or an ATR-based stop.
  const [sizing, setSizing] = usePersistentState<'notional' | 'risk'>('bt.sizing', 'notional')
  const [riskDollars, setRiskDollars] = usePersistentState('bt.riskDollars', 50)
  const [stopSource, setStopSource] = usePersistentState<'strategy' | 'atr'>('bt.stopSource', 'strategy')
  const [stopAtrMult, setStopAtrMult] = usePersistentState('bt.stopAtrMult', 1.5)
  const [stopAtrPeriod, setStopAtrPeriod] = usePersistentState('bt.stopAtrPeriod', 14)
  const [requireContext, setRequireContext] = usePersistentState('bt.requireContext', true)
  const [targetR, setTargetR] = usePersistentState('bt.targetR', 2)
  // What the target does. Canonical value: 100 = full exit at target, 0 = no
  // fixed target (trail/stop run the trade), between = scale-out % banked there.
  // The 3-way selector below derives its mode from this single number.
  const [targetScalePct, setTargetScalePct] = usePersistentState('bt.targetScalePct', 100)
  const targetMode: 'full' | 'scale' | 'none' =
    targetScalePct >= 100 ? 'full' : targetScalePct <= 0 ? 'none' : 'scale'
  // How the target reads in the run summary line.
  const targetPhrase =
    targetMode === 'none'
      ? 'no fixed target'
      : targetMode === 'scale'
        ? `scale ${targetScalePct}% out at ${targetR}R, rest trails`
        : `target ${targetR}R`
  const [breakeven, setBreakeven] = usePersistentState('bt.breakeven', true)
  const [maxHold, setMaxHold] = usePersistentState('bt.maxHold', 40)
  const [advanced, setAdvanced] = usePersistentState('bt.advanced', false)
  // Bounce only. Empty = every EMA, which is the default; picking one or two
  // measures those on their own instead of blending all five into one number.
  const [emas, setEmas] = usePersistentState<BounceEma[]>('bt.emas', [])
  const [bFilters, setBFilters] = usePersistentState<BounceFilter[]>('bt.bounceFilters', [])
  const [includeNear, setIncludeNear] = usePersistentState<boolean>('bt.includeNear', false)
  // Candle reversal only. Empty patterns = trade every reversal pattern.
  const isCandle = strategyId === 'candle_reversal'
  const candleDefs = usePolling(getPatterns, 600_000)
  const [candlePatterns, setCandlePatterns] = usePersistentState<string[]>('bt.candlePatterns', [])
  const [candleRequireTrend, setCandleRequireTrend] = usePersistentState('bt.candleRequireTrend', true)
  // Candlestick EXIT — works on ANY strategy (close a long on a bearish pattern).
  const [candleExit, setCandleExit] = usePersistentState('bt.candleExit', false)
  // The enabled pattern SET is shared (backend-synced) so Learn edits it too.
  const { patterns: candleExitPatterns } = useCandleExitSet()
  const [candleExitAfter1r, setCandleExitAfter1r] = usePersistentState('bt.candleExitAfter1r', true)
  // The pattern-picker drawer + its per-pattern good-exit scores (measured on demand).
  const [exitDrawerOpen, setExitDrawerOpen] = useState(false)
  const [exitQuality, setExitQuality] = useState<PatternExitQuality[] | null>(null)
  const [exitQualityLoading, setExitQualityLoading] = useState(false)
  const [exitQualityHint, setExitQualityHint] = useState('')
  // Which side(s) to trade. Only strategies whose def is two-sided (BOTH, e.g.
  // Bounce) expose the selector; a LONG-only strategy (Force Strike, BFB)
  // hides it and never sends it — the engine trades long regardless.
  const [direction, setDirection] = usePersistentState<'LONG' | 'SHORT' | 'BOTH'>(
    'bt.direction',
    'BOTH',
  )
  const supportsDirection =
    (strategies.data ?? []).find((s) => s.id === strategyId)?.direction === 'BOTH'
  // Trailing stop — applies to every strategy, so it lives with the shared rules.
  const [trailMode, setTrailMode] = usePersistentState<TrailMode>('bt.trailMode', 'off')
  const [trailR, setTrailR] = usePersistentState('bt.trailR', 1)
  const [trailAtr, setTrailAtr] = usePersistentState('bt.trailAtr', 3)
  const [trailPct, setTrailPct] = usePersistentState('bt.trailPct', 8)
  const [trailDollar, setTrailDollar] = usePersistentState('bt.trailDollar', 5)
  const [trailMa, setTrailMa] = usePersistentState('bt.trailMa', 20)
  const [trailActivate, setTrailActivate] = usePersistentState('bt.trailActivate', 1)
  const [trailOnClose, setTrailOnClose] = usePersistentState('bt.trailOnClose', false)
  // One human-readable line, used for the run summary and the saved row.
  const trailLabel =
    trailMode === 'off'
      ? null
      : `${
          { r: `${trailR}R give-back`, atr: `${trailAtr}× ATR`, percent: `${trailPct}%`,
            dollar: `$${trailDollar} give-back`, ma: `${trailMa} EMA`,
            structure: 'swing structure', off: '' }[trailMode]
        } @+${trailActivate}R${trailOnClose ? ' on close' : ''}`

  // The config the LIVE controls describe right now — snapshotted into the run
  // so saving uses the settings the result was produced with, not whatever the
  // controls say later (e.g. after flipping the EMA pill without re-running).
  const liveConfig: RunConfig = useMemo(
    () => ({
      strategyId,
      codesText,
      mode,
      timeframe,
      start,
      end: end || null,
      size,
      targetR,
      targetScalePct,
      sizing,
      riskDollars,
      stopSource,
      stopAtrMult,
      stopAtrPeriod,
      breakeven,
      maxHold,
      requireContext,
      emas: isBounceStrategy(strategyId) && emas.length > 0 ? emas.join(',') : null,
      bounceFilters: isBounceStrategy(strategyId) && bFilters.length > 0 ? bFilters.join(',') : null,
      includeNear: isBounceStrategy(strategyId) && includeNear,
      direction: supportsDirection ? direction : null,
      // sorted: one spelling per pick (it's part of the saved-run identity)
      candlePatterns: isCandle && candlePatterns.length > 0 ? [...candlePatterns].sort().join(',') : null,
      candleRequireTrend: isCandle ? candleRequireTrend : true,
      // The candlestick exit is a shared exit rule — it applies to every strategy.
      // Its sub-settings normalize to defaults when the exit is off, so editing
      // the (hidden) controls can't read as a dirtying change.
      candleExit,
      candleExitPatterns: candleExit && candleExitPatterns.length > 0 ? candleExitPatterns.join(',') : null,
      candleExitAfter1r: candleExit ? candleExitAfter1r : true,
      trailLabel,
    }),
    [
      strategyId, codesText, mode, timeframe, start, end, size, targetR, targetScalePct, sizing,
      riskDollars, stopSource, stopAtrMult, stopAtrPeriod, breakeven, maxHold,
      requireContext, emas, bFilters, includeNear, direction, supportsDirection, trailLabel,
      isCandle, candlePatterns, candleRequireTrend, candleExit, candleExitPatterns, candleExitAfter1r,
    ],
  )

  // The run executes in a module-level store (lib/backtestStore) so it keeps
  // going in the background if the user navigates away; result + running + the
  // config it was run with come from there, and a toast fires on completion.
  const { running, result, config: runConfig, error: btError } = useBacktest()
  // The result's OWN config (snapshot). Falls back to the live controls only for
  // a legacy in-session result saved before configs were snapshotted.
  const savedConfig = runConfig ?? liveConfig
  // Do the on-screen settings still match the result on screen? True only right
  // after a run, until a control is touched. Saving is gated on this so a result
  // can never be saved under settings it wasn't produced with (a result with no
  // snapshot at all still reads dirty → must be re-run first; a partial snapshot
  // just skips the fields it never recorded, see sameConfig).
  const configMatchesResult = runConfig != null && sameConfig(liveConfig, runConfig)
  // The controls have been edited since the on-screen result was produced, so the
  // form no longer describes the trades below. Drives the "edited" flag + Revert.
  const settingsEdited = !!result && runConfig != null && !configMatchesResult
  const [loadingCands, setLoadingCands] = useState(false)
  const [copiedSettings, setCopiedSettings] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [chart, setChart] = useState<ChartTarget | null>(null)
  // The enlarged single-trade view (chart + P&L breakdown + settings).
  const [detailTrade, setDetailTrade] = useState<BacktestTrade | null>(null)
  const [saved, setSaved] = useState<SavedBacktest[] | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [fStrat, setFStrat] = useState('') // '' = all strategies
  const [fCode, setFCode] = useState('') // '' = all tickers
  // Ids just written by the last save — highlighted briefly after we scroll the
  // library into view, so the user can see where their run landed.
  const [justSavedIds, setJustSavedIds] = useState<Set<number>>(new Set())
  // Which saved runs are expanded to show their trades + remarks.
  const [expandedSaved, setExpandedSaved] = useState<Set<number>>(new Set())
  const toggleExpanded = (id: number) =>
    setExpandedSaved((cur) => {
      const next = new Set(cur)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  // Swap one saved row in place after a remark/pin edit returns the updated run.
  const applySavedRow = (row: SavedBacktest) =>
    setSaved((rows) => (rows ?? []).map((x) => (x.id === row.id ? row : x)))
  // A result is "saved" when every one of its per-ticker runs already exists in
  // the saved library with the SAME config. DERIVED, not stored — so it survives
  // a reload (result + config come back from storage, but component state does
  // not, which is why a saved run used to read as unsaved after refresh). Also
  // yields ticker → saved-run id, so a live trade can jump to its remark below.
  const { resultSaved, savedRunByCode, newTrades, canUpdate } = useMemo(() => {
    const empty = {
      resultSaved: false,
      savedRunByCode: {} as Record<string, number>,
      newTrades: 0,
      canUpdate: false,
    }
    if (!result || !saved || result.by_stock.length === 0) return empty
    // Match against the config the RESULT was run with, not the live controls —
    // otherwise flipping a pill after a run would make a saved run read unsaved.
    // The match is on the full SETUP but NOT the tested date range: a longer or
    // newer run of the same settings should update that saved row (append the
    // extra trades, keep remarks) rather than miss it and start a fresh row.
    const c = savedConfig
    const byCode: Record<string, number> = {}
    let fresh = 0
    let rangeExtends = false
    let exitDrift = false
    for (const b of result.by_stock) {
      const m = saved.find(
        (r) =>
          r.strategy_id === c.strategyId &&
          r.code === b.code &&
          r.timeframe === c.timeframe &&
          r.position_size === c.size &&
          r.target_r === c.targetR &&
          (r.target_scale_pct ?? 100) === c.targetScalePct &&
          (r.sizing ?? 'notional') === c.sizing &&
          (r.risk_dollars ?? 50) === c.riskDollars &&
          (r.stop_source ?? 'strategy') === c.stopSource &&
          (r.stop_atr_mult ?? 1.5) === c.stopAtrMult &&
          (r.stop_atr_period ?? 14) === c.stopAtrPeriod &&
          r.breakeven === c.breakeven &&
          r.max_hold_bars === c.maxHold &&
          r.require_context === c.requireContext &&
          (r.emas ?? null) === c.emas &&
          (r.bounce_filters ?? null) === c.bounceFilters &&
          (r.include_near ?? false) === c.includeNear &&
          (r.trail ?? null) === c.trailLabel &&
          (r.direction ?? null) === c.direction &&
          // candle_reversal entry picks + trend gate split rows (a different
          // pick is different trades), mirroring the backend merge identity.
          (r.candle_patterns ?? null) === c.candlePatterns &&
          (r.candle_require_trend ?? true) === c.candleRequireTrend &&
          // The candle exit is identified only by its on/off bool — WHICH
          // patterns / the +1R gate don't split the row (mirrors the Measured
          // Win Rate bucket). A run that differs only in those still matches the
          // same saved row; re-saving just refreshes its stored patterns.
          (r.candle_exit ?? false) === c.candleExit,
      )
      if (!m) return empty
      byCode[b.code] = m.id
      // Same setup + candle exit on, but a different pattern set / +1R gate: the
      // row is a match, yet the stored exit patterns are stale — surface an
      // enabled "Update saved" so a click overwrites them with the latest pick.
      if (
        c.candleExit &&
        ((m.candle_exit_patterns ?? null) !== c.candleExitPatterns ||
          (m.candle_exit_after_1r ?? true) !== c.candleExitAfter1r)
      )
        exitDrift = true
      // Trades already in the saved row, keyed the same way the backend merges
      // (entry date + direction — unique per trade, one position at a time).
      const have = new Set((m.saved_trades ?? []).map((t) => `${t.entry_date}|${t.direction}`))
      for (const t of result.trades) {
        if (t.code === b.code && !have.has(`${t.entry_date}|${t.direction}`)) fresh++
      }
      // The current run reaches earlier / later than what was saved.
      if (c.start < m.start_date) rangeExtends = true
      const mEnd = m.end_date ?? null
      if (mEnd !== null && (c.end === null || c.end > mEnd)) rangeExtends = true
    }
    return {
      resultSaved: true,
      savedRunByCode: byCode,
      newTrades: fresh,
      canUpdate: fresh > 0 || rangeExtends || exitDrift,
    }
  }, [result, saved, savedConfig])

  /* What Save will do with this result, said BEFORE the click. Saving merges
   * into a saved row of the same setup and otherwise creates a new one, and
   * which of the two happens was invisible — so a run that differed by one
   * toggle quietly became a duplicate-looking row. For a run that will be NEW,
   * this finds the closest saved run of the same strategy + ticker and names
   * the settings that differ. */
  const saveTarget = useMemo(() => {
    if (!result || result.by_stock.length === 0 || !saved) return null
    if (resultSaved) return { kind: 'update' as const }
    const c = savedConfig
    const unsaved = result.by_stock.filter(
      (b) =>
        !saved.some(
          (r) => r.strategy_id === c.strategyId && r.code === b.code && identityDiffs(r, c).length === 0,
        ),
    )
    const code = (unsaved[0] ?? result.by_stock[0]).code
    const peers = saved.filter((r) => r.strategy_id === c.strategyId && r.code === code)
    let closest: { row: SavedBacktest; diffs: IdentityDiff[] } | null = null
    for (const r of peers) {
      const diffs = identityDiffs(r, c)
      if (!closest || diffs.length < closest.diffs.length) closest = { row: r, diffs }
    }
    return {
      kind: 'new' as const,
      code,
      tickers: unsaved.length,
      total: result.by_stock.length,
      closest,
    }
  }, [result, saved, savedConfig, resultSaved])
  const savedRef = useRef<HTMLDivElement>(null)
  // The trade row just jumped to via "go to remark" — briefly highlighted so the
  // user can spot which row was selected in a long saved-run table.
  const [flashTrade, setFlashTrade] = useState<{ id: number; idx: number } | null>(null)

  // Jump from a live trade to its remark field in the saved library: expand that
  // saved run, then scroll the matching trade's remark input into view and focus
  // it. Falls back to the library header if the exact row can't be resolved.
  const goToRemark = (t: BacktestTrade) => {
    const id = savedRunByCode[t.code]
    // This ticker's run has never been saved — there's no remark field to jump to.
    if (id == null) {
      pushToast(
        `${t.code} isn’t saved yet — save this run first, then you can add remarks to its trades.`,
        { tone: 'info' },
      )
      return
    }
    // Clear any library filters so the target row can't be hidden, then expand it.
    setFStrat('')
    setFCode('')
    setExpandedSaved((cur) => new Set(cur).add(id))
    const run = (saved ?? []).find((r) => r.id === id)
    const idx =
      run?.saved_trades.findIndex(
        (st) =>
          st.entry_date === t.entry_date &&
          st.exit_date === t.exit_date &&
          st.entry_price === t.entry_price,
      ) ?? -1
    // The run is saved but THIS trade isn't in it yet (a newer trade from a
    // wider/fresher run). There's no row to focus, so tell the user how to keep
    // it rather than silently scrolling to a row that isn't there.
    if (idx < 0) {
      savedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      pushToast(
        'This trade is new and not saved yet — click “⊕ Update saved” above to add it, then you can leave a remark.',
        { tone: 'info' },
      )
      return
    }
    // the saved trades are paged: have the panel turn to this trade's page
    window.dispatchEvent(new CustomEvent('bt-saved-trade-page', { detail: { id, idx } }))
    // Wait for the panel to expand/render, then scroll + focus.
    setTimeout(() => {
      const el = document.getElementById(`bt-remark-${id}-${idx}`)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        ;(el as HTMLInputElement).focus()
        // Flash the row so it's obvious which trade we landed on; fades via the
        // row's transition-colors, then clears (unless another jump replaced it).
        setFlashTrade({ id, idx })
        setTimeout(
          () => setFlashTrade((f) => (f && f.id === id && f.idx === idx ? null : f)),
          2200,
        )
      } else {
        savedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }, 140)
  }
  // Trade picked from the ledger — highlights its row and draws its stop/target
  // plan on the chart. Cleared whenever a fresh result lands.
  const [selectedTrade, setSelectedTrade] = useState<BacktestTrade | null>(null)
  // Briefly flashes a live Trades row after a jump from the saved library, so the
  // row we landed on is obvious. Keyed by trade identity, not array index.
  const [flashLiveKey, setFlashLiveKey] = useState<string | null>(null)

  // Reverse of goToRemark: click a saved-run trade → select the SAME trade in the
  // live Trades table (highlight the row + draw its plan on the chart) and scroll
  // it into view. Only wired when the saved run IS the on-screen result (Retest
  // disabled), so the matching live trade is guaranteed to exist.
  const selectLiveTrade = (st: SavedTrade) => {
    const live = (result?.trades ?? []).find(
      (t) =>
        t.entry_date === st.entry_date &&
        t.exit_date === st.exit_date &&
        t.entry_price === st.entry_price,
    )
    if (!live) return
    setSelectedTrade(live)
    setDetailTrade(null)
    const key = `${live.code}-${live.entry_date}-${live.exit_date}`
    setFlashLiveKey(key)
    setTimeout(
      () =>
        document
          .getElementById(`bt-live-trade-${key}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      60,
    )
    setTimeout(() => setFlashLiveKey((k) => (k === key ? null : k)), 2200)
  }

  // A new / finished backtest run changes the result out from under the open
  // trade views, so close the breakdown drawer and clear the row highlight.
  useEffect(() => {
    setSelectedTrade(null)
    setDetailTrade(null)
    setFlashLiveKey(null)
  }, [result])

  // Opening the annotated-formation popup closes the drawer, so the two trade
  // views never fight for the screen at once.
  useEffect(() => {
    if (chart) setDetailTrade(null)
  }, [chart])

  const loadSaved = () => getSavedBacktests().then(setSaved).catch(() => setSaved([]))
  useEffect(() => {
    void loadSaved()
  }, [])

  const saveResults = async () => {
    if (!result || result.by_stock.length === 0) return
    // Never save a result under settings it wasn't produced with.
    if (!configMatchesResult) return
    setSaveState('saving')
    setError(null)
    try {
      // Save with the config the RESULT was run with (the snapshot), never the
      // live controls — so switching an EMA pill after a run can't mislabel it.
      const c = savedConfig
      const records: SavedBacktestIn[] = result.by_stock.map((b) => ({
        strategy_id: c.strategyId,
        code: b.code,
        timeframe: c.timeframe,
        start_date: c.start,
        end_date: c.end,
        position_size: c.size,
        target_r: c.targetR,
        target_scale_pct: c.targetScalePct,
        sizing: c.sizing,
        risk_dollars: c.riskDollars,
        stop_source: c.stopSource,
        stop_atr_mult: c.stopAtrMult,
        stop_atr_period: c.stopAtrPeriod,
        breakeven: c.breakeven,
        max_hold_bars: c.maxHold,
        require_context: c.requireContext,
        emas: c.emas,
        bounce_filters: c.bounceFilters,
        include_near: c.includeNear,
        direction: c.direction,
        trail: c.trailLabel,
        // The candlestick exit rule is part of the setup identity, so a candle-
        // exit variant saves as its own row (c already canonicalises these: no
        // patterns / after_1r=true when the exit is off).
        candle_exit: c.candleExit,
        candle_exit_patterns: c.candleExitPatterns,
        candle_exit_after_1r: c.candleExitAfter1r,
        candle_patterns: c.candlePatterns,
        candle_require_trend: c.candleRequireTrend,
        // Keep this ticker's individual trades so the run can be investigated
        // and remarked later (core fields only — see toSavedTrade).
        saved_trades: result.trades.filter((t) => t.code === b.code).map(toSavedTrade),
        trades: b.trades,
        wins: b.wins,
        losses: b.losses,
        win_rate: b.win_rate,
        net_pnl: b.net_pnl,
        return_pct: b.return_pct,
        profit_factor: b.profit_factor,
        avg_r: b.avg_r,
        max_drawdown: b.max_drawdown,
        annualized_pct: b.annualized_pct,
      }))
      const created = await saveBacktests(records)
      setSaveState('saved')
      // Make sure the fresh rows are actually visible before we jump to them.
      setFStrat('')
      setFCode('')
      // Collapse any rows the user had expanded — after a save the freshly
      // written runs are what matters, so start the library tidy (and the
      // just-saved highlight reads clearly against collapsed rows).
      setExpandedSaved(new Set())
      await loadSaved()
      setJustSavedIds(new Set(created.map((r) => r.id)))
      // Let the library re-render with the new rows, then bring it into view.
      setTimeout(() => savedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
      setTimeout(() => setSaveState('idle'), 2500)
      setTimeout(() => setJustSavedIds(new Set()), 4500)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSaveState('idle')
    }
  }

  const removeSaved = async (id: number) => {
    if (blockedOffline()) return
    const ok = await confirm({
      title: 'Delete this saved result?',
      message: 'This saved backtest and its remarks/pins will be permanently removed. This cannot be undone.',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep',
      tone: 'danger',
    })
    if (!ok) return
    setSaved((rows) => (rows ?? []).filter((r) => r.id !== id)) // optimistic
    deleteSavedBacktest(id).catch(loadSaved)
  }

  // Re-run a saved row using its OWN stored settings: repopulate every control so
  // the config panel matches the saved run, then execute it — no manual re-entry.
  // Runs single-stock on that row's ticker (saved rows are per-ticker).
  const retest = async (r: SavedBacktest) => {
    const bounce = isBounceStrategy(r.strategy_id)
    const candle = r.strategy_id === 'candle_reversal'
    const supportsDir =
      (strategies.data ?? []).find((s) => s.id === r.strategy_id)?.direction === 'BOTH'
    const tf = r.timeframe as Timeframe
    const tr = parseTrail(r.trail)
    const emaList = r.emas ? (r.emas.split(',') as BounceEma[]) : []
    const filterList = r.bounce_filters ? (r.bounce_filters.split(',') as BounceFilter[]) : []
    const dir = (r.direction as 'LONG' | 'SHORT' | 'BOTH' | null) ?? 'BOTH'

    // Guard an unsaved on-screen result before it's replaced.
    if (result && result.by_stock.length > 0 && !resultSaved) {
      const ok = await confirm({
        title: 'Discard unsaved result?',
        message:
          'Your current backtest result hasn’t been saved. Retesting a saved run will replace it — this can’t be undone.',
        confirmLabel: 'Discard & retest',
        cancelLabel: 'Keep it',
      })
      if (!ok) return
    }

    // Repopulate the controls so the config panel shows exactly what's retested.
    setStrategyId(r.strategy_id)
    setMode('single')
    setCodesText(displayCode(r.code))
    setTimeframe(tf)
    setStart(r.start_date)
    setEnd(r.end_date ?? '')
    setSize(r.position_size)
    setTargetR(r.target_r)
    setTargetScalePct(r.target_scale_pct ?? 100)
    setSizing((r.sizing as 'notional' | 'risk') ?? 'notional')
    setRiskDollars(r.risk_dollars ?? 50)
    setStopSource((r.stop_source as 'strategy' | 'atr') ?? 'strategy')
    setStopAtrMult(r.stop_atr_mult ?? 1.5)
    setStopAtrPeriod(r.stop_atr_period ?? 14)
    setBreakeven(r.breakeven)
    setMaxHold(r.max_hold_bars)
    setRequireContext(r.require_context)
    setEmas(emaList)
    setBFilters(filterList)
    // Near-EMA is part of the saved setup too. It was the one control this
    // skipped: the run used the row's value, the pill kept its own, so the
    // form disagreed with the result — Save asked for a re-run, and the
    // re-run used the pill (a different setup) and saved as a NEW row.
    setIncludeNear(bounce && !!r.include_near)
    setDirection(dir)
    // The candle_reversal ENTRY knobs are persisted on the row → restore them
    // (other strategies / older rows carry the defaults: all patterns, gate on).
    const savedPicks = candle && r.candle_patterns ? r.candle_patterns.split(',') : []
    const savedTrendGate = candle ? (r.candle_require_trend ?? true) : true
    setCandlePatterns(savedPicks)
    setCandleRequireTrend(savedTrendGate)
    // The candlestick EXIT rule IS persisted on the row — restore the toggle,
    // the +1R gate, and (only when the row used it) the shared pattern set, so
    // the live controls MATCH the replayed run (otherwise the exit shows "off"
    // and its patterns look unselected even though the run used them, and Save
    // reads the result as stale). Mirrors revertSettings.
    setCandleExit(r.candle_exit ?? false)
    setCandleExitAfter1r(r.candle_exit_after_1r ?? true)
    if (r.candle_exit)
      setCandleExitSet(r.candle_exit_patterns ? r.candle_exit_patterns.split(',') : [])
    setTrailMode(tr.mode)
    setTrailR(tr.r)
    setTrailAtr(tr.atr)
    setTrailPct(tr.pct)
    setTrailDollar(tr.dollar)
    setTrailMa(tr.ma)
    setTrailActivate(tr.activate)
    setTrailOnClose(tr.onClose)

    // Run straight from the row — the setters above are async and aren't visible
    // this tick. The snapshot mirrors what liveConfig recomputes once the
    // controls settle, so the retest result reads as matching (and saveable).
    const cfg: RunConfig = {
      strategyId: r.strategy_id,
      codesText: displayCode(r.code),
      mode: 'single',
      timeframe: tf,
      start: r.start_date,
      end: r.end_date ?? null,
      size: r.position_size,
      targetR: r.target_r,
      targetScalePct: r.target_scale_pct ?? 100,
      sizing: (r.sizing as 'notional' | 'risk') ?? 'notional',
      riskDollars: r.risk_dollars ?? 50,
      stopSource: (r.stop_source as 'strategy' | 'atr') ?? 'strategy',
      stopAtrMult: r.stop_atr_mult ?? 1.5,
      stopAtrPeriod: r.stop_atr_period ?? 14,
      breakeven: r.breakeven,
      maxHold: r.max_hold_bars,
      requireContext: r.require_context,
      emas: bounce && r.emas ? r.emas : null,
      bounceFilters: bounce && r.bounce_filters ? r.bounce_filters : null,
      includeNear: bounce && !!r.include_near,
      direction: supportsDir ? dir : null,
      // Both the candle_reversal ENTRY knobs and the candlestick EXIT rule are
      // persisted, so the run replays exactly as saved.
      candlePatterns: savedPicks.length > 0 ? [...savedPicks].sort().join(',') : null,
      candleRequireTrend: savedTrendGate,
      candleExit: r.candle_exit ?? false,
      candleExitPatterns: r.candle_exit_patterns ?? null,
      candleExitAfter1r: r.candle_exit_after_1r ?? true,
      trailLabel: r.trail ?? null,
    }
    runBacktestJob(
      r.strategy_id,
      {
        codes: [r.code],
        timeframe: tf,
        start_date: r.start_date,
        end_date: r.end_date ?? null,
        position_size: r.position_size,
        require_context: r.require_context,
        target_r: r.target_r,
        target_scale_pct: r.target_scale_pct ?? 100,
        sizing: (r.sizing as 'notional' | 'risk') ?? 'notional',
        risk_dollars: r.risk_dollars ?? 50,
        stop_source: (r.stop_source as 'strategy' | 'atr') ?? 'strategy',
        stop_atr_mult: r.stop_atr_mult ?? 1.5,
        stop_atr_period: r.stop_atr_period ?? 14,
        breakeven: r.breakeven,
        max_hold_bars: r.max_hold_bars,
        ...(supportsDir ? { direction: dir } : {}),
        ...(bounce && emaList.length > 0 ? { emas: emaList } : {}),
        ...(bounce && filterList.length > 0 ? { bounce_filters: filterList } : {}),
        ...(bounce && r.include_near ? { include_near: true } : {}),
        ...(candle
          ? { candle_require_trend: savedTrendGate, ...(savedPicks.length > 0 ? { candle_patterns: savedPicks } : {}) }
          : {}),
        ...(r.candle_exit
          ? {
              candle_exit: true,
              candle_exit_after_1r: r.candle_exit_after_1r ?? true,
              ...(r.candle_exit_patterns
                ? { candle_exit_patterns: r.candle_exit_patterns.split(',') }
                : {}),
            }
          : {}),
        trail_mode: tr.mode,
        trail_r: tr.r,
        trail_atr_mult: tr.atr,
        trail_pct: tr.pct,
        trail_dollar: tr.dollar,
        trail_ma: tr.ma,
        trail_activate_r: tr.activate,
        trail_on_close: tr.onClose,
      },
      stratName(r.strategy_id),
      cfg,
    )
    // The library sits far below — bring the config + fresh result into view.
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const run = async () => {
    const codes = parseCodes(codesText)
    if (codes.length === 0) {
      setError('Enter at least one ticker')
      return
    }
    // Guard an unsaved result so a re-run doesn't silently discard it — but ONLY
    // when the settings actually changed. Re-running the SAME config just
    // refreshes an equivalent result, so prompting "discard?" there is pure noise.
    // configMatchesResult is false when the form was edited away from the current
    // result (or when we can't confirm a match), so the guard still fires then.
    if (result && result.by_stock.length > 0 && !resultSaved && !configMatchesResult) {
      const ok = await confirm({
        title: 'Discard unsaved result?',
        message: 'Your current backtest result hasn’t been saved. Running a new one will replace it — this can’t be undone.',
        confirmLabel: 'Discard & run',
        cancelLabel: 'Keep it',
      })
      if (!ok) return
    }
    doRun()
  }

  // The run request the live controls describe — shared by the actual run and by
  // the exit-quality measurement (which reuses every setting but the pattern exit).
  const buildReq = (codes: string[]): BacktestRequest => ({
    codes,
    timeframe,
    start_date: start,
    end_date: end || null,
    position_size: size,
    require_context: requireContext,
    target_r: targetR,
    target_scale_pct: targetScalePct,
    sizing,
    risk_dollars: riskDollars,
    stop_source: stopSource,
    stop_atr_mult: stopAtrMult,
    stop_atr_period: stopAtrPeriod,
    breakeven,
    max_hold_bars: maxHold,
    // Only two-sided strategies honour direction; long-only ones ignore it.
    ...(supportsDirection ? { direction } : {}),
    // Force Strike has no EMA leg — never send the filter for it.
    ...(isBounceStrategy(strategyId) && emas.length > 0 ? { emas } : {}),
    ...(isBounceStrategy(strategyId) && bFilters.length > 0 ? { bounce_filters: bFilters } : {}),
    ...(isBounceStrategy(strategyId) && includeNear ? { include_near: true } : {}),
    // Candlestick reversal ENTRY knobs — only for that strategy.
    ...(isCandle
      ? {
          candle_require_trend: candleRequireTrend,
          ...(candlePatterns.length > 0 ? { candle_patterns: candlePatterns } : {}),
        }
      : {}),
    // Candlestick EXIT — a shared exit rule, sent for every strategy.
    ...(candleExit
      ? {
          candle_exit: true,
          candle_exit_after_1r: candleExitAfter1r,
          ...(candleExitPatterns.length > 0 ? { candle_exit_patterns: candleExitPatterns } : {}),
        }
      : {}),
    trail_mode: trailMode,
    trail_r: trailR,
    trail_atr_mult: trailAtr,
    trail_pct: trailPct,
    trail_dollar: trailDollar,
    trail_ma: trailMa,
    trail_activate_r: trailActivate,
    trail_on_close: trailOnClose,
  })

  const doRun = () => {
    const codes = parseCodes(codesText)
    if (codes.length === 0) return
    setError(null)
    // Close the open trade views the moment a run starts, not only when it
    // finishes, so a long run doesn't leave a stale drawer hanging.
    setDetailTrade(null)
    setSelectedTrade(null)
    runBacktestJob(strategyId, buildReq(codes), stratName(strategyId), liveConfig)
  }

  // Measure each pattern's good-exit rate over the CURRENT setup and open the
  // picker drawer. Runs the baseline (no pattern exit) internally on the backend.
  const openExitPicker = () => {
    setExitDrawerOpen(true)
    const codes = parseCodes(codesText)
    if (codes.length === 0) return
    setExitQualityLoading(true)
    getPatternExitQuality(strategyId, buildReq(codes))
      .then((q) => {
        setExitQuality(q)
        setExitQualityHint(
          `Good-exit rate over ${codes.length} ticker${codes.length === 1 ? '' : 's'}, ${start} → ${end || 'today'}`,
        )
      })
      .catch((e) => pushToast(`Couldn't measure exit quality — ${e instanceof Error ? e.message : e}`, { tone: 'error' }))
      .finally(() => setExitQualityLoading(false))
  }

  // Revert the live controls back to the settings the on-screen result was
  // produced with — for when you've edited the form but decide not to run, so the
  // controls stop disagreeing with the trades below. Mirrors the retest
  // repopulation (minus running); the trail label round-trips via parseTrail.
  const revertSettings = () => {
    const c = runConfig
    if (!c) return
    setStrategyId(c.strategyId)
    if (c.codesText != null) setCodesText(c.codesText)
    if (c.mode) setMode(c.mode)
    setTimeframe(c.timeframe as Timeframe)
    setStart(c.start)
    setEnd(c.end ?? '')
    setSize(c.size)
    setTargetR(c.targetR)
    setTargetScalePct(c.targetScalePct)
    setSizing(c.sizing)
    setRiskDollars(c.riskDollars)
    setStopSource(c.stopSource)
    setStopAtrMult(c.stopAtrMult)
    setStopAtrPeriod(c.stopAtrPeriod)
    setBreakeven(c.breakeven)
    setMaxHold(c.maxHold)
    setRequireContext(c.requireContext)
    setEmas(c.emas ? (c.emas.split(',') as BounceEma[]) : [])
    setBFilters(c.bounceFilters ? (c.bounceFilters.split(',') as BounceFilter[]) : [])
    setIncludeNear(!!c.includeNear)
    setDirection((c.direction as 'LONG' | 'SHORT' | 'BOTH') ?? 'BOTH')
    setCandlePatterns(c.candlePatterns ? c.candlePatterns.split(',') : [])
    setCandleRequireTrend(c.candleRequireTrend)
    setCandleExit(c.candleExit)
    // Restore the shared exit-pattern set only if the reverted run actually used
    // the pattern exit, so a revert can't silently rewrite the global preference.
    if (c.candleExit) setCandleExitSet(c.candleExitPatterns ? c.candleExitPatterns.split(',') : [])
    setCandleExitAfter1r(c.candleExitAfter1r)
    const tr = parseTrail(c.trailLabel)
    setTrailMode(tr.mode)
    setTrailR(tr.r)
    setTrailAtr(tr.atr)
    setTrailPct(tr.pct)
    setTrailDollar(tr.dollar)
    setTrailMa(tr.ma)
    setTrailActivate(tr.activate)
    setTrailOnClose(tr.onClose)
  }

  // Revert, confirmed — discarding form edits is easy to fat-finger, and it wipes
  // whatever you were tuning, so ask first (shared in-app dialog, not window.confirm).
  const handleRevert = async () => {
    if (!settingsEdited) return
    const ok = await confirm({
      title: 'Revert settings?',
      message:
        'Discard your edits and restore the settings that produced the result on screen? Anything you were tuning will be lost.',
      confirmLabel: 'Revert',
      cancelLabel: 'Keep editing',
      tone: 'danger',
    })
    if (ok) revertSettings()
  }

  // A compact, human-readable snapshot of a run's settings — for pasting into
  // notes or sharing back to verify a run. Takes the config to describe (the
  // TESTED run's config, so it always matches the trades on screen — not any
  // later edits). Only the identity (ticker / timeframe / range / strategy) and
  // any NON-default extras are listed; the exit & target and risk & stop groups
  // each collapse onto a single line so the block stays short.
  const buildSettingsText = (cfg: RunConfig): string => {
    const codes = parseCodes(cfg.codesText)
    const tickers = codes.length ? codes.map(displayCode).join(', ') : '—'
    const tfLong: Record<string, string> =
      { '15m': '15-min', '30m': '30-min', '60m': '1-hour', DAY: 'Daily', WEEK: 'Weekly' }
    const isBounceCfg = isBounceStrategy(cfg.strategyId)
    const isCandleCfg = cfg.strategyId === 'candle_reversal'
    const emaArr = cfg.emas ? cfg.emas.split(',') : []
    const filterArr = cfg.bounceFilters ? cfg.bounceFilters.split(',') : []
    const patternArr = cfg.candlePatterns ? cfg.candlePatterns.split(',') : []
    const tMode = cfg.targetScalePct >= 100 ? 'full' : cfg.targetScalePct <= 0 ? 'none' : 'scale'

    const lines: string[] = []
    lines.push(`Backtest — ${tickers}`)
    lines.push(`Timeframe: ${tfLong[cfg.timeframe] ?? cfg.timeframe}`)
    lines.push(`Range: ${cfg.start} → ${cfg.end || 'today'}`)

    // Strategy + its own knobs (only the ones that deviate from default).
    const stratExtras: string[] = []
    if (cfg.direction && cfg.direction !== 'BOTH')
      stratExtras.push(cfg.direction === 'LONG' ? 'long only' : 'short only')
    if (isBounceCfg && emaArr.length > 0)
      stratExtras.push(`EMAs ${emaArr.map((e) => e.replace('EMA', '')).join('/')}`)
    if (isBounceCfg && filterArr.length > 0)
      stratExtras.push(`filters ${filterArr.join(', ')}`)
    if (isBounceCfg && cfg.includeNear) stratExtras.push('near-EMA on')
    if (isCandleCfg && patternArr.length > 0)
      stratExtras.push(`patterns ${patternArr.join(', ')}`)
    if (isCandleCfg && !cfg.candleRequireTrend) stratExtras.push('trend context off')
    if (!cfg.requireContext && cfg.strategyId === 'bullish_force_strike')
      stratExtras.push('context check off')
    lines.push(
      `Strategy: ${stratName(cfg.strategyId)}${stratExtras.length ? ` (${stratExtras.join('; ')})` : ''}`,
    )

    // Exit & target — one line.
    const exit: string[] = [
      tMode === 'none'
        ? 'no fixed target'
        : tMode === 'scale'
          ? `scale ${cfg.targetScalePct}% out @${cfg.targetR}R`
          : `target ${cfg.targetR}R`,
      cfg.breakeven ? 'breakeven +1R' : 'no breakeven',
      `max hold ${cfg.maxHold} bars`,
    ]
    if (cfg.candleExit)
      exit.push(
        `pattern exit${cfg.candleExitAfter1r ? ' after +1R' : ''}${
          cfg.candleExitPatterns ? ` (${cfg.candleExitPatterns.split(',').join('/')})` : ''
        }`,
      )
    if (cfg.trailLabel) exit.push(`trail ${cfg.trailLabel}`)
    lines.push(`Exit & target: ${exit.join(' · ')}`)

    // Risk & stop — one line.
    const risk: string[] = [
      cfg.sizing === 'risk'
        ? `fixed-risk $${cfg.riskDollars}/trade (acct $${cfg.size})`
        : `$${cfg.size}/trade`,
      cfg.stopSource === 'atr'
        ? `stop ${cfg.stopAtrMult}× ATR(${cfg.stopAtrPeriod})`
        : 'stop from formation',
    ]
    lines.push(`Risk & stop: ${risk.join(' · ')}`)

    return lines.join('\n')
  }

  const copySettings = () => {
    // Copy the settings the on-screen trades were produced with (savedConfig =
    // the run's snapshot), so a copy never reflects un-run edits. Falls back to
    // the live controls only when nothing has been run yet.
    void navigator.clipboard?.writeText(buildSettingsText(savedConfig)).then(() => {
      setCopiedSettings(true)
      setTimeout(() => setCopiedSettings(false), 1800)
    })
  }

  const loadCandidates = async () => {
    setLoadingCands(true)
    setError(null)
    try {
      const res = await runScreener({
        market: 'US',
        // Strategy-matched candidates: FS pullback-context screen, or the
        // bounce's confirmed-uptrend EMA-stack proxy.
        // Bounce Basic and BFB have no server-side proxy for their formation
        // (a base breakout can start from anywhere), so screen liquid names
        // only and let the detector find the setup in the cached history.
        filters:
          strategyId === 'bounce'
            ? [...FS_BASE, ...BOUNCE_UP_STACK]
            : strategyId === 'bounce_basic' ||
                strategyId === 'bounce_aggressive' ||
                strategyId === 'breakout_from_base'
              ? FS_BASE
              : strategyId === 'thirty_turn'
                ? THIRTY_TURN_SCREEN
              : [...FS_BASE, ...FS_CONTEXTS.t20.filters],
        num: 30,
      })
      setCodesText(res.rows.map((r) => displayCode(r.code)).join(', '))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingCands(false)
    }
  }

  const sort = useSort<BacktestTrade>(result?.trades ?? null, 'exit_date', 'desc')
  const tradesPg = usePager(
    sort.sorted ?? [],
    'backtest.trades',
    `${String(sort.key)}|${sort.dir}|${result?.trades.length}|${result?.trades[0]?.entry_date}`,
  )
  const trades = tradesPg.rows
  // a trade selected elsewhere (chart marker, a saved run's row) may sit on
  // another page of the ledger: turn to it so its row is there to highlight
  useEffect(() => {
    if (!selectedTrade) return
    const i = (sort.sorted ?? []).indexOf(selectedTrade)
    if (i >= 0 && Math.floor(i / tradesPg.size) !== tradesPg.page) tradesPg.go(Math.floor(i / tradesPg.size))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTrade])
  const byStockSort = useSortBy(result?.by_stock ?? NO_BY_STOCK, {
    ticker: (b) => displayCode(b.code),
    trades: (b) => b.trades,
    wins: (b) => b.wins,
    losses: (b) => b.losses,
    win: (b) => b.win_rate,
    pnl: (b) => b.net_pnl,
    roi: (b) => b.return_pct,
  })
  const byStockPg = usePager(byStockSort.sorted, 'backtest.bystock', `${result?.by_stock.length}|${result?.trades[0]?.entry_date}`)
  // the ledger scrolls inside its panel: a new page starts at its first row
  const tradesScroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tradesScroll.current) tradesScroll.current.scrollTop = 0
  }, [tradesPg.page, tradesPg.size])
  // Equity curve is secondary to the trades themselves — collapsed by default,
  // parked below the chart/trades comparison. Choice persists like the rest.
  const [equityOpen, setEquityOpen] = usePersistentState('bt.equityOpen', false)

  // Saved library grouped by ticker; within a ticker, best win rate first, so
  // you can compare a ticker across strategies / timeframes.
  const savedStrats = useMemo(
    () => [...new Set((saved ?? []).map((r) => r.strategy_id))],
    [saved],
  )
  const savedCodes = useMemo(
    () => [...new Set((saved ?? []).map((r) => r.code))].sort(),
    [saved],
  )
  const savedByTicker = useMemo(() => {
    const m = new Map<string, SavedBacktest[]>()
    for (const r of saved ?? []) {
      if (fStrat && r.strategy_id !== fStrat) continue
      if (fCode && r.code !== fCode) continue
      const list = m.get(r.code) ?? []
      list.push(r)
      m.set(r.code, list)
    }
    return [...m.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([code, rows]) =>
          [code, rows.sort((x, y) => (y.win_rate ?? -1) - (x.win_rate ?? -1))] as const,
      )
  }, [saved, fStrat, fCode])
  const shownCount = useMemo(
    () => savedByTicker.reduce((n, [, rows]) => n + rows.length, 0),
    [savedByTicker],
  )
  const s = result?.summary
  const codeCount = useMemo(() => parseCodes(codesText).length, [codesText])
  const signed = (v: number) => `${v > 0 ? '+' : ''}${fmt(v)}`

  // Save button — rendered inside the Trades panel header (both modes), right
  // where you're looking at the trades you'd be saving.
  const isSaved = resultSaved || saveState === 'saved'
  // Settings changed since the result was produced (or a legacy result with no
  // snapshot): saving is blocked so a result can't be stored under settings it
  // wasn't run with — the fix for "flip a pill, then Save mislabels the run".
  const staleConfig = !configMatchesResult
  const saveDisabled = saveState === 'saving' || staleConfig || !canWrite
  // A save into an existing same-settings row that has trades/range to add is an
  // UPDATE (merge), not a fresh save — surfaced so the user knows it appends.
  const showUpdate = resultSaved && canUpdate && saveState !== 'saved'
  const saveButton = (
    <button
      type="button"
      onClick={saveResults}
      disabled={saveDisabled}
      title={
        staleConfig
          ? 'Settings changed since this result — re-run the backtest to save these settings'
          : showUpdate
            ? 'Update the saved run of the same settings — appends new trades, widens the date range, and refreshes its stored exit patterns; keeps all your remarks & pins'
            : resultSaved
              ? 'Already saved — re-saving refreshes the stats and keeps your remarks & pins'
              : 'Save this result to your library'
      }
      className={`rounded-lg border px-3 py-1 text-xs font-semibold disabled:cursor-default disabled:opacity-40 ${
        saveDisabled ? '' : 'cursor-pointer'
      } ${
        staleConfig
          ? 'border-edge text-ink-2'
          : showUpdate
            ? 'border-brand/50 text-brand hover:text-brand'
            : isSaved
              ? 'border-up/50 text-up hover:text-up'
              : 'border-edge text-ink-2 hover:text-ink'
      }`}
    >
      {saveState === 'saving'
        ? 'Saving…'
        : staleConfig
          ? '⟳ Re-run to save'
          : showUpdate
            ? `⊕ Update saved${newTrades > 0 ? ` (+${newTrades})` : ''}`
            : isSaved
              ? '✓ Saved'
              : '★ Save results'}
    </button>
  )

  // The trades ledger — extracted so it can sit in the right column beside the
  // chart (for lining up each entry against price) and still fall back to a
  // full-width block when there's no chart to pair it with.
  const tradesPanel = result && (
    <div className="flex h-full flex-col rounded-xl border border-hairline bg-surface">
      <div className="flex items-center justify-between gap-2 px-5 py-3">
        <span className="text-sm font-semibold text-ink-2">
          {/* Single-stock runs repeat the same ticker on every row, so it's
              hoisted up here and dropped from the table below. */}
          {mode === 'single' && result.by_stock[0] ? (
            <>
              Trades
              <span className="ml-1.5 font-semibold text-ink">
                {displayCode(result.by_stock[0].code)}
              </span>{' '}
              <span className="font-normal text-ink-muted">({result.trades.length})</span>
            </>
          ) : (
            <>
              Trades <span className="font-normal text-ink-muted">({result.trades.length})</span>
            </>
          )}
          {/* Win/loss split — moved here off the chart header. */}
          {result.trades.length > 0 && (
            <span className="ml-1.5 font-normal text-ink-muted">
              · {result.trades.filter((t) => t.pnl > 0).length}W /{' '}
              {result.trades.length - result.trades.filter((t) => t.pnl > 0).length}L
            </span>
          )}
          {hintsOn && result.by_stock.length > 0 && result.trades.length > 0 && (
            <span className="ml-2 font-normal text-ink-muted">
              · {selectedTrade ? 'showing its stop & target — click again to clear' : 'click a row to plot its stop & target'}
            </span>
          )}
          {/* The one column legend that's worth keeping — the exit-reason codes.
              Hoisted to the panel title (left edge) so its tip opens rightward
              INTO the panel and is never clipped off the right side, which is
              where a per-column "Reason" tip landed. */}
          <span className="ml-1.5 inline-flex align-middle">
            <InfoTip
              side="bottom"
              align="start"
              content={
                <>
                  <span className="mb-1.5 block font-semibold text-ink">
                    Reason — the exit that closed each trade
                  </span>
                  <span className="flex flex-col gap-1">
                    {[
                      ['TARGET', 'profit target'],
                      ['STOP', 'original stop'],
                      ['BREAKEVEN', 'stop moved to entry'],
                      ['TRAIL', 'trailing stop'],
                      ['TIME', 'max hold'],
                      ['PATTERN', 'opposing candlestick reversal'],
                      ['EOD', 'still open at the end'],
                    ].map(([code, meaning]) => (
                      <span key={code} className="flex gap-1.5">
                        <span className="text-ink-muted">•</span>
                        <span>
                          <b className="font-semibold text-ink-2">{code}</b> — {meaning}
                        </span>
                      </span>
                    ))}
                  </span>
                </>
              }
            />
          </span>
        </span>
        {/* Save lives here now — right where you're reading the trades you'd save.
            The "Edited" pill flags that the form no longer matches these trades. */}
        <span className="flex shrink-0 items-center gap-2">
          {settingsEdited && (
            <button
              type="button"
              onClick={handleRevert}
              title="The settings were edited after this run — click to restore the settings that produced these trades"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-warn/50 bg-warn/10 px-2 py-0.5 text-[11px] font-bold text-warn hover:bg-warn/15"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-warn" /> Edited · ↩ Revert
            </button>
          )}
          {result.by_stock.length > 0 && saveButton}
        </span>
      </div>
      {saveTarget && !staleConfig && saveState !== 'saved' && (
        <SaveTargetLine target={saveTarget} canUpdate={canUpdate} newTrades={newTrades} />
      )}
      {result.trades.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-ink-muted">
          No {requireContext ? 'filter-confirmed ' : ''}
          {stratName(strategyId)} entries in this window. Try a longer range, weekly
          bars, or turn off “Require valid context”.
        </p>
      ) : (
        // Absolute scroll layer: fills the whole card height (so the table meets
        // the chart's bottom edge with no dead space) while its own content can't
        // inflate the shared grid row.
        <div className="relative min-h-[26rem] flex-1">
          <div ref={tradesScroll} className="@container absolute inset-0 overflow-x-hidden overflow-y-auto px-2 pb-2">
            <table className="w-full table-fixed text-sm tabular-nums">
            {/* Fixed layout so the table is ALWAYS exactly the panel width — it
                can never grow past it and force a horizontal scrollbar. Columns
                are proportioned (numbers need little, P&L needs the most). */}
            <colgroup>
              {mode !== 'single' && (
                <col style={{ width: compact ? '24%' : '10%' }} />
              )}
              <col
                style={{
                  width: compact
                    ? mode !== 'single'
                      ? '34%'
                      : '46%'
                    : mode !== 'single'
                      ? '12%'
                      : '13%',
                }}
              />
              {!compact && <col style={{ width: mode !== 'single' ? '12%' : '13%' }} />}
              {!compact && <col style={{ width: mode !== 'single' ? '10%' : '11%' }} />}
              {!compact && <col style={{ width: mode !== 'single' ? '10%' : '11%' }} />}
              {!compact && <col style={{ width: mode !== 'single' ? '6%' : '7%' }} />}
              <col style={{ width: compact ? '14%' : mode !== 'single' ? '8%' : '9%' }} />
              <col
                style={{
                  width: compact
                    ? mode !== 'single'
                      ? '20%'
                      : '30%'
                    : mode !== 'single'
                      ? '12%'
                      : '14%',
                }}
              />
              {!compact && <col style={{ width: mode !== 'single' ? '12%' : '14%' }} />}
              <col style={{ width: compact && mode === 'single' ? '10%' : '8%' }} />
            </colgroup>
            <thead className="sticky top-0 bg-surface">
              <tr className="text-xs text-ink-muted">
                {mode !== 'single' && <Th<BacktestTrade> label="Ticker" k="code" sort={sort} dense />}
                <Th<BacktestTrade> label="Entry" k="entry_date" sort={sort} dense />
                {!compact && <Th<BacktestTrade> label="Exit" k="exit_date" sort={sort} dense />}
                {!compact && (
                  <Th<BacktestTrade> label="Stop" k="stop_price" sort={sort} align="right" dense />
                )}
                {!compact && (
                  <Th<BacktestTrade> label="Target" k="target_price" sort={sort} align="right" dense />
                )}
                {!compact && (
                  <Th<BacktestTrade> label="Bars" k="bars_held" sort={sort} align="right" dense />
                )}
                <Th<BacktestTrade> label="R" k="r_multiple" sort={sort} align="right" dense />
                <Th<BacktestTrade> label={`P&L (${cur})`} k="pnl" sort={sort} align="right" dense />
                {!compact && <Th<BacktestTrade> label="Reason" k="exit_reason" sort={sort} dense />}
                <th className="px-1.5 py-2" />
              </tr>
            </thead>
            <tbody>
              {trades.map((t, i) => {
                const isSel = selectedTrade === t
                const moved = Math.abs(t.exit_stop - t.stop_price) > 1e-6
                // Which EMA a Bounce trade bounced off (its colour ties the tag
                // to the line that lights up on the chart when the row is picked).
                const emaKey = bounceEmaKey(t.bounce_signal?.ema)
                const emaDef = emaKey ? EMA_DEFS.find((d) => d.key === emaKey) : null
                return (
                <tr
                  key={`${t.code}-${t.entry_date}-${i}`}
                  id={`bt-live-trade-${t.code}-${t.entry_date}-${t.exit_date}`}
                  onClick={() => {
                    // Clicking the row (not the icons) toggles the chart
                    // highlight and dismisses any open breakdown panel.
                    setSelectedTrade((cur) => (cur === t ? null : t))
                    setDetailTrade(null)
                  }}
                  title="Show this trade's stop & target on the chart"
                  className={`cursor-pointer border-t border-hairline transition-colors duration-500 ${
                    flashLiveKey === `${t.code}-${t.entry_date}-${t.exit_date}`
                      ? 'bg-warn/25'
                      : isSel
                        ? 'bg-warn/10'
                        : 'hover:bg-white/[0.03]'
                  }`}
                >
                  {mode !== 'single' && (
                    <td className="px-1.5 py-2">
                      <a
                        href={stockHref(t.code, account)}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium ticker-link"
                      >
                        {displayCode(t.code)}
                      </a>
                      {t.direction === 'SHORT' && (
                        <span className="ml-1.5 rounded border border-down/40 px-1 py-px text-[10px] font-semibold uppercase text-down">
                          Short
                        </span>
                      )}
                    </td>
                  )}
                  <td className="px-1.5 py-2 whitespace-nowrap align-top">
                    <div className="text-xs tabular-nums text-ink-2">{t.entry_price.toFixed(2)}</div>
                    <div className="text-[10px] text-ink-muted">{shortDate(t.entry_date)}</div>
                    {(emaDef || (mode === 'single' && t.direction === 'SHORT')) && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {emaDef && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-semibold leading-none"
                            style={{ color: emaDef.color }}
                            title={`Bounced off the ${emaDef.n} EMA — select the row to light it up on the chart`}
                          >
                            <span className="h-0 w-2.5 border-t-2 border-dashed" style={{ borderColor: emaDef.color }} />
                            {emaDef.n} EMA
                          </span>
                        )}
                        {mode === 'single' && t.direction === 'SHORT' && (
                          <span className="inline-block rounded border border-down/40 px-1 py-px text-[9px] font-semibold uppercase leading-none text-down">
                            Short
                          </span>
                        )}
                      </div>
                    )}
                    {/* The dropped columns, folded in: a trade still reads as
                        in -> out and why, just stacked instead of spread. */}
                    {compact && (
                      <div className="mt-1 space-y-px whitespace-normal">
                        <div className="text-[10px] text-ink-muted">
                          → {t.exit_price.toFixed(2)} {shortDate(t.exit_date)}
                        </div>
                        <div
                          className={`text-[10px] font-semibold ${REASON_TONE[t.exit_reason] ?? 'text-ink-muted'}`}
                        >
                          {t.exit_reason}
                        </div>
                      </div>
                    )}
                  </td>
                  {!compact && (
                  <td className="px-1.5 py-2 whitespace-nowrap">
                    <div className="text-xs tabular-nums text-ink-2">{t.exit_price.toFixed(2)}</div>
                    <div className="text-[10px] text-ink-muted">{shortDate(t.exit_date)}</div>
                  </td>
                  )}
                  {!compact && (
                  <td className="px-1.5 py-2 text-right tabular-nums text-down">
                    {t.stop_price.toFixed(2)}
                    {moved && (
                      <span
                        className="block text-[10px] leading-tight text-warn"
                        title={
                          t.exit_reason === 'BREAKEVEN'
                            ? 'Stop moved to breakeven'
                            : `Trailed stop${t.trail_giveback_pct != null ? ` — gave back ${t.trail_giveback_pct}% from the peak` : ''}`
                        }
                      >
                        <span className="block tabular-nums">↳ {t.exit_stop.toFixed(2)}</span>
                        {t.trail_giveback_pct != null && (
                          <span className="block tabular-nums">· −{t.trail_giveback_pct}%</span>
                        )}
                      </span>
                    )}
                  </td>
                  )}
                  {!compact && (
                    <td className="px-1.5 py-2 text-right tabular-nums text-up">{t.target_price.toFixed(2)}</td>
                  )}
                  {!compact && <td className="px-1.5 py-2 text-right text-ink-2">{t.bars_held}</td>}
                  <td className={`px-1.5 py-2 text-right ${t.r_multiple > 0 ? 'text-up' : t.r_multiple < 0 ? 'text-down' : 'text-ink-2'}`}>
                    {t.r_multiple > 0 ? '+' : ''}
                    {t.r_multiple.toFixed(2)}
                  </td>
                  <td
                    className={`px-1.5 py-2 text-right ${t.pnl > 0 ? 'text-up' : t.pnl < 0 ? 'text-down' : 'text-ink-2'}`}
                    title={`${t.qty.toFixed(2)} shares · notional $${(t.qty * t.entry_price).toFixed(0)} · risk $${(t.qty * Math.abs(t.entry_price - t.stop_price)).toFixed(0)}`}
                  >
                    {/* Always stack the % under the value so every row lines up the
                        same way regardless of value length or panel width (e.g. with
                        the breakdown drawer open) — never overflows into Reason. */}
                    <div className="tabular-nums leading-tight">{signed(t.pnl)}</div>
                    <div className="text-[11px] leading-tight text-ink-muted">
                      {t.pnl_pct > 0 ? '+' : ''}
                      {t.pnl_pct.toFixed(1)}%
                    </div>
                  </td>
                  {!compact && (
                  <td className={`px-1.5 py-2 text-[11px] font-semibold whitespace-nowrap ${REASON_TONE[t.exit_reason] ?? 'text-ink-2'}`}>
                    <span className="inline-flex items-center gap-1">
                      {t.exit_reason}
                      {t.exit_reason === 'PATTERN' && t.exit_pattern_name && (
                        <UiTooltip content={t.exit_pattern_name} side="top" align="end">
                          <span className="cursor-help text-[10px] leading-none">🕯️</span>
                        </UiTooltip>
                      )}
                    </span>
                    {t.scale_out_pct != null && (
                      <span
                        className="block text-[10px] font-normal leading-tight text-up"
                        title={`Scaled out ${t.scale_out_pct}% at the ${t.target_price.toFixed(2)} target; the remaining ${100 - t.scale_out_pct}% exited on ${t.exit_reason}`}
                      >
                        {/* "target" when the panel is wide enough, "tgt" when tight
                            (e.g. the breakdown drawer is open) — container-query driven. */}
                        ↳ {t.scale_out_pct}% @ <span className="@[560px]:hidden">tgt</span>
                        <span className="hidden @[560px]:inline">target</span>
                      </span>
                    )}
                  </td>
                  )}
                  <td className="px-1.5 py-2">
                    <div className="flex flex-col items-end gap-1">
                      {/* Wraps to a stacked (up/down) layout automatically when the
                          panel is too narrow to fit both icons side by side, so they
                          never overflow onto the Reason value beside them. */}
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setChart(formationTarget(t, timeframe, savedConfig.targetR))
                          }}
                          title="Show the annotated setup formation"
                          className="cursor-pointer rounded border border-edge px-1 py-px text-[11px] font-semibold text-ink-2 hover:text-ink"
                        >
                          📈
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            // Toggle: click again on the open trade closes the
                            // breakdown. Opening also highlights the trade on the
                            // chart (and closing clears it) so panel + chart stay
                            // in step.
                            const open = detailTrade !== t
                            setSelectedTrade(open ? t : null)
                            setDetailTrade(open ? t : null)
                          }}
                          aria-pressed={detailTrade === t}
                          title={detailTrade === t ? 'Close the trade breakdown' : 'Open the trade breakdown — P&L, stop journey & settings'}
                          className={`cursor-pointer rounded border px-1 py-px text-[11px] font-semibold ${
                            detailTrade === t
                              ? 'border-down/60 bg-down/15 text-down'
                              : 'border-edge text-ink-2 hover:text-ink'
                          }`}
                        >
                          {detailTrade === t ? '✕' : '🔍'}
                        </button>
                      </div>
                      {resultSaved && savedRunByCode[t.code] != null && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            goToRemark(t)
                          }}
                          title="Jump to this trade's remark in the saved library below"
                          className="cursor-pointer rounded border border-warn/50 px-1 py-px text-[11px] font-semibold text-warn hover:bg-warn/10"
                        >
                          ✎↓
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}
      {result.trades.length > 0 && <Pager p={tradesPg} className="border-t border-hairline px-4 py-2.5" />}
    </div>
  )

  return (
    <div className="space-y-4">
      {/* Title sits ABOVE the row so the trade-detail side panel (sticky, in the
          row below) lines its top up with the config panel, not the page title. */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><PageIcon name="backtest" size="sm" />Backtest</h2>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Hint as="span">Replays a strategy over cached candles · paper research only</Hint>
          {/* Chart Scan has no menu entry; this is its door (paste a screenshot
              there, or use "Scan patterns" on a result chart). */}
          <a
            href="#/chart-scan"
            title="Find candlestick patterns on a chart: paste or drop a screenshot, or use Scan Patterns on a backtest chart"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-edge px-2.5 py-1 text-xs font-semibold text-ink-2 transition hover:border-ink-muted hover:text-ink"
          >
            <span className="text-[#22b8cf]"><NavIcon name="chart-scan" /></span>
            Chart Scan
          </a>
        </span>
      </div>

      <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1 space-y-4">
      {/* Config */}
      <div className="space-y-4 rounded-xl border border-hairline bg-surface p-4">
        {/* Config fields fill the left; the Run trigger is a full-height rail on
            the right so the primary action has one prominent, always-visible
            home instead of a button floating mid-panel. Stacks under 900px. */}
        <div className="flex flex-col gap-4 min-[900px]:flex-row min-[900px]:items-start">
          <div className="min-w-0 flex-1 space-y-3.5">
            {/* What to test — strategy, scope, ticker. */}
            <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
              <Field
                label="Strategy"
                info="Which rule set to replay. Bounce Basic is the same detector with the trend filters off — run both to see what the filter is worth."
              >
                <SearchableSelect
                  value={strategyId}
                  onChange={setStrategyId}
                  options={
                    backtestable.length === 0
                      ? [{ value: 'bullish_force_strike', label: 'Bullish Force Strike Bar Formation' }]
                      : backtestable.map((s) => ({ value: s.id, label: s.name }))
                  }
                  menuWidth="w-72"
                  buttonClassName="w-56 rounded-lg border border-hairline bg-page px-2 py-1.5 text-sm text-ink focus:border-edge focus:outline-none"
                />
              </Field>
              <Field
                label="Scope"
                info="Single stock = one focused ticker, no cross-stock breakdown. Multiple stocks = a universe of up to 30 with a By-stock table."
              >
                <div className="inline-flex rounded-lg border border-hairline bg-page p-0.5 text-xs">
                  {(
                    [
                      ['single', 'Single stock'],
                      ['multi', 'Multiple stocks'],
                    ] as const
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={mode === m}
                      onClick={() => {
                        if (m === 'single' && mode !== 'single') {
                          // Collapse the universe to its first ticker on the way in.
                          const first = codesText.split(',')[0]?.trim() ?? ''
                          setCodesText(first)
                        }
                        setMode(m)
                      }}
                      className={`cursor-pointer rounded-md px-3 py-1.5 font-semibold ${
                        mode === m ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </Field>
              {mode === 'single' && (
                <Field
                  label="Ticker"
                  info="The stock to replay. Its candles download once (~4 s), then are cached, so re-runs are instant."
                >
                  <input
                    value={codesText}
                    onChange={(e) => setCodesText(e.target.value)}
                    placeholder="NVDA"
                    spellCheck={false}
                    autoCapitalize="characters"
                    className="w-40 rounded-lg border border-hairline bg-page px-3 py-1.5 text-sm placeholder:text-ink-muted focus:border-edge focus:outline-none"
                  />
                </Field>
              )}
            </div>

            {mode === 'multi' && (
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
                  Universe — tickers ({codeCount}/30)
                  <InfoTip content="The stocks to replay. Capped at 30 because each NEW ticker costs one quota'd candle download (~4 s); after that it is cached permanently and re-runs are instant. Type them, load a moomoo watchlist, or one-click the strategy's screener candidates." />
                </label>
                <div className="flex flex-wrap items-start gap-2">
                  <textarea
                    value={codesText}
                    onChange={(e) => setCodesText(e.target.value)}
                    rows={2}
                    placeholder="NVDA, AMD, ARM…"
                    className="min-w-64 flex-1 rounded-lg border border-hairline bg-page px-3 py-2 text-sm placeholder:text-ink-muted focus:border-edge focus:outline-none"
                  />
                  <div className="flex flex-col gap-2">
                    <SearchableSelect
                      value=""
                      onChange={(name) => {
                        const g = (watchlists.data ?? []).find((x) => x.name === name)
                        if (g) setCodesText(g.items.map((it) => displayCode(it.code)).join(', '))
                      }}
                      searchable={false}
                      placeholder="Load from watchlist…"
                      title="Fill the universe from one of your moomoo watchlists"
                      options={(watchlists.data ?? [])
                        .filter((g) => g.items.length > 0)
                        .map((g) => ({ value: g.name, label: `${g.name} (${g.items.length})` }))}
                      buttonClassName="w-56 rounded-lg border border-edge bg-page px-2 py-2 text-xs font-semibold text-ink-2"
                    />
                    <button
                      type="button"
                      onClick={loadCandidates}
                      disabled={loadingCands}
                      className="cursor-pointer rounded-lg border border-edge px-3 py-2 text-xs font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
                    >
                      {loadingCands
                        ? 'Screening…'
                        : isBounceStrategy(strategyId)
                          ? 'Load Bounce candidates'
                          : strategyId === 'breakout_from_base'
                            ? 'Load liquid candidates'
                            : strategyId === 'thirty_turn'
                              ? 'Load Thirty Turn candidates'
                            : 'Load Force Strike candidates'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Direction — only for two-sided strategies (BOTH in the def).
                A long-only strategy (Force Strike, BFB) never shows this and
                the engine trades long regardless. */}
            {supportsDirection && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 rounded-lg border border-hairline/70 bg-page/40 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
                    Direction
                    <InfoTip content="Which side(s) of the setup to trade. This strategy is symmetric — it goes long off support and short off resistance. Restrict to one side to measure it on its own. Long-only strategies (Force Strike, Breakout) ignore this." />
                  </span>
                  {(
                    [
                      ['BOTH', 'Long & Short'],
                      ['LONG', 'Long only'],
                      ['SHORT', 'Short only'],
                    ] as const
                  ).map(([v, label]) => (
                    <EmaPill key={v} on={direction === v} onClick={() => setDirection(v)}>
                      {label}
                    </EmaPill>
                  ))}
                </div>
              </div>
            )}

            {/* Rule tuning — bounce only. Moved UP here, right under what to
                test, in its own tinted band, so the shape of the trade is set
                before the run window rather than tacked on beside Run. */}
            {isBounceStrategy(strategyId) && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 rounded-lg border border-hairline/70 bg-page/40 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
                    EMAs to test
                    <InfoTip content="The detector takes the FIRST EMA a candle bounces off (50 → 100 → 150 → 200 → 18), so a 200 EMA test hidden behind a 50 EMA test never surfaces in an all-EMA run. Narrowing this re-tests the same candles against only your choice — on one NVDA run, all-EMAs found 4 × 200-EMA trades where a 200-only run found 21." />
                  </span>
                  <EmaPill on={emas.length === 0} onClick={() => setEmas([])}>
                    All EMAs
                  </EmaPill>
                  <span className="text-ink-muted">·</span>
                  {BOUNCE_EMAS.map(([key, label]) => (
                    <EmaPill
                      key={key}
                      on={emas.includes(key)}
                      onClick={() =>
                        setEmas((cur) =>
                          cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key],
                        )
                      }
                    >
                      {label} EMA
                    </EmaPill>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
                    Quality filters
                    <InfoTip content="Optional screens ON TOP of the formation. Every signal already records these as context; switching one on makes it MANDATORY, so a signal missing it is not traded. All off by default on Daily and intraday, so each filter's real value can be measured one at a time instead of assumed. On Weekly, Volume Confirm and RS Leader switch on by default: both measured a better R a trade in all four halves of the data (Volume Confirm +0.26 → +0.37R)." />
                  </span>
                  {BOUNCE_FILTERS.map(([key, label, why]) => {
                    const active = bFilters.includes(key)
                    const superseder = active ? supersededBy(key, bFilters) : null
                    const superLabel = superseder && FILTER_META.get(superseder)?.label
                    return (
                      <UiTooltip
                        key={key}
                        side="top"
                        hoverOnly
                        content={
                          <span className="flex w-56 flex-col gap-1.5">
                            <span className="text-[12.5px] font-semibold text-ink">{label}</span>
                            <FilterDiagram filter={key} />
                            <span className="text-[12px] leading-relaxed text-ink-2">{why}</span>
                            {superLabel && (
                              <span className="text-[11.5px] font-semibold text-warn">
                                ⤷ No effect while “{superLabel}” is on — it already covers these
                                bounces. Untick it or turn “{superLabel}” off.
                              </span>
                            )}
                          </span>
                        }
                      >
                        <span className={superseder ? 'opacity-50' : undefined}>
                          <EmaPill
                            on={active}
                            onClick={() =>
                              setBFilters((cur) =>
                                cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key],
                              )
                            }
                          >
                            {superseder ? <span className="line-through">{label}</span> : label}
                          </EmaPill>
                        </span>
                      </UiTooltip>
                    )
                  })}
                  {bFilters.length === 0 && (
                    <Hint as="span">none — every valid formation is traded</Hint>
                  )}
                  {timeframe === 'WEEK' && WEEKLY_DEFAULT_FILTERS.every((f) => bFilters.includes(f)) && (
                    <Hint as="span">Weekly default: Volume Confirm + RS Leader (measured)</Hint>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
                    Extra setup
                    <InfoTip content="Near-EMA bounce: also count a pullback whose LOW comes down to within ~3% just ABOVE the EMA without piercing it, on a bullish candle making a fresh local low — the 'approached the line but didn't quite touch, then went up' case. Off by default (the standard formations require the wick to pierce the EMA). Measured to add ~15% more trades at the same win rate on Basic/Aggressive. Note: these hug the line, so SKIP_CHOP / SKIP_ALL_COILS will filter many of them out." />
                  </span>
                  <EmaPill on={includeNear} onClick={() => setIncludeNear((v) => !v)}>
                    Near-EMA bounce
                  </EmaPill>
                </div>
              </div>
            )}

            {/* Rule tuning — candlestick reversal only. */}
            {isCandle && (
              <div className="flex flex-col gap-3 rounded-lg border border-hairline/70 bg-page/40 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
                    Patterns to trade
                    <InfoTip content="Which reversal candlestick patterns to take. All = every catalogued pattern that matches the direction. Narrowing it measures one (or a few) on their own. The same detector powers the Learn diagrams and the screener." />
                  </span>
                  <EmaPill on={candlePatterns.length === 0} onClick={() => setCandlePatterns([])}>
                    All patterns
                  </EmaPill>
                  <span className="text-ink-muted">·</span>
                  {(candleDefs.data ?? [])
                    .filter((p) => !supportsDirection || direction === 'BOTH' || p.direction === (direction === 'LONG' ? 'bullish' : 'bearish'))
                    .map((p) => (
                      <EmaPill
                        key={p.key}
                        on={candlePatterns.includes(p.key)}
                        title={`${p.name_zh} — ${p.direction}`}
                        onClick={() =>
                          setCandlePatterns((cur) =>
                            cur.includes(p.key) ? cur.filter((k) => k !== p.key) : [...cur, p.key],
                          )
                        }
                      >
                        {p.name_en}
                      </EmaPill>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink-2">
                    <input
                      type="checkbox"
                      checked={candleRequireTrend}
                      onChange={(e) => setCandleRequireTrend(e.target.checked)}
                    />
                    Require preceding trend
                    <InfoTip content="Gate each reversal by the 5-bar trend before it — a bullish pattern only after a decline, a bearish one only after an advance. Off = trade the raw shape in any trend (many more, lower-quality signals)." />
                  </label>
                </div>
              </div>
            )}

            {/* Run window & sizing. */}
            <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
              <Field
                label="Timeframe"
                info="Bar size the rules are evaluated on. Daily and weekly come from the cache; intraday history is quota-limited, so keep those ranges short."
              >
                <SearchableSelect
                  value={timeframe}
                  onChange={(v) => {
                    const tf = v as Timeframe
                    if (isBounceStrategy(strategyId) && (tf === 'WEEK') !== (timeframe === 'WEEK')) {
                      setBFilters((cur) =>
                        tf === 'WEEK'
                          ? [...cur, ...WEEKLY_DEFAULT_FILTERS.filter((f) => !cur.includes(f))]
                          : cur.filter((f) => !WEEKLY_DEFAULT_FILTERS.includes(f)),
                      )
                    }
                    setTimeframe(tf)
                    setStart(daysAgo(TF_DEFAULT_DAYS[tf])) // keep the range sane for the tf
                    setEnd(today())
                  }}
                  searchable={false}
                  options={TF_OPTIONS.map(([v, l]) => ({ value: v, label: `${l} bars` }))}
                  buttonClassName="rounded-lg border border-hairline bg-page px-2 py-1.5 text-sm"
                />
              </Field>
              <Field
                label="From 📅"
                info="First date a signal may be traded. Indicators warm up on earlier history, so day one is scored just like the live scanner."
              >
                <input
                  type="date"
                  value={start}
                  max={end || today()}
                  onChange={(e) => setStart(e.target.value)}
                  onClick={(e) => (e.currentTarget as HTMLInputElement).showPicker?.()}
                  className="cursor-pointer rounded-lg border border-hairline bg-page px-2 py-1.5 text-sm focus:border-edge focus:outline-none"
                />
              </Field>
              <Field
                label="To 📅 (blank = latest)"
                info="Last date to replay, inclusive. Blank runs to the newest bar."
              >
                <input
                  type="date"
                  value={end}
                  max={today()}
                  onChange={(e) => setEnd(e.target.value)}
                  onClick={(e) => (e.currentTarget as HTMLInputElement).showPicker?.()}
                  className="cursor-pointer rounded-lg border border-hairline bg-page px-2 py-1.5 text-sm focus:border-edge focus:outline-none"
                />
              </Field>
              <div className="flex flex-col gap-1">
                <span className="text-[12px] font-medium uppercase tracking-wider text-ink-muted">Range</span>
                <div className="flex items-center gap-1">
                  {RANGE_PRESETS[timeframe].map(([label, days]) => {
                    // Match by window LENGTH, not by an exact `daysAgo` string —
                    // so a retested run's absolute dates still select the right
                    // chip, and a fresh preset click still matches. The tolerance
                    // scales with the window (a multi-year span drifts a few days
                    // from the nominal count via leap days / an extended range);
                    // presets are ≥365d apart, so this can't mis-match a neighbor.
                    const tol = Math.max(4, Math.round(days * 0.02))
                    const on = Math.abs(spanDays(start, end) - days) <= tol
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          setStart(daysAgo(days))
                          setEnd(today())
                        }}
                        aria-pressed={on}
                        className={`cursor-pointer rounded-full border px-2 py-1 text-xs font-semibold ${
                          on
                            ? 'border-brand/60 bg-brand/10 text-brand'
                            : 'border-hairline text-ink-muted hover:text-ink-2'
                        }`}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>
              <Field
                label={sizing === 'risk' ? 'Account size ($)' : 'Position size ($ / entry)'}
                info={
                  sizing === 'risk'
                    ? "Fixed-risk mode: this is your ACCOUNT base for return %. Each trade is sized to risk the fixed $ below, not this whole amount."
                    : "Dollars per trade. Scales the P&L figures only — the same trades are taken, so R and win rate don't move."
                }
              >
                <NumIn value={size} min={1} step={100} integer set={setSize} width="w-28" />
              </Field>
            </div>
          </div>

          {/* Run rail — a compact, always-visible home for the primary action,
              top-aligned next to the config; wraps to a full-width bar under 900px. */}
          <div className="flex shrink-0 flex-col gap-2 min-[900px]:w-44">
            {/* Run (green primary) sits beside Revert (red), which only lights up
                once the form has been edited away from the on-screen result. */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={run}
                disabled={running}
                className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-up px-4 py-2.5 text-sm font-bold text-black shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {running ? (
                  'Running…'
                ) : (
                  <>
                    <span aria-hidden className="text-base leading-none">▶</span>
                    Run
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleRevert}
                disabled={!settingsEdited}
                title={
                  settingsEdited
                    ? 'Discard your edits and restore the settings that produced the current result'
                    : 'No edits to revert — the form matches the current result'
                }
                className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-down/60 bg-down/10 px-3 py-2.5 text-sm font-bold text-down shadow-sm transition hover:bg-down/20 disabled:cursor-not-allowed disabled:border-hairline disabled:bg-transparent disabled:text-ink-muted disabled:opacity-50 disabled:shadow-none"
              >
                <span aria-hidden className="text-base leading-none">↩</span>
                Revert
              </button>
            </div>
            <button
              type="button"
              onClick={() => setAdvanced((v) => !v)}
              aria-expanded={advanced}
              className="group inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-hairline px-3 py-1.5 text-center text-xs font-semibold text-ink-muted hover:border-edge hover:text-ink-2"
            >
              Rules &amp; Trailing Stop
              <ExpandIcon open={advanced} size="sm" />
            </button>
            {/* Copies a compact snapshot of the tested run's settings (ticker,
                timeframe, range, strategy + non-default exit/risk lines) for
                notes / sharing. */}
            <button
              type="button"
              onClick={copySettings}
              title="Copy a short summary of the tested run's settings to the clipboard"
              className="cursor-pointer rounded-lg border border-hairline px-3 py-1.5 text-center text-xs font-semibold text-ink-muted hover:border-edge hover:text-ink-2"
            >
              {copiedSettings ? '✓ Copied' : '⧉ Copy settings'}
            </button>
          </div>
        </div>

        {isBounceStrategy(strategyId) && (
          <Hint>
            Only bounces off the selected EMAs are traded, so each line can be measured
            on its own. The detector normally takes the first EMA a candle bounces off
            (50 → 100 → 150 → 200 → 18), which hides the rest; narrowing the selection
            re-tests those same candles against your choice. Deselecting everything
            tests all five.
            {emas.length === 1 && emas[0] === 'EMA18' && (
              <span className="text-warn">
                {' '}
                The 18 EMA also has to pass its MACD gates, so expect far fewer trades.
              </span>
            )}
          </Hint>
        )}

        <Collapse open={advanced}>
          <div className="grid grid-cols-1 gap-3 border-t border-hairline pt-3 md:grid-cols-2 xl:grid-cols-3">
            {/* ── Exit & target ─────────────────────────────────────────── */}
            <div className="rounded-lg border border-hairline bg-page/30 p-3">
              <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Exit &amp; Target
              </p>
              <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                <Field
                  label="Target (× R)"
                  info="Take profit at this multiple of risk, where R = |entry − stop|. The docs use 2R for Force Strike, 2.5R for Bounce."
                >
                  <NumIn value={targetR} min={0.5} max={10} step={0.5} set={setTargetR} width="w-20" />
                </Field>
                <Field
                  label="At Target"
                  info="What happens when the target is hit. Full exit = the whole position closes there (classic). Scale out = bank a % at the target and let the rest ride the trailing stop. No target = there is no fixed take-profit at all, so the trailing stop / breakeven / initial stop run the trade to its end."
                >
                  <SearchableSelect
                    value={targetMode}
                    onChange={(v) => {
                      const m = v as 'full' | 'scale' | 'none'
                      // One canonical number backs all three modes; scale defaults to 50%.
                      setTargetScalePct(m === 'full' ? 100 : m === 'none' ? 0 : 50)
                    }}
                    searchable={false}
                    options={[
                      { value: 'full', label: 'Full exit at target' },
                      { value: 'scale', label: 'Scale out at target' },
                      { value: 'none', label: 'No target (trail only)' },
                    ]}
                    buttonClassName="w-44 rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
                  />
                </Field>
                {targetMode === 'scale' && (
                  <Field
                    label="Sell at Target (%)"
                    info="Portion of the position banked at the target; the remainder stays open and is managed by the trailing stop / breakeven below. Pair this with a trailing stop so the runner has something to ride."
                  >
                    <NumIn value={targetScalePct} min={5} max={95} step={5} integer set={setTargetScalePct} width="w-20" />
                  </Field>
                )}
                <Field
                  label="Max Hold (bars)"
                  info="If nothing else is hit within this many bars, exit at that close. Logged as TIME — it frees a dead position's slot."
                >
                  <NumIn value={maxHold} min={1} max={400} step={1} integer set={setMaxHold} width="w-20" />
                </Field>
              </div>
              <div className="mt-3 flex flex-col gap-2">
                <Toggle
                  label="Move Stop to Breakeven (+1R)"
                  on={breakeven}
                  set={setBreakeven}
                  info="After 1R in profit the stop moves to entry, so the trade can't lose. Independent of the trail. Logged as BREAKEVEN."
                />
                {!isBounceStrategy(strategyId) && (
                  <Toggle
                    label="Require Valid Context"
                    on={requireContext}
                    set={setRequireContext}
                    info={
                      strategyId === 'thirty_turn'
                        ? 'Thirty Turn: only volatile names (ATR(14) ≥ 4% of price) — measured +0.33R vs +0.25R without.'
                        : 'Force Strike only: require the formation to sit at an SMA test or force bottom. Off also trades coils formed in mid-air.'
                    }
                  />
                )}
                <Toggle
                  label="Exit on Bearish Pattern"
                  on={candleExit}
                  set={setCandleExit}
                  info="Close the trade when an OPPOSING candlestick reversal prints (a bearish pattern against a long, a bullish one against a short) — an early exit to protect an open gain before it round-trips to the stop. Checked after the stop and target, so those keep priority. Logged as PATTERN. Pair it with breakeven to guard trades that reached +1R and then reversed."
                />
              </div>
              {candleExit && (
                <div className="mt-3 flex flex-col gap-3 rounded-lg border border-hairline/70 bg-page/40 px-3 py-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink-2">
                    <input
                      type="checkbox"
                      checked={candleExitAfter1r}
                      onChange={(e) => setCandleExitAfter1r(e.target.checked)}
                    />
                    Only after +1R reached
                    <InfoTip content="Arm the pattern exit only once the trade has already run to +1R — the case it targets is a winner that gave the gain back into a stop-out. Off = exit on the pattern whenever it prints, even before the trade proves itself." />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12.5px] text-ink-2">
                      Exit patterns:{' '}
                      <span className="font-semibold text-ink">
                        {candleExitPatterns.length === 0
                          ? 'all opposing'
                          : `${candleExitPatterns.length} selected`}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={openExitPicker}
                      className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink"
                    >
                      Choose patterns…
                    </button>
                    <InfoTip content="Pick which OPPOSING reversal patterns trigger the exit, each showing its measured good-exit rate on the current setup. The list is shared with the Learn page. Empty = every opposing pattern." />
                  </div>
                </div>
              )}
            </div>

            {/* ── Risk model & stop source ──────────────────────────────── */}
            <div className="rounded-lg border border-hairline bg-page/30 p-3">
              <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Risk &amp; Stop
              </p>
              <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                <Field
                  label="Risk Model"
                  info="How each trade is sized. Fixed notional = deploy the position size $ per trade (the $ risk floats with the stop distance). Fixed risk = size the position so a full stop loses exactly the $ below (= 1R), so a 2R target wins 2× that. Same trades either way; only share count and $ P&L change."
                >
                  <SearchableSelect
                    value={sizing}
                    onChange={(v) => setSizing(v as 'notional' | 'risk')}
                    searchable={false}
                    options={[
                      { value: 'notional', label: 'Fixed notional $ / trade' },
                      { value: 'risk', label: 'Fixed risk $ / trade' },
                    ]}
                    buttonClassName="w-44 rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
                  />
                </Field>
                {sizing === 'risk' && (
                  <Field
                    label="Risk $ / trade (1R)"
                    info="Max loss per trade if the stop is hit — this IS 1R. Position size is derived from it and the stop distance. A 2R target wins 2× this."
                  >
                    <NumIn value={riskDollars} min={1} step={5} set={setRiskDollars} width="w-24" />
                  </Field>
                )}
                <Field
                  label="Stop Source"
                  info="Where the stop-loss sits. Strategy stop = the formation's own stop (Bounce reversal low / SL1–SL2, Force Strike strike low, BFB). ATR stop = a fixed distance of N × ATR from the entry, independent of the candle. R is measured from whichever stop you pick."
                >
                  <SearchableSelect
                    value={stopSource}
                    onChange={(v) => setStopSource(v as 'strategy' | 'atr')}
                    searchable={false}
                    options={[
                      { value: 'strategy', label: 'Strategy stop' },
                      { value: 'atr', label: 'ATR stop' },
                    ]}
                    buttonClassName="w-44 rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
                  />
                </Field>
                {stopSource === 'atr' && (
                  <>
                    <Field
                      label="ATR × (stop)"
                      info="The stop sits this many ATR from the entry (below for longs, above for shorts). 1.5 is a common swing default."
                    >
                      <NumIn value={stopAtrMult} min={0.5} max={20} step={0.5} set={setStopAtrMult} width="w-20" />
                    </Field>
                    <Field
                      label="ATR period"
                      info="Bars in the ATR used for the stop. If ATR isn't warm yet on an early signal, the trade keeps the strategy's own stop."
                    >
                      <NumIn value={stopAtrPeriod} min={2} max={200} step={1} integer set={setStopAtrPeriod} width="w-20" />
                    </Field>
                  </>
                )}
              </div>
              <Hint className="mt-2">
                {sizing === 'risk'
                  ? `Each trade risks $${riskDollars} (= 1R); a ${targetR}R target wins $${(riskDollars * targetR).toFixed(0)}. Position size floats; "Account size" is only the return-% base.`
                  : 'Fixed notional: the same trades are taken and the $ risk floats with the stop distance.'}
                {stopSource === 'atr' && ` Stop = entry ∓ ${stopAtrMult}× ATR(${stopAtrPeriod}).`}
              </Hint>
            </div>

            {/* ── Trailing stop ─────────────────────────────────────────── */}
            <div className="rounded-lg border border-hairline bg-page/30 p-3">
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Trailing stop</p>
                {/* The study's winner (TRAILING_STOP_STUDY.md) — the same default
                    the live 🛡 managed exits use, one click away here. */}
                {trailMode === 'r' && trailR === 1 && trailActivate === 1 && trailOnClose ? (
                  <span
                    className="rounded-full bg-warn/10 px-2 py-px text-[10.5px] font-semibold text-warn"
                    title="Give back 1R, from +1R, closes only — the only setting that improved every strategy and timeframe in the trailing-stop study"
                  >
                    ★ Measured Best
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTrailMode('r')
                      setTrailR(1)
                      setTrailActivate(1)
                      setTrailOnClose(true)
                    }}
                    title="Give back 1R, from +1R, closes only — the only setting that improved every strategy and timeframe in the trailing-stop study (net +5,150 → +16,623)"
                    className="cursor-pointer rounded-full border border-warn/50 px-2 py-px text-[10.5px] font-semibold text-warn transition hover:bg-warn/10"
                  >
                    ★ Use Measured Best
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                <Field
                  label="Mode"
                  info="How to protect open profit. A trail only tightens the stop, and only once in profit — it can never widen your risk. Logged as TRAIL."
                >
                  <SearchableSelect
                    value={trailMode}
                    onChange={(v) => setTrailMode(v as TrailMode)}
                    searchable={false}
                    title={TRAIL_MODES.find(([m]) => m === trailMode)?.[2]}
                    options={TRAIL_MODES.map(([m, label]) => ({ value: m, label }))}
                    buttonClassName="w-44 rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
                  />
                </Field>
                {trailMode === 'r' && (
                  <Field
                    label="Give Back (× R)"
                    info="Hand back at most this many R from the best price reached. 1R tested best across every strategy and timeframe."
                  >
                    <NumIn value={trailR} min={0.1} max={10} step={0.5} set={setTrailR} />
                  </Field>
                )}
                {trailMode === 'atr' && (
                  <Field
                    label="ATR multiple"
                    info="Chandelier: the stop hangs this many ATR below the highest high since entry. The multiple sets your horizon (≈2 short, 3 swing, 4–6 position). Careful — here 1R ≈ 0.83 ATR, so 3× sits ~3.6R away and rarely fires."
                  >
                    <NumIn value={trailAtr} min={0.5} max={10} step={0.5} set={setTrailAtr} />
                  </Field>
                )}
                {trailMode === 'percent' && (
                  <Field
                    label="Give Back (%)"
                    info="A fixed % off the best price — the only mode that ignores the stock's own volatility. Kept as a baseline; it tested worst."
                  >
                    <NumIn value={trailPct} min={0.5} max={50} step={0.5} set={setTrailPct} />
                  </Field>
                )}
                {trailMode === 'dollar' && (
                  <Field
                    label="Give Back ($)"
                    info="Sell when price drops this many dollars from the best price reached — a flat peak give-back, no R or volatility scaling. Pairs naturally with a scale-out: bank part at the target, let the rest run and exit $N off the top."
                  >
                    <NumIn value={trailDollar} min={0.1} max={1000} step={0.5} set={setTrailDollar} />
                  </Field>
                )}
                {trailMode === 'ma' && (
                  <Field
                    label="EMA period"
                    info="Trail at this EMA — stay in while trend structure holds. Gives back more at a top, but holds long runners best (strongest on NVDA)."
                  >
                    <NumIn value={trailMa} min={2} max={200} step={1} integer set={setTrailMa} />
                  </Field>
                )}
                {trailMode !== 'off' && (
                  <>
                    {/* In scale-out mode the partial IS the activation point, so
                        "Start at +R" has no effect — say so instead of a field. */}
                    {targetMode === 'scale' ? (
                      <Field label="Start at (+R)" info="Not used in scale-out mode: the trail begins the moment the partial is banked at the target, so the runner rides from there.">
                        <span className="inline-flex h-[30px] items-center rounded-lg border border-hairline bg-page/40 px-2 text-xs text-ink-muted">
                          at scale-out
                        </span>
                      </Field>
                    ) : (
                      <Field
                        label="Start at (+R)"
                        info="Don't trail until the trade is this far in profit, so the strategy's own initial stop gets its chance. 0 trails immediately. In full-exit mode this must stay below the target — otherwise the target closes the trade first and the trail never arms."
                      >
                        <NumIn value={trailActivate} min={0} max={10} step={0.5} set={setTrailActivate} />
                      </Field>
                    )}
                  </>
                )}
              </div>
              {trailMode !== 'off' && (
                <div className="mt-3">
                  <Toggle
                    label="Trigger on Closes Only"
                    on={trailOnClose}
                    set={setTrailOnClose}
                    info="Only a close beyond the level exits; wicks don't. This mattered more than trail distance — intrabar fired twice as often for a third of the profit."
                  />
                </div>
              )}
              {trailMode !== 'off' && targetMode === 'full' && trailActivate >= targetR && (
                <p className="mt-2 rounded-md border border-down/40 bg-down/10 px-2 py-1.5 text-[11px] text-down">
                  ⚠ Trail never fires: it arms at +{trailActivate}R but the full exit
                  closes the trade at {targetR}R first. Set “Start at (+R)” below{' '}
                  {targetR}R for the trail to protect the run-up.
                </p>
              )}
              <Hint className="mt-2">
                {TRAIL_MODES.find(([m]) => m === trailMode)?.[2]}
                {trailMode === 'atr' &&
                  ' — the multiple sets the trend horizon (≈2× short-term, 3× swing, 4–6× position), not the stock.'}
                {trailMode !== 'off' && targetMode === 'scale'
                  ? ' In scale-out mode the trail manages the remainder — it begins when the partial is banked.'
                  : trailMode !== 'off' &&
                    ' Trailing starts only once in profit by the amount above.'}
              </Hint>
            </div>
          </div>
</Collapse>
        <Hint>
          {isBounceStrategy(strategyId)
            ? `Bounces off ${
                emas.length === 0
                  ? 'any EMA'
                  : `the ${emas.map((e) => e.replace('EMA', '')).join(' / ')} EMA${emas.length > 1 ? 's' : ''}`
              }${
                strategyId === 'bounce_aggressive'
                  ? ` · enter at the confirmation candle close · stop below the reversal low`
                  : ` · stop-limit entry beyond the confirmation candle (fills only if traded through; cancelled after 3 bars) · stop at SL1/SL2`
              } · ${targetPhrase}`
            : strategyId === 'thirty_turn'
              ? `Turn-Up Day off EMA30 in an EMA20 › 50 › 150 uptrend · entry at the turn-up close · stop under the pullback low (3–8%) · ${targetPhrase}`
              : strategyId === 'breakout_from_base'
              ? `Breakout above a flat-top base (≥3 touches) · buy-stop above the breakout candle high (fills only if traded through; cancelled after 3 bars) · stop 1.5 ATR below resistance · ${targetPhrase}`
              : `Entry at the EXE bar close · stop below the strike low · ${targetPhrase}`}
          {supportsDirection && direction !== 'BOTH'
            ? ` · ${direction === 'LONG' ? 'long only' : 'short only'}`
            : ''}
          {stopSource === 'atr' ? ` · stop ${stopAtrMult}× ATR(${stopAtrPeriod})` : ''}
          {sizing === 'risk' ? ` · risk $${riskDollars}/trade` : ''}
          {breakeven ? ' · breakeven at +1R' : ''} · one position per stock at a time. Each new
          ticker downloads candles once (~4 s), then cached.
          {trailLabel && ` Trailing stop: ${trailLabel}.`}
        </Hint>
        {/* A constraint, not an explanation — it stays when help text is off. */}
        {timeframe !== 'DAY' && timeframe !== 'WEEK' && (
          <p className="text-xs text-warn">
            Intraday history is limited by moomoo — keep the range short.
          </p>
        )}
      </div>

      {(error || btError) && <ErrorNote>{error || btError}</ErrorNote>}

      {/* Summary */}
      {(running || s) && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
          <StatTile
            info="Sum of every closed trade, at the position size above. No commission or borrow cost modelled."
            label={`Net P&L (${cur})`}
            dense
            loading={running}
            value={s ? signed(s.net_pnl) : '—'}
            tone={s ? (s.net_pnl > 0 ? 'up' : s.net_pnl < 0 ? 'down' : 'neutral') : 'neutral'}
            hint={s ? `${size.toLocaleString()} per entry` : undefined}
          />
          <StatTile
            info="Net P&L ÷ position size. Closer to “return per slot” than a true portfolio return."
            label="ROI"
            dense
            loading={running}
            value={s ? `${s.return_pct > 0 ? '+' : ''}${s.return_pct.toFixed(1)}%` : '—'}
            tone={s ? (s.return_pct > 0 ? 'up' : s.return_pct < 0 ? 'down' : 'neutral') : 'neutral'}
            hint={
              s?.annualized_pct != null
                ? `${s.annualized_pct > 0 ? '+' : ''}${s.annualized_pct.toFixed(1)}% / yr`
                : s
                  ? 'net P&L ÷ position size'
                  : undefined
            }
          />
          <StatTile
            info="Share of trades closing positive — not the headline. The highest win rate in the whole study made the least money. Judge by expectancy."
            label="Win Rate"
            dense
            loading={running}
            value={s?.win_rate != null ? `${(s.win_rate * 100).toFixed(1)}%` : '—'}
            hint={s ? `${s.wins} wins · ${s.losses} losses` : undefined}
          />
          <StatTile
            info="Completed trades only. Signals that never filled — no trigger inside 3 bars, or too big a gap — aren't counted."
            label="Trades"
            dense
            loading={running}
            value={s ? String(s.trades) : '—'}
            hint={
              s
                ? mode === 'single'
                  ? displayCode(result?.by_stock[0]?.code ?? '') || undefined
                  : `across ${result?.by_stock.length ?? 0} stocks`
                : undefined
            }
          />
          <StatTile
            info="Gross wins ÷ gross losses. Above 1.0 makes money, below loses it — whatever the win rate says."
            label="Profit Factor"
            dense
            loading={running}
            value={s?.profit_factor != null ? s.profit_factor.toFixed(2) : '—'}
            hint={s ? `avg win ${fmt(s.avg_win ?? 0)} · loss ${fmt(s.avg_loss ?? 0)}` : undefined}
          />
          <StatTile
            info="Average R per trade — the number to optimise. Costs aren't modelled, so treat small positives with suspicion."
            label="Expectancy (avg R)"
            dense
            loading={running}
            value={s?.avg_r != null ? `${s.avg_r > 0 ? '+' : ''}${s.avg_r.toFixed(2)}R` : '—'}
            tone={s?.avg_r != null ? (s.avg_r > 0 ? 'up' : s.avg_r < 0 ? 'down' : 'neutral') : 'neutral'}
          />
          <StatTile
            info="Largest peak-to-trough fall in cumulative P&L — the losing stretch you'd have had to sit through."
            label="Max Drawdown"
            dense
            loading={running}
            value={s ? fmt(s.max_drawdown) : '—'}
            tone={s && s.max_drawdown < 0 ? 'down' : 'neutral'}
          />
        </div>
      )}

      {/* Chart on the left, the trades ledger on the right, so each entry/exit
          on price lines up against its row. Stacks on narrower screens.
          items-stretch keeps both cards the same height. */}
      {result &&
        (result.trades.length > 0 ? (
          <div className="grid items-stretch gap-4 min-[1500px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            {result.by_stock.length > 0 ? (
              <TradeChart
                result={result}
                timeframe={timeframe}
                start={start}
                stratLabel={stratName(strategyId)}
                strategyId={strategyId}
                selected={selectedTrade}
                onSelectTrade={(t) => {
                  // Same toggle as a Trades-row click: pick it (or clear if it's
                  // already the selected one) and dismiss any open breakdown.
                  setSelectedTrade((cur) => (cur === t ? null : t))
                  setDetailTrade(null)
                }}
                runEmas={savedConfig.emas}
              />
            ) : (
              <div />
            )}
            {tradesPanel}
          </div>
        ) : (
          tradesPanel
        ))}

      {/* Per-stock — only meaningful with a universe; hidden in single-stock
          mode where the whole page is already about one ticker. */}
      {result && mode === 'multi' && result.by_stock.length > 0 && (
        <div className="rounded-xl border border-hairline bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <span className="text-sm font-semibold text-ink-2">By Stock</span>
          </div>
          <div ref={byStockPg.top} className="overflow-x-auto px-2 pb-2">
            <table className="w-full text-sm tabular-nums">
              <thead className="sticky top-0 bg-surface text-xs text-ink-muted">
                <tr>
                  <SortTh label="Ticker" k="ticker" sort={byStockSort} className="px-3 py-2 text-left font-medium" />
                  <SortTh label="Trades" k="trades" sort={byStockSort} align="right" className="hidden px-3 py-2 text-right font-medium md:table-cell" />
                  <SortTh label="Wins" k="wins" sort={byStockSort} align="right" className="hidden px-3 py-2 text-right font-medium md:table-cell" />
                  <SortTh label="Losses" k="losses" sort={byStockSort} align="right" className="hidden px-3 py-2 text-right font-medium md:table-cell" />
                  <SortTh label="Win Rate" k="win" sort={byStockSort} align="right" className="px-3 py-2 text-right font-medium" />
                  <SortTh label="Net P&L" k="pnl" sort={byStockSort} align="right" className="px-3 py-2 text-right font-medium" />
                  <SortTh label="ROI" k="roi" sort={byStockSort} align="right" className="hidden px-3 py-2 text-right font-medium md:table-cell" />
                </tr>
              </thead>
              <tbody>
                {byStockPg.rows.map((b) => (
                  <tr key={b.code} className="border-t border-hairline">
                    <td className="px-3 py-2">
                      <a href={stockHref(b.code, account)} className="font-medium ticker-link">
                        {displayCode(b.code)}
                      </a>
                      {/* Seven columns don't fit a phone: the counts and ROI are
                          dropped below md and folded in here, keeping the table
                          on the two numbers you scan for. */}
                      <span className="mt-0.5 block text-[10px] text-ink-muted md:hidden">
                        {b.trades}t · {b.wins}W/{b.losses}L ·{' '}
                        {b.return_pct > 0 ? '+' : ''}
                        {b.return_pct.toFixed(1)}% ROI
                      </span>
                    </td>
                    <td className="hidden px-3 py-2 text-right md:table-cell">{b.trades}</td>
                    <td className="hidden px-3 py-2 text-right text-up md:table-cell">{b.wins}</td>
                    <td className="hidden px-3 py-2 text-right text-down md:table-cell">{b.losses}</td>
                    <td className="px-3 py-2 text-right">
                      {b.win_rate != null ? `${(b.win_rate * 100).toFixed(0)}%` : '—'}
                    </td>
                    <td className={`px-3 py-2 text-right ${b.net_pnl > 0 ? 'text-up' : b.net_pnl < 0 ? 'text-down' : 'text-ink-2'}`}>
                      {signed(b.net_pnl)}
                    </td>
                    <td className={`hidden px-3 py-2 text-right md:table-cell ${b.return_pct > 0 ? 'text-up' : b.return_pct < 0 ? 'text-down' : 'text-ink-2'}`}>
                      {b.return_pct > 0 ? '+' : ''}
                      {b.return_pct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager p={byStockPg} className="border-t border-hairline px-4 py-2.5" />
        </div>
      )}

      {/* Equity curve — the cumulative P&L behind those trades. Secondary to the
          trades themselves, so it's parked down here and collapsed by default. */}
      {result && result.equity_curve.length > 0 && (
        <div className="rounded-xl border border-hairline bg-surface">
          <button
            type="button"
            onClick={() => setEquityOpen((v) => !v)}
            aria-expanded={equityOpen}
            className="group flex w-full cursor-pointer items-center justify-between gap-2 px-5 py-3 text-left"
          >
            <span className="text-sm font-semibold text-ink-2">Equity Curve — Cumulative P&L (USD)</span>
            <ExpandIcon open={equityOpen} />
          </button>
          <Collapse open={equityOpen}>
            <div className="px-5 pb-5">
              <EquityCurve points={result.equity_curve} />
            </div>
</Collapse>
        </div>
      )}

      {running && !result && <SkeletonBar className="h-40 w-full" />}

      {/* Saved library — grouped by ticker. Deliberately styled apart from the
          plain result panels (warm "starred archive" look) so your curated,
          persisted runs read as a distinct thing from the current run. */}
      {saved && saved.length > 0 && (
        <div
          ref={savedRef}
          className="scroll-mt-4 overflow-hidden rounded-2xl border border-[#818cf8]/30 bg-gradient-to-br from-[#818cf8]/[0.08] via-[#818cf8]/[0.03] to-transparent"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#818cf8]/20 bg-[#818cf8]/[0.06] px-5 py-3">
            <span className="flex items-center gap-2 text-sm font-semibold text-ink">
              <span className="text-[#a5b4fc]">❖</span>
              Saved Results
              <span className="font-normal text-ink-muted">
                — Your Library ({shownCount} of {saved.length})
              </span>
            </span>
            <div className="flex items-center gap-2">
              <SearchableSelect
                value={fStrat}
                onChange={setFStrat}
                emptyLabel="All strategies"
                options={savedStrats.map((id) => ({ value: id, label: stratName(id) }))}
                title="Filter by strategy"
                menuWidth="w-64"
                menuAlign="right"
                buttonClassName="rounded-lg border border-hairline bg-page px-2 py-1 text-xs text-ink-2 focus:border-edge focus:outline-none"
              />
              <SearchableSelect
                value={fCode}
                onChange={setFCode}
                emptyLabel="All tickers"
                options={savedCodes.map((c) => ({ value: c, label: displayCode(c) }))}
                title="Filter by ticker"
                menuWidth="w-44"
                menuAlign="right"
                buttonClassName="rounded-lg border border-hairline bg-page px-2 py-1 text-xs text-ink-2 focus:border-edge focus:outline-none"
              />
              {(fStrat || fCode) && (
                <button
                  type="button"
                  onClick={() => {
                    setFStrat('')
                    setFCode('')
                  }}
                  className="cursor-pointer rounded-lg border border-edge px-2 py-1 text-xs font-semibold text-ink-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <div className="max-h-[32rem] overflow-x-auto overflow-y-auto px-2 pb-2">
            <table className="w-full text-sm tabular-nums">
              <thead className="sticky top-0 bg-surface text-xs text-ink-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Strategy · Timeframe</th>
                  <th className="hidden px-3 py-2 text-left font-medium md:table-cell">Range</th>
                  <th className="hidden px-3 py-2 text-right font-medium md:table-cell">Trades</th>
                  <th className="px-3 py-2 text-right font-medium">Win Rate</th>
                  <th className="px-3 py-2 text-right font-medium">Net P&L</th>
                  <th className="hidden px-3 py-2 text-right font-medium md:table-cell">ROI</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {savedByTicker.map(([code, rows]) => (
                  <Fragment key={code}>
                    <tr className="border-t border-[#818cf8]/20 bg-[#818cf8]/[0.07]">
                      <td colSpan={7} className="px-3 py-1.5">
                        <a
                          href={stockHref(code, account)}
                          className="text-sm font-semibold ticker-link"
                        >
                          {displayCode(code)}
                        </a>
                        <span className="ml-2 text-xs text-ink-muted">
                          {rows.length} saved · best {((rows[0].win_rate ?? 0) * 100).toFixed(0)}% win
                        </span>
                      </td>
                    </tr>
                    {rows.map((r) => {
                      const isOpen = expandedSaved.has(r.id)
                      // The result currently on screen already IS this saved run
                      // (same ticker + same config) → retesting it is redundant.
                      const isCurrent = savedRunByCode[r.code] === r.id
                      const annotated = (r.saved_trades ?? []).filter(
                        (t) => t.pinned || t.remark,
                      ).length
                      return (
                      <Fragment key={r.id}>
                      <tr
                        onClick={() => toggleExpanded(r.id)}
                        className={`cursor-pointer border-t border-hairline transition-colors duration-500 hover:bg-page/40 ${
                          justSavedIds.has(r.id) ? 'bg-[#818cf8]/20' : isOpen ? 'bg-page/30' : ''
                        }`}
                      >
                        {/* The config badges make this the widest cell on the
                            page; letting it wrap below md is what stops the
                            whole table scrolling sideways on a phone. */}
                        <td className="px-3 py-2 text-xs text-ink-2 md:whitespace-nowrap">
                          <ExpandIcon open={isOpen} size="sm" className="mr-1.5 align-middle" />
                          {justSavedIds.has(r.id) && (
                            <span className="mr-1.5 rounded bg-[#818cf8] px-1.5 py-px text-[10px] font-bold uppercase text-black">
                              just saved
                            </span>
                          )}
                          {stratName(r.strategy_id)} · {TF_SHORT[r.timeframe] ?? r.timeframe}
                          {r.direction && r.direction !== 'BOTH' && (
                            <span
                              title={`Traded ${r.direction === 'LONG' ? 'long' : 'short'} only`}
                              className={`ml-1.5 rounded border px-1 py-px text-[10px] font-semibold uppercase ${
                                r.direction === 'LONG'
                                  ? 'border-up/40 text-up'
                                  : 'border-down/40 text-down'
                              }`}
                            >
                              {r.direction === 'LONG' ? 'long' : 'short'}
                            </span>
                          )}
                          {r.emas && (
                            <span
                              title="Only bounces off these EMAs were traded"
                              className="ml-1.5 rounded border border-warn/40 px-1 py-px text-[10px] font-semibold uppercase text-warn"
                            >
                              {r.emas.replaceAll('EMA', '').split(',').join('/')}
                            </span>
                          )}
                          {r.trail && (
                            <span
                              title={`Trailing stop: ${r.trail}`}
                              className="ml-1.5 rounded border border-up/40 px-1 py-px text-[10px] font-semibold uppercase text-up"
                            >
                              trail
                            </span>
                          )}
                          {r.include_near && (
                            <span
                              title="Near-EMA bounce included (low approached the EMA without piercing)"
                              className="ml-1.5 rounded border border-[#818cf8]/50 px-1 py-px text-[10px] font-semibold uppercase text-[#a5b4fc]"
                            >
                              near-EMA
                            </span>
                          )}
                          {r.target_scale_pct != null && r.target_scale_pct < 100 && (
                            <span
                              title={
                                r.target_scale_pct === 0
                                  ? 'No fixed target — the trailing stop / breakeven / initial stop ran the trade'
                                  : `Scaled out ${r.target_scale_pct}% at the target, the rest trailed`
                              }
                              className="ml-1.5 rounded border border-edge px-1 py-px text-[10px] font-semibold uppercase text-ink-muted"
                            >
                              {r.target_scale_pct === 0 ? 'no target' : `scale ${r.target_scale_pct}%`}
                            </span>
                          )}
                          {r.bounce_filters && (
                            <span
                              title={`Only signals passing: ${r.bounce_filters}`}
                              className="ml-1.5 rounded border border-edge px-1 py-px text-[10px] font-semibold uppercase text-ink-muted"
                            >
                              {r.bounce_filters.split(',').length} filter
                              {r.bounce_filters.split(',').length === 1 ? '' : 's'}
                            </span>
                          )}
                          {annotated > 0 && (
                            <span
                              title={`${annotated} trade${annotated === 1 ? '' : 's'} pinned or remarked`}
                              className="ml-1.5 rounded border border-warn/50 bg-warn/10 px-1 py-px text-[10px] font-semibold uppercase text-warn"
                            >
                              📌 {annotated}
                            </span>
                          )}
                        </td>
                        <td className="hidden px-3 py-2 whitespace-nowrap text-xs text-ink-muted md:table-cell">
                          {r.start_date}→{r.end_date ?? 'latest'} · {r.target_r}R · $
                          {r.position_size.toLocaleString()}
                          {(() => {
                            const a = savedAgo(r.created_at)
                            const stale = a.days >= SAVED_STALE_DAYS
                            return (
                              <div
                                className={`mt-0.5 flex items-center gap-1 text-[11px] ${
                                  stale ? 'text-warn' : 'text-ink-muted/80'
                                }`}
                                title={
                                  `Saved ${new Date(r.created_at).toLocaleString()}` +
                                  (stale
                                    ? ' — data may be out of date; re-run to include newer trades.'
                                    : '')
                                }
                              >
                                <span>Saved {a.text}</span>
                              </div>
                            )
                          })()}
                        </td>
                        <td className="hidden px-3 py-2 text-right md:table-cell">{r.trades}</td>
                        <td className="px-3 py-2 text-right">
                          {r.win_rate != null ? `${(r.win_rate * 100).toFixed(0)}%` : '—'}
                        </td>
                        <td className={`px-3 py-2 text-right ${r.net_pnl > 0 ? 'text-up' : r.net_pnl < 0 ? 'text-down' : 'text-ink-2'}`}>
                          {signed(r.net_pnl)}
                        </td>
                        <td className={`hidden px-3 py-2 text-right md:table-cell ${r.return_pct > 0 ? 'text-up' : r.return_pct < 0 ? 'text-down' : 'text-ink-2'}`}>
                          {r.return_pct > 0 ? '+' : ''}
                          {r.return_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={isCurrent}
                            onClick={(e) => {
                              e.stopPropagation()
                              if (!isCurrent) void retest(r)
                            }}
                            title={
                              isCurrent
                                ? 'This saved run is already the result on screen'
                                : 'Retest — re-run this saved backtest with its own settings'
                            }
                            className={`mr-1 rounded border px-1.5 py-px text-[11px] font-semibold ${
                              isCurrent
                                ? 'cursor-default border-hairline text-ink-muted opacity-40'
                                : 'cursor-pointer border-edge text-ink-2 hover:text-ink'
                            }`}
                          >
                            ↻ Retest
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              removeSaved(r.id)
                            }}
                            title="Delete this saved result"
                            className="cursor-pointer rounded px-1.5 text-ink-muted hover:text-down"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="border-t border-hairline bg-page/20">
                          <td colSpan={7} className="p-0">
                            <SavedTradesPanel
                              run={r}
                              onUpdated={applySavedRow}
                              // Row-click selects the same trade in the live Trades
                              // table — only when this saved run IS the on-screen
                              // result (Retest disabled), so the row exists there.
                              onSelectTrade={isCurrent ? selectLiveTrade : undefined}
                              flashIdx={flashTrade?.id === r.id ? flashTrade.idx : null}
                            />
                          </td>
                        </tr>
                      )}
                      </Fragment>
                      )
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      </div>

      <TradeDetailSidePanel
        trade={detailTrade}
        config={savedConfig}
        stratLabel={stratName(strategyId)}
        onClose={() => setDetailTrade(null)}
      />
      <StrategyChartModal target={chart} onClose={() => setChart(null)} />
      <PatternExitDrawer
        open={exitDrawerOpen}
        onClose={() => setExitDrawerOpen(false)}
        patterns={candleDefs.data ?? []}
        quality={exitQuality}
        qualityLoading={exitQualityLoading}
        qualityHint={
          exitQualityHint || 'Pick the patterns that close a trade early. Open with a ticker set to score them.'
        }
        onMeasure={openExitPicker}
        defaultDir={
          (supportsDirection ? direction : 'LONG') === 'LONG'
            ? 'bearish'
            : (supportsDirection ? direction : 'LONG') === 'SHORT'
              ? 'bullish'
              : 'all'
        }
      />
    </div>
    </div>
  )
}

/** The trades kept with one saved run, with an editable remark + pin per trade.
 *  Edits persist immediately (the backend returns the updated run, swapped in
 *  place). Shown when a saved-library row is expanded. */
function SavedTradesPanel({
  run,
  onUpdated,
  onSelectTrade,
  flashIdx,
}: {
  run: SavedBacktest
  onUpdated: (row: SavedBacktest) => void
  /** Click a trade row → select the same trade in the live Trades table. Only
   *  provided when this run is the on-screen result; undefined = rows not clickable. */
  onSelectTrade?: (t: SavedTrade) => void
  /** Row index to briefly highlight after a "go to remark" jump; null = none. */
  flashIdx?: number | null
}) {
  const { fmt } = usePnlFmt()
  const all = run.saved_trades ?? []
  const pg = usePager(all, 'backtest.saved', run.id)
  const trades = pg.rows
  // "go to remark" from the live ledger: turn to the page holding that trade
  useEffect(() => {
    const onPage = (e: Event) => {
      const { id, idx } = (e as CustomEvent<{ id: number; idx: number }>).detail
      if (id === run.id) pg.go(Math.floor(idx / pg.size))
    }
    window.addEventListener('bt-saved-trade-page', onPage)
    return () => window.removeEventListener('bt-saved-trade-page', onPage)
  })
  const edit = async (i: number, patch: { remark?: string | null; pinned?: boolean }) => {
    try {
      onUpdated(await updateSavedTrade(run.id, i, patch))
    } catch {
      /* leave the row as-is on failure */
    }
  }
  if (all.length === 0) {
    return (
      <p className="px-4 py-3 text-xs text-ink-muted">
        No per-trade detail was kept for this run (it was saved before trades were stored). Re-run
        and save again to keep its trades.
      </p>
    )
  }
  const dateOnly = (d: string) => d.slice(0, 10)
  return (
    <div className="space-y-2 px-4 py-3">
      {/* Full run settings as icon chips — so the saved run is self-explanatory
          at a glance instead of a plain comma run. Filters get their own warn
          chips with the same hover diagram as the backtest controls. */}
      <div className="flex flex-wrap items-center gap-1.5">
        <SettingChip icon="📅">
          {run.start_date} → {run.end_date ?? 'latest'}
        </SettingChip>
        <SettingChip icon="💵">${run.position_size.toLocaleString()}/entry</SettingChip>
        <SettingChip icon="🎯">
          {run.target_r}R
          {run.target_scale_pct != null && run.target_scale_pct < 100
            ? ` · ${run.target_scale_pct}% out`
            : ''}
        </SettingChip>
        <SettingChip icon="⏳">{run.max_hold_bars} bars</SettingChip>
        <SettingChip icon="🛡️" tone={run.breakeven ? 'up' : 'default'}>
          BE {run.breakeven ? 'on' : 'off'}
        </SettingChip>
        {run.trail && <SettingChip icon="📉">{run.trail}</SettingChip>}
        {run.direction && run.direction !== 'BOTH' && (
          <SettingChip icon={run.direction === 'LONG' ? '▲' : '▼'}>
            {run.direction.toLowerCase()} only
          </SettingChip>
        )}
        {run.emas && <SettingChip icon="〰️">EMA {run.emas.replaceAll('EMA', '')}</SettingChip>}
        {/* candle_reversal entry picks: which patterns it traded */}
        {run.candle_patterns && (
          <SettingChip icon="🕯️">
            {run.candle_patterns.split(',').length === 1
              ? run.candle_patterns.replaceAll('_', ' ')
              : `${run.candle_patterns.split(',').length} patterns`}
          </SettingChip>
        )}
        {run.strategy_id === 'candle_reversal' && run.candle_require_trend === false && (
          <SettingChip icon="↗">trend gate off</SettingChip>
        )}
        {(run.candle_exit ?? false) && (
          <SettingChip icon="🕯️" tone="warn">
            pattern exit{run.candle_exit_after_1r ?? true ? ' +1R' : ''}
          </SettingChip>
        )}
        {run.bounce_filters &&
          (run.bounce_filters.split(',') as BounceFilter[]).map((f, _i, all) => {
            const meta = FILTER_META.get(f)
            const superseder = supersededBy(f, all)
            const superLabel = superseder && FILTER_META.get(superseder)?.label
            return (
              <UiTooltip
                key={f}
                side="top"
                content={
                  <span className="flex w-56 flex-col gap-1.5">
                    <span className="text-[12.5px] font-semibold text-ink">{meta?.label ?? f}</span>
                    <FilterDiagram filter={f} />
                    {meta?.why && (
                      <span className="text-[12px] leading-relaxed text-ink-2">{meta.why}</span>
                    )}
                    {superLabel && (
                      <span className="text-[11.5px] font-semibold text-warn">
                        ⤷ Had no effect on this run — “{superLabel}” already covered these bounces.
                      </span>
                    )}
                  </span>
                }
              >
                <span className={`cursor-help ${superseder ? 'opacity-50' : ''}`}>
                  <SettingChip icon={<FunnelIcon />} tone="warn">
                    {superseder ? <span className="line-through">{meta?.label ?? f}</span> : meta?.label ?? f}
                  </SettingChip>
                </span>
              </UiTooltip>
            )
          })}
        {!isBounceStrategy(run.strategy_id) && (
          <SettingChip icon="🔍">
            context {run.require_context ? 'required' : 'off'}
          </SettingChip>
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border border-hairline">
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-page/50 text-[10px] uppercase tracking-wider text-ink-muted">
            <tr>
              <th className="w-8 px-2 py-1.5" />
              <th className="px-2 py-1.5 text-left font-medium">Entry</th>
              <th className="hidden px-2 py-1.5 text-left font-medium md:table-cell">Exit</th>
              <th className="px-2 py-1.5 text-right font-medium">R</th>
              <th className="hidden px-2 py-1.5 text-left font-medium md:table-cell">Reason</th>
              <th className="px-2 py-1.5 text-right font-medium">P&L</th>
              <th className="hidden px-2 py-1.5 text-left font-medium md:table-cell">Remark</th>
            </tr>
          </thead>
          <tbody>
            {trades.map((t, n) => {
              const i = pg.start + n // index in the whole run: remarks / pins are saved by it
              return (
              <tr
                key={`${t.entry_date}-${t.exit_date}-${i}`}
                onClick={onSelectTrade ? () => onSelectTrade(t) : undefined}
                title={onSelectTrade ? 'Select this trade in the Trades table above' : undefined}
                className={`border-t border-hairline transition-colors duration-500 ${
                  onSelectTrade ? 'cursor-pointer hover:bg-white/[0.03]' : ''
                } ${i === flashIdx ? 'bg-[#818cf8]/25' : t.pinned ? 'bg-brand/[0.06]' : ''}`}
              >
                <td className="px-2 py-1 text-center">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      edit(i, { pinned: !t.pinned })
                    }}
                    title={t.pinned ? 'Unpin' : 'Pin this trade'}
                    className={`inline-block w-4 cursor-pointer text-center text-sm leading-none ${
                      t.pinned ? 'text-brand' : 'text-ink-muted/50 hover:text-ink-2'
                    }`}
                  >
                    {/* Always the filled star — only its colour changes — so
                        toggling never changes glyph width and nudges the layout
                        (☆ and ★ have different advance widths in some fonts). */}
                    ★
                  </button>
                </td>
                <td className="whitespace-nowrap px-2 py-1">
                  <div className="font-medium text-ink-2">{fmt(t.entry_price)}</div>
                  <div className="text-[10px] text-ink-muted">{dateOnly(t.entry_date)}</div>
                  {/* Seven columns don't fit a phone. Exit, reason and remark
                      drop below md and fold in under the entry, so a trade
                      still reads as one row: in, out, R, P&L. */}
                  <div className="mt-0.5 text-[10px] text-ink-muted md:hidden">
                    → {fmt(t.exit_price)} {dateOnly(t.exit_date)}
                  </div>
                  <div className="text-[10px] text-ink-muted md:hidden">{t.exit_reason}</div>
                  {t.remark && (
                    <div className="text-[10px] italic text-warn md:hidden">{t.remark}</div>
                  )}
                </td>
                <td className="hidden whitespace-nowrap px-2 py-1 md:table-cell">
                  <div className="font-medium text-ink-2">{fmt(t.exit_price)}</div>
                  <div className="text-[10px] text-ink-muted">{dateOnly(t.exit_date)}</div>
                </td>
                <td
                  className={`px-2 py-1 text-right font-semibold ${
                    t.r_multiple > 0 ? 'text-up' : t.r_multiple < 0 ? 'text-down' : 'text-ink-2'
                  }`}
                >
                  {t.r_multiple > 0 ? '+' : ''}
                  {t.r_multiple.toFixed(2)}R
                </td>
                <td className="hidden px-2 py-1 text-ink-muted md:table-cell">{t.exit_reason}</td>
                <td
                  className={`px-2 py-1 text-right ${
                    t.pnl > 0 ? 'text-up' : t.pnl < 0 ? 'text-down' : 'text-ink-2'
                  }`}
                >
                  {t.pnl > 0 ? '+' : ''}
                  {fmt(t.pnl)}
                </td>
                <td className="hidden px-2 py-1 md:table-cell" onClick={(e) => e.stopPropagation()}>
                  <RemarkInput
                    id={`bt-remark-${run.id}-${i}`}
                    value={t.remark}
                    onSave={(v) => edit(i, { remark: v })}
                  />
                </td>
              </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <Pager p={pg} className="pt-1" />
    </div>
  )
}

/** Inline remark editor — a multi-line box that AUTO-GROWS to fit its text, so a
 *  long remark is fully visible instead of scrolling inside one line. Keeps a
 *  local buffer and only persists on blur (not per keystroke); Enter adds a
 *  newline, Ctrl/⌘+Enter saves, Escape reverts. */
function RemarkInput({
  value,
  onSave,
  id,
}: {
  value: string | null
  onSave: (v: string) => void
  id?: string
}) {
  const [text, setText] = useState(value ?? '')
  const ref = useRef<HTMLTextAreaElement>(null)
  // Grow the box to its content so nothing is clipped.
  const fit = () => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }
  useEffect(() => setText(value ?? ''), [value])
  useEffect(fit, [text])

  // Latest values in a ref so the unmount-commit reads the current text, not a
  // stale closure from first render.
  const latest = useRef({ text, value, onSave })
  latest.current = { text, value, onSave }
  const commit = () => {
    const { text: t, value: v, onSave: s } = latest.current
    if ((v ?? '') !== t) s(t)
  }
  // Auto-save: blur doesn't fire when the editor is torn down (navigating to
  // another page, re-running the backtest, collapsing the panel), so also
  // persist any pending text on unmount — nothing you typed is lost.
  useEffect(() => () => commit(), [])

  // Safety net for a HARD refresh / tab close while a remark is still unsaved:
  // warn before the page unloads (a plain fetch can't finish during unload).
  const dirty = (value ?? '') !== text
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  return (
    <textarea
      ref={ref}
      id={id}
      value={text}
      rows={1}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          setText(value ?? '')
          e.currentTarget.blur()
        }
      }}
      placeholder="Add a remark…  (saves automatically)"
      className={`w-full min-w-44 resize-none overflow-hidden rounded border bg-page px-2 py-1 text-xs leading-snug placeholder:text-ink-muted focus:border-edge focus:outline-none ${
        text ? 'border-warn/40 text-ink' : 'border-hairline text-ink-2'
      }`}
    />
  )
}

function Field({
  label,
  info,
  children,
}: {
  label: string
  /** What the control does and how to choose a value. */
  info?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
        {label}
        {info && <InfoTip content={info} />}
      </span>
      {children}
    </div>
  )
}

function EmaPill({
  on,
  onClick,
  children,
  title,
}: {
  on: boolean
  onClick: () => void
  children: React.ReactNode
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
        on
          ? 'border-brand/60 bg-brand/10 text-brand'
          : 'border-hairline text-ink-muted hover:text-ink-2'
      }`}
    >
      {children}
    </button>
  )
}

/** A validated numeric field. It keeps its own text buffer so the user can type
 *  freely — clear it, type a decimal like "0.15", pause on a half-typed number —
 *  without the value snapping back mid-keystroke (the old bug: every keystroke
 *  was parsed + clamped immediately, so an empty or "0." intermediate reset to
 *  min). The value is only clamped to [min, max] on blur / Enter; an invalid or
 *  empty entry reverts to the last good value. A live error explains why an
 *  entry is rejected, and the ▲▼ steppers respect the same bounds. */
function NumIn({
  value,
  min,
  max,
  step = 1,
  integer = false,
  set,
  width = 'w-24',
}: {
  value: number
  min: number
  max?: number
  step?: number
  integer?: boolean
  set: (v: number) => void
  width?: string
}) {
  const [text, setText] = useState(String(value))
  const [focused, setFocused] = useState(false)
  // Reflect external changes (reset, persisted load) while not being edited.
  useEffect(() => {
    if (!focused) setText(String(value))
  }, [value, focused])

  const parsed = text.trim() === '' ? NaN : Number(text)
  const error = !Number.isFinite(parsed)
    ? 'Enter a number'
    : parsed < min
      ? `Min ${min}`
      : max != null && parsed > max
        ? `Max ${max}`
        : integer && !Number.isInteger(parsed)
          ? 'Whole numbers only'
          : null

  const clamp = (v: number) => {
    if (integer) v = Math.round(v)
    v = Math.max(min, v)
    if (max != null) v = Math.min(max, v)
    return v
  }
  const commit = () => {
    setFocused(false)
    if (!Number.isFinite(parsed)) {
      setText(String(value)) // revert empty / non-numeric to the last good value
      return
    }
    const v = clamp(parsed)
    set(v)
    setText(String(v))
  }
  const bump = (dir: 1 | -1) => {
    const v = clamp((Number.isFinite(parsed) ? parsed : value) + dir * step)
    set(v)
    setText(String(v))
  }

  return (
    // The error is absolutely positioned so showing it never changes the input's
    // box height — otherwise it would shove this field up in the items-end row.
    <div className={`relative ${width}`}>
      <div
        className={`flex w-full items-stretch overflow-hidden rounded-lg border bg-page ${
          error ? 'border-down' : 'border-hairline focus-within:border-edge'
        }`}
      >
        <input
          type="text"
          inputMode="decimal"
          value={text}
          aria-invalid={error != null}
          onFocus={() => setFocused(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            else if (e.key === 'ArrowUp') {
              e.preventDefault()
              bump(1)
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              bump(-1)
            }
          }}
          className="min-w-0 flex-1 bg-transparent px-2 py-1 text-sm tabular-nums focus:outline-none"
        />
        <div className="flex flex-col border-l border-hairline text-ink-muted [&>button+button]:border-t [&>button+button]:border-hairline">
          <button
            type="button"
            tabIndex={-1}
            aria-label="Increase"
            onClick={() => bump(1)}
            className="flex w-[18px] flex-1 cursor-pointer items-center justify-center transition-colors hover:bg-edge hover:text-ink active:bg-brand/20 active:text-brand"
          >
            <svg viewBox="0 0 10 6" width={8} height={5} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
              <path d="M1.5 4.8 5 1.4l3.5 3.4" />
            </svg>
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Decrease"
            onClick={() => bump(-1)}
            className="flex w-[18px] flex-1 cursor-pointer items-center justify-center transition-colors hover:bg-edge hover:text-ink active:bg-brand/20 active:text-brand"
          >
            <svg viewBox="0 0 10 6" width={8} height={5} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
              <path d="M1.5 1.2 5 4.6l3.5-3.4" />
            </svg>
          </button>
        </div>
      </div>
      {error && (
        // A floating popover (solid fill + border + shadow, raised z) rather than
        // inline text: it costs no layout height — so the input never shifts in
        // its row — and reads as a deliberate callout over the help line beneath
        // instead of colliding with it.
        <span className="absolute left-0 top-full z-20 mt-1 whitespace-nowrap rounded-md border border-down/60 bg-surface px-1.5 py-0.5 text-[11px] font-medium text-down shadow-lg">
          {error}
        </span>
      )}
    </div>
  )
}

function Toggle({
  label,
  on,
  set,
  info,
}: {
  label: string
  on: boolean
  set: (v: boolean) => void
  info?: React.ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => set(!on)}
        aria-pressed={on}
        className="flex items-center gap-2 text-sm text-ink-2 hover:text-ink"
      >
        <span
          className={`flex h-4 w-7 items-center rounded-full px-0.5 transition-colors ${on ? 'justify-end bg-up/70' : 'justify-start bg-edge'}`}
        >
          <span className="h-3 w-3 rounded-full bg-white" />
        </span>
        {label}
      </button>
      {info && <InfoTip content={info} />}
    </span>
  )
}


/** The line under the trades header that says what Save will do. */
function SaveTargetLine({
  target,
  canUpdate,
  newTrades,
}: {
  target:
    | { kind: 'update' }
    | {
        kind: 'new'
        code: string
        tickers: number
        total: number
        closest: { row: SavedBacktest; diffs: IdentityDiff[] } | null
      }
  canUpdate: boolean
  newTrades: number
}) {
  const guide = (
    <InfoTip
      maxWidth="24rem"
      content={
        <>
          <p className="font-semibold text-ink">When does Save make a new row?</p>
          <p className="mt-1">
            A saved run is its <b>setup</b>. Change any one of these and it saves as a{' '}
            <b>new row</b>, so variants sit side by side to compare:
          </p>
          <p className="mt-1 text-ink-2">{SAVE_IDENTITY.map((f) => f.label).join(' · ')}</p>
          <p className="mt-2">
            <b>Not</b> part of the setup, so they <b>update</b> the same row instead:
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            <li>the <b>date range</b> — a longer or newer run appends its extra trades</li>
            <li>which <b>candle-exit patterns</b> / the +1R gate — refreshes the stored set</li>
          </ul>
          <p className="mt-2 text-ink-muted">Updating keeps every remark and pin.</p>
        </>
      }
    />
  )
  if (target.kind === 'update') {
    return (
      <p className="flex flex-wrap items-center gap-1.5 px-5 pb-2 text-[11px] text-ink-muted">
        <span className="text-up">↻ Same setup as a saved run</span>
        {canUpdate
          ? `— saving updates it${newTrades > 0 ? ` (+${newTrades} new trade${newTrades === 1 ? '' : 's'})` : ''}`
          : '— already saved, nothing new to add'}
        {guide}
      </p>
    )
  }
  const many = target.total > 1
  const who = many
    ? `${target.tickers} of ${target.total} tickers`
    : displayCode(target.code)
  return (
    <p className="flex flex-wrap items-center gap-1.5 px-5 pb-2 text-[11px] text-ink-muted">
      <span className="font-semibold text-brand">★ Saves as a new row</span>
      {target.closest == null ? (
        <span>— first saved run of this strategy for {who}</span>
      ) : (
        <span>
          — differs from your saved {displayCode(target.closest.row.code)} run in:{' '}
          {target.closest.diffs.map((d, i) => (
            <span key={d.label}>
              {i > 0 && ', '}
              <b className="text-ink-2">{d.label}</b> ({d.was} → {d.now})
            </span>
          ))}
        </span>
      )}
      {guide}
    </p>
  )
}
