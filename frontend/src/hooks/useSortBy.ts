import { useMemo, useState } from 'react'
import type { SortDir } from './useSort'

type Val = number | string | null | undefined

/** Column sorting for rows whose sort values aren't plain fields (nested,
 *  derived, labels). `cols` maps a column id to how to read its value.
 *  `initial = null` keeps the incoming order until a header is clicked; a
 *  third click on the active column returns to it. Nulls always sort last. */
export function useSortBy<T, K extends string>(
  rows: T[],
  cols: Record<K, (r: T) => Val>,
  initial: K | null = null,
  initialDir: SortDir = 'desc',
) {
  const [key, setKey] = useState<K | null>(initial)
  const [dir, setDir] = useState<SortDir>(initialDir)
  const sorted = useMemo(() => {
    if (key == null) return rows
    const get = cols[key]
    return [...rows].sort((a, b) => {
      const av = get(a)
      const bv = get(b)
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      const c = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv))
      return dir === 'asc' ? c : -c
    })
    // cols is a fresh object each render; its readers are stable per column id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, key, dir])
  const toggle = (k: K) => {
    if (key !== k) {
      setKey(k)
      setDir('desc')
    } else if (dir === 'desc') setDir('asc')
    else if (initial == null) setKey(null)
    else setDir('desc')
  }
  const set = (k: K | null, d: SortDir = 'desc') => {
    setKey(k)
    setDir(d)
  }
  return { sorted, key, dir, toggle, set }
}
