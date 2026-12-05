import { useEffect, useMemo, useRef, useState } from 'react'
import { getCashFlow } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { useLocalState } from '../../hooks/usePersistentState'
import { usePnlFmt } from '../../lib/currency'
import { displayCode } from '../../lib/format'
import { hideRealAmounts, requestRealReveal, useRealShown } from '../../lib/privacy'
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts'
import { stockHref } from '../../hooks/useHashRoute'
import type { Account, Position } from '../../types'
import { TOGGLE_PILL } from '../ui/Disclosure'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'

/** How much of the money you DEPOSITED sits in each stock: its cost (what you
 *  put in) ÷ your net deposits from the cash-flow ledger
 *  (services/cash_flow_service.py). $1k of NVDA on $10k deposited = 10%,
 *  whatever NVDA is worth today - the donut above shows today's value mix.
 *
 *  Drawn as a pie (the owner asked for one over the treemap, 2026-11-17): a
 *  slice is its share of your deposits, labelled outside, its colour how it
 *  has done since you put the money in (red, neutral, green); every stock is
 *  in the legend beside it. The Table view keeps the exact numbers. */
interface Row {
  code: string
  cost: number
  value: number
  share: number
  now: number
  change: number
  ofHoldings: number | null
}

/** tile fill: neutral near 0, deeper red / green the further it has moved */
function tileFill(change: number) {
  const m = Math.min(1, Math.abs(change) / 0.4)
  if (Math.abs(change) < 0.02) return 'color-mix(in oklab, var(--color-edge) 70%, var(--color-surface))'
  const tok = change > 0 ? 'var(--color-up)' : 'var(--color-down)'
  return `color-mix(in oklab, ${tok} ${Math.round(22 + m * 48)}%, var(--color-surface))`
}

