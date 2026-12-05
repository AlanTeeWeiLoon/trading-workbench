// Rankings (#/rankings): leaderboards over the stocks the app already knows -
// biggest, fastest-growing, steadiest growers, serial beaters, quality stocks
// in a long downtrend. Built server-side from saved data only
// (services/rankings.py); a board is a place to look, not a buy signal.
//
// Layout: pick a board on the left (a swipeable strip on a phone), read it on
// the right - its rule drawn as a small animated diagram, its measured record as
// a ring, a podium for the top three, then the same tiles smaller for #4 on, each bar scaled to #1, rank and
// value always printed as text. A star on every stock (and Send to Watchlist
// for a board's top N) puts it on a moomoo watchlist. Each board carries its measured record: replayed at past dates, did
// its picks beat the other stocks over the next 3 months?
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { addToWatchlist, fresh, getRankings, startRankingsBackfill } from '../../api/client'
import { useDismiss } from '../../hooks/useDismiss'
import { useLocalState } from '../../hooks/usePersistentState'
import { useTickerTags } from '../../hooks/useTickerTags'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { Account, BoardMeasure, RankMeasure, RankRow, RankingsPayload } from '../../types'
import { PageIcon } from '../ui/PageIcon'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { WatchlistButton } from '../ui/WatchlistButton'

type Unit = 'cap' | 'pct' | 'quarters' | 'days' | 'gap'
type Group = 'Size' | 'Growth' | 'Earnings' | 'Momentum' | 'Quality & Value' | 'Contrarian'

type Board = {
  id: string
  group: Group
  title: string
  icon: string
  color: string
  unit: Unit
  /** one line under the title: why you'd look at this board */
  why: string
  /** the InfoTip: how it's ranked, in point form */
  rule: string
  pipsLabel?: string
}

const BOARDS: Board[] = [
  {
    id: 'market_cap', group: 'Size', title: 'Biggest Market Cap', unit: 'cap', color: '#3987e5',
    icon: 'M3 21h18M5 21V10M10 21V4M15 21v-8M20 21V7',
    why: 'The giants that move the index.',
    rule: 'Ranked by: market value today\nSource: ValueSource for the S&P 500, moomoo for the rest (moved to the latest close)',
  },
  {
    id: 'rev_growth', group: 'Growth', title: 'Fastest Revenue Growth', unit: 'pct', color: '#22c55e',
    icon: 'M3 17l6-6 4 4 8-8M15 7h6v6',
    why: 'Who grew sales the most in the latest quarter.',
    rule: 'Ranked by: latest quarter revenue vs the same quarter a year ago\nFilter: at least $50M revenue that quarter, so tiny bases do not top the list',
  },
  {
    id: 'rev_streak', group: 'Growth', title: 'Double-Digit Revenue Streak', unit: 'quarters', color: '#14b8a6',
    icon: 'M4 18h3v-4H4zM10.5 18h3V9h-3zM17 18h3V5h-3z',
    why: 'Steady growers: revenue up 10%+ year over year, quarter after quarter.',
    rule: 'Ranked by: quarters in a row with revenue growth of 10% or more\nTie-break: latest growth\nA quarter with no data ends the streak',
    pipsLabel: 'Revenue growth ≥ 10%',
  },
  {
    id: 'eps_streak', group: 'Growth', title: 'Double-Digit EPS Streak', unit: 'quarters', color: '#0ea5e9',
    icon: 'M4 18h3v-4H4zM10.5 18h3V9h-3zM17 18h3V5h-3z',
    why: 'Earnings per share up 10%+ year over year, quarter after quarter.',
    rule: 'Ranked by: quarters in a row with EPS growth of 10% or more\nGrowth off a loss does not count (no positive base)',
    pipsLabel: 'EPS growth ≥ 10%',
  },
  {
    id: 'accel', group: 'Growth', title: 'Earnings Accelerating', unit: 'quarters', color: '#a855f7',
    icon: 'M5 19c4 0 6-3 7-7s3-7 7-7M15 5h4v4',
    why: 'EPS growth that gets faster every quarter.',
    rule: 'Ranked by: quarters in a row where positive EPS growth beat the quarter before\nAt least 2 in a row to qualify',
  },
  {
    id: 'double_beat', group: 'Earnings', title: 'Double-Beat Streak', unit: 'quarters', color: '#f59e0b',
    icon: 'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z',
    why: 'Beat the consensus on both EPS and revenue, quarter after quarter.',
    rule: 'Ranked by: quarters in a row beating BOTH the EPS and the revenue estimate\nTie-break: bigger company first',
    pipsLabel: 'Double beat',
  },
  {
    id: 'eps_surprise', group: 'Earnings', title: 'Biggest EPS Surprise', unit: 'pct', color: '#eab308',
    icon: 'M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.5M15.5 15.5L19 19M19 5l-3.5 3.5M8.5 15.5L5 19',
    why: "This season's biggest beats against the EPS estimate.",
    rule: 'Ranked by: latest EPS vs the consensus estimate, in %\nFilter: reported in the last 90 days, an estimate of at least $0.05, revenue of $50M or more',
  },
  {
    id: 'beaters_soon', group: 'Earnings', title: 'Serial Beaters Reporting Soon', unit: 'quarters', color: '#fb923c',
    icon: 'M7 3v3M17 3v3M4 8h16M5 5h14v15H5zM9 14l2 2 4-4',
    why: 'A 3+ quarter double-beat streak with a report in the next 3 weeks.',
    rule: 'Filter: double-beat streak of 3 or more, next report within 21 days\nRanked by: report date, soonest first',
    pipsLabel: 'Double beat',
  },
  {
    id: 'strong_1y', group: 'Momentum', title: 'Strongest 1 Year', unit: 'pct', color: '#0ca30c',
    icon: 'M13 2L4 14h7l-1 8 9-12h-7z',
    why: 'The biggest price gains over the last 12 months.',
    rule: 'Ranked by: price change over 252 sessions (split-adjusted saved prices)\nFallback: ValueSource 1-year performance for S&P 500 names without saved prices',
  },
  {
    id: 'near_high_growth', group: 'Momentum', title: 'Growth Near Highs', unit: 'pct', color: '#10b981',
    icon: 'M3 20l6-6 4 4 8-12M17 6h4v4',
    why: 'Revenue growing 20%+ with the price within 5% of its 1-year high: leaders.',
    rule: 'Filter: latest revenue growth of 20% or more, price within 5% of its 1-year high\nRanked by: revenue growth\nNeeds saved daily prices',
  },
  {
    id: 'moat_discount', group: 'Quality & Value', title: 'Wide Moat, Biggest Discount', unit: 'gap', color: '#0d9488',
    icon: 'M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z',
    why: 'Durable businesses trading furthest below fair value.',
    rule: 'Filter: wide moat (ValueSource)\nRanked by: price vs ValueSource fair value, deepest discount first',
  },
  {
    id: 'moat_downtrend', group: 'Contrarian', title: 'Longest Downtrend, Strong Moat', unit: 'days', color: '#ef4444',
    icon: 'M3 7l6 6 4-4 8 8M21 11v6h-6',
    why: 'Quality on sale - or a moat that is cracking. Check which.',
    rule: 'Filter: wide or narrow moat, under a falling 200-day average for 40+ sessions\nRanked by: sessions in a row under the 200-day average\nNeeds saved daily prices',
  },
  {
    id: 'growing_downtrend', group: 'Contrarian', title: 'Price Falling, Revenue Growing', unit: 'days', color: '#f43f5e',
    icon: 'M3 7l6 6 4-4 8 8M14 4h7M17.5 4v7',
    why: 'The price and the business disagree: sales up 4 quarters running while the stock slides.',
    rule: 'Filter: revenue up year over year in each of the last 4 quarters, under a falling 200-day average for 40+ sessions\nRanked by: sessions under the 200-day average',
  },
]
const GROUPS: Group[] = ['Size', 'Growth', 'Earnings', 'Momentum', 'Quality & Value', 'Contrarian']

