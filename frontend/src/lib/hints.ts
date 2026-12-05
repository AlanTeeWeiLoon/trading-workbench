import { useSyncExternalStore } from 'react'

/** Global "show help text" preference.
 *
 *  The app explains itself a lot — every page carries a subtitle, most panels a
 *  sentence of prose, and several controls a paragraph of rules. That is the
 *  useful while a feature is still being learned and pure noise once it isn't,
 *  so it is one switch (header, top right) rather than a per-panel decision, and
 *  it defaults **off** for a clean, dense UI — flip Help on to reveal the prose.
 *  Off hides the prose only: titles, labels, values, empty states, warnings and
 *  errors always stay, so nothing you need to operate the app can ever be
 *  switched away.
 *
 *  A module-level store, not `useLocalState`, because the toggle lives in the
 *  header and the text it controls lives on every page — they need one shared
 *  value, not a copy each. Persisted to localStorage: it is a durable
 *  preference, not page state. */
const KEY = 'ui.hints'

function load(): boolean {
  try {
    const raw = localStorage.getItem(KEY)
    return raw == null ? false : (JSON.parse(raw) as boolean)
  } catch {
    return false // storage disabled — default to the dense (hints-off) view
  }
}

let on = load()
const listeners = new Set<() => void>()

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const getSnapshot = () => on

export function setHints(next: boolean) {
  on = next
  try {
    localStorage.setItem(KEY, JSON.stringify(on))
  } catch {
    // best-effort — the preference just won't survive a reload
  }
  for (const l of listeners) l()
}

export function toggleHints() {
  setHints(!on)
}

/** True when explanatory text should render. */
export function useHints(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
