import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { getStockQuality } from '../../api/client'
import { bucketFromDiscount, bucketLabel } from '../../lib/valuation'
import type { StockQuality } from '../../types'
import { InfoTip, Tooltip as Tip } from '../ui/Tooltip'

/* Stock page → Valuation & Quality → ValueSource Details: what the capture
 * extension saved when this stock was opened on ValueSource
 * (valuesource_details). Three parts:
 *   Quality Ranks   the six QRANK ranks as badges; hover one for its sub-ranks,
 *                   with Altman Z (bankruptcy risk) and Piotroski F (0-9)
 *   Getting Better? margins and returns TTM vs their 5-year average, and
 *                   revenue / EPS / FCF growth over 1, 5 and 10 years
 *   Revenue Mix     segments or regions per year, with the latest year's
 *                   share and year-on-year change
 * Saved data only: nothing here calls ValueSource. The one live input is the
 * price: the saved Valuation rank goes stale as the stock moves, so its badge
 * is worked out from today's price against the captured fair value. */

const RANKS: [string, string][] = [
  ['PREDICTABILITY_RANK', 'Predictability'],
  ['PROFITABILITY_RANK', 'Profitability'],
  ['GROWTH_RANK', 'Growth'],
  ['FINANCIAL_STRENGTH_RANK', 'Financial Strength'],
  ['MOAT_RANK', 'Moat'],
  ['VALUATION_RANK', 'Valuation'],
]
const SUB: Record<string, string> = {
  REVENUE_RANK: 'Revenue', OPERATING_INCOME_RANK: 'Operating Income', CFO_RANK: 'Operating Cash Flow',
  ROE_RANK: 'ROE', ROIC_RANK: 'ROIC', GPM_RANK: 'Gross Margin', OPM_RANK: 'Operating Margin',
  ESTIMATES_GROWTH_RANK: 'Estimates', HISTORICAL_GROWTH_RANK: 'History', DEBT_RANK: 'Debt', EFFICIENCY_RANK: 'Efficiency',
  PP_VALUE: 'Fair Value',
}
const GOOD = ['HIGH', 'WIDE', 'GOOD', 'UNDERVALUED', 'VERY_UNDERVALUED']
const BAD = ['LOW', 'NEGATIVE', 'NO_MOAT', 'BAD', 'POOR', 'OVERVALUED', 'VERY_OVERVALUED']
const tone = (v: string) => (GOOD.includes(v) ? 'up' : BAD.includes(v) ? 'down' : 'warn')
const word = (v: string) => (/^\d/.test(v) ? `$${v}` : v.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()))
const TONE: Record<string, string> = {
  up: 'border-up/40 bg-up/10 text-up',
  down: 'border-down/40 bg-down/10 text-down',
  warn: 'border-warn/40 bg-warn/10 text-warn',
}

const TREND: [string, string, string][] = [
  ['Gross Margin', 'Gross Profit Margin', 'Gross Profit Margin (5-year Average)'],
  ['Operating Margin', 'Operating Profit Margin (TTM)', 'Operating Profit Margin (5-year Average)'],
  ['Net Margin', 'Net Profit Margin (TTM)', 'Net Profit Margin (5-year Average)'],
  ['Return On Equity', 'Return on Equity (TTM)', 'Return on Equity (5-year Average)'],
  ['Return On Invested Capital', 'Return on Invested Capital (TTM)', 'Return on Invested Capital (5-year Average)'],
  ['Return On Assets', 'Return on Assets (TTM)', 'Return on Assets (5-year Average)'],
]
const GROWTH: [string, string][] = [
  ['Revenue', 'Revenue Growth Rate'],
  ['EPS', 'EPS Growth Rate'],
  ['EPS (No One-Offs)', 'EPS Growth Rate Without NRI'],
  ['Free Cash Flow', 'Free Cash Flow Growth Rate'],
]
const MIX_COLORS = ['#2ec5d3', '#a78bfa', '#f59e0b', '#22c55e', '#ec6aa0', '#3987e5', '#94a3b8', '#eab308']

