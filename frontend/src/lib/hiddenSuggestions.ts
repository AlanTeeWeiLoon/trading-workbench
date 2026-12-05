import { useEffect, useState } from 'react'
import type { SetupSuggestion } from '../types'

/* Suggested setups hidden for the rest of today — shared by the Signals page
 * and the Dashboard's Live Setups card, so hiding one in either place hides it
 * in both. localStorage (not session) so a reload or a new tab keeps them
 * hidden; it resets itself the next day. Wrapped in try/catch — storage can be
 * blocked, and then nothing is hidden. */

const KEY = 'signals.suggested.hidden'
const EVENT = 'signals-hidden-change'
const todayKey = () => new Date().toISOString().slice(0, 10)

/** One suggestion = one ticker's signal bar in one direction. */
export const suggestionKey = (g: SetupSuggestion) => `${g.code}|${g.signal_date}|${g.direction}`

function read(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { date: string; keys: string[] } | null
    return new Set(v && v.date === todayKey() ? v.keys : [])
  } catch {
    return new Set()
  }
}

export function useHiddenToday(): [Set<string>, (k: string) => void, () => void] {
  const [hidden, setHidden] = useState<Set<string>>(read)
  // Another component on the page (or another tab) changed it.
  useEffect(() => {
    const sync = () => setHidden(read())
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const save = (next: Set<string>) => {
    setHidden(next)
    try {
      localStorage.setItem(KEY, JSON.stringify({ date: todayKey(), keys: [...next] }))
    } catch {
      /* storage blocked: hide for this view only */
    }
    window.dispatchEvent(new Event(EVENT))
  }
  return [hidden, (k) => save(new Set([...hidden, k])), () => save(new Set())]
}
