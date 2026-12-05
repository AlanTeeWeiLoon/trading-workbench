import { openTicket, type TicketRequest } from '../../lib/orderTicket'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import type { OrderSource } from '../../types'
import type { TicketPlan } from './OrderTicket'

/** A compact "Trade" action for list rows (Watchlist, Screener, Strategies
 *  results): opens the shared paper ticket, with a plan when the row has one
 *  (a Bounce match's entry / stop / target). `hoverOnly` keeps a dense table
 *  quiet until the row is hovered (the row needs the `group` class). */
export function TradeChip({
  code,
  source,
  lastPrice,
  plan,
  strategyId,
  timeframe,
  hoverOnly = false,
}: {
  code: string
  source: OrderSource
  lastPrice?: number | null
  plan?: TicketPlan
  strategyId?: string | null
  timeframe?: string | null
  hoverOnly?: boolean
}) {
  const canWrite = useCanWrite()
  const long = plan ? plan.long : true
  const req: TicketRequest = {
    code,
    side: long ? 'BUY' : 'SELL',
    source,
    plan,
    lastPrice: lastPrice ?? null,
    strategyId,
    timeframe,
  }
  return (
    <button
      type="button"
      disabled={!canWrite}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        openTicket(req)
      }}
      title={canWrite ? (plan ? 'Paper order from this setup' : 'Paper order') : CANNOT_WRITE_HINT}
      className={`shrink-0 cursor-pointer rounded border px-1.5 py-0.5 text-[11px] font-semibold transition disabled:opacity-40 ${
        long ? 'border-up/50 text-up hover:bg-up/10' : 'border-down/50 text-down hover:bg-down/10'
      } ${hoverOnly ? 'opacity-0 focus:opacity-100 group-hover:opacity-100' : ''}`}
    >
      {long ? '▲' : '▼'} Trade
    </button>
  )
}