const UNIVERSES = [
  { id: 'all', label: 'All US' },
  { id: 'sp500', label: 'S&P 500' },
  { id: 'watchlist', label: 'Watchlist' },
] as const
const SIZES = [
  { v: 0, label: 'Any Size' },
  { v: 2, label: '$2B+' },
  { v: 10, label: '$10B+' },
  { v: 100, label: '$100B+' },
]

// ---- formatting -----------------------------------------------------------------

const capFmt = (v: number | null | undefined) => {
  if (v == null) return '—'
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`
  if (v >= 1e9) return `$${(v / 1e9).toFixed(v >= 1e11 ? 0 : 1)}B`
  return `$${(v / 1e6).toFixed(0)}M`
}
const pct = (v: number | null | undefined, signed = true) =>
  v == null ? '—' : `${signed && v > 0 ? '+' : ''}${(v * 100).toFixed(Math.abs(v) >= 10 ? 0 : 1)}%`
const shortDate = (d: string | null | undefined) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric' }) : '—'

function valueText(b: Board, r: RankRow): { big: string; small?: string } {
  switch (b.unit) {
    case 'cap':
      return { big: capFmt(r.value) }
    case 'pct':
      return { big: pct(r.value) }
    case 'quarters':
      return { big: `${r.value ?? 0}`, small: r.value === 1 ? 'qtr' : 'qtrs' }
    case 'days':
      return { big: `${r.value ?? 0}${r.capped ? '+' : ''}`, small: 'days' }
    case 'gap':
      return { big: `${Math.abs(r.value ?? 0).toFixed(0)}%`, small: 'below' }
  }
}

/** 0-1 bar length, scaled to the board's #1. */
const barOf = (rows: RankRow[]) => {
  const top = Math.max(...rows.map((r) => Math.abs(r.value ?? 0)), 1e-9)
  return (r: RankRow) => Math.max(0.03, Math.abs(r.value ?? 0) / top)
}

// ---- small pieces ---------------------------------------------------------------

function Pips({ pips, label }: { pips: RankRow['pips']; label?: string }) {
  if (!pips?.length) return null
  return (
    <span
      className="inline-flex items-center gap-[2px]"
      title={`${label ?? 'Quarter'} - oldest to newest (green = yes, red = no, hollow = no data)`}
      aria-label={`${pips.filter((p) => p === 'hit').length} of ${pips.length} quarters`}
    >
      {pips.map((p, i) => (
        <span
          key={i}
          className={`h-2 w-[7px] rounded-[2px] ${p === 'hit' ? 'bg-up' : p === 'miss' ? 'bg-down/60' : 'border border-edge'}`}
        />
      ))}
    </span>
  )
}

function MoatChip({ moat }: { moat: string | null }) {
  if (!moat || moat === 'NO_MOAT') return null
  const wide = moat === 'WIDE'
  return (
    <span
      className={`rounded px-1 py-px text-[10px] font-semibold ${wide ? 'bg-up/15 text-up' : 'bg-warn/15 text-warn'}`}
      title={`ValueSource: ${wide ? 'wide' : 'narrow'} moat`}
    >
      {wide ? 'Wide Moat' : 'Narrow Moat'}
    </span>
  )
}

/** The board-specific fact under a row's name. */
function Detail({ b, r, center = false }: { b: Board; r: RankRow; center?: boolean }) {
  const bits: ReactNode[] = []
  if (b.id === 'rev_growth' && r.rev != null) bits.push(`${r.latest ?? ''} revenue ${capFmt(r.rev)}`)
  if ((b.id === 'rev_streak' || b.id === 'eps_streak') && r.growth != null) bits.push(`Latest ${pct(r.growth)}`)
  if (b.id === 'accel' && r.series) {
    const s = r.series.filter((x): x is number => x != null).slice(-3)
    bits.push(`EPS growth ${s.map((x) => pct(x)).join(' → ')}`)
  }
  if (b.id === 'eps_surprise' && r.eps != null && r.eps_est != null)
    bits.push(`EPS $${r.eps.toFixed(2)} vs $${r.eps_est.toFixed(2)} est · ${shortDate(r.report_date)}`)
  if (b.id === 'beaters_soon' && r.next_date) bits.push(<b key="d" className="text-warn">Reports {shortDate(r.next_date)}</b>)
  if ((b.id === 'moat_downtrend' || b.id === 'growing_downtrend') && r.since) bits.push(`Under the 200-day since ${shortDate(r.since)}`)
  if (b.id === 'growing_downtrend' && r.growth != null) bits.push(`Revenue ${pct(r.growth)}`)
  if (b.unit !== 'cap' && r.cap) bits.push(capFmt(r.cap))
  if ((b.unit === 'days' || b.id === 'strong_1y' || b.id === 'near_high_growth') && r.from_high != null)
    bits.push(r.from_high > -0.005 ? 'At its 1Y high' : `${pct(r.from_high)} from 1Y high`)
  if (b.id !== 'moat_discount' && r.fv_gap != null)
    bits.push(r.fv_gap < 0 ? `${Math.abs(r.fv_gap).toFixed(0)}% below fair value` : `${r.fv_gap.toFixed(0)}% above fair value`)
  return (
    <span className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ink-muted ${center ? 'justify-center text-[10.5px] leading-tight' : 'text-[11px]'}`}>
      <MoatChip moat={r.moat} />
      {bits.map((x, i) => (
        <span key={i}>{x}</span>
      ))}
    </span>
  )
}

