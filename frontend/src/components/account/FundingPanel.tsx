import { useMemo, useState } from 'react'
import { getCashFlow } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { useCurrency } from '../../lib/currency'
import type { Account, CashFlowKind, CashFlowSummary } from '../../types'
import { FilterPills } from '../ui/FilterPills'
import { ShowMoreButton, useShowMore } from '../ui/ShowMore'
import { SkeletonBar } from '../ui/Skeleton'
import { StatTile } from '../ui/StatTile'
import { InfoTip } from '../ui/Tooltip'

/** What each ledger kind is called, and its chip colour. */
const KIND: Record<CashFlowKind, { label: string; color: string }> = {
  deposit: { label: 'Deposit', color: '#0ca30c' },
  withdrawal: { label: 'Withdrawal', color: '#d03b3b' },
  fx: { label: 'FX', color: '#3987e5' },
  dividend: { label: 'Dividend', color: '#22d3ee' },
  tax: { label: 'Tax', color: '#c084d8' },
  interest: { label: 'Interest', color: '#f0739b' },
  coupon: { label: 'Voucher', color: '#e9967a' },
  fund_sub: { label: 'Fund In', color: '#8fb8ff' },
  fund_redeem: { label: 'Fund Out', color: '#8fb8ff' },
  transfer: { label: 'Transfer', color: '#898781' },
  trade: { label: 'Trade', color: '#898781' },
  other: { label: 'Other', color: '#898781' },
}
const FILTERS: { value: string; label: string; kinds: CashFlowKind[] | null }[] = [
  { value: 'all', label: 'All', kinds: null },
  { value: 'funding', label: 'Deposits', kinds: ['deposit', 'withdrawal'] },
  { value: 'fx', label: 'FX', kinds: ['fx'] },
  { value: 'income', label: 'Dividends & Tax', kinds: ['dividend', 'tax'] },
  { value: 'interest', label: 'Interest', kinds: ['interest'] },
  { value: 'coupon', label: 'Vouchers', kinds: ['coupon'] },
  { value: 'funds', label: 'Funds', kinds: ['fund_sub', 'fund_redeem'] },
]

