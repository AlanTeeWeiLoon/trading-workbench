import { useSyncExternalStore } from 'react'
import { getSetting, putSetting } from '../api/client'
import { pushToast } from './toast'

// The candlestick patterns enabled for the backtest's "exit on bearish pattern"
// rule, plus a library of NAMED presets (e.g. "Top 5 Bearish", "Favorites").
// Both persist on the BACKEND (keys `candle_exit_patterns` / `candle_exit_presets`)
// so they're editable from BOTH the Backtest page and the Learn page and survive
// a localStorage wipe / another device. The ACTIVE set (an empty list = "all
// opposing patterns") is what the backtest sends; a preset is just a saved list
// you can load into it or overwrite from it.

export interface ExitPreset {
  name: string
  patterns: string[]
}

const KEY = 'candle_exit_patterns'
const PRESETS_KEY = 'candle_exit_presets'

let patterns: string[] = []
let presets: ExitPreset[] = []
let loaded = false
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

let loadPromise: Promise<void> | null = null
function ensureLoaded() {
  if (loaded || loadPromise) return
  loadPromise = Promise.all([
    getSetting<string[]>(KEY).then((r) => {
      patterns = Array.isArray(r.value) ? r.value : []
    }),
    getSetting<ExitPreset[]>(PRESETS_KEY).then((r) => {
      presets = Array.isArray(r.value) ? r.value : []
    }),
  ])
    .then(() => undefined)
    .catch(() => {
      // A read failure just leaves defaults; the next save persists.
    })
    .finally(() => {
      loaded = true
      loadPromise = null
      emit()
    })
}

/** Replace the active set (optimistic — updates instantly, then persists). */
export function setCandleExitSet(next: string[]) {
  const prev = patterns
  patterns = next
  loaded = true
  emit()
  putSetting(KEY, next).catch(() => {
    patterns = prev // roll back on a failed write so the UI reflects the truth
    emit()
    pushToast('Could not save the exit-pattern list — try again', { tone: 'error' })
  })
}

function persistPresets(next: ExitPreset[]) {
  const prev = presets
  presets = next
  loaded = true
  emit()
  putSetting(PRESETS_KEY, next).catch(() => {
    presets = prev
    emit()
    pushToast('Could not save the preset — try again', { tone: 'error' })
  })
}

/** Save the CURRENT active set under a name (replaces one with the same name). */
export function saveCandleExitPreset(name: string) {
  const trimmed = name.trim()
  if (!trimmed) return
  const next = [
    ...presets.filter((p) => p.name.toLowerCase() !== trimmed.toLowerCase()),
    { name: trimmed, patterns: [...patterns] },
  ].sort((a, b) => a.name.localeCompare(b.name))
  persistPresets(next)
}

export function deleteCandleExitPreset(name: string) {
  persistPresets(presets.filter((p) => p.name !== name))
}

/** Load a preset into the active set (what the backtest will use). */
export function applyCandleExitPreset(name: string) {
  const p = presets.find((x) => x.name === name)
  if (p) setCandleExitSet([...p.patterns])
}

const subscribe = (cb: () => void) => {
  ensureLoaded()
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function useCandleExitSet(): {
  patterns: string[]
  presets: ExitPreset[]
  loaded: boolean
} {
  const p = useSyncExternalStore(subscribe, () => patterns, () => patterns)
  const pr = useSyncExternalStore(subscribe, () => presets, () => presets)
  const l = useSyncExternalStore(subscribe, () => loaded, () => loaded)
  return { patterns: p, presets: pr, loaded: l }
}
