import { useSyncExternalStore } from 'react'
import { runScreener, scanBounce } from '../api/client'
import { pushToast } from './toast'
import type { BounceMatch, ScreenerFilter, ScreenerRow } from '../types'

// Background store for the Bounce screening funnel — the mirror of
// lib/funnelStore (Force Strike). Kept at module scope so a scan keeps running
// when the user leaves the Strategies page; the component only subscribes.
// State mirrors to sessionStorage so it survives a reload; a toast fires on
// completion so the user hears about it even from another page.
//
// Stage 3 is the ordinary bounce scan: it returns completed reversal +
// confirmation bounces whose confirmation is within the last 4 bars — i.e.
// the actionable chances — so no separate "setups" endpoint is needed. The
// funnel is LONG-only (a support bounce in an uptrend); short bounces stay in
// the manual scanner's Long/Short candidate buttons.

export type BounceFunnelStage = 'idle' | 'base' | 'context' | 'scan' | 'done'
export type BounceFunnelTf = 'DAY' | 'WEEK'

export interface BounceFunnelState {
  ctxKey: string
  strategyId: string
  timeframe: BounceFunnelTf
  /** Optional extra pipeline step: refine the context to high-quality names. */
  highQuality: boolean
  stage: BounceFunnelStage
  baseCount: number | null
  ctxCount: number | null
  /** Candidate count AFTER the High Quality step (null when the toggle is off). */
  hqCount: number | null
  candidates: ScreenerRow[]
  codes: string[]
  matches: BounceMatch[]
  offset: number
  /** True once the screener has no more pages beyond the codes we've loaded —
   *  moomoo caps a screen at 200 rows/call, so a big context is paged in. */
  exhausted: boolean
  /** Auto-scan is looping the batch scan on its own until the context is fully
   *  scanned (or stopped / an error halts it). */
  auto: boolean
  error: string | null
}

export interface BounceRunParams {
  ctxKey: string
  strategyId: string
  timeframe: BounceFunnelTf
  ctxLabel: string
  baseFilters: ScreenerFilter[]
  ctxFilters: ScreenerFilter[]
  /** When true, append hqFilters as an extra screening step after the context. */
  highQuality: boolean
  hqFilters: ScreenerFilter[]
  /** Keep only bounces off this EMA (e.g. 'EMA50'); undefined = any EMA. */
  onlyEma?: string
}

const KEY = 'bounce.funnel.v3' // v3: High Quality is a toggle (extra step), Weekly default
const SCAN_PAGE = 30

const INITIAL: BounceFunnelState = {
  ctxKey: 'all',
  strategyId: 'bounce',
  timeframe: 'WEEK',
  highQuality: true,
  stage: 'idle',
  baseCount: null,
  ctxCount: null,
  hqCount: null,
  candidates: [],
  codes: [],
  matches: [],
  offset: 0,
  exhausted: false,
  auto: false,
  error: null,
}

function load(): BounceFunnelState {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return INITIAL
    const s = { ...INITIAL, ...(JSON.parse(raw) as Partial<BounceFunnelState>) }
    // A scan can't survive a reload (the fetch is gone) — settle a busy stage.
    if (s.stage === 'base' || s.stage === 'context' || s.stage === 'scan') {
      s.stage = s.matches.length > 0 ? 'done' : 'idle'
    }
    s.auto = false // an auto-scan loop can't survive a reload
    return s
  } catch {
    return INITIAL
  }
}

let state: BounceFunnelState = load()
const listeners = new Set<() => void>()
let runToken = 0 // a newer run/scan invalidates an older one's late writes

function set(patch: Partial<BounceFunnelState>) {
  state = { ...state, ...patch }
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // best-effort persistence
  }
  for (const l of listeners) l()
}

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const getSnapshot = () => state

