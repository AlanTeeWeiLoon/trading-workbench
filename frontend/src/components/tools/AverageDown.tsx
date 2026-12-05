import { useEffect, useMemo, useState } from 'react'
import { getPositions } from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { averageDown, sharesForTarget } from '../../lib/averageDown'
import { displayCode } from '../../lib/format'
import type { Account, Position } from '../../types'
import { SearchableSelect } from '../ui/SearchableSelect'
import { InfoTip } from '../ui/Tooltip'
import { Field } from './GrowthProjector'

/* Tools → Break-Even / Average Down: pick a holding (or type one), plan an
 * add-on buy, and see the new average cost, the price that gets every dollar
 * back after fees, and how far that is from today. Inputs in localStorage. */

interface Inputs {
  code: string // '' = typed by hand
  qty: number
  avg: number
  price: number
  addMode: 'shares' | 'amount'
  addQty: number
  addAmount: number
  addPrice: number
  fee: number
  target: number
}

const DEFAULTS: Inputs = { code: '', qty: 100, avg: 50, price: 40, addMode: 'shares', addQty: 100, addAmount: 4000, addPrice: 40, fee: 1, target: 45 }
const COLOR = '#a855f7'
const px = (v: number) => `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: v < 10 ? 3 : 2 })}`
const usd = (v: number) => `${v < 0 ? '-' : ''}$${Math.round(Math.abs(v)).toLocaleString()}`
const pct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`

export function AverageDown({ account }: { account: Account }) {
  const [stored, setStored] = useLocalState<Inputs>('tools.avg.inputs', DEFAULTS)
  const inp = { ...DEFAULTS, ...stored }
  const set = (p: Partial<Inputs>) => setStored((s) => ({ ...DEFAULTS, ...s, ...p }))

  const [held, setHeld] = useState<Position[]>([])
  useEffect(() => {
    getPositions(account)
      .then((ps) => setHeld(ps.filter((p) => p.qty > 0 && p.cost_price != null)))
      .catch(() => setHeld([]))
  }, [account])
  const pos = held.find((p) => p.code === inp.code) ?? null
  // a picked holding fills the position from the account (kept live)
  const qty = pos ? pos.qty : inp.qty
  const avg = pos ? (pos.cost_price as number) : inp.avg
  const price = pos?.current_price ?? inp.price
  const addQty = inp.addMode === 'amount' ? Math.floor(inp.addAmount / Math.max(inp.addPrice, 0.0001)) : inp.addQty

  const res = useMemo(
    () => averageDown({ qty, avg, price, addQty, addPrice: inp.addPrice, feePerOrder: inp.fee }),
    [qty, avg, price, addQty, inp.addPrice, inp.fee],
  )
  const need = sharesForTarget(qty, avg, inp.addPrice, inp.target)
  const priv = pos && account === 'real' ? { 'data-private': true } : {}

  // the price scale: market, add price, old average, new average, break-even
  const marks = res.ok
    ? [
        { k: 'Now', v: price, c: 'var(--color-ink-2, #9ca3af)' },
        { k: 'Buy', v: inp.addPrice, c: '#38bdf8' },
        { k: 'Old Avg', v: avg, c: '#f87171' },
        { k: 'New Avg', v: res.newAvg, c: COLOR },
        { k: 'Break-Even', v: res.breakEven, c: '#22c55e' },
      ]
    : []
  const lo = Math.min(...marks.map((m) => m.v)) * 0.97
  const hi = Math.max(...marks.map((m) => m.v)) * 1.03
  const at = (v: number) => ((v - lo) / Math.max(hi - lo, 1e-9)) * 100

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section className="ui-rise space-y-4 rounded-2xl border border-hairline bg-surface p-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Position</span>
            <InfoTip content="Pick one of your holdings to use its shares, average cost and live price, or type a position by hand." />
          </div>
          <SearchableSelect
            value={inp.code}
            onChange={(v) => {
              const p = held.find((x) => x.code === v)
              set({ code: v, ...(p?.current_price ? { addPrice: +p.current_price.toFixed(2) } : {}) })
            }}
            options={[
              { value: '', label: 'Type It By Hand' },
              ...held.map((p) => ({ value: p.code, label: displayCode(p.code), sublabel: `${p.qty} ${p.qty === 1 ? 'share' : 'shares'} @ ${px(p.cost_price as number)}` })),
            ]}
            placeholder="Pick a holding"
            buttonClassName="w-full rounded-lg border border-edge bg-page px-2.5 py-1.5 text-left text-[13px] font-semibold text-ink hover:border-ink-muted"
          />
        </div>
        {pos ? (
          <div className="grid grid-cols-3 gap-2 rounded-lg border border-hairline bg-page/40 px-2.5 py-2 text-[12px]" {...priv}>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">Shares</div>
              <b className="tabular-nums text-ink">{qty.toLocaleString()}</b>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">Avg Cost</div>
              <b className="tabular-nums text-ink">{px(avg)}</b>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">Now</div>
              <b className="tabular-nums text-ink">{px(price)}</b>
            </div>
          </div>
        ) : (
          <>
            <Field label="Shares Held" value={inp.qty} onChange={(v) => set({ qty: v })} step={1} />
            <Field label="Average Cost" value={inp.avg} onChange={(v) => set({ avg: v })} prefix="$" step={0.01} />
            <Field label="Current Price" value={inp.price} onChange={(v) => set({ price: v })} prefix="$" step={0.01} />
          </>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Add-On Buy</span>
            <div className="inline-flex rounded-lg border border-hairline bg-page/50 p-0.5">
              {(['shares', 'amount'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={inp.addMode === m}
                  onClick={() => set({ addMode: m })}
                  className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${inp.addMode === m ? 'bg-brand/20 text-brand' : 'text-ink-muted hover:text-ink-2'}`}
                >
                  {m === 'shares' ? 'Shares' : 'Amount $'}
                </button>
              ))}
            </div>
          </div>
          {inp.addMode === 'shares' ? (
            <Field label="Shares To Buy" value={inp.addQty} onChange={(v) => set({ addQty: Math.round(v) })} step={1} />
          ) : (
            <Field label="Amount To Invest" value={inp.addAmount} onChange={(v) => set({ addAmount: v })} prefix="$" step={100} help={`Buys ${addQty.toLocaleString()} whole shares.`} />
          )}
        </div>
        <Field
          label="Buy Price"
          value={inp.addPrice}
          onChange={(v) => set({ addPrice: v })}
          prefix="$"
          step={0.01}
          extra={
            price > 0 && inp.addPrice !== +price.toFixed(2) ? (
              <button
                type="button"
                onClick={() => set({ addPrice: +price.toFixed(2) })}
                className="cursor-pointer rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 text-[10.5px] font-semibold text-brand transition hover:bg-brand/20"
              >
                Use Now · {px(price)}
              </button>
            ) : undefined
          }
        />
        <Field label="Fees Per Order" value={inp.fee} onChange={(v) => set({ fee: v })} prefix="$" step={0.5} help="Counted on the add-on buy and on the final sell, so the break-even covers both." />
      </section>

      <section className="ui-rise order-first space-y-4 lg:order-none" style={{ animationDelay: '60ms' }} {...priv}>
        <div className="relative overflow-hidden rounded-2xl border bg-surface p-5" style={{ borderColor: `${COLOR}55`, boxShadow: `0 0 0 1px ${COLOR}1a, 0 18px 40px -28px ${COLOR}` }}>
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full opacity-25 blur-3xl" style={{ background: COLOR }} />
          {!res.ok ? (
            <p className="relative text-[14px] font-semibold text-warn">{res.error}</p>
          ) : (
            <div className="relative space-y-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  New Average{pos ? ` · ${displayCode(pos.code)}` : ''}
                </div>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="text-4xl font-bold tabular-nums text-ink">{px(res.newAvg)}</span>
                  <span className={`text-[14px] font-semibold tabular-nums ${res.avgChange <= 0 ? 'text-up' : 'text-down'}`}>
                    {res.avgChange <= 0 ? '▼' : '▲'} {px(Math.abs(res.avgChange))} ({pct(res.avgChangePct)})
                  </span>
                </div>
                <p className="mt-1 text-[12.5px] text-ink-muted">
                  {res.newQty.toLocaleString()} shares after buying {addQty.toLocaleString()} at {px(inp.addPrice)} for <b className="text-ink-2 tabular-nums">{usd(res.added)}</b>
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { k: 'Break-Even', v: px(res.breakEven), sub: `was ${px(res.breakEvenBefore)}`, c: 'text-up' },
                  { k: 'Move Needed', v: pct(res.movePct), sub: `was ${pct(res.moveBeforePct)}`, c: res.movePct > 0 ? 'text-warn' : 'text-up' },
                  { k: 'P&L Now', v: usd(res.plNow), sub: 'after the buy, before selling', c: res.plNow >= 0 ? 'text-up' : 'text-down' },
                  { k: 'Total In', v: usd(res.totalCost), sub: 'incl. fees', c: 'text-ink' },
                ].map((t) => (
                  <div key={t.k} className="rounded-xl border border-hairline bg-page/40 px-3 py-2">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{t.k}</div>
                    <div className={`text-[17px] font-bold tabular-nums ${t.c}`}>{t.v}</div>
                    <div className="text-[11px] text-ink-muted">{t.sub}</div>
                  </div>
                ))}
              </div>
              {/* the price scale */}
              <div className="pt-6">
                <div className="relative h-2 rounded-full bg-page/70">
                  {marks.map((m, i) => (
                    <div key={m.k} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 transition-[left] duration-500" style={{ left: `${at(m.v)}%` }}>
                      <span className="block h-3.5 w-3.5 rounded-full border-2 border-surface" style={{ background: m.c, boxShadow: `0 0 10px -1px ${m.c}` }} />
                      <span
                        className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10.5px] font-semibold tabular-nums ${i % 2 ? 'top-5' : '-top-6'}`}
                        style={{ color: m.c }}
                      >
                        {m.k} {px(m.v)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="h-6" />
              </div>
              {res.movePct > 0 && res.avgChange < 0 && (
                <p className="text-[12px] text-ink-muted">
                  Averaging down only pays if the price recovers: it raises your stake in a stock that is falling. Size the add-on as a new trade, with its own reason and stop.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-hairline bg-surface p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-40">
              <Field label="Target Average" value={inp.target} onChange={(v) => set({ target: v })} prefix="$" step={0.5} />
            </div>
            <p className="min-w-0 flex-1 pb-2 text-[13px] text-ink-2">
              {need == null ? (
                <>A buy at {px(inp.addPrice)} can&apos;t move the average to {px(inp.target)}: the price has to sit beyond the target.</>
              ) : (
                <>
                  Buy <b className="tabular-nums text-ink">{need.toLocaleString()}</b> shares at {px(inp.addPrice)} (<b className="tabular-nums text-ink">{usd(need * inp.addPrice)}</b>) to bring the average to {px(inp.target)}.{' '}
                  <button type="button" onClick={() => set({ addMode: 'shares', addQty: need })} className="cursor-pointer font-semibold text-brand hover:underline">
                    Use It
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
