// The Dashboard's "Your Stocks" widgets and the welcome bar's at-a-glance strip:
// the things a returning trader looks for first — what they opened lately, what
// they hold, what moved, which alerts are about to fire, which of their names
// trade below fair value, and what they were in the middle of learning.
// Lists stay short (five-ish rows) so the Dashboard reads at a glance; each one
// links to the page that has the full story.
import { QUOTE_POLL } from '../../lib/marketClock'
import { AnalyzerChip, usePositionReviews } from '../account/AnalyzerChip'
import { useEffect, useMemo, useState } from 'react'
import { getAlerts, getEarningsWeek, getLessonsBrief, getQuotes, getTasks, getValuations, getVideoNotes, peekTasks, TASKS_EVENT } from '../../api/client'
import { CATEGORY, CATEGORY_ORDER } from '../layout/DailyTasks'
import { usePolling } from '../../hooks/usePolling'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode, money } from '../../lib/format'
import { INDICATOR_GUIDES, indicatorByKey } from '../../lib/indicatorGuide'
import { useLessonProgressMap } from '../../lib/lessonProgress'
import { clearRecentStocks, useRecentStocks } from '../../lib/recentStocks'
import { termByKey, TERMS } from '../../lib/terms'
import type { Account, Position, Quote, TasksResponse } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { openAccountTab } from '../account/accountTabs'
import { GoLink } from '../ui/GoLink'

const UP = 'var(--color-up)'
const DOWN = 'var(--color-down)'
const signed = (v: number, d = 2) => `${v > 0 ? '+' : ''}${v.toFixed(d)}%`
const tone = (v: number | null | undefined) => (v == null ? 'text-ink-muted' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink-2')

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-[12.5px] leading-relaxed text-ink-muted">{children}</p>
}

function Rows({ n = 4 }: { n?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: n }, (_, i) => (
        <SkeletonBar key={i} className="h-8 w-full" />
      ))}
    </div>
  )
}

/** A slim gradient pill on a faint track (the app's bar style). */
function Pill({ frac, color }: { frac: number; color: string }) {
  return (
    <span className="relative block h-1.5 w-full overflow-hidden rounded-full bg-edge/60">
      <span
        className="home-grow absolute inset-y-0 left-0 rounded-full"
        style={{ width: `${Math.max(4, Math.min(100, frac * 100))}%`, background: `linear-gradient(90deg, color-mix(in srgb, ${color} 55%, transparent), ${color})` }}
      />
    </span>
  )
}

const stagger = (i: number) => ({ animationDelay: `${Math.min(i, 10) * 45}ms` })

/** A small stat tile for a widget's bottom strip. */
function Stat({ label, children, color, i = 0 }: { label: string; children: React.ReactNode; color?: string; i?: number }) {
  return (
    <div style={stagger(i)} className="ui-rise min-w-0 rounded-lg border border-hairline bg-page/40 px-2.5 py-1.5">
      <p className="truncate text-[10px] font-bold uppercase tracking-wider text-ink-muted">{label}</p>
      <p className="mt-0.5 truncate text-[14px] font-bold tabular-nums" style={color ? { color } : undefined}>
        {children}
      </p>
    </div>
  )
}

// ---------------------------------------------------------------- Recently Viewed

/** Today's range, low to high, with a glowing dot where the price sits now. */
function DayRange({ q }: { q: Quote | undefined }) {
  const lo = q?.low
  const hi = q?.high
  const px = q?.last_price
  if (lo == null || hi == null || px == null || hi <= lo) return <span className="block h-1.5" />
  const f = Math.max(0, Math.min(1, (px - lo) / (hi - lo)))
  const c = (q?.change_pct ?? 0) >= 0 ? UP : DOWN
  return (
    <span className="relative block h-1.5 rounded-full bg-edge/60" title={`Day range ${money(lo)} – ${money(hi)}`}>
      <span className="home-grow absolute inset-y-0 left-0 rounded-full opacity-50" style={{ width: `${f * 100}%`, background: `linear-gradient(90deg, transparent, ${c})` }} />
      <span
        className="home-slide absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface"
        style={{ left: `${f * 100}%`, backgroundColor: c, boxShadow: `0 0 8px ${c}` }}
      />
    </span>
  )
}

