// Every Key Metric the app has for a stock, by category — the full catalogue
// behind the Profile's short pick (lib/profileMetrics.ts). Each category is a
// card; each row is the metric (linked to its Learn term), a quick read where
// the metric has a standard yardstick, the value, and a ★ that pins it to the
// Profile.
import { useMemo, useState } from 'react'
import { getEarnings, getStockMetrics, getStockQuality } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { MAX_METRICS, METRICS, METRIC_GROUPS, metricNumber, metricSource, metricValue, useProfileMetrics, type MetricDef } from '../../lib/profileMetrics'
import { termForMetric } from '../../lib/terms'
import type { Quote } from '../../types'
import { Tooltip } from '../ui/Tooltip'
import { useHints } from '../../lib/hints'

type Group = (typeof METRIC_GROUPS)[number]

const GROUP_META: Record<Group, { color: string; icon: string; blurb: string }> = {
  Trading: { color: '#3987e5', icon: 'M3 17l6-6 4 4 8-8M21 7v6h-6', blurb: 'Size, liquidity and how it moves' },
  Valuation: { color: '#0d9488', icon: 'M12 2v20M17 6H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6', blurb: 'What you pay for each $ of earnings, sales, cash' },
  Growth: { color: '#22c55e', icon: 'M4 20h16M7 16V10M12 16V6M17 16v-4', blurb: 'How fast sales, earnings and cash grow' },
  Profitability: { color: '#a855f7', icon: 'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z', blurb: 'How much of each sale it keeps' },
  Financials: { color: '#d6a03a', icon: 'M4 4h16v16H4zM4 10h16M10 4v16', blurb: 'The raw totals behind the ratios' },
  Health: { color: '#f97316', icon: 'M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 000-7.8z', blurb: 'Debt, liquidity and bankruptcy risk' },
  Dividends: { color: '#eab308', icon: 'M12 1v22M5 8h11a3 3 0 010 6H8a3 3 0 000 6h11', blurb: 'Cash returned to shareholders' },
  Events: { color: '#64748b', icon: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z', blurb: 'Dates to know' },
  Performance: { color: '#06b6d4', icon: 'M3 12h4l3-8 4 16 3-8h4', blurb: 'Price return over time' },
}

type Tone = 'good' | 'ok' | 'weak'
/** One step of a metric's scale: the range in words, what it means, and its colour. */
type Band = { when: (v: number) => boolean; range: string; word: string; tone: Tone }
type Scale = { bands: Band[]; note?: string }
type Read = { tone: Tone; word: string; scale: Scale; at: number }
const B = (when: Band['when'], range: string, word: string, tone: Tone): Band => ({ when, range, word, tone })
const ANY = () => true
// Standard yardsticks only (the same cut-offs the Financial Terms guide uses);
// metrics without a widely agreed "good" level get no read. Bands are checked
// in order, the last one catches the rest. The hover lists every band and
// marks the one this stock is in.
const growth = (): Scale => ({
  bands: [B((x) => x >= 15, '15% or more', 'Fast', 'good'), B((x) => x >= 5, '5% to 15%', 'Steady', 'ok'), B((x) => x >= 0, '0% to 5%', 'Slow', 'weak'), B(ANY, 'Below 0%', 'Shrinking', 'weak')],
})
const peScale = (what: string): Scale => ({
  bands: [B((x) => x < 0, 'Negative', 'Loss-making', 'weak'), B((x) => x < 15, 'Under 15', 'Cheap', 'good'), B((x) => x <= 25, '15 to 25', 'Fair', 'ok'), B(ANY, 'Over 25', 'Pricey', 'weak')],
  note: `Compare with the sector: fast growers often sit above 25 on ${what} for years.`,
})
const quality = (): Scale => ({ bands: [B((x) => x >= 15, '15% or more', 'Excellent', 'good'), B((x) => x >= 8, '8% to 15%', 'Decent', 'ok'), B(ANY, 'Under 8%', 'Low', 'weak')] })
const margin = (): Scale => ({ bands: [B((x) => x >= 15, '15% or more', 'Strong', 'good'), B((x) => x >= 0, '0% to 15%', 'Thin', 'ok'), B(ANY, 'Negative', 'Loss-making', 'weak')] })
const SCALES: Record<string, Scale> = {
  pe: peScale('trailing earnings'),
  fpe: peScale("next year's earnings"),
  peg: { bands: [B((x) => x > 0 && x < 1, 'Under 1', 'Cheap for its growth', 'good'), B((x) => x > 0 && x <= 2, '1 to 2', 'Fair', 'ok'), B(ANY, 'Over 2, or negative', 'Rich', 'weak')] },
  pb: {
    bands: [B((x) => x < 0, 'Negative', 'Negative book value', 'weak'), B((x) => x < 1, 'Under 1', 'Below book value', 'good'), B((x) => x <= 3, '1 to 3', 'Fair', 'ok'), B(ANY, 'Over 3', 'Pricey vs assets', 'weak')],
    note: 'Most useful for banks, insurers and asset-heavy firms; software and brands trade far above book.',
  },
  ps: {
    bands: [B((x) => x < 2, 'Under 2', 'Cheap', 'good'), B((x) => x <= 5, '2 to 5', 'Fair', 'ok'), B(ANY, 'Over 5', 'Rich', 'weak')],
    note: 'High-margin software earns a higher P/S than retailers or makers.',
  },
  pfcf: { bands: [B((x) => x < 0, 'Negative', 'Burning cash', 'weak'), B((x) => x < 15, 'Under 15', 'Cheap', 'good'), B((x) => x <= 25, '15 to 25', 'Fair', 'ok'), B(ANY, 'Over 25', 'Rich', 'weak')] },
  ey: { bands: [B((x) => x >= 6.7, '6.7% or more', 'Cheap', 'good'), B((x) => x >= 4, '4% to 6.7%', 'Fair', 'ok'), B(ANY, 'Under 4%', 'Pricey', 'weak')], note: '6.7% is the same as a P/E of 15.' },
  fcfy: { bands: [B((x) => x >= 5, '5% or more', 'Strong', 'good'), B((x) => x >= 2, '2% to 5%', 'Fair', 'ok'), B(ANY, 'Under 2%', 'Thin', 'weak')] },
  proj_rev: growth(),
  proj_eps: growth(),
  rev1: growth(),
  rev5: growth(),
  eps1: growth(),
  eps5: growth(),
  fcf5: growth(),
  r40: { bands: [B((x) => x >= 40, '40% or more', 'Passes', 'good'), B((x) => x >= 20, '20% to 40%', 'Close', 'ok'), B(ANY, 'Under 20%', 'Misses', 'weak')] },
  roe: { ...quality(), note: 'Heavy debt or buybacks can inflate ROE; check Debt / Equity too.' },
  roic: quality(),
  roa: { bands: [B((x) => x >= 5, '5% or more', 'Good', 'good'), B((x) => x >= 1, '1% to 5%', 'Decent', 'ok'), B(ANY, 'Under 1%', 'Low', 'weak')], note: 'Banks run near 1%, which is normal for them.' },
  gm: { bands: [B((x) => x >= 40, '40% or more', 'Strong', 'good'), B((x) => x >= 20, '20% to 40%', 'Average', 'ok'), B(ANY, 'Under 20%', 'Thin', 'weak')] },
  om: margin(),
  nm: margin(),
  de: { bands: [B((x) => x < 1, 'Under 1', 'Comfortable', 'good'), B((x) => x <= 2, '1 to 2', 'Moderate', 'ok'), B(ANY, 'Over 2', 'Heavy', 'weak')] },
  debitda: { bands: [B((x) => x < 3, 'Under 3', 'Healthy', 'good'), B((x) => x <= 5, '3 to 5', 'Stretched', 'ok'), B(ANY, 'Over 5', 'High', 'weak')] },
  cr: { bands: [B((x) => x >= 1.5, '1.5 or more', 'Strong', 'good'), B((x) => x >= 1, '1 to 1.5', 'Adequate', 'ok'), B(ANY, 'Under 1', 'Tight', 'weak')] },
  qr: { bands: [B((x) => x >= 1, '1 or more', 'Strong', 'good'), B((x) => x >= 0.7, '0.7 to 1', 'Adequate', 'ok'), B(ANY, 'Under 0.7', 'Tight', 'weak')] },
  ic: { bands: [B((x) => x >= 5, '5× or more', 'Easy', 'good'), B((x) => x >= 2, '2× to 5×', 'Adequate', 'ok'), B(ANY, 'Under 2×', 'Strained', 'weak')] },
  z: { bands: [B((x) => x > 3, 'Over 3', 'Safe', 'good'), B((x) => x >= 1.8, '1.8 to 3', 'Grey zone', 'ok'), B(ANY, 'Under 1.8', 'Distress', 'weak')], note: 'Not meant for banks and lenders: their loan books read as distress.' },
  f: { bands: [B((x) => x >= 7, '7 to 9', 'Strong', 'good'), B((x) => x >= 4, '4 to 6', 'Average', 'ok'), B(ANY, '0 to 3', 'Weak', 'weak')] },
}
export const readOf = (id: string, v: number): Read | null => {
  const scale = SCALES[id]
  if (!scale) return null
  const at = scale.bands.findIndex((b) => b.when(v))
  const b = scale.bands[at]
  return b ? { tone: b.tone, word: b.word, scale, at } : null
}
const TONE: Record<Tone, string> = { good: 'bg-up', ok: 'bg-warn', weak: 'bg-down' }
const TONE_TEXT: Record<Tone, string> = { good: 'text-up', ok: 'text-warn', weak: 'text-down' }

/** A row's hover: what the metric is, then How To Read — every band of its
 *  scale with this stock's one highlighted — and where the number came from. */
export function MetricTip({ m, read, shown, source }: { m: MetricDef; read: Read | null; shown: string | null; source: string }) {
  return (
    <div className="space-y-2 text-[12px] leading-snug">
      <div>
        <p className="font-semibold text-ink">{m.label}</p>
        <p className="text-ink-2">{m.desc}</p>
      </div>
      {read && (
        <div>
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">How To Read</p>
          <ul className="space-y-0.5">
            {read.scale.bands.map((b, i) => {
              const now = i === read.at
              return (
                <li key={b.range} className={`flex items-center gap-2 rounded-md px-1.5 py-0.5 ${now ? 'bg-page ring-1 ring-edge' : ''}`}>
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${TONE[b.tone]}`} />
                  <span className={`min-w-0 flex-1 ${now ? 'text-ink' : 'text-ink-2'}`}>{b.range}</span>
                  <span className={`shrink-0 font-semibold ${TONE_TEXT[b.tone]}`}>{b.word}</span>
                  {now && shown && <span className="shrink-0 font-bold tabular-nums text-ink">◀ {shown}</span>}
                </li>
              )
            })}
          </ul>
          {read.scale.note && <p className="mt-1 text-[11px] italic text-ink-muted">{read.scale.note}</p>}
        </div>
      )}
      <p className="text-[11px] text-ink-muted">
        <span className="font-semibold text-brand">Source</span> {source}
      </p>
    </div>
  )
}

export function KeyMetricsPanel({ q, code }: { q: Quote; code: string }) {
  const hintsOn = useHints()
  const [pinned, setPinned] = useProfileMetrics()
  const [query, setQuery] = useState('')
  const [hideEmpty, setHideEmpty] = useState(false)
  const quality = usePolling(() => getStockQuality(code), 60_000, [code], { readyMs: 300_000, ready: (d) => !!d.q })
  const so = quality.data?.q ?? null
  // moomoo's own figures fill whatever ValueSource hasn't captured
  const gaps = quality.data != null && METRICS.some((m) => !!m.so && (so?.metrics[m.so]?.v == null || so?.metrics[m.so]?.v === ''))
  const moomoo = usePolling(() => (gaps ? getStockMetrics(code) : Promise.resolve(null)), 3_600_000, [code, gaps])
  const earnings = usePolling(() => getEarnings(code), 3_600_000, [code])
  const mm = useMemo(() => {
    const x = { ...(moomoo.data ?? {}) }
    if (earnings.data?.next_date) x['Next Earnings Date'] = { v: earnings.data.next_date, pct: false }
    return x
  }, [moomoo.data, earnings.data])
  const asOf = so ? new Date(so.captured_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null

  const rows = useMemo(
    () =>
      METRICS.map((m) => {
        const v = metricValue(m, q, so, mm)
        const n = metricNumber(m, q, so, mm)
        const read = n != null ? readOf(m.id, n) : null
        return { m, v, read, src: metricSource(m, so, mm) }
      }),
    [q, so, mm],
  )
  const have = rows.filter((r) => r.v).length
  // letters and digits only, so "pb" finds P/B, "evebitda" EV/EBITDA, "roe" ROE %
  const squash = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '')
  const needle = squash(query)
  const match = (m: MetricDef) => !needle || [m.label, m.short ?? '', m.group].some((t) => squash(t).includes(needle))
  const full = pinned.length >= MAX_METRICS
  const togglePin = (id: string) => setPinned(pinned.includes(id) ? pinned.filter((x) => x !== id) : [...pinned, id])

  const groups = METRIC_GROUPS.map((g) => ({ g, items: rows.filter((r) => r.m.group === g && match(r.m) && (!hideEmpty || r.v)) })).filter((x) => x.items.length > 0)

  return (
    <div className="space-y-3">
      {/* coverage + tools */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="relative h-1.5 w-28 overflow-hidden rounded-full bg-edge/70">
            <span className="home-grow absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${(have / METRICS.length) * 100}%` }} />
          </span>
          <span className="text-[12px] text-ink-muted">
            <b className="tabular-nums text-ink-2">{have}</b> of {METRICS.length} available
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <label className="relative">
            <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a metric"
              aria-label="Find a metric"
              className="w-36 rounded-full border border-hairline bg-page/60 py-1 pl-7 pr-3 text-[12px] text-ink placeholder:text-ink-muted focus:border-brand/50 focus:outline-none sm:w-44"
            />
          </label>
          <button
            type="button"
            onClick={() => setHideEmpty((v) => !v)}
            aria-pressed={hideEmpty}
            className={`rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${hideEmpty ? 'border-brand/50 bg-brand/15 text-ink' : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'}`}
          >
            Hide Empty
          </button>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="rounded-xl border border-dashed border-hairline py-6 text-center text-[12.5px] text-ink-muted">No metric matches “{query}”.</p>
      ) : (
        // masonry: cards of different lengths pack without holes
        <div className="gap-3 [column-fill:_balance] @3xl/stock:columns-2 @6xl/stock:columns-3">
          {groups.map(({ g, items }, gi) => {
            const meta = GROUP_META[g]
            const n = rows.filter((r) => r.m.group === g && r.v).length
            const total = rows.filter((r) => r.m.group === g).length
            return (
              <section
                key={g}
                className="ui-rise mb-3 break-inside-avoid overflow-hidden rounded-xl border bg-surface"
                style={{ borderColor: `${meta.color}40`, animationDelay: `${gi * 40}ms` }}
              >
                <header className="flex items-center gap-2.5 px-3 py-2.5" style={{ background: `linear-gradient(90deg, ${meta.color}22, transparent 75%)` }}>
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={{ background: `${meta.color}26`, color: meta.color }}>
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d={meta.icon} />
                    </svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-bold uppercase tracking-wider text-ink">{g}</p>
                    <p className="truncate text-[11px] text-ink-muted">{meta.blurb}</p>
                  </div>
                  <span className="shrink-0 rounded-full px-2 py-px text-[10.5px] font-bold tabular-nums" style={{ background: `${meta.color}1f`, color: meta.color }}>
                    {n}/{total}
                  </span>
                </header>
                <ul className="divide-y divide-hairline/60">
                  {items.map(({ m, v, read, src }) => {
                    const term = termForMetric(m.id)
                    const on = pinned.includes(m.id)
                    const source = src === 'ValueSource' ? `ValueSource${asOf ? ` · ${asOf}` : ''}` : src === 'moomoo' ? 'moomoo' : 'no data yet'
                    return (
                      <li key={m.id} className="group/row flex items-center gap-2 px-3 py-[7px] transition-colors hover:bg-page/50">
                        <Tooltip
                          content={<MetricTip m={m} read={read} shown={v?.text ?? null} source={source} />}
                          maxWidth="20rem"
                          hoverOnly
                          className="min-w-0 flex-1 items-center gap-2"
                        >
                        {term ? (
                          <a href={`#/learn/terms/${term.key}`} className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2 decoration-dotted underline-offset-2 hover:text-ink hover:underline">
                            {m.label}
                          </a>
                        ) : (
                          <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2">{m.label}</span>
                        )}
                        {read && (
                          <span className={`inline-flex shrink-0 items-center gap-1 text-[10.5px] font-semibold ${TONE_TEXT[read.tone]}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${TONE[read.tone]}`} />
                            {/* the word where there's room; a phone keeps the dot */}
                            <span className="hidden @md/stock:inline">{read.word}</span>
                          </span>
                        )}
                        <span className={`shrink-0 text-[13px] font-semibold tabular-nums ${v?.tone === 'up' ? 'text-up' : v?.tone === 'down' ? 'text-down' : v ? 'text-ink' : 'text-ink-muted/60'}`}>
                          {v?.text ?? '—'}
                        </span>
                        </Tooltip>
                        <button
                          type="button"
                          onClick={() => togglePin(m.id)}
                          disabled={!on && full}
                          aria-pressed={on}
                          aria-label={on ? `Unpin ${m.label} from the Profile` : `Pin ${m.label} to the Profile`}
                          title={on ? 'Shown in your Profile — click to remove' : full ? `The Profile holds ${MAX_METRICS} — remove one first` : 'Show this in your Profile'}
                          className={`-mr-1 shrink-0 rounded p-0.5 text-[13px] leading-none transition disabled:opacity-30 ${
                            on ? 'text-brand' : 'text-ink-muted opacity-0 hover:text-ink focus-visible:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-60'
                          }`}
                        >
                          {on ? '★' : '☆'}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      )}
      {hintsOn && (
        <p className="text-[11px] text-ink-muted">
          ★ = shown in your Profile at the top of the page · tap a name to learn what it means · dots read the value against the usual yardstick (hover for the cut-offs).
        </p>
      )}
    </div>
  )
}
