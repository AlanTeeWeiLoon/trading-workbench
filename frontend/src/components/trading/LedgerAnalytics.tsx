import { useMemo, useState } from 'react'
import { stockHref } from '../../hooks/useHashRoute'
import { useSort } from '../../hooks/useSort'
import { useTickerTags } from '../../hooks/useTickerTags'
import { usePnlFmt } from '../../lib/currency'
import { displayCode } from '../../lib/format'
import type { Account, LedgerResponse, SymbolStats } from '../../types'
import { useInWidget } from '../dashboard/widgetContext'
import { SectionToggle, SkeletonBar, SkeletonRows } from '../ui/Skeleton'
import { StatTile } from '../ui/StatTile'
import { TickerTagGutter, TickerTags } from '../ui/TickerTags'
import { Th } from '../ui/Th'
import { Pager, usePager } from '../ui/Pager'
import { useLocalState } from '../../hooks/usePersistentState'

export function LedgerAnalytics({
  ledger,
  account,
  error,
}: {
  ledger: LedgerResponse | null
  account: Account
  error: string | null
}) {
  const inWidget = useInWidget()
  const [openState, setOpen] = useState(true)
  const open = inWidget || openState
  const [tableOpen, setTableOpen] = useState(true)
  const loading = ledger === null && !error
  const s = ledger?.summary
  const { fmt, cur } = usePnlFmt()
  const { tagsFor } = useTickerTags()
  const sort = useSort<SymbolStats>(ledger?.by_symbol ?? null, 'realized_pnl', 'desc')
  const all = sort.sorted ?? []
  const reset = `${String(sort.key)}|${sort.dir}`
  // the phone list leaves out symbols with no closed trade or open position
  const deskPg = usePager(all, 'ledger', reset)
  const phonePg = usePager(
    useMemo(() => all.filter((row) => row.closed_trades > 0 || row.open_qty > 0), [all]),
    'ledger',
    reset,
  )
  const view = deskPg.rows
  // By Symbol: a ranked win / loss chart (default) or the sortable table
  const [symView, setSymView] = useLocalState<'chart' | 'table'>('ledger.symView', 'chart')
  const asChart = !inWidget && symView === 'chart'

  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between">
        {inWidget ? (
          <span className="text-xs text-ink-muted">
            Realized,{' '}
            {account === 'real' ? (s?.fees_total != null ? 'Real (net of fees)' : 'Real (fees pending sync)') : 'Paper'}
          </span>
        ) : (
        <SectionToggle open={open} onToggle={() => setOpen((o) => !o)}>
          Performance — Realized,{' '}
          {account === 'real'
            ? s?.fees_total != null
              ? 'Real (net of fees)'
              : 'Real (fees pending sync)'
            : 'Paper'}
        </SectionToggle>
        )}
        <span className="text-xs text-ink-muted">
          {error
            ? error
            : s?.last_sync_utc
              ? `Synced ${new Date(s.last_sync_utc).toLocaleTimeString()}`
              : loading
                ? 'Loading…'
                : 'Not synced yet'}
        </span>
      </div>

      {open && (
        <>
          {inWidget ? (
            <>
          {/* 2-up on a phone: three full-width tiles pushed everything below
              the fold for numbers that are each one short line. */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatTile
              label={`Realized P&L (${cur})`}
              loading={loading}
              value={s ? `${s.realized_pnl > 0 ? '+' : ''}${fmt(s.realized_pnl)}` : '—'}
              tone={
                s ? (s.realized_pnl > 0 ? 'up' : s.realized_pnl < 0 ? 'down' : 'neutral') : 'neutral'
              }
              hint={
                s
                  ? `${s.closed_trades} closed trades` +
                    (s.fees_total != null ? ` · fees deducted: ${fmt(s.fees_total)}` : '')
                  : undefined
              }
            />
            <StatTile
              label="Win Rate"
              loading={loading}
              value={s?.win_rate != null ? `${(s.win_rate * 100).toFixed(1)}%` : '—'}
              hint={s ? `${s.wins} wins · ${s.losses} losses` : undefined}
            />
            <StatTile
              label="Profit Factor"
              loading={loading}
              value={s?.profit_factor != null ? s.profit_factor.toFixed(2) : '—'}
              hint={s ? `Avg win ${fmt(s.avg_win)} · avg loss ${fmt(s.avg_loss)}` : undefined}
            />
          </div>

            </>
          ) : (
            <Scoreboard s={s} loading={loading} fmt={fmt} cur={cur} />
          )}

          <div className="rounded-xl border border-hairline bg-surface">
            <div className="px-5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionToggle open={tableOpen} onToggle={() => setTableOpen((o) => !o)}>
                  By Symbol
                  {ledger && (
                    <span className="font-normal text-ink-muted"> ({ledger.by_symbol.length})</span>
                  )}
                </SectionToggle>
                {!inWidget && (
                  <span className="inline-flex items-center rounded-full border border-hairline p-0.5" role="group" aria-label="By Symbol view">
                    {(['chart', 'table'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={symView === m}
                        onClick={() => setSymView(m)}
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${symView === m ? 'bg-brand/15 text-brand' : 'text-ink-muted hover:text-ink'}`}
                      >
                        {m === 'chart' ? 'Chart' : 'Table'}
                      </button>
                    ))}
                  </span>
                )}
              </div>
            </div>
            {tableOpen && asChart && <SymbolPnlChart rows={ledger?.by_symbol ?? []} account={account} fmt={fmt} cur={cur} loading={loading} />}
            {/* Phone: symbol + the two numbers that matter (realized P&L, the
                W/L record). Symbols with no closed trades and no open position
                are pure noise on a small screen, so they're left to the desktop
                table — the count is surfaced below so nothing looks missing. */}
            {tableOpen && !asChart && (
              <div ref={phonePg.top} className="md:hidden">
                <ul className="divide-y divide-hairline border-t border-hairline">
                  {phonePg.rows
                    .map((row) => (
                      <li key={row.code}>
                        <a
                          href={stockHref(row.code, account)}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 active:bg-page"
                        >
                          <span className="min-w-0 flex-1">
                            {/* Symbol first, tags trailing — the table's fixed
                                w-10 gutter indents the symbol but not the name
                                below it, which reads as broken on a card. */}
                            <span className="flex items-center gap-1.5">
                              <span className="truncate font-semibold text-ink">
                                {displayCode(row.code)}
                              </span>
                              <TickerTags tags={tagsFor(row.code)} />
                            </span>
                            {row.name && (
                              <span className="mt-0.5 block truncate text-xs text-ink-muted">
                                {row.name}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 text-right tabular-nums">
                            <span
                              className={`block text-sm font-semibold ${
                                row.realized_pnl > 0
                                  ? 'text-up'
                                  : row.realized_pnl < 0
                                    ? 'text-down'
                                    : 'text-ink-2'
                              }`}
                            >
                              {row.realized_pnl > 0 ? '+' : ''}
                              {fmt(row.realized_pnl)}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-ink-muted">
                              {row.closed_trades > 0
                                ? `${row.wins}W · ${row.losses}L${
                                    row.win_rate != null
                                      ? ` · ${(row.win_rate * 100).toFixed(0)}%`
                                      : ''
                                  }`
                                : `${row.open_qty} open`}
                            </span>
                          </span>
                        </a>
                      </li>
                    ))}
                </ul>
                <Pager p={phonePg} className="border-t border-hairline px-4 py-2.5" />
                {(() => {
                  const hidden = all.filter(
                    (r) => r.closed_trades === 0 && r.open_qty === 0,
                  ).length
                  if (!loading && hidden > 0)
                    return (
                      <p className="border-t border-hairline px-4 py-3 text-center text-[11px] text-ink-muted">
                        {hidden} symbol{hidden > 1 ? 's' : ''} with no closed trades or open position
                        hidden
                      </p>
                    )
                  if (!loading && ledger && ledger.by_symbol.length === 0)
                    return (
                      <p className="border-t border-hairline px-4 py-6 text-center text-sm text-ink-muted">
                        No filled orders yet
                      </p>
                    )
                  return null
                })()}
              </div>
            )}
            {tableOpen && !asChart && (
              <div ref={deskPg.top} className="hidden overflow-x-auto px-2 pb-2 md:block">
                <table className="w-full text-sm tabular-nums">
                  <thead className="sticky top-0 bg-surface">
                    <tr className="text-xs text-ink-muted">
                      <Th<SymbolStats> label="Symbol" k="code" sort={sort} gutter />
                      <Th<SymbolStats> label="Closed" k="closed_trades" sort={sort} align="right" />
                      <Th<SymbolStats> label="Wins" k="wins" sort={sort} align="right" />
                      <Th<SymbolStats> label="Losses" k="losses" sort={sort} align="right" />
                      <Th<SymbolStats> label="Win Rate" k="win_rate" sort={sort} align="right" />
                      <Th<SymbolStats> label="Open Qty" k="open_qty" sort={sort} align="right" />
                      <Th<SymbolStats> label="Realized P&L" k="realized_pnl" sort={sort} align="right" />
                    </tr>
                  </thead>
                  <tbody>
                    {loading && <SkeletonRows cols={7} rows={6} />}
                    {view.map((row) => (
                      <tr key={row.code} className="border-t border-hairline">
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <TickerTagGutter tags={tagsFor(row.code)} />
                            <a
                              href={stockHref(row.code, account)}
                              className="font-medium ticker-link"
                            >
                              {displayCode(row.code)}
                            </a>
                            {row.name && (
                              <span className="ml-0.5 text-xs text-ink-muted">{row.name}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">{row.closed_trades}</td>
                        <td className="px-3 py-2 text-right">{row.wins}</td>
                        <td className="px-3 py-2 text-right">{row.losses}</td>
                        <td className="px-3 py-2 text-right">
                          {row.win_rate != null ? `${(row.win_rate * 100).toFixed(0)}%` : '—'}
                        </td>
                        <td className="px-3 py-2 text-right">{row.open_qty}</td>
                        <td className="px-3 py-2 text-right">
                          <span
                            className={
                              row.realized_pnl > 0
                                ? 'text-up'
                                : row.realized_pnl < 0
                                  ? 'text-down'
                                  : 'text-ink-2'
                            }
                          >
                            {row.realized_pnl > 0 ? '+' : ''}
                            {fmt(row.realized_pnl)}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {!loading && ledger && ledger.by_symbol.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-3 py-6 text-center text-ink-muted">
                          No filled orders yet
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <Pager p={deskPg} className="border-t border-hairline px-2 pt-2.5" />
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}

/** Realized P&L, win rate and profit factor in one panel (2026-11-17: three
 *  thin tiles): the P&L as the headline, a win-rate ring, and the average
 *  win against the average loss as two bars - what the profit factor is. */
function Scoreboard({
  s,
  loading,
  fmt,
  cur,
}: {
  s: LedgerResponse['summary'] | undefined
  loading: boolean
  fmt: (v: number | null | undefined) => string
  cur: string
}) {
  if (loading || !s) return <SkeletonBar className="h-36 w-full" />
  const pnl = s.realized_pnl
  const wr = s.win_rate ?? 0
  const aw = Math.abs(s.avg_win ?? 0)
  const al = Math.abs(s.avg_loss ?? 0)
  const top = Math.max(aw, al, 1e-9)
  const r = 26
  const c = 2 * Math.PI * r
  return (
    <div data-money-only className="ui-rise grid gap-px overflow-hidden rounded-2xl border border-hairline bg-hairline/60 @container sm:grid-cols-[minmax(0,4fr)_minmax(0,3fr)_minmax(0,5fr)]">
      <div className="bg-surface p-4">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Realized P&amp;L ({cur})</p>
        <p data-money className={`mt-1 text-[30px] font-bold leading-none tabular-nums ${pnl > 0 ? 'text-up' : pnl < 0 ? 'text-down' : 'text-ink'}`}>
          {pnl > 0 ? '+' : ''}
          {fmt(pnl)}
        </p>
        <p className="mt-2 text-[11.5px] text-ink-muted">
          {s.closed_trades} closed trades
          {s.fees_total != null && (
            <>
              {' '}· fees <b data-money className="text-ink-2">{fmt(s.fees_total)}</b>
            </>
          )}
        </p>
      </div>
      <div className="flex items-center gap-3 bg-surface p-4">
        <svg viewBox="0 0 64 64" className="h-16 w-16 shrink-0" aria-hidden>
          <circle cx="32" cy="32" r={r} fill="none" stroke="var(--color-down)" strokeOpacity="0.45" strokeWidth="6" />
          <circle cx="32" cy="32" r={r} fill="none" stroke="var(--color-up)" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${wr * c} ${c}`} transform="rotate(-90 32 32)" />
          <text x="32" y="36.5" textAnchor="middle" className="fill-ink text-[14px] font-bold tabular-nums">
            {Math.round(wr * 100)}%
          </text>
        </svg>
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Win Rate</p>
          <p className="text-[13px] tabular-nums text-ink-2">
            <b className="text-up">{s.wins}</b> won · <b className="text-down">{s.losses}</b> lost
          </p>
        </div>
      </div>
      <div className="bg-surface p-4">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Profit Factor</p>
          <p className={`text-[22px] font-bold tabular-nums ${(s.profit_factor ?? 0) >= 1 ? 'text-up' : 'text-down'}`}>{s.profit_factor != null ? s.profit_factor.toFixed(2) : '—'}</p>
        </div>
        {[
          ['Avg Win', aw, 'bg-up/70', s.avg_win],
          ['Avg Loss', al, 'bg-down/70', s.avg_loss],
        ].map(([label, v, cls, raw]) => (
          <div key={label as string} className="mt-1.5 grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2 text-[11.5px]">
            <span className="text-ink-muted">{label as string}</span>
            <span className="h-2 overflow-hidden rounded-full bg-page">
              <span className={`block h-full rounded-full ${cls as string}`} style={{ width: `${((v as number) / top) * 100}%` }} />
            </span>
            <b data-money className="tabular-nums text-ink-2">
              {fmt(raw as number | null)}
            </b>
          </div>
        ))}
      </div>
    </div>
  )
}

/** By Symbol as a ranked, diverging chart: your biggest winners and losers
 *  by realized P&L, bars from a shared zero (2026-11-17: was table-only). */
function SymbolPnlChart({
  rows,
  account,
  fmt,
  cur,
  loading,
}: {
  rows: SymbolStats[]
  account: Account
  fmt: (v: number | null | undefined) => string
  cur: string
  loading: boolean
}) {
  const [all, setAll] = useState(false)
  const closed = rows.filter((r) => r.closed_trades > 0 && r.realized_pnl !== 0)
  const wins = closed.filter((r) => r.realized_pnl > 0).sort((a, b) => b.realized_pnl - a.realized_pnl)
  const losses = closed.filter((r) => r.realized_pnl < 0).sort((a, b) => a.realized_pnl - b.realized_pnl)
  const n = all ? Math.max(wins.length, losses.length) : 8
  const max = Math.max(...closed.map((r) => Math.abs(r.realized_pnl)), 1e-9)
  if (loading) return <SkeletonBar className="mx-5 mb-4 h-64" />
  const col = (title: string, list: SymbolStats[], up: boolean) => (
    <div className="min-w-0">
      <p className={`mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider ${up ? 'text-up' : 'text-down'}`}>
        {title} <span className="text-ink-muted">({list.length})</span>
      </p>
      <ul className="space-y-1">
        {list.slice(0, n).map((r, i) => (
          <li key={r.code}>
            <a
              href={stockHref(r.code, account)}
              className="group grid grid-cols-[3.75rem_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-1 py-0.5 hover:bg-page/60"
              title={`${displayCode(r.code)}: ${r.wins}W · ${r.losses}L`}
            >
              <span className="truncate text-[12.5px] font-semibold text-ink group-hover:text-brand">{displayCode(r.code)}</span>
              <span className="h-3.5 overflow-hidden rounded-r-md bg-page/40">
                <span
                  className={`home-grow block h-full rounded-r-md bg-gradient-to-r ${up ? 'from-up/40 to-up/80' : 'from-down/40 to-down/80'}`}
                  style={{ width: `${Math.max(3, (Math.abs(r.realized_pnl) / max) * 100)}%`, animationDelay: `${i * 25}ms` }}
                />
              </span>
              <span className="flex items-baseline gap-1.5 whitespace-nowrap text-right">
                <b data-money className={`text-[12px] tabular-nums ${up ? 'text-up' : 'text-down'}`}>
                  {up ? '+' : ''}
                  {fmt(r.realized_pnl)}
                </b>
                <span className="text-[10.5px] tabular-nums text-ink-muted">
                  {r.wins}W·{r.losses}L
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
  return (
    <div data-money-only className="border-t border-hairline px-4 pb-4 pt-3 sm:px-5">
      <p className="mb-3 text-[11.5px] text-ink-muted">Realized P&amp;L per stock ({cur}), all on one scale - the longest bar is your biggest result.</p>
      <div className="grid gap-5 md:grid-cols-2">
        {col('Biggest Wins', wins, true)}
        {col('Biggest Losses', losses, false)}
      </div>
      {Math.max(wins.length, losses.length) > 8 && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mt-3 text-[12px] font-semibold text-brand hover:underline">
          {all ? 'Show Top 8' : `Show All ${closed.length} Stocks`}
        </button>
      )}
    </div>
  )
}
