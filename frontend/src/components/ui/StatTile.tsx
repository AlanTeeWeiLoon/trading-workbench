import type { ReactNode } from 'react'
import { SkeletonBar } from './Skeleton'
import { InfoTip } from './Tooltip'

export function StatTile({
  label,
  value,
  tone,
  hint,
  info,
  loading = false,
  dense = false,
  money = true,
}: {
  label: string
  value: string
  tone?: 'up' | 'down' | 'neutral'
  hint?: string
  /** "what is this number?" — hover tip beside the label. */
  info?: ReactNode
  loading?: boolean
  /** Tighter padding + smaller value — for dense metric strips (e.g. backtest). */
  dense?: boolean
  /** The value is an amount (hidden while the Real account is locked). A
   *  ratio or percentage passes false inside a `data-money-only` region. */
  money?: boolean
}) {
  const toneCls = tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : 'text-ink'
  return (
    <div className={`ui-lift rounded-xl border border-hairline bg-surface hover:border-edge ${dense ? 'px-3 py-2 sm:px-4 sm:py-2.5' : 'px-3.5 py-2.5 sm:px-5 sm:py-4'}`}>
      <p className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-ink-muted sm:text-[12px]">
        {label}
        {info && <InfoTip content={info} />}
      </p>
      {loading ? (
        <SkeletonBar className={`${dense ? 'mt-1.5 h-6' : 'mt-2 h-7'} w-24`} />
      ) : (
        <p data-money={money || undefined} className={`${dense ? 'mt-0.5 text-lg sm:text-xl' : 'mt-0.5 text-xl sm:mt-1 sm:text-2xl'} font-semibold ${toneCls}`}>{value}</p>
      )}
      {hint && !loading && <p data-money={money || undefined} className={`${dense ? 'mt-0.5' : 'mt-1'} text-[11px] text-ink-muted sm:text-xs`}>{hint}</p>}
    </div>
  )
}

export interface StatItem {
  label: string
  value: string
  tone?: 'up' | 'down' | 'neutral'
  hint?: string
  strong?: boolean // emphasise (e.g. the Total)
}

const SM_COLS: Record<number, string> = {
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-4',
}

/** One card grouping several related metrics (e.g. Realized / Unrealized /
 *  Today / Total P&L) so the account page isn't a wall of separate tiles. */
export function StatGroup({
  title,
  items,
  loading = false,
  info,
}: {
  title: string
  items: StatItem[]
  loading?: boolean
  info?: ReactNode
}) {
  const cols = SM_COLS[Math.min(4, items.length)] ?? 'sm:grid-cols-4'
  return (
    <div className="rounded-xl border border-hairline bg-surface px-5 py-4">
      <p className="mb-3 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
        {title}
        {info && <InfoTip content={info} />}
      </p>
      <div className={`grid grid-cols-2 gap-x-6 gap-y-3 ${cols}`}>
        {items.map((it) => {
          const toneCls =
            it.tone === 'up' ? 'text-up' : it.tone === 'down' ? 'text-down' : 'text-ink'
          return (
            <div key={it.label} className={it.strong ? 'sm:border-l sm:border-hairline sm:pl-4' : ''}>
              <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{it.label}</p>
              {loading ? (
                <SkeletonBar className="mt-1 h-6 w-20" />
              ) : (
                <p className={`mt-0.5 font-semibold tabular-nums ${it.strong ? 'text-xl' : 'text-base'} ${toneCls}`}>
                  {it.value}
                </p>
              )}
              {it.hint && !loading && <p className="mt-0.5 text-[11px] leading-tight text-ink-muted">{it.hint}</p>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
