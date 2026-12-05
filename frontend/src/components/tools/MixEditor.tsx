import { displayCode } from '../../lib/format'
import type { Rebalance } from '../../lib/growth'
import type { HistoryCode } from '../../types'
import { SearchableSelect } from '../ui/SearchableSelect'

/* The Portfolio Mix card's editor: tickers with target weights, a rebalance
 * rule and a few ready-made mixes. Only tickers with saved history can be
 * picked (the mix is replayed from their real monthly returns). */

export interface MixLeg {
  code: string
  w: number
}

export const MAX_LEGS = 8

export const MIX_PRESETS: { label: string; legs: MixLeg[] }[] = [
  { label: 'Core + Chips', legs: [{ code: 'US.SPY', w: 70 }, { code: 'US.SMH', w: 30 }] },
  { label: 'S&P + Small Caps', legs: [{ code: 'US.SPY', w: 80 }, { code: 'US.IWM', w: 20 }] },
  {
    label: 'Big Tech 5',
    legs: ['US.AAPL', 'US.MSFT', 'US.GOOGL', 'US.AMZN', 'US.NVDA'].map((code) => ({ code, w: 20 })),
  },
  {
    label: 'Dividend Giants',
    legs: ['US.KO', 'US.PEP', 'US.WMT', 'US.HD', 'US.XOM'].map((code) => ({ code, w: 20 })),
  },
]

const REBAL: { key: Rebalance; label: string; help: string }[] = [
  { key: 'yearly', label: 'Yearly', help: 'Back to the target weights every December' },
  { key: 'monthly', label: 'Monthly', help: 'Back to the target weights every month' },
  { key: 'none', label: 'Never', help: 'Buy and hold: winners grow into a bigger share' },
]

