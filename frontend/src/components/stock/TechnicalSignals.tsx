import { useId } from 'react'
import { getTechSignals } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { usePolling } from '../../hooks/usePolling'
import { displayCode, money } from '../../lib/format'
import type { Account, TechSignal } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip, Tooltip } from '../ui/Tooltip'

/* Indicator Read (was Technical Signals / Chart Signals): a one-glance bullish /
 * bearish read of a ticker's chart, in a glowing "indicator window" card. It
 * complements the Company Scorecard
 * (which grades the COMPANY: analysts, moat, earnings) with what the PRICE is
 * doing.
 *
 * Six daily-bar checks vote bullish / bearish / neutral (trend vs the 50/200
 * SMA, MACD 12/26/9, RSI 14, Stochastic 14/3/3, Bollinger 20/2, volume vs its
 * 20-day average); net >= 2 sets the verdict, >= 4 makes it strong. The math
 * lives once, in the backend (services/tech_signals.py), and feeds three
 * views: the full card on the stock page, the mini card on the Watchlist's
 * Signals view and the Dashboard, and the pill in the watchlist table. */

export const BULL = '#3fd6a4'
export const BEAR = '#f0646e'
export const NEUTRAL = '#c9a54a'
export const voteColor = (v: number) => (v > 0 ? BULL : v < 0 ? BEAR : NEUTRAL)
export const voteGlyph = (v: number) => (v > 0 ? '▲' : v < 0 ? '▼' : '●')
const voteWord = (v: number) => (v > 0 ? 'Bullish' : v < 0 ? 'Bearish' : 'Neutral')

const fmt = (v: number | null, d = 2) => (v == null ? '—' : v.toFixed(d))
const signed = (v: number, d = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`

const HOW =
  "Six classic daily-bar checks (trend vs the 50/200-day averages, MACD 12/26/9, RSI 14, Stochastic 14/3/3, Bollinger 20/2, volume vs its 20-day average) each vote bullish, bearish or neutral. Two or more net votes one way sets the verdict; four or more makes it strong. Same settings as the chart's indicator panes. Measured over 267 tickers (2021–26), the vote on its own doesn't predict the next 5–20 days; on Bounce longs a bullish vote at entry added about +0.05 to +0.09R a trade. It describes the chart; the Signal Summary decides."

/** Glassy card shell, tinted and lit by the verdict's tone. */
function glow(tone: number, soft = false) {
  const c = voteColor(tone)
  return {
    borderColor: `${c}40`,
    background: `radial-gradient(120% 90% at 50% 125%, ${c}${soft ? '1c' : '24'} 0%, transparent 60%), linear-gradient(180deg, #1c1d1c 0%, #121312 100%)`,
    boxShadow: `inset 0 1px 0 rgba(255,255,255,0.05), 0 18px 40px -24px ${c}55`,
  }
}

/** Dashed glowing close line over a soft gradient, with the 20-day average
 *  as a faint guide. */
function Spark({
  closes,
  guide,
  color,
  className = 'h-20',
}: {
  closes: number[]
  guide: (number | null)[]
  color: string
  className?: string
}) {
  const id = useId().replace(/:/g, '')
  if (closes.length < 2) return null
  const W = 300
  const H = 84
  const all = [...closes, ...(guide.filter((v) => v != null) as number[])]
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const span = hi - lo || 1
  const x = (i: number) => (i / (closes.length - 1)) * W
  const y = (v: number) => 6 + (1 - (v - lo) / span) * (H - 12)
  const pts = closes.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`)
  const area = `M0,${H} L${pts.join(' L')} L${W},${H} Z`
  const g = guide
    .map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`))
    .filter(Boolean)
    .join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={`w-full ${className}`} aria-hidden>
      <defs>
        <linearGradient id={`${id}f`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.28} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
        <filter id={`${id}g`} x="-10%" y="-30%" width="120%" height="160%">
          <feGaussianBlur stdDeviation="2.4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path d={area} fill={`url(#${id}f)`} />
      {g && <polyline points={g} fill="none" stroke="#ffffff" strokeOpacity={0.18} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth={2.2}
        strokeDasharray="7 5"
        strokeLinecap="round"
        filter={`url(#${id}g)`}
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={x(closes.length - 1)} cy={y(closes[closes.length - 1])} r={3.2} fill={color} />
    </svg>
  )
}