const num = (q: StockQuality, name: string): number | null => {
  const v = q.metrics[name]?.v
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
const pct = (v: number | null, dp = 1) => (v == null ? '—' : `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(dp)}%`)
const compactUsd = (m: number) => (Math.abs(m) >= 1000 ? `$${(m / 1000).toFixed(m >= 10000 ? 0 : 1)}B` : `$${Math.round(m)}M`)

export function OracleDetails({ code, lastPrice }: { code: string; lastPrice: number | null }) {
  const [q, setQ] = useState<StockQuality | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    setQ(undefined)
    getStockQuality(code)
      .then((r) => live && setQ(r.q))
      .catch(() => live && setQ(null))
    return () => {
      live = false
    }
  }, [code])

  if (q === undefined) return <div className="h-24 animate-pulse rounded-xl bg-surface" />
  if (!q)
    return (
      <p className="rounded-xl border border-hairline bg-surface px-4 py-3 text-[12.5px] text-ink-muted">
        Not captured yet. Open this stock on ValueSource with the capture extension (tools/valuesource-capture) and its ranks, business trend and
        revenue mix land here.
      </p>
    )
  return (
    <div className="space-y-4">
      <QualityRanks q={q} lastPrice={lastPrice} />
      <div className="grid gap-4 @4xl/stock:grid-cols-2">
        <BusinessTrend q={q} />
        <RevenueMix q={q} />
      </div>
    </div>
  )
}

/** The Valuation badge at today's price, or null without a price + fair value. */
function liveValuation(q: StockQuality, savedRank: string, price: number | null) {
  const fair = Number(q.ranks.find((x) => x.name === 'VALUATION_RANK')?.details.find((d) => d.name === 'PP_VALUE')?.value)
  if (price == null || !(fair > 0)) return null
  const dp = (price / fair - 1) * 100
  const bucket = bucketFromDiscount(dp)
  return {
    label: bucketLabel(bucket),
    tone: /Under/i.test(bucket) ? 'up' : /Over/i.test(bucket) ? 'down' : 'warn',
    hint: [
      '**At Today’s Price**',
      `Price: $${price.toFixed(2)}`,
      `Fair Value: $${fair.toFixed(2)}`,
      `Gap: ${dp >= 0 ? '+' : '−'}${Math.abs(dp).toFixed(1)}%`,
      `ValueSource Rank: ${word(savedRank)} on ${new Date(q.captured_at).toLocaleDateString()}`,
    ].join('\n'),
  }
}

const text = (q: StockQuality, name: string) => {
  const v = q.metrics[name]?.v
  return typeof v === 'string' ? v : ''
}
const fx = (v: number | null, dp = 2) => (v == null ? '—' : v.toFixed(dp))

/** Altman Z hover: the zones, the balance-sheet numbers ValueSource saved that
 *  feed it (it doesn't save the five ratios themselves), and a warning when the
 *  formula doesn't fit the business (banks / lenders). */
function altmanTip(q: StockQuality, z: number | null, zWord: string): string {
  const lender = /financial|bank|credit|insurance|capital markets|mortgage/i.test(`${text(q, 'Sector')} ${text(q, 'Industry')}`)
  return [
    `**Altman Z: ${z == null ? 'no data' : `${z.toFixed(1)} (${zWord})`}**`,
    'Safe: over 3',
    'Grey Zone: 1.8 to 3',
    'Distress: under 1.8',
    'Built From: working capital, retained earnings, operating profit, market value vs debts, and sales, each over total assets',
    '',
    '**Related Numbers**',
    `Current Ratio: ${fx(num(q, 'Current Ratio'))}`,
    `Debt / Equity: ${fx(num(q, 'Total Debt / Equity'))}`,
    `Interest Coverage: ${fx(num(q, 'Interest Coverage'), 1)}×`,
    `Asset Turnover: ${fx(num(q, 'Asset Turnover Ratio'))}`,
    ...(lender
      ? ['', `**Not meant for this stock.** ${text(q, 'Industry') || 'A financial company'}: a lender's assets are mostly loans, so sales and working capital look tiny next to them and the score reads low by design. Judge it by the numbers above instead.`]
      : []),
  ].join('\n')
}