const MEDAL = ['#f5c542', '#c0c7d1', '#d08a52']

const STEP = [30, 20, 12] // pedestal height (px) for #1, #2, #3

function Podium({ b, rows, account }: { b: Board; rows: RankRow[]; account: Account }) {
  const top = rows.slice(0, 3)
  // #2 · #1 · #3, with #1 standing tallest
  const order = top.length === 3 ? [top[1], top[0], top[2]] : top
  return (
    <div className={`grid items-end gap-2 ${top.length === 3 ? 'grid-cols-3' : top.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
      {order.map((r, i) => {
        const rank = rows.indexOf(r)
        const v = valueText(b, r)
        return (
          <div key={r.code} className="ui-rise flex min-w-0 flex-col" style={{ animationDelay: `${(rank === 0 ? 0 : 120 + i * 60)}ms` }}>
            <div className="relative min-w-0">
              <a
                href={stockHref(r.code, account)}
                className="ui-lift relative flex min-w-0 flex-col items-center gap-1 rounded-t-xl border border-b-0 bg-surface px-2 pb-3 text-center"
                style={{
                  borderColor: `${MEDAL[rank]}66`,
                  paddingTop: rank === 0 ? '1.9rem' : rank === 1 ? '1.1rem' : '0.8rem',
                  background: `linear-gradient(180deg, ${MEDAL[rank]}22, transparent 75%)`,
                }}
              >
                {rank === 0 && <span className="rk-shine" />}
                {rank === 0 && (
                  <svg viewBox="0 0 24 24" className="rk-bob absolute left-1/2 top-1 h-5 w-5 -translate-x-1/2" fill={MEDAL[0]} aria-hidden>
                    <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z" />
                  </svg>
                )}
                <span
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-bold text-page"
                  style={{ background: MEDAL[rank], boxShadow: `0 0 0 3px ${MEDAL[rank]}33` }}
                >
                  {rank + 1}
                </span>
                <span className="ticker-link text-[17px] font-bold leading-tight text-ink @lg/rank:text-[20px]">{displayCode(r.code)}</span>
                <span className="line-clamp-2 break-words text-[11px] leading-tight text-ink-muted">{r.name}</span>
                <span className="mt-1 whitespace-nowrap text-[20px] font-bold tabular-nums leading-none @lg/rank:text-[26px]" style={{ color: b.color }}>
                  {v.big}
                  {v.small && <span className="ml-1 text-[11px] font-medium text-ink-muted">{v.small}</span>}
                </span>
                {b.id === 'beaters_soon' && r.next_date && <span className="text-[11px] font-semibold text-warn">Reports {shortDate(r.next_date)}</span>}
                {r.pips && <Pips pips={r.pips} label={b.pipsLabel} />}
                <MoatChip moat={r.moat} />
              </a>
              <span className="absolute right-1 top-1">
                <WatchlistButton code={r.code} variant="icon" />
              </span>
            </div>
            {/* the step it stands on */}
            <span
              className="home-rise-y block rounded-b-lg"
              style={{ height: STEP[rank], background: `linear-gradient(180deg, ${MEDAL[rank]}aa, ${MEDAL[rank]}33)`, animationDelay: `${200 + i * 80}ms` }}
              aria-hidden
            />
          </div>
        )
      })}
    </div>
  )
}

/** #4 onwards: the podium tile, smaller, in a grid. */
function RankTiles({ b, rows, account, from = 3, limit }: { b: Board; rows: RankRow[]; account: Account; from?: number; limit: number }) {
  const bar = barOf(rows)
  return (
    <ol className="grid grid-cols-2 gap-2 @lg/rank:grid-cols-3 @3xl/rank:grid-cols-4 @6xl/rank:grid-cols-5">
      {rows.slice(from, limit).map((r, i) => {
        const rank = from + i + 1
        const v = valueText(b, r)
        // only the first screenful animates in; tiles added by Show All
        // appear at once (they used to wait out the stagger, ~0.4 s)
        const intro = i < 12
        return (
          <li key={r.code} className={`relative min-w-0 ${intro ? 'ui-rise' : ''}`} style={intro ? { animationDelay: `${i * 25}ms` } : undefined}>
            <span className="absolute right-1 top-1 z-10">
              <WatchlistButton code={r.code} variant="icon" />
            </span>
            <a
              href={stockHref(r.code, account)}
              className="ui-lift flex h-full min-w-0 flex-col items-center gap-1 rounded-xl border border-hairline px-2 pb-2.5 pt-2 text-center hover:border-edge"
              style={{ background: `linear-gradient(180deg, ${b.color}14, transparent 65%)` }}
            >
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-edge px-1 text-[11px] font-bold tabular-nums text-ink">
                {rank}
              </span>
              <span className="ticker-link text-[15px] font-bold leading-tight text-ink">{displayCode(r.code)}</span>
              <span className="line-clamp-2 break-words text-[10.5px] leading-tight text-ink-muted">{r.name}</span>
              <span className="whitespace-nowrap text-[17px] font-bold tabular-nums leading-none" style={{ color: b.color }}>
                {v.big}
                {v.small && <span className="ml-1 text-[10.5px] font-medium text-ink-muted">{v.small}</span>}
              </span>
              <span className="block h-1 w-full overflow-hidden rounded-full bg-edge/40">
                <span
                  className={`block h-full rounded-full ${intro ? 'home-grow' : ''}`}
                  style={{ width: `${bar(r) * 100}%`, background: `linear-gradient(90deg, ${b.color}55, ${b.color})`, animationDelay: intro ? `${i * 25}ms` : undefined }}
                />
              </span>
              {r.pips && <Pips pips={r.pips} label={b.pipsLabel} />}
              <Detail b={b} r={r} center />
            </a>
          </li>
        )
      })}
    </ol>
  )
}

const VERDICT: Record<BoardMeasure['verdict'], { label: string; cls: string }> = {
  edge: { label: 'Measured Edge', cls: 'bg-up/15 text-up' },
  weak: { label: 'Slight Edge, Not Proven', cls: 'bg-warn/15 text-warn' },
  none: { label: 'No Edge Found', cls: 'bg-down/12 text-down' },
  thin: { label: 'Too Little History', cls: 'bg-edge/50 text-ink-muted' },
  na: { label: 'Not Measured', cls: 'bg-edge/50 text-ink-muted' },
}

const signedPct = (v: number | null | undefined) => (v == null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`)

/** The board's record when replayed at past dates, as point-form tip text. */
function measureTip(m: BoardMeasure, meta: RankMeasure | undefined): string {
  if (m.verdict === 'na') return m.why ?? ''
  const months = Math.round((meta?.hold ?? 63) / 21)
  return [
    `Test: rebuilt this board every month from ${shortDate(meta?.first)} to ${shortDate(meta?.last)} using only what was known that day, held its top ${meta?.picks_per_date ?? 20} for ${months} months`,
    `Beat the median stock: ${((m.beat_rate ?? 0) * 100).toFixed(0)}% of ${m.picks} picks (a coin flip is 50%)`,
    `Vs the average stock: ${signedPct(m.avg_excess)} per pick, likely range ${signedPct(m.lo)} to ${signedPct(m.hi)}`,
    'Edge needs: 55%+ beating the median and a range above 0',
    `Universe: the ~${meta?.universe ?? 0} stocks with saved prices (S&P 500, watchlists, names looked at) - not the whole market; moat is today's rating`,
  ].join('\n')
}

function MeasureBadge({ m, meta }: { m: BoardMeasure | undefined; meta: RankMeasure | undefined }) {
  if (!m) {
    return meta?.running ? <span className="rounded-full bg-edge/50 px-2 py-0.5 text-[11px] text-ink-muted">Measuring…</span> : null
  }
  const v = m.verdict === 'none' && (m.hi ?? 0) < 0 ? { label: 'Lagged the Market', cls: VERDICT.none.cls } : VERDICT[m.verdict]
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${v.cls}`}>{v.label}</span>
}

function BoardIcon({ b, size = 'md' }: { b: Board; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-7 w-7' : 'h-9 w-9'
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-lg ${box}`} style={{ background: `${b.color}22`, color: b.color }}>
      <svg viewBox="0 0 24 24" className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={b.icon} />
      </svg>
    </span>
  )
}

