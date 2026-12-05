import { closeTicket, useTicketRequest } from '../../lib/orderTicket'
import { OrderTicket } from './OrderTicket'

/** The app-wide order ticket, opened by `openTicket()` from anywhere
 *  (lib/orderTicket.ts). Mounted once at the App root. Keyed by the request so
 *  each open starts from its own prefill. */
export function GlobalOrderTicket() {
  const req = useTicketRequest()
  if (!req) return null
  return (
    <OrderTicket
      key={`${req.code}|${req.side}|${req.source}|${req.limitPrice ?? ''}|${req.shares ?? ''}|${req.plan ? `${req.plan.entry}/${req.plan.stop}/${req.plan.target}` : ''}`}
      open
      onClose={closeTicket}
      code={req.code}
      side={req.side}
      plan={req.plan}
      lastPrice={req.lastPrice}
      suggestedStop={req.suggestedStop}
      initialPrice={req.limitPrice}
      initialShares={req.shares}
      initialType={req.orderType}
      source={req.source}
      sourceRef={req.sourceRef}
      strategyId={req.strategyId}
      timeframe={req.timeframe}
      onPlaced={req.onPlaced}
      track={req.track}
      floating={!!req.floating}
      context={req.context}
    />
  )
}
