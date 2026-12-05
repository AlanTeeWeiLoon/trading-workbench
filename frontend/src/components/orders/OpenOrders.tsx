import { usePageVisible } from '../../lib/pageVisible'
import { useEffect, useState } from 'react'
import { cancelPaperOrder, getOpenOrders, modifyPaperOrder } from '../../api/client'
import { displayCode } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { OrderRow } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { ORDERS_CHANGED } from './OrderWatcher'

/* Paper orders that can still fill, read live from moomoo (GET /orders/open —
 * not the 10-minute order cache), with Edit (price / qty) and Cancel. Polls
 * every 15 s while anything is working so a fill shows up on its own; renders
 * nothing when the book is empty. Paper supports modify + cancel (no
 * enable / disable / delete, no cancel-all). */

const STATUS: Record<string, string> = {
  WAITING_SUBMIT: 'Queued',
  SUBMITTING: 'Sending',
  SUBMITTED: 'Working',
  FILLED_PART: 'Part Filled',
}

export function OpenOrders({ code, refreshKey = 0 }: { code?: string; refreshKey?: number }) {
  const [rows, setRows] = useState<OrderRow[] | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ price: number; qty: number }>({ price: 0, qty: 0 })
  const [busy, setBusy] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const canWrite = useCanWrite()
  const confirm = useConfirm()

  // The app-wide watcher saw a fill / cancel, or a ticket placed something.
  useEffect(() => {
    const bump = () => setTick((n) => n + 1)
    window.addEventListener(ORDERS_CHANGED, bump)
    return () => window.removeEventListener(ORDERS_CHANGED, bump)
  }, [])
  useEffect(() => {
    let alive = true
    getOpenOrders(code)
      .then((r) => alive && setRows(r))
      .catch(() => alive && setRows([]))
    return () => {
      alive = false
    }
  }, [code, refreshKey, tick])
  // Poll only while something can still fill, and the page is on screen.
  const pageVisible = usePageVisible()
  useEffect(() => {
    if (!rows || rows.length === 0 || !pageVisible) return
    const t = setInterval(() => setTick((n) => n + 1), 15_000)
    return () => clearInterval(t)
  }, [rows, pageVisible])

  if (!rows || rows.length === 0) return null

  const save = async (o: OrderRow) => {
    setBusy(o.order_id)
    try {
      await modifyPaperOrder(o.order_id, draft.qty, draft.price)
      pushToast(`Order #${o.order_id} → ${draft.qty} @ ${draft.price}`, { tone: 'success' })
      setEditing(null)
      setTick((n) => n + 1)
    } catch (e) {
      pushToast(`Edit failed: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setBusy(null)
    }
  }
  const cancel = async (o: OrderRow) => {
    const ok = await confirm({
      title: `Cancel ${o.trd_side === 'BUY' ? 'buy' : 'sell'} ${o.qty} ${displayCode(o.code)}?`,
      message: `Paper order #${o.order_id}${o.price ? ` at ${o.price}` : ''}. The unfilled part is cancelled.`,
      confirmLabel: 'Cancel Order',
      cancelLabel: 'Keep',
      tone: 'danger',
    })
    if (!ok) return
    setBusy(o.order_id)
    try {
      await cancelPaperOrder(o.order_id)
      pushToast(`Cancelled order #${o.order_id}`, { tone: 'success' })
      setTick((n) => n + 1)
    } catch (e) {
      pushToast(`Cancel failed: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setBusy(null)
    }
  }

  const field = 'w-24 rounded border border-edge bg-page px-1.5 py-0.5 text-xs tabular-nums text-ink'
  return (
    <div className="rounded-xl border border-warn/40 bg-warn/5 p-3">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-warn">
        Open Paper Orders ({rows.length})
      </h4>
      <ul className="divide-y divide-hairline text-sm">
        {rows.map((o) => {
          const buy = o.trd_side === 'BUY'
          const isEdit = editing === o.order_id
          const rowBusy = busy === o.order_id
          return (
            <li key={o.order_id} className={`flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 ${rowBusy ? 'opacity-60' : ''}`}>
              <span className={`text-[11px] font-bold ${buy ? 'text-up' : 'text-down'}`}>{buy ? 'BUY' : 'SELL'}</span>
              {!code && <span className="font-semibold text-ink">{displayCode(o.code)}</span>}
              {isEdit ? (
                <>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    value={draft.qty}
                    onChange={(e) => setDraft((d) => ({ ...d, qty: Math.max(1, Math.floor(Number(e.target.value))) }))}
                    className={field}
                    aria-label="Quantity"
                  />
                  <span className="text-ink-muted">@</span>
                  <input
                    type="number"
                    step="0.01"
                    value={draft.price}
                    onChange={(e) => setDraft((d) => ({ ...d, price: Number(e.target.value) }))}
                    className={field}
                    aria-label="Limit price"
                  />
                </>
              ) : (
                <span className="tabular-nums text-ink">
                  {o.qty}
                  {o.order_type === 'MARKET' ? ' at market' : o.price ? ` @ ${o.price}` : ''}
                  {o.dealt_qty ? <span className="text-ink-muted"> · {o.dealt_qty} filled</span> : null}
                </span>
              )}
              <span className="rounded-full border border-edge px-1.5 py-px text-[10.5px] text-ink-muted">
                {STATUS[o.order_status ?? ''] ?? o.order_status}
              </span>
              <span className="ml-auto flex gap-1">
                {isEdit ? (
                  <>
                    <button
                      type="button"
                      disabled={rowBusy || !(draft.price > 0) || !(draft.qty > 0)}
                      onClick={() => save(o)}
                      className="cursor-pointer rounded border border-up/50 px-2 py-0.5 text-[11px] font-semibold text-up disabled:opacity-40"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      className="cursor-pointer rounded border border-edge px-2 py-0.5 text-[11px] text-ink-muted hover:text-ink"
                    >
                      Back
                    </button>
                  </>
                ) : (
                  <>
                    {o.order_type !== 'MARKET' && (
                      <button
                        type="button"
                        disabled={!canWrite || rowBusy}
                        title={canWrite ? 'Change price / quantity' : CANNOT_WRITE_HINT}
                        onClick={() => {
                          setDraft({ price: o.price ?? 0, qty: o.qty ?? 0 })
                          setEditing(o.order_id)
                        }}
                        className="cursor-pointer rounded border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
                      >
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!canWrite || rowBusy}
                      title={canWrite ? 'Cancel this order' : CANNOT_WRITE_HINT}
                      onClick={() => cancel(o)}
                      className="cursor-pointer rounded border border-down/50 px-2 py-0.5 text-[11px] font-semibold text-down hover:bg-down/10 disabled:opacity-40"
                    >
                      Cancel
                    </button>
                  </>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
