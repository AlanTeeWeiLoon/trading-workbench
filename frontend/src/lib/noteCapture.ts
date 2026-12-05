import { useSyncExternalStore } from 'react'
import { routeOf } from '../hooks/useHashRoute'
import type { Note, NoteColor, NoteLevel } from '../types'

// Quick capture — the glue that lets ANY page send something to Notes without
// knowing anything about the composer. `captureNote({...})` opens the composer
// (rendered once at the App root) prefilled; the selection toolbar and the
// "New note" buttons both go through here.

export interface CaptureDraft {
  /** Existing note being edited — absent for a new one. */
  note?: Note
  /** Text highlighted on the page, kept verbatim as the note's quote. */
  quote?: string
  title?: string
  sourceLabel?: string
  sourceHref?: string
  tickers?: string[]
  // Extra prefill for a NEW note (used by "Duplicate" to seed a fresh copy from
  // an existing note's template + content). Ignored while editing (`note` set).
  body?: string
  color?: NoteColor
  level?: NoteLevel
  images?: string[]
  backtestSettings?: string
}

let draft: CaptureDraft | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

/** Human label for the page the capture came from ("Insight", "MU", …). */
const PAGE_LABEL: Record<string, string> = {
  home: 'Dashboard',
  account: 'Account',
  alerts: 'Alerts',
  watchlist: 'Watchlist',
  signals: 'Signals',
  screener: 'Screener',
  strategies: 'Strategies',
  backtest: 'Backtest',
  insight: 'Insight',
  news: 'News',
  notes: 'Notes',
}

/** The app sections a note can be filed under — the options in the composer's
 *  "From" module dropdown, and the canonical hrefs the source link points at.
 *  Kept in nav order (mirrors PageView in useHashRoute). */
export const NOTE_MODULES: { label: string; href: string }[] = [
  { label: 'DASHBOARD', href: '#/' },
  { label: 'ACCOUNT', href: '#/account' },
  { label: 'ALERTS', href: '#/alerts' },
  { label: 'WATCHLIST', href: '#/watchlist' },
  { label: 'SIGNALS', href: '#/signals' },
  { label: 'SCREENER', href: '#/screener' },
  { label: 'EARNINGS', href: '#/earnings' },
  { label: 'STRATEGIES', href: '#/strategies' },
  { label: 'BACKTEST', href: '#/backtest' },
  { label: 'INSIGHT', href: '#/insight' },
  { label: 'LEARN', href: '#/learn' },
  { label: 'NEWS', href: '#/news' },
  { label: 'NOTES', href: '#/notes' },
  { label: 'MAIL DIGEST', href: '#/mail' },
]

export function currentSource(): { label: string; href: string } {
  const hash = window.location.hash || '#/'
  const r = routeOf(hash)
  return {
    label: r.view === 'stock' ? `Stock · ${r.code.replace(/^US\./, '')}` : PAGE_LABEL[r.view] ?? 'App',
    href: hash,
  }
}

/** Open the composer. Source defaults to the page the user is on. */
export function captureNote(d: CaptureDraft = {}) {
  const src = currentSource()
  draft = {
    ...d,
    sourceLabel: d.sourceLabel ?? d.note?.source_label ?? src.label,
    sourceHref: d.sourceHref ?? d.note?.source_href ?? src.href,
  }
  emit()
}

/** Open the composer as a NEW note pre-filled from an existing note — its
 *  template (colour, level, source, tickers) AND its content (title, body,
 *  quote, images, backtest block). Saving creates a separate copy; the original
 *  is untouched. The title gets a "(Copy)" suffix so the two are easy to tell
 *  apart in the list. */
export function duplicateNote(note: Note) {
  captureNote({
    // No `note` → the composer opens in "new note" mode, so Save creates a copy.
    title: note.title ? `${note.title} (Copy)` : undefined,
    body: note.body,
    quote: note.quote ?? undefined,
    tickers: note.tickers,
    color: note.color,
    level: note.level,
    images: note.images,
    backtestSettings: note.backtest_settings ?? undefined,
    sourceLabel: note.source_label ?? undefined,
    sourceHref: note.source_href ?? undefined,
  })
}

export function closeCapture() {
  draft = null
  emit()
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const getSnapshot = () => draft

export function useCapture(): CaptureDraft | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

// ---- notes changed → let open lists refresh ----

const changeListeners = new Set<() => void>()
let version = 0

/** Bump after a save/delete so the Notes page reloads without prop-drilling. */
export function notesChanged() {
  version++
  for (const l of changeListeners) l()
}

export function useNotesVersion(): number {
  return useSyncExternalStore(
    (cb) => {
      changeListeners.add(cb)
      return () => changeListeners.delete(cb)
    },
    () => version,
    () => version,
  )
}
