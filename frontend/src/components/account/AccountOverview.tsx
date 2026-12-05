import { useAccount } from '../../lib/account'
import { hideRealAmounts, requestRealReveal, useRealShown } from '../../lib/privacy'
import { useEffect, useMemo, useState } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts'
import { usePnlFmt } from '../../lib/currency'
import { displayCode } from '../../lib/format'
import type { Position } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { TOGGLE_PILL } from '../ui/Disclosure'

// Modern, vivid categorical palette — hues fixed in this order (not cycled)
// and spaced around the wheel so adjacent wedges stay distinct on the dark
// surface. `withOther` caps a donut at 8 named wedges + 1 "Other", so the
// trailing slate always lands on the "Other" slot, not a real category.
const PALETTE = [
  '#6366F1', '#22D3EE', '#34D399', '#FBBF24', '#FB7185',
  '#A78BFA', '#F472B6', '#4ADE80', '#94A3B8',
]
const SURFACE = '#1a1a19'

interface Slice {
  name: string
  value: number
  /** what the slice is made of — tickers in a sector, names folded into
   *  "Other" — shown as a breakdown when the slice is clicked */
  members?: { name: string; value: number; sub?: string }[]
}

const EyeIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
    {off ? (
      <>
        <path d="M3 3l18 18" strokeLinecap="round" />
        <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
        <path d="M9.9 5.1A9.5 9.5 0 0 1 12 5c5 0 9 4.5 9 7-.3 1-1.2 2.3-2.5 3.4M6.3 6.3C3.9 7.7 2.3 9.9 2 12c.5 1.6 3.5 6 10 6a9 9 0 0 0 2.3-.3" />
      </>
    ) : (
      <>
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="2.5" />
      </>
    )}
  </svg>
)

/** Cash / assets tiles with a show-hide (privacy) toggle. Cost basis is summed
 *  from the open positions; cash & total assets come from the account. */
