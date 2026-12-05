/* Growth Projector scenarios: what the same money could do in different
 * homes. Fixed list in a fixed colour order (colour follows the scenario, never
 * its rank). Measured kinds (spy / stock / source) take their rate from saved
 * history unless you type your own. */

import type { Rebalance } from '../../lib/growth'
import { MIX_PRESETS, type MixLeg } from './MixEditor'

export type ScenarioKind = 'sp500' | 'spy' | 'mix' | 'holdings' | 'stock' | 'source' | 'bank' | 'cash' | 'custom'

export interface ScenarioState {
  kind: ScenarioKind
  on: boolean
  /** Your own annual rate in % — null = the measured / default one. */
  rate: number | null
  code?: string
  source?: string
  name?: string
  /** Portfolio Mix: tickers with target weights (%), and how often to rebalance. */
  mix?: MixLeg[]
  rebalance?: Rebalance
  /** Follow a source: sessions each call is held, short its bearish calls,
   *  and rate = S&P since 1928 + the source's edge over SPY (vs its raw return). */
  hold?: number
  shorts?: boolean
  edge?: boolean
}

export interface ScenarioMeta {
  kind: ScenarioKind
  label: string
  short: string
  color: string
  /** Default annual % for non-measured kinds. */
  base: number | null
  help: string
  icon: string
}

export const SCENARIOS: ScenarioMeta[] = [
  {
    kind: 'sp500',
    label: 'S&P 500 · Since 1928',
    short: 'S&P Since 1928',
    color: '#3987e5',
    base: null,
    help: "Since 1928: the S&P 500's real yearly total returns from 1928 to 2025 (Damodaran, NYU Stern, dividends reinvested), then SPY's saved months. It covers the Depression, the 1970s and 2000-09, so it is the fairest long-run line. Type your own rate to test a weaker decade.",
    icon: 'M3 17l5-5 4 4 8-8M15 8h5v5',
  },
  {
    kind: 'spy',
    label: 'S&P 500 · Measured (SPY)',
    short: 'SPY Measured',
    color: '#22b8cf',
    base: null,
    help: "Measured: SPY's real annual return over the history saved in this app (dividend-adjusted month-end closes). It is a strong decade, so it may be higher than the long-run figure.",
    icon: 'M4 19V9M9 19V5M14 19v-7M19 19V8',
  },
  {
    kind: 'mix',
    label: 'Portfolio Mix',
    short: 'My Mix',
    color: '#84cc16',
    base: null,
    help: 'Portfolio mix: several tickers with target weights, replayed from their real monthly returns over the months they all have, and rebalanced on your rule. Its rate is that mix measured, not a guess, but picking today’s winners for the past flatters it (hindsight).',
    icon: 'M12 3a9 9 0 109 9h-9zM14 3.3A9 9 0 0120.7 10H14z',
  },
  {
    kind: 'holdings',
    label: 'Your Holdings',
    short: 'Holdings',
    color: '#6366f1',
    base: null,
    help: "Your holdings: the account's open positions weighted by today's value, replayed from their saved monthly returns over the years they all have. Names with under 3 years of saved history are left out, so the window stays long.",
    icon: 'M3 8a2 2 0 012-2h14a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 10h18M16 15h2',
  },
  {
    kind: 'stock',
    label: 'All In One Stock',
    short: 'One Stock',
    color: '#a78bfa',
    base: null,
    help: "One stock: the stock's own measured annual return over its saved history. One name can do far better or far worse than the index; check its worst drop before trusting the line.",
    icon: 'M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.9-5.3-2.8-5.3 2.8 1-5.9-4.2-4.1 5.9-.9z',
  },
  {
    kind: 'source',
    label: "Follow A Source's Calls",
    short: 'Follow Source',
    color: '#ec6fae',
    base: null,
    help: 'Follow a source: buy every bullish call the source made at the next open, hold 21 sessions, equal weight, cash when nothing is open. The measured return over the calls on record (Source Accuracy), next to SPY over the same days.',
    icon: 'M9.5 18h5M10.5 21h3M12 3a6 6 0 00-3.6 10.8c.6.4.9 1.1.9 1.8v.4h5.4v-.4c0-.7.3-1.4.9-1.8A6 6 0 0012 3z',
  },
  {
    kind: 'bank',
    label: 'Bank Deposit',
    short: 'Bank',
    color: '#f59e0b',
    base: 3,
    help: "Bank: a fixed deposit / high-yield savings rate, compounding monthly. Set it to your bank's current rate.",
    icon: 'M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18',
  },
  {
    kind: 'cash',
    label: 'Cash In Hand',
    short: 'Cash',
    color: '#94a3b8',
    base: 0,
    help: "Cash: money kept idle earns nothing. With Today's Money on, inflation shrinks it every year.",
    icon: 'M3 7h18v10H3zM12 12h.01M6.5 12h.01M17.5 12h.01',
  },
  {
    kind: 'custom',
    label: 'Custom Rate',
    short: 'Custom',
    color: '#199e70',
    base: 7,
    help: 'Custom: any return you want to test, such as a balanced portfolio, a bond fund, or a target your plan needs.',
    icon: 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3',
  },
]

export const META: Record<ScenarioKind, ScenarioMeta> = Object.fromEntries(SCENARIOS.map((s) => [s.kind, s])) as Record<ScenarioKind, ScenarioMeta>

export const DEFAULT_SCENARIOS: ScenarioState[] = [
  { kind: 'sp500', on: true, rate: null },
  { kind: 'spy', on: false, rate: null },
  { kind: 'mix', on: false, rate: null, mix: MIX_PRESETS[0].legs, rebalance: 'yearly' },
  { kind: 'holdings', on: false, rate: null, rebalance: 'none' },
  { kind: 'stock', on: false, rate: null, code: 'US.NVDA' },
  { kind: 'source', on: false, rate: null, source: 'Mentor Academy', hold: 21, shorts: false, edge: true },
  { kind: 'bank', on: true, rate: null },
  { kind: 'cash', on: true, rate: null },
  { kind: 'custom', on: false, rate: null, name: 'My Plan' },
]
