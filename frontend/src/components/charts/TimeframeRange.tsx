import { useRef, useState, type ReactNode } from 'react'
import type { Timeframe } from '../../types'
import { useDismiss } from '../../hooks/useDismiss'
import { useLocalState } from '../../hooks/usePersistentState'

/* The chart timeframe + range control, and the range presets behind it.
 *
 * This lived in StockPage, and StockChartModal imported it from there — a
 * modal pulling in an entire route just to reuse four helpers. Rollup said so
 * every build (INEFFECTIVE_DYNAMIC_IMPORT): a page that something else imports
 * statically cannot be code-split, so StockPage was being linked into whatever
 * imported it rather than staying its own chunk.
 *
 * It belongs here anyway: it is a chart control, used by the stock page, the
 * Quick-view drawer and the chart modal alike. */
export const TF_OPTIONS: [Timeframe, string][] = [
  ['15m', '15m'],
  ['30m', '30m'],
  ['60m', '1h'],
  ['DAY', 'Daily'],
  ['WEEK', 'Weekly'],
]

/** The most calendar days one candle read may ask for (backend /candles
 *  `days` ceiling): a 10Y daily window plus its ~1400-day EMA200 warm-up. */
export const MAX_FETCH_DAYS = 6000

export const daysSince = (from: Date) =>
  Math.max(7, Math.ceil((Date.now() - from.getTime()) / 86_400_000) + 1)

const byLength = (list: [string, number][]) => [...list].sort((a, b) => a[1] - b[1])

// Range presets per timeframe (label → calendar days). Intraday history is
// quota-limited on moomoo, so smaller timeframes offer shorter ranges.
export function rangesByTf(): Record<Timeframe, [string, number][]> {
  const ytd = daysSince(new Date(new Date().getFullYear(), 0, 1))
  const dec24 = daysSince(new Date(2024, 11, 1)) // account opened Dec 2024
  return {
    '15m': [
      ['5D', 5],
      ['2W', 14],
      ['1M', 31],
    ],
    '30m': [
      ['2W', 14],
      ['1M', 31],
      ['3M', 92],
    ],
    '60m': [
      ['1M', 31],
      ['3M', 92],
      ['6M', 183],
    ],
    // shortest first (coveringRange and the pill order rely on it); YTD and
    // Dec '24 move between the fixed spans as the calendar runs
    DAY: byLength([
      ['3M', 92],
      ['6M', 183],
      ['YTD', ytd],
      ['1Y', 366],
      ["Dec '24", dec24],
      ['2Y', 731],
      ['3Y', 1096],
      ['5Y', 1827],
      ['10Y', 3653],
    ]),
    WEEK: [
      ['1Y', 366],
      ['2Y', 731],
      ['3Y', 1096],
      ['5Y', 1827],
      ['10Y', 3653],
    ],
  }
}
export const DEFAULT_RANGE: Record<Timeframe, string> = {
  '15m': '2W',
  '30m': '1M',
  '60m': '3M',
  DAY: 'YTD',
  WEEK: '5Y',
}

/* Which ranges sit in the bar (the rest live under More ▾). Like TradingView's
 * starred intervals: a short row of the ones you use, every other range one
 * tap away, and the ☆ in the menu pins or unpins one. Per timeframe, per
 * device (localStorage 'chart.rangeFavs'). */
const DEFAULT_FAVS: Partial<Record<Timeframe, string[]>> = {
  DAY: ['3M', '6M', 'YTD', '1Y', '5Y'],
  WEEK: ['1Y', '3Y', '5Y', '10Y'],
}
/** Longer names in the More menu (the bar keeps the short label). */
const RANGE_NAME: Record<string, string> = {
  YTD: 'Year to Date',
  "Dec '24": "Since Dec '24",
}

// Drawer (Quick-view) keeps to daily/weekly — the cramped panel is for a glance,
// not intraday work, so the small timeframes are hidden there.
export const TF_OPTIONS_DRAWER: [Timeframe, string][] = [
  ['DAY', 'Daily'],
  ['WEEK', 'Weekly'],
]

export function TimeframeRange({
  tf,
  onTf,
  presets,
  rangeLabel,
  onRange,
  options = TF_OPTIONS,
  extra,
}: {
  tf: Timeframe
  onTf: (t: Timeframe) => void
  presets: [string, number][]
  rangeLabel: string
  onRange: (label: string) => void
  /** Timeframe buttons to show (defaults to all; the drawer passes a subset). */
  options?: [Timeframe, string][]
  /** Optional trailing control (e.g. the Extended-hours toggle). */
  extra?: ReactNode
}) {
  const Pill = ({
    on,
    children,
    onClick,
  }: {
    on: boolean
    children: ReactNode
    onClick: () => void
  }) => (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`cursor-pointer whitespace-nowrap rounded-full px-2 py-0.5 font-semibold ${
        on ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
      }`}
    >
      {children}
    </button>
  )
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-full border border-hairline bg-surface p-0.5 text-xs">
        {options.map(([v, l]) => (
          <Pill key={v} on={tf === v} onClick={() => onTf(v)}>
            {l}
          </Pill>
        ))}
      </div>
      <RangeBar tf={tf} presets={presets} rangeLabel={rangeLabel} onRange={onRange} Pill={Pill} />
      {extra}
    </div>
  )
}