export function BalancesCard({
  cash,
  totalAssets,
  marketVal,
  positions,
  loading,
}: {
  cash: number | null
  totalAssets: number | null
  marketVal: number | null
  positions: Position[] | null
  loading: boolean
}) {
  const { fmt, cur } = usePnlFmt()
  // Paper: a simple local eye. Real: the app-wide PIN-locked switch (lib/privacy.tsx)
  const { account } = useAccount()
  const realShown = useRealShown()
  const [paperShow, setPaperShow] = useState(true)
  const real = account === 'real'
  const show = real ? realShown : paperShow
  const toggle = () => (real ? (realShown ? hideRealAmounts() : requestRealReveal()) : setPaperShow((s) => !s))

  const costBasis = useMemo(() => {
    if (!positions) return null
    return positions.reduce(
      (sum, p) => sum + (p.cost_price != null && p.qty ? p.cost_price * p.qty : 0),
      0,
    )
  }, [positions])
  const holdings = marketVal ?? (positions
    ? positions.reduce((s, p) => s + (p.market_val ?? 0), 0)
    : null)

  const mask = (v: number | null) => (v == null ? '—' : show ? fmt(v) : '••••••')

  const tiles: [string, number | null][] = [
    ['Total assets', totalAssets],
    ['Cash', cash],
    ['Holdings value', holdings],
    ['Cost basis', costBasis],
  ]

  return (
    <div className="rounded-xl border border-hairline bg-surface p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-ink-2">Balances ({cur})</h3>
        <button
          type="button"
          onClick={toggle}
          title={show ? 'Hide amounts' : 'Show amounts'}
          aria-pressed={show}
          className={`${TOGGLE_PILL} py-1 pr-2.5`}
        >
          <EyeIcon off={!show} />
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, val]) => (
          <div key={label} className="rounded-lg border border-hairline bg-page/40 px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
            {loading ? (
              <SkeletonBar className="mt-1.5 h-6 w-20" />
            ) : (
              <p className="mt-0.5 text-lg font-semibold tabular-nums">{mask(val)}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function DonutPie({ title, data, empty }: { title: string; data: Slice[]; empty: string }) {
  const total = data.reduce((s, d) => s + d.value, 0)
  // The hole names the hovered slice (pie or legend), else the picked one,
  // else the biggest real holding — never the grouped "Other". A slice made
  // of several names (a sector, "Other") opens a breakdown on click.
  const [hover, setHover] = useState<number | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => setPicked(null), [data])
  const real = data.filter((d) => d.name !== 'Other')
  const pool = real.length ? real : data
  const biggest = pool.reduce((a, b) => (b.value > a.value ? b : a), pool[0])
  const focus = hover ?? picked
  const top = focus != null && data[focus] ? data[focus] : biggest
  const drill = picked != null ? data[picked] : null
  // any slice built from tickers opens (a one-stock sector too); a plain
  // ticker slice in Holdings by Value has no members
  const canDrill = (d: Slice) => (d.members?.length ?? 0) > 0
  const pick = (i: number) => {
    if (canDrill(data[i])) setPicked((p) => (p === i ? null : i))
  }
  // a real but tiny holding (a 1-share position) reads "<0.1%", not "0.0%"
  const pctOf = (v: number, of: number) => {
    const x = (v / (of || 1)) * 100
    return v > 0 && x < 0.05 ? '<0.1%' : `${x.toFixed(1)}%`
  }
  const color = (i: number) => PALETTE[i % PALETTE.length]
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4 sm:p-5">
      <h3 className="mb-3 text-sm font-semibold text-ink-2">{title}</h3>
      {data.length === 0 ? (
        <p className="py-12 text-center text-sm text-ink-muted">{empty}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-4 sm:gap-6">
          {/* Phones: a 176px donut so the legend keeps room beside it. */}
          <div className="relative h-44 w-44 shrink-0 sm:h-60 sm:w-60">
            <ResponsiveContainer debounce={80}>
              <PieChart>
                <Pie
                  data={data}
                  dataKey="value"
                  nameKey="name"
                  innerRadius="57%"
                  outerRadius="93%"
                  paddingAngle={1.5}
                  cornerRadius={4}
                  stroke={SURFACE}
                  strokeWidth={2}
                  isAnimationActive={false}
                  onMouseEnter={(_, i) => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onClick={(_, i) => pick(i)}
                >
                  {data.map((d, i) => (
                    <Cell
                      key={i}
                      fill={color(i)}
                      fillOpacity={focus == null || focus === i ? 1 : 0.3}
                      style={{ outline: 'none', cursor: canDrill(d) ? 'pointer' : 'default', transition: 'fill-opacity 150ms' }}
                    />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center">
              {/* 50% wide: stays inside the hole (57% inner radius) */}
              <span className="line-clamp-2 w-1/2 break-words text-[13px] font-semibold leading-tight text-ink sm:text-[15px]">{top.name}</span>
              <span className="text-xs font-medium tabular-nums text-ink-muted">{pctOf(top.value, total)}</span>
              {canDrill(top) && (
                <span className="text-[10.5px] text-ink-muted">
                  {top.members!.length} {top.members!.length === 1 ? 'ticker' : 'tickers'}
                </span>
              )}
            </div>
          </div>
          {drill && drill.members ? (
            /* The picked slice's breakdown: each name's share of the whole
               portfolio, with a bar for its share of the slice. */
            <div key={drill.name} className="ui-fade min-w-0 flex-1 basis-48">
              <div className="mb-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPicked(null)}
                  className="shrink-0 cursor-pointer rounded-full border border-edge px-2.5 py-0.5 text-[11.5px] font-semibold text-ink-2 hover:text-ink"
                >
                  ← All
                </button>
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color(picked!) }} />
                <span className="min-w-0 truncate text-[13px] font-semibold text-ink">{drill.name}</span>
                <span className="ml-auto shrink-0 text-[12px] tabular-nums text-ink-2">{pctOf(drill.value, total)}</span>
              </div>
              <ul className="max-h-60 space-y-2 overflow-y-auto pr-1 text-[12px] sm:text-[13px]">
                {[...drill.members]
                  .sort((x, y) => y.value - x.value)
                  .map((m) => (
                    <li key={m.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
                      <span className="min-w-0 truncate text-ink-2">
                        <b className="font-semibold text-ink">{m.name}</b>
                        {m.sub && <span className="ml-1.5 text-[11px] text-ink-muted">{m.sub}</span>}
                      </span>
                      <span className="font-medium tabular-nums text-ink">{pctOf(m.value, total)}</span>
                      <span
                        className="col-span-2 h-1 overflow-hidden rounded-full bg-edge/60"
                        title={`${pctOf(m.value, drill.value)} of ${drill.name}`}
                      >
                        <span className="block h-full rounded-full" style={{ width: pctOf(m.value, drill.value), backgroundColor: color(picked!) }} />
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          ) : (
            /* Single-column legend so the full name always fits; the % stays
               pinned on the right. basis-32: it wraps under the donut instead
               of collapsing to one letter a line. A row made of several names
               carries a count + › and opens its breakdown. */
            <ul className="flex min-w-0 flex-1 basis-32 flex-col gap-y-1 text-[12px] sm:gap-y-1.5 sm:text-sm">
              {data.map((d, i) => {
                const drillable = canDrill(d)
                return (
                  <li
                    key={d.name}
                    onMouseEnter={() => setHover(i)}
                    onMouseLeave={() => setHover(null)}
                    onClick={() => pick(i)}
                    className={`-mx-1 flex items-start gap-2 rounded px-1 transition-colors ${hover === i ? 'bg-edge/40' : ''} ${
                      drillable ? 'cursor-pointer' : ''
                    }`}
                  >
                    <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm sm:mt-1.5" style={{ backgroundColor: color(i) }} />
                    <span className="min-w-0 break-words text-ink-2">
                      {d.name}
                      {drillable && <span className="ml-1 text-[11px] text-ink-muted">· {d.members!.length} ›</span>}
                    </span>
                    <span className="ml-auto shrink-0 pl-1 font-medium tabular-nums text-ink">{pctOf(d.value, total)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** Group tiny slices past `top` into a single "Other" wedge. */
function withOther(slices: Slice[], top = 8): Slice[] {
  const sorted = [...slices].sort((a, b) => b.value - a.value)
  if (sorted.length <= top) return sorted
  const head = sorted.slice(0, top)
  const rest = sorted.slice(top)
  const other = rest.reduce((s, d) => s + d.value, 0)
  // "Other" lists what it folds in: the names themselves, or (for sectors)
  // every ticker of the folded sectors, tagged with its sector
  const members = rest.flatMap((d) => d.members?.map((m) => ({ ...m, sub: m.sub ?? d.name })) ?? [{ name: d.name, value: d.value }])
  return other > 0 ? [...head, { name: 'Other', value: other, members }] : head
}

/** Two allocation donuts: holdings by market value, and by sector/industry. */
export function AllocationCharts({
  positions,
  industries,
  loading,
}: {
  positions: Position[] | null
  industries: Record<string, string | null> | null
  loading: boolean
}) {
  const byHolding = useMemo<Slice[]>(() => {
    if (!positions) return []
    return withOther(
      positions
        .filter((p) => (p.market_val ?? 0) > 0)
        .map((p) => ({ name: displayCode(p.code), value: p.market_val as number })),
    )
  }, [positions])

  const bySector = useMemo<Slice[]>(() => {
    if (!positions) return []
    const map = new Map<string, { name: string; value: number }[]>()
    for (const p of positions) {
      const mv = p.market_val ?? 0
      if (mv <= 0) continue
      const sector = industries?.[p.code] || 'Other / ETF'
      map.set(sector, [...(map.get(sector) ?? []), { name: displayCode(p.code), value: mv }])
    }
    return withOther(
      [...map.entries()].map(([name, members]) => ({ name, value: members.reduce((s, m) => s + m.value, 0), members })),
    )
  }, [positions, industries])

  if (loading) return <SkeletonBar className="h-52 w-full" />

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <DonutPie title="Holdings by Value" data={byHolding} empty="No open positions" />
      <DonutPie
        title="Holdings by Sector"
        data={bySector}
        empty={industries === null ? 'Loading sectors…' : 'No open positions'}
      />
    </div>
  )
}