export function MixEditor({
  legs,
  rebalance,
  codes,
  color,
  missing,
  onChange,
}: {
  legs: MixLeg[]
  rebalance: Rebalance
  codes: HistoryCode[]
  color: string
  /** Legs whose history couldn't be loaded (left out of the mix). */
  missing: string[]
  onChange: (patch: { mix?: MixLeg[]; rebalance?: Rebalance }) => void
}) {
  const total = legs.reduce((s, l) => s + (l.w || 0), 0)
  const options = codes.map((c) => ({ value: c.code, label: displayCode(c.code), sublabel: `${c.years}y saved` }))
  const setLeg = (i: number, patch: Partial<MixLeg>) => onChange({ mix: legs.map((l, k) => (k === i ? { ...l, ...patch } : l)) })
  const free = codes.find((c) => !legs.some((l) => l.code === c.code))
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {MIX_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => onChange({ mix: p.legs })}
            className="cursor-pointer rounded-full border border-hairline px-2 py-0.5 text-[10.5px] font-semibold text-ink-muted transition hover:border-edge hover:text-ink-2"
          >
            {p.label}
          </button>
        ))}
      </div>
      <ul className="space-y-1.5">
        {legs.map((l, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <div className="min-w-0 flex-1 [&>*]:w-full">
              <SearchableSelect
                value={l.code}
                onChange={(v) => setLeg(i, { code: v })}
                options={options}
                placeholder="Ticker"
                buttonClassName={`w-full rounded-lg border bg-page px-2 py-1 text-left text-[12.5px] font-semibold ${
                  missing.includes(l.code) ? 'border-warn/60 text-warn' : 'border-edge text-ink'
                }`}
                menuWidth="w-56"
              />
            </div>
            <label className="flex w-[4.5rem] shrink-0 items-center rounded-lg border border-edge bg-page px-1.5 focus-within:border-brand/70">
              <input
                type="number"
                min={0}
                max={100}
                step={5}
                value={l.w}
                onChange={(e) => setLeg(i, { w: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full min-w-0 bg-transparent py-1 text-right text-[12.5px] font-bold tabular-nums text-ink outline-none"
                aria-label={`${displayCode(l.code)} weight`}
              />
              <span className="ml-0.5 text-[10.5px] text-ink-muted">%</span>
            </label>
            <button
              type="button"
              onClick={() => onChange({ mix: legs.filter((_, k) => k !== i) })}
              disabled={legs.length <= 1}
              aria-label={`Remove ${displayCode(l.code)}`}
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted hover:bg-page hover:text-down disabled:cursor-default disabled:opacity-30"
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        {legs.length < MAX_LEGS && free && (
          <button
            type="button"
            onClick={() => onChange({ mix: [...legs, { code: free.code, w: 10 }] })}
            className="cursor-pointer rounded-full border border-dashed px-2 py-0.5 font-semibold transition hover:bg-page"
            style={{ borderColor: `${color}88`, color }}
          >
            + Add Ticker
          </button>
        )}
        <span className={`ml-auto tabular-nums ${Math.round(total) === 100 ? 'text-ink-muted' : 'text-warn'}`} title="Weights are scaled to 100% when they don't add up">
          Total {Math.round(total)}%{Math.round(total) === 100 ? '' : ' · scaled to 100'}
        </span>
      </div>
      <RebalancePicker value={rebalance} color={color} onChange={(r) => onChange({ rebalance: r })} />
    </div>
  )
}

export function RebalancePicker({ value, color, onChange }: { value: Rebalance; color: string; onChange: (r: Rebalance) => void }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Rebalance</span>
      <div className="inline-flex rounded-lg border border-hairline bg-page/50 p-0.5">
        {REBAL.map((r) => (
          <button
            key={r.key}
            type="button"
            title={r.help}
            aria-pressed={value === r.key}
            onClick={() => onChange(r.key)}
            className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${value === r.key ? 'text-ink' : 'text-ink-muted hover:text-ink-2'}`}
            style={value === r.key ? { background: `${color}26` } : undefined}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Your Holdings card body: the positions it weighs, by value, and what it had
 *  to leave out (too little saved history). Weights are the account's own, so
 *  the block is private while the Real account is locked. */
export function HoldingsSummary({
  legs,
  used,
  rebalance,
  color,
  minYears,
  onRebalance,
}: {
  legs: { code: string; w: number }[]
  used: string[]
  rebalance: Rebalance
  color: string
  minYears: number
  onRebalance: (r: Rebalance) => void
}) {
  const total = legs.reduce((s, l) => s + l.w, 0) || 1
  const sorted = [...legs].sort((a, b) => b.w - a.w)
  const usedSet = new Set(used)
  const covered = legs.filter((l) => usedSet.has(l.code)).reduce((s, l) => s + l.w, 0) / total
  const left = sorted.filter((l) => !usedSet.has(l.code))
  if (!legs.length) return <p className="text-[11px] text-ink-muted">No open positions on this account.</p>
  return (
    <div className="space-y-2" data-private>
      <ul className="space-y-1">
        {sorted.slice(0, 6).map((l) => {
          const share = l.w / total
          const on = usedSet.has(l.code)
          return (
            <li key={l.code} className={`flex items-center gap-2 text-[11.5px] ${on ? '' : 'opacity-50'}`}>
              <span className="w-14 shrink-0 font-semibold text-ink-2">{displayCode(l.code)}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-page/70">
                <span className="block h-full rounded-full" style={{ width: `${Math.max(2, share * 100)}%`, background: color }} />
              </span>
              <span className="w-10 shrink-0 text-right tabular-nums text-ink-muted">{(share * 100).toFixed(0)}%</span>
            </li>
          )
        })}
      </ul>
      {sorted.length > 6 && <p className="text-[10.5px] text-ink-muted">+{sorted.length - 6} more</p>}
      <p className="text-[11px] leading-snug text-ink-muted">
        Covers <span className="tabular-nums">{(covered * 100).toFixed(0)}%</span> of your holdings by value
        {left.length > 0 && (
          <>
            ; left out (under {minYears}y saved): {left.slice(0, 4).map((l) => displayCode(l.code)).join(', ')}
            {left.length > 4 ? ` +${left.length - 4}` : ''}
          </>
        )}
        .
      </p>
      <RebalancePicker value={rebalance} color={color} onChange={onRebalance} />
    </div>
  )
}
