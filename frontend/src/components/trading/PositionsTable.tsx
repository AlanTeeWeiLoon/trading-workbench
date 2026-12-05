import { ProtectButton } from '../orders/ManagedExits'
import { openTicket } from '../../lib/orderTicket'
import { useCanWrite } from '../../lib/pwa'
import { useMemo, useState, type ReactNode } from 'react'
import { stockHref } from '../../hooks/useHashRoute'
import { useSort } from '../../hooks/useSort'
import { useTickerTags } from '../../hooks/useTickerTags'
import { usePnlFmt } from '../../lib/currency'
import { hasDilutedCost, useCostBasis, withBasis } from '../../lib/costBasis'
import { accountLabel, displayCode, money } from '../../lib/format'
import type { Account, PaReview, Position } from '../../types'
import { useInWidget } from '../dashboard/widgetContext'
import { SectionToggle, SkeletonBar, SkeletonRows } from '../ui/Skeleton'
import { TickerTagGutter, TickerTags } from '../ui/TickerTags'
import { InfoTip } from '../ui/Tooltip'
import { Th } from '../ui/Th'
import { useLocalState } from '../../hooks/usePersistentState'
import { AnalyzerChip, usePositionReviews } from '../account/AnalyzerChip'

type Row = Position & { pct: number | null; today_pct: number | null }

/** Signed, colored P&L cell (sign carries the meaning; color reinforces it). */
function Pnl({ value }: { value: number | null | undefined }) {
  if (value == null) return <span className="text-ink-muted">—</span>
  const cls = value > 0 ? 'text-up' : value < 0 ? 'text-down' : 'text-ink-2'
  return (
    <span className={cls}>
      {value > 0 ? '+' : ''}
      {money(value)}
    </span>
  )
}