export function useBounceFunnel(): BounceFunnelState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Persist a config change (context / timeframe / High Quality) while idle. */
export function setBounceFunnelConfig(patch: {
  ctxKey?: string
  timeframe?: BounceFunnelTf
  highQuality?: boolean
}) {
  set(patch)
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

// LONG support bounces only — the funnel's whole premise is an uptrend
// pulling back into an EMA. A match must also be at the chosen EMA.
const keep = (found: BounceMatch[], onlyEma?: string) =>
  found.filter((m) => m.direction === 'LONG' && (!onlyEma || m.ema === onlyEma))

// Remember the last run's context so "scan more" keeps the same filter — and
// the combined filters so it can page the screener past the 200-row cap.
let last: {
  strategyId: string
  onlyEma?: string
  timeframe: BounceFunnelTf
  ctxLabel: string
  filters: ScreenerFilter[]
} = { strategyId: 'bounce', timeframe: 'DAY', ctxLabel: '', filters: [] }

export async function runBounceFunnel(p: BounceRunParams) {
  const token = ++runToken
  // The filters that actually select the codes we scan (and page): base +
  // context, plus the High Quality step when the toggle is on.
  const scanFilters = [
    ...p.baseFilters,
    ...p.ctxFilters,
    ...(p.highQuality ? p.hqFilters : []),
  ]
  last = {
    strategyId: p.strategyId,
    onlyEma: p.onlyEma,
    timeframe: p.timeframe,
    ctxLabel: p.ctxLabel,
    filters: scanFilters,
  }
  set({
    ctxKey: p.ctxKey,
    strategyId: p.strategyId,
    timeframe: p.timeframe,
    highQuality: p.highQuality,
    stage: 'base',
    error: null,
    matches: [],
    offset: 0,
    baseCount: null,
    ctxCount: null,
    hqCount: null,
    candidates: [],
    codes: [],
    exhausted: false,
    auto: false, // a fresh run cancels any running auto-scan loop
  })
  try {
    const base = await runScreener({ market: 'US', filters: p.baseFilters, num: 1 })
    if (token !== runToken) return
    set({ baseCount: base.all_count, stage: 'context' })

    // Context count is its own call so the step shows the pre-HQ number even
    // when High Quality is on (which then narrows it further, next).
    const ctx = await runScreener({
      market: 'US',
      filters: [...p.baseFilters, ...p.ctxFilters],
      num: p.highQuality ? 1 : 200,
    })
    if (token !== runToken) return
    set({ ctxCount: ctx.all_count })

    // The code set (and its count) come from the full scanFilters — after the
    // High Quality step when on, else straight from the context.
    let both = ctx
    if (p.highQuality) {
      both = await runScreener({ market: 'US', filters: scanFilters, num: 200 })
      if (token !== runToken) return
      set({ hqCount: both.all_count })
    }
    const cs = both.rows.map((r) => r.code)
    set({
      candidates: both.rows,
      codes: cs,
      exhausted: both.last_page,
      stage: 'scan',
    })

    const found = await scanBounce(cs.slice(0, SCAN_PAGE), p.timeframe, p.strategyId)
    if (token !== runToken) return
    const kept = keep(found, p.onlyEma)
    set({ matches: kept, offset: Math.min(SCAN_PAGE, cs.length), stage: 'done' })
    pushToast(
      `Bounce funnel · ${p.ctxLabel}: ${kept.length} recent bounce${kept.length === 1 ? '' : 's'}`,
      { tone: 'success', href: '#/strategies' },
    )
  } catch (e) {
    if (token !== runToken) return
    set({ stage: 'idle', error: msg(e) })
    pushToast(`Bounce funnel failed — ${msg(e)}`, { tone: 'error' })
  }
}

export async function scanMoreBounceFunnel() {
  const { offset } = state
  // Fully done: every loaded code scanned AND the screener has no more pages.
  if (offset >= state.codes.length && state.exhausted) return
  const token = ++runToken
  let codes = state.codes
  try {
    // Ran out of loaded codes but the context has more matches than the 200-row
    // screener cap returned — pull the next screener page and append it.
    if (offset >= codes.length) {
      set({ stage: 'context', error: null })
      const more = await runScreener({
        market: 'US',
        filters: last.filters,
        num: 200,
        begin: codes.length,
      })
      if (token !== runToken) return
      codes = [...codes, ...more.rows.map((r) => r.code)]
      set({
        codes,
        candidates: [...state.candidates, ...more.rows],
        exhausted: more.last_page || more.rows.length === 0,
      })
      if (offset >= codes.length) {
        set({ stage: 'done' }) // screener returned nothing new
        return
      }
    }

    set({ stage: 'scan', error: null })
    const found = await scanBounce(
      codes.slice(offset, offset + SCAN_PAGE),
      last.timeframe,
      last.strategyId,
    )
    if (token !== runToken) return
    const kept = keep(found, last.onlyEma)
    const nextOffset = Math.min(offset + SCAN_PAGE, codes.length)
    const total = state.matches.length + kept.length
    set({ matches: [...state.matches, ...kept], offset: nextOffset, stage: 'done' })
    const totalToScan = (state.highQuality ? state.hqCount : state.ctxCount) ?? codes.length
    const done = nextOffset >= codes.length && state.exhausted
    // While auto-scanning, only announce the final result — not every batch.
    if (done || !state.auto) {
      pushToast(
        done
          ? `Bounce funnel · ${last.ctxLabel}: scan complete — ${total} bounce${total === 1 ? '' : 's'}`
          : `Bounce funnel · ${last.ctxLabel}: scanned ${nextOffset}/${totalToScan} — ${total} so far`,
        { tone: 'success', href: '#/strategies' },
      )
    }
  } catch (e) {
    if (token !== runToken) return
    set({ stage: 'done', error: msg(e) })
    pushToast(`Bounce funnel failed — ${msg(e)}`, { tone: 'error' })
  }
}

const fullyScanned = () => state.offset >= state.codes.length && state.exhausted

/** Auto-scan: keep running the next batch on its own until the whole context is
 *  scanned, the user stops, or an error halts it (e.g. the moomoo history quota
 *  runs out — the loop stops instead of hammering a failing fetch). Idempotent:
 *  a second call while already looping is a no-op. */
export async function startAutoScanBounceFunnel() {
  if (state.auto || fullyScanned()) return
  set({ auto: true })
  try {
    while (state.auto && !fullyScanned()) {
      await scanMoreBounceFunnel()
      if (state.error) break
      // Yield so a paint lands and a Stop click is honoured between batches.
      await new Promise((r) => setTimeout(r, 80))
    }
  } finally {
    if (state.auto) set({ auto: false })
  }
}

export function stopAutoScanBounceFunnel() {
  if (state.auto) set({ auto: false })
}
