import { TradeChip } from '../orders/TradeChip'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ScreenArt } from '../screener/ScreenArt'
import { pushToast } from '../../lib/toast'
import { Pager, usePager } from '../ui/Pager'
import { PageIcon } from '../ui/PageIcon'
import { SearchableSelect } from '../ui/SearchableSelect'
import {
  deleteScreenerPreset,
  checkScreenerSetups,
  getQuickScreens,
  getThemes,
  getScreenerPresets,
  runScreener,
  saveScreenerPreset,
  scanForceStrike,
  scanSetups,
} from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useSort } from '../../hooks/useSort'
import { ErrorNote } from '../ui/ErrorNote'
import { useTickerTags } from '../../hooks/useTickerTags'
import { displayCode } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import type {
  Account,
  QuickScreen,
  QuickScreenCatalog,
  ScreenerFilter,
  ScreenerPreset,
  ScreenerResult,
  ScreenerSetups,
  ScreenerSpec,
  ScreenerUniverse,
  ThemeTag,
} from '../../types'
import { SIG_BY_ID } from '../charts/ChartToolCards'
import { BOUNCE_UP_STACK } from '../strategies/Bounce'
import { FS_BASE, FS_CONTEXTS, StrategyChartModal, type ChartTarget } from '../strategies/ForceStrike'
import { SkeletonBar, SkeletonRows } from '../ui/Skeleton'
import { TickerTagGutter, TickerTags } from '../ui/TickerTags'
import { Th } from '../ui/Th'
import { Hint } from '../ui/Hint'
import { useConfirm } from '../ui/ConfirmDialog'
import { useLocalState } from '../../hooks/usePersistentState'
import { Collapse, ExpandIcon } from '../ui/Disclosure'
import { PatternScreener } from '../screener/PatternScreener'

// ---- field catalogs (validated against the SDK's StockField enum) ----------

// moomoo evaluates these over an N-day window (the "days" box appears)
const ACC_FIELDS = new Set(['CHANGE_RATE', 'AMPLITUDE', 'VOLUME', 'TURNOVER', 'TURNOVER_RATE'])

const SIMPLE_FIELDS: [string, string][] = [
  ['CUR_PRICE', 'Price'],
  ['CHANGE_RATE', 'Change % (N-day)'],
  ['CHANGE_RATE_BEGIN_YEAR', 'Change % (YTD)'],
  ['AMPLITUDE', 'Amplitude % (N-day)'],
  ['VOLUME', 'Volume (N-day)'],
  ['VOLUME_RATIO', 'Volume ratio'],
  ['TURNOVER', 'Turnover $ (N-day)'],
  ['TURNOVER_RATE', 'Turnover rate % (N-day)'],
  ['MARKET_VAL', 'Market cap $'],
  ['FLOAT_MARKET_VAL', 'Float market cap $'],
  ['PE_TTM', 'P/E (TTM)'],
  ['PE_ANNUAL', 'P/E (annual)'],
  ['PB_RATE', 'P/B'],
  ['PS_TTM', 'P/S (TTM)'],
  ['PCF_TTM', 'P/CF (TTM)'],
  ['CUR_PRICE_TO_HIGHEST52_WEEKS_RATIO', 'Price vs 52w high %'],
  ['CUR_PRICE_TO_LOWEST52_WEEKS_RATIO', 'Price vs 52w low %'],
  ['CHANGE_RATE_5MIN', 'Change % (5 min)'],
  ['FLOAT_SHARE', 'Float shares'],
  ['TOTAL_SHARE', 'Shares outstanding'],
]

const FINANCIAL_FIELDS: [string, string][] = [
  ['RETURN_ON_EQUITY_RATE', 'ROE %'],
  ['ROA_TTM', 'ROA (TTM) %'],
  ['ROIC', 'ROIC %'],
  ['NET_PROFIT', 'Net profit'],
  ['NET_PROFIX_GROWTH', 'Net profit growth %'],
  ['SUM_OF_BUSINESS', 'Revenue'],
  ['SUM_OF_BUSINESS_GROWTH', 'Revenue growth %'],
  ['EPS_GROWTH_RATE', 'EPS growth %'],
  ['BASIC_EPS', 'EPS (basic)'],
  ['GROSS_PROFIT_RATE', 'Gross margin %'],
  ['NET_PROFIT_RATE', 'Net margin %'],
  ['OPERATING_MARGIN_TTM', 'Operating margin %'],
  ['EBITDA', 'EBITDA'],
  ['DEBT_ASSET_RATE', 'Debt / assets %'],
  ['CURRENT_RATIO', 'Current ratio'],
  ['QUICK_RATIO', 'Quick ratio'],
  ['EBIT_MARGIN', 'EBIT margin %'],
  ['EBITDA_MARGIN', 'EBITDA margin %'],
  ['ROE_GROWTH_RATE', 'ROE growth %'],
  ['ROIC_GROWTH_RATE', 'ROIC growth %'],
  ['OPERATING_PROFIT_GROWTH_RATE', 'Operating profit growth %'],
  ['NOCF_GROWTH_RATE', 'Operating cash flow growth %'],
  ['OPERATING_CASH_FLOW_TTM', 'Operating cash flow (TTM)'],
  ['TOTAL_ASSETS_GROWTH_RATE', 'Total assets growth %'],
  ['DILUTED_EPS', 'EPS (diluted)'],
]

const INDICATOR_FIELDS: [string, string][] = [
  ['PRICE', 'Price'],
  ['MA5', 'MA5'],
  ['MA10', 'MA10'],
  ['MA20', 'MA20'],
  ['MA30', 'MA30'],
  ['MA60', 'MA60'],
  ['MA120', 'MA120'],
  ['MA250', 'MA250'],
  ['EMA5', 'EMA5'],
  ['EMA10', 'EMA10'],
  ['EMA20', 'EMA20'],
  ['EMA30', 'EMA30'],
  ['EMA60', 'EMA60'],
  ['EMA120', 'EMA120'],
  ['EMA250', 'EMA250'],
  ['RSI', 'RSI'],
  ['KDJ_K', 'KDJ K'],
  ['KDJ_D', 'KDJ D'],
  ['KDJ_J', 'KDJ J'],
  ['MACD', 'MACD'],
  ['MACD_DIFF', 'MACD DIFF'],
  ['MACD_DEA', 'MACD DEA'],
  ['BOLL_UPPER', 'BOLL upper'],
  ['BOLL_MIDDLER', 'BOLL middle'],
  ['BOLL_LOWER', 'BOLL lower'],
]

/** Applied after the moomoo scan (backend services/screener_plus.py): the
 *  dividend data comes from a market snapshot, fair value from ValueSource. */
const EXTRA_FIELDS: [string, string][] = [
  ['DIV_YIELD', 'Dividend yield %'],
  ['DIV_GROWTH', 'Dividend growth vs last FY %'],
  ['FAIR_DISCOUNT', 'vs fair value %'],
]

/** moomoo's own chart-pattern detectors (the Pattern family). */
const PATTERN_FIELDS: [string, string][] = [
  ['MA_ALIGNMENT_LONG', 'MA bullish alignment'],
  ['MA_ALIGNMENT_SHORT', 'MA bearish alignment'],
  ['EMA_ALIGNMENT_LONG', 'EMA bullish alignment'],
  ['EMA_ALIGNMENT_SHORT', 'EMA bearish alignment'],
  ['MACD_GOLD_CROSS_LOW', 'MACD golden cross (low)'],
  ['MACD_DEATH_CROSS_HIGH', 'MACD death cross (high)'],
  ['MACD_BOTTOM_DIVERGENCE', 'MACD bullish divergence'],
  ['MACD_TOP_DIVERGENCE', 'MACD bearish divergence'],
  ['KDJ_GOLD_CROSS_LOW', 'KDJ golden cross (low)'],
  ['KDJ_DEATH_CROSS_HIGH', 'KDJ death cross (high)'],
  ['KDJ_BOTTOM_DIVERGENCE', 'KDJ bullish divergence'],
  ['KDJ_TOP_DIVERGENCE', 'KDJ bearish divergence'],
  ['RSI_GOLD_CROSS_LOW', 'RSI golden cross (low)'],
  ['RSI_DEATH_CROSS_HIGH', 'RSI death cross (high)'],
  ['RSI_BOTTOM_DIVERGENCE', 'RSI bullish divergence'],
  ['RSI_TOP_DIVERGENCE', 'RSI bearish divergence'],
  ['BOLL_BREAK_UPPER', 'Breaks above upper Bollinger'],
  ['BOLL_BREAK_LOWER', 'Breaks below lower Bollinger'],
  ['BOLL_CROSS_MIDDLE_UP', 'Crosses above Bollinger middle'],
  ['BOLL_CROSS_MIDDLE_DOWN', 'Crosses below Bollinger middle'],
]

