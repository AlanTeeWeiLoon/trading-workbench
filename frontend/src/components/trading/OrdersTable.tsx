import { useEffect, useMemo, useState } from 'react'
import { getOrderPlans } from '../../api/client'
import { planLabel } from '../../lib/trackable'
import { stockHref } from '../../hooks/useHashRoute'
import { useSort } from '../../hooks/useSort'
import { accountLabel, displayCode, fmtDateTime, money } from '../../lib/format'
import type { Account, OrderPlan, OrderRow } from '../../types'
import { useInWidget } from '../dashboard/widgetContext'
import { SectionToggle, SkeletonRows } from '../ui/Skeleton'
import { Th } from '../ui/Th'
import { Pager, usePager } from '../ui/Pager'

function Side({ side }: { side: string }) {
  const isBuy = side.startsWith('BUY')
  return (
    <span className={isBuy ? 'text-up' : 'text-down'}>{side.replace(/_/g, ' ')}</span>
  )
}

export function OrdersTable({
  orders,
  account,
  error,
  code,
}: {
  orders: OrderRow[] | null
  account: Account
  error: string | null
  /** When set, the table is scoped to one stock (detail page): tickers stop
   *  being links and the CSV export is filtered too. */
  code?: string
}) {
  const inWidget = useInWidget()
  // On a phone the stock page's copy starts folded (its count + export stay in
  // the header): ten order rows made the page a screen longer.
  const [openState, setOpen] = useState(() => !(code && window.matchMedia('(max-width: 639px)').matches))
  const open = inWidget || openState
  const loading = orders === null && !error
  const sort = useSort<OrderRow>(orders, 'updated_time', 'desc')
  const pg = usePager(sort.sorted ?? [], 'orders', `${String(sort.key)}|${sort.dir}|${code ?? ''}`)
  const view = pg.rows
  // The trade journal: why each paper order was placed (strategy, stop,
  // target), joined by order id. Paper only — real orders have no journal.
  const [plans, setPlans] = useState<Map<string, OrderPlan>>(new Map())
  const nOrders = orders?.length ?? 0
  useEffect(() => {
    if (account !== 'paper' || nOrders === 0) return
    let dead = false
    getOrderPlans(code)
      .then((rows) => !dead && setPlans(new Map(rows.map((r) => [r.order_id, r]))))
      .catch(() => {})
    return () => {
      dead = true
    }
  }, [account, code, nOrders])
  const planOf = (o: OrderRow) => plans.get(String(o.order_id))
  const planTitle = (p: OrderPlan) =>
    [
      `Plan: ${planLabel(p)}`,
      p.entry != null ? `Entry: ${money(p.entry)}` : null,
      p.stop != null ? `Stop: ${money(p.stop)}` : null,
      p.target != null ? `Target: ${money(p.target)}` : null,
      p.note ? `Note: ${p.note}` : null,
    ]
      .filter(Boolean)
      .join('\n')

  const oldest = useMemo(() => {
    if (!orders || orders.length === 0) return null
    return orders.reduce<string | null>((min, o) => {
      const t = o.updated_time ?? o.create_time ?? ''
      return t && (min === null || t < min) ? t : min
    }, null)
  }, [orders])

  const exportHref = `/api/orders/export?account=${account}${
    code ? `&code=${encodeURIComponent(code)}` : ''
  }`

  return (
    <section className={inWidget ? '' : 'rounded-xl border border-hairline bg-surface'}>
      <div className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 sm:px-5 ${inWidget ? 'pb-2' : 'py-3 sm:py-4'}`}>
        {inWidget ? (
          <span className="text-xs text-ink-muted">{accountLabel(account)}</span>
        ) : (
          <SectionToggle open={open} onToggle={() => setOpen((o) => !o)}>
            Order History — {accountLabel(account)}
          </SectionToggle>
        )}
        <div className="flex items-baseline gap-3">
          {error && <span className="text-xs text-down">{error}</span>}
          {orders && (
            <span className="text-xs text-ink-muted">
              {orders.length} orders
              {oldest ? ` · Oldest ${oldest.slice(0, 10)}` : ''}
            </span>
          )}
          <a
            className="text-xs text-ink-2 underline decoration-edge underline-offset-2 hover:text-ink"
            href={exportHref}
            download
          >
            Export CSV
          </a>
        </div>
      </div>
      {/* Phone: one order per row — what/side and the fill, with the timestamp
          and status as the secondary line. The remaining columns (requested qty
          vs filled, limit vs fill price) stay on the desktop table. */}
      {open && <div ref={pg.top} />}
      {open && (
        <div className="md:hidden">
          <ul className="divide-y divide-hairline border-t border-hairline">
            {view.map((o) => {
              const isBuy = o.trd_side.startsWith('BUY')
              const px = o.dealt_avg_price ?? o.price
              const qty = o.dealt_qty ?? o.qty
              const row = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="font-semibold text-ink">{displayCode(o.code)}</span>
                      <span
                        className={`rounded px-1.5 py-px text-[10px] font-bold uppercase ${
                          isBuy ? 'bg-up/15 text-up' : 'bg-down/15 text-down'
                        }`}
                      >
                        {isBuy ? 'Buy' : 'Sell'}
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-ink-muted">
                      {fmtDateTime(o.updated_time ?? o.create_time)}
                      {planOf(o) && <span className="text-ink-2"> · {planLabel(planOf(o) as OrderPlan)}</span>}
                    </span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="block text-sm text-ink">
                      {qty ?? '—'} @ {money(px)}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-ink-muted">
                      {(o.order_status ?? '—').replace(/_/g, ' ')}
                    </span>
                  </span>
                </>
              )
              const cls = 'flex items-center justify-between gap-3 px-4 py-2.5'
              return (
                <li key={`${o.order_id}-${o.account}`}>
                  {code ? (
                    <div className={cls}>{row}</div>
                  ) : (
                    <a href={stockHref(o.code, account)} className={`${cls} active:bg-page`}>
                      {row}
                    </a>
                  )}
                </li>
              )
            })}
          </ul>
          {!loading && orders !== null && orders.length === 0 && (
            <p className="border-t border-hairline px-4 py-6 text-center text-sm text-ink-muted">
              No orders found
            </p>
          )}
        </div>
      )}
      {open && (
        <div className="hidden overflow-x-auto px-2 pb-2 md:block">
          <table className="w-full text-sm tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-xs text-ink-muted">
                <Th<OrderRow> label="Updated" k="updated_time" sort={sort} />
                <Th<OrderRow> label="Ticker" k="code" sort={sort} />
                <Th<OrderRow> label="Side" k="trd_side" sort={sort} />
                <Th<OrderRow> label="Status" k="order_status" sort={sort} />
                <Th<OrderRow> label="Qty" k="qty" sort={sort} align="right" />
                <Th<OrderRow> label="Filled" k="dealt_qty" sort={sort} align="right" />
                <Th<OrderRow> label="Price" k="price" sort={sort} align="right" />
                <Th<OrderRow> label="Fill Px" k="dealt_avg_price" sort={sort} align="right" />
                <th className="px-3 py-2 text-left text-xs font-medium" title="The plan the order was placed with (trade journal): strategy, stop and target">
                  Plan
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && <SkeletonRows cols={9} rows={8} />}
              {view.map((o) => (
                <tr key={`${o.order_id}-${o.account}`} className="border-t border-hairline">
                  <td className="px-3 py-2 whitespace-nowrap text-xs text-ink-2">
                    {fmtDateTime(o.updated_time ?? o.create_time)}
                  </td>
                  <td className="px-3 py-2">
                    {code ? (
                      <span className="font-medium">{displayCode(o.code)}</span>
                    ) : (
                      <a
                        href={stockHref(o.code, account)}
                        className="font-medium ticker-link"
                      >
                        {displayCode(o.code)}
                      </a>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <Side side={o.trd_side} />
                  </td>
                  <td className="px-3 py-2 text-xs text-ink-2">
                    {(o.order_status ?? '—').replace(/_/g, ' ')}
                  </td>
                  <td className="px-3 py-2 text-right">{o.qty ?? '—'}</td>
                  <td className="px-3 py-2 text-right">{o.dealt_qty ?? '—'}</td>
                  <td className="px-3 py-2 text-right">{money(o.price)}</td>
                  <td className="px-3 py-2 text-right">{money(o.dealt_avg_price)}</td>
                  <td className="px-3 py-2 text-xs">
                    {(() => {
                      const p = planOf(o)
                      if (!p) return <span className="text-ink-muted">—</span>
                      return (
                        <span title={planTitle(p)} className="whitespace-nowrap text-ink-2">
                          {planLabel(p)}
                          {p.stop != null && <span className="ml-1.5 text-down">SL {money(p.stop)}</span>}
                          {p.target != null && <span className="ml-1.5 text-up">TP {money(p.target)}</span>}
                        </span>
                      )
                    })()}
                  </td>
                </tr>
              ))}
              {!loading && orders !== null && orders.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-ink-muted">
                    No orders found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {open && <Pager p={pg} className="border-t border-hairline px-4 py-2.5" />}
    </section>
  )
}
