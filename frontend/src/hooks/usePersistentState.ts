import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'

/** `useState` that survives navigation (page unmount) by mirroring to
 *  `sessionStorage` under `key`. sessionStorage — not localStorage — is
 *  deliberate: funnel/backtest results should persist while the tab is open but
 *  reset on a fresh session (they go stale as the market moves). Mirrors the
 *  StrategiesPage `strategies.openId` pattern. Parse/quota errors fall back to
 *  the initial value and never throw. */
export function usePersistentState<T>(
  key: string,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(key)
      return raw != null ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  })

  // Keep the latest value in a ref so the write effect stays keyed only on the
  // value (a changing `key` is not expected, but this keeps it correct).
  const keyRef = useRef(key)
  keyRef.current = key

  useEffect(() => {
    try {
      sessionStorage.setItem(keyRef.current, JSON.stringify(value))
    } catch {
      // storage full / disabled — persistence is best-effort, keep running.
    }
  }, [value])

  return [value, setValue]
}

/** Same as {@link usePersistentState} but backed by `localStorage`, for durable
 *  UI *preferences* (sidebar pinned, panel width) that should survive closing
 *  the browser — unlike page state, which goes stale and belongs in the
 *  session.
 *
 *  Every hook on the same key stays in step: a write is broadcast to the other
 *  instances (this tab via an event, other tabs via `storage`), so changing a
 *  setting on the Preferences page updates the sidebar / chart / drawer that
 *  reads it live, without a reload. */
const LOCAL_EVENT = 'local-state'

export function useLocalState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw != null ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  })

  const keyRef = useRef(key)
  keyRef.current = key
  const last = useRef<string | null>(null)

  useEffect(() => {
    let raw: string
    try {
      raw = JSON.stringify(value)
    } catch {
      return
    }
    if (raw === last.current) return
    last.current = raw
    try {
      if (localStorage.getItem(keyRef.current) !== raw) {
        localStorage.setItem(keyRef.current, raw)
        window.dispatchEvent(new CustomEvent(LOCAL_EVENT, { detail: { key: keyRef.current, raw } }))
      }
    } catch {
      // storage full / disabled — persistence is best-effort, keep running.
    }
  }, [value])

  useEffect(() => {
    const apply = (k: string | null, raw: string | null) => {
      if (k !== keyRef.current || raw == null || raw === last.current) return
      try {
        last.current = raw
        setValue(JSON.parse(raw) as T)
      } catch {
        /* bad JSON from elsewhere — ignore */
      }
    }
    const onLocal = (e: Event) => {
      const d = (e as CustomEvent<{ key: string; raw: string }>).detail
      apply(d?.key ?? null, d?.raw ?? null)
    }
    const onStorage = (e: StorageEvent) => apply(e.key, e.newValue)
    window.addEventListener(LOCAL_EVENT, onLocal)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(LOCAL_EVENT, onLocal)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  return [value, setValue]
}
