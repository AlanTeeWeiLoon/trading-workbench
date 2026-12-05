import { useEffect, useMemo, useState } from 'react'
import { getSourceCalls, getSourceScoreboard, resolveSourceCalls } from '../../api/client'
import { useCardOpen } from '../../hooks/useCardOpen'
import { previousPage } from '../../hooks/useHashRoute'
import { useLocalState } from '../../hooks/usePersistentState'
import { useSort } from '../../hooks/useSort'
import { useSortBy } from '../../hooks/useSortBy'
import { displayCode } from '../../lib/format'
import { useHints } from '../../lib/hints'
import type { Account, LevelResult, SourceCall, SourceScoreCell, SourceScoreboard } from '../../types'
import { StockChartModal, type StockChartTarget } from '../charts/StockChartModal'
import { LevelChip, StatedLevels } from '../accuracy/StatedLevels'
import { ErrorNote } from '../ui/ErrorNote'
import { Hint } from '../ui/Hint'
import { SkeletonBar, SkeletonRows } from '../ui/Skeleton'
import { Th } from '../ui/Th'
import { SortTh } from '../ui/SortTh'
import { MultiFilter } from '../ui/MultiFilter'
import { ColumnsToggle, useAllColumns } from '../ui/ColumnsToggle'
import { TickerLink } from '../ui/TickerLink'
import { Pager, usePager } from '../ui/Pager'
import { InfoTip } from '../ui/Tooltip'
import { BackLink } from '../ui/BackLink'
import { Collapse, ExpandIcon } from '../ui/Disclosure'

/** Short names — the full channel names don't fit a matrix column. */
const SHORT_SOURCE: Record<string, string> = {
  'Nova Markets': 'Nova',
  'Ridge Markets': 'Ridge',
  'Atlas Markets': 'Atlas',
  'Meridian': 'Meridian',
  'Sunrise Finance': 'Sunrise',
  'Harbor Stocks': 'Harbor',
  'Lumen Money': 'Lumen',
  'Talk Invest': 'Talk',
  'Cafe Stocks': 'Cafe',
}
const short = (s: string) => SHORT_SOURCE[s] ?? s

/* Split, not one bilingual string: '看多 Bullish' in a narrow column wrapped
 * INSIDE the rounded border, which renders as two broken half-pills stacked on
 * each other. The phone shows the Chinese alone (short, and the colour already
 * carries the direction); the English joins it at `sm`. */
const STANCE: Record<string, { zh: string; en: string; cls: string }> = {
  bullish: { zh: '看多', en: 'Bullish', cls: 'border-up/50 bg-up/10 text-up' },
  bearish: { zh: '看空', en: 'Bearish', cls: 'border-down/50 bg-down/10 text-down' },
  neutral: { zh: '中性', en: 'Neutral', cls: 'border-edge text-ink-2' },
  watch: { zh: '观望', en: 'Watch', cls: 'border-warn/50 bg-warn/10 text-warn' },
}
const stanceLabel = (k: string) =>
  STANCE[k] ? `${STANCE[k].zh} ${STANCE[k].en}` : k

const OUTCOME: Record<string, { label: string; cls: string }> = {
  hit: { label: '✓ Hit', cls: 'border-up/50 bg-up/10 text-up' },
  miss: { label: '✕ Miss', cls: 'border-down/50 bg-down/10 text-down' },
  flat: { label: 'Flat', cls: 'border-edge text-ink-muted' },
  pending: { label: 'Pending', cls: 'border-hairline text-ink-muted' },
}

const pct = (v: number | null, digits = 0) =>
  v == null ? '—' : `${(v * 100).toFixed(digits)}%`
const signed = (v: number | null) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`

/** Same 55/45 thresholds the backtest win-rate UI uses, so a number means the
 *  same thing wherever it appears in the app. */
function wrTone(wr: number | null, scored: number, min: number): string {
  if (wr == null) return 'text-ink-muted'
  if (scored < min) return 'text-ink-2' // too thin to colour-code as good/bad
  const p = wr * 100
  return p >= 55 ? 'text-up' : p >= 45 ? 'text-warn' : 'text-down'
}

const moveTone = (v: number | null) =>
  v == null ? 'text-ink-muted' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink-2'

/** The chart to open for a ledger row. A decided call (hit / miss) pre-draws a
 *  measure box from the entry to the resolved bar, so the price move and the
 *  days it took are marked the moment the chart opens; anything else is just the
 *  plain candlestick. move_pct is signed in the source's favour, so undo that to
 *  recover the real close for the box's second point. */
// Colour per horizon so a flat call's three nested boxes are told apart.
const HZ_COLOR: Record<number, string> = { 5: '#3987e5', 10: '#c084d8', 21: '#fab219' }

/** The pop-up for a ledger row: its chart view, and a Quick Trade in the
 *  call's direction (the calls name no levels; the ticket enters at the last
 *  price, and a buy takes the chart's 1.5x ATR stop). */
function chartTargetFor(r: LedgerRow): StockChartTarget {
  const bear = r.stance === 'bearish'
  const lv = r.level && r.level.o !== 'bad' && r.level.e != null && r.level.s != null ? r.level : null
  return {
    ...chartViewFor(r),
    trade: {
      code: r.code,
      side: bear ? 'SELL' : 'BUY',
      source: 'insight',
      sourceRef: r.source,
      plan: lv ? { long: !bear, entry: lv.e as number, stop: lv.s as number, target: lv.t ?? null } : undefined,
      context: lv
        ? `${r.source}'s stated levels (${r.call_date})${lv.t2r ? ', 2R target' : ''}`
        : `${r.source}'s ${bear ? 'bearish' : 'bullish'} call (${r.call_date}), entry at the last price`,
    },
  }
}