export function PositionsTable({
  positions: raw,
  account,
  error,
}: {
  positions: Position[] | null
  account: Account
  error: string | null
}) {
  const inWidget = useInWidget()
  // Average cost by default; Diluted (moomoo's default) on request — the toggle
  // only appears when some position actually has a different diluted cost.
  const [basis, setBasis] = useCostBasis()
  const anyDiluted = useMemo(() => (raw ?? []).some(hasDilutedCost), [raw])
  const positions = useMemo(() => (raw === null ? null : raw.map((p) => withBasis(p, basis))), [raw, basis])
  const costLabel = basis === 'diluted' && anyDiluted ? 'Diluted Cost' : 'Avg Cost'
  const [openState, setOpen] = useState(true)
  const open = inWidget || openState
  const loading = positions === null && !error
  const { fmt, cur } = usePnlFmt()
  const { tagsFor } = useTickerTags()
  const totalPl = useMemo(
    () =>
      positions === null
        ? null
        : positions.reduce((sum, p) => sum + (p.pl_val ?? 0), 0),
    [positions],
  )
  // Today's P&L total — only when the broker actually reports it (null if none).
  const totalToday = useMemo(() => {
    if (positions === null) return null
    const vals = positions.filter((p) => p.today_pl_val != null)
    return vals.length ? vals.reduce((s, p) => s + (p.today_pl_val ?? 0), 0) : null
  }, [positions])
  const rows = useMemo<Row[] | null>(() => {
    if (positions === null) return null
    return positions.map((p) => {
      const basis = p.cost_price != null && p.qty ? p.cost_price * p.qty : null
      // Day %: today's gain over the position's prior-close value (market value
      // net of today's move). Approximate if shares changed hands today.
      const prior =
        p.market_val != null && p.today_pl_val != null ? p.market_val - p.today_pl_val : null
      return {
        ...p,
        pct: basis && p.pl_val != null ? (p.pl_val / Math.abs(basis)) * 100 : null,
        today_pct:
          prior && p.today_pl_val != null && prior !== 0
            ? (p.today_pl_val / Math.abs(prior)) * 100
            : null,
      }
    })
  }, [positions])
  const sort = useSort<Row>(rows)
  const view = sort.sorted ?? []
  // The list / table (default - the owner prefers it, 2026-11-17) or cards; a widget keeps its compact list
  const [mode, setMode] = useLocalState<'cards' | 'table'>('positions.viewMode', 'table')
  const cards = !inWidget && mode === 'cards'
  const [order, setOrder] = useLocalState<'value' | 'pl' | 'today'>('positions.cardOrder', 'value')
  const held = useMemo(() => (rows ?? []).reduce((s, r) => s + Math.abs(r.market_val ?? 0), 0), [rows])
  const cardRows = useMemo(() => {
    const k = (r: Row) => (order === 'pl' ? (r.pct ?? -1e9) : order === 'today' ? (r.today_pct ?? -1e9) : Math.abs(r.market_val ?? 0))
    return [...(rows ?? [])].sort((a, b) => k(b) - k(a))
  }, [rows, order])
  const reviews = usePositionReviews(account)

  return (
    <section className={inWidget ? '' : 'rounded-xl border border-hairline bg-surface'}>
      <div className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 sm:px-5 ${inWidget ? 'pb-2' : 'py-3 sm:py-4'}`}>
        {inWidget ? (
          <span className="text-xs text-ink-muted">{positions ? `${positions.length} open · ${accountLabel(account)}` : ''}</span>
        ) : (
          <SectionToggle open={open} onToggle={() => setOpen((o) => !o)}>
            Current Positions — {accountLabel(account)}
            {positions && <span className="font-normal text-ink-muted"> ({positions.length})</span>}
          </SectionToggle>
        )}
        {/* Labels shorten on a phone ("Today" / "Unrealized") and the tooltip
            icon drops, so the two totals sit on one tidy line instead of
            wrapping mid-label. */}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          {error && <span className="text-xs text-down">{error}</span>}
          {!inWidget && <ViewToggle mode={mode} onChange={setMode} />}
          {anyDiluted && <BasisToggle basis={basis} onChange={setBasis} />}
          {totalToday != null && (
            <span className="inline-flex items-baseline gap-1 text-xs text-ink-muted">
              <span className="hidden sm:inline-flex">
                <InfoTip
                  side="bottom"
                  align="end"
                  content="Each position's profit or loss over the last trading session (the broker's today_pl_val)."
                />
              </span>
              Today<span className="hidden sm:inline"> ({cur})</span>:{' '}
              <span
                data-money
                className={
                  totalToday > 0 ? 'font-semibold text-up' : totalToday < 0 ? 'font-semibold text-down' : 'text-ink-2'
                }
              >
                {totalToday > 0 ? '+' : ''}
                {fmt(totalToday)}
              </span>
            </span>
          )}
          {totalPl != null && (
            <span className="text-xs text-ink-muted">
              Unrealized<span className="hidden sm:inline"> P&L ({cur})</span>:{' '}
              <span
                data-money
                className={
                  totalPl > 0 ? 'font-semibold text-up' : totalPl < 0 ? 'font-semibold text-down' : 'text-ink-2'
                }
              >
                {totalPl > 0 ? '+' : ''}
                {fmt(totalPl)}
              </span>
            </span>
          )}
        </div>
      </div>
      {/* Phone: an 8-column table is unreadable, so a position becomes a
          tappable row carrying only what you scan for — price, day %, P&L.
          Qty / avg cost / market value are one tap away on the stock page. */}
      {open && cards && (
        <div data-money-only className="px-3 pb-3 sm:px-4 sm:pb-4">
          <div className="mb-2.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
            Sort
            {(
              [
                ['value', 'Value'],
                ['pl', 'P&L %'],
                ['today', 'Today'],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                aria-pressed={order === k}
                onClick={() => setOrder(k)}
                className={`rounded-full border px-2 py-0.5 font-semibold transition ${order === k ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'}`}
              >
                {l}
              </button>
            ))}
          </div>
          {loading ? (
            <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3].map((i) => (
                <SkeletonBar key={i} className="h-36 w-full" />
              ))}
            </div>
          ) : positions !== null && positions.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-muted">No open positions</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {cardRows.map((p, i) => (
                <PositionCard
                  key={p.code}
                  p={p}
                  account={account}
                  weight={held ? Math.abs(p.market_val ?? 0) / held : null}
                  index={i}
                  review={reviews.get(p.code)}
                  tags={<TickerTags tags={tagsFor(p.code)} />}
                />
              ))}
            </div>
          )}
        </div>
      )}
      {open && !cards && (
        <div className="md:hidden">
          {loading && (
            <div className="space-y-2 px-4 pb-3">
              {[0, 1, 2, 3].map((i) => (
                <SkeletonBar key={i} className="h-12 w-full" />
              ))}
            </div>
          )}
          <ul className="divide-y divide-hairline border-t border-hairline">
            {view.map((p) => (
              <li key={p.code}>
                <a
                  href={stockHref(p.code, account)}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 active:bg-page"
                >
                  {/* Two lines each side, baselines matching: ticker/price on
                      top, name/(day % · P&L) beneath — so the numbers form two
                      clean right-aligned columns instead of a tall stack. */}
                  <span className="min-w-0 flex-1">
                    {/* Symbol first, tags trailing. The table's fixed w-10 tag
                        gutter is wrong on a card: it indented the symbol while
                        the name below it stayed flush left, so the two lines
                        didn't line up — and it spent 40px of a 360px screen on
                        a slot most rows leave empty. */}
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-semibold text-ink">{displayCode(p.code)}</span>
                      <TickerTags tags={tagsFor(p.code)} />
                    </span>
                    {p.name && (
                      <span className="mt-0.5 block truncate text-xs text-ink-muted">{p.name}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="block text-sm font-semibold text-ink">
                      {money(p.current_price)}
                    </span>
                    <span className="mt-0.5 flex items-baseline justify-end gap-2 text-xs">
                      {p.today_pct != null && (
                        <span
                          className={
                            p.today_pct > 0 ? 'text-up' : p.today_pct < 0 ? 'text-down' : 'text-ink-2'
                          }
                        >
                          {p.today_pct > 0 ? '+' : ''}
                          {p.today_pct.toFixed(2)}%
                        </span>
                      )}
                      <span className="font-semibold">
                        <Pnl value={p.pl_val} />
                      </span>
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {!loading && positions !== null && positions.length === 0 && (
            <p className="border-t border-hairline px-4 py-6 text-center text-sm text-ink-muted">
              No open positions
            </p>
          )}
        </div>
      )}
      {open && !cards && (
        <div className="hidden overflow-x-auto px-2 pb-2 md:block">
          <table className="w-full text-sm tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-xs text-ink-muted">
                <Th<Row> label="Ticker" k="code" sort={sort} gutter />
                <Th<Row> label="Qty" k="qty" sort={sort} align="right" />
                <Th<Row> label={costLabel} k="cost_price" sort={sort} align="right" />
                <Th<Row> label="Price" k="current_price" sort={sort} align="right" />
                <Th<Row> label="Market Value" k="market_val" sort={sort} align="right" />
                <Th<Row> label="Today P&L" k="today_pl_val" sort={sort} align="right" />
                <Th<Row> label="P&L" k="pl_val" sort={sort} align="right" />
                <Th<Row> label="P&L %" k="pct" sort={sort} align="right" />
                {account === 'paper' && <th className="px-3 py-2 text-right font-medium">Trade</th>}
              </tr>
            </thead>
            <tbody>
              {loading && <SkeletonRows cols={8} rows={6} />}
              {view.map((p) => (
                <tr key={p.code} className="border-t border-hairline">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <TickerTagGutter tags={tagsFor(p.code)} />
                      <a
                        href={stockHref(p.code, account)}
                        className="font-medium ticker-link"
                      >
                        {displayCode(p.code)}
                      </a>
                      {p.name && <span className="ml-0.5 text-xs text-ink-muted">{p.name}</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">{p.qty}</td>
                  <td className="px-3 py-2 text-right">{money(p.cost_price)}</td>
                  <td className="px-3 py-2 text-right">{money(p.current_price)}</td>
                  <td className="px-3 py-2 text-right">{money(p.market_val)}</td>
                  <td className="px-3 py-2 text-right">
                    {p.today_pl_val == null ? (
                      <span className="text-ink-muted">—</span>
                    ) : (
                      <span
                        className={
                          p.today_pl_val > 0 ? 'text-up' : p.today_pl_val < 0 ? 'text-down' : 'text-ink-2'
                        }
                      >
                        {p.today_pl_val > 0 ? '+' : ''}
                        {money(p.today_pl_val)}
                        {p.today_pct != null && (
                          <span className="ml-1 text-[11px] text-ink-muted">
                            {p.today_pct > 0 ? '+' : ''}
                            {p.today_pct.toFixed(2)}%
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Pnl value={p.pl_val} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {p.pct == null ? (
                      <span className="text-ink-muted">—</span>
                    ) : (
                      <span
                        className={p.pct > 0 ? 'text-up' : p.pct < 0 ? 'text-down' : 'text-ink-2'}
                      >
                        {p.pct > 0 ? '+' : ''}
                        {p.pct.toFixed(2)}%
                      </span>
                    )}
                  </td>
                  {account === 'paper' && (
                    <td className="px-3 py-2 text-right">
                      <span className="inline-flex gap-1">
                        <ProtectButton code={p.code} qty={p.qty} cost={p.cost_price} last={p.current_price} />
                        <PositionActions code={p.code} qty={p.qty} price={p.current_price} />
                      </span>
                    </td>
                  )}
                </tr>
              ))}
              {!loading && positions !== null && positions.length === 0 && (
                <tr>
                  <td colSpan={account === 'paper' ? 9 : 8} className="px-3 py-6 text-center text-ink-muted">
                    No open positions
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/** Avg ⇄ Diluted cost switch. Average = what you paid for the shares you hold;
 *  Diluted = moomoo's default, which also spreads earlier realized P&L on the
 *  stock over those shares. Changes cost, P&L and P&L % together. */
function BasisToggle({ basis, onChange }: { basis: 'avg' | 'diluted'; onChange: (b: 'avg' | 'diluted') => void }) {
  const opt = (id: 'avg' | 'diluted', label: string, title: string) => (
    <button
      type="button"
      title={title}
      aria-pressed={basis === id}
      onClick={() => onChange(id)}
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
        basis === id ? 'bg-brand/15 text-brand' : 'text-ink-muted hover:text-ink'
      }`}
    >
      {label}
    </button>
  )
  return (
    <span className="inline-flex items-center rounded-full border border-hairline p-0.5" role="group" aria-label="Cost basis">
      {opt('avg', 'Avg Cost', 'Average cost: what you paid per share for the shares you hold')}
      {opt('diluted', 'Diluted', "Diluted cost (moomoo's default): also spreads earlier realized profit or loss on this stock over the shares you hold")}
    </span>
  )
}

/** Close / reduce / add for one paper position — each opens the shared order
 *  ticket prefilled (close and reduce at market, add at a limit). Long or short:
 *  closing a short is a buy. */
function PositionActions({ code, qty, price }: { code: string; qty: number; price: number | null }) {
  const canWrite = useCanWrite()
  const long = qty > 0
  const held = Math.abs(qty)
  const exit = long ? 'SELL' : 'BUY'
  const btn =
    'cursor-pointer rounded border px-1.5 py-0.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-40'
  return (
    <span className="inline-flex gap-1">
      <button
        type="button"
        disabled={!canWrite}
        title={`Close all ${held} at market (paper)`}
        onClick={() =>
          openTicket({ code, side: exit, source: 'position', shares: held, orderType: 'MARKET', lastPrice: price })
        }
        className={`${btn} border-down/50 text-down hover:bg-down/10`}
      >
        Close
      </button>
      <button
        type="button"
        disabled={!canWrite || held < 2}
        title={`Close half (${Math.floor(held / 2)}) at market (paper)`}
        onClick={() =>
          openTicket({ code, side: exit, source: 'position', shares: Math.floor(held / 2), orderType: 'MARKET', lastPrice: price })
        }
        className={`${btn} border-edge text-ink-2 hover:text-ink`}
      >
        ½
      </button>
      <button
        type="button"
        disabled={!canWrite}
        title="Add to this position (paper)"
        onClick={() => openTicket({ code, side: long ? 'BUY' : 'SELL', source: 'position', lastPrice: price })}
        className={`${btn} border-up/50 text-up hover:bg-up/10`}
      >
        +
      </button>
    </span>
  )
}

function ViewToggle({ mode, onChange }: { mode: 'cards' | 'table'; onChange: (m: 'cards' | 'table') => void }) {
  return (
    <span className="inline-flex items-center rounded-full border border-hairline p-0.5" role="group" aria-label="Positions view">
      {(['cards', 'table'] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => onChange(m)}
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${mode === m ? 'bg-brand/15 text-brand' : 'text-ink-muted hover:text-ink'}`}
        >
          {m === 'cards' ? 'Cards' : 'Table'}
        </button>
      ))}
    </span>
  )
}

/** One holding as a card (2026-11-17, was a table row): P&L % as the
 *  headline with the amount, where the price sits against your cost on one
 *  bar, then shares / value / today, and its weight in your holdings. The
 *  Analyzer verdict rides in the corner. Amounts carry data-money. */
function PositionCard({
  p,
  account,
  weight,
  index,
  review,
  tags,
}: {
  p: Row
  account: Account
  weight: number | null
  index: number
  review: PaReview | undefined
  tags: ReactNode
}) {
  const up = (p.pl_val ?? 0) >= 0
  const gap = p.current_price != null && p.cost_price ? p.current_price / p.cost_price - 1 : null
  const tone = (v: number | null | undefined) => (v == null || v === 0 ? 'text-ink-2' : v > 0 ? 'text-up' : 'text-down')
  return (
    <div
      className={`ui-rise ui-lift relative min-w-0 overflow-hidden rounded-xl border bg-gradient-to-br to-page/30 p-3 ${up ? 'border-up/25 from-up/[0.07]' : 'border-down/25 from-down/[0.07]'}`}
      style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}
    >
      <div className="flex items-start justify-between gap-2">
        <a href={stockHref(p.code, account)} className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="ticker-link text-[16px] font-bold">{displayCode(p.code)}</span>
            {tags}
          </span>
          {p.name && <span className="block truncate text-[11.5px] text-ink-muted">{p.name}</span>}
        </a>
        <AnalyzerChip review={review} account={account} />
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5">
        <span className={`text-[26px] font-bold leading-none tabular-nums ${tone(p.pct)}`}>
          {p.pct == null ? '—' : `${p.pct > 0 ? '+' : ''}${p.pct.toFixed(1)}%`}
        </span>
        <span data-money className={`text-[13px] font-semibold tabular-nums ${tone(p.pl_val)}`}>
          {p.pl_val == null ? '' : `${p.pl_val > 0 ? '+' : ''}${money(p.pl_val)}`}
        </span>
      </div>
      {gap != null && (
        <div className="mt-2.5">
          <div className="relative h-1.5 rounded-full bg-page">
            <div
              className={`absolute top-0 h-full rounded-full ${gap >= 0 ? 'left-1/2 bg-up/70' : 'right-1/2 bg-down/70'}`}
              style={{ width: `${Math.min(50, Math.abs(gap) * 100)}%` }}
            />
            <span className="absolute left-1/2 top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded bg-brand" title="Your cost" />
          </div>
          <p className="mt-1 flex justify-between text-[11px] tabular-nums text-ink-muted">
            <span>
              Cost <b className="text-ink-2">{money(p.cost_price)}</b>
            </span>
            <span>
              Now <b className="text-ink">{money(p.current_price)}</b>
            </span>
          </p>
        </div>
      )}
      <div className="mt-2.5 grid grid-cols-3 gap-1.5">
        <Fig label="Shares" value={String(p.qty)} isMoney />
        <Fig label="Value" value={money(p.market_val)} isMoney />
        <Fig label="Today" value={p.today_pct == null ? '—' : `${p.today_pct > 0 ? '+' : ''}${p.today_pct.toFixed(2)}%`} cls={tone(p.today_pct)} />
      </div>
      {weight != null && (
        <div className="mt-2.5 flex items-center gap-2 text-[11px] text-ink-muted">
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-page">
            <span className="block h-full rounded-full bg-brand/70" style={{ width: `${Math.min(100, weight * 300)}%` }} />
          </span>
          <span className="tabular-nums">
            <b className="text-ink-2">{(weight * 100).toFixed(1)}%</b> of holdings
          </span>
        </div>
      )}
      {account === 'paper' && (
        <div className="mt-2.5 flex justify-end gap-1">
          <ProtectButton code={p.code} qty={p.qty} cost={p.cost_price} last={p.current_price} />
          <PositionActions code={p.code} qty={p.qty} price={p.current_price} />
        </div>
      )}
    </div>
  )
}

function Fig({ label, value, cls = 'text-ink', isMoney }: { label: string; value: string; cls?: string; isMoney?: boolean }) {
  return (
    <div className="min-w-0 rounded-lg border border-hairline/70 bg-page/50 px-2 py-1">
      <p className="text-[9.5px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
      <p {...(isMoney ? { 'data-money': '' } : {})} className={`whitespace-nowrap text-[13.5px] font-bold tabular-nums ${cls}`}>
        {value}
      </p>
    </div>
  )
}
