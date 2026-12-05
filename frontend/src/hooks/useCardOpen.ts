import { useLocalState } from './usePersistentState'

/** Per-card expand/collapse that remembers the user's choice **forever**, not
 *  just for the session — backed by `localStorage`, keyed per item.
 *
 *  Until the user ever touches a given card, it falls back to `defaultOpen`
 *  (the caller's "latest & unread" rule — e.g. `i === 0`). The first time the
 *  user opens or closes it, that choice is written and wins over the default
 *  on every future visit, including after a browser restart — so collapsing
 *  an old item keeps it collapsed, and a newer item arriving still opens by
 *  default until the user says otherwise. */
export function useCardOpen(
  key: string,
  defaultOpen: boolean,
): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [stored, setStored] = useLocalState<boolean | null>(key, null)
  const open = stored ?? defaultOpen
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setStored((prev) => {
      const cur = prev ?? defaultOpen
      return typeof next === 'function' ? (next as (p: boolean) => boolean)(cur) : next
    })
  }
  return [open, setOpen]
}