function chartViewFor(r: LedgerRow): StockChartTarget {
  const priced = r.entry_date && r.entry_price != null
  const end = (movePct: number) =>
    (r.entry_price as number) * (1 + (r.stance === 'bearish' ? -movePct : movePct) / 100)

  // Decided call → the single entry → resolved measure box.
  if ((r.outcome === 'hit' || r.outcome === 'miss') && priced && r.resolved_date && r.move_pct != null) {
    return {
      code: r.code,
      measure: {
        date1: r.entry_date as string,
        price1: r.entry_price as number,
        date2: r.resolved_date,
        price2: end(r.move_pct),
      },
      subtitle: `${stanceLabel(r.stance)} · entry ${r.entry_date} → ${
        OUTCOME[r.outcome]?.label ?? r.outcome
      } ${r.resolved_date}`,
    }
  }

  // Flat (no single resolution) → plot each horizon's drift, 5d / 10d / 21d, as
  // its own read-only box from entry to that horizon's window end.
  if (r.outcome === 'flat' && priced) {
    const staticMeasures = r.horizons
      .filter((h) => h.resolved_date && h.move_pct != null)
      .map((h) => ({
        date1: r.entry_date as string,
        price1: r.entry_price as number,
        date2: h.resolved_date as string,
        price2: end(h.move_pct as number),
        label: `${h.horizon}d`,
        color: HZ_COLOR[h.horizon],
      }))
    if (staticMeasures.length) {
      return {
        code: r.code,
        staticMeasures,
        subtitle: `${stanceLabel(r.stance)} · entry ${r.entry_date} · flat — 5d / 10d / 21d drift`,
      }
    }
  }

  return { code: r.code }
}

const chip = (active: boolean, activeCls: string) =>
  `cursor-pointer rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold transition ${
    active ? activeCls : 'border-hairline text-ink-muted hover:text-ink-2'
  }`

/** Fill colour for a win-rate bar — same 55/45 thresholds as the text tone. */
function wrBarCls(wr: number | null, scored: number, min: number): string {
  if (wr == null || scored < min) return 'bg-ink-muted/40'
  const p = wr * 100
  return p >= 55 ? 'bg-up' : p >= 45 ? 'bg-warn' : 'bg-down'
}

/** A slim animated win-rate meter: a track with a fill that grows to `wr` on
 *  mount (scaleX via the sa-bar keyframe). Colour it with a Tailwind `fillCls`
 *  or a raw `fillColor`. */
type SourceRow = SourceScoreboard['sources'][number]

/** One source's 5-day record split bullish / bearish. The leader card is
 *  bigger: a crown, its blended 5-day rate as a headline, then the two sides. */