function VerdictPill({ s, size = 'md' }: { s: TechSignal; size?: 'sm' | 'md' }) {
  const c = voteColor(s.tone)
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-bold uppercase tracking-wide ${
        size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      }`}
      style={{ color: c, borderColor: `${c}66`, backgroundColor: `${c}1a`, boxShadow: `0 0 18px -6px ${c}` }}
    >
      {voteGlyph(s.tone)} {s.verdict}
    </span>
  )
}

/** The six votes as a tooltip body: one line each. */
function VoteList({ s }: { s: TechSignal }) {
  return (
    <span className="block space-y-0.5">
      <span className="block font-semibold text-ink">
        {s.verdict} · {s.bulls} bull · {s.bears} bear
      </span>
      {s.checks.map((c) => (
        <span key={c.key} className="flex gap-1.5">
          <span style={{ color: voteColor(c.vote) }}>{voteGlyph(c.vote)}</span>
          <span className="text-ink-muted">{c.label}</span>
          <span className="ml-auto pl-2" style={{ color: voteColor(c.vote) }}>
            {c.state}
          </span>
        </span>
      ))}
      {s.stale && <span className="block text-warn">Stale: last read from bars ending {s.as_of}. Open the stock to refresh.</span>}
    </span>
  )
}

const COMPACT: Record<string, string> = { Bullish: 'Bull', Bearish: 'Bear' }

const SHORT: Record<string, string> = {
  'Strong Bullish': 'Strong Bull',
  'Strong Bearish': 'Strong Bear',
}

/** Days since the newest cached bar (calendar days). */
const ageDays = (asOf: string | null) =>
  asOf ? Math.max(0, Math.round((Date.now() - new Date(`${asOf}T00:00:00`).getTime()) / 86_400_000)) : null

/** Table-native signal chip: six thin vote bars (fixed order, so a column of
 *  them scans like a meter) + a short tone label and the net count. Same
 *  quiet chip family as the Fair Value chip — no glow, which in a dense
 *  table read as a wall of neon. A STALE read (cached bars too old) doesn't
 *  show a coloured verdict at all — an 80-day-old "Bearish" isn't a signal
 *  — just "Stale" and the age; the tooltip still has the last read. Hover
 *  or tap lists the six votes. */
export function SignalPill({ s, compact = false }: { s: TechSignal | undefined; compact?: boolean }) {
  if (!s) return compact ? null : <span className="text-ink-muted">—</span>
  if (!s.available)
    return compact ? null : (
      <Tooltip content="No cached daily history yet. Open the stock page once to load it.">
        <span className="text-[11px] text-ink-muted">No data</span>
      </Tooltip>
    )
  const c = voteColor(s.tone)
  const age = s.stale ? ageDays(s.as_of) : null
  const live = age == null
  // The phone list drops what doesn't inform: no read, or a stale one.
  if (compact && !live) return null
  return (
    <Tooltip content={<VoteList s={s} />} maxWidth="16rem">
      <span
        tabIndex={0}
        className={`inline-flex shrink-0 cursor-help items-center whitespace-nowrap rounded-full border border-hairline bg-page/60 outline-none focus-visible:border-ink-muted ${
          compact ? 'gap-1 px-1.5 py-px text-[10.5px]' : 'gap-1.5 px-2 py-0.5 text-[11px]'
        }`}
      >
        <span aria-hidden className="flex items-end gap-[2px]">
          {s.checks.map((ch) => (
            <span
              key={ch.key}
              className="w-[3px] rounded-[1px]"
              style={{
                height: ch.vote === 0 || !live ? (compact ? 4 : 6) : compact ? 8 : 10,
                backgroundColor: ch.vote === 0 || !live ? 'var(--color-edge)' : voteColor(ch.vote),
              }}
            />
          ))}
        </span>
        {live ? (
          <>
            <span className="font-semibold" style={{ color: c }}>
              {(compact ? COMPACT[s.verdict ?? ''] : undefined) ?? SHORT[s.verdict ?? ''] ?? s.verdict}
            </span>
            <span className="tabular-nums text-ink-muted">{s.net > 0 ? `+${s.net}` : s.net}</span>
          </>
        ) : (
          <span className="text-ink-muted">
            Stale <span className="tabular-nums">· {age}d</span>
          </span>
        )}
      </span>
    </Tooltip>
  )
}

/** Six bars, one per check, in a fixed order. */
function VoteDots({ s }: { s: TechSignal }) {
  return (
    <span className="flex items-center gap-1">
      {s.checks.map((c) => (
        <span
          key={c.key}
          title={`${c.label}: ${c.state}`}
          className="h-1.5 flex-1 rounded-full"
          style={{
            backgroundColor: voteColor(c.vote),
            opacity: c.vote === 0 ? 0.45 : 1,
            boxShadow: c.vote ? `0 0 6px ${voteColor(c.vote)}88` : undefined,
          }}
        />
      ))}
    </span>
  )
}

/** A small glowing card for one ticker: verdict, price, sparkline, votes.
 *  Links to the stock page. Used on the Watchlist Signals view and the
 *  Dashboard. */
export function SignalMiniCard({
  s,
  account,
  name,
  badge,
}: {
  s: TechSignal
  account: Account
  name?: string | null
  /** A small tag beside the ticker, e.g. "Held" on the Dashboard. */
  badge?: string
}) {
  const c = voteColor(s.tone)
  return (
    <a
      href={stockHref(s.code, account)}
      className={`ui-lift block overflow-hidden rounded-xl border p-3 outline-none focus-visible:ring-1 focus-visible:ring-white/40 ${s.stale ? 'opacity-60' : ''}`}
      style={glow(s.tone, true)}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
            <span className="truncate">{displayCode(s.code)}</span>
            {badge && (
              <span className="rounded border border-edge px-1 text-[9.5px] font-semibold uppercase tracking-wide text-ink-2">
                {badge}
              </span>
            )}
          </p>
          {name && <p className="truncate text-[11px] text-ink-muted">{name}</p>}
        </div>
        <span className="ml-auto">
          <VerdictPill s={s} size="sm" />
        </span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
        <span className="text-sm font-semibold text-ink">{s.price != null ? money(s.price) : '—'}</span>
        {s.day_pct != null && (
          <span className={`text-[12px] font-medium ${s.day_pct >= 0 ? 'text-up' : 'text-down'}`}>{signed(s.day_pct)}%</span>
        )}
        <span className="ml-auto text-[11px] text-ink-muted">RSI {fmt(s.rsi, 0)}</span>
      </div>
      <Spark closes={s.spark} guide={s.spark_sma} color={c} className="mt-1 h-12" />
      <div className="mt-2">
        <VoteDots s={s} />
      </div>
      <p className="mt-1.5 flex justify-between text-[10.5px] text-ink-muted">
        <span>
          <span style={{ color: BULL }}>{s.bulls} bull</span> · <span style={{ color: BEAR }}>{s.bears} bear</span>
        </span>
        <span className={s.stale ? 'text-warn' : ''}>{s.stale ? `stale · ${s.as_of}` : s.as_of}</span>
      </p>
    </a>
  )
}

/** Full card for the stock page. */
export function TechnicalSignals({ code }: { code: string }) {
  // One code, so the cache may fill missing bars first. Offline that read has
  // usually never been saved, so fall back to the cache-only one, which the
  // background offline sync does save for watchlist and held tickers.
  const res = usePolling(
    () => getTechSignals([code], true).catch(() => getTechSignals([code])),
    600_000,
    [code],
  )
  const a = res.data?.[0]

  if (res.data === null && !res.error)
    return (
      <div className="rounded-2xl border border-hairline bg-surface p-4">
        <SkeletonBar className="mb-3 h-4 w-48" />
        <SkeletonBar className="h-40 w-full rounded-xl" />
      </div>
    )
  if (!a || !a.available)
    return (
      <div className="rounded-2xl border border-hairline bg-surface p-4 text-sm text-ink-muted">
        {res.error ? `Signals unavailable: ${res.error}` : 'Not enough daily history to read the signals yet.'}
      </div>
    )

  const tc = voteColor(a.tone)
  const rsiPct = Math.max(0, Math.min(100, a.rsi ?? 0))
  const rsiVote = a.checks.find((c) => c.key === 'rsi')?.vote ?? 0

  return (
    <div className="ui-rise @container/sig relative overflow-hidden rounded-2xl border p-3 sm:p-4" style={glow(a.tone)}>
      <div className="grid gap-4 @2xl/sig:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* Hero: the indicator window */}
        <div className="flex flex-col">
          <div className="flex items-start gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                Indicator Window · Daily
              </p>
              <h4 className="mt-0.5 flex items-center gap-1.5 text-base font-semibold text-ink sm:text-xl">
                {displayCode(code)} Indicators
                <InfoTip side="bottom" content={HOW} />
              </h4>
            </div>
            <span
              className="ml-auto"
              title={`${a.bulls} bullish · ${a.bears} bearish · ${a.checks.length - a.bulls - a.bears} neutral`}
            >
              <VerdictPill s={a} />
            </span>
          </div>

          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-xl font-semibold tabular-nums text-ink sm:text-2xl">{a.price != null ? money(a.price) : '—'}</span>
            {a.day_pct != null && (
              <span className={`text-sm font-medium tabular-nums ${a.day_pct >= 0 ? 'text-up' : 'text-down'}`}>
                {signed(a.day_pct)}%
              </span>
            )}
            <span className="ml-auto text-[11px] text-ink-muted">last {a.spark.length} days</span>
          </div>

          <div className="mt-1 rounded-xl border border-white/[0.06] bg-black/25 px-1 pt-1">
            <Spark closes={a.spark} guide={a.spark_sma} color={tc} />
          </div>

          <div className="mt-3 space-y-2.5">
            <div>
              <div className="flex items-baseline justify-between text-[13px]">
                <span className="text-ink-2">RSI (14)</span>
                <span className="font-semibold tabular-nums" style={{ color: voteColor(rsiVote) }}>
                  {fmt(a.rsi, 1)}
                </span>
              </div>
              <div className="relative mt-1 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${rsiPct}%`, background: `linear-gradient(90deg, ${tc}66, ${tc})`, boxShadow: `0 0 10px ${tc}88` }}
                />
                <span className="absolute inset-y-0 left-[30%] w-px bg-white/25" />
                <span className="absolute inset-y-0 left-[70%] w-px bg-white/25" />
              </div>
            </div>
            <p className="text-[12px] tabular-nums text-ink-2">
              MACD <span className="font-semibold text-ink">{fmt(a.macd)}</span>
              <span className="mx-1.5 text-ink-muted">·</span>
              Signal <span className="font-semibold text-ink">{fmt(a.signal)}</span>
            </p>
          </div>
        </div>

        {/* The six votes */}
        <div className="flex flex-col">
          <div className="mb-2 flex items-center gap-2 text-[11px] text-ink-muted">
            <span className="font-semibold uppercase tracking-[0.12em]">Signal Votes</span>
            <span className="ml-auto tabular-nums">
              <span style={{ color: BULL }}>{a.bulls} bull</span> · <span style={{ color: BEAR }}>{a.bears} bear</span>
            </span>
          </div>
          {/* net-vote meter: centre = neutral */}
          <div className="relative mb-3 h-1.5 rounded-full bg-white/[0.07]">
            <span className="absolute inset-y-[-3px] left-1/2 w-px bg-white/30" />
            <span
              className="absolute inset-y-0 rounded-full"
              style={{
                left: a.net >= 0 ? '50%' : `${50 + (a.net / a.checks.length) * 50}%`,
                width: `${(Math.abs(a.net) / a.checks.length) * 50}%`,
                backgroundColor: tc,
                boxShadow: `0 0 8px ${tc}`,
              }}
            />
          </div>
          <div className="grid flex-1 grid-cols-2 gap-2 @md/sig:grid-cols-3">
            {a.checks.map((c, i) => {
              const col = voteColor(c.vote)
              return (
                <Tooltip key={c.key} content={c.detail} className="w-full">
                  <div
                    tabIndex={0}
                    className="ui-rise ui-lift h-full w-full rounded-xl border bg-white/[0.025] p-2.5 outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                    style={{ borderColor: `${col}33`, animationDelay: `${60 + i * 40}ms` }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{c.label}</span>
                      <span className="text-[10px]" style={{ color: col }}>
                        {voteGlyph(c.vote)}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] font-semibold leading-tight" style={{ color: col }}>
                      {c.state}
                    </p>
                    <p className="mt-0.5 text-[10.5px] text-ink-muted">{voteWord(c.vote)}</p>
                  </div>
                </Tooltip>
              )
            })}
          </div>
          <p className="mt-2 text-[10.5px] text-ink-muted">
            Daily bars · as of {a.as_of}
            {a.stale && <span className="text-warn"> (stale)</span>} · hover or tap a tile for the numbers · not advice
          </p>
        </div>
      </div>
    </div>
  )
}
