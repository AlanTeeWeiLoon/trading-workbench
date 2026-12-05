import { QUOTE_POLL } from '../../lib/marketClock'
import { useMemo, useState } from 'react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts'
import { getQuotes } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { usePolling } from '../../hooks/usePolling'
import { useCurrency } from '../../lib/currency'
import { displayCode, money } from '../../lib/format'
import type { Account, CandlePoint, Quote } from '../../types'
import { ExtendedHoursBadge } from '../ui/ExtendedHours'
import { SkeletonBar } from '../ui/Skeleton'
import { useInWidget } from './widgetContext'
import { ReadMoreButton } from '../ui/Disclosure'

const UP = '#0ca30c'
const DOWN = '#d03b3b'
const SURFACE = '#1a1a19'
const HAIRLINE = '#2c2c2a'

const pct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`

/** One index card: name, last price, day move and a full-width sparkline that
 *  spans ~90 sessions. Enlarged from the old compact strip so the dashboard's
 *  market row reads as the page's headline. These track liquid ETF proxies
 *  (moomoo doesn't serve the raw index level), so the card names the ETF and —
 *  when a live quote is supplied — shows the live intraday last/% rather than
 *  the settled close-to-close move off the daily candles. */
export function IndexCard({
  label,
  ticker,
  candles,
  quote,
  loading,
}: {
  label: string
  /** The ETF this card tracks (e.g. "SPY"), shown as a tag so the number's
   *  source is unambiguous (SPY ≈ S&P 500 / 10, DIA ≈ Dow / 100). */
  ticker?: string
  candles: CandlePoint[] | null
  /** Live snapshot for the intraday last price + day %; falls back to the daily
   *  candles' close-to-close when absent. */
  quote?: Quote | null
  loading: boolean
}) {
  const data = useMemo(
    () =>
      (candles ?? [])
        .filter((c) => c.close != null)
        .slice(-90)
        .map((c) => ({ date: c.time, close: c.close as number })),
    [candles],
  )
  const candleLast = data.at(-1)?.close ?? null
  const candlePrev = data.at(-2)?.close ?? null
  // Prefer the live quote (intraday, matches a live index widget); fall back to
  // the last two daily candles when no quote is available.
  const last = quote?.last_price ?? candleLast
  const change =
    quote?.change_pct ??
    (candleLast != null && candlePrev ? ((candleLast - candlePrev) / candlePrev) * 100 : null)
  const up = (change ?? 0) >= 0
  const color = up ? UP : DOWN
  const gid = `spark-${label.replace(/\W/g, '')}`

  return (
    // Phone: a compact single row (label · price · day %) — three 160px cards
    // with sparklines pushed the whole dashboard below the fold. The sparkline
    // and the tall layout come back at `sm`.
    <div className="ui-lift relative flex flex-col overflow-hidden rounded-xl border border-hairline bg-surface p-3 hover:border-edge sm:h-40 sm:p-4 sm:pb-0">
      {/* A day-direction accent down the left edge. */}
      {!loading && change != null && (
        <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ backgroundColor: color }} />
      )}
      <div className="flex items-center justify-between gap-2 sm:items-start">
        <div className="flex min-w-0 flex-1 items-center gap-3 sm:block">
          <p className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-ink-2">
            {label}
            {ticker && (
              <span className="rounded border border-hairline px-1 py-0.5 text-[10px] font-semibold text-ink-muted">
                {ticker}
              </span>
            )}
          </p>
          {loading ? (
            <SkeletonBar className="h-6 w-20 sm:mt-1.5 sm:h-8 sm:w-28" />
          ) : (
            <p className="text-xl font-semibold tabular-nums leading-tight sm:mt-0.5 sm:text-3xl">
              {last != null ? money(last) : '—'}
            </p>
          )}
        </div>
        {!loading && change != null && (
          <span
            className="rounded-full px-2 py-0.5 text-xs font-bold tabular-nums text-black/80"
            style={{ backgroundColor: color }}
          >
            {pct(change)}
          </span>
        )}
      </div>
      <div className="-mx-4 mt-auto hidden h-16 sm:block">
        {!loading && data.length > 1 && (
          <ResponsiveContainer debounce={80}>
            <AreaChart data={data} margin={{ top: 6, right: 0, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.4} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <YAxis hide domain={['dataMin', 'dataMax']} />
              <Tooltip
                contentStyle={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}`, borderRadius: 8, fontSize: 12 }}
                itemStyle={{ color: '#fff' }}
                labelStyle={{ display: 'none' }}
                formatter={(v) => [money(Number(v)), 'Close']}
              />
              <Area type="monotone" dataKey="close" stroke={color} strokeWidth={2.2} fill={`url(#${gid})`} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}