// ---- diagrams: what each board looks for, drawn ---------------------------------

/** A small animated sketch of the board's rule (bars rise, lines draw, marks pop). */
function BoardDiagram({ b, className = 'h-16 w-[7.5rem]' }: { b: Board; className?: string }) {
  const c = b.color
  const muted = 'var(--color-edge)'
  const ink = 'var(--color-ink-muted)'
  const bar = (x: number, h: number, i: number, fill = c, w = 10) => (
    <rect key={`b${i}`} x={x} y={58 - h} width={w} height={h} rx={2} fill={fill} className="rk-rise" style={{ animationDelay: `${i * 70}ms` }} />
  )
  const line = (d: string, stroke = c, dash?: string, w = 2.2) =>
    dash ? (
      <path d={d} fill="none" stroke={stroke} strokeWidth={1.4} strokeDasharray={dash} />
    ) : (
      <path d={d} pathLength={1} className="pa-draw" fill="none" stroke={stroke} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />
    )
  const dot = (x: number, y: number, i: number, fill = c, r = 3) => (
    <circle key={`d${i}`} cx={x} cy={y} r={r} fill={fill} className="rk-pop" style={{ animationDelay: `${300 + i * 90}ms` }} />
  )
  const label = (x: number, y: number, t: string, anchor: 'start' | 'end' = 'start') => (
    <text x={x} y={y} fontSize={7} fill={ink} textAnchor={anchor}>
      {t}
    </text>
  )
  let body: ReactNode
  switch (b.id) {
    case 'market_cap':
      body = [52, 42, 35, 28, 22, 16].map((h, i) => bar(8 + i * 18, h, i))
      break
    case 'rev_growth':
      body = (
        <>
          {[10, 16, 24, 34, 48].map((h, i) => bar(10 + i * 20, h, i, `${c}${i === 4 ? '' : '88'}`))}
          {line('M14 46 L34 40 L54 32 L74 22 L96 6')}
          {dot(96, 6, 0)}
        </>
      )
      break
    case 'rev_streak':
    case 'eps_streak':
      body = (
        <>
          {/* the 10% bar: misses (grey) stay under it, the streak (colour) clears it;
              the label sits left of the bars so nothing covers it */}
          {[11, 8, 24, 22, 29, 33, 31, 40].map((h, i) =>
            bar(26 + i * 12, h, i, i < 2 ? 'color-mix(in srgb, var(--color-ink-muted) 45%, transparent)' : c, 8),
          )}
          <path d="M22 40 L120 40" fill="none" stroke="var(--color-ink-2)" strokeWidth={1.2} strokeDasharray="3 2.5" opacity={0.85} />
          <text x={2} y={43} fontSize={9} fontWeight={700} fill="var(--color-ink-2)">
            10%
          </text>
        </>
      )
      break
    case 'accel':
      body = (
        <>
          {line('M6 56 C 40 55, 72 44, 112 6')}
          {[
            [24, 54],
            [50, 49],
            [74, 38],
            [96, 20],
            [112, 6],
          ].map(([x, y], i) => dot(x, y, i))}
        </>
      )
      break
    case 'double_beat':
      body = [0, 1, 2, 3].map((i) => (
        <g key={i}>
          {bar(10 + i * 27, 30 + i * 5, i)}
          {bar(21 + i * 27, 22 + i * 4, i + 4, `${c}99`, 7)}
          <path d={`M8 ${58 - (24 + i * 5)} h14 M19 ${58 - (17 + i * 4)} h11`} stroke={ink} strokeWidth={1.4} strokeDasharray="2 2" />
        </g>
      ))
      break
    case 'eps_surprise':
      body = (
        <>
          {bar(30, 22, 0, muted, 18)}
          {bar(66, 50, 1, c, 18)}
          {line('M28 36 L106 36', ink, '3 3')}
          {label(30, 33, 'estimate')}
          {line('M75 26 L75 12 M70 17 L75 12 L80 17', 'var(--color-page)', undefined, 2)}
        </>
      )
      break
    case 'beaters_soon':
      body = (
        <>
          <rect x={34} y={8} width={52} height={48} rx={6} fill="none" stroke={c} strokeWidth={2} className="rk-pop" />
          <path d="M34 20 H86 M46 4 V12 M74 4 V12" stroke={c} strokeWidth={2} strokeLinecap="round" />
          {line('M48 38 L57 46 L73 28')}
        </>
      )
      break
    case 'strong_1y':
      body = (
        <>
          {line('M6 54 L22 46 L32 50 L48 34 L60 38 L78 20 L90 24 L112 6')}
          {dot(112, 6, 0)}
        </>
      )
      break
    case 'near_high_growth':
      body = (
        <>
          {line('M4 10 L116 10', ink, '3 3')}
          {label(116, 7, '1Y high', 'end')}
          {line('M6 54 L24 44 L38 48 L58 30 L74 34 L96 16 L112 13')}
          {dot(112, 13, 0)}
        </>
      )
      break
    case 'moat_discount':
      body = (
        <>
          {line('M4 14 L116 14', ink, '3 3')}
          {label(6, 11, 'fair value')}
          <path d="M84 24 l12 5 v8 c0 8 -6 13 -12 15 c-6 -2 -12 -7 -12 -15 v-8 z" fill={`${c}33`} stroke={c} strokeWidth={1.6} className="rk-pop" />
          {line('M40 18 L40 42 M35 37 L40 42 L45 37', c, undefined, 2)}
          {dot(40, 48, 0, c, 4)}
        </>
      )
      break
    case 'moat_downtrend':
      body = (
        <>
          {line('M4 16 C 40 18, 80 28, 116 38', ink, '4 3')}
          {label(116, 33, '200-day', 'end')}
          {line('M4 22 L20 30 L30 26 L48 38 L60 34 L80 46 L96 42 L114 54')}
          {dot(114, 54, 0)}
        </>
      )
      break
    case 'growing_downtrend':
      body = (
        <>
          {[12, 18, 24, 31, 38].map((h, i) => bar(12 + i * 22, h, i, `${'#22c55e'}66`, 12))}
          {line('M8 10 L30 16 L44 14 L66 28 L82 26 L112 44')}
          {dot(112, 44, 0)}
        </>
      )
      break
    default:
      body = null
  }
  return (
    <svg viewBox="0 0 120 62" className={`shrink-0 overflow-visible ${className}`} aria-hidden>
      <path d="M2 58.5 H118" stroke={muted} strokeWidth={1} />
      {body}
    </svg>
  )
}

