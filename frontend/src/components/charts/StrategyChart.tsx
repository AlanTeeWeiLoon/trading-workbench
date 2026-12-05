import { useEffect, useMemo, useRef, useState } from 'react'
import { useTicketLines } from './ticketLines'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type {
  BfbMatch,
  BounceMatch,
  CandlePoint,
  FsMatch,
  PricePoint,
  SetupStage,
  SetupState,
  ThirtyTurnMatch,
  Timeframe,
} from '../../types'
import {
  EMA_DASH,
  EMA_DEFS,
  MA_DEFS,
  SMA_DEFS,
  bounceEmaKey,
  emaSeries,
  isEma,
  smaSeries,
  testedSmaKeys,
  type EmaKey,
  type MaKey,
  type SmaKey,
} from '../../lib/sma'
import { macd, stochastic } from '../../lib/indicators'
import { useHints } from '../../lib/hints'
import { Hint } from '../ui/Hint'
import { SkeletonBar } from '../ui/Skeleton'
import { useIsCompact } from '../../lib/viewport'
import { CrosshairOverlay, crosshairCapture, type ChartGeom } from './ChartCrosshair'
import { priceAxis } from './Charts'
import { BOUNCE_CTX_LABEL, BOUNCE_PATTERN_LABEL, CTX_LABEL, EXE_LABEL, stochLabel } from '../../lib/setupRules'

// Local palette (mirrors Charts.tsx tokens)
const INK_MUTED = '#898781'
const HAIRLINE = '#2c2c2a'
const BASELINE = '#383835'
const SURFACE = '#1a1a19'
const UP = '#0ca30c'
const DOWN = '#d03b3b'
const WARN = '#fab219'
const BLUE = '#3987e5'
const CYAN = '#22b8cf' // double-bottom (force-bottom) annotation

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** '2026-07-14' -> "14 Jul"; '2026-07-14 09:30:00' -> "14 Jul 09:30". */
const fmtTick = (d: string) => {
  const [datePart, timePart] = d.split(' ')
  const [, m, day] = datePart.split('-')
  const md = `${Number(day)} ${MONTHS[Number(m) - 1] ?? m}`
  return timePart ? `${md} ${timePart.slice(0, 5)}` : md
}
const num = (v: number, dp = 2) => v.toLocaleString(undefined, { maximumFractionDigits: dp })

type BarKind = 'mother' | 'baby' | 'strike' | 'exe' | 'reversal' | 'confirm' | 'breakout' | null
interface Row {
  date: string
  o: number
  h: number
  l: number
  c: number
  hl: [number, number]
  sma20: number | null
  sma50: number | null
  sma100: number | null
  sma150: number | null
  sma200: number | null
  ema18?: number | null
  ema50?: number | null
  ema100?: number | null
  ema150?: number | null
  ema200?: number | null
  // BFB trend EMAs (20/40 aren't in the shared MA set) + oscillator series for
  // the criteria sub-panel (Stochastics 5,3,3 · MACD).
  ema20?: number | null
  ema40?: number | null
  ema30?: number | null // Thirty Turn's line
  stochK?: number | null
  stochD?: number | null
  macdLine?: number | null
  macdSig?: number | null
  kind: BarKind
}

/** Resample daily candles into ISO-week bars, dated at the last day of the
 *  week — identical to the backend `_weekly`, so annotation dates line up. */
function weekly(rows: { date: string; o: number; h: number; l: number; c: number }[]) {
  const out: typeof rows = []
  let key = ''
  for (const b of rows) {
    const d = new Date(b.date + 'T00:00:00Z')
    // ISO week key
    const day = (d.getUTCDay() + 6) % 7
    const thu = new Date(d)
    thu.setUTCDate(d.getUTCDate() - day + 3)
    const wk = `${thu.getUTCFullYear()}-${Math.ceil(((+thu - +new Date(Date.UTC(thu.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7)}`
    if (wk === key) {
      const last = out[out.length - 1]
      last.h = Math.max(last.h, b.h)
      last.l = Math.min(last.l, b.l)
      last.c = b.c
      last.date = b.date
    } else {
      key = wk
      out.push({ ...b })
    }
  }
  return out
}

/** Custom candlestick body+wick. Recharts gives us the pixel box for the
 *  [low, high] range bar; we place the open/close body inside it. */
function Candle(props: any) {
  const { x, y, width, height, payload } = props as {
    x: number
    y: number
    width: number
    height: number
    payload: Row
  }
  const { o, h, l, c, kind } = payload
  if (h == null || l == null) return null
  const range = h - l
  const scale = range > 0 ? height / range : 0
  const yFor = (v: number) => y + (h - v) * scale
  const cx = x + width / 2
  const up = c >= o
  const color = up ? UP : DOWN
  const bodyW = Math.max(2.5, width * 0.62)
  const bodyTop = yFor(Math.max(o, c))
  const bodyH = Math.max(1.2, yFor(Math.min(o, c)) - bodyTop)
  const outline =
    kind === 'mother' || kind === 'reversal'
      ? BLUE
      : kind === 'exe' || kind === 'confirm' || kind === 'breakout'
        ? WARN
        : kind === 'strike'
          ? DOWN
          : null
  return (
    <g>
      {kind && kind !== 'baby' && (
        // faint full-height column tint to spotlight the formation bars
        <rect x={x} y={0} width={width} height={9999} fill={outline ?? INK_MUTED} opacity={0.06} />
      )}
      <line x1={cx} x2={cx} y1={y} y2={y + height} stroke={color} strokeWidth={1} />
      <rect
        x={cx - bodyW / 2}
        y={bodyTop}
        width={bodyW}
        height={bodyH}
        fill={color}
        stroke={outline ?? color}
        strokeWidth={outline ? 1.6 : 0}
      />
    </g>
  )
}


/** The bar's move vs the previous bar's close: "+2.35% (+$0.44)". */
function BarChange({ prev, close, up, down }: { prev: number | null | undefined; close: number; up: string; down: string }) {
  if (prev == null || !(prev > 0)) return null
  const d = close - prev
  const pct = (d / prev) * 100
  const sign = d > 0 ? '+' : d < 0 ? '\u2212' : ''
  return (
    <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-white/10 pt-1 tabular-nums">
      <span className="text-ink-muted">Change</span>
      <span className="font-semibold" style={{ color: d >= 0 ? up : down }}>
        {sign}
        {Math.abs(pct).toFixed(2)}% <span className="font-normal opacity-80">({sign}{Math.abs(d).toFixed(2)})</span>
      </span>
    </div>
  )
}

function TooltipBox({ active, payload, rows }: any) {
  if (!active || !payload?.length) return null
  const r: Row = payload[0].payload
  return (
    <div
      style={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}` }}
      className="rounded-lg px-3 py-2 text-xs"
    >
      <div className="mb-1 font-semibold text-ink">{r.date}</div>
      {/* OHLC tinted by the bar's direction (up = green, down = red), matching
          the candle body — the TradingView/moomoo convention. Labels stay muted. */}
      <div
        className="grid grid-cols-2 gap-x-3 tabular-nums font-semibold"
        style={{ color: r.c >= r.o ? UP : DOWN }}
      >
        <span>
          <span className="text-ink-muted">O</span> {num(r.o)}
        </span>
        <span>
          <span className="text-ink-muted">H</span> {num(r.h)}
        </span>
        <span>
          <span className="text-ink-muted">L</span> {num(r.l)}
        </span>
        <span>
          <span className="text-ink-muted">C</span> {num(r.c)}
        </span>
      </div>
      {(() => {
        const i = (rows as Row[] | undefined)?.findIndex((x) => x.date === r.date) ?? -1
        return i > 0 ? <BarChange prev={rows[i - 1].c} close={r.c} up={UP} down={DOWN} /> : null
      })()}
      {r.kind && r.kind !== 'baby' && (
        <div className="mt-1 uppercase tracking-wide text-ink-muted">{r.kind} bar</div>
      )}
    </div>
  )
}

/** The read-out chip on the pre-drawn measure box (mirrors the interactive
 *  Measure tool): the price move in $ and %, and the calendar span, sitting just
 *  outside the box on the side the move went so it never covers the bars. */
function MeasureBoxLabel(props: any) {
  const { viewBox, move, pct, span, up } = props
  if (!viewBox) return null
  const { x, y, width, height } = viewBox as { x: number; y: number; width: number; height: number }
  if (![x, y, width, height].every(Number.isFinite)) return null
  const color = up ? UP : DOWN
  const l1 = `${up ? '+' : ''}${num(move)}  (${up ? '+' : ''}${pct.toFixed(2)}%)`
  const l2 = span
  const w = Math.max(l1.length, l2.length) * 5.9 + 14
  const cx = x + width / 2 - w / 2
  const cy = up ? y - 34 : y + height + 4
  return (
    <g pointerEvents="none">
      <rect x={cx} y={cy} width={w} height={30} rx={4} fill={SURFACE} stroke={color} />
      <text x={cx + 7} y={cy + 12} fontSize={10.5} fontWeight={700} fill={color}>{l1}</text>
      <text x={cx + 7} y={cy + 24} fontSize={10} fill={INK_MUTED}>{l2}</text>
    </g>
  )
}


// The reversal-shape name, highlighted and linked to its Learn reference page so
// you can see (and open) exactly which of the four EMA-test shapes was traded.
function BounceShapeLink({ pattern }: { pattern: string }) {
  const label = BOUNCE_PATTERN_LABEL[pattern] ?? pattern
  return (
    <a
      href={`#/learn/patterns/bounce/${pattern.toLowerCase()}`}
      title={`Learn the ${label} shape`}
      className="font-semibold underline decoration-dotted decoration-1 underline-offset-2 hover:decoration-solid"
      style={{ color: '#46b3a3' }}
    >
      {label}
    </a>
  )
}
/** A key fact of the setup as a chip (timeframe, tested EMA) — the things a
 *  reader must not miss, so they're not buried in the grey caption. */
