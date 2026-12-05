import { useEffect, useMemo, useState } from 'react'
import { getCompareMetric, type CompareMetric } from '../../api/client'
import { BENCH, MARKET_GROWTH, scenario, statsOf, windowOf, type Scenario } from '../../lib/compare'
import { displayCode } from '../../lib/format'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLogo } from '../ui/TickerLogo'

/* Outlook: a 10-year scenario per ticker, never a forecast. Base = analysts'
 * 3-5 year EPS growth fading in a straight line to the market's long-run pace
 * by year 10, the P/E moving halfway to its own 5-year median, plus today's dividend
 * yield. Bull / bear bend both inputs (lib/compare scenario). Beside it, what
 * actually happened over the last 10 years (measured from saved prices) and
 * the S&P 500's 10 years as the bar to beat. */

type Row = {
  code: string
  sc: Scenario | null
  why: string | null
  gSrc: 'EPS' | 'Revenue' | null
  medianKnown: boolean
  past: number | null
  pastYears: number
}

const pct = (v: number, d = 1) => `${v > 0 ? '+' : ''}${v.toFixed(d)}%`

export function Projection({
  codes,
  colorOf,
  setFocus,
  num,
  series,
}: {
  codes: string[]
  colorOf: (c: string) => string
  setFocus: (c: string | null) => void
  num: (c: string, id: string) => number | null
  series: Record<string, { points: [string, number][]; withDivs: boolean }>
}) {
  // P/E now + its own 5-year median, rebuilt from saved statements (the same
  // series as the big chart, so today and the median are measured alike)
  const [pe, setPe] = useState<CompareMetric | null>(null)
  const key = codes.join(',')
  useEffect(() => {
    let alive = true
    setPe(null)
    getCompareMetric(codes, 'pe', 10)
      .then((d) => alive && setPe(d))
      .catch(() => alive && setPe({ metric: 'pe', label: 'P/E', unit: 'x', kind: 'val', series: {}, bands: {}, now: {}, missing: codes }))
    return () => {
      alive = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const pastOf = (c: string) => {
    const pts = series[c]?.points
    const st = pts ? statsOf(c, windowOf(pts, 10), 10) : null
    return st ? { v: st.cagr != null ? st.cagr * 100 : null, years: st.years } : { v: null, years: 0 }
  }
  const rows: Row[] = useMemo(
    () =>
      codes.map((c) => {
        const past = pastOf(c)
        const base = { code: c, past: past.v, pastYears: past.years }
        const gE = num(c, 'proj_eps')
        const gR = num(c, 'proj_rev')
        const g = gE ?? gR
        const peNow = pe?.now[c] ?? num(c, 'pe')
        const median = pe?.bands[c]?.median ?? null
        if (g == null) return { ...base, sc: null, why: 'No analyst growth estimate', gSrc: null, medianKnown: false }
        if (peNow == null || peNow <= 0) return { ...base, sc: null, why: 'Not profitable: no P/E to project from', gSrc: null, medianKnown: false }
        return { ...base, sc: scenario(g, peNow, median, num(c, 'dy') ?? 0), why: null, gSrc: gE != null ? 'EPS' : 'Revenue', medianKnown: median != null }
      }),
    [codes, num, pe, series], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const spy = pastOf(BENCH)

  if (!pe) return <SkeletonBar className="h-80 w-full rounded-3xl" />
  const ok = rows.filter((r) => r.sc)
  const vals = [
    ...ok.flatMap((r) => [r.sc!.bear, r.sc!.bull]),
    ...rows.map((r) => r.past).filter((v): v is number => v != null),
    ...(spy.v != null ? [spy.v] : []),
    0,
  ]
  // the axis: the whole range, rounded out to 5s, kept to -40 … +60
  const lo = Math.max(-40, Math.floor((Math.min(...vals) - 2) / 5) * 5)
  const hi = Math.min(60, Math.ceil((Math.max(...vals) + 2) / 5) * 5)
  const x = (v: number) => `${((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * 100}%`
  const ticks: number[] = []
  const step = hi - lo > 50 ? 10 : 5
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t)
  const sorted = [...rows].sort((a, b) => (b.sc?.base ?? -999) - (a.sc?.base ?? -999))

  return (
    <section className="sa-rise relative overflow-hidden rounded-3xl border border-hairline bg-surface p-4 sm:p-5">
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[17px] font-bold text-ink">10-Year Scenario</h3>
        <span className="rounded-full border border-warn/40 bg-warn/10 px-2 py-px text-[10.5px] font-bold uppercase tracking-wider text-warn">A Scenario, Not a Forecast</span>
      </div>
      <p className="mb-4 max-w-3xl text-[12px] text-ink-muted">
        The yearly return each would make if analysts&apos; growth fades to the market&apos;s {MARKET_GROWTH}% by year 10 and its P/E moves halfway back to its own
        5-year median, with dividends at today&apos;s yield. Beside it: what the last 10 years actually returned.
      </p>

      {/* the range strip: one row per ticker on a shared % a year axis */}
      <div className="relative">
        <div className="space-y-1.5">
          {sorted.map((r, i) => (
            <div
              key={r.code}
              data-cmp={r.code}
              onMouseEnter={() => setFocus(r.code)}
              onMouseLeave={() => setFocus(null)}
              className="sa-rise grid grid-cols-[4.5rem_1fr] items-center gap-2 transition-all duration-200 sm:grid-cols-[6rem_1fr_7.5rem]"
              style={{ animationDelay: `${80 + i * 50}ms` }}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorOf(r.code) }} />
                <span className="truncate text-[12.5px] font-bold text-ink">{displayCode(r.code)}</span>
              </span>
              <div className="relative h-9 rounded-lg bg-page">
                {ticks.map((t) => (
                  <span key={t} className={`absolute inset-y-0 w-px ${t === 0 ? 'bg-edge' : 'bg-hairline/60'}`} style={{ left: x(t) }} />
                ))}
                {spy.v != null && <span className="absolute inset-y-0 border-l-2 border-dashed border-ink-muted/60" style={{ left: x(spy.v) }} />}
                {r.sc ? (
                  <>
                    <span
                      className="absolute top-1/2 h-3 -translate-y-1/2 rounded-full"
                      style={{
                        left: x(r.sc.bear),
                        width: `calc(${x(r.sc.bull)} - ${x(r.sc.bear)})`,
                        background: `linear-gradient(90deg, ${colorOf(r.code)}40, ${colorOf(r.code)}a0)`,
                      }}
                      title={`Bear ${pct(r.sc.bear)} · Bull ${pct(r.sc.bull)} a year`}
                    />
                    <span
                      className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface shadow"
                      style={{ left: x(r.sc.base), background: colorOf(r.code) }}
                      title={`Base ${pct(r.sc.base)} a year`}
                    />
                  </>
                ) : (
                  <span className="absolute inset-0 grid place-items-center text-[11px] text-ink-muted">{r.why}</span>
                )}
                {r.past != null && (
                  <span
                    className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 bg-surface"
                    style={{ left: x(r.past), borderColor: colorOf(r.code) }}
                    title={`Past ${r.pastYears >= 9.5 ? '10' : r.pastYears.toFixed(0)} years: ${pct(r.past)} a year (measured)`}
                  />
                )}
              </div>
              <div className="col-span-2 flex items-baseline justify-between gap-2 pl-[4.5rem] text-[11.5px] sm:col-span-1 sm:block sm:pl-0 sm:text-right">
                {r.sc ? (
                  <>
                    <span className={`text-[14px] font-black tabular-nums ${r.sc.base >= 0 ? 'text-up' : 'text-down'}`}>{pct(r.sc.base)}/yr</span>
                    <span className="block tabular-nums text-ink-muted" title="$10,000 after 10 years at the base return">
                      $10k → ${Math.round((10000 * Math.pow(1 + r.sc.base / 100, 10)) / 100) / 10}k
                    </span>
                  </>
                ) : (
                  <span className="text-ink-muted">-</span>
                )}
              </div>
            </div>
          ))}
        </div>
        {/* the axis */}
        <div className="mt-1 grid grid-cols-[4.5rem_1fr] gap-2 sm:grid-cols-[6rem_1fr_7.5rem]">
          <span />
          <div className="relative h-4 text-[10.5px] tabular-nums text-ink-muted">
            {ticks.map((t) => (
              <span key={t} className="absolute -translate-x-1/2" style={{ left: x(t) }}>
                {t}%
              </span>
            ))}
          </div>
        </div>
      </div>
      {/* legend */}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-ink-2">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-7 rounded-full bg-gradient-to-r from-ink-muted/30 to-ink-muted/70" /> Bear to Bull
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-ink-2" /> Base
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rotate-45 border-2 border-ink-2" /> Past 10 Years (Measured)
        </span>
        {spy.v != null && (
          <span className="flex items-center gap-1.5">
            <span className="h-3 border-l-2 border-dashed border-ink-muted" /> S&amp;P 500 Past 10 Years ({pct(spy.v)}/yr)
          </span>
        )}
      </div>

      {/* how each is built */}
      <div className="mt-5 grid gap-2.5 @2xl:grid-cols-2 @5xl:grid-cols-4">
        {sorted
          .filter((r) => r.sc)
          .map((r) => {
            const s = r.sc!
            return (
              <div
                key={r.code}
                data-cmp={r.code}
                onMouseEnter={() => setFocus(r.code)}
                onMouseLeave={() => setFocus(null)}
                className="rounded-2xl border p-3 transition-all duration-200"
                style={{ borderColor: `${colorOf(r.code)}44`, background: `linear-gradient(160deg, ${colorOf(r.code)}14, transparent 60%)` }}
              >
                <div className="mb-2 flex items-center gap-2">
                  <TickerLogo symbol={displayCode(r.code)} size={20} rounded="rounded" />
                  <span className="text-[13px] font-bold text-ink">{displayCode(r.code)}</span>
                  <span className="ml-auto flex gap-1 text-[10.5px] font-bold tabular-nums">
                    <span className="rounded bg-down/10 px-1.5 py-px text-down">{pct(s.bear, 0)}</span>
                    <span className="rounded bg-edge px-1.5 py-px text-ink">{pct(s.base, 0)}</span>
                    <span className="rounded bg-up/10 px-1.5 py-px text-up">{pct(s.bull, 0)}</span>
                  </span>
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11.5px]">
                  <dt className="text-ink-muted">Growth</dt>
                  <dd className="text-right tabular-nums text-ink-2">
                    {pct(s.g)} → {MARKET_GROWTH}% <span className="text-ink-muted">({r.gSrc})</span>
                  </dd>
                  <dt className="text-ink-muted">P/E</dt>
                  <dd className="text-right tabular-nums text-ink-2">
                    {s.peNow.toFixed(1)} → {s.exitBase.toFixed(1)}{' '}
                    <span className="text-ink-muted">{r.medianKnown ? '(halfway to own median)' : '(held: no history)'}</span>
                  </dd>
                  <dt className="text-ink-muted">Dividend</dt>
                  <dd className="text-right tabular-nums text-ink-2">{s.dy > 0 ? `${s.dy.toFixed(2)}%` : 'None'}</dd>
                  <dt className="text-ink-muted">Past 10Y</dt>
                  <dd className="text-right tabular-nums text-ink-2">{r.past != null ? `${pct(r.past)}/yr` : '-'}</dd>
                </dl>
              </div>
            )
          })}
      </div>
      <ul className="mt-4 list-disc space-y-0.5 pl-5 text-[11px] text-ink-muted">
        <li>
          <b className="text-ink-2">Base:</b> analysts&apos; 3-5 year EPS growth (revenue growth when there is none), fading in a straight line to {MARKET_GROWTH}%
          by year 10; the P/E ends halfway between today's and its own 5-year median (kept between 8 and 60).
        </li>
        <li>
          <b className="text-ink-2">Bull:</b> growth a quarter faster, ending at the higher of today&apos;s P/E and the median.{' '}
          <b className="text-ink-2">Bear:</b> growth halved, ending 15% under the lower of the two.
        </li>
        <li>
          <b className="text-ink-2">P/E:</b> rebuilt from saved statements, the same as the big chart. Without loaded history it stays at today&apos;s (load it
          from the chart&apos;s P/E view).
        </li>
      </ul>
    </section>
  )
}
