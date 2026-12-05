// The strategies the Signals page can track (backend TradeChanceIn.strategy_id)
// and their display names — shared by Signals, the order ticket's journal plan,
// Order History and Trade Review so a strategy reads the same everywhere.
import type { TrackableStrategy } from '../types'

export const TRACKABLE_STRATEGIES: { id: TrackableStrategy; label: string; short: string }[] = [
  { id: 'bullish_force_strike', label: 'Force Strike', short: 'FS' },
  { id: 'bounce', label: 'Bounce Strategy', short: 'Bounce' },
  { id: 'bounce_basic', label: 'Bounce Basic', short: 'Basic' },
  { id: 'bounce_aggressive', label: 'Bounce Aggressive', short: 'Aggr' },
  { id: 'breakout_from_base', label: 'Breakout From Base', short: 'BFB' },
  { id: 'thirty_turn', label: 'Thirty Turn', short: 'Turn' },
]

const SOURCE_LABEL: Record<string, string> = {
  signal: 'Signal', suggestion: 'Suggested Setup', stock: 'Stock Page', chart: 'Chart', position: 'Position',
  alert: 'Alert', insight: 'Insight', watchlist: 'Watchlist', screener: 'Screener', strategy: 'Strategy', api: 'API',
}

/** The journal plan of an order in a few words: the strategy and timeframe
 *  when it came from a setup ("Force Strike · Daily"), else where it was
 *  placed ("Chart"). */
export function planLabel(p: { strategy_id?: string | null; timeframe?: string | null; source?: string | null }): string {
  const s = strategyLabel(p.strategy_id)
  const tf = p.timeframe === 'WEEK' ? 'Weekly' : p.timeframe === 'DAY' ? 'Daily' : null
  if (s) return tf ? `${s} · ${tf}` : s
  return SOURCE_LABEL[p.source ?? ''] ?? 'Manual'
}

// Strategies that can be backtested but not tracked on Signals
const OTHER_LABELS: Record<string, string> = {
  candle_reversal: 'Candlestick Reversal',
  bearish_force_strike: 'Bearish Force Strike',
}

/** 'bullish_force_strike' → 'Force Strike'. The one place a strategy id
 *  becomes a name, so every page reads it the same; an unknown id still
 *  reads in Title Case ('my_new_one' → 'My New One'), never snake_case. */
export function strategyLabel(id: string | null | undefined): string | null {
  if (!id) return null
  return (
    TRACKABLE_STRATEGIES.find((x) => x.id === id)?.label ??
    OTHER_LABELS[id] ??
    id.replace(/_/g, ' ').replace(/(^|[\s/])(\w)/g, (_m, p: string, c: string) => p + c.toUpperCase())
  )
}