function KeyChip({ color, title, children }: { color: string; title?: string; children: React.ReactNode }) {
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide md:text-xs"
      style={{ color, borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)` }}
    >
      {children}
    </span>
  )
}
const CAL = 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4'
const ChipIcon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)
const TF_LABEL: Record<string, string> = {
  '15m': '15-min',
  '30m': '30-min',
  '60m': '60-min',
  DAY: 'daily',
  WEEK: 'weekly',
}

function Check({
  ok,
  active,
  color,
  children,
}: {
  ok: boolean
  active?: boolean // its criteria-overlay chip is toggled on → highlight the line
  color?: string
  children: React.ReactNode
}) {
  // px/-mx is applied always (transparent by default) so toggling the highlight
  // only changes colour — the text never reflows.
  return (
    <li
      className={`-mx-1.5 flex items-baseline gap-2 rounded-md px-1.5 transition-colors`}
      style={active && color ? { backgroundColor: `${color}24`, boxShadow: `inset 2px 0 0 ${color}` } : undefined}
    >
      <span className={ok ? 'text-up' : 'text-ink-muted'}>{ok ? '✓' : '•'}</span>
      <span className={active ? 'text-ink' : ok ? 'text-ink-2' : 'text-ink-muted'}>{children}</span>
    </li>
  )
}

const STAGE_BADGE: Record<string, { label: string; color: string }> = {
  ARMED: { label: '● Armed — waiting for the EXE bar', color: WARN },
  WATCHING: { label: '○ Watching — coil forming', color: BLUE },
}

/** Unified annotation shared by a full TRIGGERED match and a still-forming
 *  setup: the geometry common to both (mother coil, strike, double bottom).
 *  `full` is true only for a completed match (which also carries the entry /
 *  stop / target plan). */
interface Annotation {
  full: boolean
  stage: SetupStage
  mother_date: string
  mother_high: number | null
  mother_low: number | null
  strike_date: string | null
  strike_low: number | null
  exe_date: string | null
  contexts: string[]
  prior_low: number | null
  prior_low_date: string | null
}

/** Candlestick chart of one stock. When a Force Strike `match` is supplied the
 *  formation is annotated: action zone, mother / strike / EXE bars, the
 *  20/50/200 SMAs, and the entry / stop / 2R-target levels. A still-forming
 *  `setup` (ARMED / WATCHING) is drawn with a lighter annotation (mother coil +
 *  strike, no entry plan yet). Without either it is a plain candlestick + SMA
 *  chart (e.g. eyeballing a screener result). */
export function StrategyChart({
  candles,
  match,
  setup,
  bounce,
  bfb,
  tt,
  timeframe = 'DAY',
  planOverride,
  measure,
  loading,
  code,
}: {
  /** The ticker: a floating order ticket for it draws its levels here. */
  code?: string
  candles: CandlePoint[] | null
  match?: FsMatch
  setup?: SetupState
  bounce?: BounceMatch // Bounce strategy annotation (EMAs + reversal/confirmation)
  bfb?: BfbMatch // Breakout From Base annotation (resistance + breakout candle)
  tt?: ThirtyTurnMatch // Thirty Turn annotation (EMA30 test + Turn-Up Day)
  timeframe?: Timeframe
  // When opened from a backtest trade: draw THAT run's entry/stop/target (its
  // Target R) instead of the signal's textbook default.
  planOverride?: { entry: number; stop: number; target: number | null; rLabel: string; note?: string }
  // A pre-drawn measure box (the Source Accuracy chart uses it to mark a call's
  // entry → resolved move over the days it took), rendered like the interactive
  // Measure tool: a shaded box from (date1, price1) to (date2, price2) with the
  // move + span read-out. Frames the view around itself when there's no other
  // annotation.
  measure?: { date1: string; price1: number; date2: string; price2: number }
  loading: boolean
}) {
  // Phones: level labels move inside the plot (top-left of each line) so they
  // stop printing over the price axis, and the right margin they needed goes.
  const compact = useIsCompact()
  const lvlPos = compact ? 'insideTopLeft' : 'right'
  const lvlFont = compact ? 9 : 10
  const hints = useHints()
  // Normalize match / setup into one annotation for the shared geometry.
  const an: Annotation | null = useMemo(() => {
    if (bounce || bfb || tt) return null // these have their own annotation paths
    if (match)
      return {
        full: true,
        stage: 'TRIGGERED',
        mother_date: match.mother_date,
        mother_high: match.mother_high,
        mother_low: match.mother_low,
        strike_date: match.strike_date,
        strike_low: match.strike_low,
        exe_date: match.exe_date,
        contexts: match.contexts,
        prior_low: match.prior_low,
        prior_low_date: match.prior_low_date,
      }
    if (setup && setup.mother_date)
      return {
        full: false,
        stage: setup.stage,
        mother_date: setup.mother_date,
        mother_high: setup.mother_high,
        mother_low: setup.mother_low,
        strike_date: setup.strike_date,
        strike_low: setup.strike_low,
        exe_date: null,
        contexts: setup.contexts,
        prior_low: setup.prior_low,
        prior_low_date: setup.prior_low_date,
      }
    return null
  }, [match, setup, bounce, bfb, tt])
  const annKey = an
    ? `${an.mother_date}:${an.stage}`
    : bounce
      ? `bounce:${bounce.confirm_date}:${bounce.direction}`
      : bfb
        ? `bfb:${bfb.breakout_date}`
        : tt
          ? `tt:${tt.signal_date}`
          : measure
          ? `measure:${measure.date1}:${measure.date2}`
          : null
  const tf = bounce
    ? (bounce.timeframe as Timeframe)
    : bfb
      ? (bfb.timeframe as Timeframe)
      : tt
        ? (tt.timeframe as Timeframe)
        : match
        ? (match.timeframe as Timeframe)
        : setup
          ? (setup.timeframe as Timeframe)
          : timeframe
  const { rows, focus } = useMemo<{ rows: Row[]; focus: { start: number; count: number } }>(() => {
    let base = (candles ?? [])
      .filter((c) => c.open != null && c.high != null && c.low != null && c.close != null)
      .map((c) => ({
        date: c.time,
        o: c.open as number,
        h: c.high as number,
        l: c.low as number,
        c: c.close as number,
      }))
    if (tf === 'WEEK') base = weekly(base)
    const closes = base.map((b) => b.c)
    const sv: Record<SmaKey, (number | null)[]> = {
      sma20: smaSeries(closes, 20),
      sma50: smaSeries(closes, 50),
      sma100: smaSeries(closes, 100),
      sma150: smaSeries(closes, 150),
      sma200: smaSeries(closes, 200),
    }
    // Both families always, so either can be toggled on whatever the
    // annotation is — a Force Strike setup is still worth eyeballing against
    // the EMAs, and vice versa.
    const ev: Record<EmaKey, (number | null)[]> = {
      ema18: emaSeries(closes, 18),
      ema50: emaSeries(closes, 50),
      ema100: emaSeries(closes, 100),
      ema150: emaSeries(closes, 150),
      ema200: emaSeries(closes, 200),
    }
    // Criteria oscillators + BFB trend EMAs, computed only for the annotation
    // that uses them (matches each detector's parameters exactly).
    const e20 = bfb || tt ? emaSeries(closes, 20) : null
    const e30 = tt ? emaSeries(closes, 30) : null
    const e40 = bfb ? emaSeries(closes, 40) : null
    const stoch = bounce ? stochastic(base.map((b) => ({ h: b.h, l: b.l, c: b.c }))) : null
    const mac = bounce
      ? macd(closes, 50, 100, 9) // Bounce's MACD_OK filter
      : bfb
        ? macd(closes, 12, 26, 9) // BFB's MOM_MACD filter
        : null
    // Anchor the right edge on the EXE bar (full match) or the strike (a still-
    // forming setup that has sprung the trap); null while only coiling.
    const rightDate = bounce
      ? bounce.confirm_date
      : bfb
        ? bfb.breakout_date
        : tt
          ? tt.signal_date
          : an
            ? an.exe_date ?? an.strike_date
            : measure
              ? measure.date2
              : null
    const all: Row[] = base.map((b, i) => {
      let kind: BarKind = null
      if (bounce) {
        if (b.date === bounce.reversal_date) kind = 'reversal'
        else if (b.date === bounce.confirm_date) kind = 'confirm'
      } else if (bfb) {
        if (b.date === bfb.breakout_date) kind = 'breakout'
      } else if (tt) {
        if (b.date === tt.signal_date) kind = 'confirm'
        else if (b.date === tt.touch_date) kind = 'reversal'
      } else if (an && an.mother_high != null && an.mother_low != null) {
        const inside = b.h <= an.mother_high && b.l >= an.mother_low
        if (an.exe_date && b.date === an.exe_date) kind = 'exe'
        else if (an.strike_date && b.date === an.strike_date && b.l < an.mother_low) kind = 'strike'
        else if (b.date === an.mother_date) kind = 'mother'
        // Babies are the inside bars AFTER the mother, up to the strike (the
        // detector stops at the first non-inside bar); while still coiling with
        // no strike yet, every inside bar after the mother is a baby.
        else if (
          b.date > an.mother_date &&
          (an.strike_date ? b.date < an.strike_date : true) &&
          inside
        )
          kind = 'baby'
      }
      return {
        ...b,
        hl: [b.l, b.h] as [number, number],
        sma20: sv.sma20[i],
        sma50: sv.sma50[i],
        sma100: sv.sma100[i],
        sma150: sv.sma150[i],
        sma200: sv.sma200[i],
        ema18: ev.ema18[i],
        ema50: ev.ema50[i],
        ema100: ev.ema100[i],
        ema150: ev.ema150[i],
        ema200: ev.ema200[i],
        ema20: e20 ? e20[i] : null,
        ema40: e40 ? e40[i] : null,
        ema30: e30 ? e30[i] : null,
        stochK: stoch ? stoch.k[i] : null,
        stochD: stoch ? stoch.d[i] : null,
        macdLine: mac ? mac.line[i] : null,
        macdSig: mac ? mac.signal[i] : null,
        kind,
      }
    })
    // With an annotation, zoom to ~16 bars before the anchor bar; else last ~70.
    // BFB's "left" is the base start (up to ~180 bars back), so the whole base
    // is on screen with a little room before it.
    const leftDate = bounce
      ? bounce.reversal_date
      : bfb
        ? bfb.base_start_date
        : tt
          ? tt.touch_date
          : an
            ? an.mother_date
            : measure
              ? measure.date1
              : undefined
    const mi = leftDate ? all.findIndex((r) => r.date === leftDate) : -1
    const focusFrom = mi >= 0 ? Math.max(0, mi - (bfb ? 8 : 16)) : Math.max(0, all.length - 70)
    let from = focusFrom
    // Force-bottom: pull the window back so the FIRST bottom is on screen.
    if (an?.prior_low_date) {
      const pi = all.findIndex((r) => r.date === an.prior_low_date)
      if (pi >= 0) from = Math.min(from, Math.max(0, pi - 3))
    }
    // Cap the right edge a little past the anchor so a HISTORICAL formation is
    // shown at a readable scale (the setup + its outcome), not formation→today
    // and not so far that a big post-move squashes the pattern. A still-coiling
    // setup has no anchor, so it runs to the latest bar.
    const ei = rightDate ? all.findIndex((r) => r.date === rightDate) : -1
    const to = ei >= 0 ? Math.min(all.length, ei + 10) : all.length
    // Widen the LEFT edge so the criteria-overlay markers that live in prior
    // history (wave pivots, EMA touches, resistance touches) are inside the
    // range and reveal on zoom-out / toggle. `focus` stays the tight formation
    // view the chart opens on, so the default look is unchanged.
    const critDates: string[] = [
      ...(bounce?.wave_pivots ?? []).map((p) => p.date),
      ...(bounce?.ema_touches ?? []).map((p) => p.date),
      ...(bfb?.resistance_touches ?? []).map((p) => p.date),
    ]
    for (const d of critDates) {
      const idx = all.findIndex((r) => r.date === d)
      if (idx >= 0) from = Math.min(from, Math.max(0, idx - 2))
    }
    const rows = all.slice(from, to)
    return { rows, focus: { start: focusFrom - from, count: Math.max(1, to - focusFrom) } }
  }, [candles, an, bounce, bfb, tt, tf, measure])

  const isFb = !!(
    an &&
    an.contexts.includes('FORCE_BOTTOM') &&
    an.prior_low != null &&
    an.prior_low_date
  )

  // Read-out for the pre-drawn measure box: the price move and how long it took
  // to resolve. The span is counted in TRADING days (bars between the two dates),
  // NOT calendar days — the scoring horizon (5d / 10d / 21d) is in trading days,
  // so counting calendar days here would read inconsistently against it (a call
  // that resolved in 2 trading days across a weekend must not say "4 days"). A
  // call resolves at the FIRST barrier touch, so this span is usually shorter
  // than the horizon cap. Falls back to calendar days only if a date isn't a bar
  // in the loaded series.
  const measureInfo = useMemo(() => {
    if (!measure) return null
    const move = measure.price2 - measure.price1
    const pct = measure.price1 ? (move / measure.price1) * 100 : 0
    const i1 = rows.findIndex((r) => r.date === measure.date1)
    const i2 = rows.findIndex((r) => r.date === measure.date2)
    let span: string
    if (i1 >= 0 && i2 >= 0) {
      const n = Math.abs(i2 - i1)
      span = `${n} trading day${n === 1 ? '' : 's'}`
    } else {
      const d1 = new Date(measure.date1.slice(0, 10))
      const d2 = new Date(measure.date2.slice(0, 10))
      const n = Math.abs(Math.round((+d2 - +d1) / 86400000))
      span = `${n} day${n === 1 ? '' : 's'}`
    }
    return { move, pct, span, up: move >= 0 }
  }, [measure, rows])

  // A view window over `rows` (the fixed range this chart provides). null = fit
  // (all bars = max zoom-out). Zooming in rescales the Y axis to the setup so
  // the trade levels stop crowding. Wheel = zoom, drag = pan.
  const MIN_BARS = 8
  // The chart opens on the tight formation `focus`; `null` = fit (the whole
  // widened range, so the historical criteria markers come into view).
  const focusView = () => (focus.count < rows.length ? { ...focus } : null)
  const [view, setView] = useState<{ start: number; count: number } | null>(focusView)
  // Both families are available; only the line(s) the signal actually tests
  // are shown by default (see the `visible` effect below).
  const maDefs = MA_DEFS
  // Per-MA visibility. Default: show ONLY the MA(s) this signal tests (from
  // its contexts / the bounced EMA); the rest hidden until toggled on.
  const [visible, setVisible] = useState<Set<MaKey>>(new Set())
  // Which criteria overlays are drawn. Empty by default — a clean chart the
  // user reveals one criterion at a time (see the chip row).
  const [overlays, setOverlays] = useState<Set<string>>(new Set())
  useEffect(() => setView(focusView()), [annKey, tf, rows.length])
  useEffect(() => setOverlays(new Set()), [annKey, tf])
  useEffect(() => {
    if (bounce) {
      const k = bounceEmaKey(bounce.ema)
      setVisible(new Set(k ? [k] : []))
    } else if (tt) {
      // The trend stack's slower lines; EMA20 / EMA30 are drawn by the tt path.
      setVisible(new Set<MaKey>(['ema50', 'ema150'] as MaKey[]))
    } else if (bfb) {
      // BFB's 20/40 EMA aren't in the MA set; the resistance / entry / stop
      // lines carry the setup, so start with a clean chart (toggle SMAs on).
      setVisible(new Set())
    } else {
      setVisible(new Set(testedSmaKeys(an?.contexts)))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annKey])
  const toggleSma = (k: MaKey) =>
    setVisible((cur) => {
      const next = new Set(cur)
      next.has(k) ? next.delete(k) : next.add(k)
      return next
    })

  // Pan/zoom the view so `pts` (a criterion's markers) come into frame — used
  // when a criterion whose evidence sits back in history is toggled on.
  const revealPoints = (pts: PricePoint[]) => {
    const idxs = pts
      .map((p) => rows.findIndex((r) => r.date === p.date))
      .filter((i) => i >= 0)
    if (idxs.length === 0) return
    setView((cur) => {
      const base = cur ?? { start: 0, count: rows.length }
      let lo = Math.min(base.start, ...idxs)
      let hi = Math.max(base.start + base.count - 1, ...idxs)
      lo = Math.max(0, lo - 1)
      hi = Math.min(rows.length - 1, hi + 1)
      const count = hi - lo + 1
      return count >= rows.length ? null : { start: lo, count }
    })
  }
  const toggleOverlay = (key: string, pts: PricePoint[] = []) => {
    const enabling = !overlays.has(key)
    setOverlays((cur) => {
      const next = new Set(cur)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
    if (enabling && pts.length) revealPoints(pts)
  }

  const shown = useMemo(
    () => (view == null ? rows : rows.slice(view.start, view.start + view.count)),
    [rows, view],
  )
  const curCount = view?.count ?? rows.length
  const canZoomOut = view != null
  const canZoomIn = curCount > MIN_BARS

  // Live snapshot so the once-bound wheel/drag listeners never read stale state.
  const stateRef = useRef({ view, rows, an })
  stateRef.current = { view, rows, an }
  const chartRef = useRef<HTMLDivElement>(null)
  const geomRef = useRef<ChartGeom>(null)
  const dragRef = useRef<{ x: number; start: number } | null>(null)
  // A floating order ticket (Quick Trade) for this ticker: its lines, draggable.
  const ticket = useTicketLines(chartRef, geomRef, code)

  const formationCenter = (rs: Row[]) => {
    const left = bounce ? bounce.reversal_date : bfb ? bfb.base_start_date : tt ? tt.touch_date : an?.mother_date
    const anchor = bounce
      ? bounce.confirm_date
      : bfb
        ? bfb.breakout_date
        : tt
          ? tt.signal_date
          : an
            ? an.exe_date ?? an.strike_date
            : null
    const mi = left ? rs.findIndex((r) => r.date === left) : -1
    const ei = anchor ? rs.findIndex((r) => r.date === anchor) : -1
    return mi >= 0 && ei >= 0 ? (mi + ei) / 2 : rs.length / 2
  }
  const clampStart = (start: number, count: number, n: number) =>
    Math.max(0, Math.min(Math.round(start), n - count))
  // Button zoom: centered on the formation.
  const zoomBy = (factor: number) => {
    const n = rows.length
    const c = Math.max(MIN_BARS, Math.min(n, Math.round(curCount * factor)))
    setView(c >= n ? null : { count: c, start: clampStart(formationCenter(rows) - c / 2, c, n) })
  }
  const zoomIn = () => zoomBy(0.6)
  const zoomOut = () => zoomBy(1 / 0.6)

  // Wheel zoom (anchored under the cursor) needs a non-passive native listener
  // to preventDefault the page scroll; drag-pan uses React mouse handlers.
  useEffect(() => {
    const el = chartRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const { rows: rs, view: v } = stateRef.current
      const n = rs.length
      if (n <= MIN_BARS) return
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      const base = v ?? { start: 0, count: n }
      const c = Math.max(MIN_BARS, Math.min(n, Math.round(base.count * (e.deltaY < 0 ? 0.82 : 1 / 0.82))))
      if (c >= n) return setView(null)
      const anchorBar = base.start + frac * base.count
      setView({ count: c, start: clampStart(anchorBar - frac * c, c, n) })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // Re-bind once the chart div actually mounts: on first render `loading` is
    // true and the early return means chartRef is still null, so an empty-dep
    // effect would bind to nothing and the page would scroll instead of zoom.
  }, [loading, rows.length === 0])
  const onMouseDown = (e: React.MouseEvent) => {
    if (ticket.onMouseDown(e)) return // the ticket's line, not a pan
    const { view: v } = stateRef.current
    if (v) dragRef.current = { x: e.clientX, start: v.start }
  }
  const onMouseMove = (e: React.MouseEvent) => {
    if (chartRef.current && !dragRef.current) chartRef.current.style.cursor = ticket.hit(e.clientY) ? 'ns-resize' : ''
    const d = dragRef.current
    const { view: v, rows: rs } = stateRef.current
    if (!d || !v || !chartRef.current) return
    const rect = chartRef.current.getBoundingClientRect()
    const deltaBars = ((e.clientX - d.x) / rect.width) * v.count
    setView({ count: v.count, start: clampStart(d.start - deltaBars, v.count, rs.length) })
  }
  const endDrag = () => {
    dragRef.current = null
  }

  // LONG vs SHORT (bounce) — drives the direction-dependent overlays/labels.
  const long = bounce ? bounce.direction === 'LONG' : true

  const domain = useMemo(() => {
    const vals: number[] = []
    if (an) {
      if (an.strike_low != null) vals.push(an.strike_low)
      if (an.mother_high != null) vals.push(an.mother_high)
      if (an.mother_low != null) vals.push(an.mother_low)
    }
    if (match) {
      vals.push(match.close)
      if (!planOverride && match.target != null) vals.push(match.target)
    }
    if (bounce) {
      vals.push(bounce.entry, bounce.stop)
      if (!planOverride && bounce.target != null) vals.push(bounce.target)
    }
    if (tt) {
      vals.push(tt.entry, tt.stop, tt.pullback_low)
      if (!planOverride) vals.push(tt.target)
    }
    if (bfb) {
      vals.push(bfb.entry, bfb.stop, bfb.resistance, bfb.base_low)
      if (!planOverride && bfb.target != null) vals.push(bfb.target)
    }
    // Backtest-trade override: fit the y-scale to the run's actual plan levels.
    if (planOverride) {
      vals.push(planOverride.entry, planOverride.stop)
      if (planOverride.target != null) vals.push(planOverride.target)
    }
    // The ATR risk envelope (entry ± 1–1.5 ATR) can sit just past the stop.
    if (bounce && bounce.atr != null && overlays.has('risk')) {
      const a = bounce.atr
      vals.push(long ? bounce.entry - 1.5 * a : bounce.entry + 1.5 * a)
    }
    for (const r of shown) {
      vals.push(r.l, r.h)
      // Only VISIBLE MAs affect the scale, so a hidden long MA never squashes
      // the candles.
      for (const d of maDefs) {
        const v = r[d.key as MaKey]
        if (visible.has(d.key as MaKey) && v != null) vals.push(v)
      }
    }
    // ...and the floating ticket's levels (not while one is being dragged)
    if (ticket.here && !ticket.dragging)
      for (const v of [ticket.here.entry, ticket.here.stop, ticket.here.target]) if (v != null && v > 0) vals.push(v)
    const lo = Math.min(...vals)
    const hi = Math.max(...vals)
    const pad = (hi - lo) * 0.04 || 1
    return [lo - pad, hi + pad] as [number, number]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, an, match, bounce, bfb, tt, visible, maDefs, overlays, long, planOverride, ticket.here, ticket.dragging])

  // Nice round price ticks fitted to the framed domain (see priceAxis).
  const yAxis = useMemo(() => priceAxis(domain[0], domain[1]), [domain])

  const hasSma = (k: MaKey) => shown.some((r) => r[k] != null)
  const testedKeys = new Set<MaKey>(
    bounce ? [bounceEmaKey(bounce.ema)].filter((k): k is EmaKey => k != null) : testedSmaKeys(an?.contexts),
  )
  const risk = planOverride
    ? Math.abs(planOverride.entry - planOverride.stop)
    : match
      ? match.close - match.strike_low
      : bounce
        ? Math.abs(bounce.entry - bounce.stop)
        : bfb
          ? Math.abs(bfb.entry - bfb.stop)
          : tt
            ? Math.abs(tt.entry - tt.stop)
            : 0
  const rr =
    match && match.target != null && risk > 0 ? (match.target - match.close) / risk : null

  // Bounce Aggressive enters at the confirmation CLOSE with the stop at the
  // reversal low — not the standard buy-stop above the confirmation. Detect it
  // from the actual trade levels (the plan override): an entry that sits BELOW
  // the buy-stop (long) / ABOVE the sell-stop (short) can only be the close
  // entry, so the plan labels below can name the right entry & stop.
  const bounceAggressive =
    !!bounce &&
    !!planOverride &&
    (bounce.direction === 'LONG'
      ? planOverride.entry < bounce.entry - 1e-6
      : planOverride.entry > bounce.entry + 1e-6)

  // Reward (entry→target, green) and risk (entry→stop, red) highlight bands — the
  // same visual language as the backtest chart's trade zones. A setup has no exit
  // bar, so these are full-width bands showing the plan's forward reward/risk
  // envelope rather than a fixed entry→exit window.
  const plan = planOverride
    ? { entry: planOverride.entry, stop: planOverride.stop, target: planOverride.target }
    : match
      ? { entry: match.close, stop: match.strike_low, target: match.target }
      : bounce
        ? { entry: bounce.entry, stop: bounce.stop, target: bounce.target }
        : bfb
          ? { entry: bfb.entry, stop: bfb.stop, target: bfb.target }
          : tt
            ? { entry: tt.entry, stop: tt.stop, target: tt.target }
            : null

  // --- criteria overlays: one toggle chip per MET criterion, each drawing its
  // own markers on the price panel (or the oscillator sub-panel). All off by
  // default so the chart opens clean; the trade PLAN lines stay always-on. ---
  const crits: { key: string; label: string; color: string; pts?: PricePoint[] }[] = []
  if (bounce) {
    const has = (c: string) => bounce.contexts.includes(c)
    if (has('TREND_STACKED'))
      crits.push({ key: 'trend', label: long ? 'Uptrend EMA stack' : 'Downtrend EMA stack', color: '#7f9db9' })
    crits.push({ key: 'emaTest', label: 'Reversal tests the EMA', color: BLUE })
    crits.push({ key: 'confirm', label: long ? 'Confirm > reversal body' : 'Confirm < reversal body', color: WARN })
    if (has('WAVE_TREND') && bounce.wave_pivots.length >= 2)
      crits.push({ key: 'wave', label: long ? 'Higher lows' : 'Lower highs', color: CYAN, pts: bounce.wave_pivots })
    if (has('EMA_TESTED_2X') && bounce.ema_touches.length)
      crits.push({ key: 'emaTouch', label: `EMA tested ${bounce.ema_touches.length}×`, color: '#46b3a3', pts: bounce.ema_touches })
    if (has('RISK_1_1p5_ATR') && bounce.atr != null)
      crits.push({ key: 'risk', label: '1R in 1–1.5 ATR', color: DOWN })
    if (has('STOCH_OS') || has('STOCH_OB'))
      crits.push({ key: 'stoch', label: long ? 'Stochastics oversold' : 'Stochastics overbought', color: '#c264d4' })
    if (has('MACD_OK')) crits.push({ key: 'macd', label: 'MACD 50,100,9', color: BLUE })
  } else if (match) {
    crits.push({ key: 'coil', label: 'Mother coil / action zone', color: BLUE })
    if (isFb) crits.push({ key: 'dbl', label: 'Double bottom (1→2)', color: CYAN })
    const testLabels = match.contexts.filter((c) => c.startsWith('TEST_')).map((c) => CTX_LABEL[c] ?? c)
    if (testLabels.length) crits.push({ key: 'ctxSma', label: testLabels.join(' / '), color: WARN })
  } else if (bfb) {
    crits.push({ key: 'base', label: 'Base / resistance', color: BLUE })
    if (bfb.resistance_touches.length)
      crits.push({ key: 'resTouch', label: `${bfb.touches}× resistance touches`, color: CYAN, pts: bfb.resistance_touches })
    if (bfb.contexts.includes('UPTREND_EMA')) crits.push({ key: 'trend', label: 'Uptrend 20/40 EMA', color: '#7f9db9' })
    if (bfb.contexts.includes('MOM_MACD')) crits.push({ key: 'macd', label: 'MACD momentum', color: BLUE })
  }
  const showOsc = overlays.has('stoch') || overlays.has('macd')
  const on = (k: string) => overlays.has(k)
  const critColor = (k: string) => crits.find((c) => c.key === k)?.color
  // Props to link a "Criteria met" text line to its overlay chip: the line
  // highlights (bg + left accent in the chip's colour) while the chip is on.
  const hl = (k: string) => ({ active: on(k), color: critColor(k) })

  if (loading) return <SkeletonBar className="h-[min(30rem,56vh)] w-full md:h-[30rem]" />
  if (rows.length === 0)
    return <p className="py-16 text-center text-sm text-ink-muted">No candle data available.</p>

  return (
    <div className="space-y-2.5 md:space-y-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] md:text-xs">
        {bounce ? (
          <span
            className={`rounded border px-2 py-0.5 font-bold uppercase ${
              bounce.direction === 'LONG' ? 'border-up/50 text-up' : 'border-down/50 text-down'
            }`}
          >
            {bounce.direction === 'LONG' ? '▲ Long bounce' : '▼ Short bounce'}
          </span>
        ) : bfb ? (
          <span className="rounded border border-up/50 px-2 py-0.5 font-bold uppercase text-up">
            ▲ Breakout From Base
          </span>
        ) : tt ? (
          <span className="rounded border border-up/50 px-2 py-0.5 font-bold uppercase text-up">
            ▲ Thirty Turn
          </span>
        ) : match ? (
          <span className="rounded border border-up/50 px-2 py-0.5 font-bold uppercase text-up">
            ▲ Long signal
          </span>
        ) : an && STAGE_BADGE[an.stage] ? (
          <span
            className="rounded border px-2 py-0.5 font-bold uppercase"
            style={{
              color: STAGE_BADGE[an.stage].color,
              borderColor: `${STAGE_BADGE[an.stage].color}80`,
            }}
          >
            {STAGE_BADGE[an.stage].label}
          </span>
        ) : null}
        {/* timeframe: weekly / intraday stand out; daily is the default */}
        <KeyChip color={tf === 'DAY' ? '#9ca3af' : 'var(--color-brand)'} title={`Each candle is one ${TF_LABEL[tf]?.toLowerCase() ?? tf} bar`}>
          <ChipIcon d={CAL} />
          {TF_LABEL[tf] ?? tf}
        </KeyChip>
        {bounce && (
          <KeyChip color={BLUE} title={`The setup tested the ${bounce.ema.replace('EMA', '')}-period EMA at ${num(bounce.ema_value)}`}>
            <ChipIcon d="M3 17c4-1 6-6 9-9s6-3 9-4" />
            {bounce.ema.replace('EMA', '')} EMA
          </KeyChip>
        )}
        <span className="text-ink-muted">
          {bounce
            ? (
                <>
                  <BounceShapeLink pattern={bounce.pattern} /> · confirmed{' '}
                  <span className="font-semibold text-ink-2">{bounce.confirm_date}</span>
                </>
              )
            : bfb
              ? `${bfb.base_bars}-bar base · ${bfb.touches} touches · broke out ${bfb.breakout_date}`
              : tt
                ? `tested EMA30 ${tt.touch_date} · turned up ${tt.signal_date} · ${tt.off_high_pct}% under the high`
                : match
                ? `${match.bars_used} bars · EXE ${EXE_LABEL[match.exe_bar] ?? match.exe_bar} on ${match.exe_date}`
                : an?.strike_date
                  ? `strike ${an.strike_date}`
                  : ''}
        </span>
        {rows.length > MIN_BARS && (
          <div className="ml-auto inline-flex items-center gap-1">
            <Hint as="span" className="mr-1 hidden text-[11px] sm:inline">
              scroll to zoom · drag to pan
            </Hint>
            <ZoomBtn label="Zoom Out" disabled={!canZoomOut} onClick={zoomOut}>
              −
            </ZoomBtn>
            <button
              type="button"
              onClick={() => setView(null)}
              disabled={!canZoomOut}
              className="cursor-pointer rounded border border-edge px-2 py-0.5 text-[12px] font-semibold text-ink-2 hover:text-ink disabled:cursor-default disabled:opacity-40"
              title="Fit the whole range"
            >
              Fit
            </button>
            <ZoomBtn label="Zoom In" disabled={!canZoomIn} onClick={zoomIn}>
              +
            </ZoomBtn>
          </div>
        )}
      </div>

      <div
        ref={chartRef}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={endDrag}
        onMouseLeave={endDrag}
        // Phones: as tall as fits (56% of the screen) rather than a fixed 30rem.
        className={`relative h-[min(30rem,56vh)] w-full select-none md:h-[30rem] ${view ? 'cursor-grab active:cursor-grabbing' : ''}`}
      >
        <ResponsiveContainer debounce={80}>
          <ComposedChart data={shown} margin={{ top: 8, right: compact ? 2 : 60, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={HAIRLINE} vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fill: INK_MUTED, fontSize: compact ? 10 : 11 }}
              tickLine={false}
              axisLine={{ stroke: BASELINE }}
              tickFormatter={fmtTick}
              minTickGap={40}
            />
            <YAxis
              orientation="right"
              domain={domain}
              tick={{ fill: INK_MUTED, fontSize: compact ? 10 : 11 }}
              tickLine={false}
              axisLine={false}
              width={compact ? 42 : 56}
              ticks={yAxis.ticks}
              tickFormatter={yAxis.fmt}
            />
            <Tooltip content={<TooltipBox rows={rows} />} />

            {/* Take-profit (entry→target, green) and stop-loss (entry→stop, red)
                highlight bands — mirrors the backtest chart. Drawn first so they
                sit behind the candles as a soft background wash. Full-width: a
                setup's plan is forward-looking, with no fixed exit bar. Each a
                DIRECT child (see the fragment note below). */}
            {plan && plan.target != null && (
              <ReferenceArea
                y1={plan.entry}
                y2={plan.target}
                fill={UP}
                fillOpacity={0.11}
                strokeOpacity={0}
                ifOverflow="hidden"
              />
            )}
            {plan && (
              <ReferenceArea
                y1={plan.entry}
                y2={plan.stop}
                fill={DOWN}
                fillOpacity={0.11}
                strokeOpacity={0}
                ifOverflow="hidden"
              />
            )}

            {/* Backtest-trade plan override: the run's actual entry / stop /
                target (its Target R). Replaces the signal's canonical plan lines
                below (each of those is gated on !planOverride). */}
            {planOverride && (
              <ReferenceLine
                y={planOverride.entry}
                stroke={BLUE}
                label={{ value: `Entry ${num(planOverride.entry)}`, position: lvlPos, fill: BLUE, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {planOverride && (
              <ReferenceLine
                y={planOverride.stop}
                stroke={DOWN}
                strokeDasharray="5 4"
                label={{ value: `Stop ${num(planOverride.stop)}`, position: lvlPos, fill: DOWN, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {planOverride && planOverride.target != null && (
              <ReferenceLine
                y={planOverride.target}
                stroke={UP}
                strokeDasharray="5 4"
                label={{ value: `${planOverride.rLabel} ${num(planOverride.target)}`, position: lvlPos, fill: UP, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}

            {/* NOTE: Recharts scans the chart's DIRECT children for reference
                components — a React fragment wrapper hides them, so each
                ReferenceArea/Line/Dot must be its own top-level child. */}
            {match && on('coil') && (
              <ReferenceArea
                x1={match.mother_date}
                x2={match.exe_date}
                y1={match.strike_low}
                y2={match.mother_high}
                fill={WARN}
                fillOpacity={0.07}
                stroke={WARN}
                strokeOpacity={0.3}
                strokeDasharray="3 3"
              />
            )}
            {match && on('coil') && (
              <ReferenceLine
                y={match.mother_high}
                stroke={BLUE}
                strokeDasharray="2 4"
                strokeOpacity={0.6}
                label={{ value: `Mother high ${num(match.mother_high)}`, position: 'insideTopLeft', fill: BLUE, fontSize: 10, fontWeight: 600 }}
              />
            )}
            {match && on('coil') && (
              <ReferenceLine y={match.mother_low} stroke={BLUE} strokeDasharray="2 4" strokeOpacity={0.6} />
            )}
            {/* FS context: the tested SMA the strike bounced from (chip 'ctxSma').
                The SMA line itself is toggled into `visible` by the chip. */}
            {match && on('ctxSma') && (
              <ReferenceLine
                y={match.strike_low}
                stroke={WARN}
                strokeDasharray="1 3"
                strokeOpacity={0.5}
                label={{ value: 'context test', position: 'insideBottomLeft', fill: WARN, fontSize: 10, fontWeight: 600 }}
              />
            )}
            {match && !planOverride && (
              <ReferenceLine
                y={match.close}
                stroke={BLUE}
                label={{ value: `Entry ${num(match.close)}`, position: lvlPos, fill: BLUE, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {match && !planOverride && (
              <ReferenceLine
                y={match.strike_low}
                stroke={DOWN}
                strokeDasharray="5 4"
                label={{ value: `Stop ${num(match.strike_low)}`, position: lvlPos, fill: DOWN, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {match?.target != null && !planOverride && (
              <ReferenceLine
                y={match.target}
                stroke={UP}
                strokeDasharray="5 4"
                label={{ value: `2R ${num(match.target)}`, position: lvlPos, fill: UP, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}

            {/* Still-forming setup (ARMED / WATCHING): the mother coil + strike,
                no entry plan yet. Each a direct child (see the fragment note). */}
            {an && !match && an.mother_high != null && an.mother_low != null && (
              <ReferenceArea
                {...(an.strike_date ? { x1: an.mother_date, x2: an.strike_date } : {})}
                y1={an.strike_low ?? an.mother_low}
                y2={an.mother_high}
                fill={WARN}
                fillOpacity={0.05}
                stroke={WARN}
                strokeOpacity={0.25}
                strokeDasharray="3 3"
              />
            )}
            {an && !match && an.mother_high != null && (
              <ReferenceLine
                y={an.mother_high}
                stroke={BLUE}
                strokeDasharray="2 4"
                strokeOpacity={0.7}
                label={{ value: `Mother high ${num(an.mother_high)}`, position: lvlPos, fill: BLUE, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {an && !match && an.mother_low != null && (
              <ReferenceLine
                y={an.mother_low}
                stroke={BLUE}
                strokeDasharray="2 4"
                strokeOpacity={0.7}
                label={{ value: `Mother low ${num(an.mother_low)}`, position: lvlPos, fill: BLUE, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {an && !match && an.strike_low != null && (
              <ReferenceLine
                y={an.strike_low}
                stroke={DOWN}
                strokeDasharray="5 4"
                label={{ value: `Strike ${num(an.strike_low)}`, position: lvlPos, fill: DOWN, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}

            {/* Bounce trade plan: entry stop-order, stop loss, 2.5R target. */}
            {bounce && !planOverride && (
              <ReferenceLine
                y={bounce.entry}
                stroke={BLUE}
                label={{ value: `Entry ${num(bounce.entry)}`, position: lvlPos, fill: BLUE, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {bounce && !planOverride && (
              <ReferenceLine
                y={bounce.stop}
                stroke={DOWN}
                strokeDasharray="5 4"
                label={{ value: `Stop ${num(bounce.stop)} (${bounce.stop_kind === 'SL2_REVERSAL' ? 'SL2' : 'SL1'})`, position: lvlPos, fill: DOWN, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {bounce?.target != null && !planOverride && (
              <ReferenceLine
                y={bounce.target}
                stroke={UP}
                strokeDasharray="5 4"
                label={{ value: `2.5R ${num(bounce.target)}`, position: lvlPos, fill: UP, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}

            {/* --- Bounce criteria overlays (each toggled by its chip) --------- */}
            {/* Reversal tested the EMA: a dot on the tested EMA at the reversal
                bar (the tested EMA line itself is shown by default). */}
            {bounce && on('emaTest') && (
              <ReferenceDot
                x={bounce.reversal_date}
                y={bounce.ema_value}
                r={5}
                fill={BLUE}
                stroke={SURFACE}
                strokeWidth={2}
                label={{ value: `tests ${bounce.ema.replace('EMA', '')} EMA`, position: long ? 'bottom' : 'top', fill: BLUE, fontSize: 10, fontWeight: 600 }}
              />
            )}
            {/* Confirmation cleared the reversal's extreme. */}
            {bounce && on('confirm') && (
              <ReferenceLine
                y={long ? bounce.reversal_high : bounce.reversal_low}
                stroke={WARN}
                strokeDasharray="4 3"
                strokeOpacity={0.8}
                label={{ value: `reversal ${long ? 'high' : 'low'} ${num(long ? bounce.reversal_high : bounce.reversal_low)}`, position: 'insideTopLeft', fill: WARN, fontSize: 10, fontWeight: 600 }}
              />
            )}
            {bounce && on('confirm') && (
              <ReferenceDot
                x={bounce.confirm_date}
                y={long ? bounce.reversal_high : bounce.reversal_low}
                r={5}
                fill={WARN}
                stroke={SURFACE}
                strokeWidth={2}
                label={{ value: long ? '▲ confirm' : '▼ confirm', position: long ? 'top' : 'bottom', fill: WARN, fontSize: 10, fontWeight: 700 }}
              />
            )}
            {/* Higher-lows / lower-highs: every swing pivot as a small dot; the
                last two (the ones the wave check compares) bigger + ①②, joined
                by a dashed connector. */}
            {bounce && on('wave') && bounce.wave_pivots.slice(0, -2).map((p, i) => (
              <ReferenceDot key={`wp${i}`} x={p.date} y={p.price} r={3} fill={CYAN} fillOpacity={0.5} stroke={SURFACE} strokeWidth={1} />
            ))}
            {bounce && on('wave') && bounce.wave_pivots.length >= 2 && (
              <ReferenceLine
                stroke={CYAN}
                strokeDasharray="4 3"
                strokeWidth={1.5}
                segment={[
                  { x: bounce.wave_pivots[bounce.wave_pivots.length - 2].date, y: bounce.wave_pivots[bounce.wave_pivots.length - 2].price },
                  { x: bounce.wave_pivots[bounce.wave_pivots.length - 1].date, y: bounce.wave_pivots[bounce.wave_pivots.length - 1].price },
                ]}
              />
            )}
            {bounce && on('wave') && bounce.wave_pivots.slice(-2).map((p, i) => (
              <ReferenceDot
                key={`wpk${i}`}
                x={p.date}
                y={p.price}
                r={6}
                fill={CYAN}
                stroke={SURFACE}
                strokeWidth={2}
                label={{ value: `${i === 0 ? '①' : '②'} ${num(p.price)}`, position: long ? 'bottom' : 'top', fill: CYAN, fontSize: 11, fontWeight: 700 }}
              />
            ))}
            {/* Prior EMA touches (the ≥2 tests that qualified EMA_TESTED_2X). */}
            {bounce && on('emaTouch') && bounce.ema_touches.map((p, i) => (
              <ReferenceDot key={`et${i}`} x={p.date} y={p.price} r={4} fill="#46b3a3" stroke={SURFACE} strokeWidth={1.5} />
            ))}
            {/* 1R sits inside the 1–1.5 ATR band (dashed guides around the stop). */}
            {bounce && on('risk') && bounce.atr != null && (
              <ReferenceLine
                y={long ? bounce.entry - bounce.atr : bounce.entry + bounce.atr}
                stroke={DOWN}
                strokeDasharray="1 3"
                strokeOpacity={0.55}
                label={{ value: '1 ATR', position: 'insideBottomRight', fill: DOWN, fontSize: 9, fontWeight: 600 }}
              />
            )}
            {bounce && on('risk') && bounce.atr != null && (
              <ReferenceLine
                y={long ? bounce.entry - 1.5 * bounce.atr : bounce.entry + 1.5 * bounce.atr}
                stroke={DOWN}
                strokeDasharray="1 3"
                strokeOpacity={0.55}
                label={{ value: '1.5 ATR', position: 'insideBottomRight', fill: DOWN, fontSize: 9, fontWeight: 600 }}
              />
            )}
            {/* Uptrend / downtrend EMA stack (18 > 50 > 100 > 200). */}
            {bounce && on('trend') && EMA_DEFS.filter((d) => d.key !== 'ema150').map((d) => (
              <Line key={`tr${d.key}`} dataKey={d.key} stroke={d.color} strokeWidth={1.2} strokeDasharray={EMA_DASH} dot={false} connectNulls name={d.short} isAnimationActive={false} />
            ))}

            {/* BFB: the base (support→resistance across the consolidation), the
                flat-top resistance, and the entry / stop / 2R plan. Each a
                direct child (see the fragment note above). */}
            {bfb && on('base') && (
              <ReferenceArea
                x1={bfb.base_start_date}
                x2={bfb.base_end_date}
                y1={bfb.base_low}
                y2={bfb.resistance}
                fill={BLUE}
                fillOpacity={0.06}
                stroke={BLUE}
                strokeOpacity={0.3}
                strokeDasharray="3 3"
              />
            )}
            {bfb && on('base') && (
              <ReferenceLine
                y={bfb.resistance}
                stroke={BLUE}
                label={{ value: `Resistance ${num(bfb.resistance)} · ${bfb.touches}×`, position: 'insideTopRight', fill: BLUE, fontSize: 10, fontWeight: 600 }}
              />
            )}
            {/* Each swing high that tagged the resistance (the ≥3 touches). */}
            {bfb && on('resTouch') && bfb.resistance_touches.map((p, i) => (
              <ReferenceDot key={`rt${i}`} x={p.date} y={p.price} r={5} fill={CYAN} stroke={SURFACE} strokeWidth={2} />
            ))}
            {/* Uptrend: the 20 & 40 EMA (drawn from the frontend series). */}
            {bfb && on('trend') && (
              <Line dataKey="ema20" stroke="#7f9db9" strokeWidth={1.2} dot={false} connectNulls name="E20" isAnimationActive={false} />
            )}
            {bfb && on('trend') && (
              <Line dataKey="ema40" stroke="#c98a2b" strokeWidth={1.2} strokeDasharray={EMA_DASH} dot={false} connectNulls name="E40" isAnimationActive={false} />
            )}
            {bfb && !planOverride && (
              <ReferenceLine
                y={bfb.entry}
                stroke={BLUE}
                strokeDasharray="2 4"
                label={{ value: `Entry ${num(bfb.entry)}`, position: lvlPos, fill: BLUE, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {bfb && !planOverride && (
              <ReferenceLine
                y={bfb.stop}
                stroke={DOWN}
                strokeDasharray="5 4"
                label={{ value: `Stop ${num(bfb.stop)} (1.5 ATR)`, position: lvlPos, fill: DOWN, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {/* Thirty Turn: EMA20 + the EMA30 it tests, the prior high the turn
                closed over, and the plan (unless a backtest run overrides it). */}
            {tt && (
              <Line dataKey="ema20" stroke="#7f9db9" strokeWidth={1.2} dot={false} connectNulls name="E20" isAnimationActive={false} />
            )}
            {tt && (
              <Line dataKey="ema30" stroke={BLUE} strokeWidth={2.4} dot={false} connectNulls name="E30" isAnimationActive={false} />
            )}
            {tt && (
              <ReferenceDot x={tt.signal_date} y={tt.prior_high} r={4} fill={WARN} stroke={SURFACE} strokeWidth={2} />
            )}
            {tt && !planOverride && (
              <ReferenceLine
                y={tt.entry}
                stroke={BLUE}
                strokeDasharray="2 4"
                label={{ value: `Entry ${num(tt.entry)}`, position: lvlPos, fill: BLUE, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {tt && !planOverride && (
              <ReferenceLine
                y={tt.stop}
                stroke={DOWN}
                strokeDasharray="5 4"
                label={{ value: `Stop ${num(tt.stop)} (−${tt.risk_pct}%)`, position: lvlPos, fill: DOWN, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {tt && !planOverride && (
              <ReferenceLine
                y={tt.target}
                stroke={UP}
                strokeDasharray="5 4"
                label={{ value: `2R ${num(tt.target)}`, position: lvlPos, fill: UP, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}
            {bfb?.target != null && !planOverride && (
              <ReferenceLine
                y={bfb.target}
                stroke={UP}
                strokeDasharray="5 4"
                label={{ value: `2R ${num(bfb.target)}`, position: lvlPos, fill: UP, fontSize: lvlFont, fontWeight: 600 }}
              />
            )}

            {/* Longest MA first so shorter ones draw on top. Each is a direct
                child (see the fragment note above). */}
            {[...maDefs].reverse().map((d) =>
              visible.has(d.key as MaKey) && hasSma(d.key as MaKey) ? (
                <Line
                  key={d.key}
                  dataKey={d.key}
                  stroke={d.color}
                  strokeWidth={1.2}
                  strokeDasharray={isEma(d.key as MaKey) ? EMA_DASH : undefined}
                  dot={false}
                  connectNulls
                  name={d.short}
                  isAnimationActive={false}
                />
              ) : null,
            )}

            <Bar dataKey="hl" shape={<Candle />} isAnimationActive={false} maxBarSize={16} />

            {/* Double bottom drawn LAST so the markers sit on top of the candles:
                the two lows (① prior swing low → ② strike). Each is a direct
                child (see the fragment note above). No horizontal support line —
                it just crowded the other levels. */}
            {isFb && on('dbl') && (
              <ReferenceDot
                x={an!.prior_low_date as string}
                y={an!.prior_low as number}
                r={7}
                fill={CYAN}
                stroke={SURFACE}
                strokeWidth={2}
                label={{ value: '① bottom 1', position: 'top', fill: CYAN, fontSize: 11, fontWeight: 700 }}
              />
            )}
            {isFb && on('dbl') && an!.strike_date != null && an!.strike_low != null && (
              <ReferenceDot
                x={an!.strike_date}
                y={an!.strike_low}
                r={7}
                fill={CYAN}
                stroke={SURFACE}
                strokeWidth={2}
                label={{ value: '② bottom 2', position: 'bottom', fill: CYAN, fontSize: 11, fontWeight: 700 }}
              />
            )}
            {/* Pre-drawn measure box (Source Accuracy): the call's entry →
                resolved move, shaded and labelled like the Measure tool. Drawn
                last so the box + read-out sit on top of the candles. A direct
                child (see the fragment note above). */}
            {measure && measureInfo && (
              <ReferenceArea
                x1={measure.date1}
                x2={measure.date2}
                y1={measure.price1}
                y2={measure.price2}
                fill={measureInfo.up ? UP : DOWN}
                fillOpacity={0.12}
                stroke={measureInfo.up ? UP : DOWN}
                strokeOpacity={0.6}
                ifOverflow="hidden"
                label={
                  <MeasureBoxLabel
                    move={measureInfo.move}
                    pct={measureInfo.pct}
                    span={measureInfo.span}
                    up={measureInfo.up}
                  />
                }
              />
            )}
            {/* The floating ticket's entry / stop / target: drag to edit it. */}
            {ticket.lines.map((l) => {
              const c = l.f === 'entry' ? '#e5e7eb' : l.f === 'stop' ? DOWN : UP
              const name = l.f === 'entry' ? (ticket.here?.long ? 'Buy' : 'Sell') : l.f === 'stop' ? 'Stop' : 'Target'
              return (
                <ReferenceLine
                  key={`ticket-${l.f}`}
                  y={l.price}
                  stroke={c}
                  strokeWidth={1.8}
                  strokeDasharray={l.f === 'entry' ? undefined : '7 3'}
                  ifOverflow="hidden"
                  label={{ value: `${name} ${num(l.price)} ↕`, position: compact ? 'insideBottomLeft' : 'insideBottomRight', fill: c, fontSize: lvlFont + 1, fontWeight: 700 }}
                />
              )
            })}
            {crosshairCapture(geomRef)}
          </ComposedChart>
        </ResponsiveContainer>
        <CrosshairOverlay boxRef={chartRef} geomRef={geomRef} fmt={(v) => num(v, 2)} axisSide="right" />
      </div>

      {/* Criteria toggles — one chip per MET criterion, each draws its markers
          on the chart. Off by default so the chart opens clean. */}
      {crits.length > 0 && (
        // Phones: one swipeable row instead of a wrapping block of chips.
        <div className="-mx-3 flex items-center gap-1.5 overflow-x-auto whitespace-nowrap px-3 pb-0.5 text-[11px] md:mx-0 md:flex-wrap md:overflow-visible md:whitespace-normal md:px-0 md:pb-0 md:text-[12px]">
          <span className="mr-1 shrink-0 font-medium uppercase tracking-wider text-ink-muted">
            <span className="md:hidden">Criteria</span>
            <span className="hidden md:inline">Show criteria</span>
          </span>
          {crits.map((c) => {
            const active = on(c.key)
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => toggleOverlay(c.key, c.pts)}
                title={active ? `Hide ${c.label}` : `Show ${c.label}`}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 transition ${
                  active ? 'text-ink' : 'border-edge text-ink-muted hover:text-ink-2'
                }`}
                style={active ? { backgroundColor: `${c.color}1f`, borderColor: c.color } : undefined}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: active ? c.color : BASELINE }} />
                {c.label}
              </button>
            )
          })}
          {overlays.size > 0 && (
            <button
              type="button"
              onClick={() => setOverlays(new Set())}
              className="ml-1 cursor-pointer text-ink-muted underline decoration-dotted underline-offset-2 hover:text-ink-2"
            >
              clear
            </button>
          )}
        </div>
      )}

      {/* Oscillator sub-panel — appears when a Stochastics / MACD chip is on.
          Shares `shown`, so it zooms & pans in lockstep with the price chart. */}
      {showOsc && (
        <div className="space-y-2 border-t border-hairline pt-2">
          {overlays.has('stoch') && bounce && (
            <OscPanel
              data={shown}
              kind="stoch"
              title="Stochastics (5,3,3)"
              legend={[{ c: '#c264d4', t: '%K' }, { c: '#7f9db9', t: '%D' }]}
            />
          )}
          {overlays.has('macd') && (
            <OscPanel
              data={shown}
              kind="macd"
              title={bounce ? 'MACD (50,100,9)' : 'MACD (12,26,9)'}
              legend={[{ c: BLUE, t: 'MACD' }, { c: WARN, t: 'signal' }]}
            />
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] md:gap-x-4 md:text-[12px]">
        {bounce && (
          <>
            <Legend color={BLUE} label="Reversal Candle" />
            <Legend color={WARN} label="Confirmation Candle" />
          </>
        )}
        {bfb && (
          <>
            <Legend color={BLUE} label="Resistance / base" />
            <Legend color={WARN} label="Breakout Candle" />
          </>
        )}
        {an && (
          <>
            <Legend color={BLUE} label="Mother Bar / Range" />
            {an.strike_date && <Legend color={DOWN} label="Strike (bear trap)" />}
            {match && <Legend color={WARN} label="EXE bar / action zone" />}
            {isFb && <Legend color={CYAN} label="Double Bottom (1 → 2)" />}
          </>
        )}
        {([SMA_DEFS, EMA_DEFS] as const).map((defs, gi) =>
          defs.some((d) => hasSma(d.key as MaKey)) ? (
            <span key={gi} className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-ink-muted">{gi === 0 ? 'SMA' : 'EMA'}</span>
              {defs.map((d) => {
                const k = d.key as MaKey
                if (!hasSma(k)) return null
                const on = visible.has(k)
                const tested = testedKeys.has(k)
                return (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => toggleSma(k)}
                    title={on ? `Hide ${d.label}` : `Show ${d.label}`}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-ink-2 hover:text-ink"
                  >
                    {/* dashed swatch for EMAs — they share the SMA's colour */}
                    {isEma(k) ? (
                      <span
                        className="h-0 w-3.5 border-t-2 border-dashed"
                        style={{ borderColor: on ? d.color : BASELINE }}
                      />
                    ) : (
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: on ? d.color : BASELINE }}
                      />
                    )}
                    <span className={on ? '' : 'text-ink-muted line-through'}>{d.n}</span>
                    {tested && <span className="text-[10px] font-semibold text-up">TESTED</span>}
                  </button>
                )
              })}
            </span>
          ) : null,
        )}
      </div>

      {match && (
        <div className="grid grid-cols-1 gap-x-8 gap-y-3 border-t border-hairline pt-2.5 sm:grid-cols-2 md:pt-3">
          <div>
            <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
              Criteria met
            </p>
            <ul className="space-y-1 text-[12.5px] md:text-sm">
              <Check ok {...hl('coil')}>Mother bar + inside baby bar(s) — {match.bars_used} bars total (3–6)</Check>
              <Check ok {...hl('coil')}>
                Bear-trap strike below mother low ({num(match.mother_low)} → {num(match.strike_low)})
              </Check>
              <Check ok>Bullish return into range: {EXE_LABEL[match.exe_bar] ?? match.exe_bar}</Check>
              <Check
                ok={match.valid}
                active={on('ctxSma') || on('dbl')}
                color={critColor('ctxSma') ?? critColor('dbl')}
              >
                {match.valid
                  ? `Valid context: ${match.contexts.map((c) => CTX_LABEL[c] ?? c).join(', ')}`
                  : 'No qualifying context (20/50/200 SMA or force bottom) — do not trade standalone'}
              </Check>
            </ul>
          </div>
          <div>
            <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
              Trade plan
            </p>
            <ul className="space-y-1 text-[12.5px] md:text-sm tabular-nums text-ink-2">
              <li>Entry (EXE close): <b>{num(planOverride ? planOverride.entry : match.close)}</b></li>
              <li>Stop (below strike): <b className="text-down">{num(planOverride ? planOverride.stop : match.strike_low)}</b> · R = {num(risk)}</li>
              <li>
                Target {planOverride ? planOverride.rLabel : '2R'}:{' '}
                <b className="text-up">
                  {(planOverride ? planOverride.target : match.target) != null
                    ? num((planOverride ? planOverride.target : match.target) as number)
                    : '—'}
                </b>
                {!planOverride && rr != null && <span className="text-ink-muted"> ({rr.toFixed(1)}R)</span>}
              </li>
              {planOverride && (
                <li className="text-ink-muted">{planOverride.note ?? "Levels shown are this backtest run's plan (its Target R)."}</li>
              )}
              <li className="text-ink-muted">Move stop to breakeven at +1R; exit before earnings.</li>
            </ul>
          </div>
        </div>
      )}

      {bounce && (
        <div className="grid grid-cols-1 gap-x-8 gap-y-3 border-t border-hairline pt-2.5 sm:grid-cols-2 md:pt-3">
          <div>
            <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
              Criteria met
            </p>
            <ul className="space-y-1 text-[12.5px] md:text-sm">
              {(() => {
                // The trend stack is evaluated at the REVERSAL bar and reported
                // as TREND_STACKED. Show the real result — a Bounce Basic run
                // (or trend filter off) can take the bounce without it, so this
                // line must not claim a confirmed uptrend when the stack fails.
                const stacked = bounce.contexts.includes('TREND_STACKED')
                const order = bounce.direction === 'LONG' ? '18>50>100>200' : '18<50<100<200'
                const dir = bounce.direction === 'LONG' ? 'uptrend' : 'downtrend'
                return (
                  <Check ok={stacked} {...hl('trend')}>
                    {stacked
                      ? `Confirmed ${dir} (EMA ${order})`
                      : `Trend not stacked (EMA ${order}) — bounce taken without the trend filter`}
                  </Check>
                )
              })()}
              <Check ok {...hl('emaTest')}>
                <BounceShapeLink pattern={bounce.pattern} /> testing the{' '}
                {bounce.ema.replace('EMA', '')} EMA ({num(bounce.ema_value)})
              </Check>
              <Check ok {...hl('confirm')}>
                {/* The base rule closes back above the reversal BODY; clearing its
                    full HIGH is the STRONG_CONFIRM bonus, noted inline when present. */}
                Confirmation candle{' '}
                {bounce.direction === 'LONG' ? 'closed back above the reversal body' : 'closed back below the reversal body'}{' '}
                on {bounce.confirm_date}
                {bounce.contexts.includes('STRONG_CONFIRM') && (
                  <span className="text-up">
                    {' '}
                    (strong — cleared its full {bounce.direction === 'LONG' ? 'high' : 'low'})
                  </span>
                )}
              </Check>
              <Check ok={bounce.contexts.includes('STOCH_OS') || bounce.contexts.includes('STOCH_OB')} {...hl('stoch')}>
                {stochLabel(bounce.direction === 'LONG', bounce.stoch_k, bounce.stoch_d, bounce.contexts.includes('STOCH_OS') || bounce.contexts.includes('STOCH_OB')).replace('Stochastics', 'Stochastics (5,3,3)')}
              </Check>
              <Check ok={bounce.contexts.includes('MACD_OK')} {...hl('macd')}>
                MACD (50,100,9) {bounce.direction === 'LONG' ? 'bullish' : 'bearish'} / no adverse cross &lt;5 bars
              </Check>
              {/* TREND_STACKED is shown by the trend line above — not repeated here. */}
              {(['EMA_TESTED_2X', 'WAVE_TREND', 'RISK_1_1p5_ATR'] as const).map((c) => {
                const key = { EMA_TESTED_2X: 'emaTouch', WAVE_TREND: 'wave', RISK_1_1p5_ATR: 'risk' }[c]
                return (
                  <Check key={c} ok={bounce.contexts.includes(c)} {...hl(key)}>
                    {BOUNCE_CTX_LABEL[c]}
                  </Check>
                )
              })}
            </ul>
          </div>
          <div>
            <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
              Trade plan
            </p>
            <ul className="space-y-1 text-[12.5px] md:text-sm tabular-nums text-ink-2">
              <li>
                Entry (
                {bounceAggressive
                  ? 'at the confirmation close'
                  : bounce.direction === 'LONG'
                    ? 'buy stop above confirmation'
                    : 'sell stop below confirmation'}
                ): <b>{num(planOverride ? planOverride.entry : bounce.entry)}</b>
              </li>
              <li>
                Stop (
                {bounceAggressive
                  ? bounce.direction === 'LONG'
                    ? 'below the reversal low'
                    : 'above the reversal high'
                  : bounce.stop_kind === 'SL2_REVERSAL'
                    ? 'SL2 — beyond the reversal'
                    : 'SL1 — beyond the confirmation'}
                ): <b className="text-down">{num(planOverride ? planOverride.stop : bounce.stop)}</b> · R ={' '}
                {num(risk)}
                {bounce.atr != null && (
                  <span className="text-ink-muted"> ({(risk / bounce.atr).toFixed(1)} ATR)</span>
                )}
              </li>
              <li>
                Target {planOverride ? planOverride.rLabel : '2.5R'}:{' '}
                <b className="text-up">
                  {(planOverride ? planOverride.target : bounce.target) != null
                    ? num((planOverride ? planOverride.target : bounce.target) as number)
                    : '—'}
                </b>
              </li>
              {planOverride && (
                <li className="text-ink-muted">{planOverride.note ?? "Levels shown are this backtest run's plan (its Target R)."}</li>
              )}
              <li className="text-ink-muted">Move stop to breakeven at +1R; exit before earnings.</li>
            </ul>
          </div>
        </div>
      )}

      {bfb && (
        <div className="grid grid-cols-1 gap-x-8 gap-y-3 border-t border-hairline pt-2.5 sm:grid-cols-2 md:pt-3">
          <div>
            <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
              Criteria met
            </p>
            <ul className="space-y-1 text-[12.5px] md:text-sm">
              <Check
                ok
                active={on('base') || on('resTouch')}
                color={critColor('base') ?? critColor('resTouch')}
              >
                Flat-top resistance {num(bfb.resistance)} tested {bfb.touches}× over a {bfb.base_bars}-bar base
              </Check>
              <Check ok>
                Breakout candle body cleared it ({num(bfb.breakout_open)} → {num(bfb.breakout_close)} above {num(bfb.resistance)})
              </Check>
              <Check ok={bfb.contexts.includes('UPTREND_EMA')} {...hl('trend')}>
                Uptrend — 20 EMA &gt; 40 EMA
                {bfb.ema40 != null && ` (${num(bfb.ema20)} / ${num(bfb.ema40)})`}
                {(bfb.contexts.includes('UPTREND_SMA50') || bfb.contexts.includes('UPTREND_SMA200')) &&
                  ` + ${bfb.contexts.includes('UPTREND_SMA50') ? '50>150 SMA' : 'price>200 SMA rising'}`}
              </Check>
              <Check ok={bfb.contexts.some((c) => c.startsWith('MOM_'))} {...hl('macd')}>
                Momentum (≥1): {['MOM_FORCE', 'MOM_MACD', 'MOM_SAR']
                  .filter((c) => bfb.contexts.includes(c))
                  .map((c) => ({ MOM_FORCE: 'Force Index', MOM_MACD: 'MACD', MOM_SAR: 'Parabolic SAR' }[c]))
                  .join(', ') || 'none'}
              </Check>
              <Check ok={bfb.valid}>
                {bfb.valid ? 'Valid — trend + momentum confirmed' : 'Formation only — trend / momentum not confirmed'}
              </Check>
            </ul>
          </div>
          <div>
            <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
              Trade plan
            </p>
            <ul className="space-y-1 text-[12.5px] md:text-sm tabular-nums text-ink-2">
              <li>Entry (buy-stop above the breakout high): <b>{num(planOverride ? planOverride.entry : bfb.entry)}</b></li>
              <li>
                Stop (1.5 ATR below resistance): <b className="text-down">{num(planOverride ? planOverride.stop : bfb.stop)}</b> · R = {num(risk)}
                {bfb.atr > 0 && <span className="text-ink-muted"> (ATR {num(bfb.atr)})</span>}
              </li>
              <li>
                Target {planOverride ? planOverride.rLabel : '2R'}:{' '}
                <b className="text-up">
                  {(planOverride ? planOverride.target : bfb.target) != null
                    ? num((planOverride ? planOverride.target : bfb.target) as number)
                    : '—'}
                </b>
              </li>
              {planOverride && hints && (
                <li className="text-ink-muted">{planOverride.note ?? "Levels shown are this backtest run's plan (its Target R)."}</li>
              )}
              {hints && (
                <li className="text-ink-muted">
                  Move stop to breakeven at +1R; or let it run and exit when the 20 EMA loses the 40 EMA. Exit before earnings.
                </li>
              )}
            </ul>
          </div>
        </div>
      )}

      {an && !match && (
        <div className="border-t border-hairline pt-3 text-sm leading-snug text-ink-2">
          <span className="font-semibold">{an.stage === 'ARMED' ? 'Armed — ' : 'Watching — '}</span>
          {an.stage === 'ARMED'
            ? 'the bear-trap strike has printed below the mother low. Waiting for a bullish EXE bar to reclaim the range and trigger the buy.'
            : 'a mother bar with inside baby is coiling at the context. Waiting for the bear-trap strike below the mother low.'}
          {an.contexts.length > 0 && (
            <span className="text-ink-muted">
              {' '}
              Context: {an.contexts.map((c) => CTX_LABEL[c] ?? c).join(', ')}.
            </span>
          )}
        </div>
      )}
    </div>
  )
}

