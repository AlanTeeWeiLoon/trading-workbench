import { openTicket, type TicketRequest } from '../../lib/orderTicket'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'

/** ⚡ Quick Trade: opens the paper ticket as a FLOATING panel beside the chart
 *  (no backdrop, the chart stays usable), prefilled from `req`. `from` says
 *  where the levels came from; it shows on the ticket and the tooltip. */
export function QuickTradeButton({ req, from }: { req: () => TicketRequest | null; from: string }) {
  const canWrite = useCanWrite()
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        const r = req()
        if (r) openTicket({ ...r, floating: true, context: r.context ?? from })
      }}
      disabled={!canWrite}
      title={canWrite ? `Open a paper ticket beside the chart, prefilled from ${from}. Drag its lines on the chart to adjust.` : CANNOT_WRITE_HINT}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-brand/60 bg-brand/10 px-2.5 py-0.5 text-xs font-bold text-brand transition hover:bg-brand/20 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span aria-hidden>⚡</span> Quick Trade
    </button>
  )
}
