import type { ReactNode } from 'react'
import type { Sort } from '../../hooks/useSort'
import { InfoTip } from './Tooltip'

/** Clickable, sortable table header cell. */
export function Th<T>({
  label,
  k,
  sort,
  align = 'left',
  info,
  dense = false,
  gutter = false,
  mdOnly = false,
}: {
  label: string
  k: keyof T
  sort: Sort<T>
  align?: 'left' | 'right'
  /** Explains what the column means — hover tip beside the label. */
  info?: ReactNode
  /** Tighter horizontal padding for wide tables that must fit without scroll. */
  dense?: boolean
  /** Body cell leads with a `TickerTagGutter` (the fixed w-10 icon slot) — add a
   *  matching leading spacer so this header lines up with the ticker symbols,
   *  not the empty gutter. */
  gutter?: boolean
  /** Column is desktop-only — hidden below `md`, for wide tables that shed
   *  supporting columns on a phone. The matching body `<td>` must carry
   *  `hidden md:table-cell` too, or every row below shifts by one. */
  mdOnly?: boolean
}) {
  const active = sort.key === k
  return (
    <th
      className={`${dense ? 'px-1.5' : 'px-1.5 md:px-3'} py-2 text-[11px] font-semibold uppercase tracking-wider ${
        align === 'right' ? 'text-right' : 'text-left'
      } ${mdOnly ? 'hidden md:table-cell' : ''}`}
    >
      {/* Label + info icon share one baseline-aligned flex so the "i" lines up
          with the text. The active-sort column is marked by HIGHLIGHTING its
          title (amber) rather than a direction arrow — that frees the width the
          arrow used to take, so the label and info icon aren't cramped. The tip
          opens DOWNWARD into the table body (side="bottom") — opening up would
          clip against the sticky header and the panel's own overflow box. */}
      <span
        className={`inline-flex items-center ${gutter ? 'gap-1.5' : 'gap-1'} ${
          align === 'right' ? 'justify-end' : 'justify-start'
        }`}
      >
        {/* Mirror the body's w-10 TickerTagGutter so the label sits over the
            symbols. Matches gap-1.5 too, so the offset is pixel-exact. */}
        {gutter && <span className="w-10 shrink-0" aria-hidden />}
        <button
          type="button"
          onClick={() => sort.toggle(k)}
          className={`hover:text-ink ${active ? 'text-brand' : ''}`}
          title={
            active
              ? `Sorted ${sort.dir === 'asc' ? 'ascending' : 'descending'} — click to reverse`
              : 'Sort by this column'
          }
        >
          {label}
        </button>
        {info && (
          <InfoTip
            content={info}
            side="bottom"
            align={align === 'right' ? 'end' : 'start'}
          />
        )}
      </span>
    </th>
  )
}
