import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocalState } from '../../hooks/usePersistentState'

/* Shared pagination for the app's long lists and tables, so a page never turns
 * into an endless scroll: 10 rows by default, up to 30, the choice remembered
 * per table.
 *
 *   const pg = usePager(rows, 'qmi', `${filter}`)   // 3rd arg: reset to page 1 when it changes
 *   pg.rows.map(...)                                 // just this page
 *   <div ref={pg.top}> ... </div>                    // optional: paging scrolls back to it
 *   <Pager p={pg} />
 */

export const PAGE_SIZES = [10, 20, 30]

export interface PagerState<T> {
  rows: T[]
  total: number
  start: number
  size: number
  page: number
  count: number
  setSize: (n: number) => void
  go: (page: number) => void
  top: React.RefObject<HTMLDivElement | null>
}

export function usePager<T>(items: T[], key: string, resetKey: unknown = null): PagerState<T> {
  const [stored, setSize] = useLocalState<number>(`pager.${key}`, PAGE_SIZES[0])
  const size = PAGE_SIZES.includes(stored) ? stored : PAGE_SIZES[0]
  const [page, setPage] = useState(0)
  const top = useRef<HTMLDivElement | null>(null)

  // a filter / sort / size change starts again at page 1 — never stranded on
  // a page past the end
  useEffect(() => setPage(0), [resetKey, size])

  const count = Math.max(1, Math.ceil(items.length / size))
  const cur = Math.min(page, count - 1)
  const start = cur * size
  const rows = useMemo(() => items.slice(start, start + size), [items, start, size])

  const go = (p: number) => {
    setPage(p)
    // the pager sits under the list: bring the list's top back into view
    // (below the sticky app header) rather than leaving you at its foot
    requestAnimationFrame(() => {
      const el = top.current
      if (!el) return
      const header = (document.querySelector('[data-app-header]') as HTMLElement | null)?.offsetHeight ?? 0
      const y = el.getBoundingClientRect().top
      if (y < header) window.scrollBy({ top: y - header - 8 })
    })
  }

  return { rows, total: items.length, start, size, page: cur, count, setSize, go, top }
}

export function Pager<T>({ p, className = '' }: { p: PagerState<T>; className?: string }) {
  if (p.total <= PAGE_SIZES[0]) return null // fits on one page at the smallest size
  const btn =
    'rounded-lg border border-hairline px-2 py-1 text-ink-2 transition enabled:hover:border-edge enabled:hover:text-ink disabled:opacity-40'
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs ${className}`}>
      <span className="text-ink-muted">
        Showing{' '}
        <span className="tabular-nums text-ink-2">
          {p.start + 1}–{Math.min(p.start + p.size, p.total)}
        </span>{' '}
        of <span className="tabular-nums">{p.total}</span>
      </span>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-ink-muted">
          Rows
          <select
            value={p.size}
            onChange={(e) => p.setSize(Number(e.target.value))}
            className="rounded-lg border border-hairline bg-page px-1.5 py-1 text-ink-2 focus:border-edge focus:outline-none"
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-1">
          <button type="button" disabled={p.page <= 0} onClick={() => p.go(p.page - 1)} className={btn} aria-label="Previous page">
            ‹ Prev
          </button>
          <span className="px-1 tabular-nums text-ink-muted">
            {p.page + 1} / {p.count}
          </span>
          <button
            type="button"
            disabled={p.page >= p.count - 1}
            onClick={() => p.go(p.page + 1)}
            className={btn}
            aria-label="Next page"
          >
            Next ›
          </button>
        </div>
      </div>
    </div>
  )
}
