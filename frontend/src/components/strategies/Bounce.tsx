import { TradeChip } from '../orders/TradeChip'
import { useState } from 'react'
import { getHistoryQuota, getWatchlists, runScreener, scanBounce } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { usePersistentState } from '../../hooks/usePersistentState'
import { usePolling } from '../../hooks/usePolling'
import {
  runBounceFunnel,
  scanMoreBounceFunnel,
  setBounceFunnelConfig,
  startAutoScanBounceFunnel,
  stopAutoScanBounceFunnel,
  useBounceFunnel,
  type BounceFunnelStage,
} from '../../lib/bounceFunnelStore'
import { displayCode, withMarket } from '../../lib/format'
import type { Account, BounceMatch, ScreenerFilter, Timeframe, TrackableStrategy } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { ErrorNote } from '../ui/ErrorNote'
import { Hint } from '../ui/Hint'
import { WatchlistButton } from '../ui/WatchlistButton'
import { SearchableSelect } from '../ui/SearchableSelect'
import { FS_BASE, Step, StrategyChartModal, TrackButton, type ChartTarget } from './ForceStrike'

// ---- screener proxies for the EMA stack --------------------------------------
// The server-side screener has EMA20/60/120/250 (no 18/50/100/200), so the
// confirmed-trend stack is proxied; the scan itself uses the true EMAs.

const ind = (field1: string, relation: string, field2: string): ScreenerFilter => ({
  family: 'indicator',
  field1,
  relation,
  field2,
  ktype: 'K_DAY',
})
// Indicator compared to a fixed VALUE (e.g. RSI band) rather than another field.
const indv = (field1: string, relation: string, value: number): ScreenerFilter => ({
  family: 'indicator',
  field1,
  relation,
  value,
  ktype: 'K_DAY',
})
// N-day accumulate field (e.g. CHANGE_RATE over 120 bars = ~6-month momentum).
const acc = (field: string, days: number, min: number): ScreenerFilter => ({
  family: 'accumulate',
  field,
  days,
  min,
})

export const BOUNCE_UP_STACK: ScreenerFilter[] = [
  ind('EMA20', 'MORE', 'EMA60'),
  ind('EMA60', 'MORE', 'EMA120'),
  ind('EMA120', 'MORE', 'EMA250'),
]
export const BOUNCE_DOWN_STACK: ScreenerFilter[] = [
  ind('EMA20', 'LESS', 'EMA60'),
  ind('EMA60', 'LESS', 'EMA120'),
  ind('EMA120', 'LESS', 'EMA250'),
]

// ---- funnel contexts ---------------------------------------------------------
// A funnel context narrows the base swing screen to names currently pulled back
// into the EMA region where a bounce would form. The server screener only has
// EMA20/60/120/250, so each EMA is BRACKETED with those (the exact EMA — 50 /
// 100 / 150 / 200 — is confirmed by the scan, which sets `onlyEma`). The
// confirmed-uptrend stack (BOUNCE_UP_STACK) is prepended for the strict Bounce
// and dropped for the no-trend-filter variants (Basic / Aggressive).
export const BOUNCE_CONTEXTS: Record<
  string,
  { label: string; sub: string; bracket: ScreenerFilter[]; onlyEma?: string }
> = {
  all: {
    label: 'Any EMA (50–200)',
    sub: 'Pulled back into an EMA — any of the 50 / 100 / 150 / 200',
    bracket: [ind('PRICE', 'LESS', 'EMA20')],
  },
  e50: {
    label: 'Bounce at 50 EMA',
    sub: 'Shallow pullback — price dipped below the fast EMA, holding above the ~100',
    bracket: [ind('PRICE', 'LESS', 'EMA20'), ind('PRICE', 'MORE', 'EMA120')],
    onlyEma: 'EMA50',
  },
  e100: {
    label: 'Bounce at 100 EMA',
    sub: 'Deeper pullback into the ~100 EMA region',
    bracket: [ind('PRICE', 'LESS', 'EMA60'), ind('PRICE', 'MORE', 'EMA250')],
    onlyEma: 'EMA100',
  },
  e150: {
    label: 'Bounce at 150 EMA',
    sub: 'Deep pullback between the ~100 and the long-term EMA',
    bracket: [ind('PRICE', 'LESS', 'EMA60'), ind('PRICE', 'MORE', 'EMA250')],
    onlyEma: 'EMA150',
  },
  e200: {
    label: 'Bounce at 200 EMA',
    sub: 'Test of the long-term EMA — price down at the ~200',
    bracket: [ind('PRICE', 'LESS', 'EMA120'), ind('PRICE', 'MORE', 'EMA250')],
    onlyEma: 'EMA200',
  },
}