// Cross-asset proxies for the Market Pulse strip: liquid US ETFs moomoo serves
// candles/quotes for, standing in for indices you can't quote directly. Each
// pairs a code with the human name and an optional stock-page link (skipped for
// the vol proxy, which isn't something you'd trade from here).
const PULSE: { code: string; label: string; link?: boolean }[] = [
  { code: 'US.IWM', label: 'Russell 2000', link: true },
  { code: 'US.VIXY', label: 'Volatility' },
  { code: 'US.GLD', label: 'Gold', link: true },
  { code: 'US.USO', label: 'Crude Oil', link: true },
  { code: 'US.IBIT', label: 'Bitcoin', link: true },
  { code: 'US.TLT', label: '20Y Treasuries', link: true },
]
const PULSE_CODES = PULSE.map((p) => p.code)

/** A slim cross-asset ticker under the index cards: small caps, volatility,
 *  gold, oil, bitcoin, long bonds and USD/SGD — the market context the three
 *  headline indices leave out. One quotes call covers them all. */
export function MarketPulse({ account }: { account: Account }) {
  const [showAll, setShowAll] = useState(false)
  const { rate } = useCurrency()
  const quotes = usePolling(() => getQuotes(PULSE_CODES), QUOTE_POLL)
  const byCode = useMemo(
    () => new Map((quotes.data ?? []).map((q) => [q.code, q])),
    [quotes.data],
  )
  const loading = quotes.data === null && !quotes.error

  const Chip = ({
    label,
    value,
    change,
    href,
    mobileHidden,
  }: {
    label: string
    value: string
    change: number | null
    href?: string
    /** Collapsed behind "show more" on a phone (still shown from `sm` up). */
    mobileHidden?: boolean
  }) => {
    const up = (change ?? 0) >= 0
    const inner = (
      <>
        <span className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">{label}</span>
        <span className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-sm font-semibold tabular-nums text-ink">{value}</span>
          {change != null && (
            <span className={`text-[11px] font-semibold tabular-nums ${up ? 'text-up' : 'text-down'}`}>
              {pct(change)}
            </span>
          )}
        </span>
      </>
    )
    // `hidden sm:flex` vs `flex` chosen here (not appended) so the two display
    // utilities can never fight over specificity.
    const cls = `${
      mobileHidden ? 'hidden sm:flex' : 'flex'
    } min-w-[7.5rem] flex-1 flex-col rounded-lg border border-hairline bg-page px-3 py-2 transition-colors hover:border-edge`
    return href ? (
      <a href={href} className={`ui-lift ${cls}`}>
        {inner}
      </a>
    ) : (
      <div className={cls}>{inner}</div>
    )
  }

  if (loading) return <SkeletonBar className="h-14 w-full" />

  // On a phone only the first few carry their weight; volatility / gold / oil /
  // bitcoin / bonds are context you look up deliberately, so they collapse
  // behind a "+N more" toggle. Desktop has the room and shows them all.
  const items = [
    ...PULSE.map((p) => {
      const q = byCode.get(p.code)
      return {
        key: p.code,
        label: p.label,
        value: q?.last_price != null ? money(q.last_price) : '—',
        change: q?.change_pct ?? null,
        href: p.link ? stockHref(p.code, account) : undefined,
      }
    }),
    ...(rate != null
      ? [{ key: 'usd-sgd', label: 'USD / SGD', value: rate.toFixed(4), change: null, href: undefined }]
      : []),
  ]
  const MOBILE_VISIBLE = 2
  const collapsed = items.length - MOBILE_VISIBLE

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((it, i) => (
        <Chip
          key={it.key}
          label={it.label}
          value={it.value}
          change={it.change}
          href={it.href}
          mobileHidden={!showAll && i >= MOBILE_VISIBLE}
        />
      ))}
      {collapsed > 0 && (
        <ReadMoreButton chip open={showAll} onToggle={() => setShowAll((v) => !v)} label={`+${collapsed} More`} className="self-center sm:hidden" />
      )}
    </div>
  )
}

