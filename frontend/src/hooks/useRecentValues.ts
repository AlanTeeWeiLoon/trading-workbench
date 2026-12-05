import { useLocalState } from './usePersistentState'

const MAX_RECENTS = 10

/** Remembers up to MAX_RECENTS distinct values entered into a given field,
 *  most-recent-first, persisted across sessions (localStorage). Call `record`
 *  at the point a value is actually committed (form submit, note save) — pass
 *  the returned array to `RecentInput` as suggestions. */
export function useRecentValues(
  key: string,
): [string[], (value: string) => void, () => void, (value: string) => void] {
  const [values, setValues] = useLocalState<string[]>(`recent:${key}`, [])
  const record = (raw: string) => {
    const v = raw.trim()
    if (!v) return
    setValues((cur) => [v, ...cur.filter((x) => x !== v)].slice(0, MAX_RECENTS))
  }
  const clear = () => setValues([])
  const remove = (v: string) => setValues((cur) => cur.filter((x) => x !== v))
  return [values, record, clear, remove]
}