// Optional "High Quality" pipeline step (a toggle): a healthy pullback (daily
// RSI 40–60 — not a falling knife, not un-pulled-back) in a genuine momentum
// leader (+10% over ~120 bars ≈ 6 months). Measured to cut the candidate pool
// ~58% and our win-rate board favours these traits — fewer, sharper setups (and
// it conserves the moomoo history-download quota the scan spends).
export const BOUNCE_HQ_FILTERS: ScreenerFilter[] = [
  indv('RSI', 'MORE', 40),
  indv('RSI', 'LESS', 60),
  acc('CHANGE_RATE', 120, 10),
]

// ---- hand-drawn formation diagram --------------------------------------------

const UP = '#0ca30c'
const DOWN = '#d03b3b'
const BLUE = '#3987e5'
const WARN = '#fab219'
const MUTED = '#898781'

function Candle({
  x,
  o,
  c,
  h,
  l,
  w = 10,
  outline,
}: {
  x: number
  o: number
  c: number
  h: number
  l: number
  w?: number
  outline?: string
}) {
  const up = c < o // SVG y grows downward: close above open = smaller y
  const top = Math.min(o, c)
  const body = Math.max(2, Math.abs(o - c))
  const color = up ? UP : DOWN
  return (
    <g>
      <line x1={x} x2={x} y1={h} y2={l} stroke={color} strokeWidth={1.5} />
      <rect
        x={x - w / 2}
        y={top}
        width={w}
        height={body}
        fill={color}
        stroke={outline ?? color}
        strokeWidth={outline ? 2 : 0}
      />
    </g>
  )
}

/** A page-background halo so coloured labels stay readable over candles/lines. */
const PAGE = '#0d0d0d'
function Tag({
  x,
  y,
  fill,
  size = 11,
  weight = 700,
  anchor = 'start',
  children,
}: {
  x: number
  y: number
  fill: string
  size?: number
  weight?: number
  anchor?: 'start' | 'middle' | 'end'
  children: React.ReactNode
}) {
  return (
    <text
      x={x}
      y={y}
      fill={fill}
      fontSize={size}
      fontWeight={weight}
      textAnchor={anchor}
      stroke={PAGE}
      strokeWidth={3.5}
      paintOrder="stroke"
      strokeLinejoin="round"
    >
      {children}
    </text>
  )
}

/** The bounce at a glance, for EITHER direction. The short setup is the exact
 *  geometric mirror of the long one, so we flip every y-coordinate (M) rather
 *  than hand-draw a second diagram — a rising EMA becomes falling resistance, a
 *  support pullback becomes a resistance rally, and the piercing lower shadow
 *  becomes a piercing upper shadow, all automatically (including candle colours,
 *  since Candle reads open-vs-close after the flip). Text glyphs aren't flipped,
 *  only repositioned, and their wording is swapped per direction.
 *  Wide viewBox + haloed labels so nothing clips or gets lost over the candles. */