export function RecentlyViewed({ account }: { account: Account }) {
  const recent = useRecentStocks()
  const codes = useMemo(() => recent.slice(0, 10).map((r) => r.code), [recent])
  const key = codes.join(',')
  const quotes = usePolling(() => (codes.length ? getQuotes(codes) : Promise.resolve([])), QUOTE_POLL, [key])
  const byCode = useMemo(() => new Map((quotes.data ?? []).map((q) => [q.code, q])), [quotes.data])

  if (!recent.length)
    return <Empty>Stocks you open will show up here, newest first — so getting back to one is a tap.</Empty>
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {recent.slice(0, 10).map((r, i) => {
          const q = byCode.get(r.code)
          const ch = q?.change_pct ?? null
          const c = ch == null ? 'var(--color-edge)' : ch >= 0 ? UP : DOWN
          return (
            <a
              key={r.code}
              href={stockHref(r.code, account)}
              style={{ ...stagger(i), ['--acc' as string]: c }}
              className="ui-rise ui-lift group relative overflow-hidden rounded-xl border border-hairline bg-page/50 px-3 py-2.5 hover:border-[var(--acc)]"
            >
              <span aria-hidden className="pointer-events-none absolute -right-6 -top-8 h-20 w-20 rounded-full opacity-[0.13] blur-xl transition-opacity group-hover:opacity-30" style={{ backgroundColor: c }} />
              <div className="relative flex items-baseline justify-between gap-2">
                <span className="truncate text-[14px] font-bold text-ink">{displayCode(r.code)}</span>
                <span
                  className="shrink-0 rounded-md px-1.5 py-px text-[11.5px] font-bold tabular-nums"
                  style={ch == null ? undefined : { color: c, backgroundColor: `color-mix(in srgb, ${c} 14%, transparent)` }}
                >
                  {ch == null ? '—' : signed(ch)}
                </span>
              </div>
              <div className="relative mt-0.5 flex items-baseline justify-between gap-2">
                <span className="truncate text-[11px] text-ink-muted">{q?.name ?? ' '}</span>
                <span className="shrink-0 text-[13px] font-semibold tabular-nums text-ink">{q?.last_price != null ? money(q.last_price) : ''}</span>
              </div>
              <div className="relative mt-2">
                <DayRange q={q} />
              </div>
              <div className="relative mt-1 flex justify-between text-[9.5px] tabular-nums text-ink-muted">
                <span>{q?.low != null ? money(q.low) : ''}</span>
                <span>{ago(r.at)}</span>
                <span>{q?.high != null ? money(q.high) : ''}</span>
              </div>
            </a>
          )
        })}
      </div>
      <div className="flex justify-between text-[11px] text-ink-muted">
        <span>dot = where today's price sits between the day's low and high</span>
        <button type="button" onClick={clearRecentStocks} className="font-semibold transition hover:text-ink">
          Clear history
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Holdings

// Distinct slice colours (no red/green — those mean P&L here).
const SLICE = ['#6366f1', '#38bdf8', '#f59e0b', '#a855f7', '#14b8a6', '#ec6fae', '#84cc16']
const OTHER = '#4b5563'

/** An allocation donut: where the money sits, at a glance. */
function Donut({ parts, active, onHover, center }: { parts: { key: string; frac: number; color: string }[]; active: string | null; onHover: (k: string | null) => void; center: React.ReactNode }) {
  const R = 52
  const C = 2 * Math.PI * R
  let off = 0
  return (
    <div className="relative h-[184px] w-[184px] shrink-0">
      <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
        <circle cx="70" cy="70" r={R} fill="none" stroke="var(--color-edge)" strokeOpacity={0.4} strokeWidth={18} />
        {parts.map((p, i) => {
          const len = Math.max(0, p.frac * C - 2) // a 2px gap between slices
          const el = (
            <circle
              key={p.key}
              cx="70"
              cy="70"
              r={R}
              fill="none"
              stroke={p.color}
              strokeWidth={active === p.key ? 24 : 18}
              strokeDasharray={`${len} ${C - len}`}
              strokeDashoffset={-off}
              className="home-donut cursor-pointer transition-[stroke-width,opacity] duration-200"
              style={{ animationDelay: `${i * 70}ms`, opacity: active && active !== p.key ? 0.35 : 1 }}
              onMouseEnter={() => onHover(p.key)}
              onMouseLeave={() => onHover(null)}
            />
          )
          off += p.frac * C
          return el
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">{center}</div>
    </div>
  )
}

export function HoldingsSnapshot({ positions, account }: { positions: Position[] | null; account: Account }) {
  const [hover, setHover] = useState<string | null>(null)
  const reviews = usePositionReviews(account)
  if (positions === null) return <Rows n={5} />
  if (!positions.length) return <Empty>No open positions on this account.</Empty>
  const rows = [...positions].sort((a, b) => Math.abs(b.market_val ?? 0) - Math.abs(a.market_val ?? 0))
  const total = rows.reduce((s, p) => s + Math.abs(p.market_val ?? 0), 0) || 1
  const top = rows.slice(0, 7)
  const rest = rows.slice(7).reduce((s, p) => s + Math.abs(p.market_val ?? 0), 0)
  const parts = [
    ...top.map((p, i) => ({ key: p.code, frac: Math.abs(p.market_val ?? 0) / total, color: SLICE[i] })),
    ...(rest > 0 ? [{ key: 'other', frac: rest / total, color: OTHER }] : []),
  ]
  const focus = hover && hover !== 'other' ? top.find((p) => p.code === hover) : null
  const value = rows.reduce((s, p) => s + (p.market_val ?? 0), 0)
  const unreal = rows.reduce((s, p) => s + (p.pl_val ?? 0), 0)
  const winners = rows.filter((p) => (p.pl_val ?? 0) > 0).length
  const top3 = rows.slice(0, 3).reduce((s, p) => s + Math.abs(p.market_val ?? 0), 0) / total
  return (
    <div className="@container flex h-full flex-col gap-3">
      <div className="flex flex-col items-center gap-4 @[30rem]:flex-row @[30rem]:items-center">
        <Donut
          parts={parts}
          active={hover}
          onHover={setHover}
          center={
            focus ? (
              <>
                <span className="text-[15px] font-bold text-ink">{displayCode(focus.code)}</span>
                <span className="text-[11px] tabular-nums text-ink-muted">{((Math.abs(focus.market_val ?? 0) / total) * 100).toFixed(1)}%</span>
                <span className={`text-[12px] font-semibold tabular-nums ${tone(focus.pl_ratio)}`}>{focus.pl_ratio == null ? '' : signed(focus.pl_ratio, 1)}</span>
              </>
            ) : (
              <>
                <span className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">{rows.length} positions</span>
                <span className="text-[16px] font-bold tabular-nums text-ink">{money(value).replace(/\.\d+$/, '')}</span>
              </>
            )
          }
        />
        <ul className="grid w-full min-w-0 flex-1 grid-cols-1 gap-1">
          {top.map((p, i) => {
            const w = Math.abs(p.market_val ?? 0) / total
            const pl = p.pl_ratio
            return (
              <li key={p.code} style={stagger(i)} className="ui-rise">
                <a
                  href={stockHref(p.code, account)}
                  onMouseEnter={() => setHover(p.code)}
                  onMouseLeave={() => setHover(null)}
                  className={`flex items-center gap-2.5 rounded-lg px-2 py-1 transition-colors ${hover === p.code ? 'bg-page' : 'hover:bg-page'}`}
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: SLICE[i] }} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{displayCode(p.code)}</span>
                  <AnalyzerChip review={reviews.get(p.code)} account={account} />
                  <span className="w-10 text-right text-[11.5px] tabular-nums text-ink-muted">{(w * 100).toFixed(0)}%</span>
                  <span
                    className="w-[4.5rem] rounded-md px-1.5 py-0.5 text-center text-[11.5px] font-bold tabular-nums"
                    style={{
                      color: pl == null ? undefined : pl >= 0 ? UP : DOWN,
                      backgroundColor: pl == null ? 'transparent' : `color-mix(in srgb, ${pl >= 0 ? UP : DOWN} 14%, transparent)`,
                    }}
                    title="Total P&L"
                  >
                    {pl == null ? '—' : signed(pl, 1)}
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="mt-auto grid grid-cols-2 gap-2 @[30rem]:grid-cols-4">
        <Stat label="Market value" i={0}>{money(value).replace(/\.\d+$/, '')}</Stat>
        <Stat label="Unrealized" color={unreal >= 0 ? UP : DOWN} i={1}>
          {unreal >= 0 ? '+' : ''}
          {money(unreal).replace(/\.\d+$/, '')}
        </Stat>
        <Stat label="Winners · losers" i={2}>
          <span className="flex items-center gap-1.5">
            <span className="text-up">{winners}</span>
            <span className="relative h-1.5 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: 'color-mix(in srgb, var(--color-down) 60%, transparent)' }}>
              <span className="home-grow absolute inset-y-0 left-0 rounded-full" style={{ width: `${(winners / rows.length) * 100}%`, backgroundColor: UP }} />
            </span>
            <span className="text-down">{rows.length - winners}</span>
          </span>
        </Stat>
        <Stat label="Top 3 weight" color={top3 > 0.6 ? '#f59e0b' : undefined} i={3}>
          {(top3 * 100).toFixed(0)}%{top3 > 0.6 && <span className="ml-1 text-[10px] font-semibold">concentrated</span>}
        </Stat>
      </div>
      <div className="flex items-center justify-between px-2 text-[11px] text-ink-muted">
        <span>share of portfolio · total P&L</span>
        <GoLink onClick={() => openAccountTab('positions')}>All {rows.length} Positions</GoLink>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Your Movers

/** A diverging bar chart from a centre line: gainers grow right in green,
 *  losers grow left in red — the day's spread in one picture. */
export function YourMovers({
  quotes,
  positionCodes,
  account,
}: {
  quotes: Quote[] | null
  positionCodes: string[]
  account: Account
}) {
  if (quotes === null) return <Rows n={6} />
  const live = quotes.filter((q) => q.change_pct != null)
  if (!live.length) return <Empty>No prices for your positions or watchlists yet.</Empty>
  const sorted = [...live].sort((a, b) => (b.change_pct ?? 0) - (a.change_pct ?? 0))
  const up = sorted.filter((q) => (q.change_pct ?? 0) > 0).slice(0, 4)
  const down = sorted.filter((q) => (q.change_pct ?? 0) < 0).slice(-4)
  const rows = [...up, ...down]
  const max = Math.max(...rows.map((q) => Math.abs(q.change_pct ?? 0)), 0.01)
  const held = new Set(positionCodes)
  const upCount = live.filter((q) => (q.change_pct ?? 0) > 0).length
  return (
    <div className="flex h-full flex-col gap-2.5">
      {/* breadth: how many of your names are green vs red today */}
      <div className="flex items-center gap-2 px-1 text-[11px] font-semibold">
        <span className="text-up">▲ {upCount}</span>
        <span className="relative h-2 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: 'color-mix(in srgb, var(--color-down) 55%, transparent)' }}>
          <span className="home-grow absolute inset-y-0 left-0 rounded-full" style={{ width: `${(upCount / live.length) * 100}%`, backgroundColor: UP }} />
        </span>
        <span className="text-down">{live.length - upCount} ▼</span>
      </div>
      {/* rows spread to fill the card, so it never ends in a blank band beside a taller neighbour */}
      <div className="flex flex-1 flex-col justify-around gap-1">
        {rows.map((q, i) => {
          const v = q.change_pct ?? 0
          const w = (Math.abs(v) / max) * 50
          return (
            <a key={q.code} href={stockHref(q.code, account)} style={stagger(i)} className="ui-rise grid grid-cols-[4.75rem_1fr_3.75rem] items-center gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-page">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate text-[12.5px] font-semibold text-ink">{displayCode(q.code)}</span>
                {held.has(q.code) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#818cf8]" title="You hold it" />}
              </span>
              <span className="relative h-4">
                <span className="absolute inset-y-0 left-1/2 w-px bg-edge" />
                <span
                  className="home-grow absolute top-0.5 h-3 rounded-sm"
                  style={{
                    width: `${Math.max(1.5, w)}%`,
                    ...(v >= 0 ? { left: '50%', transformOrigin: 'left center' } : { right: '50%', transformOrigin: 'right center' }),
                    background: v >= 0 ? `linear-gradient(90deg, color-mix(in srgb, ${UP} 45%, transparent), ${UP})` : `linear-gradient(270deg, color-mix(in srgb, ${DOWN} 45%, transparent), ${DOWN})`,
                    animationDelay: `${i * 45}ms`,
                  }}
                />
              </span>
              <span className="text-right text-[12px] font-bold tabular-nums" style={{ color: v >= 0 ? UP : DOWN }}>
                {signed(v)}
              </span>
            </a>
          )
        })}
      </div>
      <p className="px-1.5 text-[10.5px] text-ink-muted">
        <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[#818cf8] align-middle" />= you hold it · positions & watchlists, today
      </p>
    </div>
  )
}

// ---------------------------------------------------------------- Alerts Radar

/** A real radar: each alert is a blip, nearer the centre = nearer to firing
 *  (rings at 2%, 5% and 10% away), under a slow sweep. */
export function AlertsRadar({ account }: { account: Account }) {
  const alerts = usePolling(getAlerts, 60_000)
  const [hover, setHover] = useState<string | null>(null)
  if (alerts.data === null) return alerts.error ? <Empty>Alerts unavailable: {alerts.error}</Empty> : <Rows n={4} />
  const armed = alerts.data
    .filter((a) => a.enabled && a.value != null && a.last_price)
    .map((a) => ({ a, dist: ((a.value as number) / (a.last_price as number) - 1) * 100, id: a.key ?? `${a.code}${a.value}` }))
    .sort((x, y) => Math.abs(x.dist) - Math.abs(y.dist))
  const fired = alerts.data
    .filter((a) => a.fired_at && Date.now() - new Date(a.fired_at).getTime() < 3 * 86_400_000)
    .sort((x, y) => (y.fired_at ?? '').localeCompare(x.fired_at ?? ''))
  if (!armed.length && !fired.length) return <Empty>No active price alerts. Double-click a chart to add one.</Empty>
  const within = (pct: number) => armed.filter((x) => Math.abs(x.dist) <= pct).length
  const colorOf = (d: number) => (Math.abs(d) <= 2 ? '#ec6fae' : Math.abs(d) <= 5 ? '#f59e0b' : '#64748b')
  // radius: a square-root scale so the close ones get room (0% → centre, 10%+ → rim)
  const rOf = (d: number) => 8 + Math.sqrt(Math.min(Math.abs(d), 10) / 10) * 62
  const shown = armed.slice(0, 8)
  return (
    <div className="@container flex h-full flex-col gap-3">
      <div className="flex flex-col items-center gap-4 @[30rem]:flex-row @[30rem]:items-center">
        <div className="relative h-[210px] w-[272px] max-w-full shrink-0">
          {/* wider than the dish so a ticker on the rim never gets clipped */}
          <svg viewBox="-104 -80 208 160" className="h-full w-full overflow-visible">
            <defs>
              <radialGradient id="radar-bg">
                <stop offset="0%" stopColor="#ec6fae" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#ec6fae" stopOpacity="0.02" />
              </radialGradient>
              <linearGradient id="radar-sweep" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#ec6fae" stopOpacity="0" />
                <stop offset="100%" stopColor="#ec6fae" stopOpacity="0.35" />
              </linearGradient>
            </defs>
            <circle r="72" fill="url(#radar-bg)" stroke="var(--color-edge)" strokeOpacity="0.7" />
            {[2, 5].map((p) => (
              <circle key={p} r={rOf(p)} fill="none" stroke="var(--color-edge)" strokeOpacity="0.8" strokeDasharray="2 3" />
            ))}
            <line x1="-72" x2="72" y1="0" y2="0" stroke="var(--color-edge)" strokeOpacity="0.5" />
            <line y1="-72" y2="72" x1="0" x2="0" stroke="var(--color-edge)" strokeOpacity="0.5" />
            <g className="home-sweep">
              <path d="M0 0 L72 0 A72 72 0 0 0 50.9 -50.9 Z" fill="url(#radar-sweep)" />
            </g>
            <text x="2" y={-rOf(2) + 7} className="fill-ink-muted" fontSize="6">2%</text>
            <text x="2" y={-rOf(5) + 7} className="fill-ink-muted" fontSize="6">5%</text>
            <text x="2" y="-64" className="fill-ink-muted" fontSize="6">10%</text>
            {shown.map(({ a, dist, id }, i) => {
              const ang = (i / shown.length) * Math.PI * 2 - Math.PI / 2 + 0.4
              const r = rOf(dist)
              const x = Math.cos(ang) * r
              const y = Math.sin(ang) * r
              const c = colorOf(dist)
              const on = hover === id
              return (
                <g key={id} onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover(null)} className="cursor-pointer">
                  {Math.abs(dist) <= 2 && <circle cx={x} cy={y} r="4" fill={c} className="home-ping" />}
                  <circle cx={x} cy={y} r={on ? 5 : 3.6} fill={c} stroke="var(--color-surface)" strokeWidth="1.2" />
                  <text x={x + (x >= 0 ? 6 : -6)} y={y + 2.5} textAnchor={x >= 0 ? 'start' : 'end'} fontSize={on ? 8 : 7} fontWeight={700} fill={on ? 'var(--color-ink)' : 'var(--color-ink-2)'}>
                    {displayCode(a.code)}
                  </text>
                </g>
              )
            })}
            <circle r="2.5" fill="#ec6fae" />
          </svg>
        </div>
        <ul className="w-full min-w-0 flex-1 space-y-1">
          {armed.slice(0, 7).map(({ a, dist, id }, i) => {
            const c = colorOf(dist)
            const down = (a.reminder_type ?? '').includes('DOWN')
            return (
              <li key={id} style={stagger(i)} className="ui-rise">
                <a
                  href={stockHref(a.code, account)}
                  onMouseEnter={() => setHover(id)}
                  onMouseLeave={() => setHover(null)}
                  className={`flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors ${hover === id ? 'bg-page' : 'hover:bg-page'}`}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c }} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">
                    {displayCode(a.code)} <span className="font-normal text-ink-muted">{down ? '≤' : '≥'} {money(a.value)}</span>
                  </span>
                  <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums" style={{ color: c, backgroundColor: `color-mix(in srgb, ${c} 15%, transparent)` }}>
                    {Math.abs(dist) < 0.05 ? 'at it' : `${Math.abs(dist).toFixed(1)}%`}
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="mt-auto grid grid-cols-2 gap-2 @[30rem]:grid-cols-4">
        <Stat label="Armed" i={0}>
          <CountUp to={armed.length} />
        </Stat>
        <Stat label="Within 2%" color="#ec6fae" i={1}>
          <CountUp to={within(2)} />
        </Stat>
        <Stat label="Within 5%" color="#f59e0b" i={2}>
          <CountUp to={within(5)} />
        </Stat>
        <Stat label="Fired · 3 days" color="#f29cc6" i={3}>
          <CountUp to={fired.length} />
        </Stat>
      </div>
      {fired.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-hairline px-2 pt-2.5">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">Fired lately</span>
          {fired.slice(0, 6).map((a) => (
            <a key={`f${a.key}`} href={stockHref(a.code, account)} className="rounded-full border border-[#ec6fae]/40 bg-[#ec6fae]/10 px-2 py-0.5 text-[11.5px] font-semibold text-[#f29cc6] transition hover:bg-[#ec6fae]/20">
              🔔 {displayCode(a.code)} {money(a.value)}
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Value Picks

const MOAT: Record<string, { label: string; color: string }> = {
  WIDE: { label: 'Wide moat', color: '#22c55e' },
  NARROW: { label: 'Narrow moat', color: '#f59e0b' },
}

/** A half-circle gauge: how much of fair value the price is (the gap is the discount). */
function Gauge({ ratio, i }: { ratio: number; i: number }) {
  const R = 30
  const L = Math.PI * R
  const f = Math.max(0.02, Math.min(1, ratio))
  return (
    <svg viewBox="0 0 72 40" className="h-[44px] w-[80px]">
      <path d="M6 36 A30 30 0 0 1 66 36" fill="none" stroke="var(--color-edge)" strokeOpacity="0.6" strokeWidth="7" strokeLinecap="round" />
      <path
        d="M6 36 A30 30 0 0 1 66 36"
        fill="none"
        stroke="#14b8a6"
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={`${f * L} ${L}`}
        className="home-gauge"
        style={{ animationDelay: `${i * 60}ms`, ['--gauge-len' as string]: `${L}` }}
      />
      <line x1="66" y1="36" x2="66" y2="30" stroke="var(--color-ink-2)" strokeWidth="1.5" />
    </svg>
  )
}

export function ValuePicks({ codes, account }: { codes: string[]; account: Account }) {
  const vals = usePolling(getValuations, 600_000)
  if (vals.data === null) return vals.error ? <Empty>Fair values unavailable.</Empty> : <Rows n={5} />
  const mine = new Set(codes)
  const cheap = vals.data.filter((v) => v.discount_pct != null && v.discount_pct <= -10 && v.price && v.oracle_value)
  const yours = cheap.filter((v) => mine.has(v.code)).sort((a, b) => (a.discount_pct ?? 0) - (b.discount_pct ?? 0))
  const extra = yours.length >= 4 ? [] : cheap.filter((v) => !mine.has(v.code) && v.moat === 'WIDE').sort((a, b) => (a.discount_pct ?? 0) - (b.discount_pct ?? 0)).slice(0, 6 - yours.length)
  const list = [...yours.slice(0, 6), ...extra]
  if (!list.length) return <Empty>Nothing trades 10%+ below its ValueSource fair value right now.</Empty>
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="grid flex-1 auto-rows-fr grid-cols-2 gap-2 sm:grid-cols-3">
        {list.map((v, i) => {
          const m = v.moat ? MOAT[v.moat] : undefined
          const upside = ((v.oracle_value as number) / (v.price as number) - 1) * 100
          return (
            <a
              key={v.code}
              href={stockHref(v.code, account)}
              style={stagger(i)}
              className="ui-rise ui-lift flex flex-col items-center justify-center rounded-xl border border-hairline bg-page/40 px-2 pb-2 pt-2.5 text-center hover:border-[#14b8a6]/50"
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span className="text-[13px] font-bold text-ink">{v.symbol}</span>
                {m ? (
                  <span className="rounded px-1 text-[9.5px] font-bold uppercase" style={{ color: m.color, backgroundColor: `color-mix(in srgb, ${m.color} 14%, transparent)` }}>
                    {m.label.split(' ')[0]}
                  </span>
                ) : !mine.has(v.code) ? null : (
                  <span className="text-[9.5px] text-ink-muted">yours</span>
                )}
              </div>
              <Gauge ratio={(v.price as number) / (v.oracle_value as number)} i={i} />
              <span className="-mt-1 text-[17px] font-extrabold leading-none tabular-nums text-[#2dd4bf]">{Math.abs(v.discount_pct ?? 0).toFixed(0)}%</span>
              <span className="text-[10px] text-ink-muted">below fair value</span>
              <span className="mt-1 text-[11px] tabular-nums text-ink-2">
                {money(v.price)} → <span className="font-semibold">{money(v.oracle_value)}</span>
              </span>
              <span className="text-[10px] font-semibold tabular-nums text-up">+{upside.toFixed(0)}% upside</span>
            </a>
          )
        })}
      </div>
      <p className="px-1 text-[10.5px] text-ink-muted">
        {yours.length ? 'Your positions & watchlists first' : 'None of your names are 10%+ cheap — the cheapest wide-moat S&P 500 names instead'} · ValueSource fair value
      </p>
    </div>
  )
}

// ---------------------------------------------------------------- Continue Learning

function titleFor(id: string, lessons: Map<number, string>): { title: string; href: string; kind: string } | null {
  if (/^\d+$/.test(id)) {
    const t = lessons.get(Number(id))
    return t ? { title: t, href: `#/learn/${id}`, kind: '🎬 Lesson' } : null
  }
  const [kind, key] = id.split(':')
  const pretty = (key ?? '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  if (kind === 'term') {
    const t = termByKey(key)
    return t ? { title: t.abbr && t.abbr !== t.name ? `${t.abbr} · ${t.name}` : t.name, href: `#/learn/terms/${key}`, kind: '📖 Term' } : null
  }
  if (kind === 'indicator') {
    const g = indicatorByKey(key)
    return g ? { title: g.name, href: `#/learn/indicators/${key}`, kind: '📊 Indicator' } : null
  }
  if (kind === 'pattern') return { title: pretty, href: `#/learn/patterns/${key}`, kind: '🕯️ Pattern' }
  if (kind === 'bounce') return { title: pretty, href: `#/learn/patterns/bounce/${key}`, kind: '📈 Bounce shape' }
  return null
}

/** Concentric progress rings — one per Learn section, filled by how much of
 *  it you've read (partly-read items count for their share). */
function Rings({ rings }: { rings: { label: string; frac: number; color: string }[] }) {
  return (
    <svg viewBox="0 0 120 120" className="h-[132px] w-[132px] shrink-0 -rotate-90">
      {rings.map((r, i) => {
        const R = 52 - i * 12
        const C = 2 * Math.PI * R
        return (
          <g key={r.label}>
            <circle cx="60" cy="60" r={R} fill="none" stroke={r.color} strokeOpacity={0.14} strokeWidth={9} />
            <circle
              cx="60"
              cy="60"
              r={R}
              fill="none"
              stroke={r.color}
              strokeWidth={9}
              strokeLinecap="round"
              strokeDasharray={`${Math.max(0.001, r.frac) * C} ${C}`}
              className="home-gauge"
              style={{ animationDelay: `${i * 120}ms`, ['--gauge-len' as string]: `${C}`, filter: `drop-shadow(0 0 3px ${r.color})` }}
            />
          </g>
        )
      })}
    </svg>
  )
}

export function ContinueLearning() {
  const prog = useLessonProgressMap()
  const lessons = usePolling(getLessonsBrief, 600_000)
  const names = useMemo(() => new Map((lessons.data ?? []).map((l) => [l.id, l.title])), [lessons.data])
  const going = Object.entries(prog)
    .filter(([, p]) => p.pct > 0 && !p.done)
    .sort((a, b) => b[1].updated - a[1].updated)
    .map(([id, p]) => ({ id, p, t: titleFor(id, names) }))
    .filter((x) => x.t)
    .slice(0, 3)
  // one ring per section: the share of it read (sum of each item's %)
  const share = (ids: (string | number)[]) => (ids.length ? ids.reduce<number>((s, id) => s + (prog[id]?.pct ?? 0), 0) / (100 * ids.length) : 0)
  const doneOf = (ids: (string | number)[]) => ids.filter((id) => prog[id]?.done).length
  const lessonIds = (lessons.data ?? []).map((l) => l.id)
  const termIds = TERMS.map((t) => `term:${t.key}`)
  const indIds = INDICATOR_GUIDES.map((g) => `indicator:${g.key}`)
  const patIds = Object.keys(prog).filter((k) => k.startsWith('pattern:') || k.startsWith('bounce:'))
  const rings = [
    { label: 'Video Lessons', frac: share(lessonIds), color: '#46b3a3', done: doneOf(lessonIds), of: lessonIds.length },
    { label: 'Financial Terms', frac: share(termIds), color: '#38bdf8', done: doneOf(termIds), of: termIds.length },
    { label: 'Indicators', frac: share(indIds), color: '#a855f7', done: doneOf(indIds), of: indIds.length },
    { label: 'Patterns', frac: patIds.length ? share(patIds) : 0, color: '#f59e0b', done: doneOf(patIds), of: null as number | null },
  ]
  const day = Math.floor(Date.now() / 86_400_000)
  const tod = TERMS[day % TERMS.length]
  return (
    <div className="@container flex h-full flex-col gap-3">
      <div className="flex items-center gap-3">
        <Rings rings={rings} />
        <ul className="min-w-0 flex-1 space-y-1.5">
          {rings.map((r, i) => (
            <li key={r.label} style={stagger(i)} className="ui-rise flex items-center gap-2 text-[12px]">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: r.color, boxShadow: `0 0 6px ${r.color}` }} />
              <span className="min-w-0 flex-1 truncate text-ink-2">{r.label}</span>
              <span className="shrink-0 tabular-nums text-ink-muted">
                {r.of != null ? (
                  <>
                    <span className="font-semibold text-ink">{r.done}</span>/{r.of}
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-ink">{r.done}</span> done
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>
      {going.length > 0 && (
        <div className="space-y-1">
          <p className="px-2 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">Pick up where you left off</p>
          {going.map(({ id, p, t }, i) => (
            <a key={id} href={t!.href} style={stagger(i)} className="ui-rise block rounded-lg px-2 py-1.5 transition-colors hover:bg-page">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-[12.5px] font-semibold text-ink">{t!.title}</span>
                <span className="shrink-0 text-[11px] font-semibold tabular-nums text-[#46b3a3]">{p.pct}%</span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <Pill frac={p.pct / 100} color="#46b3a3" />
                <span className="shrink-0 text-[10.5px] text-ink-muted">{t!.kind}</span>
              </div>
            </a>
          ))}
        </div>
      )}
      <a
        href={`#/learn/terms/${tod.key}`}
        className="ui-lift mt-auto block rounded-xl border border-[#46b3a3]/35 bg-[#46b3a3]/[0.07] px-3 py-2.5 hover:border-[#46b3a3]/60"
      >
        <p className="text-[10px] font-bold uppercase tracking-widest text-[#46b3a3]">Term of the day</p>
        <p className="mt-0.5 text-[13.5px] font-semibold text-ink">
          {tod.icon} {tod.abbr && tod.abbr !== tod.name ? `${tod.abbr} · ${tod.name}` : tod.name} <span className="font-normal text-ink-muted">{tod.zh}</span>
        </p>
        <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-ink-2">{tod.oneLine.en}</p>
      </a>
    </div>
  )
}

// ---------------------------------------------------------------- At a glance

function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return setN(to)
    let raf = 0
    const t0 = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 700)
      setN(Math.round(to * (1 - (1 - k) ** 3)))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [to])
  return <>{n}</>
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const monday = () => {
  const x = new Date()
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return isoDay(x)
}

/** "3 alerts within 2% · 2 of your names report this week · 5 new insights" —
 *  one row of live highlights from the key modules, each a link. */
export function GlanceStrip({ positions }: { positions: Position[] | null }) {
  const alerts = usePolling(getAlerts, 60_000)
  const notes = usePolling(getVideoNotes, 300_000)
  const [earn, setEarn] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    getEarningsWeek(monday(), 'position,watchlist', false)
      .then((w) => {
        if (!alive) return
        let n = 0
        for (const d of w.days ?? []) for (const it of [...d.before, ...d.regular, ...d.after]) if (!it.released) n++
        setEarn(n)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  const near = (alerts.data ?? []).filter((a) => a.enabled && a.value != null && a.last_price && Math.abs(a.value / a.last_price - 1) <= 0.02).length
  const today = isoDay(new Date())
  const fresh = (notes.data ?? []).filter((n) => (n.published ?? n.created_at ?? '').slice(0, 10) === today).length
  const upToday = (positions ?? []).filter((p) => (p.today_pl_val ?? 0) > 0).length
  const chips: { n: number | null; label: string; href: string; color: string; icon: string }[] = [
    { n: alerts.data ? near : null, label: near === 1 ? 'alert within 2%' : 'alerts within 2%', href: '#/alerts', color: '#ec6fae', icon: '🔔' },
    { n: earn, label: 'of your names report this week', href: '#/earnings', color: '#a855f7', icon: '📅' },
    { n: notes.data ? fresh : null, label: fresh === 1 ? 'new insight today' : 'new insights today', href: '#/insight', color: '#a78bfa', icon: '💡' },
    { n: positions ? upToday : null, label: `of ${positions?.length ?? 0} positions up today`, href: '#/account', color: '#22c55e', icon: '📈' },
  ]
  return (
    <div className="relative mt-3 flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
      {chips.map((c, i) => (
        <a
          key={c.href}
          href={c.href}
          style={{ ...stagger(i), borderColor: `color-mix(in srgb, ${c.color} 35%, transparent)` }}
          className="ui-rise group inline-flex shrink-0 items-center gap-2 rounded-xl border bg-page/40 px-3 py-1.5 transition hover:bg-page/80"
        >
          <span aria-hidden className="text-[14px]">{c.icon}</span>
          <span className="text-[16px] font-bold tabular-nums" style={{ color: c.color }}>
            {c.n == null ? '·' : <CountUp to={c.n} />}
          </span>
          <span className="text-[12px] text-ink-2 group-hover:text-ink">{c.label}</span>
        </a>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Today's Plan

/** The Daily Review as a progress ring: today's done vs open, each category a
 *  coloured arc, and the next few things to do. Tapping opens the full drawer. */
export function TodaysPlan() {
  const tasks = usePolling(getTasks, 60_000)
  // the newest list from anywhere (this poll, the header drawer, a tick or a
  // push), so one failed read keeps the last good list instead of going blank
  const [latest, setLatest] = useState<TasksResponse | null>(peekTasks)
  useEffect(() => {
    const on = (e: Event) => setLatest((e as CustomEvent<TasksResponse>).detail)
    window.addEventListener(TASKS_EVENT, on)
    return () => window.removeEventListener(TASKS_EVENT, on)
  }, [])
  const data = latest ?? tasks.data
  if (data === null) {
    if (!tasks.error) return <Rows n={4} />
    // usePolling retries by itself (10 s, 20 s, 40 s …); say so, and offer now
    return (
      <div className="py-6 text-center text-[12.5px] leading-relaxed text-ink-muted">
        <p>Couldn't load the Daily Review. Retrying…</p>
        <button
          type="button"
          onClick={() => void tasks.refresh()}
          disabled={tasks.refreshing}
          className="mt-2 rounded-lg border border-edge px-3 py-1 text-[12px] text-ink-2 transition hover:bg-page/60 hover:text-ink disabled:opacity-50"
        >
          {tasks.refreshing ? 'Retrying…' : 'Retry Now'}
        </button>
      </div>
    )
  }
  const all = data.tasks
  const done = all.filter((t) => t.done).length
  const total = all.length
  const open = all.filter((t) => !t.done)
  const byCat = CATEGORY_ORDER.map((c) => ({ c, n: open.filter((t) => t.category === c).length })).filter((x) => x.n > 0)
  const R = 50
  const C = 2 * Math.PI * R
  const pct = total ? done / total : 1
  let off = pct * C
  const openReview = () => window.dispatchEvent(new Event('open-daily-review'))
  return (
    <div className="@container flex h-full flex-col gap-3">
      <div className="flex items-center gap-4">
        <button type="button" onClick={openReview} className="relative h-[132px] w-[132px] shrink-0" title="Open the Daily Review">
          <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
            <circle cx="60" cy="60" r={R} fill="none" stroke="var(--color-edge)" strokeOpacity={0.45} strokeWidth={11} />
            {/* done: one green arc */}
            <circle cx="60" cy="60" r={R} fill="none" stroke="var(--color-up)" strokeWidth={11} strokeLinecap="round" strokeDasharray={`${pct * C} ${C}`} className="home-gauge" style={{ ['--gauge-len' as string]: `${C}` }} />
            {/* open: one arc per category, after the done part */}
            {byCat.map(({ c, n }, i) => {
              const len = (n / Math.max(1, total)) * C
              const el = (
                <circle key={c} cx="60" cy="60" r={R} fill="none" stroke={CATEGORY[c].color} strokeOpacity={0.85} strokeWidth={11} strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-off} className="home-donut" style={{ animationDelay: `${200 + i * 80}ms` }} />
              )
              off += len
              return el
            })}
          </svg>
          <span className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-[22px] font-extrabold tabular-nums text-ink">
              <CountUp to={Math.round(pct * 100)} />%
            </span>
            <span className="text-[10.5px] text-ink-muted">
              {done}/{total} done
            </span>
          </span>
        </button>
        <ul className="grid min-w-0 flex-1 grid-cols-1 gap-1">
          {byCat.slice(0, 6).map(({ c, n }, i) => (
            <li key={c} style={stagger(i)} className="ui-rise flex items-center gap-2 text-[12px]">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: CATEGORY[c].color }} />
              <span className="min-w-0 flex-1 truncate text-ink-2">{CATEGORY[c].label}</span>
              <span className="font-semibold tabular-nums text-ink">{n}</span>
            </li>
          ))}
          {byCat.length === 0 && <li className="text-[12.5px] font-semibold text-up">All clear for today 🎉</li>}
        </ul>
      </div>
      {open.length > 0 && (
        <div className="space-y-1">
          <p className="px-2 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">Up next</p>
          {open.slice(0, 3).map((t, i) => (
            <a key={t.key} href={t.href ?? '#/'} style={stagger(i)} className="ui-rise flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-page">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: CATEGORY[t.category].color }} />
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{t.title}</span>
            </a>
          ))}
        </div>
      )}
      <GoLink onClick={openReview} className="mt-auto self-end">
        Open Daily Review
      </GoLink>
    </div>
  )
}