/** How often the board's picks beat the median stock, as a ring with the coin-flip (50%) mark. */
function BeatRing({ m, className = 'h-16 w-16' }: { m: BoardMeasure; className?: string }) {
  const r = 24
  const len = 2 * Math.PI * r
  const rate = m.beat_rate ?? 0
  const tone = m.verdict === 'edge' ? 'var(--color-up)' : m.verdict === 'weak' ? 'var(--color-warn)' : 'var(--color-down)'
  return (
    <svg viewBox="0 0 64 64" className={`shrink-0 ${className}`} role="img" aria-label={`Beat the median stock ${Math.round(rate * 100)}% of the time`}>
      <circle cx={32} cy={32} r={r} fill="none" stroke="var(--color-edge)" strokeWidth={6} opacity={0.5} />
      <circle
        cx={32}
        cy={32}
        r={r}
        fill="none"
        stroke={tone}
        strokeWidth={6}
        strokeLinecap="round"
        strokeDasharray={`${len * rate} ${len}`}
        transform="rotate(-90 32 32)"
        className="home-gauge"
        style={{ ['--gauge-len' as string]: `${len * rate}`, strokeDashoffset: 0 }}
      />
      {/* the 50% coin-flip mark, at the bottom */}
      <path d="M32 52 V60" stroke="var(--color-ink)" strokeWidth={1.6} />
      <text x={32} y={35} textAnchor="middle" fontSize={13} fontWeight={700} fill="var(--color-ink)">
        {Math.round(rate * 100)}%
      </text>
    </svg>
  )
}