const RELATIONS: [string, string][] = [
  ['MORE', '>'],
  ['LESS', '<'],
  ['CROSS_UP', 'crosses above'],
  ['CROSS_DOWN', 'crosses below'],
]

const KTYPES: [string, string][] = [
  ['K_DAY', 'Daily'],
  ['K_WEEK', 'Weekly'],
  ['K_MON', 'Monthly'],
  ['K_60M', '60-min'],
]

const QUARTERS: [string, string][] = [
  ['ANNUAL', 'Annual'],
  ['MOST_RECENT_QUARTER', 'Latest quarter'],
  ['FIRST_QUARTER', 'Q1'],
  ['INTERIM', 'Interim'],
  ['THIRD_QUARTER', 'Q3'],
]

// Column labels for result values (keys arrive lowercased from the API)
const VALUE_LABELS: Record<string, string> = {
  ...Object.fromEntries(
    [...SIMPLE_FIELDS, ...FINANCIAL_FIELDS, ...INDICATOR_FIELDS, ...PATTERN_FIELDS].map(([k, label]) => [k.toLowerCase(), label]),
  ),
  div_yield: 'Div Yield',
  div_growth: 'Div Growth',
  div_ttm: 'Div (12m)',
  fair_value: 'Fair Value',
  fair_discount: 'vs Fair',
}
/** Result columns shown as a percent / as dollars. */
const PCT_COLS = new Set(['div_yield', 'div_growth', 'fair_discount'])
const USD_COLS = new Set(['fair_value', 'div_ttm'])
/** Trailing column order (anything else sorts ahead of these, A–Z). */
const LEAD_COLS = ['div_yield', 'div_growth', 'div_ttm', 'fair_discount', 'fair_value']

// ---- helpers ----------------------------------------------------------------

/** '5', '1.5k', '20m', '100b' -> number (screener needs raw values). */
function parseHuman(s: string): number | null {
  const m = s.trim().match(/^(-?[\d.]+)\s*([kmbt]?)$/i)
  if (!m) return null
  const n = Number(m[1])
  if (!Number.isFinite(n)) return null
  const mult = { '': 1, k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2].toLowerCase()] ?? 1
  return n * mult
}

const fmtValue = (v: number) =>
  Math.abs(v) >= 1e12
    ? `${(v / 1e12).toFixed(2)}T`
    : Math.abs(v) >= 1e9
      ? `${(v / 1e9).toFixed(2)}B`
      : Math.abs(v) >= 1e6
        ? `${(v / 1e6).toFixed(2)}M`
        : Math.abs(v) >= 1e4
          ? `${(v / 1e3).toFixed(1)}K`
          : v.toLocaleString(undefined, { maximumFractionDigits: 3 })

const LABEL: Record<string, string> = Object.fromEntries(
  [...SIMPLE_FIELDS, ...FINANCIAL_FIELDS, ...INDICATOR_FIELDS, ...PATTERN_FIELDS, ...EXTRA_FIELDS].map(([k, l]) => [k, l]),
)
const REL_TEXT: Record<string, string> = { MORE: '>', LESS: '<', CROSS_UP: '↗ crosses', CROSS_DOWN: '↘ crosses' }
const short = (v: number) => (Math.abs(v) >= 1e4 ? fmtValue(v) : String(v))
/** A condition as a short human phrase, e.g. "Market cap ≥ 2.00B". */
function describe(f: ScreenerFilter): string {
  if (f.family === 'pattern') return LABEL[f.field ?? ''] ?? String(f.field)
  if (f.family === 'indicator') {
    const rhs = (f.field2 ?? 'VALUE') === 'VALUE' ? String(f.value ?? '') : (LABEL[f.field2 ?? ''] ?? f.field2)
    return `${LABEL[f.field1 ?? ''] ?? f.field1} ${REL_TEXT[f.relation ?? 'MORE'] ?? f.relation} ${rhs}`
  }
  const raw = (LABEL[f.field ?? ''] ?? String(f.field)).replace(' (N-day)', f.days && f.days > 1 ? ` (${f.days}d)` : ' (1d)')
  // Units move from the label onto the numbers: "Market cap ≥ $2.00B", "Change (1d) ≥ 4%".
  const pct = raw.includes('%')
  const usd = raw.includes('$')
  const name = raw.replace(/ ?[%$]/g, '')
  const v = (n: number) => `${usd ? '$' : ''}${short(n)}${pct ? '%' : ''}`
  if (f.min != null && f.max != null) return `${name} ${v(f.min)} – ${v(f.max)}`
  if (f.min != null) return `${name} ≥ ${v(f.min)}`
  if (f.max != null) return `${name} ≤ ${v(f.max)}`
  return name
}

/** Quick Screen category colours (the card art + chips). */
const CAT_COLOR: Record<string, string> = {
  momentum: '#fab219',
  trend: '#4f9cf0',
  pullback: '#c084d8',
  quality: '#22c55e',
  growth: '#22d3ee',
  dividend: '#f0739b',
}

/** OTC ADRs / foreign ordinaries (5-letter …Y / …F, e.g. FPRUY) — moomoo's US
 *  market includes them; hidden by default (same rule as the Mentor decoder). */
const isOtc = (code: string) => /^[A-Z]{4}[YF]$/.test(code.split('.').pop() ?? '')

/** The columns every result carries (the backend always adds them). */
const BASE_COLS = ['cur_price', 'change_rate', 'market_val'] as const

const DEFAULT_FILTERS: ScreenerFilter[] = [
  { family: 'simple', field: 'CUR_PRICE', min: 5, max: null },
  { family: 'simple', field: 'MARKET_VAL', min: 1e9, max: null },
]

let nextId = 1
type FilterRow = ScreenerFilter & { id: number }
const withIds = (fs: ScreenerFilter[]): FilterRow[] => fs.map((f) => ({ ...f, id: nextId++ }))

// ---- small inputs ------------------------------------------------------------

/** 2000000000 -> '2b', 1500 -> '1.5k': how a big number is typed, so a saved
 *  market cap reads back the way you'd enter it. */
function humanIn(v: number): string {
  const a = Math.abs(v)
  for (const [n, u] of [[1e12, 't'], [1e9, 'b'], [1e6, 'm'], [1e4, 'k']] as [number, string][]) {
    if (a >= n) return `${+(v / n).toFixed(2)}${u}`
  }
  return String(v)
}

function NumInput({
  value,
  onChange,
  placeholder,
  bare = false,
}: {
  value: number | null | undefined
  onChange: (v: number | null) => void
  placeholder: string
  /** borderless, for inside a range pill */
  bare?: boolean
}) {
  const [text, setText] = useState(value != null ? humanIn(value) : '')
  useEffect(() => {
    setText(value != null ? humanIn(value) : '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <input
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value)
        const t = e.target.value.trim()
        onChange(t === '' ? null : parseHuman(t))
      }}
      // Phone: share the width of the min/max row (see the `sm:contents`
      // wrapper in FilterRowEditor). Desk: the fixed 6rem box as before.
      inputMode="decimal"
      className={
        bare
          ? 'w-full min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm tabular-nums text-ink placeholder:text-ink-muted focus:outline-none sm:w-20 sm:flex-none sm:py-1'
          : 'w-full min-w-0 flex-1 rounded-lg border border-hairline bg-page px-2 py-1.5 text-sm tabular-nums placeholder:text-ink-muted focus:border-edge focus:outline-none sm:w-24 sm:flex-none sm:py-1'
      }
    />
  )
}

function Select({
  value,
  onChange,
  options,
  wide = false,
  width,
}: {
  value: string
  onChange: (v: string) => void
  options: [string, string][]
  wide?: boolean
  /** Override the width classes — for the few selects that must stay compact
   *  on a phone (the market picker sits inline beside Run screen). */
  width?: string
}) {
  // A 144px select and a 192px select and two 96px inputs do not share a 360px
  // line, so on a phone they each take their own; at `sm` the fixed widths come
  // back and the condition is one flowing row again.
  const w = width ?? (wide ? 'w-full sm:w-48' : 'w-full sm:w-36')
  return (
    <SearchableSelect
      value={value}
      onChange={onChange}
      searchable={false}
      options={options.map(([v, label]) => ({ value: v, label }))}
      buttonClassName={`${w} rounded-lg border border-hairline bg-page px-2 py-1.5 text-sm sm:py-1`}
      menuWidth={wide ? 'min-w-full sm:w-48' : 'min-w-full sm:w-36'}
    />
  )
}

