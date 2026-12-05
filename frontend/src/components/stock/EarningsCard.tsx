import type { AnalystConsensus, EarningsBeat, EarningsInfo } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** '2026-07-30' → 'Jul 30, 2026'. */
function fmtDate(d: string): string {
  const [y, m, day] = d.split('-')
  return `${MONTHS[Number(m) - 1] ?? m} ${Number(day)}, ${y}`
}
/** Whole calendar days from today (local) to `d`: 0 all day on the report
 *  day (it used to round the time of day and turn "today" into "reported"). */
function daysUntil(d: string): number {
  const t = new Date(d.slice(0, 10) + 'T00:00:00')
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((t.getTime() - today.getTime()) / 86_400_000)
}
// the report's own currency: '$' for USD, else its code (TSM reports in TWD)
const sym = (cur?: string | null) => (!cur || cur === 'USD' ? '$' : `${cur} `)
function bigMoney(v: number | null | undefined, cur?: string | null): string {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = v < 0 ? '−' : ''
  const c = sym(cur)
  if (a >= 1e12) return `${s}${c}${(a / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${s}${c}${(a / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${s}${c}${(a / 1e6).toFixed(1)}M`
  return `${s}${c}${a.toFixed(0)}`
}
const surprise = (a: number, p: number) => (p === 0 ? null : ((a - p) / Math.abs(p)) * 100)

const RATING = (r: number | null): { label: string; cls: string } => {
  if (r == null) return { label: '—', cls: 'text-ink-muted' }
  if (r >= 4.5) return { label: 'Strong buy', cls: 'text-up' }
  if (r >= 3.5) return { label: 'Buy', cls: 'text-up' }
  if (r >= 2.5) return { label: 'Hold', cls: 'text-warn' }
  if (r >= 1.5) return { label: 'Sell', cls: 'text-down' }
  return { label: 'Strong sell', cls: 'text-down' }
}