function piotroskiTip(q: StockQuality, f: number | null): string {
  return [
    `**Piotroski F: ${f == null ? 'no data' : `${f} / 9`}**`,
    'Strong: 7 to 9',
    'Middling: 4 to 6',
    'Weak: 0 to 3',
    'Profit Tests: positive profit, positive operating cash flow, return on assets rising, cash flow above profit',
    'Debt Tests: long-term debt falling, current ratio rising, no new shares issued',
    'Efficiency Tests: gross margin rising, asset turnover rising',
    '',
    `Return On Assets: ${pct(num(q, 'Return on Assets (TTM)'))}`,
    `Cash Flow vs Profit: ${fx(num(q, 'Operating Cash Flow to Net Income Ratio'))}×`,
  ].join('\n')
}

function QualityRanks({ q, lastPrice }: { q: StockQuality; lastPrice: number | null }) {
  const z = num(q, "Altman's Z Score")
  const f = num(q, 'Piotroski F-Score')
  const zTone = z == null ? 'text-ink-muted' : z > 3 ? 'text-up' : z >= 1.8 ? 'text-warn' : 'text-down'
  const zWord = z == null ? 'no data' : z > 3 ? 'safe' : z >= 1.8 ? 'grey zone' : 'distress'
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <h4 className="mb-2.5 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
        Quality Ranks
        <InfoTip
          content={[
            "QRANK Ranks: ValueSource's quality ranks. Hover a badge to see what it is made of.",
            'Altman Z: bankruptcy risk from five balance-sheet ratios. **Over 3** is safe, **under 1.8** is distress. *Not meant for banks.*',
            'Piotroski F: nine pass / fail tests of profit, debt and efficiency. **7+** is strong, **3 or less** is weak.',
          ].join('\n')}
        />
      </h4>
      <div className="flex flex-wrap gap-2">
        {RANKS.map(([key, name]) => {
          const r = q.ranks.find((x) => x.name === key)
          if (!r?.value) return null
          const live = key === 'VALUATION_RANK' ? liveValuation(q, r.value, lastPrice) : null
          const t = live?.tone ?? tone(r.value)
          const parts = r.details.filter((d) => !(live && d.name === 'PP_VALUE')).map((d) => `${SUB[d.name] ?? word(d.name)}: ${word(d.value)}`)
          const tip = [`**${name}: ${word(r.value)}**`, ...(parts.length ? parts : ['No sub-ranks for this one.']), ...(live ? ['', live.hint] : [])].join('\n')
          return (
            <Tip key={key} content={tip} maxWidth="18rem">
              <span tabIndex={0} className={`ui-lift block cursor-help rounded-lg border px-2.5 py-1.5 text-left transition ${TONE[t]}`}>
                <span className="block text-[10px] font-semibold uppercase tracking-wider opacity-80">{name}</span>
                <span className="block text-[13px] font-bold">{live?.label ?? word(r.value)}</span>
              </span>
            </Tip>
          )
        })}
        <Tip content={altmanTip(q, z, zWord)} maxWidth="20rem">
          <span tabIndex={0} className="block cursor-help rounded-lg border border-hairline bg-page/40 px-2.5 py-1.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">Altman Z</span>
            <span className={`block text-[13px] font-bold tabular-nums ${zTone}`}>
              {z == null ? '—' : z.toFixed(1)} <span className="text-[11px] font-semibold">{zWord}</span>
            </span>
          </span>
        </Tip>
        <Tip content={piotroskiTip(q, f)} maxWidth="20rem">
        <span tabIndex={0} className="block cursor-help rounded-lg border border-hairline bg-page/40 px-2.5 py-1.5">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">Piotroski F</span>
          <span className="flex items-center gap-1.5">
            <span className={`text-[13px] font-bold tabular-nums ${f == null ? 'text-ink-muted' : f >= 7 ? 'text-up' : f > 3 ? 'text-warn' : 'text-down'}`}>
              {f == null ? '—' : `${f} / 9`}
            </span>
            {f != null && (
              <span className="flex gap-0.5" aria-hidden>
                {Array.from({ length: 9 }, (_, i) => (
                  <span key={i} className={`h-2.5 w-1 rounded-full ${i < f ? (f >= 7 ? 'bg-up' : f > 3 ? 'bg-warn' : 'bg-down') : 'bg-edge'}`} />
                ))}
              </span>
            )}
          </span>
        </span>
        </Tip>
      </div>
    </div>
  )
}

