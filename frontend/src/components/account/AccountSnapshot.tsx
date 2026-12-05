import { useState } from 'react'
import { getCashFlow } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { usePnlFmt } from '../../lib/currency'
import { displayCode } from '../../lib/format'
import type { Account, Position } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'

/* The Account Overview's opening panel (2026-11-17): what used to be three
 * thin panels of plain tiles - Balances, P&L and Trades - in one. Total
 * assets as the hero with a holdings / cash bar, the four P&L figures as
 * accented tiles, and the trade record (win rate ring, best, worst, average
 * hold) along the bottom. Amounts carry data-money so the Real mask hides
 * them; the shares (%) stay readable (data-money-only). */

interface TradeLite {
  code: string
  pnl: number
  direction: string
}

export function AccountSnapshot({
  account,
  cash,
  totalAssets,
  marketVal,
  positions,
  realized,
  closed,
  winRate,
  unrealized,
  todayPl,
  total,
  best,
  worst,
  avgHold,
  loading,
}: {
  account: Account
  cash: number | null
  totalAssets: number | null
  marketVal: number | null
  positions: Position[] | null
  realized: number | null
  closed: number | null
  winRate: number | null
  unrealized: number | null
  todayPl: number | null
  total: number | null
  best: TradeLite | null
  worst: TradeLite | null
  avgHold: number | null
  loading: boolean
}) {
  const { fmt, cur } = usePnlFmt()
  const flow = usePolling(() => getCashFlow(account).catch(() => null), 300_000, [account])
  const [showBuild, setShowBuild] = useState(false)
  const deposits = flow.data?.net_deposits_usd ?? null
  const holdings = marketVal ?? (positions ? positions.reduce((s, p) => s + (p.market_val ?? 0), 0) : null)
  const costBasis = positions ? positions.reduce((s, p) => s + (p.cost_price != null && p.qty ? p.cost_price * p.qty : 0), 0) : null
  // ONE rule for every share of the account (2026-11-17): part ÷ total
  // assets - the same base the deposits card uses, so both cash % agree.
  // Whatever is neither stocks nor cash (a money-market fund...) is "Other".
  const whole = totalAssets ?? (holdings ?? 0) + Math.max(0, cash ?? 0)
  const hPct = whole > 0 && holdings != null ? holdings / whole : null
  const cPct = whole > 0 ? Math.max(0, cash ?? 0) / whole : 0
  const oPct = hPct != null ? Math.max(0, 1 - hPct - cPct) : 0
  const other = whole * oPct
  const signed = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmt(v)}`)
  const tone = (v: number | null) => (v == null || v === 0 ? 'text-ink' : v > 0 ? 'text-up' : 'text-down')
  const accent = (v: number | null) => (v == null || v === 0 ? 'bg-edge' : v > 0 ? 'bg-up/70' : 'bg-down/70')
  const unrealPct = unrealized != null && costBasis ? unrealized / costBasis : null
  const hold = avgHold == null ? '—' : avgHold >= 1 ? `${avgHold.toFixed(1)} days` : `${(avgHold * 24).toFixed(1)} hrs`

  if (loading && totalAssets == null) return <SkeletonBar className="h-64 w-full" />

  const pl: { label: string; v: number | null; hint: string; strong?: boolean }[] = [
    { label: "Today's P&L", v: todayPl, hint: 'last session' },
    { label: 'Unrealized', v: unrealized, hint: `${positions?.length ?? 0} open${unrealPct != null ? ` · ${(unrealPct * 100).toFixed(1)}% on cost` : ''}` },
    { label: 'Realized', v: realized, hint: `${closed ?? 0} closed trades` },
    { label: 'Total P&L', v: total, hint: 'realized + unrealized', strong: true },
  ]

  return (
    <section data-private data-money-only className="ui-rise overflow-hidden rounded-2xl border border-hairline bg-surface">
      <div className="grid gap-4 p-4 sm:p-5 @4xl/acct:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* hero: total assets and how it splits */}
        <div className="relative min-w-0 overflow-hidden rounded-xl border border-hairline/70 bg-gradient-to-br from-brand/12 via-page/40 to-page/20 p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Total Assets ({cur})
            <InfoTip content={'**Total Assets**: holdings at today\'s prices + cash, from the broker.\n**Cost Basis**: what the open positions cost (average cost × shares).'} />
          </p>
          {/* tap the total to see how it adds up (hidden until asked - the owner) */}
          <button
            type="button"
            onClick={() => setShowBuild((o) => !o)}
            aria-expanded={showBuild}
            title="How your total adds up from your deposits"
            className="group mt-1 flex items-center gap-2 text-left"
          >
            <span data-money className="text-[34px] font-bold leading-none tabular-nums text-ink sm:text-[40px]">
              {fmt(totalAssets)}
            </span>
            <span className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold transition ${showBuild ? 'border-brand/60 bg-brand/15 text-brand' : 'border-hairline text-ink-muted group-hover:text-ink-2'}`}>
              How It Adds Up {showBuild ? '▴' : '▾'}
            </span>
          </button>
          {hPct != null && (
            <div className="mt-4">
              <div className="flex h-3 overflow-hidden rounded-full bg-page">
                <div className="h-full bg-gradient-to-r from-brand/70 to-brand" style={{ width: `${hPct * 100}%` }} />
                <div className="h-full bg-up/70" style={{ width: `${cPct * 100}%` }} />
                {oPct > 0.001 && <div className="h-full bg-ink-muted/40" style={{ width: `${oPct * 100}%` }} />}
              </div>
              <div className={`mt-2 grid gap-3 text-[12px] ${oPct > 0.001 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                {[
                  { label: 'Holdings', pct: hPct, v: holdings, dot: 'bg-brand' },
                  { label: 'Cash', pct: cPct, v: cash, dot: 'bg-up' },
                  ...(oPct > 0.001 ? [{ label: 'Other', pct: oPct, v: other, dot: 'bg-ink-muted/60' }] : []),
                ].map((x) => (
                  <div key={x.label} className="min-w-0" title={x.label === 'Other' ? 'Total assets not in stocks or cash - e.g. a money-market fund' : undefined}>
                    <p className="flex items-center gap-1.5 whitespace-nowrap text-ink-muted">
                      <span className={`h-2 w-2 rounded-full ${x.dot}`} /> {x.label} <b className="tabular-nums text-ink">{(x.pct * 100).toFixed(1)}%</b>
                    </p>
                    <p data-money className="text-[15px] font-semibold tabular-nums text-ink-2">
                      {fmt(x.v)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
          <p className="mt-3 text-[11.5px] text-ink-muted">
            Cost basis <b data-money className="tabular-nums text-ink-2">{fmt(costBasis)}</b>
          </p>
        </div>

        {/* the four P&L figures */}
        <div className="grid min-w-0 grid-cols-2 gap-2.5">
          {pl.map((t) => (
            <div key={t.label} className={`relative min-w-0 overflow-hidden rounded-xl border bg-page/40 p-3 ${t.strong ? 'border-edge' : 'border-hairline/70'}`}>
              <span className={`absolute inset-y-0 left-0 w-1 ${accent(t.v)}`} aria-hidden />
              <p className="pl-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{t.label}</p>
              <p data-money className={`mt-1 pl-1 font-bold tabular-nums ${tone(t.v)} ${t.strong ? 'text-[24px]' : 'text-[20px]'}`}>
                {signed(t.v)}
              </p>
              <p className="pl-1 text-[11px] text-ink-muted">{t.hint}</p>
            </div>
          ))}
        </div>
      </div>

      {showBuild && deposits != null && totalAssets != null && realized != null && unrealized != null && (
        <TotalBuild deposits={deposits} realized={realized} unrealized={unrealized} total={totalAssets} fmt={fmt} cur={cur} />
      )}

      {/* the trade record strip */}
      <div className="grid grid-cols-2 gap-px border-t border-hairline/70 bg-hairline/60 @3xl/acct:grid-cols-4">
        <div className="flex items-center gap-3 bg-surface px-4 py-3">
          <WinRing rate={winRate} />
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Win Rate</p>
            <p className="text-[12px] text-ink-2">{closed ?? 0} closed trades</p>
          </div>
        </div>
        <Strip label={`Best Trade (${cur})`} value={best ? `+${fmt(best.pnl)}` : '—'} sub={best ? displayCode(best.code) : ''} cls="text-up" />
        <Strip label={`Worst Trade (${cur})`} value={worst ? fmt(worst.pnl) : '—'} sub={worst ? displayCode(worst.code) : ''} cls="text-down" />
        <Strip label="Average Hold" value={hold} sub="entry → exit" cls="text-ink" plain />
      </div>
    </section>
  )
}

function Strip({ label, value, sub, cls, plain }: { label: string; value: string; sub: string; cls: string; plain?: boolean }) {
  return (
    <div className="min-w-0 bg-surface px-4 py-3">
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
      <p {...(plain ? {} : { 'data-money': '' })} className={`whitespace-nowrap text-[18px] font-bold tabular-nums ${cls}`}>
        {value}
      </p>
      <p className="text-[11.5px] font-semibold text-ink-2">{sub}</p>
    </div>
  )
}

function WinRing({ rate }: { rate: number | null }) {
  const r = 19
  const c = 2 * Math.PI * r
  const f = rate ?? 0
  return (
    <svg viewBox="0 0 48 48" className="h-12 w-12 shrink-0" aria-hidden>
      <circle cx="24" cy="24" r={r} fill="none" stroke="var(--color-edge)" strokeWidth="5" />
      <circle
        cx="24"
        cy="24"
        r={r}
        fill="none"
        stroke={f >= 0.5 ? 'var(--color-up)' : 'var(--color-warn)'}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={`${f * c} ${c}`}
        transform="rotate(-90 24 24)"
      />
      <text x="24" y="28.5" textAnchor="middle" className="fill-ink text-[12px] font-bold tabular-nums">
        {rate == null ? '—' : `${Math.round(f * 100)}%`}
      </text>
    </svg>
  )
}

/** How total assets add up from what you deposited (2026-11-17: The owner read
 *  deposits + cash as the total and couldn't find the gap). A waterfall:
 *  deposits, + realized P&L (net of fees), + / − unrealized P&L on what you
 *  hold now, ± everything else the cash-flow ledger books (dividends after
 *  tax, margin interest, vouchers, FX on deposits, trades from before the
 *  order archive) as the remainder, = total assets. */
function TotalBuild({
  deposits,
  realized,
  unrealized,
  total,
  fmt,
  cur,
}: {
  deposits: number
  realized: number
  unrealized: number
  total: number
  fmt: (v: number | null | undefined) => string
  cur: string
}) {
  const other = total - deposits - realized - unrealized
  const steps = [
    { key: 'dep', label: 'Deposits', v: deposits, kind: 'base' as const },
    { key: 'real', label: 'Realized P&L', v: realized, kind: 'step' as const },
    { key: 'unreal', label: 'Unrealized P&L', v: unrealized, kind: 'step' as const },
    { key: 'other', label: 'Income & Other', v: other, kind: 'step' as const },
    { key: 'total', label: 'Total Assets', v: total, kind: 'base' as const },
  ]
  // running level for each floating step
  let level = 0
  const bars = steps.map((st) => {
    if (st.kind === 'base') {
      level = st.v
      return { ...st, from: 0, to: st.v }
    }
    const from = level
    level += st.v
    return { ...st, from, to: level }
  })
  // zoom the axis onto the part that moves: start a little under the lowest level
  const lo = Math.min(...bars.map((b) => Math.min(b.from, b.to)).filter((x) => x > 0)) * 0.9
  const hi = Math.max(...bars.map((b) => Math.max(b.from, b.to))) * 1.01
  const y = (v: number) => ((Math.max(v, lo) - lo) / (hi - lo)) * 100
  const sign = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}`
  return (
    <div className="border-t border-hairline/70 px-4 py-4 sm:px-5">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
        How Your Total Adds Up ({cur})
        <InfoTip
          content={
            '**Deposits**: what you put in, minus withdrawals.\n**Realized P&L**: profit booked on closed trades, after fees.\n**Unrealized P&L**: what the stocks you hold are up or down against their cost right now.\n**Income & Other**: everything else - dividends after tax, margin interest, vouchers, currency exchange on deposits, trades from before the order history.\n**Total Assets**: what you own today at today\'s prices.'
          }
        />
      </p>
      <div className="mt-3 grid grid-cols-5 items-end gap-2">
        {bars.map((b, i) => {
          const top = Math.max(y(b.from), y(b.to))
          const bottom = Math.min(y(b.from), y(b.to))
          const up = b.kind === 'base' || b.v >= 0
          return (
            <div key={b.key} className="flex min-w-0 flex-col items-center">
              <p data-money className={`mb-1 whitespace-nowrap text-[12px] font-bold tabular-nums sm:text-[13px] ${b.kind === 'base' ? 'text-ink' : up ? 'text-up' : 'text-down'}`}>
                {b.kind === 'base' ? fmt(b.v) : sign(b.v)}
              </p>
              <div className="relative h-24 w-full max-w-[5.5rem]">
                <div
                  className={`home-rise-y absolute inset-x-0 rounded-md ${
                    b.kind === 'base' ? (b.key === 'total' ? 'bg-gradient-to-t from-brand/60 to-brand' : 'bg-ink-muted/40') : up ? 'bg-up/75' : 'bg-down/75'
                  }`}
                  style={{ bottom: `${bottom}%`, height: `${Math.max(2, top - bottom)}%`, transformOrigin: 'bottom', animationDelay: `${i * 90}ms` }}
                />
              </div>
              <p className="mt-1.5 text-center text-[10.5px] font-semibold leading-tight text-ink-muted">{b.label}</p>
            </div>
          )
        })}
      </div>
    </div>
  )
}