function SideCard({ s, minScored, leader, highlight }: { s: SourceRow; minScored: number; leader: boolean; highlight: boolean }) {
  const o = s.overall[0]
  return (
    <div
      className={`sa-lift flex flex-col rounded-lg border px-2.5 py-2 ${
        leader ? 'col-span-2 bg-brand/[0.06] px-3.5 py-3 sm:col-span-3 xl:col-span-1 xl:row-span-2' : 'bg-page/50'
      } ${
        highlight || leader ? 'border-brand/60 ring-1 ring-inset ring-brand/30' : 'border-hairline hover:border-edge'
      }`}
    >
      {leader && (
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-brand">👑 Best 5-Day Record</p>
      )}
      <p className={`truncate font-semibold text-ink ${leader ? 'text-[16px]' : 'text-[12px]'}`} title={s.source}>
        {short(s.source)}
      </p>
      {leader && o && o.win_rate != null && (
        <div className="mt-1 flex items-baseline gap-2">
          <span className={`text-[30px] font-bold leading-none tabular-nums ${wrTone(o.win_rate, o.scored, minScored)}`}>{pct(o.win_rate)}</span>
          <span className="text-[11px] tabular-nums text-ink-muted">
            {o.hits}/{o.scored} decided{o.flat > 0 ? ` · ${o.flat} flat` : ''}
          </span>
        </div>
      )}
      <div className={`space-y-1.5 ${leader ? 'mt-auto pt-3' : 'mt-1.5'}`}>
        {(['bullish', 'bearish'] as const).map((side) => {
          const c = s[side][0]
          const empty = !c || c.scored === 0
          const up = side === 'bullish'
          return (
            <div key={side}>
              {/* Pill left; hits/decided · flat, then the rate (fixed width)
                  right: the same layout on both rows, so 看多 and 看空 line
                  up number for number. */}
              <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                <span
                  className={`rounded border px-1 text-[10px] font-semibold leading-4 ${
                    up ? 'border-up/40 bg-up/10 text-up' : 'border-down/40 bg-down/10 text-down'
                  } ${empty ? 'opacity-40' : ''}`}
                >
                  {up ? '看多 Bull' : '看空 Bear'}
                </span>
                {empty ? (
                  <span className="text-[11px] text-ink-muted">no calls</span>
                ) : (
                  <span className="flex items-baseline gap-1.5">
                    <span className="text-[10px] tabular-nums text-ink-muted">
                      {c.hits}/{c.scored}
                      {c.flat > 0 && <span className="text-ink-muted/70"> · {c.flat}f</span>}
                    </span>
                    <span className={`w-9 text-right text-[13px] font-bold tabular-nums ${wrTone(c.win_rate, c.scored, minScored)}`}>
                      {pct(c.win_rate)}
                    </span>
                  </span>
                )}
              </div>
              {!empty && <WinBar wr={c.win_rate} fillCls={wrBarCls(c.win_rate, c.scored, minScored)} className="mt-1" />}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function WinBar({
  wr,
  fillCls = '',
  fillColor,
  className = '',
}: {
  wr: number | null
  fillCls?: string
  fillColor?: string
  className?: string
}) {
  const style: Record<string, string> = { '--sa-fill': String(wr ?? 0) }
  if (fillColor) style.backgroundColor = fillColor
  return (
    <span className={`block h-1 w-full overflow-hidden rounded-full bg-white/[0.06] ${className}`}>
      <span
        className={`sa-bar block h-full w-full rounded-full ${fillCls}`}
        style={style as React.CSSProperties}
      />
    </span>
  )
}

/** The four headline metrics, redesigned: a colour-accented card with an
 *  optional animated meter, a crown for the leader, hover-lift and a staggered
 *  entrance. Page-local so the shared StatTile stays plain. */
function AccentTile({
  label,
  value,
  hint,
  info,
  accent,
  bar = null,
  crown = false,
  delay = 0,
  loading = false,
}: {
  label: string
  value: string
  hint?: string
  info?: React.ReactNode
  accent: string
  bar?: number | null
  crown?: boolean
  delay?: number
  loading?: boolean
}) {
  return (
    <div
      className={`sa-rise sa-lift relative rounded-xl border bg-surface px-5 py-4 ${
        crown ? 'sa-leader border-brand/40' : 'border-hairline hover:border-edge'
      }`}
      style={{ animationDelay: `${delay}ms` }}
    >
      {/* Top accent strip — the card's identity colour. Clipped to its OWN layer
          (not the whole card) so the label's InfoTip, a CSS popover, isn't cut
          off by overflow-hidden. */}
      <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl">
        <span className="absolute inset-x-0 top-0 h-[3px]" style={{ backgroundColor: accent }} />
      </span>
      <p className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
        {crown && <span className="sa-crown" aria-hidden>👑</span>}
        {label}
        {info && <InfoTip content={info} />}
      </p>
      {loading ? (
        <SkeletonBar className="mt-2 h-7 w-24" />
      ) : (
        <p
          className="sa-count mt-1 text-2xl font-semibold tabular-nums"
          style={crown ? { color: accent } : undefined}
        >
          {value}
        </p>
      )}
      {bar != null && !loading && <WinBar wr={bar} fillColor={accent} className="mt-2" />}
      {hint && !loading && <p className="mt-1.5 text-xs text-ink-muted">{hint}</p>}
    </div>
  )
}

/** One source × one horizon. Win rate large, the sample and the market
 *  comparison beneath — a rate without its n invites over-reading. */
function ScoreCell({
  cell,
  minScored,
  best,
  mdOnly = false,
}: {
  cell: SourceScoreCell
  minScored: number
  best: boolean
  /** Desktop-only column (the non-primary horizons on a phone). */
  mdOnly?: boolean
}) {
  const thin = cell.scored < minScored
  // n + confidence interval on ONE muted line, so a cell is two rows tall, not
  // four — the win rate with an inline meter on top, the sample beneath.
  const sub =
    cell.win_rate != null
      ? `n${cell.scored}${thin && cell.scored > 0 ? '·thin' : ''} · ${pct(cell.wilson_lo)}–${pct(cell.wilson_hi)}`
      : `n=${cell.scored}`
  return (
    <td className={`px-2 py-1.5 text-right align-middle ${mdOnly ? 'hidden md:table-cell' : ''}`}>
      <div
        className={`sa-lift inline-flex min-w-[6rem] flex-col items-end gap-1 rounded-md px-2 py-1 ${
          best ? 'sa-leader bg-brand/10 ring-1 ring-inset ring-brand/40' : ''
        }`}
      >
        <span className="flex items-center gap-1.5">
          <span className={`flex items-center gap-1 text-[15px] font-bold leading-none tabular-nums ${wrTone(cell.win_rate, cell.scored, minScored)}`}>
            {best && (
              <span className="sa-crown" aria-label="Highest win rate at this horizon" title="Highest win rate at this horizon">
                👑
              </span>
            )}
            {pct(cell.win_rate)}
          </span>
          {cell.win_rate != null && (
            <span className="block w-10">
              <WinBar wr={cell.win_rate} fillCls={wrBarCls(cell.win_rate, cell.scored, minScored)} />
            </span>
          )}
        </span>
        <span className="text-[10px] leading-none tabular-nums text-ink-muted">{sub}</span>
      </div>
    </td>
  )
}

function Scoreboard({
  board,
  highlight,
  openOnArrival,
}: {
  board: SourceScoreboard
  /** Full source name to pick out — set when you arrived from that source's
   *  badge, so the row you came to see doesn't have to be hunted for. */
  highlight?: string | null
  /** Landed here from a source badge — unfold the board even if it was left
   *  collapsed, since that record is the thing they clicked to see. */
  openOnArrival?: boolean
}) {
  const [open, setOpen] = useCardOpen('accuracy.board.open', true)
  // The longer horizons are hidden on a phone; this is the way back to them.
  const cols = useAllColumns()
  const hintsOn = useHints()
  useEffect(() => {
    if (openOnArrival) setOpen(true)
    // Mount only: re-running on every filter change would fight a deliberate fold.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Every column sorts; a horizon sorts by win rate, with a rate on too few
  // scored calls (the greyed cells) treated as no rate so it sinks.
  const sortCols: Record<string, (s: SourceScoreboard['sources'][number]) => number | string | null> = {
    source: (s) => short(s.source),
    calls: (s) => s.directional,
    spy: (s) => s.overall[0]?.beat_market_rate ?? null,
  }
  board.horizons.forEach((_, i) => {
    sortCols[`h${i}`] = (s) => {
      const c = s.overall[i]
      return c && c.scored >= board.min_scored ? c.win_rate : null
    }
  })
  const sort = useSortBy(board.sources, sortCols)
  // Best per horizon, but only among sources that clear the sample gate — a
  // 100% off 3 calls must never be crowned.
  const bestBy = useMemo(() => {
    const out: Record<number, string | null> = {}
    board.horizons.forEach((h, i) => {
      let bestSrc: string | null = null
      let bestWr = -1
      for (const s of board.sources) {
        const c = s.overall[i]
        if (!c || c.win_rate == null || c.scored < board.min_scored) continue
        if (c.win_rate > bestWr) {
          bestWr = c.win_rate
          bestSrc = s.source
        }
      }
      out[h] = bestSrc
    })
    return out
  }, [board])
  const leader = bestBy[board.horizons[0]] ?? null
  const sideOrder = useMemo(() => {
    const rate = (x: SourceScoreboard['sources'][number]) => {
      const c = x.overall[0]
      return c && c.win_rate != null && c.scored >= board.min_scored ? c.win_rate : -1
    }
    return [...board.sources].sort((a, b) => (a.source === leader ? -1 : b.source === leader ? 1 : rate(b) - rate(a)))
  }, [board, leader])

  return (
    <div className="sa-rise rounded-xl border border-hairline bg-page/40 p-4" style={{ animationDelay: '300ms' }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="group flex w-full cursor-pointer items-center gap-2"
      >
        <span className="h-3 w-1 rounded-full" style={{ backgroundColor: '#e0803a' }} />
        <span className="text-[12px] font-semibold uppercase tracking-wider text-ink-2">
          Who was right — measured, by horizon
        </span>
        <ExpandIcon open={open} className="ml-auto" />
      </button>

      <Collapse open={open}>
        <>
          {/* A phone shows the primary horizon only, so the toggle sits right
              on the board rather than being something you have to know about. */}
          <div className="mt-3 flex justify-end md:hidden">
            <ColumnsToggle all={cols.all} setAll={cols.setAll} />
          </div>
          <div className={`mt-2 overflow-x-auto md:mt-3 ${cols.cls}`}>
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-ink-muted">
                  {/* Phone: source, the PRIMARY horizon, and Beat SPY. The
                      longer horizons are a comparison you make sitting down,
                      and horizons[0] is already the one Beat SPY is computed
                      from, so the narrow table stays internally consistent. */}
                  <SortTh label="Source" k="source" sort={sort} className="px-2 py-2 text-left" />
                  <SortTh label="Calls" k="calls" sort={sort} align="right" className="hidden px-2 py-2 text-right md:table-cell" />
                  {board.horizons.map((h, i) => (
                    <SortTh
                      key={h}
                      label={`${h}d`}
                      k={`h${i}`}
                      sort={sort}
                      align="right"
                      className={`px-2 py-2 text-right ${i > 0 ? 'hidden md:table-cell' : ''}`}
                    />
                  ))}
                  <SortTh label="Beat SPY" k="spy" sort={sort} align="right" className="px-2 py-2 text-right" />
                </tr>
              </thead>
              <tbody>
                {sort.sorted.map((s) => (
                  <tr
                    key={s.source}
                    className={`border-t border-hairline/50 ${
                      s.source === highlight ? 'bg-brand/10' : ''
                    }`}
                  >
                    <td className="px-2 py-2">
                      {s.source === highlight && (
                        <span aria-hidden className="mr-1.5 text-brand">▸</span>
                      )}
                      <span className={s.source === highlight ? 'font-bold text-ink' : 'font-medium'}>
                        {short(s.source)}
                      </span>
                      <span className="ml-1.5 text-[10px] text-ink-muted">
                        {s.unique_tickers} tickers
                      </span>
                    </td>
                    <td className="hidden px-2 py-2 text-right text-ink-2 md:table-cell">
                      {s.directional}
                      <span className="text-[10px] text-ink-muted"> / {s.calls}</span>
                    </td>
                    {s.overall.map((c, i) => (
                      <ScoreCell
                        key={board.horizons[i]}
                        cell={c}
                        minScored={board.min_scored}
                        best={bestBy[board.horizons[i]] === s.source}
                        mdOnly={i > 0}
                      />
                    ))}
                    <td className="px-2 py-2 text-right">
                      <span className={`text-[13px] font-semibold ${moveTone(s.overall[0]?.avg_excess_pct ?? null)}`}>
                        {pct(s.overall[0]?.beat_market_rate ?? null)}
                      </span>
                      <span className="block text-[10px] text-ink-muted">
                        avg {signed(s.overall[0]?.avg_excess_pct ?? null)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* The bullish/bearish split: a source can read one side of the
              market well and the other badly, and the blended number hides it.
              One heading for the section (the per-card "· 5d by side" label
              wrapped every card's title onto two lines), cards wide enough that
              the pill, the rate and the count never wrap. */}
          <div className="mt-5 flex items-baseline gap-2">
            <p className="text-[12px] font-semibold text-ink-2">Bullish vs Bearish · 5-Day Record</p>
            <InfoTip content="Each source's 5-day record split by which way they called it — the same source can read one side of the market well and the other badly, and a blended number hides that. '23/37 · 5f' = 23 hits out of 37 decided calls, 5 flat (left out of the rate)." />
          </div>
          {/* Two rows of six on a wide screen: the 5-day leader (the same one the
              table crowns, so only a source past the sample gate) is a bigger
              card spanning both rows, the rest follow best rate first. Three a
              row on a tablet, two on a phone, the leader across the top. */}
          <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
            {sideOrder.map((s) => (
              <SideCard
                key={s.source}
                s={s}
                minScored={board.min_scored}
                leader={s.source === leader}
                highlight={s.source === highlight}
              />
            ))}
          </div>

          {hintsOn && (
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-hairline/60 pt-2.5 text-[11px] text-ink-muted">
            <span className="font-semibold uppercase tracking-wider">How it's scored</span>
            <span>
              <span className="text-up">Hit</span> = reached their side first
            </span>
            <span>
              <span className="text-down">Miss</span> = reached the other side first
            </span>
            <span>
              <span className="text-ink-2">Flat</span> = neither, so it's left out of the rate
            </span>
            <span>barrier = 0.5 x ATR(14) x sqrt(days), from the next session's open</span>
            <span>n = decided calls, range = 95% confidence</span>
          </p>
          )}

          <Hint as="p" className="mt-3">
            A call is a <span className="text-up">Hit</span> when price reached the
            barrier the source pointed at before reaching the opposite one, a{' '}
            <span className="text-down">Miss</span> when it went the other way
            first, and <span className="text-ink-2">Flat</span> when it did
            neither — flat calls are shown but left out of the win rate. The range
            under each number is the 95% confidence interval: with a couple of
            dozen calls it is wide on purpose, because that is genuinely how much
            (or little) the sample tells you. Only sources with at least{' '}
            {board.min_scored} decided calls are ranked.
          </Hint>
        </>
</Collapse>
    </div>
  )
}

type LedgerRow = {
  id: number
  source: string
  code: string
  symbol: string
  call_date: string
  stance: string
  note: string
  outcome: string
  resolved_date: string
  move_pct: number | null
  excess_pct: number | null
  terminal_pct: number | null // return at the window END (may differ from move_pct)
  entry_date: string | null
  entry_price: number | null
  skip_reason: string | null
  level: LevelResult | null
  stated: Record<string, string> | null
  // Every horizon's outcome + resolved date + move, so a flat row can plot the
  // 5d / 10d / 21d drift at once (the ledger otherwise shows one horizon).
  horizons: { horizon: number; outcome: string; resolved_date: string | null; move_pct: number | null }[]
}

export function SourceAccuracyPage({ account, focusSource }: { account: Account; focusSource?: string }) {
  const [board, setBoard] = useState<SourceScoreboard | null>(null)
  const [calls, setCalls] = useState<SourceCall[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [horizon, setHorizon] = useLocalState('accuracy.horizon', 5)
  // Picked sources / outcomes; empty = all (a checklist: several at once)
  const [srcFilter, setSrcFilter] = useLocalState<string[]>('accuracy.sources', [])
  const [outFilter, setOutFilter] = useState<string[]>([])
  const [showAll, setShowAll] = useLocalState('accuracy.showAll', false)
  // Phone escape hatch: bring every dropped column back on demand.
  const cols = useAllColumns()
  const [chart, setChart] = useState<StockChartTarget | null>(null)
  // Always returns to Insight (this page is reached from the Consensus panel
  // and the per-source badges there). Pop the history entry when that IS where
  // we came from, so the browser restores the scroll position.
  const prev = previousPage()
  const back = () => {
    if (prev.label === 'Insight') prev.go()
    else window.location.hash = '#/insight'
  }

  const load = async () => {
    try {
      const [b, c] = await Promise.all([getSourceScoreboard(), getSourceCalls()])
      setBoard(b)
      setCalls(c)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  useEffect(() => {
    void load()
  }, [])

  // The URL decides the source filter on arrival, both ways round: a badge
  // ('#/accuracy/{source}') opens on that channel's calls only, while the plain
  // '#/accuracy' link opens on everything — a filter left over from a previous
  // visit would silently hide most of the ledger from someone who just asked to
  // see the whole record.
  useEffect(() => {
    setSrcFilter(focusSource ? [short(focusSource)] : [])
  }, [focusSource, setSrcFilter])

  // The board row to pick out follows whatever the ledger is filtered to, so
  // clicking a source chip highlights it above as well.
  const highlight = useMemo(
    () => (srcFilter.length === 1 ? board?.sources.find((s) => short(s.source) === srcFilter[0])?.source ?? null : null),
    [board, srcFilter],
  )

  const recheck = async () => {
    setBusy(true)
    try {
      await resolveSourceCalls()
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const rows: LedgerRow[] = useMemo(() => {
    if (!calls) return []
    return calls.map((c) => {
      const h = c.horizons.find((x) => x.horizon === horizon)
      return {
        id: c.id,
        source: short(c.source),
        code: c.code,
        symbol: c.symbol,
        call_date: c.call_date,
        stance: c.stance,
        note: c.note ?? '',
        outcome: c.skip_reason ? 'skipped' : (h?.outcome ?? 'pending'),
        resolved_date: h?.resolved_date ?? '',
        move_pct: h?.move_pct ?? null,
        excess_pct: h?.excess_pct ?? null,
        terminal_pct: h?.terminal_pct ?? null,
        entry_date: c.entry_date,
        entry_price: c.entry_price,
        skip_reason: c.skip_reason,
        level: c.level_result ?? null,
        stated: c.stated_levels?.raw ?? null,
        horizons: c.horizons.map((x) => ({
          horizon: x.horizon,
          outcome: x.outcome,
          resolved_date: x.resolved_date,
          move_pct: x.move_pct,
        })),
      }
    })
  }, [calls, horizon])


  // Only bullish/bearish calls can be right or wrong, so they are the default
  // view — a "watch" mention is context, never evidence, and it never enters
  // the win rate either.
  const directional = useMemo(
    () => rows.filter((r) => r.stance === 'bullish' || r.stance === 'bearish'),
    [rows],
  )
  const nonDirectional = rows.length - directional.length
  const base = showAll ? rows : directional

  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const r of base) out[r.outcome] = (out[r.outcome] ?? 0) + 1
    return out
  }, [base])

  const filtered = useMemo(
    () =>
      base.filter(
        (r) =>
          (!srcFilter.length || srcFilter.includes(r.source)) && (!outFilter.length || outFilter.includes(r.outcome)),
      ),
    [base, srcFilter, outFilter],
  )

  const sort = useSort<LedgerRow>(filtered, 'call_date', 'desc')
  const pg = usePager(sort.sorted ?? [], 'accuracy.calls', `${srcFilter.join()}|${outFilter.join()}|${showAll}|${String(sort.key)}|${sort.dir}`)
  const view = pg.rows

  const totals = useMemo(() => {
    if (!board) return null
    let hits = 0
    let scored = 0
    let beat = 0
    let withExcess = 0
    const i = board.horizons.indexOf(horizon)
    for (const s of board.sources) {
      const c = s.overall[i < 0 ? 0 : i]
      if (!c) continue
      hits += c.hits
      scored += c.scored
      beat += c.beat_market
      withExcess += c.hits + c.misses + c.flat
    }
    const ranked = board.sources
      .map((s) => ({ s, c: s.overall[i < 0 ? 0 : i] }))
      .filter((x) => x.c && x.c.win_rate != null && x.c.scored >= board.min_scored)
      .sort((a, b) => (b.c!.win_rate ?? 0) - (a.c!.win_rate ?? 0))
    return {
      winRate: scored ? hits / scored : null,
      scored,
      beatRate: withExcess ? beat / withExcess : null,
      best: ranked[0] ? `${short(ranked[0].s.source)} ${pct(ranked[0].c!.win_rate)}` : null,
    }
  }, [board, horizon])

  return (
    <div className="space-y-4">
      <div>
        <BackLink onClick={back} label="Insight" title="Source Accuracy" />
      </div>

      <div className="sa-rise relative rounded-2xl border border-hairline bg-surface px-5 py-5">
        {/* Decorative accent glow — the page's gold identity, kept faint. Clipped
            to its OWN layer (not the whole card) so InfoTip tooltips, which are
            CSS popovers, aren't cut off by overflow-hidden. */}
        <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
          <span
            className="absolute -right-20 -top-24 h-56 w-56 rounded-full opacity-20 blur-3xl"
            style={{ background: 'radial-gradient(circle, var(--color-brand), transparent 70%)' }}
          />
          <span
            className="absolute -bottom-28 left-24 h-52 w-52 rounded-full opacity-[0.12] blur-3xl"
            style={{ background: 'radial-gradient(circle, #0ca30c, transparent 70%)' }}
          />
        </span>
        <div className="relative">
          <h2 className="flex items-center gap-2.5 text-xl font-semibold">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-brand/30 bg-brand/10 text-lg">
              🎯
            </span>
            Source Accuracy
            <InfoTip content="Every stock call the Insight sources make, scored against what the price actually did afterwards." />
          </h2>
          <Hint className="mt-2 max-w-3xl">
            After a source names a stock as bullish or bearish, did the price move
            that way? Each call is measured from the open of the next session, with
            a barrier set by that stock's own volatility (so a 5% move in MU and in
            BRK.B aren't treated as the same event), over 5, 10 and 21 trading days
            at once — a source good at next-week calls and one good at next-quarter
            calls shouldn't share a yardstick. Excess over SPY is tracked too,
            because in a rising market almost any bullish call "wins".
          </Hint>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <AccentTile
          label={`Win rate · ${horizon}d`}
          value={totals ? pct(totals.winRate) : '—'}
          bar={totals?.winRate ?? null}
          accent="#0ca30c"
          delay={60}
          loading={!board}
          hint={totals ? `${totals.scored} decided calls` : undefined}
          info="Hits ÷ (hits + misses), across every source. Flat calls are excluded."
        />
        <AccentTile
          label="Beat SPY"
          value={totals ? pct(totals.beatRate) : '—'}
          bar={totals?.beatRate ?? null}
          accent="#3987e5"
          delay={120}
          loading={!board}
          hint="of resolved calls"
          info="How often the call did better than simply holding the index over the same days — the number a bull market can't inflate."
        />
        <AccentTile
          label="Directional calls"
          value={board ? String(board.sources.reduce((n, s) => n + s.directional, 0)) : '—'}
          accent="#c084d8"
          delay={180}
          loading={!board}
          hint={board ? `${board.total_scored} decided · of ${board.total_calls} mentions` : undefined}
          info="Only bullish/bearish calls can be scored. Watch and neutral mentions are kept for context but never counted."
        />
        <AccentTile
          label="Most accurate"
          value={totals?.best ?? '—'}
          accent="#fab219"
          crown
          delay={240}
          loading={!board}
          hint={board ? `min ${board.min_scored} calls to rank` : undefined}
        />
      </div>

      {board ? (
        <Scoreboard board={board} highlight={highlight} openOnArrival={!!focusSource} />
      ) : (
        <SkeletonBar className="h-64 w-full" />
      )}

      {board && <StatedLevels board={board} short={short} />}

      <div className="sa-rise rounded-xl border border-hairline bg-surface" style={{ animationDelay: '360ms' }}>
        <div className="flex flex-wrap items-center gap-2 border-b border-hairline px-4 py-3">
          <h3 className="mr-auto text-sm font-semibold">Every call, and how it went</h3>
          <div className="flex items-center gap-1">
            {(board?.horizons ?? [5, 10, 21]).map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHorizon(h)}
                className={chip(horizon === h, 'border-brand/60 bg-brand/15 text-brand')}
              >
                {h}d
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={recheck}
            disabled={busy}
            className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
          >
            {busy ? 'Checking…' : '↻ Recheck now'}
          </button>
        </div>

        {/* Source and outcome are one-of-many with 10 / 6 choices: two dropdowns
            on one row (stacked on a phone) instead of rows of pills above the
            table you came here to read. */}
        <div className="flex flex-col gap-2 border-b border-hairline px-4 py-2 md:flex-row md:flex-wrap md:items-center">
          <MultiFilter
            label="Source"
            allLabel="All sources"
            value={srcFilter}
            onChange={setSrcFilter}
            options={(board?.sources ?? []).map((s2) => ({
              value: short(s2.source),
              label: short(s2.source),
            }))}
          />
          <MultiFilter
            label="Outcome"
            value={outFilter}
            onChange={setOutFilter}
            allCount={(base ?? []).length}
            options={(['hit', 'miss', 'flat', 'pending', 'skipped'] as const)
              .filter((k) => (counts[k] ?? 0) > 0 || outFilter.includes(k))
              .map((k) => ({ value: k, label: k[0].toUpperCase() + k.slice(1), count: counts[k] ?? 0 }))}
          />
          <div className="flex items-center justify-between gap-2 md:contents">
            {nonDirectional > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setShowAll(!showAll)
                  setOutFilter([]) // its counts change with the base set
                }}
                title="Watch / neutral mentions can't be right or wrong, so they're hidden by default and never counted in the win rate."
                className={chip(showAll, 'border-brand/60 bg-brand/15 text-brand')}
              >
                {showAll ? '− hide' : '+ show'} watch/neutral {nonDirectional}
              </button>
            ) : (
              <span />
            )}
            <ColumnsToggle all={cols.all} setAll={cols.setAll} />
          </div>
        </div>

        <div ref={pg.top} className={`overflow-x-auto px-2 pb-2 ${cols.cls}`}>
          <table className="w-full text-sm tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-xs text-ink-muted">
                {/* Phone keeps ticker / stance / outcome / move -- who said
                    what, and whether it worked. Date, source and their reason
                    fold under the ticker; At End and vs SPY are desk analysis
                    and return at `md`. */}
                <Th<LedgerRow> label="Date" k="call_date" sort={sort} mdOnly />
                <Th<LedgerRow> label="Source" k="source" sort={sort} mdOnly />
                <Th<LedgerRow> label="Ticker" k="symbol" sort={sort} />
                <Th<LedgerRow> label="Stance" k="stance" sort={sort} />
                <Th<LedgerRow> label="Their reason" k="note" sort={sort} mdOnly />
                <Th<LedgerRow> label="Outcome" k="outcome" sort={sort} />
                <Th<LedgerRow>
                  label="Move"
                  k="move_pct"
                  sort={sort}
                  align="right"
                  info="The move at the moment the call resolved — for a hit/miss that's the bar the barrier was first touched, so it's the return the stop-aware win rate is based on. Signed in the source's favour (a stock that fell after a bearish call shows positive)."
                />
                <Th<LedgerRow>
                  label="At End"
                  k="terminal_pct"
                  sort={sort}
                  align="right"
                  mdOnly
                  info="Where the call stood at the END of the window, regardless of an earlier first-touch — so a call stopped out and then recovered (or a hit that reversed) is visible here. The win rate stays first-touch; this is context. Blank until the window elapses."
                /><Th<LedgerRow>
                  label="vs SPY"
                  k="excess_pct"
                  sort={sort}
                  align="right"
                  mdOnly
                  info="The same move minus what SPY did over exactly those days."
                />
              </tr>
            </thead>
            <tbody>
              {!calls && <SkeletonRows cols={9} rows={8} />}
              {view.map((r) => {
                // A left accent bar on hover, coloured by how the call went.
                const accent =
                  r.outcome === 'hit'
                    ? 'hover:shadow-[inset_3px_0_0_0_var(--color-up)]'
                    : r.outcome === 'miss'
                      ? 'hover:shadow-[inset_3px_0_0_0_var(--color-down)]'
                      : 'hover:shadow-[inset_3px_0_0_0_var(--color-edge)]'
                return (
                <tr
                  key={r.id}
                  onClick={() => setChart(chartTargetFor(r))}
                  className={`cursor-pointer border-t border-hairline transition-colors hover:bg-white/[0.04] ${accent}`}
                >
                  <td className="hidden px-3 py-2 text-xs text-ink-2 md:table-cell">{r.call_date}</td>
                  <td className="hidden px-3 py-2 text-xs md:table-cell">{r.source}</td>
                  <td className="px-1.5 py-2 md:px-3" onClick={(e) => e.stopPropagation()}>
                    <TickerLink code={r.code} account={account} className="font-medium">
                      {displayCode(r.code)}
                    </TickerLink>
                    {/* The three dropped columns, folded in below `md`. */}
                    <span className="mt-0.5 block text-[10px] text-ink-muted md:hidden">
                      {r.call_date} · {r.source}
                    </span>
                    {r.note && (
                      <span className="mt-0.5 block max-w-[8.5rem] truncate text-[10px] text-ink-muted md:hidden">
                        {r.note}
                      </span>
                    )}
                  </td>
                  <td className="px-1.5 py-2 md:px-3">
                    <span
                      className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        STANCE[r.stance]?.cls ?? 'border-edge text-ink-2'
                      }`}
                    >
                      {STANCE[r.stance]?.zh ?? r.stance}
                      <span className="hidden sm:inline"> {STANCE[r.stance]?.en}</span>
                    </span>
                  </td>
                  <td className="hidden max-w-[22rem] truncate px-3 py-2 text-xs text-ink-2 md:table-cell" title={r.note}>
                    {r.note || '—'}
                  </td>
                  <td className="px-1.5 py-2 md:px-3">
                    {r.skip_reason ? (
                      <span
                        className="rounded-full border border-hairline px-2 py-0.5 text-[11px] text-ink-muted"
                        title={r.skip_reason}
                      >
                        not scored
                      </span>
                    ) : (
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          OUTCOME[r.outcome]?.cls ?? 'border-edge text-ink-2'
                        }`}
                        title={r.resolved_date ? `resolved ${r.resolved_date}` : undefined}
                      >
                        {OUTCOME[r.outcome]?.label ?? r.outcome}
                      </span>
                    )}
                    <LevelChip r={r.level} raw={r.stated} />
                  </td>
                  <td className={`px-1.5 py-2 text-right text-xs md:px-3 ${moveTone(r.move_pct)}`}>
                    {signed(r.move_pct)}
                  </td>
                  <td
                    className={`hidden px-3 py-2 text-right text-xs md:table-cell ${moveTone(r.terminal_pct)}`}
                    // Flag the case that motivated this column: a miss that ended
                    // the window UP, or a hit that ended DOWN — the call the
                    // first-touch rule and the endpoint disagree on.
                    title={
                      r.terminal_pct != null &&
                      ((r.outcome === 'miss' && r.terminal_pct > 0) ||
                        (r.outcome === 'hit' && r.terminal_pct < 0))
                        ? 'The end-of-window return disagrees with the first-touch outcome'
                        : undefined
                    }
                  >
                    {r.terminal_pct != null &&
                      ((r.outcome === 'miss' && r.terminal_pct > 0) ||
                        (r.outcome === 'hit' && r.terminal_pct < 0)) && (
                      <span className="mr-1 text-ink-muted">⚠</span>
                    )}
                    {signed(r.terminal_pct)}
                  </td>
                  <td className={`hidden px-3 py-2 text-right text-xs md:table-cell ${moveTone(r.excess_pct)}`}>
                    {signed(r.excess_pct)}
                  </td>
                </tr>
                )
              })}
              {calls && view.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-ink-muted">
                    No calls match these filters
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager p={pg} className="border-t border-hairline px-4 py-2.5" />
      </div>

      <StockChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}

