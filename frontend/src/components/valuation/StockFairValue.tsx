// The stock-page Overview fair-value block: ValueSource's estimated fair value,
// the discount/premium to it, the rating and the implied upside — a designed,
// visible panel (not just a chip). Self-fetching; renders nothing until it knows
// the ticker is covered by the S&P 500 valuation set.
import { usePolling } from '../../hooks/usePolling'
import { getValuation, getValuationHistory } from '../../api/client'
import type { Valuation, ValuationHistoryPoint } from '../../types'
import {
  bucketColor,
  bucketLabel,
  discountTextClass,
  fmtPct,
  moatColor,
  moatLabel, asOfLine, bucketFromDiscount } from '../../lib/valuation'

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })

/** How the gap to fair value has moved across the weekly imports: a small
 *  line of discount % (down = cheaper) and the change since the first read.
 *  With a single import there's no trend yet, so it just says when the
 *  history starts — it fills in with each weekly import. */
function FairValueTrend({ points }: { points: ValuationHistoryPoint[] }) {
  const pts = points.filter((p) => p.discount_pct != null)
  if (pts.length === 0) return null
  if (pts.length === 1)
    return (
      <div className="mt-1.5 text-[10.5px] text-ink-muted">
        History since {shortDate(pts[0].imported_at)} · builds weekly
      </div>
    )
  const vals = pts.map((p) => p.discount_pct as number)
  // Scaled to the values' own range (not anchored at 0), or a −49 → −55 move
  // would flatten into a line; the 0 % "at fair value" rule only shows when
  // the series actually crosses it.
  const pad = Math.max(1, (Math.max(...vals) - Math.min(...vals)) * 0.15)
  const lo = Math.min(...vals) - pad
  const hi = Math.max(...vals) + pad
  const span = hi - lo
  const W = 120
  const H = 26
  const x = (i: number) => (i / (pts.length - 1)) * W
  const y = (v: number) => ((hi - v) / span) * H
  const first = vals[0]
  const last = vals[vals.length - 1]
  const delta = last - first
  // Cheaper (gap more negative) is the good direction for a buyer.
  const tone = delta < -0.5 ? 'text-up' : delta > 0.5 ? 'text-down' : 'text-ink-muted'
  return (
    <div
      className="mt-2 flex items-center gap-2"
      title={pts.map((p) => `${shortDate(p.imported_at)}: ${fmtPct(p.discount_pct)}`).join('\n')}
    >
      <svg viewBox={`-2 -2 ${W + 4} ${H + 4}`} className="h-7 w-[124px] shrink-0" aria-hidden>
        {lo < 0 && hi > 0 && (
          <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="stroke-edge" strokeDasharray="2 3" />
        )}
        <polyline
          points={vals.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
          fill="none"
          className="stroke-ink-2"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
        <circle cx={x(vals.length - 1)} cy={y(last)} r={2.5} className="fill-ink" />
      </svg>
      {/* "Discount: −39.0% → −54.9%" — the price's gap to fair value then and now,
          rather than a bare "−15.9 pts" change */}
      <span
        className="text-[10.5px] leading-tight text-ink-muted"
        title={`The price was ${fmtPct(first)} vs fair value on ${shortDate(pts[0].imported_at)} and is ${fmtPct(last)} now: ${Math.abs(delta).toFixed(1)} percentage points ${delta < 0 ? 'cheaper' : 'pricier'}.`}
      >
        <span className="font-semibold text-ink-2">{last < 0 ? 'Discount' : 'Premium'}:</span>{' '}
        <span className="tabular-nums">{fmtPct(first)}</span> →{' '}
        <span className={`font-semibold tabular-nums ${tone}`}>{fmtPct(last)}</span>
        <br />
        since {shortDate(pts[0].imported_at)} ·{' '}
        {delta < -0.5 ? 'getting cheaper' : delta > 0.5 ? 'getting pricier' : 'little change'}
      </span>
    </div>
  )
}

/** `livePrice`: the stock page's live quote. Only the fair VALUE comes from
 *  ValueSource; the gap to it is worked out here against the live price
 *  (else the server's latest close), never ValueSource's dated discount. */
export function StockFairValue({ code, livePrice }: { code: string; livePrice?: number | null }) {
  // Every minute until it's there, then every 5, like the Company Scorecard
  // beside it (usePolling also refetches on Refresh All and pauses while the
  // page is hidden). It used to fetch once on mount, so a first request that
  // failed or came back before the import left the card missing until a reload.
  const val = usePolling(() => getValuation(code), 60_000, [code], { readyMs: 300_000 })
  const history = usePolling(() => getValuationHistory(code), 300_000, [code])
  const v: Valuation | null = val.data ?? null
  const hist: ValuationHistoryPoint[] = history.data ?? []
  if (!v) return null

  const price = livePrice && livePrice > 0 ? livePrice : v.price
  const dp = price && v.oracle_value ? (price / v.oracle_value - 1) * 100 : v.discount_pct
  const bucket = dp != null && v.oracle_value ? bucketFromDiscount(dp) : v.bucket
  const color = bucketColor(bucket)
  const upside = price && v.oracle_value && price > 0 ? (v.oracle_value / price - 1) * 100 : null
  const oracleSaid =
    v.oracle_discount_pct != null && v.oracle_price != null
      ? `ValueSource's own read: ${fmtPct(v.oracle_discount_pct)} at $${v.oracle_price.toFixed(2)}`
      : v.price != null && v.discount_pct != null && !livePrice
        ? `ValueSource's own read: ${fmtPct(v.discount_pct)} at $${v.price.toFixed(2)}`
        : null

  return (
    <a
      href="#/valuation"
      title={`Fair Value ${v.oracle_value != null ? `$${v.oracle_value.toFixed(2)}` : ''}
${asOfLine(v) ?? ''}
Gap: ${fmtPct(dp)} at $${price?.toFixed(2) ?? '—'} (${livePrice ? 'live price' : 'latest close'})
${oracleSaid ?? ''}
Click to open the Fair Value page`}
      className="ui-lift block w-full rounded-xl border p-3 sm:w-auto sm:min-w-[208px]"
      style={{ borderColor: `${color}66`, backgroundColor: `${color}12` }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
          Fair Value
        </span>
        <span
          className="rounded-full px-2 py-0.5 text-[11px] font-bold text-black/80"
          style={{ backgroundColor: color }}
        >
          {fmtPct(dp)}
        </span>
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums text-ink">
          {v.oracle_value != null ? `$${v.oracle_value.toFixed(2)}` : '—'}
        </span>
        {upside != null && (
          <span className={`text-xs font-semibold ${discountTextClass(-upside)}`}>
            {upside > 0 ? '+' : ''}
            {upside.toFixed(0)}% to fair
          </span>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
        <span className="font-semibold" style={{ color }}>
          {bucketLabel(bucket)}
        </span>
        {v.moat && (
          <>
            <span className="text-ink-muted">·</span>
            <span className="font-semibold" style={{ color: moatColor(v.moat) }}>
              {moatLabel(v.moat)}
            </span>
          </>
        )}
      </div>
      <FairValueTrend points={hist} />
    </a>
  )
}