function BusinessTrend({ q }: { q: StockQuality }) {
  const rows = TREND.map(([label, now, avg]) => ({ label, now: num(q, now), avg: num(q, avg) })).filter((r) => r.now != null)
  const growth = GROWTH.map(([label, base]) => ({
    label,
    y1: num(q, `1-year ${base}`),
    y5: num(q, `5-year ${base}`),
    y10: num(q, `10-year ${base}`),
  })).filter((g) => g.y1 != null || g.y5 != null || g.y10 != null)
  const maxG = Math.max(1, ...growth.flatMap((g) => [g.y1, g.y5, g.y10].map((v) => Math.min(100, Math.abs(v ?? 0)))))
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <h4 className="mb-2.5 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
        Is The Business Getting Better?
        <InfoTip content="TTM (the last 12 months) against the 5-year average: ▲ means better than its own usual. Growth rates are yearly averages (compounded) over 1, 5 and 10 years." />
      </h4>
      <table className="w-full text-[12.5px] tabular-nums">
        <thead>
          <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
            <th className="py-1 font-semibold">Measure</th>
            <th className="py-1 text-right font-semibold">Now (TTM)</th>
            <th className="py-1 text-right font-semibold">5-Yr Avg</th>
            <th className="py-1 text-right font-semibold" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const d = r.avg == null ? null : (r.now as number) - r.avg
            return (
              <tr key={r.label} className="border-t border-hairline">
                <td className="py-1.5 text-ink-2">{r.label}</td>
                <td className="py-1.5 text-right font-semibold text-ink">{pct(r.now)}</td>
                <td className="py-1.5 text-right text-ink-muted">{pct(r.avg)}</td>
                <td className={`w-16 py-1.5 text-right text-[11.5px] font-semibold ${d == null ? 'text-ink-muted' : d >= 0 ? 'text-up' : 'text-down'}`}>
                  {d == null ? '' : `${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)}`}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {growth.length > 0 && (
        <div className="mt-4 space-y-2.5">
          <div className="flex items-center gap-3 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
            <span className="flex-1">Growth A Year</span>
            <span className="w-12 text-right">1 Yr</span>
            <span className="w-12 text-right">5 Yr</span>
            <span className="w-12 text-right">10 Yr</span>
          </div>
          {growth.map((g) => (
            <div key={g.label} className="flex items-center gap-3 text-[12.5px]">
              <span className="flex-1 truncate text-ink-2">{g.label}</span>
              {[g.y1, g.y5, g.y10].map((v, i) => (
                <span key={i} className="w-12 text-right">
                  <span className={`block font-semibold tabular-nums ${v == null ? 'text-ink-muted' : v >= 0 ? 'text-up' : 'text-down'}`}>{pct(v, 0)}</span>
                  <span className="mt-0.5 block h-1 overflow-hidden rounded-full bg-page/70">
                    <span
                      className={`block h-full rounded-full ${v != null && v < 0 ? 'bg-down' : 'bg-up'}`}
                      style={{ width: `${v == null ? 0 : (Math.min(100, Math.abs(v)) / maxG) * 100}%` }}
                    />
                  </span>
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function RevenueMix({ q }: { q: StockQuality }) {
  const [kind, setKind] = useState<'segments' | 'regions'>('segments')
  const rows = (kind === 'segments' ? q.segments : q.regions).filter((r) => r.revenue != null && (r.revenue as number) > 0)
  const { data, labels, latest } = useMemo(() => {
    const years = [...new Set(rows.map((r) => r.year))].sort((a, b) => a - b).slice(-6)
    const last = years[years.length - 1]
    const totals = new Map<string, number>()
    for (const r of rows) if (years.includes(r.year)) totals.set(r.label, (totals.get(r.label) ?? 0) + (r.revenue as number))
    const labels = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l)
    const data = years.map((y) => {
      const o: Record<string, number | string> = { year: String(y) }
      for (const r of rows) if (r.year === y) o[r.label] = r.revenue as number
      return o
    })
    const latest = rows.filter((r) => r.year === last).sort((a, b) => (b.revenue as number) - (a.revenue as number))
    return { data, labels, latest }
  }, [rows])
  const color = (l: string) => MIX_COLORS[labels.indexOf(l) % MIX_COLORS.length]
  return (
    <div className="flex h-full flex-col rounded-xl border border-hairline bg-surface p-4">
      <div className="mb-2.5 flex items-center gap-2">
        <h4 className="text-[13px] font-semibold text-ink">Revenue Mix</h4>
        <div className="ml-auto inline-flex rounded-lg border border-hairline bg-page/50 p-0.5">
          {(['segments', 'regions'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${kind === k ? 'bg-brand/20 text-brand' : 'text-ink-muted hover:text-ink-2'}`}
            >
              {k === 'segments' ? 'Segments' : 'Regions'}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-[12px] text-ink-muted">No {kind} breakdown was captured.</p>
      ) : (
        <>
          <div className="min-h-44 flex-1 @4xl/stock:min-h-36">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--color-hairline, #26313a)" />
                <XAxis dataKey="year" tick={{ fontSize: 10.5, fill: 'currentColor' }} className="text-ink-muted" tickLine={false} axisLine={false} />
                <YAxis tickFormatter={(v) => compactUsd(Number(v))} tick={{ fontSize: 10.5, fill: 'currentColor' }} className="text-ink-muted" width={48} tickLine={false} axisLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(148,163,184,0.08)' }}
                  contentStyle={{ background: 'var(--color-page, #0b1116)', border: '1px solid var(--color-edge, #33414d)', borderRadius: 8, fontSize: 12 }}
                  formatter={(v, n) => [compactUsd(Number(v)), String(n)]}
                />
                {labels.map((l) => (
                  <Bar key={l} dataKey={l} stackId="mix" fill={color(l)} maxBarSize={36} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 space-y-1">
            {latest.map((r) => (
              <div key={r.label} className="flex items-center gap-2 text-[12px]">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color(r.label) }} />
                <span className="min-w-0 flex-1 truncate text-ink-2">{r.label}</span>
                <span className="tabular-nums text-ink">{r.pct != null ? `${r.pct.toFixed(1)}%` : '—'}</span>
                <span className={`w-16 text-right tabular-nums ${r.yoy == null ? 'text-ink-muted' : r.yoy >= 0 ? 'text-up' : 'text-down'}`}>
                  {r.yoy == null ? '—' : `${r.yoy >= 0 ? '+' : '−'}${Math.abs(r.yoy).toFixed(0)}% YoY`}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-[10.5px] text-ink-muted">{latest[0]?.year} shares of revenue and change on the year before.</p>
        </>
      )}
    </div>
  )
}
