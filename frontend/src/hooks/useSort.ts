import { useMemo, useState } from 'react'

export type SortDir = 'asc' | 'desc'

export interface Sort<T> {
  key: keyof T | null
  dir: SortDir
  toggle: (k: keyof T) => void
}

/** Client-side column sorting. `initialKey = null` keeps the incoming order
 *  until a header is clicked. Null values always sort last. */
export function useSort<T>(
  rows: T[] | null,
  initialKey: keyof T | null = null,
  initialDir: SortDir = 'desc',
) {
  const [key, setKey] = useState<keyof T | null>(initialKey)
  const [dir, setDir] = useState<SortDir>(initialDir)

  const sorted = useMemo(() => {
    if (!rows || key === null) return rows
    const copy = [...rows]
    copy.sort((a, b) => {
      const av = a[key]
      const bv = b[key]
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv))
      return dir === 'asc' ? cmp : -cmp
    })
    return copy
  }, [rows, key, dir])

  const toggle = (k: keyof T) => {
    if (key === k) {
      setDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setKey(k)
      setDir('desc')
    }
  }

  return { sorted, key, dir, toggle }
}