// ---- Force Strike quick-build guide (shown when arriving from Strategies) -----

function FsScreenGuide({
  onLoadBase,
  onAddContext,
  onRun,
}: {
  onLoadBase: () => void
  onAddContext: (key: string) => void
  onRun: () => void
}) {
  const [ctxKey, setCtxKey] = useState<keyof typeof FS_CONTEXTS>('t20')
  return (
    <div className="space-y-2 rounded-xl border border-warn/30 bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-warn/40 px-2 py-0.5 text-[11px] font-semibold uppercase text-warn">
          Force Strike
        </span>
        <span className="text-sm font-semibold text-ink-2">Build the Screen Step by Step</span>
      </div>
      <Hint>
        The full base → context → formation funnel lives on the Strategies page. Here you can
        load its filters into the builder below and tweak them by hand before running.
      </Hint>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onLoadBase}
          className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-sm font-semibold text-ink-2 hover:text-ink"
        >
          1 · Load base swing filters
        </button>
        <span className="text-xs text-ink-muted">then</span>
        <Select
          value={ctxKey}
          onChange={(v) => setCtxKey(v as keyof typeof FS_CONTEXTS)}
          options={Object.entries(FS_CONTEXTS).map(([k, c]) => [k, c.label])}
          wide
        />
        <button
          type="button"
          onClick={() => onAddContext(ctxKey)}
          className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-sm font-semibold text-ink-2 hover:text-ink"
        >
          2 · Add context filters
        </button>
        <button
          type="button"
          onClick={onRun}
          className="cursor-pointer rounded-lg bg-brand px-4 py-1.5 text-sm font-bold text-on-brand hover:opacity-90"
        >
          3 · Run screen
        </button>
      </div>
    </div>
  )
}

// ---- filter row ---------------------------------------------------------------

/** Each condition family's colour and glyph (the rule card's badge). */
const FAMILY: Record<ScreenerFilter['family'], { label: string; color: string; icon: string }> = {
  simple: { label: 'Price / Volume', color: '#4f9cf0', icon: 'M4 19V9M10 19V5M16 19v-7M22 19H2' },
  accumulate: { label: 'Price / Volume', color: '#4f9cf0', icon: 'M4 19V9M10 19V5M16 19v-7M22 19H2' },
  financial: { label: 'Financials', color: '#22c55e', icon: 'M4 4h12l4 4v12H4zM8 12h8M8 16h5M8 8h4' },
  indicator: { label: 'Indicator', color: '#a78bfa', icon: 'M2 14c3 0 3-8 6-8s3 12 6 12 3-8 6-8 2 2 2 2' },
  pattern: { label: 'Chart Signal', color: '#fab219', icon: 'M6 4v4M6 16v4M6 8h0M12 2v6M12 18v4M18 6v3M18 17v3M4 8h4v8H4zM10 8h4v10h-4zM16 9h4v8h-4z' },
  extra: { label: 'Dividend / Value', color: '#f0739b', icon: 'M19 5L5 19M7 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z' },
}

