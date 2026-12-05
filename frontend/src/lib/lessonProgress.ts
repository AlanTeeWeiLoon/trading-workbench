import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import type { LessonContent } from '../types'
import { syncLearnProgress } from '../api/client'
import { onBackendChange } from './pwa'

// Per-lesson reading progress, kept in localStorage first (so reading offline
// counts) and synced to the server whenever it's reachable (startProgressSync),
// so the phone and the PC share one record. Progress is DERIVED so it can't be gamed by fast-scrolling:
// it is the smaller of how far you scrolled and how long you actually spent
// reading, so reaching 100% needs BOTH scrolling to the end AND spending roughly
// the lesson's estimated reading time with the tab focused and active.

export type LessonProgress = {
  pct: number // 0..100 — min(scroll-depth, time-spent), monotonic
  done: boolean // pct >= DONE_AT
  seconds: number // active reading seconds accumulated (tab visible + recent activity)
  maxScroll: number // 0..1 furthest scroll depth reached through the article
  updated: number // epoch ms of the last update
}

const LS_KEY = 'learn.progress.v1'
const DONE_AT = 90 // pct at/above which a lesson counts as completed
const IDLE_MS = 20_000 // no scroll/move/key for this long ⇒ not actively reading
const CHARS_PER_SEC = 12 // rough read speed (mixed EN/中文) — sets the time gate
const MIN_EST_SEC = 45
const MAX_EST_SEC = 900

// keyed by lesson id, or 'pattern:<key>' / 'bounce:<key>' / 'indicator:<key>' / 'term:<key>'
type Store = Record<string, LessonProgress>

function read(): Store {
  try {
    const raw = localStorage.getItem(LS_KEY)
    return raw ? (JSON.parse(raw) as Store) : {}
  } catch {
    return {}
  }
}

let cache: Store = read()
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

function persist() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(cache))
  } catch {
    // private mode / quota — progress just won't persist this session
  }
}

/** Merge a lesson's progress, keeping every field monotonic (never regresses). */
export function bumpProgress(id: number | string, next: Partial<LessonProgress>): LessonProgress {
  const prev = cache[id] ?? { pct: 0, done: false, seconds: 0, maxScroll: 0, updated: 0 }
  const merged: LessonProgress = {
    seconds: Math.max(prev.seconds, next.seconds ?? prev.seconds),
    maxScroll: Math.max(prev.maxScroll, next.maxScroll ?? prev.maxScroll),
    pct: Math.max(prev.pct, next.pct ?? prev.pct),
    done: false,
    updated: Date.now(),
  }
  merged.done = merged.pct >= DONE_AT
  // Only write + notify when something actually changed, to avoid churn.
  if (
    merged.pct !== prev.pct ||
    merged.seconds !== prev.seconds ||
    merged.maxScroll !== prev.maxScroll
  ) {
    cache = { ...cache, [id]: merged }
    persist()
    emit()
    dirty = true
    scheduleSync(SYNC_DEBOUNCE_MS)
  }
  return merged
}

/* ---- Sync between devices ----
 * Every field only grows, so the merge is "larger value wins" on both ends:
 * the server merges what we send and returns its full map; we merge that back.
 * One POST is both upload and download. It runs in the background and never
 * surfaces an error: offline / PC asleep just means "try again later". */
const SYNC_DEBOUNCE_MS = 15_000
let dirty = true // unsynced local changes (true at start: push what we have)
let syncing = false
let syncTimer = 0

/** Fold a remote map into the local one, field-wise max. */
function mergeRemote(remote: Store) {
  let changed = false
  const next: Store = { ...cache }
  for (const [id, r] of Object.entries(remote ?? {})) {
    if (!r || typeof r !== 'object') continue
    const prev = next[id] ?? { pct: 0, done: false, seconds: 0, maxScroll: 0, updated: 0 }
    const m: LessonProgress = {
      pct: Math.max(prev.pct, Number(r.pct) || 0),
      seconds: Math.max(prev.seconds, Number(r.seconds) || 0),
      maxScroll: Math.max(prev.maxScroll, Number(r.maxScroll) || 0),
      updated: Math.max(prev.updated, Number(r.updated) || 0),
      done: false,
    }
    m.done = m.pct >= DONE_AT
    if (m.pct !== prev.pct || m.seconds !== prev.seconds || m.maxScroll !== prev.maxScroll) {
      next[id] = m
      changed = true
    }
  }
  if (changed) {
    cache = next
    persist()
    emit()
  }
}

/** Push local progress and pull the merged copy back. Safe to call any time. */
export async function syncProgressNow(): Promise<void> {
  if (syncing) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  syncing = true
  const sentDirty = dirty
  dirty = false
  try {
    const res = await syncLearnProgress<Store>(cache)
    mergeRemote(res.entries)
  } catch {
    if (sentDirty) dirty = true // retried on the next trigger
  } finally {
    syncing = false
  }
}

function scheduleSync(ms: number) {
  if (typeof window === 'undefined') return
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = window.setTimeout(() => {
    syncTimer = 0
    void syncProgressNow()
  }, ms)
}

let started = false
/** Start background sync once (App mounts it): at launch, when the server comes
 *  back, when the app returns to the foreground, and when it's put away with
 *  unsynced reading. */