const money = (v: number, cur = 'USD', signed = false) =>
  `${signed && v > 0 ? '+' : v < 0 ? '−' : ''}${cur === 'SGD' ? 'S$' : cur === 'USD' ? 'US$' : `${cur} `}${Math.abs(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
const sumOf = (t: Record<string, number> | undefined, cur: string) => t?.[cur] ?? 0
const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-US', { month: 'short', year: '2-digit' })

/** Account page: the funding record from moomoo's cash-flow ledger —
 *  deposits, FX, dividends net of US withholding tax, margin interest,
 *  vouchers and money-market fund moves. The ledger is read one clearing
 *  date per call, so the first visit starts a background backfill and the
 *  panel fills in as it walks forward. */
export function FundingPanel({ account }: { account: Account }) {
  // poll fast while the backfill runs, gently once it's done
  const [fast, setFast] = useState(true)
  const cf = usePolling<CashFlowSummary>(
    async () => {
      const r = await getCashFlow(account)
      setFast(r.running)
      return r
    },
    fast ? 8_000 : 300_000,
    [account, fast],
  )
  const [filter, setFilter] = useState('all')
  const { display: cur, rate } = useCurrency()
  const d = cf.data
  const kinds = FILTERS.find((f) => f.value === filter)?.kinds ?? null
  const list = useMemo(() => (d?.recent ?? []).filter((r) => !kinds || kinds.includes(r.kind)), [d, kinds])
  const more = useShowMore(list, 8, filter)
  // Deposits by Month: newest first, the last 10 shown (owner, 2026-11-17)
  const monthsDesc = useMemo(
    () => (d?.monthly ?? []).filter((m) => (m.deposit ?? 0) || (m.withdrawal ?? 0)).slice().sort((a, b) => b.month.localeCompare(a.month)),
    [d],
  )
  const depMore = useShowMore(monthsDesc, 10, 'dep')

  if (cf.error) return null // paper accounts have no cash-flow ledger
  if (!d) return <SkeletonBar className="h-40 w-full" />
  if (!d.rows && !d.running && !d.synced_through) return null

  const t = d.totals
  const sgdIn = sumOf(t.deposit, 'SGD') + sumOf(t.withdrawal, 'SGD')
  const usdIn = sumOf(t.deposit, 'USD') + sumOf(t.withdrawal, 'USD')
  // Totals in the app's display currency (sidebar USD / SGD): each currency's
  // own amounts as booked, the other converted at the app rate. SGD deposits
  // read as the dollars actually sent, not converted there and back.
  const fx = rate || d.usd_sgd || 1
  const inCur = (x: Record<string, number> | undefined) =>
    cur === 'SGD' ? sumOf(x, 'SGD') + sumOf(x, 'USD') * fx : sumOf(x, 'USD') + sumOf(x, 'SGD') / fx
  const fromUsd = (v: number) => (cur === 'SGD' ? v * fx : v)
  const divNet = inCur(t.dividend) + inCur(t.tax)
  const interest = inCur(t.interest)
  const vouchers = inCur(t.coupon)
  const netDep = cur === 'SGD' ? sgdIn + usdIn * fx : d.net_deposits_usd
  const fundsUsd = -(sumOf(t.fund_sub, 'USD') + sumOf(t.fund_redeem, 'USD'))
  const fundsSgd = -(sumOf(t.fund_sub, 'SGD') + sumOf(t.fund_redeem, 'SGD'))
  const months = monthsDesc
  const maxDep = Math.max(1, ...months.map((m) => Math.abs((m.deposit ?? 0) + (m.withdrawal ?? 0))))
  const maxDiv = Math.max(0.01, ...d.dividends_by_stock.map((x) => x.usd))

  // backfill progress: how far through the account's life the read has got
  const start = d.first_date ? new Date(d.first_date).getTime() : 0
  const at = d.synced_through ? new Date(d.synced_through).getTime() : start
  const progress = start ? Math.min(1, (at - start) / Math.max(1, Date.now() - start)) : 0

  return (
    <section className="space-y-4 rounded-xl border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Funding &amp; Income
          <InfoTip content="From moomoo's cash-flow ledger: every deposit, currency exchange, dividend and its US withholding tax, margin interest, voucher and money-market fund move. Net deposits are also the base of the Account Growth %, and dividends net of tax minus interest count in its P&L." />
        </h3>
        <span className="ml-auto text-[11.5px] text-ink-muted">
          {d.running ? (
            <span className="flex items-center gap-2">
              Reading history · {d.synced_through ?? d.first_date ?? '…'}
              <span className="h-1.5 w-24 overflow-hidden rounded-full bg-edge">
                <span className="block h-full rounded-full bg-brand transition-[width] duration-700" style={{ width: `${Math.max(3, progress * 100)}%` }} />
              </span>
            </span>
          ) : d.last_error ? (
            <span className="text-warn" title={d.last_error}>
              Paused at {d.synced_through} · retries on the next visit
            </span>
          ) : (
            d.synced_through && <>Up to date · {d.synced_through}</>
          )}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-5 md:gap-3">
        <StatTile
          label="Net Deposits"
          value={netDep != null ? money(netDep, cur) : '—'}
          hint={
            cur === 'SGD'
              ? `≈ ${d.net_deposits_usd != null ? money(d.net_deposits_usd) : '—'} at each day's rate · ${d.counts.deposit ?? 0} deposits`
              : `${sgdIn ? money(sgdIn, 'SGD') : ''}${sgdIn && usdIn ? ' + ' : ''}${usdIn ? money(usdIn) : ''} · ${d.counts.deposit ?? 0} deposits`
          }
          dense
        />
        <StatTile label="Dividends" value={money(divNet, cur, true)} tone={divNet > 0 ? 'up' : 'neutral'} hint={`after ${money(Math.abs(inCur(t.tax)), cur)} US tax`} dense />
        <StatTile label="Interest" value={money(interest, cur, true)} tone={interest < 0 ? 'down' : interest > 0 ? 'up' : 'neutral'} hint="yield income − margin interest" dense />
        <StatTile label="Vouchers" value={money(vouchers, cur, true)} tone={vouchers > 0 ? 'up' : 'neutral'} hint={`${d.counts.coupon ?? 0} received`} dense />
        <StatTile
          label="Money-Market Funds"
          value={fundsSgd || fundsUsd ? [fundsSgd ? money(fundsSgd, 'SGD') : '', fundsUsd ? money(fundsUsd) : ''].filter(Boolean).join(' · ') : '—'}
          hint="net subscribed"
          dense
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-hairline bg-page/40 p-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Deposits by Month ({cur === 'SGD' ? 'S$' : 'US$'})</p>
          {months.length === 0 ? (
            <p className="py-4 text-xs text-ink-muted">{d.running ? 'Filling in…' : 'No deposits found.'}</p>
          ) : (
            <ul className="space-y-1.5">
              {depMore.shown.map((m, i) => {
                const v = (m.deposit ?? 0) + (m.withdrawal ?? 0)
                const year = m.month.slice(0, 4)
                // a year divider where the year changes, and January marked,
                // so the turn of the year stands out (owner, 2026-11-17)
                const newYear = i === 0 || depMore.shown[i - 1].month.slice(0, 4) !== year
                const jan = m.month.endsWith('-01')
                return (
                  <li key={m.month}>
                    {newYear && (
                      <p className={`mb-1.5 flex items-center gap-2 text-[11px] font-bold tabular-nums text-brand ${i ? 'mt-3' : ''}`}>
                        <span className="rounded-full border border-brand/50 bg-brand/10 px-2 py-px">{year}</span>
                        <span className="h-px flex-1 bg-brand/25" />
                      </p>
                    )}
                  <div className={`grid grid-cols-[3.5rem_minmax(0,1fr)_6.5rem] items-center gap-2 rounded-md text-[12px] tabular-nums ${jan ? '-mx-1 bg-brand/10 px-1 py-0.5' : ''}`}>
                    <span className={jan ? 'font-bold text-brand' : 'text-ink-muted'}>{monthLabel(m.month)}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-edge/50">
                      <span
                        className={`block h-full rounded-full ${v >= 0 ? 'bg-up' : 'bg-down'}`}
                        style={{ width: `${Math.max(2, (Math.abs(v) / maxDep) * 100)}%` }}
                      />
                    </span>
                    <span className={`text-right font-medium ${v >= 0 ? 'text-ink' : 'text-down'}`}>{money(fromUsd(v), cur, true)}</span>
                  </div>
                  </li>
                )
              })}
            </ul>
          )}
          <ShowMoreButton extra={depMore.extra} open={depMore.open} onToggle={depMore.toggle} noun="months" className="mt-2" />
        </div>
        <div className="min-w-0 rounded-xl border border-hairline bg-page/40 p-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Dividends by Stock ({cur === 'SGD' ? 'S$' : 'US$'}, before tax)</p>
          {d.dividends_by_stock.length === 0 ? (
            <p className="py-4 text-xs text-ink-muted">{d.running ? 'Filling in…' : 'No dividends yet.'}</p>
          ) : (
            <ul className="space-y-1.5">
              {d.dividends_by_stock.slice(0, 10).map((x) => (
                <li key={x.name} className="grid grid-cols-[4rem_minmax(0,1fr)_5rem] items-center gap-2 text-[12px] tabular-nums">
                  <span className="truncate font-semibold text-ink">{x.name}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-edge/50">
                    <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (x.usd / maxDiv) * 100)}%`, background: KIND.dividend.color }} />
                  </span>
                  <span className="text-right font-medium text-ink">{money(fromUsd(x.usd), cur)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <FilterPills label="Show" value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ value: f.value, label: f.label }))} />
        {list.length === 0 ? (
          <p className="px-1 py-3 text-xs text-ink-muted">Nothing here yet.</p>
        ) : (
          <ol className="relative ml-1.5 border-l border-hairline/80 pl-4">
            {more.shown.map((r, i) => {
              const k = KIND[r.kind] ?? KIND.other
              const month = r.date.slice(0, 7)
              const newMonth = i === 0 || more.shown[i - 1].date.slice(0, 7) !== month
              return (
                <li key={`${r.date}-${i}`} className="relative">
                  {newMonth && (
                    <p className={`-ml-4 mb-1.5 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-ink-muted ${i ? 'mt-3' : ''}`}>
                      <span className="-ml-[5px] h-2.5 w-2.5 rounded-full border-2 border-brand bg-surface" />
                      {new Date(`${month}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                    </p>
                  )}
                  <span className="absolute -left-[21px] top-3 h-2 w-2 rounded-full" style={{ background: k.color }} aria-hidden />
                  <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg border border-hairline/60 bg-page/30 px-2.5 py-1.5 text-[12.5px]">
                    <span className="w-12 shrink-0 tabular-nums text-ink-muted">{r.date.slice(5)}</span>
                    <span
                      className="w-20 shrink-0 rounded-full border px-2 py-px text-center text-[10.5px] font-semibold"
                      style={{ color: k.color, borderColor: `${k.color}66`, background: `${k.color}14` }}
                    >
                      {k.label}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ink-2" title={r.remark ?? r.type}>
                      {r.remark || r.type}
                    </span>
                    <span className={`shrink-0 font-semibold tabular-nums ${r.amount >= 0 ? 'text-up' : 'text-ink-2'}`}>{money(r.amount, r.currency, true)}</span>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        <ShowMoreButton extra={more.extra} open={more.open} onToggle={more.toggle} noun="entries" />
      </div>
    </section>
  )
}