function FamilyBadge({ family, size = 'md' }: { family: ScreenerFilter['family']; size?: 'sm' | 'md' }) {
  const f = FAMILY[family]
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-lg ${size === 'sm' ? 'h-5 w-5' : 'h-8 w-8'}`}
      style={{ color: f.color, background: `color-mix(in srgb, ${f.color} 16%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${f.color} 30%, transparent)` }}
    >
      <svg viewBox="0 0 24 24" className={size === 'sm' ? 'h-3 w-3' : 'h-4 w-4'} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d={f.icon} />
      </svg>
    </span>
  )
}

/** "from [min] – [max]" as one joined pill, with the unit on the end. */
function RangePill({ f, update }: { f: FilterRow; update: (patch: Partial<ScreenerFilter>) => void }) {
  const raw = LABEL[f.field ?? ''] ?? ''
  const unit = raw.includes('%') ? '%' : raw.includes('$') ? '$' : ''
  return (
    <div className="flex w-full items-center rounded-lg border border-hairline bg-page transition focus-within:border-brand/60 focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-brand)_18%,transparent)] sm:w-auto">
      <NumInput key={`${f.family}-min`} value={f.min} onChange={(min) => update({ min })} placeholder="Min" bare />
      <span className="px-0.5 text-xs text-ink-muted">–</span>
      <NumInput key={`${f.family}-max`} value={f.max} onChange={(max) => update({ max })} placeholder="Max" bare />
      {unit && <span className="border-l border-hairline px-2 text-[11px] font-semibold text-ink-muted">{unit}</span>}
    </div>
  )
}

function FilterRowEditor({
  f,
  update,
  remove,
}: {
  f: FilterRow
  update: (patch: Partial<ScreenerFilter>) => void
  remove: () => void
}) {
  return (
    /* Phone: a stacked card -- family, then field, then the min/max pair on one
       line -- with the remove button pinned to the corner instead of floating
       at the end of whichever row it happened to land on. `pr-10` reserves its
       space so a full-width select cannot run underneath it. At `sm` the whole
       thing collapses back to the single flowing row. */
    <div
      className="ui-rise group relative flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-page/40 py-2 pl-2.5 pr-10 transition hover:border-edge sm:pr-3"
      style={{ boxShadow: `inset 3px 0 0 color-mix(in srgb, ${FAMILY[f.family].color} 70%, transparent)` }}
    >
      <FamilyBadge family={f.family} />
      <Select
        value={f.family}
        onChange={(family) =>
          update(
            family === 'indicator'
              ? { family: family as ScreenerFilter['family'], field1: 'PRICE', field2: 'MA20', relation: 'CROSS_UP', ktype: 'K_DAY', value: null, field: null, min: null, max: null }
              : family === 'pattern'
                ? { family: 'pattern', field: 'MA_ALIGNMENT_LONG', ktype: 'K_DAY', min: null, max: null, field1: null, field2: null, relation: null, value: null, quarter: null }
                : {
                  family: family as ScreenerFilter['family'],
                  field: family === 'financial' ? 'RETURN_ON_EQUITY_RATE' : family === 'extra' ? 'DIV_YIELD' : 'CUR_PRICE',
                  quarter: family === 'financial' ? 'ANNUAL' : null,
                  field1: null, field2: null, relation: null, value: null,
                },
          )
        }
        options={[
          ['simple', 'Price / Volume'],
          ['financial', 'Financials'],
          ['indicator', 'Indicator'],
          ['pattern', 'Chart Signal'],
          ['extra', 'Dividend / Value'],
        ]}
      />

      {f.family === 'pattern' && (
        <>
          <Select value={f.field ?? 'MA_ALIGNMENT_LONG'} onChange={(field) => update({ field })} options={PATTERN_FIELDS} wide />
          <div className="flex w-full items-center gap-2 sm:contents">
            <span className="text-xs text-ink-muted">on</span>
            <Select value={f.ktype ?? 'K_DAY'} onChange={(ktype) => update({ ktype })} options={KTYPES} width="flex-1 sm:w-36 sm:flex-none" />
          </div>
        </>
      )}

      {f.family !== 'indicator' && f.family !== 'pattern' && (
        <>
          <Select
            value={f.field ?? ''}
            onChange={(field) => update({ field })}
            options={f.family === 'financial' ? FINANCIAL_FIELDS : f.family === 'extra' ? EXTRA_FIELDS : SIMPLE_FIELDS}
            wide
          />
          {/* `sm:contents` dissolves this wrapper at `sm`, so the desk layout is
              byte-for-byte the flowing row it always was, while the phone gets
              "from [min] to [max]" as one tidy line instead of four. */}
          <RangePill f={f} update={update} />
          {f.family === 'simple' && ACC_FIELDS.has(f.field ?? '') && (
            <div className="flex w-full items-center gap-2 sm:contents">
              <span className="text-xs text-ink-muted">over</span>
              <NumInput
                key={`${f.field}-days`}
                value={f.days ?? 1}
                onChange={(days) => update({ days: days != null ? Math.max(1, Math.round(days)) : 1 })}
                placeholder="Days"
              />
              <span className="text-xs text-ink-muted">day(s)</span>
            </div>
          )}
          {f.family === 'financial' && (
            <Select
              value={f.quarter ?? 'ANNUAL'}
              onChange={(quarter) => update({ quarter })}
              options={QUARTERS}
            />
          )}
        </>
      )}

      {f.family === 'indicator' && (
        <>
          <Select
            value={f.field1 ?? 'PRICE'}
            onChange={(field1) => update({ field1 })}
            options={INDICATOR_FIELDS}
          />
          <Select
            value={f.relation ?? 'MORE'}
            onChange={(relation) => update({ relation })}
            options={RELATIONS}
          />
          <Select
            value={f.field2 ?? 'VALUE'}
            onChange={(field2) => update({ field2 })}
            options={[['VALUE', 'Value…'], ...INDICATOR_FIELDS]}
          />
          {(f.field2 ?? 'VALUE') === 'VALUE' && (
            <NumInput value={f.value} onChange={(value) => update({ value })} placeholder="Value" />
          )}
          <div className="flex w-full items-center gap-2 sm:contents">
            <span className="text-xs text-ink-muted">on</span>
            <Select
              value={f.ktype ?? 'K_DAY'}
              onChange={(ktype) => update({ ktype })}
              options={KTYPES}
              width="flex-1 sm:w-36 sm:flex-none"
            />
          </div>
        </>
      )}

      <button
        type="button"
        onClick={remove}
        title="Remove condition"
        aria-label="Remove condition"
        className="absolute right-1.5 top-1.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition hover:bg-down/10 hover:text-down active:text-down sm:static sm:ml-auto sm:opacity-40 sm:group-hover:opacity-100"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  )
}

// ---- Quick Screens gallery ---------------------------------------------------

const LAST_KEY = 'screener.quickLast'
function readLast(): Record<string, { n: number; at: string }> {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) || '{}') ?? {}
  } catch {
    return {}
  }
}

function QuickScreens({
  catalog,
  activeId,
  running,
  last,
  onRun,
}: {
  catalog: QuickScreenCatalog | null
  activeId: string | null
  running: boolean
  last: Record<string, { n: number; at: string }>
  onRun: (q: QuickScreen) => void
}) {
  const [cat, setCat] = useState('all')
  const strip = useRef<HTMLDivElement | null>(null)
  const nudge = (dir: number) => strip.current?.scrollBy({ left: dir * strip.current.clientWidth * 0.8, behavior: 'smooth' })
  if (!catalog) {
    return (
      <div className="flex gap-2 overflow-hidden">
        {[0, 1, 2, 3, 4].map((i) => (
          <SkeletonBar key={i} className="h-[68px] w-52 shrink-0 rounded-xl" />
        ))}
      </div>
    )
  }
  const shown = catalog.screens.filter((q) => cat === 'all' || q.category === cat)
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="text-sm font-semibold text-ink">Quick Screens</h3>
        <div className="flex flex-wrap gap-1 rounded-full border border-hairline bg-surface/60 p-0.5">
          {[{ id: 'all', label: 'All' }, ...catalog.categories].map((c) => {
            const on = cat === c.id
            const color = CAT_COLOR[c.id]
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setCat(c.id)}
                aria-pressed={on}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold transition ${
                  on ? 'bg-edge text-ink shadow-sm' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                {color && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />}
                {c.label}
              </button>
            )
          })}
        </div>
        <div className="ml-auto hidden gap-1 sm:flex">
          {[-1, 1].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => nudge(d)}
              aria-label={d < 0 ? 'Scroll left' : 'Scroll right'}
              className="grid h-7 w-7 cursor-pointer place-items-center rounded-full border border-hairline text-ink-muted hover:border-edge hover:text-ink"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                <path d={d < 0 ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
              </svg>
            </button>
          ))}
        </div>
      </div>
      <div ref={strip} className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1.5 [scrollbar-width:thin]">
        {shown.map((q, i) => {
          const color = CAT_COLOR[q.category] ?? '#4f9cf0'
          const active = q.id === activeId
          const prev = last[q.id]
          const busy = running && active
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => onRun(q)}
              disabled={busy}
              aria-pressed={active}
              title={`${q.blurb}

How to use: ${q.how}`}
              className={`ui-rise ui-lift group relative flex w-56 shrink-0 cursor-pointer snap-start items-center gap-3 overflow-hidden rounded-2xl border p-2 pr-3 text-left transition ${
                active ? '' : 'border-hairline bg-surface/80 hover:border-edge'
              }`}
              style={{
                animationDelay: `${Math.min(i, 10) * 25}ms`,
                ...(active
                  ? {
                      borderColor: `color-mix(in srgb, ${color} 70%, transparent)`,
                      background: `radial-gradient(120% 120% at 0% 0%, color-mix(in srgb, ${color} 26%, transparent), transparent 60%), var(--color-surface)`,
                      boxShadow: `0 10px 34px -14px ${color}`,
                    }
                  : {}),
              }}
            >
              <span
                className="relative h-14 w-16 shrink-0 overflow-hidden rounded-xl text-ink transition-transform duration-300 group-hover:scale-105"
                style={{ background: `color-mix(in srgb, ${color} ${active ? 26 : 14}%, transparent)` }}
              >
                <ScreenArt art={q.art} color={color} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-semibold text-ink">{q.name}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[10.5px]">
                  {busy ? (
                    <span className="font-semibold" style={{ color }}>
                      Scanning…
                    </span>
                  ) : prev ? (
                    <span className="tabular-nums text-ink-muted" title={`Last run ${new Date(prev.at).toLocaleString()}`}>
                      <span className="font-semibold text-ink-2">{prev.n}</span> found
                    </span>
                  ) : (
                    <span className="font-semibold" style={{ color }}>
                      Run Scan ›
                    </span>
                  )}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

/** Thirty Turn / Bounce chips for a result row (strategy colours from the chart's Signals). */
function SetupChips({ hits, onOpen }: { hits: ScreenerSetups['hits']; onOpen: () => void }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {hits.map((h) => {
        const meta = SIG_BY_ID[h.strategy]
        const color = meta?.color ?? '#4f9cf0'
        return (
          <button
            key={h.strategy + h.date}
            type="button"
            onClick={onOpen}
            title={`${meta?.label ?? h.strategy} ${h.direction} · ${h.detail} · ${h.date}${h.entry != null ? ` · entry ${h.entry.toFixed(2)}` : ''}${h.stop != null ? ` · stop ${h.stop.toFixed(2)}` : ''}${h.valid ? '' : ' · context not met'}`}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border px-1.5 py-px text-[10.5px] font-bold"
            style={{ color, borderColor: `color-mix(in srgb, ${color} 50%, transparent)`, backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)` }}
          >
            {meta?.short ?? h.strategy}
            <span className="font-semibold">{h.direction === 'LONG' ? '▲' : '▼'}</span>
            {h.valid && <span title="Context met">★</span>}
          </button>
        )
      })}
    </span>
  )
}

// ---- page ---------------------------------------------------------------------

type ResultFlat = { code: string; name: string } & Record<string, string | number>