const GROUP_ICON: Record<Group, string> = {
  Size: 'M3 21h18M5 21V10M10 21V4M15 21v-8M20 21V7',
  Growth: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  Earnings: 'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z',
  Momentum: 'M13 2L4 14h7l-1 8 9-12h-7z',
  'Quality & Value': 'M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z',
  Contrarian: 'M3 7l6 6 4-4 8 8M21 11v6h-6',
}

// ---- Send to Watchlist -------------------------------------------------------------

/** Put a board's top stocks on one of your moomoo watchlists in one go. */
function SendToWatchlist({ rows }: { rows: RankRow[] }) {
  const { groupNames, tagsFor, refreshWatchlists } = useTickerTags()
  const canWrite = useCanWrite()
  const [lastGroup, setLastGroup] = useLocalState<string>('watchlist.lastGroup', '')
  const [open, setOpen] = useState(false)
  const [n, setN] = useState(5)
  const [group, setGroup] = useState('')
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useDismiss(panel, () => !busy && setOpen(false), { active: open, root: () => wrap.current, scroll: false })
  const chosen = group || (groupNames.includes(lastGroup) ? lastGroup : groupNames.find((g) => /inbox/i.test(g)) ?? groupNames[0] ?? '')
  const picks = rows.slice(0, n)
  const already = new Set(picks.filter((r) => tagsFor(r.code).watchlists.includes(chosen)).map((r) => r.code))
  const todo = picks.filter((r) => !already.has(r.code))

  const send = async () => {
    if (!chosen || !todo.length) return
    setErr(null)
    setBusy({ done: 0, total: todo.length })
    let ok = 0
    try {
      for (const r of todo) {
        await addToWatchlist(chosen, r.code)
        ok++
        setBusy({ done: ok, total: todo.length })
      }
      setLastGroup(chosen)
      pushToast(`${ok} stock${ok === 1 ? '' : 's'} added to ${chosen}`, { tone: 'success', href: '#/watchlist' })
      setOpen(false)
    } catch (e) {
      setErr(`${ok} added, then: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(null)
      refreshWatchlists()
    }
  }

  if (rows.length === 0) return null
  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        disabled={!canWrite}
        title={canWrite ? 'Add this board\'s top stocks to a watchlist' : CANNOT_WRITE_HINT}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-hairline px-2 py-1 text-[11.5px] text-ink-muted hover:border-edge hover:text-ink disabled:opacity-50"
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.9} aria-hidden>
          <path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" strokeLinejoin="round" />
        </svg>
        Send to Watchlist
      </button>
      {open && (
        <div ref={panel} className="tip-surface ui-pop absolute right-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] space-y-2.5 !p-3 text-left">
          <div className="space-y-1">
            <span className="text-[11px] font-medium text-ink-muted">How Many</span>
            <div className="flex gap-1">
              {[3, 5, 10].map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setN(k)}
                  disabled={k > rows.length && k !== 3}
                  className={`flex-1 rounded-md px-2 py-1 text-[12px] font-medium ${n === k ? 'bg-brand text-on-brand' : 'bg-edge/40 text-ink-muted hover:text-ink'} disabled:opacity-40`}
                >
                  Top {k}
                </button>
              ))}
            </div>
          </div>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-ink-muted">To List</span>
            <select
              value={chosen}
              onChange={(e) => setGroup(e.target.value)}
              className="w-full rounded-md border border-hairline bg-page px-2 py-1.5 text-[12.5px] text-ink"
            >
              {groupNames.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-1">
            {picks.map((r) => (
              <span
                key={r.code}
                className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${already.has(r.code) ? 'bg-edge/40 text-ink-muted line-through' : 'bg-brand/15 text-ink'}`}
                title={already.has(r.code) ? `Already on ${chosen}` : undefined}
              >
                {displayCode(r.code)}
              </span>
            ))}
          </div>
          {already.size > 0 && <p className="text-[11px] text-ink-muted">{already.size} already on {chosen} - skipped.</p>}
          {err && <p className="text-[11px] text-down">{err}</p>}
          <button
            type="button"
            disabled={!chosen || !todo.length || !!busy}
            onClick={() => void send()}
            className="w-full rounded-md bg-brand py-1.5 text-[12.5px] font-semibold text-on-brand disabled:opacity-50"
          >
            {busy ? `Adding… ${busy.done}/${busy.total}` : todo.length ? `Add ${todo.length} to ${chosen}` : 'All already on this list'}
          </button>
        </div>
      )}
    </div>
  )
}

// ---- the open board (right) -----------------------------------------------------