export function BounceDiagram({ dir = 'LONG' }: { dir?: 'LONG' | 'SHORT' }) {
  const short = dir === 'SHORT'
  const M = (y: number) => (short ? 184 - y : y) // mirror the y-axis for shorts
  const emaPath = short
    ? 'M8 46 C 120 62, 280 76, 432 98' // falling resistance
    : 'M8 138 C 120 122, 280 108, 432 86' // rising support
  return (
    <svg viewBox="0 0 440 184" className="w-full">
      {/* trend note */}
      <text x={10} y={M(14)} fill={MUTED} fontSize={10}>
        {short
          ? 'Confirmed downtrend: EMA 18 < 50 < 100 < 200 · target 2.5R'
          : 'Confirmed uptrend: EMA 18 > 50 > 100 > 200 · target 2.5R'}
      </text>

      {/* the tested EMA — support (long) / resistance (short) */}
      <path d={emaPath} fill="none" stroke={BLUE} strokeWidth={2.5} strokeLinecap="round" />
      <Tag x={12} y={M(160)} fill={BLUE} size={10} weight={600}>
        50 / 100 / 150 / 200 EMA
      </Tag>

      {/* entry / stop level lines (drawn first, labels sit on top with halos) */}
      <line x1={150} x2={424} y1={M(78)} y2={M(78)} stroke={UP} strokeDasharray="4 3" strokeWidth={1.5} />
      <line x1={132} x2={424} y1={M(116)} y2={M(116)} stroke={DOWN} strokeDasharray="4 3" strokeWidth={1.5} />

      {/* prior trend */}
      <Candle x={30} o={M(92)} c={M(72)} h={M(66)} l={M(97)} />
      <Candle x={50} o={M(74)} c={M(56)} h={M(50)} l={M(80)} />
      {/* pullback stepping back toward the EMA */}
      <Candle x={74} o={M(60)} c={M(78)} h={M(54)} l={M(83)} />
      <Candle x={94} o={M(78)} c={M(94)} h={M(73)} l={M(99)} />
      <Candle x={114} o={M(94)} c={M(106)} h={M(90)} l={M(111)} />
      {/* reversal candle: body on the trend side of the EMA, shadow piercing it */}
      <Candle x={142} o={M(108)} c={M(98)} h={M(93)} l={M(129)} outline={BLUE} />
      {/* confirmation candle: closes back beyond the reversal in the trade's favour */}
      <Candle x={168} o={M(104)} c={M(84)} h={M(80)} l={M(112)} outline={WARN} />
      {/* follow-through */}
      <Candle x={192} o={M(86)} c={M(66)} h={M(60)} l={M(90)} />
      <Candle x={214} o={M(64)} c={M(46)} h={M(40)} l={M(68)} />

      {/* reversal / confirm callouts — haloed labels with a thin leader line */}
      <line x1={126} x2={142} y1={M(48)} y2={M(90)} stroke={BLUE} strokeWidth={1} opacity={0.65} />
      <Tag x={118} y={M(42)} fill={BLUE} size={11} anchor="middle">
        Reversal
      </Tag>
      <line x1={188} x2={170} y1={M(48)} y2={M(77)} stroke={WARN} strokeWidth={1} opacity={0.65} />
      <Tag x={198} y={M(42)} fill={WARN} size={11} anchor="middle">
        Confirm
      </Tag>

      {/* right-side level labels (haloed, comfortably inside the viewBox) */}
      <Tag x={246} y={M(72)} fill={UP} size={11}>
        {short ? 'Entry — below confirm low' : 'Entry — above confirm high'}
      </Tag>
      <Tag x={246} y={M(110)} fill={DOWN} size={11}>
        Stop — SL1 / SL2
      </Tag>
      <Tag x={246} y={M(124)} fill={MUTED} size={9} weight={500}>
        {short ? '(confirm high · reversal high)' : '(confirm low · reversal low)'}
      </Tag>
    </svg>
  )
}

// ---- scanner ------------------------------------------------------------------

/** "nvda, US.AMD  arm" -> ["US.NVDA","US.AMD","US.ARM"] (US. default, ≤30, dedup). */
function parseCodes(text: string): string[] {
  const out = text
    .split(/[\s,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .map((s) => (withMarket(s)))
  return [...new Set(out)].slice(0, 30)
}

const PATTERN_SHORT: Record<string, string> = {
  PIN: 'Pin bar',
  TWO_CANDLE: '2-candle',
  TRADE_THROUGH: 'Trade-through',
  RECLAIM: 'Reclaim',
}

// Trim a price level to a sensible precision (levels come through at varying dp).
const px = (v: number | null) =>
  v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 })

// Human labels for the context flags the scan attaches to a match.
const CONTEXT_LABEL: Record<string, string> = {
  TREND_STACKED: 'Trend stacked',
  STRONG_CONFIRM: 'Strong confirm',
  STOCH_OS: 'Stoch oversold',
  STOCH_OB: 'Stoch overbought',
  MACD_OK: 'MACD aligned',
  EMA_TESTED_2X: 'EMA tested 2×',
  WAVE_TREND: 'Wave trend',
  RISK_1_1p5_ATR: 'Risk ≤ 1.5 ATR',
  EMA_CHOP: 'EMA chop',
}
// Flags that are a caution rather than a plus get a warn tint.
const CONTEXT_WARN = new Set(['EMA_CHOP', 'STOCH_OB'])

function LevelStat({ label, value, tone }: { label: string; value: string; tone?: 'up' | 'down' }) {
  const toneCls = tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : 'text-ink'
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className="text-[10px] font-medium uppercase tracking-wide text-ink-muted">{label}</span>
      <span className={`text-[13px] font-semibold tabular-nums ${toneCls}`}>{value}</span>
    </span>
  )
}

/** The bounce results list — shared by the manual scanner and the funnel so both
 *  render a match identically. A card per match: ticker + status badges up top,
 *  the formation line, a labelled level strip (entry / stop / risk / target / R),
 *  and the context flags as chips — so every field is legible at a glance. */
