import { useState } from 'react'
import { stockHref } from '../../hooks/useHashRoute'
import { RACE_TO_CHART, type ChartMetric } from '../../lib/compare'
import { displayCode, money } from '../../lib/format'
import { metricDef } from '../../lib/profileMetrics'
import type { Account, Valuation } from '../../types'
import { TickerLogo } from '../ui/TickerLogo'

type Common = { codes: string[]; colorOf: (c: string) => string; setFocus: (c: string | null) => void }

/* ---- Fair value: a tug-of-war around the fair-value line ------------------- */

export function FairValueBars({ codes, vals, setFocus, account }: Common & { vals: Record<string, Valuation> | null; account: Account }) {
  const rows = codes.map((c) => ({ c, v: vals?.[c] })).sort((a, b) => (a.v?.discount_pct ?? 999) - (b.v?.discount_pct ?? 999))
  const span = Math.max(20, ...rows.map((r) => Math.abs(r.v?.discount_pct ?? 0)))
  return (
    <section className="sa-rise flex flex-col rounded-3xl border border-hairline bg-surface p-4 sm:p-5" style={{ animationDelay: '300ms' }}>
      <h3 className="text-[17px] font-bold text-ink">Price vs Fair Value</h3>
      <p className="mb-4 text-[12px] text-ink-muted">ValueSource&apos;s fair value is the centre line: green pulls left (cheaper), red pulls right (dearer).</p>
      <div className="mb-1 grid grid-cols-[5rem_minmax(0,1fr)] text-[10.5px] font-bold uppercase tracking-wider">
        <span />
        <div className="flex justify-between">
          <span className="text-up">← Below</span>
          <span className="text-ink-muted">Fair</span>
          <span className="text-down">Above →</span>
        </div>
      </div>
      <ul className="flex flex-1 flex-col justify-around gap-2">
        {rows.map(({ c, v }, i) => {
          const d = v?.discount_pct
          // up to 40% of the track each way, so the % tag never covers the name
          const w = d == null ? 0 : (Math.min(Math.abs(d), span) / span) * 40
          return (
            <li
              key={c}
              data-cmp={c}
              onMouseEnter={() => setFocus(c)}
              onMouseLeave={() => setFocus(null)}
              className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2 transition-opacity duration-200"
            >
              <a href={stockHref(c, account)} className="flex items-center gap-1.5 text-[13px] font-bold text-ink ticker-link">
                <TickerLogo symbol={displayCode(c)} size={18} rounded="rounded" />
                {displayCode(c)}
              </a>
              <div className="relative h-7">
                <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-edge" />
                {d != null ? (
                  <>
                    <span
                      className="sa-bar absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full"
                      style={{
                        animationDelay: `${350 + i * 60}ms`,
                        transformOrigin: d < 0 ? 'right center' : 'left center',
                        ...(d < 0 ? { right: '50%' } : { left: '50%' }),
                        width: `${w}%`,
                        background: d < 0 ? 'linear-gradient(270deg, color-mix(in srgb, var(--color-up) 35%, transparent), var(--color-up))' : 'linear-gradient(90deg, color-mix(in srgb, var(--color-down) 35%, transparent), var(--color-down))',
                      }}
                    />
                    <span
                      className="absolute top-1/2 grid h-7 -translate-y-1/2 place-items-center rounded-full border-2 px-1.5 text-[11px] font-black tabular-nums text-ink shadow-lg"
                      style={{
                        ...(d < 0 ? { right: `calc(50% + ${w}% - 4px)` } : { left: `calc(50% + ${w}% - 4px)` }),
                        borderColor: d < 0 ? 'var(--color-up)' : 'var(--color-down)',
                        background: 'var(--color-surface)',
                      }}
                      title={`${v?.oracle_value != null ? `Fair value ${money(v.oracle_value)}` : ''}${v?.moat ? ` · ${v.moat === 'WIDE' ? 'Wide' : v.moat === 'NARROW' ? 'Narrow' : 'No'} moat` : ''}`}
                    >
                      {d > 0 ? '+' : ''}
                      {d.toFixed(0)}%
                    </span>
                  </>
                ) : (
                  <span className="absolute inset-0 grid place-items-center text-[11.5px] text-ink-muted">No fair value yet</span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
        {rows
          .filter((r) => r.v?.moat === 'WIDE' || r.v?.moat === 'NARROW')
          .map((r) => (
            <span key={r.c} className={`rounded-full px-2 py-0.5 font-semibold ${r.v?.moat === 'WIDE' ? 'bg-up/12 text-up' : 'bg-warn/12 text-warn'}`}>
              🏰 {displayCode(r.c)} {r.v?.moat === 'WIDE' ? 'Wide' : 'Narrow'} moat
            </span>
          ))}
      </div>
    </section>
  )
}

/* ---- Metric races: every number as a ranked bar race ---------------------- */

type Better = 'low' | 'high' | null
const TABS: { id: string; label: string; rows: [string, Better][] }[] = [
  { id: 'val', label: 'Valuation', rows: [['pe', 'low'], ['fpe', 'low'], ['peg', 'low'], ['ps', 'low'], ['pfcf', 'low'], ['pb', 'low']] },
  { id: 'growth', label: 'Growth', rows: [['proj_rev', 'high'], ['proj_eps', 'high'], ['rev1', 'high'], ['rev5', 'high'], ['eps5', 'high'], ['mcap', null]] },
  { id: 'profit', label: 'Profitability', rows: [['gm', 'high'], ['om', 'high'], ['nm', 'high'], ['roe', 'high'], ['roic', 'high']] },
  { id: 'health', label: 'Health', rows: [['de', 'low'], ['cr', 'high'], ['z', 'high']] },
  { id: 'div', label: 'Dividends', rows: [['dy', 'high'], ['payout', null]] },
]

export function MetricRaces({
  codes,
  colorOf,
  setFocus,
  num,
  text,
  onChart,
}: Common & { num: (c: string, id: string) => number | null; text: (c: string, id: string) => string | null; onChart?: (m: ChartMetric) => void }) {
  const [tab, setTab] = useState('val')
  const rows = TABS.find((t) => t.id === tab)!.rows
  return (
    <section className="sa-rise rounded-3xl border border-hairline bg-surface p-4 sm:p-5" style={{ animationDelay: '340ms' }}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="min-w-[12rem] flex-1">
          <h3 className="text-[17px] font-bold text-ink">The Numbers</h3>
          <p className="text-[12px] text-ink-muted">Each metric as a race, the best first and crowned.</p>
        </div>
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1" style={{ scrollbarWidth: 'none' }}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`shrink-0 cursor-pointer rounded-full px-3 py-1 text-[12.5px] font-semibold transition ${tab === t.id ? 'bg-ink text-page' : 'text-ink-muted hover:bg-page hover:text-ink-2'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div key={tab} className="grid gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3">
        {rows.map(([id, better], k) => {
          const m = metricDef(id)
          if (!m) return null
          const items = codes.map((c) => ({ c, v: num(c, id), t: text(c, id) }))
          const rank = (x: { v: number | null }) => (x.v == null ? Infinity : better === 'low' ? (x.v > 0 ? x.v : 1e12) : -x.v)
          items.sort((a, b) => rank(a) - rank(b))
          const best = better && items[0]?.v != null && (better === 'high' || items[0].v > 0) ? items[0].c : null
          const maxAbs = Math.max(1e-9, ...items.map((x) => Math.abs(x.v ?? 0)))
          return (
            <div key={id} className="sa-rise rounded-2xl border border-hairline bg-page/40 p-3" style={{ animationDelay: `${k * 50}ms` }} title={m.desc}>
              <div className="mb-2 flex items-baseline gap-2">
                <p className="text-[13.5px] font-bold text-ink">{m.label}</p>
                {better && <span className="text-[10.5px] font-semibold text-ink-muted">{better === 'low' ? 'lower is better' : 'higher is better'}</span>}
                {onChart && RACE_TO_CHART[id] && (
                  <button
                    type="button"
                    onClick={() => onChart(RACE_TO_CHART[id])}
                    title="Draw this number's 10-year history on the big chart"
                    className="ml-auto shrink-0 cursor-pointer rounded-full border border-[#f472b6]/40 px-2 py-0.5 text-[10.5px] font-semibold text-[#f472b6] hover:bg-[#f472b6]/10"
                  >
                    History ↗
                  </button>
                )}
              </div>
              <ul className="space-y-1.5">
                {items.map((x, i) => {
                  const neg = x.v != null && x.v < 0
                  return (
                    <li
                      key={x.c}
                      data-cmp={x.c}
                      onMouseEnter={() => setFocus(x.c)}
                      onMouseLeave={() => setFocus(null)}
                      className="grid grid-cols-[3.6rem_minmax(0,1fr)_4.8rem] items-center gap-2 transition-opacity duration-200"
                    >
                      <span className="flex items-center gap-1 text-[12px] font-bold text-ink">
                        {x.c === best ? <span className="sa-crown text-[12px]">👑</span> : <span className="h-2 w-2 rounded-full" style={{ background: colorOf(x.c) }} />}
                        {displayCode(x.c)}
                      </span>
                      <span className="h-3 overflow-hidden rounded-full bg-hairline/40">
                        {x.v != null && (
                          <span
                            className="sa-bar block h-full rounded-full"
                            style={{
                              ['--sa-fill' as string]: String(Math.max(0.03, Math.abs(x.v) / maxAbs)),
                              animationDelay: `${120 + i * 45}ms`,
                              background: neg ? 'var(--color-down)' : `linear-gradient(90deg, ${colorOf(x.c)}55, ${colorOf(x.c)})`,
                              boxShadow: x.c === best ? `0 0 12px ${colorOf(x.c)}` : undefined,
                            }}
                          />
                        )}
                      </span>
                      <span className={`text-right text-[13px] tabular-nums ${x.c === best ? 'font-black text-ink' : x.t ? 'font-semibold text-ink-2' : 'text-ink-muted/60'}`}>{x.t ?? '—'}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </div>
      <p className="mt-3 text-[11px] text-ink-muted">From moomoo&apos;s quote and ValueSource (moomoo fills what ValueSource hasn&apos;t captured). A loss shows red and never wins a lower-is-better race.</p>
    </section>
  )
}