function OpenBoard({ b, rows, account, measure }: { b: Board; rows: RankRow[]; account: Account; measure: RankMeasure | undefined }) {
  const [limit, setLimit] = useState(15)
  useEffect(() => setLimit(15), [b.id])
  const compare = rows.slice(0, 5).map((r) => displayCode(r.code)).join(',')
  const m = measure?.boards?.[b.id]
  const sectionRef = useRef<HTMLElement>(null)
  const months = Math.round((measure?.hold ?? 63) / 21)
  return (
    <section
      ref={sectionRef}
      className="@container/rank rk-swap min-w-0 space-y-4 rounded-2xl border bg-surface p-4"
      style={{ borderColor: `${b.color}55`, boxShadow: `0 18px 50px -34px ${b.color}` }}
    >
      {/* hero: a tinted banner (title + the rule drawn; the rule's wording on
          the title's info icon), then one strip with how it did (left) and what you can do (right) */}
      <header className="-mx-4 -mt-4 overflow-hidden rounded-t-2xl border-b border-hairline">
        <div
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 pb-3 pt-4"
          style={{ background: `linear-gradient(115deg, ${b.color}2e, ${b.color}0a 45%, transparent 80%)` }}
        >
          <div className="min-w-0 space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: b.color }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: b.color, boxShadow: `0 0 8px ${b.color}` }} />
              {b.group}
            </span>
            <h3 className="text-[20px] font-bold leading-tight text-ink [text-wrap:balance]">
              {b.title}
              {/* how it's ranked: on hover, not as rows under the banner */}
              <InfoTip content={b.rule} maxWidth="24rem" className="ml-1.5 align-middle" />
            </h3>
            <p className="text-[12.5px] text-ink-2">{b.why}</p>
          </div>
          <BoardDiagram key={b.id} b={b} className="h-14 w-24 @3xl/rank:h-20 @3xl/rank:w-36" />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline bg-page/40 px-4 py-2.5">
          {m && m.verdict !== 'na' && m.verdict !== 'thin' ? (
            <div className="flex min-w-0 items-center gap-2.5">
              <BeatRing m={m} className="h-12 w-12" />
              <div className="min-w-0 space-y-0.5">
                <MeasureBadge m={m} meta={measure} />
                <p className="text-[11px] leading-snug text-ink-muted">
                  Beat the median stock <b className="text-ink">{Math.round((m.beat_rate ?? 0) * 100)}%</b> of the time ·{' '}
                  <b className={(m.avg_excess ?? 0) >= 0 ? 'text-up' : 'text-down'}>{signedPct(m.avg_excess)}</b> vs average over {months} months
                  <InfoTip content={measureTip(m, measure)} maxWidth="24rem" className="ml-1 align-middle" />
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <MeasureBadge m={m} meta={measure} />
              {m && <span className="text-[11px] text-ink-muted">{m.why ?? (m.verdict === 'thin' ? 'Not enough past picks yet' : '')}</span>}
            </div>
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
            <span className="rounded-full bg-edge/40 px-2 py-0.5 text-[11px] text-ink-muted">{rows.length >= 50 ? 'Top 50' : `${rows.length} qualify`}</span>
            {rows.length >= 2 && (
              <a href={`#/compare/${compare}`} className="whitespace-nowrap rounded-lg border border-hairline px-2 py-1 text-[11.5px] text-ink-muted hover:border-edge hover:text-ink">
                Compare Top {Math.min(5, rows.length)}
              </a>
            )}
            <SendToWatchlist rows={rows} />
          </div>
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-edge px-3 py-6 text-center text-[12.5px] text-ink-muted">
          No stock qualifies in this universe and size. Try All US or Any Size.
        </p>
      ) : (
        <>
          <Podium b={b} rows={rows} account={account} />
          {rows.length > 3 && <RankTiles b={b} rows={rows} account={account} limit={limit} />}
          {rows.length > 15 && (
            <button
              type="button"
              aria-expanded={limit > 15}
              onClick={() => {
                if (limit > 15) {
                  setLimit(15)
                  // the list just got much shorter: bring the board back into view
                  const el = sectionRef.current
                  if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
                } else setLimit(50)
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-hairline py-1.5 text-[12.5px] text-ink-muted hover:border-edge hover:text-ink"
            >
              <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 transition-transform ${limit > 15 ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M6 9l6 6 6-6" />
              </svg>
              {limit > 15 ? 'Show Top 15 Only' : `Show All ${rows.length}`}
            </button>
          )}
        </>
      )}
    </section>
  )
}

// ---- the board picker (left; a swipeable strip on a phone) --------------------------

function BoardPicker({
  data,
  active,
  onPick,
}: {
  data: RankingsPayload | null
  active: Board
  onPick: (id: string) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  // keep the picked board in view in the phone strip
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [active.id])
  const item = (b: Board, i: number) => {
    const rows = data?.boards[b.id] ?? []
    const m = data?.measure.boards?.[b.id]
    const on = b.id === active.id
    const dotTone =
      !m ? 'bg-edge' : m.verdict === 'edge' ? 'bg-up' : m.verdict === 'weak' ? 'bg-warn' : m.verdict === 'none' ? 'bg-down' : 'bg-edge'
    return (
      <button
        key={b.id}
        type="button"
        aria-current={on}
        onClick={() => onPick(b.id)}
        className={`ui-rise group relative flex w-[13.5rem] shrink-0 snap-start items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition @4xl/rk:w-full ${
          on ? 'bg-surface' : 'border-transparent hover:border-hairline hover:bg-surface/60'
        }`}
        style={{
          animationDelay: `${i * 30}ms`,
          ...(on ? { borderColor: `${b.color}77`, boxShadow: `inset 3px 0 0 ${b.color}, 0 10px 30px -20px ${b.color}` } : {}),
        }}
      >
        <BoardIcon b={b} size="sm" />
        <span className="min-w-0 flex-1">
          <span className={`block text-[12.5px] font-semibold leading-tight ${on ? 'text-ink' : 'text-ink-2 group-hover:text-ink'}`}>{b.title}</span>
          <span className="mt-0.5 block text-[10.5px] text-ink-muted">
            {data ? (rows.length ? rows.slice(0, 3).map((r) => displayCode(r.code)).join(' · ') : 'None qualify') : '…'}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className={`h-2 w-2 rounded-full ${dotTone}`} title={m ? VERDICT[m.verdict].label : 'Not measured yet'} />
          <span className="text-[10px] tabular-nums text-ink-muted">{data ? (rows.length >= 50 ? '50+' : rows.length) : ''}</span>
        </span>
      </button>
    )
  }
  let i = 0
  return (
    <nav aria-label="Boards" className="min-w-0 @4xl/rk:sticky @4xl/rk:top-4 @4xl/rk:max-h-[calc(100vh-7rem)] @4xl/rk:overflow-y-auto @4xl/rk:pr-1">
      {/* phone / narrow: one swipeable strip */}
      <div ref={strip} className="flex snap-x gap-2 overflow-x-auto pb-2 @4xl/rk:hidden">
        {BOARDS.map((b) => item(b, i++))}
      </div>
      {/* wide: grouped list */}
      <div className="hidden space-y-3 @4xl/rk:block">
        {GROUPS.map((g) => (
          <div key={g} className="space-y-1">
            <h4 className="flex items-center gap-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d={GROUP_ICON[g]} />
              </svg>
              {g}
            </h4>
            {BOARDS.filter((b) => b.group === g).map((b) => item(b, i++))}
          </div>
        ))}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pt-1 text-[10.5px] text-ink-muted">
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-up" />Edge</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-warn" />Not proven</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-down" />No edge</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-edge" />Not measured</span>
        </p>
      </div>
    </nav>
  )
}

// ---- page ------------------------------------------------------------------------

function Seg<T extends string | number>({ items, value, onChange, label }: { items: { v: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-hairline bg-surface p-0.5">
      {items.map((it) => (
        <button
          key={String(it.v)}
          type="button"
          role="radio"
          aria-checked={value === it.v}
          onClick={() => onChange(it.v)}
          className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[12.5px] font-medium transition ${value === it.v ? 'bg-brand text-on-brand' : 'text-ink-muted hover:text-ink'}`}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}

export function RankingsPage({ account, board }: { account: Account; board?: string }) {
  const [universe, setUniverse] = useLocalState<string>('rankings.universe', 'all')
  const [minCap, setMinCap] = useLocalState<number>('rankings.minCap', 2)
  const [data, setData] = useState<RankingsPayload | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const active = BOARDS.find((b) => b.id === board) ?? BOARDS[0]

  const load = (force = false) => {
    const go = () => getRankings(universe, minCap)
    ;(force ? fresh(go) : go())
      .then((d) => {
        setData(d)
        setErr(null)
      })
      .catch((e: Error) => setErr(e.message))
  }
  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [universe, minCap])

  // while Fill History or the measurement runs, re-read every 15 s
  const running = (data?.backfill.running || data?.measure.running) ?? false
  useEffect(() => {
    if (!running) return
    const t = window.setInterval(() => load(true), 15_000)
    return () => window.clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, universe, minCap])

  const pick = (id: string) => {
    window.location.hash = `#/rankings/${id}`
    // the panel sits under the strip on a phone: bring its top into view
    const el = panel.current
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const bf = data?.backfill
  const cov = data?.coverage

  return (
    <div className="page-enter space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="rankings" />
          Rankings
        </h2>
        <p className="text-[12.5px] text-ink-muted">Leaderboards from the app&apos;s saved earnings, prices and fair values. Where to look - not a buy signal.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Seg label="Universe" items={UNIVERSES.map((u) => ({ v: u.id as string, label: u.label }))} value={universe} onChange={setUniverse} />
        <Seg label="Company size" items={SIZES} value={minCap} onChange={setMinCap} />
        {cov && (
          <span className="flex flex-wrap items-center gap-x-2 text-[11.5px] text-ink-muted">
            <span>
              <b className="text-ink">{data.pool.toLocaleString()}</b> stocks in view
            </span>
            <InfoTip
              maxWidth="22rem"
              content={[
                `Earnings: ${cov.earnings.toLocaleString()} stocks with reports since ${shortDate(cov.since)}`,
                `Prices: ${cov.prices.toLocaleString()} stocks with fresh saved daily prices (the trend boards)`,
                `Moat: ${cov.moat.toLocaleString()} stocks rated by ValueSource`,
                'Size: a stock with no known market value is left out when a size floor is on',
              ].join('\n')}
            />
          </span>
        )}
        {bf && (bf.missing > 0 || bf.running) && (
          <button
            type="button"
            disabled={bf.running}
            onClick={() => startRankingsBackfill().then(() => load(true)).catch((e: Error) => setErr(e.message))}
            title="Fetch the older weeks of the earnings calendar so streaks are not cut short (one paced moomoo call per week, no candle quota)"
            className="ml-auto rounded-lg border border-hairline px-2.5 py-1 text-[12px] text-ink-muted hover:border-edge hover:text-ink disabled:opacity-80"
          >
            {bf.running ? `Filling History… ${bf.done}/${bf.total} weeks` : `Fill History (${bf.missing} weeks)`}
          </button>
        )}
      </div>
      {bf?.error && <p className="text-[12px] text-down">Fill History stopped: {bf.error}</p>}
      {err && <p className="text-[12px] text-down">{err}</p>}

      <div className="@container/rk">
        <div className="grid items-start gap-4 @4xl/rk:grid-cols-[16.5rem_minmax(0,1fr)]">
          <BoardPicker data={data} active={active} onPick={pick} />
          <div ref={panel} className="min-w-0 scroll-mt-20">
            {data ? (
              <OpenBoard key={active.id} b={active} rows={data.boards[active.id] ?? []} account={account} measure={data.measure} />
            ) : (
              <div className="space-y-3 rounded-2xl border border-hairline bg-surface p-4">
                <SkeletonBar className="h-20 w-full" />
                <div className="grid grid-cols-3 gap-2">
                  <SkeletonBar className="h-32" />
                  <SkeletonBar className="h-40" />
                  <SkeletonBar className="h-28" />
                </div>
                <SkeletonBar className="h-40" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
