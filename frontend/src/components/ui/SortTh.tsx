import type { ReactNode } from 'react'

/** A plain `<th>` whose label sorts the table (with `useSortBy`). Keeps the
 *  caller's own cell classes so each table's look is untouched; the active
 *  column lights up in the brand colour with a small ▲ / ▼. */
export function SortTh<K extends string>({
  label,
  k,
  sort,
  className = '',
  align = 'left',
  title,
}: {
  label: ReactNode
  k: K
  sort: { key: K | null; dir: 'asc' | 'desc'; toggle: (k: K) => void }
  className?: string
  align?: 'left' | 'right'
  title?: string
}) {
  const on = sort.key === k
  return (
    <th className={className} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button
        type="button"
        onClick={() => sort.toggle(k)}
        title={title ?? (on ? `Sorted ${sort.dir === 'asc' ? 'low → high' : 'high → low'} · click to flip` : 'Sort by this column')}
        className={`inline-flex cursor-pointer items-center gap-0.5 whitespace-nowrap transition-colors hover:text-ink ${
          align === 'right' ? 'flex-row-reverse' : ''
        } ${on ? 'text-brand' : ''}`}
      >
        {label}
        <span aria-hidden className={`text-[8px] ${on ? '' : 'opacity-0'}`}>
          {sort.dir === 'asc' && on ? '▲' : '▼'}
        </span>
      </button>
    </th>
  )
}
