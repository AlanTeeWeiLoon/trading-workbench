// A slim market-valuation strip for the dashboard: the ValueSource bucket
// spread as a mini-bar plus the one-line under/overvalued read, linking to the
// Fair Value page. Renders nothing until data is loaded (so it never shows an
// empty shell on a fresh install).
import { useEffect, useState } from 'react'
import { getValuationSummary } from '../../api/client'
import type { ValuationSummary } from '../../types'
import { BUCKET_META, BUCKET_ORDER, bucketLabel } from '../../lib/valuation'
import { useInWidget } from '../dashboard/widgetContext'

export function ValuationSummaryTile() {
  const inWidget = useInWidget()
  const [s, setS] = useState<ValuationSummary | null>(null)
  useEffect(() => {
    let alive = true
    getValuationSummary()
      .then((r) => alive && setS(r))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  if (!s || s.total === 0) return null

  const total = s.total
  const c = (b: string) => s.buckets.find((x) => x.bucket === b)?.count ?? 0
  const cheap = c('highlyUndervalued') + c('undervalued')
  const rich = c('overvalued') + c('highlyOvervalued')
  const stale = s.age_days != null && s.age_days >= 7

  return (
    <a
      href="#/valuation"
      className={`flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4 ${inWidget ? '' : 'ui-lift rounded-xl border border-hairline bg-surface px-4 py-3'}`}
    >
      <div className="flex shrink-0 items-baseline gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Fair Value
        </span>
        <span className="text-sm text-ink-2">
          <span className="font-semibold text-up">{Math.round((cheap / total) * 100)}%</span> cheap ·{' '}
          <span className="font-semibold text-down">{Math.round((rich / total) * 100)}%</span> rich
        </span>
      </div>
      <div className="flex h-3 flex-1 overflow-hidden rounded-full ring-1 ring-inset ring-hairline">
        {BUCKET_ORDER.map((b) => {
          const n = c(b)
          if (!n) return null
          return (
            <div
              key={b}
              title={`${bucketLabel(b)}: ${n}`}
              style={{ width: `${(n / total) * 100}%`, backgroundColor: BUCKET_META[b].color }}
            />
          )
        })}
      </div>
      <span className={`shrink-0 text-[11px] ${stale ? 'text-warn' : 'text-ink-muted'}`}>
        {stale ? 'refresh due' : `S&P 500 · ${total}`}
      </span>
    </a>
  )
}
