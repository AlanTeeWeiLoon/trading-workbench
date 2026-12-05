import { useSyncExternalStore } from 'react'
import { runScreener, scanSetups } from '../api/client'
import { pushToast } from './toast'
import type { ScreenerFilter, ScreenerRow, SetupState } from '../types'

// Background store for the Force Strike screening funnel. Kept at module scope
// (outside the React tree) so a scan keeps running when the user navigates away
// from the Strategies page — the component only subscribes and renders. State
// mirrors to sessionStorage so it also survives a reload; a toast fires on
// completion so the user is told even from another page.

export type FunnelStage = 'idle' | 'base' | 'context' | 'scan' | 'done'
export type FunnelTf = 'DAY' | 'WEEK'

export interface FunnelState {
  ctxKey: string
  timeframe: FunnelTf
  stage: FunnelStage
  baseCount: number | null
  ctxCount: number | null
  candidates: ScreenerRow[]
  codes: string[]
  setups: SetupState[]
  offset: number
  /** True once the screener has no more pages beyond the codes we've loaded —
   *  moomoo caps a screen at 200 rows/call, so a big context is paged in. */
  exhausted: boolean
  error: string | null
}

export interface RunParams {
  ctxKey: string
  timeframe: FunnelTf
  ctxLabel: string
  baseFilters: ScreenerFilter[]
  ctxFilters: ScreenerFilter[]
  only?: string
}

const KEY = 'fs.funnel.v2'
const SCAN_PAGE = 30

const INITIAL: FunnelState = {
  ctxKey: 't20',
  timeframe: 'DAY',
  stage: 'idle',
  baseCount: null,
  ctxCount: null,
  candidates: [],
  codes: [],
  setups: [],
  offset: 0,
  exhausted: false,
  error: null,
}

function load(): FunnelState {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return INITIAL
    const s = { ...INITIAL, ...(JSON.parse(raw) as Partial<FunnelState>) }
    // A scan can't survive a reload (the fetch is gone) — settle a busy stage.
    if (s.stage === 'base' || s.stage === 'context' || s.stage === 'scan') {
      s.stage = s.setups.length > 0 ? 'done' : 'idle'
    }
    return s
  } catch {
    return INITIAL
  }
}

let state: FunnelState = load()
const listeners = new Set<() => void>()
let runToken = 0 // a newer run/scan invalidates an older one's late writes

function set(patch: Partial<FunnelState>) {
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

export function useFunnel(): FunnelState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Persist a config change (context / timeframe) while idle. */
export function setFunnelConfig(patch: { ctxKey?: string; timeframe?: FunnelTf }) {
  set(patch)
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

// Remember the last run's context so "scan more" keeps the same filter — and
// the combined filters so it can page the screener past the 200-row cap.
let last: { only?: string; timeframe: FunnelTf; ctxLabel: string; filters: ScreenerFilter[] } = {
  timeframe: 'DAY',
  ctxLabel: '',
  filters: [],
}

export async function runFunnel(p: RunParams) {
  const token = ++runToken
  last = {
    only: p.only,
    timeframe: p.timeframe,
    ctxLabel: p.ctxLabel,
    filters: [...p.baseFilters, ...p.ctxFilters],
  }
  set({
    ctxKey: p.ctxKey,
    timeframe: p.timeframe,
    stage: 'base',
    error: null,
    setups: [],
    offset: 0,
    baseCount: null,
    ctxCount: null,
    candidates: [],
    codes: [],
    exhausted: false,
  })
  try {
    const base = await runScreener({ market: 'US', filters: p.baseFilters, num: 1 })
    if (token !== runToken) return
    set({ baseCount: base.all_count, stage: 'context' })

    const both = await runScreener({
      market: 'US',
      filters: last.filters,
      num: 200,
    })
    if (token !== runToken) return
    const cs = both.rows.map((r) => r.code)
    set({
      ctxCount: both.all_count,
      candidates: both.rows,
      codes: cs,
      exhausted: both.last_page,
      stage: 'scan',
    })

    const found = await scanSetups(cs.slice(0, SCAN_PAGE), p.timeframe)
    if (token !== runToken) return
    const kept = p.only ? found.filter((s) => s.contexts.includes(p.only!)) : found
    set({ setups: kept, offset: Math.min(SCAN_PAGE, cs.length), stage: 'done' })
    pushToast(
      `Funnel · ${p.ctxLabel}: ${kept.length} actionable chance${kept.length === 1 ? '' : 's'}`,
      { tone: 'success', href: '#/strategies' },
    )
  } catch (e) {
    if (token !== runToken) return
    set({ stage: 'idle', error: msg(e) })
    pushToast(`Funnel scan failed — ${msg(e)}`, { tone: 'error' })
  }
}

export async function scanMoreFunnel() {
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
    const found = await scanSetups(codes.slice(offset, offset + SCAN_PAGE), last.timeframe)
    if (token !== runToken) return
    const kept = last.only ? found.filter((s) => s.contexts.includes(last.only!)) : found
    const nextOffset = Math.min(offset + SCAN_PAGE, codes.length)
    const total = state.setups.length + kept.length
    set({ setups: [...state.setups, ...kept], offset: nextOffset, stage: 'done' })
    const totalToScan = state.ctxCount ?? codes.length
    const done = nextOffset >= codes.length && state.exhausted
    pushToast(
      done
        ? `Funnel · ${last.ctxLabel}: scan complete — ${total} chance${total === 1 ? '' : 's'}`
        : `Funnel · ${last.ctxLabel}: scanned ${nextOffset}/${totalToScan} — ${total} chance${total === 1 ? '' : 's'} so far`,
      { tone: 'success', href: '#/strategies' },
    )
  } catch (e) {
    if (token !== runToken) return
    set({ stage: 'done', error: msg(e) })
    pushToast(`Funnel scan failed — ${msg(e)}`, { tone: 'error' })
  }
}