export function DepositAllocation({
  account,
  positions,
  cash = null,
  totalAssets = null,
}: {
  account: Account
  positions: Position[] | null
  cash?: number | null
  totalAssets?: number | null
}) {
  const { fmt, cur } = usePnlFmt()
  const realShown = useRealShown()
  const show = account !== 'real' || realShown
  const flow = usePolling(() => getCashFlow(account), 300_000, [account])
  const deposits = flow.data?.net_deposits_usd ?? null
  const fx = flow.data?.usd_sgd ?? 1.3
  const [view, setView] = useLocalState<'map' | 'table'>('account.depositView', 'map')
  const [picked, setPicked] = useState<string | null>(null)

  const rows = useMemo<Row[]>(() => {
    if (!positions || !deposits) return []
    const usd = (v: number, c: string | null) => (c === 'SGD' ? v / fx : v)
    const list = positions
      .filter((p) => p.qty > 0 && p.cost_price != null)
      .map((p) => ({ code: p.code, cost: usd((p.cost_price as number) * p.qty, p.currency), value: usd(p.market_val ?? 0, p.currency) }))
    const held = list.reduce((s, r) => s + r.value, 0)
    return list
      .map((r) => ({
        ...r,
        share: r.cost / deposits,
        now: r.value / deposits,
        change: r.cost > 0 ? r.value / r.cost - 1 : 0,
        ofHoldings: held > 0 ? r.value / held : null,
      }))
      .sort((a, b) => b.cost - a.cost)
  }, [positions, deposits, fx])

  if (flow.data === null && !flow.error) return <SkeletonBar className="h-72 w-full" />
  const money = (v: number) => (show ? fmt(v) : '••••')
  const invested = rows.reduce((s, r) => s + r.cost, 0)
  const used = deposits ? invested / deposits : 0
  const big = rows.filter((r) => r.share >= 0.2)
  const sel = rows.find((r) => r.code === picked) ?? null

  return (
    // data-money-only: the Real mask hides only the [data-money] amounts here;
    // the shares (%) are the point of the card and stay readable
    <section data-money-only className="ui-rise overflow-hidden rounded-2xl border border-hairline bg-surface">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3 p-4 sm:p-5">
        <div className="w-full min-w-0 sm:w-auto sm:flex-1">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-2">
            Share of Your Deposits
            <InfoTip
              content={
                "**Of Deposits**: what you put into a stock (average cost × shares) ÷ the money you deposited. $1k of NVDA on $10k deposited = 10%, whatever NVDA is worth today.\n**Slice size**: that share.\n**Slice colour**: how the stock has done since you put the money in - deeper green / red = a bigger move.\n**Net Deposits**: deposits minus withdrawals, from the account's cash-flow history."
              }
            />
          </h3>
          {deposits ? (
            <MoneySplit deposits={deposits} invested={invested} cash={cash} totalAssets={totalAssets} used={used} money={money} stocks={rows.length} big={big.map((r) => displayCode(r.code))} />
          ) : (
            <p className="mt-1 text-[12.5px] text-ink-muted">No deposit history for this account yet - it comes from the cash-flow sync (Account → Funding).</p>
          )}
        </div>
        <div className="order-first flex w-full items-center justify-end gap-2 sm:order-none sm:w-auto">
          {deposits ? (
            <div className="flex rounded-full border border-hairline bg-page p-0.5 text-[11.5px] font-semibold" role="tablist">
              {(['map', 'table'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-full px-3 py-1 transition ${view === v ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'}`}
                >
                  {v === 'map' ? 'Pie' : 'Table'}
                </button>
              ))}
            </div>
          ) : null}
          {account === 'real' && (
            <button type="button" onClick={() => (realShown ? hideRealAmounts() : requestRealReveal())} className={`${TOGGLE_PILL} py-1 pr-2.5 text-[11px]`}>
              {show ? 'Hide' : 'Show'} {cur}
            </button>
          )}
        </div>
      </div>

      {deposits && rows.length > 0 && (
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          {view === 'map' ? (
            <>
              <DepositPie rows={rows} used={used} picked={picked} onPick={(c) => setPicked((p) => (p === c ? null : c))} />
              {/* the picked tile's figures (tap / hover) - else the scale */}
              <div className="mt-3 flex min-h-[2.25rem] flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px]">
                {sel ? (
                  <>
                    <a href={stockHref(sel.code, account)} className="ticker-link text-[13px] font-bold">
                      {displayCode(sel.code)}
                    </a>
                    <span className="text-ink-muted">
                      Put in <b data-money className="tabular-nums text-ink-2">{money(sel.cost)}</b> · <b className="tabular-nums text-ink">{pct(sel.share)}</b> of deposits
                    </span>
                    <span className="text-ink-muted">
                      Now <b data-money className="tabular-nums text-ink-2">{money(sel.value)}</b> ·{' '}
                      <b className={`tabular-nums ${sel.change >= 0 ? 'text-up' : 'text-down'}`}>{pct(sel.now)}</b>
                    </span>
                    <span className="text-ink-muted">
                      <b className="tabular-nums text-ink-2">{pct(sel.ofHoldings)}</b> of holdings
                    </span>
                  </>
                ) : (
                  <span className="text-[11px] text-ink-muted">Slice = share of your deposits · colour = gain or loss since you put it in · tap a slice or a stock for its figures</span>
                )}
              </div>
            </>
          ) : (
            <DepositTable rows={rows} money={money} account={account} />
          )}
        </div>
      )}
    </section>
  )
}

const pct = (v: number | null | undefined) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`)
const chg = (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`

/** The pie: slices labelled outside ("NFLX 13.0%") where there's room, put-
 *  to-work in the middle, and a legend of every stock beside it (the small
 *  slices are read there). Tap a slice or a legend chip to pick it. */
function DepositPie({ rows, used, picked, onPick }: { rows: Row[]; used: number; picked: string | null; onPick: (code: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const narrow = w > 0 && w < 440
  const outer = narrow ? Math.min(118, w / 2 - 70) : 132
  // stable between renders: a new array each render (a tap, a poll) restarted
  // the slice animation, which could leave the ring and labels blank
  const data = useMemo(() => rows.map((r) => ({ name: r.code, value: r.cost, r })), [rows])
  // outside labels for slices big enough to carry one without colliding
  const label = (props: { cx: number; cy: number; midAngle: number; outerRadius: number; payload: { r: Row } }) => {
    const { cx, cy, midAngle, outerRadius, payload } = props
    const r = payload.r
    if (r.share < 0.028) return null
    const rad = Math.PI / 180
    const x = cx + (outerRadius + 16) * Math.cos(-midAngle * rad)
    const y = cy + (outerRadius + 16) * Math.sin(-midAngle * rad)
    const anchor = x > cx ? 'start' : 'end'
    return (
      <text x={x} y={y} textAnchor={anchor} dominantBaseline="central" className="tabular-nums">
        <tspan className="fill-ink text-[12px] font-bold">{displayCode(r.code)}</tspan>
        <tspan className="fill-ink-2 text-[12px]" dx="5">
          {pct(r.share)}
        </tspan>
      </text>
    )
  }
  return (
    <div className="grid items-center gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div ref={ref} className="relative h-[340px] min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius={outer * 0.58}
              outerRadius={outer}
              paddingAngle={1.2}
              startAngle={90}
              endAngle={-270}
              stroke="var(--color-surface)"
              strokeWidth={2}
              label={narrow ? false : (label as never)}
              labelLine={narrow ? false : { stroke: 'var(--color-edge)' }}
              isAnimationActive={false}
              onClick={(d: { name?: string }) => d?.name && onPick(d.name)}
            >
              {data.map((d) => (
                <Cell
                  key={d.name}
                  fill={tileFill(d.r.change)}
                  style={{ cursor: 'pointer', outline: 'none', filter: picked === d.name ? 'brightness(1.45)' : undefined }}
                  stroke={picked === d.name ? 'var(--color-ink)' : 'var(--color-surface)'}
                />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        {/* the middle: how much of your deposits is invested */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[26px] font-bold leading-none tabular-nums text-ink">{pct(used)}</span>
          <span className="mt-1 text-[11px] text-ink-muted">of deposits invested</span>
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <button
            key={r.code}
            type="button"
            onClick={() => onPick(r.code)}
            className={`flex min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition ${
              picked === r.code ? 'border-ink/60 bg-edge/60' : r.share >= 0.2 ? 'border-warn/60 bg-page/40' : 'border-hairline/70 bg-page/40 hover:border-edge'
            }`}
          >
            <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: tileFill(r.change) }} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-1">
                <span className="truncate text-[12.5px] font-bold text-ink">{displayCode(r.code)}</span>
                <span className="text-[12.5px] font-bold tabular-nums text-ink">{pct(r.share)}</span>
              </span>
              <span className={`block text-[10.5px] tabular-nums ${r.change >= 0 ? 'text-up' : 'text-down'}`}>
                {r.change >= 0 ? '▲' : '▼'} {chg(r.change)} since bought
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

function DepositTable({ rows, money, account }: { rows: Row[]; money: (v: number) => string; account: Account }) {
  const top = Math.max(0.0001, ...rows.map((r) => r.share))
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[28rem] text-[12.5px]">
        <thead>
          <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
            <th className="pb-1.5 font-medium">Stock</th>
            <th className="pb-1.5 text-right font-medium">Put In</th>
            <th className="pb-1.5 pl-3 font-medium">Of Deposits</th>
            <th className="pb-1.5 text-right font-medium">Now</th>
            <th className="pb-1.5 text-right font-medium">Of Holdings</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code} className="border-t border-hairline/70">
              <td className="py-1.5 font-semibold text-ink">
                <a href={stockHref(r.code, account)} className="ticker-link">
                  {displayCode(r.code)}
                </a>
              </td>
              <td className="py-1.5 text-right tabular-nums text-ink-2" data-money>
                {money(r.cost)}
              </td>
              <td className="py-1.5 pl-3">
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-page sm:w-32">
                    <div className={`h-full rounded-full ${r.share >= 0.2 ? 'bg-warn' : 'bg-brand'}`} style={{ width: `${(r.share / top) * 100}%` }} />
                  </div>
                  <span className={`font-semibold tabular-nums ${r.share >= 0.2 ? 'text-warn' : 'text-ink'}`}>{pct(r.share)}</span>
                </div>
              </td>
              <td className={`py-1.5 text-right tabular-nums ${r.now > r.share ? 'text-up' : r.now < r.share ? 'text-down' : 'text-ink-2'}`}>{pct(r.now)}</td>
              <td className="py-1.5 text-right tabular-nums text-ink-muted">{pct(r.ofHoldings)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Where your money is (2026-11-17: "100% put to work" read as "no cash
 *  left"). Two headline figures - deposits invested, cash ready - over one
 *  stacked bar of everything you have to work with (invested at cost + cash),
 *  with a marker where your deposits end: cash past that marker is profit
 *  you have banked, not money you put in. */
function MoneySplit({
  deposits,
  invested,
  cash,
  totalAssets,
  used,
  money,
  stocks,
  big,
}: {
  deposits: number
  invested: number
  cash: number | null
  totalAssets: number | null
  used: number
  money: (v: number) => string
  stocks: number
  big: string[]
}) {
  const c = Math.max(0, cash ?? 0)
  const whole = invested + c
  // cash as a share of TOTAL ASSETS - the same base as the Account Snapshot
  const cashShare = totalAssets ? (c / totalAssets) * 100 : whole > 0 ? (c / whole) * 100 : 0
  const invPct = whole > 0 ? invested / whole : 0
  const depMark = whole > 0 ? Math.min(1, deposits / whole) : 1
  const profitCash = Math.max(0, Math.min(c, invested + c - deposits))
  return (
    <div className="mt-2 space-y-2.5">
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        <div>
          <p className="text-[32px] font-bold leading-none tabular-nums text-ink">{(used * 100).toFixed(1)}%</p>
          <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink-muted">
            <span className="h-2 w-2 rounded-full bg-brand" /> of your deposits invested (at cost)
          </p>
        </div>
        {cash != null && (
          <div>
            <p className="text-[32px] font-bold leading-none tabular-nums text-up">{cashShare.toFixed(1)}%</p>
            <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink-muted">
              <span className="h-2 w-2 rounded-full bg-up" /> of your account is cash · <b data-money className="tabular-nums text-ink-2">{money(c)}</b>
            </p>
          </div>
        )}
      </div>
      <div className="relative max-w-3xl pt-1">
        <div className="flex h-3 overflow-hidden rounded-full bg-page">
          <div className="h-full bg-gradient-to-r from-brand/70 to-brand" style={{ width: `${invPct * 100}%` }} />
          <div className="h-full bg-gradient-to-r from-up/60 to-up" style={{ width: `${(1 - invPct) * 100}%` }} />
        </div>
        {/* where your deposits end: anything right of it is profit */}
        <span className="absolute top-0 h-5 w-0.5 -translate-x-1/2 rounded bg-ink" style={{ left: `${depMark * 100}%` }} title="Your deposits end here" />
      </div>
      <p className="max-w-3xl text-[11.5px] leading-snug text-ink-muted">
        Net deposited <b data-money className="tabular-nums text-ink-2">{money(deposits)}</b> (the white marker) · {stocks} stocks
        {profitCash > 0 && (
          <>
            {' '}· <span className="text-up">
              {used >= 0.98 ? "your deposits are all in stocks, so the cash came from your profits (realized P&L, dividends, vouchers)" : "part of the cash is deposits not yet invested"}
            </span>
          </>
        )}
        {big.length > 0 && (
          <>
            {' '}· <span className="text-warn">{big.join(', ')} over 20%</span>
          </>
        )}
      </p>
    </div>
  )
}