export function startProgressSync(): () => void {
  if (started || typeof window === 'undefined') return () => {}
  started = true
  scheduleSync(2_000)
  const offBackend = onBackendChange((up) => up && scheduleSync(500))
  const onVis = () => {
    if (document.visibilityState === 'visible') scheduleSync(1_000)
    else if (dirty) void syncProgressNow()
  }
  const onOnline = () => scheduleSync(1_000)
  document.addEventListener('visibilitychange', onVis)
  window.addEventListener('online', onOnline)
  return () => {
    started = false
    offBackend()
    document.removeEventListener('visibilitychange', onVis)
    window.removeEventListener('online', onOnline)
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  const onStorage = (e: StorageEvent) => {
    if (e.key === LS_KEY) {
      cache = read()
      cb()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

/** Live map of all lesson progress — cards subscribe so they update as you read. */
export function useLessonProgressMap(): Store {
  return useSyncExternalStore(subscribe, () => cache, () => cache)
}

/** Estimated active-reading seconds for a lesson, from its content volume. This
 *  is the time half of the anti-cheat gate — approximate is fine. */
export function estimateReadSeconds(c: LessonContent): number {
  let chars = (c.tldr ?? '').length
  for (const k of c.key_points) chars += (k.title?.length ?? 0) + (k.detail?.length ?? 0)
  for (const f of c.frameworks) {
    chars += f.title?.length ?? 0
    for (const s of f.steps) chars += (s.label?.length ?? 0) + (s.detail?.length ?? 0)
  }
  for (const p of c.principles) chars += (p.rule?.length ?? 0) + (p.why?.length ?? 0)
  for (const t of c.takeaways) chars += t.length
  for (const q of c.quotes) chars += q.length
  for (const g of c.glossary) chars += (g.term?.length ?? 0) + (g.definition?.length ?? 0)
  for (const s of c.stock_ideas) chars += (s.thesis?.length ?? 0)
  for (const f of c.formulas ?? []) chars += f.name.length + f.formula.length + (f.example?.length ?? 0) + (f.note?.length ?? 0)
  for (const t of c.tables ?? []) chars += t.rows.flat().join(' ').length
  for (const q of c.quiz ?? []) chars += q.question.length + q.options.join(' ').length
  const visuals = c.charts.length + c.diagrams.length + (c.quiz?.length ?? 0) // a quiz question takes a moment
  const secs = chars / CHARS_PER_SEC + visuals * 15
  return Math.min(MAX_EST_SEC, Math.max(MIN_EST_SEC, Math.round(secs)))
}

/** Estimated reading seconds from a page's rendered text (patterns, indicators,
 *  terms — content that isn't a LessonContent). */
export function estimateTextSeconds(text: string): number {
  const secs = text.replace(/\s+/g, ' ').length / CHARS_PER_SEC
  return Math.min(MAX_EST_SEC, Math.max(MIN_EST_SEC, Math.round(secs)))
}

/** Track reading of one lesson: accumulates active time + furthest scroll depth,
 *  writes gated progress to the store, and returns the live progress for display.
 *  Anti-cheat: pct = min(scrollDepth, activeTime/estSeconds) so neither a fast
 *  scroll (time too low) nor idling on the page (no scroll / no activity) reaches
 *  100%. */
export function useReadingTracker(
  id: number | string,
  articleRef: RefObject<HTMLElement | null>,
  /** null = measure it from the article's text once it has rendered */
  estSeconds: number | null,
): LessonProgress {
  const seed = cache[id] ?? { pct: 0, done: false, seconds: 0, maxScroll: 0, updated: 0 }
  const [live, setLive] = useState<LessonProgress>(seed)
  const secondsRef = useRef(seed.seconds)
  const maxScrollRef = useRef(seed.maxScroll)
  const lastActivity = useRef(Date.now())

  useEffect(() => {
    const measureScroll = () => {
      const el = articleRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const top = window.scrollY + rect.top
      const viewedBottom = window.scrollY + window.innerHeight
      const depth = rect.height > 0 ? (viewedBottom - top) / rect.height : 0
      maxScrollRef.current = Math.min(1, Math.max(maxScrollRef.current, depth))
    }
    const activity = () => {
      lastActivity.current = Date.now()
      measureScroll()
    }
    measureScroll()
    const events: (keyof WindowEventMap)[] = ['scroll', 'mousemove', 'keydown', 'wheel', 'touchstart']
    for (const e of events) window.addEventListener(e, activity, { passive: true })

    let est = estSeconds
    const tick = window.setInterval(() => {
      if (est == null) {
        const text = articleRef.current?.innerText ?? ''
        if (text.length < 200) return // still loading — nothing to read yet
        est = estimateTextSeconds(text)
      }
      const active =
        document.visibilityState === 'visible' && Date.now() - lastActivity.current < IDLE_MS
      if (active) secondsRef.current += 1
      measureScroll()
      const timePct = Math.min(1, secondsRef.current / est)
      const pct = Math.round(Math.min(maxScrollRef.current, timePct) * 100)
      const merged = bumpProgress(id, {
        pct,
        seconds: secondsRef.current,
        maxScroll: maxScrollRef.current,
      })
      setLive(merged)
    }, 1000)

    return () => {
      window.clearInterval(tick)
      for (const e of events) window.removeEventListener(e, activity)
      // Flush the latest on the way out.
      bumpProgress(id, { seconds: secondsRef.current, maxScroll: maxScrollRef.current })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, estSeconds])

  return live
}
