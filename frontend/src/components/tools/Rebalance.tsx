import { useEffect, useMemo, useState } from 'react'
import { getPositions } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useLocalState } from '../../hooks/usePersistentState'
import { displayCode } from '../../lib/format'
import type { Account, Position } from '../../types'
import { Field } from './GrowthProjector'

/* Tools → Rebalancing Helper: your holdings' weights now vs the weights you
 * want, and the whole-share buys / sells that get back there (optionally
 * putting new cash in first, so you sell less). Targets are kept per account
 * in localStorage. Nothing is ordered from here. */

const COLOR = '#14b8a6'
const usd = (v: number) => `${v < 0 ? '−' : ''}$${Math.round(Math.abs(v)).toLocaleString()}`

type Mode = 'current' | 'equal'

export function Rebalance({ account }: { account: Account }) {
  const [targets, setTargets] = useLocalState<Record<string, number>>(`tools.rebalance.targets.${account}`, {})
  const [cash, setCash] = useLocalState<number>(`tools.rebalance.cash.${account}`, 0)
  const [noSell, setNoSell] = useLocalState<boolean>('tools.rebalance.nosell', false)
  const [held, setHeld] = useState<Position[] | null>(null)
  useEffect(() => {
    getPositions(account)
      .then((ps) => setHeld(ps.filter((p) => p.qty > 0 && (p.market_val ?? 0) > 0 && (p.current_price ?? 0) > 0)))
      .catch(() => setHeld([]))
  }, [account])

  const rows = useMemo(() => [...(held ?? [])].sort((a, b) => (b.market_val ?? 0) - (a.market_val ?? 0)), [held])
  const value = rows.reduce((s, p) => s + (p.market_val ?? 0), 0)
  const total = value + Math.max(0, cash)
  const cur = (p: Position) => ((p.market_val ?? 0) / Math.max(value, 1)) * 100
  // untouched names keep today's exact weight, so an untouched plan trades nothing
  const tgt = (p: Position) => targets[p.code] ?? cur(p)
  const sumT = rows.reduce((s, p) => s + tgt(p), 0)
  const fill = (m: Mode) =>
    setTargets(Object.fromEntries(rows.map((p) => [p.code, m === 'equal' ? Math.round((1000 / rows.length)) / 10 : Math.round(cur(p) * 10) / 10])))

  const plan = rows.map((p) => {
    const price = p.current_price as number
    const want = (tgt(p) / Math.max(sumT, 1e-9)) * total // normalised so the targets always add to 100%
    let diff = want - (p.market_val ?? 0)
    if (noSell && diff < 0) diff = 0
    // nearest whole share; under half a share off isn't worth an order
    const shares = diff >= 0 ? Math.round(diff / price) : -Math.min(p.qty, Math.round(-diff / price))
    return { p, want, shares, trade: shares * price }
  })
  // with "no selling", new cash only goes as far as it goes: scale the buys down to it
  const buys = plan.filter((x) => x.shares > 0).reduce((s, x) => s + x.trade, 0)
  const sells = -plan.filter((x) => x.shares < 0).reduce((s, x) => s + x.trade, 0)
  const scale = noSell && buys > cash && buys > 0 ? Math.max(0, cash) / buys : 1
  const final = plan.map((x) => (x.shares > 0 && scale < 1 ? { ...x, shares: Math.floor((x.shares * scale)), trade: Math.floor(x.shares * scale) * (x.p.current_price as number) } : x))
  const net = final.reduce((s, x) => s + x.trade, 0)
  const priv = account === 'real' ? { 'data-private': true } : {}

  if (held === null) return <div className="h-40 animate-pulse rounded-2xl bg-surface" />
  if (!rows.length) return <p className="rounded-2xl border border-hairline bg-surface p-5 text-[13px] text-ink-muted">No open {account} positions to rebalance.</p>

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section className="ui-rise space-y-4 rounded-2xl border border-hairline bg-surface p-4">
        <Field label="New Cash To Add" value={cash} onChange={(v) => setCash(v)} prefix="$" step={500} help="Money you're putting in now. It goes to the underweight names first, so you sell less." />
        <label className="flex cursor-pointer items-start gap-2 text-[12.5px] text-ink-2">
          <input type="checkbox" checked={noSell} onChange={(e) => setNoSell(e.target.checked)} className="mt-0.5 accent-[color:var(--color-brand)]" />
          <span>
            <b className="text-ink">Buy only, never sell</b>
            <span className="block text-[11.5px] text-ink-muted">Rebalance with the new cash alone (no taxable sells); it gets as close as the cash allows.</span>
          </span>
        </label>
        <div className="space-y-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Start Targets From</span>
          <div className="flex gap-2">
            {(['current', 'equal'] as const).map((m) => (
              <button key={m} type="button" onClick={() => fill(m)} className="cursor-pointer rounded-full border border-edge px-3 py-1 text-[12px] font-semibold text-ink-2 transition hover:border-brand/50 hover:text-ink">
                {m === 'current' ? 'Today’s Weights' : 'Equal Weight'}
              </button>
            ))}
          </div>
        </div>
        <p className={`text-[12px] ${Math.abs(sumT - 100) < 0.05 ? 'text-ink-muted' : 'text-warn'}`}>
          Targets add to <b className="tabular-nums">{sumT.toFixed(1)}%</b>
          {Math.abs(sumT - 100) >= 0.05 && ': they are scaled to 100% for the plan.'}
        </p>
      </section>

      <section className="ui-rise order-first space-y-3 lg:order-none" style={{ animationDelay: '60ms' }} {...priv}>
        <div className="relative overflow-hidden rounded-2xl border bg-surface p-4" style={{ borderColor: `${COLOR}55` }}>
          <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">The Plan</span>
            <span className="text-[13px] text-ink-2">
              Buy <b className="tabular-nums text-up">{usd(final.filter((x) => x.trade > 0).reduce((s, x) => s + x.trade, 0))}</b> · Sell{' '}
              <b className="tabular-nums text-down">{usd(scale < 1 ? 0 : sells)}</b> · Net cash <b className="tabular-nums text-ink">{usd(-net)}</b>
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
                  <th className="py-1 font-semibold">Stock</th>
                  <th className="py-1 font-semibold">Now</th>
                  <th className="py-1 font-semibold">Target %</th>
                  <th className="py-1 text-right font-semibold">Trade</th>
                  <th className="py-1 text-right font-semibold">$</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline/60">
                {final.map(({ p, shares, trade }) => {
                  const w = cur(p)
                  const t = tgt(p)
                  return (
                    <tr key={p.code}>
                      <td className="py-1.5">
                        <a href={stockHref(p.code, account)} className="font-semibold text-ink ticker-link">{displayCode(p.code)}</a>
                      </td>
                      <td className="py-1.5">
                        <span className="flex items-center gap-2">
                          <span className="relative hidden h-1.5 w-20 overflow-hidden rounded-full bg-page/70 sm:block">
                            <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, w)}%`, background: `${COLOR}aa` }} />
                            <span className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${Math.min(100, (t / Math.max(sumT, 1e-9)) * 100)}%` }} title="target" />
                          </span>
                          <span className="tabular-nums text-ink-2">{w.toFixed(1)}%</span>
                        </span>
                      </td>
                      <td className="py-1.5">
                        <input
                          type="number"
                          min={0}
                          step={0.5}
                          value={Math.round(t * 10) / 10}
                          onChange={(e) => setTargets({ ...Object.fromEntries(rows.map((x) => [x.code, tgt(x)])), [p.code]: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-16 rounded-md border border-edge bg-page px-2 py-0.5 tabular-nums text-ink sm:w-20"
                          aria-label={`${displayCode(p.code)} target weight`}
                        />
                      </td>
                      <td className={`py-1.5 text-right font-semibold tabular-nums ${shares > 0 ? 'text-up' : shares < 0 ? 'text-down' : 'text-ink-muted'}`}>
                        {shares > 0 ? `Buy ${shares}` : shares < 0 ? `Sell ${-shares}` : 'Hold'}
                      </td>
                      <td className="py-1.5 text-right tabular-nums text-ink-2">{trade ? usd(Math.abs(trade)) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-ink-muted">
            Whole shares at the live price, so it lands near (not exactly on) the targets. A plan only: place the orders yourself.
          </p>
        </div>
      </section>
    </div>
  )
}