/** One actual-vs-estimate row with a beat / miss chip and surprise %. */
function BeatRow({
  label,
  actual,
  estimate,
  beat,
  money,
  currency,
}: {
  label: string
  actual: number | null
  estimate: number | null
  beat: boolean | null
  money?: boolean
  currency?: string | null
}) {
  const fmt = (v: number | null) =>
    v == null ? '—' : money ? bigMoney(v, currency) : `${sym(currency)}${v.toFixed(2)}`
  const sp = actual != null && estimate != null ? surprise(actual, estimate) : null
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div>
        <p className="text-[12px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
        <p className="mt-0.5 text-sm tabular-nums">
          <b className="text-ink">{fmt(actual)}</b>
          <span className="text-ink-muted"> vs. {fmt(estimate)} est.</span>
        </p>
      </div>
      {beat != null && (
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold ${
            beat
              ? 'border-up/40 bg-up/10 text-up'
              : 'border-down/40 bg-down/10 text-down'
          }`}
        >
          {beat ? '✓ Beat' : '✗ Miss'}
          {sp != null && (
            <span className="font-normal opacity-80">
              {sp > 0 ? '+' : ''}
              {sp.toFixed(1)}%
            </span>
          )}
        </span>
      )}
    </div>
  )
}

function LastBeat({ last, currency }: { last: EarningsBeat; currency?: string | null }) {
  const doubleBeat = last.eps_beat === true && last.revenue_beat === true
  const doubleMiss = last.eps_beat === false && last.revenue_beat === false
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <p className="text-[12px] font-medium uppercase tracking-wider text-ink-muted">
          Last report {last.period ? `· ${last.period}` : ''} ({fmtDate(last.date)})
        </p>
        {doubleBeat && (
          <span className="rounded-full border border-up/50 bg-up/10 px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-up">
            Double beat
          </span>
        )}
        {doubleMiss && (
          <span className="rounded-full border border-down/50 bg-down/10 px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-down">
            Double miss
          </span>
        )}
      </div>
      <div className="divide-y divide-hairline">
        <BeatRow
          label="Revenue"
          actual={last.revenue_actual}
          estimate={last.revenue_predict}
          beat={last.revenue_beat}
          money
          currency={currency}
        />
        <BeatRow
          label="EPS"
          actual={last.eps_actual}
          estimate={last.eps_predict}
          beat={last.eps_beat}
          currency={currency}
        />
      </div>
    </div>
  )
}

/** Analyst price-target range (with the current price marked) + rating split. */
function Analysts({ a, lastPrice }: { a: AnalystConsensus; lastPrice: number | null }) {
  const { low, avg, high } = { low: a.target_low, avg: a.target_avg, high: a.target_high }
  // moomoo often sends the split but no rating score (MSFT: 34 analysts, 100%
  // buy, rating null) — then name the side most analysts are on.
  const fromSplit = a.rating == null && (a.buy != null || a.hold != null || a.sell != null)
  const rating = fromSplit
    ? (() => {
        const [b, h, s] = [a.buy ?? 0, a.hold ?? 0, a.sell ?? 0]
        return b >= h && b >= s ? RATING(4) : s > h ? RATING(2) : RATING(3)
      })()
    : RATING(a.rating)
  const upsidePct =
    avg != null && lastPrice != null && lastPrice > 0 ? ((avg - lastPrice) / lastPrice) * 100 : null
  const pos = (v: number) =>
    low != null && high != null && high > low
      ? Math.min(100, Math.max(0, ((v - low) / (high - low)) * 100))
      : 50
  const money = (v: number | null | undefined) => (v == null ? '—' : `$${v.toFixed(0)}`)
  const splits: [string, number | null, string][] = [
    ['Buy', a.buy, '#0ca30c'],
    ['Hold', a.hold, '#898781'],
    ['Sell', a.sell, '#d03b3b'],
  ]
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <p className="text-[12px] font-medium uppercase tracking-wider text-ink-muted">
          Analyst consensus
        </p>
        <span
          className={`text-sm font-semibold ${rating.cls}`}
          title={fromSplit ? 'Where most analysts are (moomoo sent no overall rating score)' : undefined}
        >
          {rating.label}
        </span>
        {a.total != null && <span className="text-xs text-ink-muted">· {a.total} analysts</span>}
      </div>

      {low != null && high != null && (
        <div className="mb-3">
          <div className="mb-1 flex items-baseline justify-between text-xs">
            <span className="tabular-nums text-ink-muted">Target {money(low)}</span>
            <span className="tabular-nums text-ink">
              avg <b>{money(avg)}</b>
              {upsidePct != null && (
                <span className={upsidePct >= 0 ? 'text-up' : 'text-down'}>
                  {' '}
                  ({upsidePct > 0 ? '+' : ''}
                  {upsidePct.toFixed(0)}%)
                </span>
              )}
            </span>
            <span className="tabular-nums text-ink-muted">{money(high)}</span>
          </div>
          <div className="relative h-1.5 rounded-full bg-edge">
            {avg != null && (
              <div
                className="absolute -top-[3px] h-3 w-3 -translate-x-1/2 rounded-full border-2 border-surface bg-ink-2"
                style={{ left: `${pos(avg)}%` }}
                title={`Avg target ${money(avg)}`}
              />
            )}
            {lastPrice != null && (
              <div
                className="absolute -top-1.5 w-1 -translate-x-1/2 rounded-full bg-up"
                style={{ left: `${pos(lastPrice)}%`, height: '1.1rem' }}
                title={`Current ${money(lastPrice)}`}
              />
            )}
          </div>
          {lastPrice != null && (
            <p className="mt-1 text-[11px] text-ink-muted">
              <span className="mr-1 inline-block h-2 w-2 rounded-full align-middle" style={{ backgroundColor: '#0ca30c' }} />
              current price {money(lastPrice)}
            </p>
          )}
        </div>
      )}

      {splits.some(([, v]) => v != null) && (
        <div>
          <div className="flex h-2 overflow-hidden rounded-full">
            {splits.map(([label, v, color]) =>
              v != null && v > 0 ? (
                <div key={label} style={{ width: `${v}%`, backgroundColor: color }} title={`${label} ${v.toFixed(0)}%`} />
              ) : null,
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {splits.map(([label, v, color]) => (
              <span key={label} className="inline-flex items-center gap-1.5 text-ink-2">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                {label} <b className="tabular-nums">{v != null ? `${v.toFixed(0)}%` : '—'}</b>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** Earnings & analysts card: next release date, last-quarter double-beat check,
 *  and sell-side consensus. Each section is independently optional. */
export function EarningsCard({
  data,
  loading,
  lastPrice,
  currency,
}: {
  data: EarningsInfo | null
  loading: boolean
  lastPrice: number | null
  /** the company's reporting currency (from its statements); USD when unknown */
  currency?: string | null
}) {
  if (loading) return <SkeletonBar className="h-48 w-full" />
  const nothing = !data || (!data.next_date && !data.last && !data.analyst)
  if (nothing) {
    return (
      <div className="rounded-xl border border-hairline bg-surface p-5">
        <p className="text-sm text-ink-muted">
          No earnings or analyst data for this security (typical for ETFs and thinly-covered names).
        </p>
      </div>
    )
  }
  const dU = data!.next_date ? daysUntil(data!.next_date) : null
  // "reported" only once that report's actual numbers are in; moomoo flips the
  // date to past before it fills EPS / revenue, so until then it's pending
  const inLast = !!data!.last && data!.next_date != null && data!.last.date.slice(0, 10) >= data!.next_date.slice(0, 10)
  const pending = dU != null && dU <= 0 && !inLast
  // @container/earn: the two halves sit side by side only when THIS card is
  // wide enough, not the viewport. In the Quick-view drawer the screen is wide
  // but the card is ~400px, and the viewport `lg:` split squeezed both halves
  // into columns where every figure wrapped onto three lines.
  return (
    <div className="@container/earn h-full">
    <div className="grid h-full grid-cols-1 gap-5 rounded-xl border border-hairline bg-surface p-5 @xl/earn:grid-cols-2">
      <div className="space-y-4">
        {data!.next_date && (
          <div className="flex items-center gap-3 rounded-lg border border-hairline bg-page/40 px-3 py-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-md border border-edge text-brand">
              📅
            </div>
            <div>
              <p className="text-[12px] font-medium uppercase tracking-wider text-ink-muted">
                Next earnings
              </p>
              <p className="text-sm font-semibold">
                {fmtDate(data!.next_date)}
                {dU != null && (
                  <span className={`ml-1.5 font-normal ${pending ? 'text-warn' : 'text-ink-muted'}`}>
                    {dU > 0
                      ? `in ${dU} day${dU === 1 ? '' : 's'}`
                      : pending
                        ? `${dU === 0 ? 'today · ' : ''}results pending`
                        : 'reported'}
                  </span>
                )}
              </p>
            </div>
          </div>
        )}
        {data!.last && <LastBeat last={data!.last} currency={currency} />}
      </div>
      <div className="border-t border-hairline pt-4 @xl/earn:border-l @xl/earn:border-t-0 @xl/earn:pl-5 @xl/earn:pt-0">
        {data!.analyst ? (
          <Analysts a={data!.analyst} lastPrice={lastPrice} />
        ) : (
          <p className="text-sm text-ink-muted">No analyst coverage.</p>
        )}
      </div>
    </div>
    </div>
  )
}