/** The "Extended hours" toggle shown on the stock-page (and pop-up) chart for intraday
 *  timeframes. Off by default; when on, the chart also plots US pre-market /
 *  after-hours bars (a separate display-only fetch). */
export function ExtHoursToggle({ on, onToggle }: { on: boolean; onToggle: (v: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onToggle(!on)}
      title="Show US pre-market, after-hours and overnight bars (intraday only), for a continuous session like moomoo. Display-only — never used by backtests or signals."
      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
        on
          ? 'border-brand/50 bg-brand/10 text-brand'
          : 'border-hairline bg-surface text-ink-muted hover:text-ink-2'
      }`}
    >
      <span aria-hidden>{on ? '🌙' : '🕐'}</span>
      Extended Hours
      <span className={`text-[10px] font-bold ${on ? 'text-brand' : 'text-ink-muted'}`}>
        {on ? 'ON' : 'OFF'}
      </span>
    </button>
  )
}

/** Where a range starts, e.g. "Jul '26" (a 3M window) or "Oct '16" (10Y). */
const sinceLabel = (days: number) => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - (days - 2)) // daysSince rounds up AND counts today
  return `${d.toLocaleString('en-US', { month: 'short' })} '${String(d.getFullYear()).slice(2)}`
}

type PillT = (p: { on: boolean; children: ReactNode; onClick: () => void }) => ReactNode

/** The range row: pinned ranges as pills, the rest under More ▾ (which takes
 *  the active range's name when that one isn't pinned). */
function RangeBar({
  tf,
  presets,
  rangeLabel,
  onRange,
  Pill,
}: {
  tf: Timeframe
  presets: [string, number][]
  rangeLabel: string
  onRange: (label: string) => void
  Pill: PillT
}) {
  const [favs, setFavs] = useLocalState<Partial<Record<Timeframe, string[]>>>('chart.rangeFavs', {})
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useDismiss(wrap, () => setOpen(false), { active: open })
  const pinned = favs[tf] ?? DEFAULT_FAVS[tf] ?? presets.map(([l]) => l)
  const shown = presets.filter(([l]) => pinned.includes(l))
  const hasMore = presets.length > shown.length || presets.length > 3
  const activeHidden = !shown.some(([l]) => l === rangeLabel)
  const toggle = (l: string) => {
    const next = pinned.includes(l) ? pinned.filter((x) => x !== l) : [...pinned, l]
    if (next.length) setFavs((f) => ({ ...f, [tf]: next })) // keep at least one pinned
  }
  return (
    <div ref={wrap} className="relative inline-flex items-center rounded-full border border-hairline bg-surface p-0.5 text-xs">
      {shown.map(([l]) => (
        <Pill key={l} on={rangeLabel === l} onClick={() => onRange(l)}>
          {l}
        </Pill>
      ))}
      {hasMore && (
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          title="Every range, and pin the ones you use to this bar"
          className={`inline-flex cursor-pointer items-center gap-0.5 whitespace-nowrap rounded-full px-2 py-0.5 font-semibold ${
            activeHidden ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
          }`}
        >
          {activeHidden ? rangeLabel : 'More'}
          <svg viewBox="0 0 24 24" className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      )}
      {open && (
        <div role="menu" className="absolute left-0 top-full z-40 mt-1.5 max-h-[min(60vh,22rem)] w-64 overflow-y-auto rounded-xl border border-edge bg-page py-1 shadow-[0_18px_40px_rgb(0_0_0/0.55)]">
          <p className="px-3 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Range · ☆ pins it to the bar</p>
          {presets.map(([l, days]) => {
            const on = rangeLabel === l
            const fav = pinned.includes(l)
            return (
              <div key={l} className={`flex items-center gap-1 pr-1.5 ${on ? 'bg-surface' : 'hover:bg-surface'}`}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  onClick={() => {
                    onRange(l)
                    setOpen(false)
                  }}
                  className={`flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 pl-3 text-left text-[13px] md:h-8 ${on ? 'font-semibold text-brand' : 'text-ink-2'}`}
                >
                  <span className="min-w-0 flex-1 truncate" title={l === "Dec '24" ? 'Since the account opened' : undefined}>{RANGE_NAME[l] ?? l}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">from {sinceLabel(days)}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={fav}
                  aria-label={fav ? `Unpin ${l}` : `Pin ${l} to the bar`}
                  title={fav ? 'Pinned to the bar: tap to unpin' : 'Pin to the bar'}
                  onClick={() => toggle(l)}
                  className={`grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-md text-[15px] ${fav ? 'text-brand' : 'text-ink-muted hover:text-ink-2'}`}
                >
                  {fav ? '★' : '☆'}
                </button>
              </div>
            )
          })}
          <div className="mt-1 flex justify-end border-t border-hairline px-3 pt-1.5 pb-1">
            <button
              type="button"
              onClick={() => setFavs((f) => {
                const next = { ...f }
                delete next[tf]
                return next
              })}
              className="cursor-pointer text-[11.5px] font-semibold text-ink-muted hover:text-ink"
            >
              Reset Pins
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
