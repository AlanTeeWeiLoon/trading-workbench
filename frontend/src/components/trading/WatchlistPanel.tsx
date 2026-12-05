import { useMemo, useState } from 'react'
import { stockHref } from '../../hooks/useHashRoute'
import { useTickerTags } from '../../hooks/useTickerTags'
import { usePnlFmt } from '../../lib/currency'
import { displayCode } from '../../lib/format'
import type { Account, LedgerResponse, Position, WatchlistGroup } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { useScrollLock } from '../../hooks/useScrollLock'
import { TickerTags } from '../ui/TickerTags'
import { ExpandIcon } from '../ui/Disclosure'

/** Trade outcome for one watchlist ticker, from the selected account:
 *  HOLD = open position (unrealized), WIN/LOSS = closed out (realized). */
interface Verdict {
  kind: 'HOLD' | 'WIN' | 'LOSS'
  amount: number
}

/** Compact chip; the amount slides in next to it while the row is hovered
 *  (inline reveal — a floating tooltip would be clipped by the scroll box).
 *  Chip: HOLD = amber (open position), WIN = green, LOSS = red.
 *  Amount: always colored by its own sign. */
function VerdictTag({ v }: { v: Verdict }) {
  const { fmt } = usePnlFmt()
  const amountColor = v.amount > 0 ? 'text-up' : v.amount < 0 ? 'text-down' : 'text-ink-2'
  const chipColor =
    v.kind === 'HOLD' ? 'text-warn' : v.kind === 'WIN' ? 'text-up' : 'text-down'
  return (
    <>
      <span data-private className={`hidden whitespace-nowrap text-[12px] font-medium group-hover:inline ${amountColor}`}>
        <span data-money>
        {v.amount > 0 ? '+' : ''}
        {fmt(v.amount)}
        </span>
      </span>
      <span
        className={`whitespace-nowrap rounded border border-edge px-1 py-px text-[10px] font-semibold uppercase tracking-wide ${chipColor}`}
      >
        {v.kind}
      </span>
    </>
  )
}

function Group({
  group,
  account,
  verdicts,
  defaultOpen = false,
}: {
  group: WatchlistGroup
  account: Account
  verdicts: Map<string, Verdict>
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen) // first group expanded, rest collapsed
  const { tagsFor } = useTickerTags()
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="group flex w-full items-center gap-2 py-1 text-xs font-medium uppercase tracking-wide text-ink-muted hover:text-ink-2"
        title={open ? 'Collapse' : 'Expand'}
      >
        {group.name}
        <span className="normal-case tracking-normal">({group.items.length})</span>
        <ExpandIcon open={open} size="sm" className="ml-auto" />
      </button>
      {open &&
        (group.error ? (
          <p className="pl-5 text-xs text-down">{group.error}</p>
        ) : group.items.length === 0 ? (
          <p className="pl-5 text-xs text-ink-muted">Empty</p>
        ) : (
          <ul className="max-h-64 divide-y divide-hairline overflow-y-auto pl-5">
            {group.items.map((it) => {
              const v = verdicts.get(it.code)
              return (
                <li key={it.code} className="group flex items-center gap-1.5 py-1.5 text-sm">
                  {/* Fixed-width slot so codes stay aligned whether or not a row
                      carries the alert bell. */}
                  <span className="flex w-4 shrink-0 items-center justify-center">
                    <TickerTags tags={tagsFor(it.code)} showWatch={false} />
                  </span>
                  <a
                    href={stockHref(it.code, account)}
                    className="font-medium ticker-link"
                  >
                    {displayCode(it.code)}
                  </a>
                  <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">
                    {it.name}
                  </span>
                  {v && <VerdictTag v={v} />}
                </li>
              )
            })}
          </ul>
        ))}
    </div>
  )
}

interface WatchlistProps {
  groups: WatchlistGroup[] | null
  account: Account
  error: string | null
  ledger: LedgerResponse | null
  positions: Position[] | null
}

/** The group list itself (first group expanded). Framed by whatever hosts it —
 *  the drawer supplies the header/card. */
function WatchlistBody({ groups, account, error, ledger, positions }: WatchlistProps) {
  const loading = groups === null && !error
  const verdicts = useMemo(() => {
    const map = new Map<string, Verdict>()
    // Realized outcome first; an open position overrides it with HOLD.
    for (const s of ledger?.by_symbol ?? []) {
      if (s.realized_pnl > 0) map.set(s.code, { kind: 'WIN', amount: s.realized_pnl })
      else if (s.realized_pnl < 0) map.set(s.code, { kind: 'LOSS', amount: s.realized_pnl })
    }
    for (const p of positions ?? []) {
      if (p.qty) map.set(p.code, { kind: 'HOLD', amount: p.pl_val ?? 0 })
    }
    return map
  }, [ledger, positions])

  return (
    <div className="space-y-2">
      {loading && (
        <div className="space-y-3">
          <SkeletonBar className="h-3 w-20" />
          {Array.from({ length: 6 }).map((_, i) => (
            <SkeletonBar key={i} className="h-3 w-full" />
          ))}
        </div>
      )}
      {(groups ?? []).map((g, i) => (
        <Group key={g.name} group={g} account={account} verdicts={verdicts} defaultOpen={i === 0} />
      ))}
      {!loading && groups !== null && groups.length === 0 && (
        <p className="py-4 text-center text-sm text-ink-muted">No custom watchlists found</p>
      )}
    </div>
  )
}

/** Watchlists live in a slide-in right drawer so the dashboard's Positions /
 *  Orders / Ledger panels get the full width (better alignment). A slim tab
 *  pinned to the right edge opens it; a backdrop or ✕ closes it. */
export function WatchlistDrawer(props: WatchlistProps) {
  const { groups, error } = props
  const [open, setOpen] = useState(false)
  const count = groups?.length ?? 0
  useScrollLock(open) // freeze the page behind the drawer

  return (
    <>
      {/* Edge tab — vertical, pinned to the right of the viewport. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        title="Open watchlists"
        // Hidden below `lg`: on a phone this fixed edge-tab overlaps the page
        // content (the wide tables), and Watchlists are reached from the nav
        // drawer's Watchlist item there instead.
        className={`fixed right-0 top-44 z-30 hidden items-center gap-1.5 rounded-l-xl border border-r-0 border-hairline bg-surface px-2 py-3 text-xs font-semibold text-ink-2 shadow-lg transition hover:text-ink lg:flex [writing-mode:vertical-rl] ${
          open ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
      >
        <span className="rotate-90">☰</span>
        Watchlists{count ? ` (${count})` : ''}
      </button>

      {/* Backdrop */}
      <div
        onClick={() => setOpen(false)}
        aria-hidden
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />

      {/* Panel */}
      <aside
        aria-hidden={!open}
        className={`fixed right-0 top-0 z-50 flex h-full w-80 max-w-[90vw] flex-col border-l border-hairline bg-page shadow-2xl transition-transform duration-200 ${
          open ? 'translate-x-0' : 'pointer-events-none translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
          <h3 className="text-sm font-semibold text-ink-2">
            Watchlists
            {groups && <span className="font-normal text-ink-muted"> ({count})</span>}
          </h3>
          <button
            type="button"
            onClick={() => setOpen(false)}
            title="Close"
            className="cursor-pointer rounded px-1.5 text-ink-muted hover:text-ink"
          >
            ✕
          </button>
        </div>
        {error && <p className="px-5 pt-3 text-xs text-down">{error}</p>}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <WatchlistBody {...props} />
        </div>
      </aside>
    </>
  )
}