function ZoomBtn({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-edge text-sm font-bold text-ink-2 hover:text-ink disabled:cursor-default disabled:opacity-40"
    >
      {children}
    </button>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-ink-2">
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
      {label}
    </span>
  )
}

function OscTip({ active, payload, kind }: any) {
  if (!active || !payload?.length) return null
  const r: Row = payload[0].payload
  const rows =
    kind === 'stoch'
      ? [['%K', r.stochK], ['%D', r.stochD]]
      : [['MACD', r.macdLine], ['signal', r.macdSig]]
  return (
    <div
      style={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}` }}
      className="rounded-lg px-2.5 py-1.5 text-xs"
    >
      <div className="mb-0.5 font-semibold text-ink">{r.date}</div>
      <div className="grid grid-cols-2 gap-x-3 tabular-nums text-ink-2">
        {rows.map(([k, v]) => (
          <span key={k as string}>
            {k} {v == null ? '—' : num(v as number, kind === 'stoch' ? 1 : 3)}
          </span>
        ))}
      </div>
    </div>
  )
}

/** A small oscillator panel (Stochastics or MACD) rendered under the price
 *  chart. Uses the same `data` slice and horizontal margins, so it stays in
 *  x-alignment and zooms/pans together with the candles. */
function OscPanel({
  data,
  kind,
  title,
  legend,
}: {
  data: Row[]
  kind: 'stoch' | 'macd'
  title: string
  legend: { c: string; t: string }[]
}) {
  return (
    <div>
      <div className="mb-0.5 flex items-center gap-3 px-1 text-[11px] text-ink-muted">
        <span className="font-medium uppercase tracking-wider">{title}</span>
        {legend.map((l) => (
          <span key={l.t} className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3" style={{ backgroundColor: l.c }} />
            {l.t}
          </span>
        ))}
      </div>
      <div className="h-24 w-full">
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 6, right: 60, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={HAIRLINE} vertical={false} />
            <XAxis dataKey="date" tick={false} axisLine={{ stroke: BASELINE }} height={6} />
            <YAxis
              orientation="right"
              width={52}
              domain={kind === 'stoch' ? [0, 100] : ['auto', 'auto']}
              ticks={kind === 'stoch' ? [0, 30, 70, 100] : undefined}
              tick={{ fill: INK_MUTED, fontSize: 10 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v: number) => num(v, kind === 'stoch' ? 0 : 2)}
            />
            <Tooltip content={<OscTip kind={kind} />} />
            {kind === 'stoch' && <ReferenceLine y={30} stroke={BASELINE} strokeDasharray="3 3" />}
            {kind === 'stoch' && <ReferenceLine y={70} stroke={BASELINE} strokeDasharray="3 3" />}
            {kind === 'macd' && <ReferenceLine y={0} stroke={BASELINE} />}
            {kind === 'stoch' && (
              <Line dataKey="stochK" stroke="#c264d4" strokeWidth={1.4} dot={false} connectNulls isAnimationActive={false} />
            )}
            {kind === 'stoch' && (
              <Line dataKey="stochD" stroke="#7f9db9" strokeWidth={1.2} dot={false} connectNulls isAnimationActive={false} />
            )}
            {kind === 'macd' && (
              <Line dataKey="macdLine" stroke={BLUE} strokeWidth={1.4} dot={false} connectNulls isAnimationActive={false} />
            )}
            {kind === 'macd' && (
              <Line dataKey="macdSig" stroke={WARN} strokeWidth={1.2} dot={false} connectNulls isAnimationActive={false} />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