export function ScreenerPage({
  account,
  strategyId,
  themeCode,
  patternCode,
}: {
  account: Account
  strategyId?: string
  /** Opened from a theme page: screen that theme's members. */
  themeCode?: string
  /** '#/screener/patterns/{code}': open the Chart Patterns mode on that card */
  patternCode?: string
}) {
  const confirm = useConfirm()
  const { tagsFor } = useTickerTags()
  const [market, setMarket] = useState<ScreenerSpec['market']>('US')
  const [universe, setUniverse] = useState<ScreenerUniverse>(themeCode ? `theme:${themeCode}` : 'market')
  // Themes for the universe picker (moomoo's concept plates, A–Z).
  const [themes, setThemes] = useState<ThemeTag[]>([])
  // Thirty Turn / Bounce setups among the results (saved candles only).
  const [setups, setSetups] = useState<ScreenerSetups | null>(null)
  const [checking, setChecking] = useState(false)
  const [setupsOnly, setSetupsOnly] = useState(false)
  const [filters, setFilters] = useState<FilterRow[]>(() =>
    withIds(
      strategyId === 'bullish_force_strike' || strategyId === 'bounce_basic'
        ? FS_BASE // Basic takes bounces in any trend — no stack proxy
        : strategyId === 'bounce'
          ? [...FS_BASE, ...BOUNCE_UP_STACK]
          : DEFAULT_FILTERS,
    ),
  )
  const [sortField, setSortField] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC')
  const [result, setResult] = useState<ScreenerResult | null>(null)
  const [running, setRunning] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [presets, setPresets] = useState<ScreenerPreset[] | null>(null)
  const [presetName, setPresetName] = useState('')
  const [catalog, setCatalog] = useState<QuickScreenCatalog | null>(null)
  const [active, setActive] = useState<QuickScreen | null>(null)
  const [last, setLast] = useState(readLast)
  // A strategy hand-off opens straight into the builder; otherwise the gallery
  // leads and the builder stays folded until wanted.
  const [builderOpen, setBuilderOpen] = useState(!!strategyId)
  // Preferences → Screener sets the default; the toggle here is per visit.
  const [hideOtcPref] = useLocalState<boolean>('screener.hideOtc', true)
  const [hideOtc, setHideOtc] = useState(hideOtcPref)
  // Filter Screen (moomoo's whole-market query) or Chart Patterns (saved bars)
  const [modePref, setMode] = useLocalState<'filters' | 'patterns'>('screener.mode', 'filters')
  const mode = patternCode ? 'patterns' : strategyId || themeCode ? 'filters' : modePref
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const canWrite = useCanWrite()
  // Chart modal: opens on plain candles immediately, then (for the Force Strike
  // strategy) detects the formation and annotates the pattern the screen was
  // built around — force bottom / SMA test, mother-coil / strike / EXE bars.
  const [chart, setChart] = useState<ChartTarget | null>(null)
  const [chartingCode, setChartingCode] = useState<string | null>(null)
  const isFs = strategyId === 'bullish_force_strike'
  // Detect on the timeframe the indicator conditions run on (K_WEEK → weekly).
  const chartTf: 'DAY' | 'WEEK' = filters.some(
    (f) => (f.family === 'indicator' || f.family === 'pattern') && f.ktype === 'K_WEEK',
  )
    ? 'WEEK'
    : 'DAY'

  const openChart = async (code: string) => {
    setChart({ code, timeframe: chartTf }) // show candles now; annotate once detected
    if (!isFs) return
    setChartingCode(code)
    try {
      const [matches, setups] = await Promise.all([
        scanForceStrike([code], chartTf).catch(() => []),
        scanSetups([code], chartTf).catch(() => []),
      ])
      const match = matches[0]
      const setup = setups[0]
      if (match || setup) {
        // Only apply if the user hasn't since opened a different stock.
        setChart((cur) =>
          cur && cur.code === code ? { code, timeframe: chartTf, match, setup } : cur,
        )
      }
    } finally {
      setChartingCode((c) => (c === code ? null : c))
    }
  }

  const loadPresets = () => {
    getScreenerPresets().then(setPresets).catch(() => setPresets([]))
  }
  useEffect(loadPresets, [])
  useEffect(() => {
    getThemes().then(setThemes).catch(() => setThemes([]))
  }, [])
  useEffect(() => {
    getQuickScreens()
      .then(setCatalog)
      .catch(() => setCatalog({ categories: [], screens: [] }))
  }, [])

  const PAGE = 100
  const specOf = (fs: ScreenerFilter[], sf: string | null, sd: 'ASC' | 'DESC', begin = 0): ScreenerSpec => ({
    market,
    filters: fs,
    num: PAGE,
    begin,
    sort_field: sf,
    sort_dir: sd,
    universe,
  })
  const spec = (begin = 0) => specOf(filters.map(({ id: _id, ...f }) => f), sortField, sortDir, begin)

  const runSpec = async (sp: ScreenerSpec, quick: QuickScreen | null) => {
    setRunning(true)
    setError(null)
    setSetups(null)
    setSetupsOnly(false)
    try {
      const r = await runScreener(sp)
      setResult(r)
      if (quick) {
        const next = { ...readLast(), [quick.id]: { n: r.all_count, at: new Date().toISOString() } }
        try {
          localStorage.setItem(LAST_KEY, JSON.stringify(next))
        } catch {
          /* private mode */
        }
        setLast(next)
      }
      // Bring the results into view (the gallery can be a screen tall).
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setResult(null)
    } finally {
      setRunning(false)
    }
  }
  const run = () => runSpec(spec(), null)

  const runQuick = (q: QuickScreen) => {
    setActive(q)
    setMarket('US')
    setFilters(withIds(q.filters))
    setSortField(q.sort_field)
    setSortDir(q.sort_dir)
    setUniverse(q.universe ?? 'market')
    void runSpec(
      { market: 'US', filters: q.filters, num: PAGE, begin: 0, sort_field: q.sort_field, sort_dir: q.sort_dir, universe: q.universe ?? 'market' },
      q,
    )
  }

  const loadMore = async () => {
    if (!result) return
    setLoadingMore(true)
    try {
      const r = await runScreener(spec(result.rows.length))
      setResult({ ...r, rows: [...result.rows, ...r.rows.filter((x) => !result.rows.some((y) => y.code === x.code))] })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingMore(false)
    }
  }

  const save = async () => {
    const name = presetName.trim()
    if (!name) return
    try {
      await saveScreenerPreset(name, spec())
      setPresetName('')
      loadPresets()
      pushToast(`Saved "${name}"`, { tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const loadPreset = (p: ScreenerPreset) => {
    setActive(null)
    setMarket(p.spec.market)
    setFilters(withIds(p.spec.filters))
    setSortField(p.spec.sort_field ?? null)
    setSortDir(p.spec.sort_dir ?? 'DESC')
    setUniverse(p.spec.universe ?? 'market')
    setResult(null)
    setSetups(null)
    setBuilderOpen(true)
  }

  // Rows shown: OTC tickers hidden unless asked for.
  const setupBy = useMemo(() => {
    const m = new Map<string, ScreenerSetups['hits']>()
    for (const h of setups?.hits ?? []) m.set(h.code, [...(m.get(h.code) ?? []), h])
    return m
  }, [setups])
  const otcRows = useMemo(() => (result?.rows ?? []).filter((r) => !hideOtc || !isOtc(r.code)), [result, hideOtc])
  const rows = useMemo(() => (setupsOnly ? otcRows.filter((r) => setupBy.has(r.code)) : otcRows), [otcRows, setupsOnly, setupBy])
  const otcHidden = (result?.rows.length ?? 0) - otcRows.length
  const checkSetups = async () => {
    setChecking(true)
    try {
      const r = await checkScreenerSetups(otcRows.slice(0, 300).map((x) => x.code))
      setSetups(r)
      const n = new Set(r.hits.map((h) => h.code)).size
      pushToast(n ? `${n} setup${n === 1 ? '' : 's'} printing now` : 'No Thirty Turn or Bounce setups right now', { tone: n ? 'success' : 'info' })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setChecking(false)
    }
  }
  // The condition columns (beyond the three base ones every row carries).
  const valueKeys = [...new Set(rows.flatMap((r) => Object.keys(r.values)))]
    .filter((k) => !(BASE_COLS as readonly string[]).includes(k))
    // The screen's own condition columns first, then dividends, then fair value.
    .sort((a, b) => (LEAD_COLS.indexOf(a) - LEAD_COLS.indexOf(b)) || a.localeCompare(b))
  const flat: ResultFlat[] | null = result ? rows.map((r) => ({ code: r.code, name: r.name ?? '', ...r.values })) : null
  // No client sort by default: moomoo already sorted by the screen's sort field.
  const sort = useSort<ResultFlat>(flat, null, 'desc')
  const view = sort.sorted ?? []
  const pg = usePager(view, 'screener', `${String(sort.key)}|${sort.dir}|${rows.length}|${rows[0]?.code}`)

  const copyTickers = () => {
    const text = view.map((r) => displayCode(r.code)).join(', ')
    navigator.clipboard?.writeText(text).then(
      () => pushToast(`Copied ${view.length} tickers`, { tone: 'success' }),
      () => pushToast('Copy failed', { tone: 'error' }),
    )
  }
  const exportCsv = () => {
    const cols = ['code', 'name', ...BASE_COLS, ...valueKeys]
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const csv = [cols.join(','), ...view.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = `screen-${active?.id ?? 'custom'}-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  // Sort-by choices: the fields in the conditions plus the base columns.
  const sortOptions: [string, string][] = [
    ['', 'Default order'],
    ['MARKET_VAL', 'Market cap'],
    ['CUR_PRICE', 'Price'],
    ['CHANGE_RATE', 'Change % today'],
    ...[...new Set(filters.filter((f) => f.family !== 'indicator' && f.family !== 'pattern' && f.field).map((f) => f.field as string))]
      .filter((k) => !['MARKET_VAL', 'CUR_PRICE', 'CHANGE_RATE'].includes(k))
      .map((k) => [k, LABEL[k] ?? k] as [string, string]),
  ]

  const changeCell = (v: unknown) =>
    typeof v === 'number' ? (
      <span
        className={`inline-block rounded-md px-1.5 py-0.5 font-semibold ${v > 0 ? 'bg-up/12 text-up' : v < 0 ? 'bg-down/12 text-down' : 'text-ink-2'}`}
      >
        {v > 0 ? '+' : ''}
        {v.toFixed(2)}%
      </span>
    ) : (
      '—'
    )
  const num = (v: unknown, money = false) => (typeof v === 'number' ? `${money ? '$' : ''}${fmtValue(v)}` : '—')
  const valCell = (k: string, v: unknown) => {
    if (typeof v !== 'number') return '—'
    if (k === 'fair_discount')
      return (
        <span className={v <= -10 ? 'font-semibold text-up' : v >= 10 ? 'text-down' : 'text-ink-2'} title="Price vs ValueSource fair value (negative = below it)">
          {v > 0 ? '+' : ''}
          {v.toFixed(1)}%
        </span>
      )
    if (k === 'div_growth') return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`
    if (PCT_COLS.has(k)) return `${v.toFixed(2)}%`
    if (USD_COLS.has(k)) return `$${v.toFixed(2)}`
    return fmtValue(v)
  }

  const accent = active ? CAT_COLOR[active.category] ?? '#4f9cf0' : null
  const tint = (pct: number) => (accent ? `color-mix(in srgb, ${accent} ${pct}%, var(--color-surface))` : undefined)

  return (
    <div className="space-y-4">
      <ScreenerHero mode={mode} onMode={setMode} locked={!!(strategyId || themeCode)} />

      {mode === 'patterns' ? (
        <PatternScreener account={account} screenCodes={otcRows.map((r) => r.code)} focusCode={patternCode} />
      ) : (
      <>

      {strategyId === 'bullish_force_strike' && (
        <FsScreenGuide
          onLoadBase={() => setFilters(withIds(FS_BASE))}
          onAddContext={(key) => setFilters((fs) => [...fs, ...withIds(FS_CONTEXTS[key].filters)])}
          onRun={run}
        />
      )}

      {!strategyId && <QuickScreens catalog={catalog} activeId={active?.id ?? null} running={running} last={last} onRun={runQuick} />}

      {/* Build Your Own — folded to a one-line summary until opened */}
      <section
        className="relative overflow-hidden rounded-2xl border border-hairline bg-surface"
        style={accent ? { borderColor: `color-mix(in srgb, ${accent} 35%, transparent)` } : undefined}
      >
        {accent && <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-20" style={{ background: `linear-gradient(180deg, ${tint(12)}, transparent)` }} />}
        <div className="relative flex flex-wrap items-center gap-2.5 px-3 py-3 sm:px-5">
          <button
            type="button"
            onClick={() => setBuilderOpen((v) => !v)}
            aria-expanded={builderOpen}
            className="group inline-flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-ink"
          >
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand/15 text-brand ring-1 ring-brand/30">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
                <circle cx="16" cy="6" r="2" />
                <circle cx="10" cy="12" r="2" />
                <circle cx="18" cy="18" r="2" />
              </svg>
            </span>
            <span className="text-left leading-tight">
              <span className="block">{active ? active.name : 'Filter Builder'}</span>
              <span className="block text-[11px] font-normal text-ink-muted">
                {filters.length} condition{filters.length === 1 ? '' : 's'} · all must match
              </span>
            </span>
            <ExpandIcon open={builderOpen} size="sm" className="ml-1" />
          </button>
          {!builderOpen && (
            <div className="order-last flex min-w-0 basis-full flex-wrap gap-1.5 sm:order-none sm:basis-0 sm:flex-1">
              {filters.map((f) => (
                <span
                  key={f.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-page/70 py-0.5 pl-1 pr-2.5 text-[11px] font-medium text-ink-2"
                >
                  <FamilyBadge family={f.family} size="sm" />
                  {describe(f)}
                </span>
              ))}
            </div>
          )}
          <div className="ml-auto flex items-center gap-2">
            {!builderOpen && (
              <button type="button" onClick={() => setBuilderOpen(true)} className="cursor-pointer text-xs font-semibold text-ink-2 hover:text-ink">
                Edit
              </button>
            )}
            <button
              type="button"
              onClick={run}
              disabled={running || filters.length === 0}
              className="scr-sheen relative cursor-pointer overflow-hidden rounded-xl bg-gradient-to-r from-brand to-[color-mix(in_srgb,var(--color-brand)_60%,#8b5cf6)] px-5 py-2 text-sm font-bold text-on-brand shadow-[0_8px_24px_-10px_var(--color-brand)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {running ? 'Screening…' : 'Run Screen'}
            </button>
          </div>
        </div>

        <Collapse open={builderOpen}>
          <div className="relative space-y-3 border-t border-hairline px-3 py-3 sm:px-5 sm:py-4">
            {/* My Screens — saved presets */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round">
                  <path d="M6 3h12v18l-6-4-6 4z" />
                </svg>
                My Screens
              </span>
              {(presets ?? []).length === 0 && <span className="text-xs text-ink-muted">none saved yet</span>}
              {(presets ?? []).map((p) => (
                <span key={p.id} className="inline-flex items-center gap-1 rounded-full border border-hairline bg-page pl-3 pr-1 text-xs">
                  <button type="button" onClick={() => loadPreset(p)} title="Load this screen" className="cursor-pointer py-1 font-medium text-ink-2 hover:text-ink">
                    {p.name}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await confirm({
                        title: 'Delete this screen?',
                        message: `“${p.name}” will be permanently removed. This cannot be undone.`,
                        confirmLabel: 'Delete',
                        cancelLabel: 'Keep',
                        tone: 'danger',
                      })
                      if (ok) deleteScreenerPreset(p.id).then(loadPresets)
                    }}
                    title="Delete"
                    className="cursor-pointer rounded-full px-1.5 py-1 text-ink-muted hover:text-down"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-end gap-x-4 gap-y-2 rounded-xl border border-hairline bg-page/50 px-3 py-2.5">
              <Field label="Market">
              <Select
                value={market}
                onChange={(m) => setMarket(m as ScreenerSpec['market'])}
                options={[
                  ['US', 'US'],
                  ['SG', 'Singapore'],
                ]}
                width="w-28"
              />
              </Field>
              {market === 'US' && (
                <Field label="Universe">
                <SearchableSelect
                  value={universe}
                  onChange={(u) => setUniverse(u as ScreenerUniverse)}
                  options={[
                    { value: 'market', label: 'Whole market' },
                    { value: 'fair_value', label: 'S&P 500 fair-value list' },
                    ...themes.map((t) => ({
                      value: `theme:${t.code}`,
                      label: `${t.kind === 'basket' ? 'Basket' : 'Theme'} · ${t.name}${t.size != null ? ` (${t.size})` : ''}`,
                    })),
                  ]}
                  buttonClassName="w-60 rounded-lg border border-hairline bg-page px-2 py-1.5 text-sm sm:py-1"
                  menuWidth="w-72"
                />
                </Field>
              )}
              <Field label="Sort By">
              <Select value={sortField ?? ''} onChange={(v) => setSortField(v || null)} options={sortOptions} wide />
              </Field>
              {sortField && (
                <Field label="Order">
                <Select
                  value={sortDir}
                  onChange={(v) => setSortDir(v as 'ASC' | 'DESC')}
                  options={[
                    ['DESC', 'High → low'],
                    ['ASC', 'Low → high'],
                  ]}
                  width="w-32"
                />
                </Field>
              )}
              <Hint as="span">Numbers take k / m / b, e.g. 1b = 1,000,000,000</Hint>
            </div>

            {filters.map((f) => (
              <FilterRowEditor
                key={f.id}
                f={f}
                update={(patch) => setFilters((fs) => fs.map((x) => (x.id === f.id ? { ...x, ...patch } : x)))}
                remove={() => setFilters((fs) => fs.filter((x) => x.id !== f.id))}
              />
            ))}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Add</span>
              {ADD_FAMILIES.map((fam) => (
                <button
                  key={fam}
                  type="button"
                  onClick={() => setFilters((fs) => [...fs, ...withIds([NEW_RULE[fam]])])}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-edge py-0.5 pl-1 pr-2.5 text-[12px] font-semibold text-ink-2 transition hover:border-solid hover:text-ink"
                  style={{ ['--fc' as string]: FAMILY[fam].color }}
                >
                  <FamilyBadge family={fam} size="sm" />+ {FAMILY[fam].label}
                </button>
              ))}
              <span className="ml-auto flex items-center gap-2">
                <input
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && save()}
                  placeholder="Name this screen…"
                  className="w-40 rounded-full border border-hairline bg-page px-3 py-1 text-xs placeholder:text-ink-muted focus:border-edge focus:outline-none"
                />
                <button
                  type="button"
                  onClick={save}
                  disabled={!presetName.trim() || !canWrite}
                  title={canWrite ? 'Save these conditions to My Screens' : CANNOT_WRITE_HINT}
                  className="cursor-pointer rounded-full border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Save
                </button>
              </span>
            </div>
            <Hint>
              Conditions AND together. Chart patterns and indicators run on the timeframe you pick (daily by default). Every
              result also shows its price, today&apos;s change and market cap. Dividend / fair value conditions run after the
              scan on the top 1,000 candidates (dividends come from a live quote — no history quota). The S&amp;P 500
              fair-value list only checks price, market cap, today&apos;s change and those conditions.
            </Hint>
          </div>
</Collapse>
      </section>

      {error && <ErrorNote>{error}</ErrorNote>}

      {/* Results */}
      <div ref={resultsRef} className="scroll-mt-20" />
      {(running || result) && (
        <div
          className="ui-rise relative overflow-hidden rounded-2xl border border-hairline bg-surface"
          style={accent ? { borderColor: `color-mix(in srgb, ${accent} 45%, transparent)`, backgroundColor: tint(4) } : undefined}
        >
          {running && <span aria-hidden className="scr-sweep absolute inset-x-0 top-0 z-10 h-0.5 bg-gradient-to-r from-transparent via-brand to-transparent" />}
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5"
            style={accent ? { background: `linear-gradient(120deg, ${tint(20)}, ${tint(6)})` } : undefined}
          >
            {active && accent && (
              <span className="hidden h-11 w-12 shrink-0 overflow-hidden rounded-lg text-ink sm:block" style={{ background: `color-mix(in srgb, ${accent} 24%, transparent)` }}>
                <ScreenArt art={active.art} color={accent} />
              </span>
            )}
            <div className="min-w-[min(100%,16rem)] flex-1">
              <p className="text-sm font-semibold text-ink">
                {active ? active.name : 'Results'}
                {result && (
                  <span className="font-normal text-ink-muted">
                    {' '}
                    · {result.all_count.toLocaleString()} match{result.all_count === 1 ? '' : 'es'}
                    {result.all_count > result.rows.length ? `, showing ${rows.length}` : ''}
                  </span>
                )}
              </p>
              {active && (
                <p className="text-[11.5px] text-ink-muted">
                  <span className="font-semibold" style={{ color: accent ?? undefined }}>
                    How to use:
                  </span>{' '}
                  {active.how}
                </p>
              )}
              {running && universe === 'market' && filters.some((f) => f.family === 'extra') && (
                <p className="text-[11px] text-ink-muted">Checking each candidate&apos;s live quote for dividends — about 20 seconds…</p>
              )}
              {!running && result?.scanned != null && (
                <p className="text-[11px] text-ink-muted">
                  Checked {result.scanned.toLocaleString()} {universe === 'fair_value' ? 'S&P 500 stocks at live prices' : universe.startsWith('theme:') ? `${themes.find((t) => `theme:${t.code}` === universe)?.name ?? 'theme'} stocks at live prices` : 'candidates'}
                  {result.capped ? ' (the top 1,000 — tighten a condition to reach the rest)' : ''}
                  {result.ignored?.length ? ` · not applied on this list: ${result.ignored.map((k) => LABEL[k] ?? k).join(', ')}` : ''}
                </p>
              )}
              {setups && (
                <p className="text-[11px] text-ink-muted">
                  <span className="font-semibold text-ink-2">
                    {setupBy.size} setup{setupBy.size === 1 ? '' : 's'} now
                  </span>{' '}
                  · Thirty Turn / Bounce on saved daily candles · checked {setups.checked - setups.no_data.length - setups.stale.length} of{' '}
                  {setups.checked}
                  {setups.no_data.length ? ` · ${setups.no_data.length} have no saved candles (open a chart to cache one)` : ''}
                  {setups.stale.length ? ` · ${setups.stale.length} out of date` : ''}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setHideOtc((v) => !v)}
                aria-pressed={hideOtc}
                title="OTC ADRs / foreign shares (5-letter tickers ending in Y or F) — thinly traded"
                className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  hideOtc ? 'border-edge bg-page text-ink-2' : 'border-hairline text-ink-muted hover:text-ink-2'
                }`}
              >
                {hideOtc ? `OTC hidden${otcHidden ? ` (${otcHidden})` : ''}` : 'Showing OTC'}
              </button>
              {result && otcRows.length > 0 && (
                <button
                  type="button"
                  onClick={setups ? () => setSetupsOnly((v) => !v) : checkSetups}
                  disabled={checking}
                  aria-pressed={setups ? setupsOnly : undefined}
                  title={
                    setups
                      ? 'Show only the stocks with a setup printing now'
                      : 'Which of these is a Thirty Turn or Bounce setup right now — saved candles only, no history quota'
                  }
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold text-ink transition disabled:opacity-60"
                  style={{
                    borderColor: accent ? `color-mix(in srgb, ${accent} 55%, transparent)` : 'var(--color-edge)',
                    backgroundColor: setupsOnly ? `color-mix(in srgb, ${accent ?? '#4f9cf0'} 22%, transparent)` : undefined,
                  }}
                >
                  <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
                    {checking ? <path d="M21 12a9 9 0 1 1-3-6.7M21 4v5h-5" /> : <path d="M3 17l5-5 4 3 8-8M15 7h5v5" />}
                  </svg>
                  {checking ? 'Checking…' : setups ? (setupsOnly ? `Setups Only (${setupBy.size})` : `Show Setups Only (${setupBy.size})`) : 'Check Setups'}
                </button>
              )}
              {result && rows.length > 0 && (
                <>
                  <button type="button" onClick={copyTickers} className="cursor-pointer rounded-full border border-hairline px-2.5 py-1 text-[11px] font-semibold text-ink-2 hover:border-edge hover:text-ink">
                    Copy Tickers
                  </button>
                  <button type="button" onClick={exportCsv} className="cursor-pointer rounded-full border border-hairline px-2.5 py-1 text-[11px] font-semibold text-ink-2 hover:border-edge hover:text-ink">
                    Export CSV
                  </button>
                </>
              )}
            </div>
          </div>

          {running && (
            <div className="space-y-2 px-4 py-3 md:hidden">
              {[0, 1, 2, 3].map((i) => (
                <SkeletonBar key={i} className="h-12 w-full" />
              ))}
            </div>
          )}
          <div ref={pg.top} />
          {!running && (
            <ul className="divide-y divide-hairline border-t border-hairline md:hidden">
              {pg.rows.map((r) => (
                <li key={r.code} className="px-4 py-2.5">
                  <div className="flex items-start gap-2">
                    <a href={stockHref(r.code, account)} className="min-w-0 flex-1 active:opacity-70">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-semibold text-ink">{displayCode(r.code)}</span>
                        <TickerTags tags={tagsFor(r.code)} />
                      </span>
                      {r.name && <span className="mt-0.5 block truncate text-xs text-ink-muted">{r.name}</span>}
                    </a>
                    {setupBy.has(r.code) && <SetupChips hits={setupBy.get(r.code)!} onOpen={() => openChart(r.code)} />}
                    <span className="shrink-0 text-right text-xs tabular-nums">
                      <span className="block font-semibold text-ink">{num(r.cur_price)}</span>
                      {changeCell(r.change_rate)}
                    </span>
                    <button
                      type="button"
                      onClick={() => openChart(r.code)}
                      disabled={chartingCode === r.code}
                      title="Open candlestick chart"
                      className="shrink-0 cursor-pointer rounded border border-edge px-2 py-1 text-xs font-semibold text-ink-2 active:text-ink disabled:opacity-50"
                    >
                      {chartingCode === r.code ? '…' : '📈'}
                    </button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                    <span className="text-[11px] text-ink-muted">
                      Mkt cap <span className="font-semibold tabular-nums text-ink-2">{num(r.market_val, true)}</span>
                    </span>
                    {valueKeys.map((k) => (
                      <span key={k} className="text-[11px] text-ink-muted">
                        {VALUE_LABELS[k] ?? k}{' '}
                        <span className="font-semibold tabular-nums text-ink-2">{valCell(k, r[k])}</span>
                      </span>
                    ))}
                  </div>
                </li>
              ))}
              {result && rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-ink-muted">No matches — loosen a condition</li>}
            </ul>
          )}
          <div className="hidden overflow-x-auto pb-2 md:block">
            <table className="w-full text-sm tabular-nums">
              <thead className="sticky top-0 bg-surface" style={accent ? { backgroundColor: tint(10) } : undefined}>
                <tr className="text-[10.5px] uppercase tracking-wider text-ink-muted">
                  <Th<ResultFlat> label="Ticker" k="code" sort={sort} gutter />
                  <Th<ResultFlat> label="Name" k="name" sort={sort} />
                  {setups && <th className="px-3 py-2 text-left font-medium">Setup Now</th>}
                  <Th<ResultFlat> label="Price" k="cur_price" sort={sort} align="right" />
                  <Th<ResultFlat> label="Change" k="change_rate" sort={sort} align="right" />
                  <Th<ResultFlat> label="Mkt Cap" k="market_val" sort={sort} align="right" />
                  {valueKeys.map((k) => (
                    <Th<ResultFlat> key={k} label={VALUE_LABELS[k] ?? k} k={k} sort={sort} align="right" />
                  ))}
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {running && <SkeletonRows cols={6 + valueKeys.length} rows={8} />}
                {!running &&
                  pg.rows.map((r) => (
                    <tr key={r.code} className={`border-t border-hairline transition-colors ${accent ? 'hover:bg-[var(--row-hover)]' : 'hover:bg-page/50'}`} style={accent ? ({ '--row-hover': tint(14) } as CSSProperties) : undefined}>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          <TickerTagGutter tags={tagsFor(r.code)} />
                          <a href={stockHref(r.code, account)} className="inline-flex items-center gap-2 font-semibold ticker-link">
                            <span
                              aria-hidden
                              className="grid h-6 w-6 place-items-center rounded-lg text-[9px] font-black text-ink"
                              style={{ background: `color-mix(in srgb, ${accent ?? 'var(--color-brand)'} 20%, var(--color-page))` }}
                            >
                              {displayCode(r.code).slice(0, 2)}
                            </span>
                            {displayCode(r.code)}
                          </a>
                        </div>
                      </td>
                      <td className="max-w-64 truncate px-3 py-2 text-xs text-ink-muted">{r.name}</td>
                      {setups && (
                        <td className="px-3 py-2">
                          {setupBy.has(r.code) ? (
                            <SetupChips hits={setupBy.get(r.code)!} onOpen={() => openChart(r.code)} />
                          ) : (
                            <span className="text-[11px] text-ink-muted">{setups.no_data.includes(r.code) ? 'no data' : '—'}</span>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-2 text-right text-ink">{num(r.cur_price)}</td>
                      <td className="px-3 py-2 text-right">{changeCell(r.change_rate)}</td>
                      <td className="px-3 py-2 text-right text-ink-2">{num(r.market_val, true)}</td>
                      {valueKeys.map((k) => (
                        <td key={k} className="px-3 py-2 text-right text-ink-2">
                          {valCell(k, r[k])}
                        </td>
                      ))}
                      <td className="flex items-center justify-end gap-1.5 whitespace-nowrap px-3 py-2">
                        <TradeChip code={r.code} source="screener" />
                        <button
                          type="button"
                          onClick={() => openChart(r.code)}
                          disabled={chartingCode === r.code}
                          title={isFs ? 'Chart with the detected Force Strike pattern annotated' : 'Open candlestick chart'}
                          className="cursor-pointer rounded border border-edge px-2 py-0.5 text-xs font-semibold text-ink-2 hover:text-ink disabled:opacity-50"
                        >
                          {chartingCode === r.code ? '…' : '📈 Chart'}
                        </button>
                      </td>
                    </tr>
                  ))}
                {!running && result && rows.length === 0 && (
                  <tr>
                    <td colSpan={6 + (setups ? 1 : 0) + valueKeys.length} className="px-3 py-6 text-center text-ink-muted">
                      No matches — loosen a condition
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {!running && <Pager p={pg} className="border-t border-hairline px-4 py-2.5" />}
          {!running && result && !result.last_page && (
            <div className="border-t border-hairline px-4 py-2.5 text-center">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="cursor-pointer rounded-full border border-edge px-4 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:opacity-50"
              >
                {loadingMore ? 'Loading…' : `Load ${Math.min(PAGE, result.all_count - result.rows.length)} more`}
              </button>
            </div>
          )}
        </div>
      )}

      </>
      )}

      <StrategyChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}

/** The starting rule each "+ Add" family button inserts. */
const ADD_FAMILIES = ['simple', 'financial', 'indicator', 'pattern', 'extra'] as const
const NEW_RULE: Record<(typeof ADD_FAMILIES)[number], ScreenerFilter> = {
  simple: { family: 'simple', field: 'CHANGE_RATE', min: null, max: null },
  financial: { family: 'financial', field: 'RETURN_ON_EQUITY_RATE', quarter: 'ANNUAL', min: null, max: null },
  indicator: { family: 'indicator', field1: 'PRICE', field2: 'MA20', relation: 'CROSS_UP', ktype: 'K_DAY', value: null },
  pattern: { family: 'pattern', field: 'MA_ALIGNMENT_LONG', ktype: 'K_DAY' },
  extra: { family: 'extra', field: 'DIV_YIELD', min: null, max: null },
}

/** A small caps label over a control (the builder's scope bar). */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-semibold uppercase tracking-widest text-ink-muted">{label}</span>
      {children}
    </label>
  )
}

/** The page header: a slow aurora over a faint scan grid, the title, and the
 *  Filter Screen / Chart Patterns switch (a sliding pill). */
function ScreenerHero({
  mode,
  onMode,
  locked,
}: {
  mode: 'filters' | 'patterns'
  onMode: (m: 'filters' | 'patterns') => void
  /** opened from a strategy / theme: filters only */
  locked: boolean
}) {
  return (
    <header className="page-enter relative isolate overflow-hidden rounded-3xl border border-hairline bg-surface px-4 py-5 sm:px-6 sm:py-6">
      <span aria-hidden className="scr-aurora pointer-events-none absolute -left-20 -top-24 -z-10 h-64 w-[28rem] rounded-full bg-brand/25 blur-3xl" />
      <span
        aria-hidden
        className="scr-aurora pointer-events-none absolute -right-24 -bottom-28 -z-10 h-64 w-[26rem] rounded-full blur-3xl"
        style={{ background: 'color-mix(in srgb, #8b5cf6 22%, transparent)', animationDelay: '-9s' }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 opacity-[0.07]"
        style={{
          backgroundImage:
            'linear-gradient(var(--color-ink) 1px, transparent 1px), linear-gradient(90deg, var(--color-ink) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
          maskImage: 'radial-gradient(ellipse at 30% 40%, black, transparent 75%)',
          WebkitMaskImage: 'radial-gradient(ellipse at 30% 40%, black, transparent 75%)',
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-ink">
            <PageIcon name="screener" size="sm" />
            Screener
          </h2>
          <p className="mt-1 max-w-xl text-[13px] text-ink-2">
            {mode === 'patterns'
              ? 'Double bottoms, triangles and flags found on the daily charts the app keeps: instant, no quota.'
              : "Whole-market scans on moomoo's servers: nothing downloaded, no history quota used."}
          </p>
        </div>
        {!locked && (
          <div role="tablist" aria-label="Screener mode" className="relative grid grid-cols-2 rounded-2xl border border-hairline bg-page/70 p-1 text-[13px] font-semibold backdrop-blur">
            <span
              aria-hidden
              className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-xl bg-gradient-to-r from-brand/30 to-[color-mix(in_srgb,#8b5cf6_30%,transparent)] ring-1 ring-brand/40 transition-transform duration-300 ease-out"
              style={{ transform: mode === 'patterns' ? 'translateX(100%)' : 'translateX(0)' }}
            />
            {([
              ['filters', 'Filter Screen'],
              ['patterns', 'Chart Patterns'],
            ] as const).map(([v, l]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={mode === v}
                onClick={() => onMode(v)}
                className={`relative z-10 inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-1.5 transition-colors ${mode === v ? 'text-ink' : 'text-ink-muted hover:text-ink-2'}`}
              >
                {l}
                {v === 'patterns' && <span className="rounded-full bg-brand px-1.5 text-[9.5px] font-black uppercase tracking-wide text-on-brand">New</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  )
}