/** Background tint scaled by the day's move (green up / red down). */
function heatBg(change: number | null): string {
  if (change == null) return 'rgba(137,135,129,0.10)'
  const mag = Math.min(Math.abs(change) / 3, 1) // saturates at ±3%
  const a = 0.12 + mag * 0.5
  return change >= 0 ? `rgba(12,163,12,${a})` : `rgba(208,59,59,${a})`
}

/** The heat tiles themselves (sorted best → worst), reusable outside the card. */
export function HeatGrid({ quotes, account }: { quotes: Quote[]; account: Account }) {
  const tiles = useMemo(
    () =>
      [...quotes].sort((a, b) => (b.change_pct ?? -Infinity) - (a.change_pct ?? -Infinity)),
    [quotes],
  )
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(82px,1fr))] gap-2">
      {tiles.map((q) => (
        <a
          key={q.code}
          href={stockHref(q.code, account)}
          title={q.name ?? undefined}
          style={{ backgroundColor: heatBg(q.change_pct) }}
          className="flex flex-col rounded-lg border border-hairline px-2.5 py-2 transition-colors hover:border-edge"
        >
          <span className="truncate text-xs font-semibold text-ink">{displayCode(q.code)}</span>
          <span className="text-[12px] tabular-nums text-ink-2">
            {q.change_pct == null ? '—' : pct(q.change_pct)}
          </span>
          <ExtendedHoursBadge quote={q} size="mini" className="mt-0.5" />
        </a>
      ))}
    </div>
  )
}

type HeatMode = 'positions' | 'watchlist'

/** Heat grid of the last session's % move. Defaults to your positions, with a
 *  toggle to every watchlist ticker. */
export function HeatList({
  quotes,
  account,
  loading,
  positionCodes,
  watchlistCodes,
}: {
  quotes: Quote[] | null
  account: Account
  loading: boolean
  positionCodes: string[]
  watchlistCodes: string[]
}) {
  const [mode, setMode] = useState<HeatMode>('positions')
  const byCode = useMemo(() => new Map((quotes ?? []).map((q) => [q.code, q])), [quotes])
  const tiles = useMemo(() => {
    const codes = mode === 'positions' ? positionCodes : watchlistCodes
    return [...new Set(codes)]
      .map((c) => byCode.get(c))
      .filter((q): q is Quote => q != null)
      .sort((a, b) => (b.change_pct ?? -Infinity) - (a.change_pct ?? -Infinity))
  }, [mode, positionCodes, watchlistCodes, byCode])

  // Best / worst mover for the quick summary line.
  const best = tiles[0]
  const worst = tiles[tiles.length - 1]
  const inWidget = useInWidget()

  return (
    <div className={inWidget ? 'flex flex-col' : 'flex flex-col rounded-xl border border-hairline bg-surface p-5'}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink-2">
          {inWidget ? 'Last Session' : 'Heat Map — Last Session'}
          {tiles.length > 0 && (
            <span className="ml-1.5 font-normal text-ink-muted">
              ({tiles.length})
              {best && worst && best !== worst && (
                <span className="ml-2">
                  <span className="text-up">{displayCode(best.code)} {pct(best.change_pct ?? 0)}</span>
                  <span className="mx-1 text-edge">·</span>
                  <span className="text-down">{displayCode(worst.code)} {pct(worst.change_pct ?? 0)}</span>
                </span>
              )}
            </span>
          )}
        </h3>
        <div className="inline-flex rounded-full border border-hairline bg-page p-0.5 text-xs">
          {(
            [
              ['positions', 'Positions'],
              ['watchlist', 'Watchlists'],
            ] as const
          ).map(([m, lbl]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`cursor-pointer rounded-full px-2.5 py-0.5 font-semibold ${
                mode === m ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>
      {loading ? (
        <SkeletonBar className="h-40 w-full" />
      ) : tiles.length === 0 ? (
        <p className="py-14 text-center text-sm text-ink-muted">
          {mode === 'positions'
            ? 'No open positions to show.'
            : 'No watchlist tickers with quotes yet.'}
        </p>
      ) : (
        // Bound the height so a long list scrolls inside the card instead of
        // stretching the whole dashboard out of balance.
        <div className="max-h-[32rem] overflow-y-auto pr-1">
          <HeatGrid quotes={tiles} account={account} />
        </div>
      )}
    </div>
  )
}
