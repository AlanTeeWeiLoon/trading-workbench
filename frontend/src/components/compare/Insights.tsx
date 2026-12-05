import { LabelList, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts'
import { FACTORS, cmpKey, factorScores } from '../../lib/compare'
import { displayCode } from '../../lib/format'
import { TickerLogo } from '../ui/TickerLogo'

type Num = (c: string, id: string) => number | null
type Common = { codes: string[]; num: Num; colorOf: (c: string) => string; setFocus: (c: string | null) => void }

const pctTxt = (v: number, d = 0) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`
const capTxt = (v: number) =>
  v >= 1e12 ? `$${(v / 1e12).toFixed(1)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(0)}M` : `$${v.toFixed(0)}`

/* ---- Who Wins What: one tile per question, the winner big ------------------ */

type Champ = {
  title: string
  ask: string
  icon: string
  id: string
  better: 'low' | 'high'
  show: (v: number) => string
  tint: string
  positiveOnly?: boolean
  /** stand-ins when too few of the group have the main number (forward P/E
   *  and forecast EPS exist only for stocks ValueSource covers): the first
   *  one at least half the group has is used, and the tile says which */
  alts?: { id: string; ask: string; show: (v: number) => string; positiveOnly?: boolean }[]
}
const CHAMPS: Champ[] = [
  { title: 'Best Return', ask: 'Who grew the most a year?', icon: '🚀', id: 'ret', better: 'high', show: (v) => `${pctTxt(v * 100, 1)}/yr`, tint: '#22c55e' },
  {
    title: 'Cheapest', ask: 'Lowest forward P/E', icon: '🏷️', id: 'fpe', better: 'low', show: (v) => `${v.toFixed(1)}× fwd P/E`, tint: '#4f9cf0', positiveOnly: true,
    alts: [
      { id: 'pe', ask: 'Lowest P/E (last 12 months)', show: (v) => `${v.toFixed(1)}× P/E`, positiveOnly: true },
      { id: 'ps', ask: 'Lowest price to sales', show: (v) => `${v.toFixed(1)}× sales`, positiveOnly: true },
    ],
  },
  {
    title: 'Fastest Growth', ask: 'Fastest expected EPS growth', icon: '📈', id: 'proj_eps', better: 'high', show: (v) => `${pctTxt(v, 1)} EPS/yr`, tint: '#a78bfa',
    alts: [{ id: 'rev1', ask: 'Fastest sales growth (last year)', show: (v) => `${pctTxt(v, 1)} sales` }],
  },
  { title: 'Fattest Margins', ask: 'Keeps the most of each sale', icon: '💰', id: 'nm', better: 'high', show: (v) => `${v.toFixed(1)}% net`, tint: '#f59e0b' },
  { title: 'Most Below Fair Value', ask: 'Deepest discount to fair value', icon: '🎯', id: 'fv', better: 'low', show: (v) => `${pctTxt(v)} vs fair`, tint: '#2dd4bf' },
  { title: 'Strongest Balance Sheet', ask: 'Least debt for its equity', icon: '🛡️', id: 'de', better: 'low', show: (v) => `${v.toFixed(2)} debt/equity`, tint: '#22d3ee' },
  { title: 'Smoothest Ride', ask: 'Mildest worst drop', icon: '🧘', id: 'dd', better: 'high', show: (v) => `${pctTxt(v * 100)} worst drop`, tint: '#ec4899' },
  { title: 'Best Dividend', ask: 'Highest dividend yield', icon: '🪙', id: 'dy', better: 'high', show: (v) => `${v.toFixed(2)}% yield`, tint: '#eab308' },
]

export function Champions({ codes, num, colorOf, setFocus }: Common) {
  // each question ranked: the winner big, the next two under it with a bar
  // (how close the race is), and how many of the group had the number at all
  const rank = (id: string, positiveOnly: boolean | undefined, better: Champ['better']) => {
    const out: { c: string; v: number }[] = []
    for (const c of codes) {
      const v = num(c, id)
      if (v == null || (positiveOnly && v <= 0) || (id === 'dy' && v <= 0)) continue
      out.push({ c, v })
    }
    return out.sort((a, b) => (better === 'low' ? a.v - b.v : b.v - a.v))
  }
  const half = Math.ceil(codes.length / 2)
  const tiles = CHAMPS.map((base) => {
    // the main number, or the first stand-in at least half the group has
    // (else whichever covers the most)
    const options = [
      { ch: base, ranked: rank(base.id, base.positiveOnly, base.better) },
      ...(base.alts ?? []).map((a) => ({ ch: { ...base, ...a }, ranked: rank(a.id, a.positiveOnly, base.better) })),
    ]
    const pick = options.find((o) => o.ranked.length >= half) ?? options.reduce((m, o) => (o.ranked.length > m.ranked.length ? o : m))
    return pick
  }).filter((t) => t.ranked.length > 0)
  return (
    <section className="sa-rise rounded-3xl border border-hairline bg-surface p-4 sm:p-5" style={{ animationDelay: '180ms' }}>
      <h3 className="text-[17px] font-bold text-ink">Who Wins What</h3>
      <p className="mb-3 text-[12px] text-ink-muted">The leader of this group on each question, with the next two behind it.</p>
      <div className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-4">
        {tiles.map(({ ch, ranked }, i) => {
          const win = ranked[0]
          const c = win.c
          const rest = ranked.slice(1, 3)
          // bar length = closeness to the winner (1 = level with it)
          const lo = Math.min(...ranked.map((r) => r.v))
          const hi = Math.max(...ranked.map((r) => r.v))
          const span = hi - lo || 1
          const near = (v: number) => (ch.better === 'low' ? (hi - v) / span : (v - lo) / span)
          return (
            <div
              key={ch.title}
              data-cmp={c}
              onMouseEnter={() => setFocus(c)}
              onMouseLeave={() => setFocus(null)}
              className="sa-rise sa-lift relative flex flex-col overflow-hidden rounded-2xl border p-3.5 transition-opacity duration-200"
              style={{
                animationDelay: `${240 + i * 45}ms`,
                borderColor: `${ch.tint}40`,
                backgroundImage: `radial-gradient(120% 120% at 100% 0%, ${ch.tint}22, transparent 60%)`,
              }}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[18px]"
                  style={{ background: `color-mix(in srgb, ${ch.tint} 18%, transparent)` }}
                  aria-hidden
                >
                  {ch.icon}
                </span>
                <div className="min-w-0">
                  <p className="text-[14px] font-bold leading-tight" style={{ color: ch.tint }}>
                    {ch.title}
                  </p>
                  <p className="text-[11.5px] text-ink-muted">{ch.ask}</p>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <TickerLogo symbol={displayCode(c)} size={28} />
                <span className="text-[19px] font-black text-ink">{displayCode(c)}</span>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(c) }} />
                <span className="ml-auto text-[15px] font-bold tabular-nums" style={{ color: ch.tint }}>
                  {ch.show(win.v)}
                </span>
              </div>
              {rest.length > 0 && (
                <ol className="mt-2.5 space-y-1 border-t border-hairline/70 pt-2">
                  {rest.map((r, k) => (
                    <li
                      key={r.c}
                      data-cmp={r.c}
                      onMouseEnter={(e) => {
                        e.stopPropagation()
                        setFocus(r.c)
                      }}
                      className="grid grid-cols-[1rem_3.6rem_minmax(0,1fr)_auto] items-center gap-2 text-[11.5px]"
                    >
                      <span className="text-ink-muted tabular-nums">{k + 2}</span>
                      <span className="flex items-center gap-1 font-semibold text-ink-2">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: colorOf(r.c) }} />
                        {displayCode(r.c)}
                      </span>
                      <span className="h-1.5 overflow-hidden rounded-full bg-page">
                        <span className="block h-full rounded-full" style={{ width: `${Math.max(6, near(r.v) * 100)}%`, background: `${ch.tint}99` }} />
                      </span>
                      <span className="tabular-nums text-ink-2">{ch.show(r.v)}</span>
                    </li>
                  ))}
                </ol>
              )}
              {ranked.length < codes.length && (
                <p className="mt-auto pt-2 text-[10.5px] text-ink-muted">
                  Based on {ranked.length} of {codes.length} with data
                </p>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/* ---- Strength Shape: a radar per ticker, scored within this group --------- */

export function StrengthRadar({ codes, num, colorOf, setFocus }: Common) {
  const scores = factorScores(codes, num)
  const data = FACTORS.map((f) => ({ f: f.label, ...Object.fromEntries(codes.map((c) => [c, scores[c][f.key] ?? 0])) }))
  // overall = the mean of the five, for the ranked list
  const overall = codes
    .map((c) => {
      const vs = FACTORS.map((f) => scores[c][f.key]).filter((v): v is number => v != null)
      return { c, v: vs.length ? Math.round(vs.reduce((a, b) => a + b, 0) / vs.length) : 0 }
    })
    .sort((a, b) => b.v - a.v)
  return (
    <section className="sa-rise flex flex-col rounded-3xl border border-hairline bg-surface p-4 sm:p-5" style={{ animationDelay: '220ms' }}>
      <h3 className="text-[17px] font-bold text-ink">Strength Shape</h3>
      <p className="text-[12px] text-ink-muted">Each factor ranked inside this group: the best here reaches the edge. Hover a name to see its shape.</p>
      <div className="h-80 w-full sm:h-[26rem]">
        <ResponsiveContainer debounce={80}>
          <RadarChart data={data} outerRadius="78%">
            <PolarGrid stroke="var(--color-hairline)" />
            <PolarAngleAxis dataKey="f" tick={{ fill: 'var(--color-ink-2)', fontSize: 11.5, fontWeight: 600 }} />
            <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
            {codes.map((c) => (
              <Radar
                key={c}
                dataKey={c}
                className={`cmpr cmpr-${cmpKey(c)}`}
                stroke={colorOf(c)}
                strokeWidth={1.4}
                fill={colorOf(c)}
                fillOpacity={0.07}
                animationDuration={800}
              />
            ))}
          </RadarChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {overall.map(({ c, v }) => (
          <button
            key={c}
            type="button"
            onMouseEnter={() => setFocus(c)}
            onMouseLeave={() => setFocus(null)}
            onFocus={() => setFocus(c)}
            onBlur={() => setFocus(null)}
            data-cmp={c}
            className="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px] font-semibold text-ink-2 transition hover:text-ink"
            style={{ borderColor: `${colorOf(c)}66`, background: `${colorOf(c)}14` }}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: colorOf(c) }} />
            {displayCode(c)}
            <span className="tabular-nums text-ink-muted">{v}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

/* ---- Price vs Growth: forward P/E against expected EPS growth -------------- */

// One pair of measures for the whole group (never forward P/E for some and
// trailing for others): the first of each list at least half the group has.
// Forecasts exist only where ValueSource covers the stock, so a group of
// smaller names falls back to last year's figures, and the chart says so.
const GROWTH_AXES = [
  { id: 'proj_eps', label: 'expected EPS growth', short: 'EPS growth (expected)' },
  { id: 'proj_rev', label: 'expected sales growth', short: 'Sales growth (expected)' },
  { id: 'rev1', label: "last year's sales growth", short: 'Sales growth (last year)' },
]
const PRICE_AXES = [
  { id: 'fpe', label: 'forward P/E', short: 'Forward P/E', unit: '×' },
  { id: 'pe', label: 'P/E', short: 'P/E', unit: '×' },
  { id: 'ps', label: 'price to sales', short: 'P/S', unit: '×' },
]

export function GrowthMap({ codes, num, colorOf, setFocus }: Common) {
  const half = Math.ceil(codes.length / 2)
  const have = (id: string, pos = false) => codes.filter((c) => {
    const v = num(c, id)
    return v != null && (!pos || v > 0)
  }).length
  const gx = GROWTH_AXES.find((a) => have(a.id) >= half) ?? GROWTH_AXES.reduce((m, a) => (have(a.id) > have(m.id) ? a : m))
  const py = PRICE_AXES.find((a) => have(a.id, true) >= half) ?? PRICE_AXES.reduce((m, a) => (have(a.id, true) > have(m.id, true) ? a : m))
  const CAP_Y = py.id === 'ps' ? 40 : 120
  const pts = codes
    .map((c) => {
      const g = num(c, gx.id)
      const pe = num(c, py.id)
      const cap = num(c, 'mcap') ?? 1
      return g != null && pe != null && pe > 0 ? { c, x: g, y: Math.min(pe, CAP_Y), cap, capped: pe > CAP_Y, raw: pe } : null
    })
    .filter((p): p is { c: string; x: number; y: number; cap: number; capped: boolean; raw: number } => !!p)
  // Labels that would sit on each other: within ~7% of the plot apart, the
  // later one's name goes UNDER its bubble (then right, then left), so GOOGL
  // and META both read.
  const x0_ = Math.min(0, ...pts.map((p) => p.x)) - 3
  const x1_ = Math.max(...pts.map((p) => p.x), 10) + 5
  const y1_ = Math.max(...pts.map((p) => p.y), 20) * 1.12
  const ORDER = ['top', 'bottom', 'right', 'left'] as const
  const placed: { nx: number; ny: number; pos: (typeof ORDER)[number] }[] = []
  const labelPos: Record<string, (typeof ORDER)[number]> = {}
  for (const pt of [...pts].sort((a, b) => b.cap - a.cap)) {
    const nx = (pt.x - x0_) / (x1_ - x0_)
    const ny = pt.y / y1_
    const near = placed.filter((q) => Math.abs(q.nx - nx) < 0.07 && Math.abs(q.ny - ny) < 0.09)
    const pos = ORDER.find((o) => !near.some((q) => q.pos === o)) ?? 'top'
    placed.push({ nx, ny, pos })
    labelPos[pt.c] = pos
  }
  // the size key: biggest and smallest company drawn
  const bySize = [...pts].filter((p) => p.cap > 1).sort((a, b) => b.cap - a.cap)
  const biggest = bySize[0]
  const smallest = bySize.length > 1 ? bySize[bySize.length - 1] : null
  // the names left off, and why, so nobody wonders where a ticker went
  const missing = codes
    .filter((c) => !pts.some((p) => p.c === c))
    .map((c) => {
      const pe = num(c, py.id)
      return `${displayCode(c)} (${num(c, gx.id) == null ? 'no growth figure' : pe == null ? `no ${py.short}` : 'losing money'})`
    })
  const mid = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)] ?? 0
  const mx = mid(pts.map((p) => p.x))
  const my = mid(pts.map((p) => p.y))
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const x0 = Math.min(0, ...xs) - 3
  const x1 = Math.max(...xs, 10) + 5
  const y1 = Math.max(...ys, 20) * 1.12
  return (
    <section className="sa-rise flex flex-col rounded-3xl border border-hairline bg-surface p-4 sm:p-5" style={{ animationDelay: '260ms' }}>
      <h3 className="text-[17px] font-bold text-ink">Price vs Growth</h3>
      <p className="text-[12px] text-ink-muted">
        What you pay ({py.label}, up) for the growth you get ({gx.label}, right). Bubble = company size.
        {(gx.id !== 'proj_eps' || py.id !== 'fpe') && ' Forecasts cover too few of these names, so this uses the figures most of them have.'}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10.5px] font-bold">
        <span className="rounded-full bg-up/15 px-2 py-0.5 text-up">↘ Bottom right: cheap for its growth</span>
        <span className="rounded-full bg-down/15 px-2 py-0.5 text-down">↖ Top left: pricey for its growth</span>
      </div>
      {pts.length < 2 ? (
        <p className="py-16 text-center text-[12.5px] text-ink-muted">Not enough growth and P/E figures for these tickers yet.</p>
      ) : (
        <div className="relative h-80 w-full sm:h-[26rem]">
          <ResponsiveContainer debounce={80}>
            <ScatterChart margin={{ top: 10, right: 14, bottom: 4, left: 0 }}>
              <ReferenceArea x1={mx} x2={x1} y1={0} y2={my} fill="var(--color-up)" fillOpacity={0.06} />
              <ReferenceArea x1={x0} x2={mx} y1={my} y2={y1} fill="var(--color-down)" fillOpacity={0.05} />
              <ReferenceLine x={mx} stroke="var(--color-edge)" strokeDasharray="3 4" />
              <ReferenceLine y={my} stroke="var(--color-edge)" strokeDasharray="3 4" />
              <XAxis type="number" dataKey="x" domain={[x0, x1]} tickFormatter={(v: number) => `${v.toFixed(0)}%`} tick={{ fill: 'var(--color-ink-muted)', fontSize: 11 }} tickLine={false} axisLine={false} name={gx.short} />
              <YAxis type="number" dataKey="y" domain={[0, y1]} tickFormatter={(v: number) => `${v.toFixed(0)}×`} tick={{ fill: 'var(--color-ink-muted)', fontSize: 11 }} tickLine={false} axisLine={false} width={40} name={py.short} />
              <ZAxis type="number" dataKey="cap" range={[220, 1400]} />
              <Tooltip
                cursor={false}
                content={({ active, payload }) => {
                  const p = active ? (payload?.[0]?.payload as (typeof pts)[number] | undefined) : undefined
                  if (!p) return null
                  return (
                    <div className="rounded-xl border border-edge bg-surface/95 px-3 py-2 text-[12px] shadow-2xl">
                      <b className="text-ink">{displayCode(p.c)}</b>
                      <div className="text-ink-2">{gx.short} {pctTxt(p.x, 1)}</div>
                      <div className="text-ink-2">
                        {py.short} {p.capped ? `${p.raw.toFixed(0)}× (off the top)` : `${p.y.toFixed(1)}×`}
                      </div>
                    </div>
                  )
                }}
              />
              {pts.map((p) => (
                <Scatter
                  key={p.c}
                  data={[p]}
                  fill={colorOf(p.c)}
                  className={`cmps cmps-${cmpKey(p.c)}`}
                  fillOpacity={0.85}
                  stroke={colorOf(p.c)}
                  strokeWidth={1}
                  onMouseEnter={() => setFocus(p.c)}
                  onMouseLeave={() => setFocus(null)}
                  animationDuration={700}
                >
                  <LabelList
                    dataKey="c"
                    position={labelPos[p.c] ?? 'top'}
                    offset={10}
                    formatter={(v: unknown) => displayCode(String(v))}
                    fill="var(--color-ink)"
                    fontSize={11}
                    fontWeight={700}
                  />
                </Scatter>
              ))}
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      )}
      {pts.length >= 2 && biggest && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5" title={'Bubble size\nMarket value (share price × shares). Sizes are relative and kept within a range so small companies stay visible; position, not size, says cheap or dear.'}>
            <svg viewBox="0 0 34 16" className="h-4 w-8" aria-hidden>
              <circle cx="6" cy="10" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <circle cx="22" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </svg>
            Bubble size = market cap
          </span>
          <span>
            Largest <b className="font-semibold text-ink-2">{displayCode(biggest.c)}</b> {capTxt(biggest.cap)}
          </span>
          {smallest && (
            <span>
              Smallest <b className="font-semibold text-ink-2">{displayCode(smallest.c)}</b> {capTxt(smallest.cap)}
            </span>
          )}
        </div>
      )}
      {missing.length > 0 && pts.length >= 2 && (
        <p className="mt-1 text-[11px] text-ink-muted">Not shown: {missing.join(', ')}</p>
      )}
    </section>
  )
}
