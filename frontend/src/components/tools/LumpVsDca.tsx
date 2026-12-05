import { useMemo } from 'react'
import { useLocalState } from '../../hooks/usePersistentState'
import { compact } from '../../lib/growth'
import type { MonthlyReturn } from '../../types'
import { InfoTip } from '../ui/Tooltip'

/* Lump Sum Or DCA? — measured, not argued. For every start month in a
 * series' real history: put the whole amount in on day one, or feed it in
 * equal slices over K months (the waiting cash earning a deposit rate), then
 * compare the two pots H months after the start. Every window counts, so the
 * answer covers crashes and rallies alike. */

export interface LumpSeries {
  key: string
  label: string
  color: string
  monthly: MonthlyReturn[]
}

export interface LumpResult {
  windows: number
  lumpWins: number
  median: number
  avg: number
  worst: { gap: number; m: string }
  best: { gap: number; m: string }
  /** gap = lump / dca − 1 for each window, in start order. */
  gaps: number[]
}

/** Every start month's lump-vs-DCA gap (lump pot / DCA pot − 1). */
export function lumpVsDca(monthly: MonthlyReturn[], spread: number, horizon: number, cashRate: number): LumpResult | null {
  const n = monthly.length
  const H = Math.max(horizon, spread)
  if (n < H + 1) return null
  const c = Math.pow(1 + cashRate, 1 / 12) - 1
  const gaps: number[] = []
  const starts: string[] = []
  for (let s = 0; s + H <= n; s++) {
    let lump = 1
    let invested = 0
    let cash = 1
    for (let t = 0; t < H; t++) {
      const r = monthly[s + t].r
      if (t < spread) {
        const slice = 1 / spread
        cash -= slice
        invested += slice
      }
      lump *= 1 + r
      invested *= 1 + r
      cash *= 1 + c
    }
    gaps.push(lump / (invested + Math.max(0, cash)) - 1)
    starts.push(monthly[s].m)
  }
  const sorted = [...gaps].sort((a, b) => a - b)
  const iMin = gaps.indexOf(sorted[0])
  const iMax = gaps.indexOf(sorted[sorted.length - 1])
  return {
    windows: gaps.length,
    lumpWins: gaps.filter((g) => g > 0).length / gaps.length,
    median: sorted[Math.floor(sorted.length / 2)],
    avg: gaps.reduce((a, b) => a + b, 0) / gaps.length,
    worst: { gap: sorted[0], m: starts[iMin] },
    best: { gap: sorted[sorted.length - 1], m: starts[iMax] },
    gaps,
  }
}