function BounceMatchList({
  matches,
  account,
  emptyText,
  onChart,
  strategyId,
}: {
  matches: BounceMatch[]
  account: Account
  emptyText: string
  onChart: (m: BounceMatch) => void
  strategyId: string
}) {
  if (matches.length === 0) return <p className="text-sm text-ink-muted">{emptyText}</p>
  return (
    // Capped height so a big result set scrolls inside the panel instead of
    // stretching the whole page; two/three-up and compact so more fit per screen.
    <div className="max-h-[32rem] overflow-y-auto pr-1">
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
        {matches.map((m) => {
          const long = m.direction === 'LONG'
          const risk = Math.abs(m.entry - m.stop)
          const rr = m.target != null && risk > 0 ? Math.abs(m.target - m.entry) / risk : null
          return (
            <li
              key={`${m.code}-${m.confirm_date}`}
              className="ui-lift rounded-lg border border-hairline bg-page/40 px-3 py-2 hover:border-edge"
            >
              {/* Header: ticker + status, chart action on the right. */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <a
                    href={stockHref(m.code, account)}
                    className="text-sm font-semibold text-ink ticker-link"
                  >
                    {displayCode(m.code)}
                  </a>
                  <WatchlistButton code={m.code} variant="icon" />
                  <span
                    className={`rounded px-1 py-px text-[9px] font-bold uppercase tracking-wide ${
                      long ? 'bg-up/15 text-up' : 'bg-down/15 text-down'
                    }`}
                  >
                    {m.direction}
                  </span>
                  <span
                    className={`rounded px-1 py-px text-[9px] font-bold uppercase tracking-wide ${
                      m.valid ? 'bg-up/15 text-up' : 'bg-warn/15 text-warn'
                    }`}
                    title={
                      m.valid
                        ? 'Stochastics + MACD filters pass'
                        : 'Formation only — a setup filter failed'
                    }
                  >
                    {m.valid ? 'Valid' : 'Filters missed'}
                  </span>
                </div>
                <span className="flex shrink-0 items-center gap-1.5">
                  {/* Follow this exact signal on the Signals page: order fill,
                      then stop / target. */}
                  <TrackButton
                    code={m.code}
                    timeframe={m.timeframe as Timeframe}
                    strategyId={strategyId as TrackableStrategy}
                    anchorSignalDate={m.confirm_date}
                  />
                  <TradeChip
                    code={m.code}
                    source="strategy"
                    strategyId={strategyId}
                    timeframe={m.timeframe}
                    plan={{ long: m.direction !== 'SHORT', entry: m.entry, stop: m.stop, target: m.target }}
                  />
                  <button
                    type="button"
                    onClick={() => onChart(m)}
                    title="Show the annotated setup"
                    className="cursor-pointer rounded border border-edge px-1.5 py-0.5 text-xs text-ink-2 hover:text-ink"
                  >
                    📈
                  </button>
                </span>
              </div>

              {/* Formation + when it confirmed. */}
              <p className="mt-1 text-[11px] text-ink-2">
                <span className="font-medium text-ink">
                  {PATTERN_SHORT[m.pattern] ?? m.pattern}
                </span>{' '}
                off <span className="font-medium text-ink">{m.ema.replace('EMA', '')} EMA</span>
                <span className="text-ink-muted"> · {m.confirm_date}</span>
              </p>

              {/* Labelled level strip (inline label/value pairs). */}
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                <LevelStat label="Entry" value={px(m.entry)} />
                <LevelStat label="Stop" value={px(m.stop)} tone="down" />
                <LevelStat label="Risk" value={px(risk)} />
                {m.target != null && <LevelStat label="Tgt" value={px(m.target)} tone="up" />}
                {rr != null && <LevelStat label="R:R" value={`${rr.toFixed(1)}R`} tone="up" />}
              </div>

              {/* Context flags as chips. */}
              {m.contexts.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {m.contexts.map((c) => (
                    <span
                      key={c}
                      className={`rounded-full border px-1.5 py-px text-[10px] font-medium ${
                        CONTEXT_WARN.has(c)
                          ? 'border-warn/40 bg-warn/10 text-warn'
                          : 'border-hairline bg-surface text-ink-2'
                      }`}
                    >
                      {CONTEXT_LABEL[c] ?? c.replace(/_/g, ' ')}
                    </span>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Both bounce strategies share this component — they differ only in whether
 *  the EMA-stack trend filter is applied (server-side, by strategy id). */
export const isBounceStrategy = (id: string) =>
  id === 'bounce' || id === 'bounce_basic' || id === 'bounce_aggressive'
export const BOUNCE_BASIC_ID = 'bounce_basic'
export const BOUNCE_AGGRESSIVE_ID = 'bounce_aggressive'

export function BounceScanner({
  account,
  strategyId = 'bounce',
}: {
  account: Account
  strategyId?: string
}) {
  const basic = strategyId === BOUNCE_BASIC_ID
  const watchlists = usePolling(getWatchlists, 300_000)
  const [codesText, setCodesText] = usePersistentState('bounce.codesText', '')
  const [timeframe, setTimeframe] = useState<'DAY' | 'WEEK'>('DAY')
  const [running, setRunning] = useState(false)
  const [loadingCands, setLoadingCands] = useState<'LONG' | 'SHORT' | null>(null)
  const [matches, setMatches] = useState<BounceMatch[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [chart, setChart] = useState<ChartTarget | null>(null)

  const codeCount = parseCodes(codesText).length

  const run = async () => {
    const codes = parseCodes(codesText)
    if (codes.length === 0) {
      setError('Enter at least one ticker (or load candidates)')
      return
    }
    setError(null)
    setRunning(true)
    try {
      setMatches(await scanBounce(codes, timeframe, strategyId))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  const loadCandidates = async (dir: 'LONG' | 'SHORT') => {
    setLoadingCands(dir)
    setError(null)
    try {
      const res = await runScreener({
        market: 'US',
        // Basic has no trend filter, so pre-screening for a stacked trend
        // would defeat the point — liquid names only.
        filters: basic
          ? FS_BASE
          : [...FS_BASE, ...(dir === 'LONG' ? BOUNCE_UP_STACK : BOUNCE_DOWN_STACK)],
        num: 30,
      })
      setCodesText(res.rows.map((r) => displayCode(r.code)).join(', '))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingCands(null)
    }
  }

  return (
    <div className="rounded-xl border-2 border-[rgba(57,135,229,0.4)] bg-[rgba(57,135,229,0.06)] p-4">
      <div className="mb-3 flex items-center gap-2">
        <span
          aria-hidden
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[rgba(57,135,229,0.2)] text-base"
        >
          ⌨️
        </span>
        <div>
          <h3 className="text-base font-semibold text-ink">
            {basic ? 'Bounce Basic Scanner' : 'Bounce Scanner'}
            {basic && <span className="ml-2 text-xs font-normal text-ink-muted">(no trend filter)</span>}
          </h3>
          <p className="text-xs text-ink-muted">
            Run it yourself on specific tickers or a loaded watchlist — recent reversal + confirmation at an EMA
          </p>
        </div>
      </div>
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
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => loadCandidates('LONG')}
              disabled={loadingCands != null}
              title="Base swing screen + confirmed uptrend (EMA stack proxy)"
              className="cursor-pointer rounded-lg border border-up/40 px-2.5 py-1.5 text-xs font-semibold text-up hover:opacity-80 disabled:opacity-40"
            >
              {loadingCands === 'LONG' ? 'Screening…' : 'Long candidates'}
            </button>
            <button
              type="button"
              onClick={() => loadCandidates('SHORT')}
              disabled={loadingCands != null}
              title="Base swing screen + confirmed downtrend (EMA stack proxy)"
              className="cursor-pointer rounded-lg border border-down/40 px-2.5 py-1.5 text-xs font-semibold text-down hover:opacity-80 disabled:opacity-40"
            >
              {loadingCands === 'SHORT' ? 'Screening…' : 'Short candidates'}
            </button>
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-3">
        <SearchableSelect
          value={timeframe}
          onChange={(v) => setTimeframe(v as 'DAY' | 'WEEK')}
          searchable={false}
          options={[
            { value: 'DAY', label: 'Daily bars' },
            { value: 'WEEK', label: 'Weekly bars' },
          ]}
          buttonClassName="rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
        />
        <button
          type="button"
          onClick={run}
          disabled={running}
          className="cursor-pointer rounded-lg bg-[#3987e5] px-4 py-1.5 text-sm font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {running ? 'Scanning…' : `Scan ${codeCount}/30 tickers`}
        </button>
        <Hint as="span">
          Finds bounces confirmed within the last 4 bars. New tickers download candles
          once (~4 s each), then cached.
        </Hint>
      </div>

      {error && <ErrorNote className="mt-2">{error}</ErrorNote>}

      {matches !== null && (
        <div className="mt-3 border-t border-hairline pt-3">
          <BounceMatchList
            strategyId={strategyId}
            matches={matches}
            account={account}
            emptyText="No recent bounce (reversal + confirmation at an EMA) in the scanned tickers."
            onChart={(m) => setChart({ code: m.code, bounce: m, timeframe: timeframe as Timeframe })}
          />
        </div>
      )}

      <StrategyChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}

// ---- screening funnel --------------------------------------------------------

/** Live moomoo history-download quota — the cap the funnel spends when it scans
 *  NEW (uncached) tickers. Reading it doesn't consume it; the endpoint is cached
 *  server-side so a poll is cheap. */
export function HistoryQuotaChip() {
  const [tick, setTick] = useState(0)
  const q = usePolling(getHistoryQuota, 60_000, [tick])
  const d = q.data
  if (!d) return null
  const tone =
    d.remain === 0
      ? 'border-down/50 bg-down/10 text-down'
      : d.remain < 30
        ? 'border-warn/50 bg-warn/10 text-warn'
        : 'border-hairline text-ink-2'
  return (
    <span
      title={`moomoo history-download quota: ${d.used}/${d.total} distinct stocks used · ${d.remain} new-scan slot${d.remain === 1 ? '' : 's'} left. Already-scanned (cached) names re-scan for free; slots free up as older pulls age out. Reading this doesn't spend it.`}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}
    >
      📦 Scan quota {d.used}/{d.total}
      <span className="font-normal opacity-80">· {d.remain === 0 ? 'full' : `${d.remain} left`}</span>
      <button
        type="button"
        onClick={() => setTick((t) => t + 1)}
        title="Refresh quota"
        className="cursor-pointer opacity-70 hover:opacity-100"
      >
        ↻
      </button>
    </span>
  )
}

const BOUNCE_SCAN_PAGE = 30
const BOUNCE_NO_STACK = new Set([BOUNCE_BASIC_ID, BOUNCE_AGGRESSIVE_ID])

/** Staged discovery for the Bounce strategy — the mirror of ForceStrikeFunnel.
 *  Base swing screen → pulled-back-into-an-EMA context → a bounce scan that
 *  surfaces reversal+confirmation setups printed in the last 4 bars. LONG
 *  (support) only; short bounces stay in the manual scanner. Runs in a
 *  background store so it survives navigation. */
export function BounceFunnel({
  account,
  strategyId = 'bounce',
}: {
  account: Account
  strategyId?: string
}) {
  const f = useBounceFunnel()
  const { stage, baseCount, ctxCount, hqCount, codes, matches, offset, exhausted, error, auto } = f
  const highQuality = f.highQuality
  // More to scan if loaded codes are unscanned, or the screener has more pages
  // (a context bigger than 200 is paged in on demand). Total = the count of the
  // last narrowing step (HQ when on, else the context).
  const totalToScan = (highQuality ? hqCount : ctxCount) ?? codes.length
  const moreToScan = offset < codes.length || !exhausted
  const nextN = Math.max(1, Math.min(BOUNCE_SCAN_PAGE, totalToScan - offset))
  const ctxKey = (f.ctxKey in BOUNCE_CONTEXTS ? f.ctxKey : 'all') as keyof typeof BOUNCE_CONTEXTS
  const timeframe = f.timeframe
  const [chart, setChart] = useState<ChartTarget | null>(null)

  const ctx = BOUNCE_CONTEXTS[ctxKey]
  const noStack = BOUNCE_NO_STACK.has(strategyId)
  const busy = stage === 'base' || stage === 'context' || stage === 'scan'

  const setCtxKey = (k: keyof typeof BOUNCE_CONTEXTS) => setBounceFunnelConfig({ ctxKey: k })
  const setTimeframe = (tf: 'DAY' | 'WEEK') => setBounceFunnelConfig({ timeframe: tf })
  const setHighQuality = (v: boolean) => setBounceFunnelConfig({ highQuality: v })

  const run = () =>
    runBounceFunnel({
      ctxKey,
      strategyId,
      timeframe,
      ctxLabel: ctx.label,
      baseFilters: FS_BASE,
      // Confirmed-uptrend stack for the strict Bounce; dropped for the
      // no-trend-filter variants so their any-trend premise is preserved.
      ctxFilters: [...(noStack ? [] : BOUNCE_UP_STACK), ...ctx.bracket],
      highQuality,
      hqFilters: BOUNCE_HQ_FILTERS,
      onlyEma: ctx.onlyEma,
    })
  const scanMore = () => scanMoreBounceFunnel()
  // Auto-scan: run the funnel first if it hasn't run, then loop the batch scan
  // to the end of the context on its own (stoppable; halts on any error).
  const autoScan = async () => {
    if (stage === 'idle') await run()
    void startAutoScanBounceFunnel()
  }
  const stopAuto = () => stopAutoScanBounceFunnel()

  const confirm = useConfirm()
  // Re-running discards the current results and re-scans from the top of the
  // list (new tickers download again), so confirm before throwing away a scan.
  const reRun = async () => {
    if (
      await confirm({
        title: 'Re-run the funnel?',
        message:
          'Restarts from the base screen and re-scans from the top, discarding the current results. Uncached tickers download candles again.',
        confirmLabel: 'Re-run',
        cancelLabel: 'Cancel',
      })
    )
      run()
  }

  const stepState = (s: BounceFunnelStage[], done: BounceFunnelStage[]): 'idle' | 'running' | 'done' =>
    s.includes(stage) ? 'running' : done.includes(stage) ? 'done' : 'idle'

  return (
    <div className="rounded-xl border-2 border-[rgba(139,92,246,0.55)] bg-[rgba(139,92,246,0.08)] p-5">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="mr-1 flex items-center gap-2">
          <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-[rgba(139,92,246,0.22)] text-base">
            🔎
          </span>
          <div>
            <h3 className="text-base font-semibold text-ink">Screening Funnel</h3>
            <p className="text-xs text-ink-muted">
              Automatic pipeline — base screen → context{highQuality ? ' → high quality' : ''} → recent bounces
            </p>
          </div>
        </div>
        <HistoryQuotaChip />
        <div className="ml-auto flex flex-wrap items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={highQuality}
          onClick={() => setHighQuality(!highQuality)}
          disabled={busy}
          title="Add a High Quality step: RSI 40–60 + 6-month momentum leaders"
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
            highQuality
              ? 'border-[rgba(139,92,246,0.55)] bg-[rgba(139,92,246,0.18)] text-[#8b5cf6]'
              : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
          }`}
        >
          <span
            aria-hidden
            className={`flex h-3.5 w-6 items-center rounded-full px-0.5 transition-colors ${
              highQuality ? 'justify-end bg-[#8b5cf6]' : 'justify-start bg-edge'
            }`}
          >
            <span className="h-2.5 w-2.5 rounded-full bg-white" />
          </span>
          High Quality
        </button>
        <SearchableSelect
          value={ctxKey}
          onChange={(v) => setCtxKey(v as keyof typeof BOUNCE_CONTEXTS)}
          searchable={false}
          options={Object.entries(BOUNCE_CONTEXTS).map(([k, c]) => ({ value: k, label: c.label }))}
          buttonClassName="w-48 rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
          menuWidth="min-w-full w-56"
        />
        <SearchableSelect
          value={timeframe}
          onChange={(v) => setTimeframe(v as 'DAY' | 'WEEK')}
          searchable={false}
          options={[
            { value: 'DAY', label: 'Daily bars' },
            { value: 'WEEK', label: 'Weekly bars' },
          ]}
          buttonClassName="w-32 rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
        />
        {auto ? (
          // Auto-scan is looping — the only action is to stop it.
          <button
            type="button"
            onClick={stopAuto}
            className="cursor-pointer rounded-lg border border-[rgba(139,92,246,0.55)] bg-[rgba(139,92,246,0.14)] px-4 py-1.5 text-sm font-bold text-[#8b5cf6] hover:bg-[rgba(139,92,246,0.22)]"
          >
            ⏹ Stop auto-scan{busy ? ` · ${offset}/${totalToScan}` : ''}
          </button>
        ) : stage === 'done' && moreToScan ? (
          // Ran already, more candidates left: continue one batch, auto-scan the
          // rest, or re-run from the top.
          <>
            <button
              type="button"
              onClick={scanMore}
              disabled={busy}
              className="cursor-pointer rounded-lg bg-[#8b5cf6] px-4 py-1.5 text-sm font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? 'Scanning…' : `Scan next ${nextN}`}
            </button>
            <button
              type="button"
              onClick={autoScan}
              disabled={busy}
              title="Auto-scan every remaining candidate (stops on the quota or when you click Stop)"
              className="cursor-pointer rounded-lg border border-[rgba(139,92,246,0.55)] px-3 py-1.5 text-sm font-semibold text-[#8b5cf6] hover:bg-[rgba(139,92,246,0.12)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              ⏩ Auto-scan
            </button>
            <button
              type="button"
              onClick={reRun}
              disabled={busy}
              title="Restart the funnel from the base screen"
              className="cursor-pointer rounded-lg border border-[rgba(139,92,246,0.55)] px-3 py-1.5 text-sm font-semibold text-[#8b5cf6] hover:bg-[rgba(139,92,246,0.12)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              ↻ Re-run
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={stage === 'done' ? reRun : run}
              disabled={busy}
              className="cursor-pointer rounded-lg bg-[#8b5cf6] px-4 py-1.5 text-sm font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy
                ? stage === 'scan'
                  ? 'Scanning…'
                  : 'Running…'
                : stage === 'done'
                  ? '↻ Re-run funnel'
                  : 'Run funnel'}
            </button>
            {stage === 'idle' && (
              <button
                type="button"
                onClick={autoScan}
                disabled={busy}
                title="Run the funnel and auto-scan every candidate to the end"
                className="cursor-pointer rounded-lg border border-[rgba(139,92,246,0.55)] px-3 py-1.5 text-sm font-semibold text-[#8b5cf6] hover:bg-[rgba(139,92,246,0.12)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                ⏩ Auto-scan
              </button>
            )}
          </>
        )}
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
        <Step
          n={1}
          title="Base Swing Screen"
          sub="Price ≥ $10 · Mcap ≥ $2B · ≥ $50M traded/day"
          help="Starts from the whole US universe and keeps liquid, mid-to-large-cap names: ≥ $10, market cap ≥ $2B, and ≥ $50M changing hands a day (20-day average) with at least 300k shares. Liquidity is measured in DOLLARS, so a $1,000 stock trading 800k shares a day ($800M) counts as liquid — a share count alone used to drop leaders like MSFT, META, LLY and COST. Runs server-side, so it returns a count in one pass."
          state={stepState(['base'], ['context', 'scan', 'done'])}
          count={baseCount}
        />
        <span className="hidden self-center text-ink-muted sm:block">→</span>
        <Step
          n={2}
          title={`Context: ${ctx.label}`}
          sub={noStack ? ctx.sub : `${ctx.sub} · confirmed uptrend`}
          help={`Re-checks each survivor on ${timeframe === 'WEEK' ? 'weekly' : 'daily'} bars for the chosen context${noStack ? '' : ' plus a confirmed uptrend (EMA 18>50>100>200)'}, dropping names whose trend/backdrop doesn't fit a bounce. Narrows the base pool before the heavy bar-by-bar scan.`}
          state={stepState(['context'], ['scan', 'done'])}
          count={ctxCount}
        />
        {highQuality && (
          <>
            <span className="hidden self-center text-ink-muted sm:block">→</span>
            <Step
              n={3}
              title="High Quality"
              sub="RSI 40–60 · +10% over ~6 months"
              help="An extra screen keeping only a healthy pullback (daily RSI 40–60 — not a falling knife, not un-pulled-back) in a genuine momentum leader (up ≥10% over ~120 bars). Cuts the pool ~half toward the traits our win-rate board rewards, and eases the moomoo download quota the scan spends."
              state={stepState(['context'], ['scan', 'done'])}
              count={hqCount}
            />
          </>
        )}
        <span className="hidden self-center text-ink-muted sm:block">→</span>
        <Step
          n={highQuality ? 4 : 3}
          title="Recent Bounces"
          sub="LONG reversal + confirmation at the EMA, printed in the last 4 bars"
          help="Runs the Bounce detector bar-by-bar over the remaining names and keeps only those that printed a LONG reversal + confirmation right at an EMA within the last 4 bars — the ones still actionable now. Scanned in batches; use “Scan more” to continue down the list."
          state={stepState(['scan'], ['done'])}
          count={stage === 'done' || matches.length > 0 ? matches.length : null}
        />
      </div>

      {error && <ErrorNote className="mt-2">{error}</ErrorNote>}

      {(stage === 'done' || matches.length > 0) && (
        <div className="mt-4 space-y-3 border-t border-hairline pt-3">
          <BounceMatchList
            strategyId={strategyId}
            matches={matches}
            account={account}
            emptyText="No long support bounce in the scanned candidates at this context — try another EMA or scan more."
            onChart={(m) => setChart({ code: m.code, bounce: m, timeframe: timeframe as Timeframe })}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {codes.length > 0 && (
              <span className="text-xs font-semibold text-ink-2">
                {auto
                  ? `Auto-scanning… ${offset}/${totalToScan}`
                  : moreToScan
                    ? `${offset}/${totalToScan} scanned — “Scan next ${nextN}” or “Auto-scan” above to continue`
                    : `All ${offset} candidates scanned`}
              </span>
            )}
            <Hint className="text-xs">
              First-time scans download candles (~4 s per new stock, then cached forever —
              repeat runs are instant). Click 📈 for the annotated setup.
            </Hint>
          </div>
        </div>
      )}

      <StrategyChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}
