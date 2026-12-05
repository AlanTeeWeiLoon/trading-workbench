import { useSyncExternalStore } from 'react'
import { runBacktest } from '../api/client'
import { pushToast } from './toast'
import type { BacktestRequest, BacktestResult } from '../types'

// Background store for the Backtest run. Like the funnel store, the request runs
// at module scope so it keeps going when the user navigates away; the result
// mirrors to sessionStorage (survives reload) and a toast fires on completion.

/** The exact config a result was produced with — snapshotted at run time so
 *  saving and the "already saved?" check use THIS run's settings, not whatever
 *  the live controls happen to say now (e.g. after switching the EMA pill from
 *  50 to 100 without re-running). Values are already in save-payload shape. */
export interface RunConfig {
  strategyId: string
  // The universe as typed, plus the single/multi entry mode — so a revert can
  // restore the exact tickers and input mode, and a ticker edit reads as dirty.
  codesText: string
  mode: 'single' | 'multi'
  timeframe: string
  start: string
  end: string | null
  size: number
  targetR: number
  targetScalePct: number // 100 = full exit, 0 = no target, between = scale-out %
  sizing: 'notional' | 'risk' // position-sizing model
  riskDollars: number // fixed $ risk per trade when sizing = 'risk'
  stopSource: 'strategy' | 'atr' // where the stop comes from
  stopAtrMult: number // ATR multiple for the ATR stop
  stopAtrPeriod: number // ATR period for the ATR stop
  breakeven: boolean
  maxHold: number
  requireContext: boolean
  emas: string | null // "EMA50,EMA100" or null (all)
  bounceFilters: string | null
  includeNear: boolean // bounce only: also count near-EMA pullbacks
  direction: string | null // LONG/SHORT/BOTH, or null for a long-only strategy
  // candle_reversal only
  candlePatterns: string | null // "bullish_pin,morning_star" or null (all)
  candleRequireTrend: boolean // gate patterns by the preceding trend
  // Candlestick EXIT — any strategy. Close on an opposing reversal pattern.
  candleExit: boolean
  candleExitPatterns: string | null // which opposing patterns fire it, or null (all)
  candleExitAfter1r: boolean // only arm once the trade has reached +1R
  trailLabel: string | null
}

export interface BacktestState {
  running: boolean
  result: BacktestResult | null
  config: RunConfig | null // the settings `result` was run with
  error: string | null
}

const KEY = 'bt.result'
const CFG_KEY = 'bt.result.config'

function load(): BacktestState {
  let result: BacktestResult | null = null
  let config: RunConfig | null = null
  try {
    const raw = sessionStorage.getItem(KEY)
    if (raw) result = JSON.parse(raw) as BacktestResult
    const rawCfg = sessionStorage.getItem(CFG_KEY)
    if (rawCfg) config = JSON.parse(rawCfg) as RunConfig
  } catch {
    result = null
    config = null
  }
  // A run can't survive a reload — never restore `running: true`.
  return { running: false, result, config, error: null }
}

let state: BacktestState = load()
const listeners = new Set<() => void>()
let runToken = 0

function set(patch: Partial<BacktestState>) {
  state = { ...state, ...patch }
  if ('result' in patch) {
    try {
      if (state.result) sessionStorage.setItem(KEY, JSON.stringify(state.result))
      else sessionStorage.removeItem(KEY)
    } catch {
      // best-effort
    }
  }
  if ('config' in patch) {
    try {
      if (state.config) sessionStorage.setItem(CFG_KEY, JSON.stringify(state.config))
      else sessionStorage.removeItem(CFG_KEY)
    } catch {
      // best-effort
    }
  }
  for (const l of listeners) l()
}

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const getSnapshot = () => state

export function useBacktest(): BacktestState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function runBacktestJob(
  strategyId: string,
  req: BacktestRequest,
  label: string,
  config: RunConfig,
) {
  const token = ++runToken
  set({ running: true, error: null })
  try {
    const result = await runBacktest(strategyId, req)
    if (token !== runToken) return
    // Pair the result with the exact config it was run with.
    set({ running: false, result, config })
    const s = result.summary
    pushToast(
      s
        ? `Backtest · ${label}: ${s.trades} trade${s.trades === 1 ? '' : 's'}, ${
            s.win_rate != null ? `${(s.win_rate * 100).toFixed(0)}% win` : 'no win rate'
          }`
        : `Backtest · ${label} complete`,
      { tone: 'success', href: '#/backtest' },
    )
    // No Daily-Review task: the result lives only in this tab's sessionStorage,
    // so a task opened later (another tab / device / day) led to an empty page.
    // The measured win rate is recorded server-side on every run anyway.
  } catch (e) {
    if (token !== runToken) return
    set({ running: false, error: msg(e), result: null, config: null })
    pushToast(`Backtest failed — ${msg(e)}`, { tone: 'error' })
  }
}