const SPREADS = [3, 6, 12, 24]
const HORIZONS = [1, 3, 5, 10]
const pct = (v: number, d = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(d)}%`

function Chips<T extends number | string>({ value, options, label, onChange, fmt }: { value: T; options: T[]; label: string; onChange: (v: T) => void; fmt: (v: T) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{label}</span>
      <div className="inline-flex rounded-lg border border-hairline bg-page/50 p-0.5">
        {options.map((o) => (
          <button
            key={String(o)}
            type="button"
            aria-pressed={value === o}
            onClick={() => onChange(o)}
            className={`cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-semibold transition ${value === o ? 'bg-brand text-on-brand' : 'text-ink-muted hover:text-ink-2'}`}
          >
            {fmt(o)}
          </button>
        ))}
      </div>
    </div>
  )
}

export function LumpVsDca({ series, amount, cur, cashRate }: { series: LumpSeries[]; amount: number; cur: string; cashRate: number }) {
  const [key, setKey] = useLocalState('tools.lump.series', 'sp500')
  const [spread, setSpread] = useLocalState('tools.lump.spread', 12)
  const [horizon, setHorizon] = useLocalState('tools.lump.horizon', 5)
  const s = series.find((x) => x.key === key) ?? series[0]
  const res = useMemo(() => (s ? lumpVsDca(s.monthly, spread, horizon * 12, cashRate) : null), [s, spread, horizon, cashRate])

  // the gaps as a histogram: 12 even buckets over a range that fits the data
  // (symmetric around 0, so the lump side and the spread side read fairly)
  const lim = res ? Math.min(0.6, Math.max(0.06, Math.ceil(Math.max(Math.abs(res.worst.gap), Math.abs(res.best.gap)) / 0.03) * 0.03)) : 0.3
  const buckets = useMemo(() => {
    if (!res) return []
    const edges = Array.from({ length: 13 }, (_, i) => -lim + (i * 2 * lim) / 12)
    return edges.slice(0, -1).map((lo, i) => {
      const hi = edges[i + 1]
      const n = res.gaps.filter((g) => (i === 0 ? g < hi : i === edges.length - 2 ? g >= lo : g >= lo && g < hi)).length
      return { lo, hi, n }
    })
  }, [res, lim])
  const maxN = Math.max(1, ...buckets.map((b) => b.n))

  if (!s) return null
  return (
    <section className="ui-rise rounded-2xl border border-hairline bg-surface p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-ink">Lump Sum Or DCA?</h3>
        <InfoTip content="Lump Sum Or DCA: for every start month in the real history, invest the whole amount at once, or in equal slices over the spread (the cash still waiting earns the Bank Deposit rate), then compare the two pots at the judging date." />
        <span className="text-[11.5px] text-ink-muted">Measured over every start month, not argued.</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <div className="flex flex-wrap gap-1">
          {series.map((x) => (
            <button
              key={x.key}
              type="button"
              aria-pressed={x.key === s.key}
              onClick={() => setKey(x.key)}
              className={`cursor-pointer rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${x.key === s.key ? 'text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'}`}
              style={x.key === s.key ? { borderColor: `${x.color}99`, background: `${x.color}1f` } : undefined}
            >
              {x.label}
            </button>
          ))}
        </div>
        <Chips label="Spread Over" value={spread} options={SPREADS} onChange={setSpread} fmt={(v) => `${v} mo`} />
        <Chips label="Judge After" value={horizon} options={HORIZONS} onChange={setHorizon} fmt={(v) => `${v}y`} />
      </div>

      {res ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="space-y-3">
            <div className="flex items-end gap-3">
              <div className="text-[clamp(2rem,5vw,2.75rem)] font-bold leading-none tabular-nums" style={{ color: res.lumpWins >= 0.5 ? s.color : 'var(--color-warn)' }}>
                {(res.lumpWins * 100).toFixed(0)}%
              </div>
              <p className="pb-1 text-[12.5px] leading-snug text-ink-2">
                of {res.windows.toLocaleString()} start months, <b className="text-ink">{res.lumpWins >= 0.5 ? 'all at once' : 'spreading it'}</b> ended ahead after {horizon}{' '}
                {horizon === 1 ? 'year' : 'years'}.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { k: 'Typical Gap', v: pct(res.median), sub: `on ${compact(amount, cur)}: ${compact(Math.abs(res.median) * amount, cur)} ${res.median >= 0 ? 'more' : 'less'} with a lump` },
                { k: 'Average Gap', v: pct(res.avg), sub: 'lump vs spread, all windows' },
                { k: 'Lump Worst', v: pct(res.worst.gap), sub: `started ${res.worst.m}`, tone: 'text-down' },
                { k: 'Lump Best', v: pct(res.best.gap), sub: `started ${res.best.m}`, tone: 'text-up' },
              ].map((t, i) => (
                <div key={t.k} className="sa-rise rounded-xl border border-hairline bg-page/40 px-2.5 py-2" style={{ animationDelay: `${i * 60}ms` }}>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{t.k}</div>
                  <div className={`mt-0.5 text-[15px] font-bold tabular-nums ${t.tone ?? 'text-ink'}`}>{t.v}</div>
                  <div className="truncate text-[10.5px] text-ink-muted">{t.sub}</div>
                </div>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-ink-muted">
              {res.lumpWins >= 0.5
                ? 'Markets rise more months than they fall, so money in sooner usually wins. Spreading it buys protection against the start month being a peak: compare Lump Worst with Lump Best.'
                : 'In this history, spreading the money in came out ahead more often: the series fell often enough that waiting paid.'}
            </p>
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[10.5px] text-ink-muted">
              <span>Spread wins ←</span>
              <span>Lump vs spread, every start month</span>
              <span>→ Lump wins</span>
            </div>
            <div className="flex h-36 items-end gap-1" role="img" aria-label="Histogram of lump sum versus DCA gaps">
              {buckets.map((b, i) => {
                const lumpSide = b.lo >= 0
                const col = lumpSide ? s.color : 'var(--color-warn)'
                return (
                  <div key={i} className="group relative flex h-full flex-1 flex-col justify-end" title={`${pct(b.lo, 0)} to ${pct(b.hi, 0)}: ${b.n} start months`}>
                    <div className="relative w-full overflow-hidden rounded-full bg-page/60" style={{ height: '100%' }}>
                      <div
                        className="home-rise-y absolute inset-x-0 bottom-0 rounded-full transition-opacity group-hover:opacity-100"
                        style={{
                          height: `${(b.n / maxN) * 100}%`,
                          background: `linear-gradient(to top, ${col}66, ${col})`,
                          opacity: 0.85,
                          animationDelay: `${i * 35}ms`,
                        }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="mt-1 flex justify-between text-[10px] tabular-nums text-ink-muted">
              <span>−{Math.round(lim * 100)}%</span>
              <span>0</span>
              <span>+{Math.round(lim * 100)}%</span>
            </div>
          </div>
        </div>
      ) : (
        <p className="mt-4 text-[12.5px] text-ink-muted">
          {s.label} has too little history for a {horizon}-year judging window. Pick a shorter one or a longer series.
        </p>
      )}
    </section>
  )
}
