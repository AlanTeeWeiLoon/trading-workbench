import { useSyncExternalStore } from 'react'
import type { TicketPlan } from '../components/orders/OrderTicket'
import type { OrderSource, PaperOrderOut, TradeChanceIn } from '../types'

// Order ticket — a tiny global store (same pattern as stockPeek / toast) so any
// button anywhere can open the ONE paper order ticket without carrying its own
// modal state: positions, the chart menu, suggestions, fired alerts, insight
// levels. `<GlobalOrderTicket/>` renders it once at the App root.

export interface TicketRequest {
  code: string
  side: 'BUY' | 'SELL'
  source: OrderSource
  plan?: TicketPlan
  sourceRef?: string | null
  strategyId?: string | null
  timeframe?: string | null
  lastPrice?: number | null
  suggestedStop?: number | null
  /** Prefill the limit (e.g. the price double-clicked on the chart). */
  limitPrice?: number | null
  /** Prefill a share count (e.g. half the position for "Reduce 50%"). */
  shares?: number | null
  orderType?: 'LIMIT' | 'MARKET'
  onPlaced?: (r: PaperOrderOut) => void
  /** An untracked signal's setup: placing the order also starts tracking it
   *  on Signals, and the journal links the order to that tracked row. */
  track?: TradeChanceIn | null
  /** Open as a floating panel that leaves the page (a chart) usable: no
   *  backdrop, draggable, and its entry / stop / target are drawn on that
   *  ticker's charts, where dragging a line edits the ticket. */
  floating?: boolean
  /** Where the prefilled levels came from (shown on the floating ticket). */
  context?: string
}

let current: TicketRequest | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function openTicket(req: TicketRequest) {
  current = req
  emit()
}

export function closeTicket() {
  current = null
  emit()
}

export function useTicketRequest(): TicketRequest | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => current,
  )
}

// ---- the floating ticket's live levels -----------------------------------
// While a floating ticket is open its entry / stop / target are published
// here, so any chart of that ticker draws them; a chart drags a line by
// sending a nudge back, which the ticket applies to its own fields.

export interface TicketDraft {
  code: string
  long: boolean
  entry: number | null
  stop: number | null
  target: number | null
}
export type DraftField = 'entry' | 'stop' | 'target'

let draft: TicketDraft | null = null
const draftListeners = new Set<() => void>()

export function setTicketDraft(d: TicketDraft | null) {
  if (d === draft) return
  if (d && draft && d.code === draft.code && d.long === draft.long && d.entry === draft.entry && d.stop === draft.stop && d.target === draft.target) return
  draft = d
  draftListeners.forEach((l) => l())
}

export function useTicketDraft(): TicketDraft | null {
  return useSyncExternalStore(
    (cb) => {
      draftListeners.add(cb)
      return () => draftListeners.delete(cb)
    },
    () => draft,
  )
}

const nudgeListeners = new Set<(field: DraftField, price: number) => void>()

/** A chart moved one of the ticket's lines: the ticket takes the new price. */
export function nudgeTicket(field: DraftField, price: number) {
  nudgeListeners.forEach((l) => l(field, price))
}

export function onTicketNudge(cb: (field: DraftField, price: number) => void): () => void {
  nudgeListeners.add(cb)
  return () => nudgeListeners.delete(cb)
}
