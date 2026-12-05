// The Company Scorecard: one stock read three ways, every check naming its
// source so the verdict can be trusted (or discounted) at a glance.
//
//   Business Quality  ValueSource's QRANK ranks (profitability, growth,
//                     predictability, financial strength - backed by Altman Z
//                     and Piotroski F) and the moat, cross-checked against
//                     Morningstar. Captured by the browser extension; stocks
//                     never opened on ValueSource fall back to the moat only.
//   Valuation         A vote of three fair values (ValueSource, Morningstar,
//                     the analysts' average target) plus the PEG ratio.
//   Sentiment         The earnings record (beat rate over the last reports),
//                     the sell-side buy %, and the Insight sources' consensus.
//
// Each check scores 0-4 (or n/a - a missing source never counts against the
// stock). The verdict weighs the groups 40 / 35 / 25 over the groups that
// have data, and says how many checks it rests on and how fresh they are.
// A sourced composite, not a back-tested signal and not advice.
import { useEffect, useMemo, useState } from 'react'
import { getConsensus, getEarningsTrack, getStockQuality } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { money } from '../../lib/format'
import type {
  AnalystConsensus,
  ConsensusItem,
  EarningsInfo,
  EarningsTrack,
  MorningstarData,
  StockInfo,
  StockQuality,
  Valuation,
} from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { ClassicScorecard } from './ClassicScorecard'
import { InfoTip } from '../ui/Tooltip'
import { ExpandIcon } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'

type Quality = StockQuality

type Check = {
  key: string
  label: string
  level: number | null // 0 poor ... 4 strong; null = no data
  value: string // short text beside the meter
  lines: string[] // hover detail
  source: string
}
type Group = { key: string; label: string; blurb: string; accent: string; weight: number; checks: Check[] }

const LEVEL_COLOR = ['#dc2626', '#ea580c', '#ca8a04', '#65a30d', '#16a34a']
const LEVEL_LABEL = ['Poor', 'Weak', 'Fair', 'Good', 'Strong']
const NA = '#6b7280'
const colorOf = (l: number | null) => (l == null ? NA : LEVEL_COLOR[l])
const clamp = (l: number) => Math.max(0, Math.min(4, Math.round(l)))
const pct = (v: number, d = 0) => `${v > 0 ? '+' : ''}${v.toFixed(d)}%`
const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ')

const RANK_LEVEL: Record<string, number> = {
  HIGH: 4, STRONG: 4, GOOD: 4, EXCELLENT: 4,
  MEDIUM: 2, MODERATE: 2, AVERAGE: 2, FAIR: 2, NORMAL: 2,
  WEAK: 1, BELOW_AVERAGE: 1,
  LOW: 0, POOR: 0, BAD: 0,
}
const SUB_LABEL: Record<string, string> = {
  REVENUE_RANK: 'Revenue', OPERATING_INCOME_RANK: 'Operating income', CFO_RANK: 'Operating cash flow',
  ROE_RANK: 'ROE', ROIC_RANK: 'ROIC', GPM_RANK: 'Gross margin', OPM_RANK: 'Operating margin',
  ESTIMATES_GROWTH_RANK: 'Forecast growth', HISTORICAL_GROWTH_RANK: 'Past growth',
  DEBT_RANK: 'Debt', EFFICIENCY_RANK: 'Efficiency',
}

const num = (q: Quality | null, name: string): number | null => {
  const v = q?.metrics[name]?.v
  return typeof v === 'number' ? v : null
}

// ---- Business Quality ----------------------------------------------------------

function rankCheck(q: Quality | null, rank: string, key: string, label: string, extra: (q: Quality) => string[] = () => []): Check {
  const r = q?.ranks.find((x) => x.name === rank)
  if (!q || !r) return { key, label, level: null, value: '—', lines: ['Open this stock once on ValueSource to add its ranks.'], source: 'ValueSource QRANK' }
  const level = RANK_LEVEL[String(r.value).toUpperCase()] ?? null
  const subs = r.details.map((d) => `${SUB_LABEL[d.name] ?? cap(d.name.replace(/_RANK$/, ''))}: ${cap(String(d.value))}`)
  return { key, label, level, value: cap(String(r.value)), lines: [...(subs.length ? [subs.join(' · ')] : []), ...extra(q)], source: 'ValueSource QRANK' }
}

function trend(q: Quality, name: string, label: string): string | null {
  const now = num(q, name)
  const avg = num(q, `${name} (5-year Average)`)
  if (now == null || avg == null) return null
  return `${label}: ${now.toFixed(1)}% vs 5-yr avg ${avg.toFixed(1)}% ${now > avg + 0.5 ? '▲' : now < avg - 0.5 ? '▼' : '→'}`
}

function strengthCheck(q: Quality | null): Check {
  const c = rankCheck(q, 'FINANCIAL_STRENGTH_RANK', 'strength', 'Fin. Strength')
  if (!q) return c
  const z = num(q, "Altman's Z Score")
  const f = num(q, 'Piotroski F-Score')
  const de = num(q, 'Total Debt / Equity')
  const lines = [...c.lines]
  if (z != null) lines.push(`Altman Z: ${z.toFixed(1)} (${z >= 3 ? 'safe' : z >= 1.8 ? 'grey zone' : 'distress zone'})`)
  if (f != null) lines.push(`Piotroski F: ${f.toFixed(0)} / 9`)
  if (de != null) lines.push(`Debt / equity: ${de.toFixed(2)}`)
  let level = c.level
  // hard numbers can veto a rosy rank
  if (level != null && ((z != null && z < 1.8) || (f != null && f <= 3))) {
    level = Math.min(level, 1)
    lines.push('Capped: Altman Z in distress, or F-Score 3 or lower.')
  }
  const tags = [z != null ? `Z ${z.toFixed(1)}` : '', f != null ? `F ${f.toFixed(0)}` : ''].filter(Boolean).join(' · ')
  return { ...c, level, lines, value: c.level == null ? '—' : tags ? `${c.value} · ${tags}` : c.value }
}

const MOAT_LEVEL: Record<string, number> = { WIDE: 4, NARROW: 2, NONE: 0, NO_MOAT: 0 }
const moatKey = (m: string | null | undefined) => {
  const k = (m ?? '').toUpperCase().replace(/[\s-]+/g, '_')
  return k in MOAT_LEVEL ? k : null
}

function moatCheck(so: string | null, ms: string | null, est: string | null): Check {
  const base = { key: 'moat', label: 'Moat' }
  const a = moatKey(so)
  const b = moatKey(ms)
  const name = (k: string) => (k === 'NO_MOAT' || k === 'NONE' ? 'None' : cap(k))
  if (a && b) {
    const agree = MOAT_LEVEL[a] === MOAT_LEVEL[b]
    return {
      ...base,
      level: clamp((MOAT_LEVEL[a] + MOAT_LEVEL[b]) / 2),
      value: agree ? `${name(a)} · agree` : `${name(a)} / ${name(b)}`,
      lines: [`ValueSource: ${name(a)}`, `Morningstar: ${name(b)}`, agree ? 'Both agree.' : 'They differ, so the score is the midpoint.'],
      source: 'ValueSource + Morningstar',
    }
  }
  if (a || b) {
    const k = (a || b) as string
    return { ...base, level: MOAT_LEVEL[k], value: name(k), lines: [`${a ? 'ValueSource' : 'Morningstar'}: ${name(k)}`], source: a ? 'ValueSource' : 'Morningstar' }
  }
  const e = moatKey(est)
  if (e)
    return {
      ...base,
      level: Math.min(MOAT_LEVEL[e], 3),
      value: `${name(e)} (est.)`,
      lines: ['No ValueSource or Morningstar rating yet. Estimated from return on equity, so it counts for less.'],
      source: 'ROE estimate',
    }
  return { ...base, level: null, value: '—', lines: ['No moat rating available.'], source: 'ValueSource / Morningstar' }
}

// ---- Valuation -----------------------------------------------------------------

function fairValueCheck(price: number | null, so: Valuation | null, ms: MorningstarData | null, a: AnalystConsensus | null | undefined): Check {
  const base = { key: 'fair', label: 'Fair Value' }
  if (!price || price <= 0) return { ...base, level: null, value: '—', lines: ['No live price.'], source: '—' }
  const votes: { who: string; fv: number }[] = []
  if (so?.oracle_value) votes.push({ who: 'ValueSource', fv: so.oracle_value })
  if (ms?.fair_value) votes.push({ who: 'Morningstar', fv: ms.fair_value })
  if (a?.target_avg) votes.push({ who: 'Analyst target', fv: a.target_avg })
  if (!votes.length) return { ...base, level: null, value: '—', lines: ['No fair value or analyst target yet.'], source: '—' }
  const ups = votes.map((v) => (v.fv / price - 1) * 100).sort((x, y) => x - y)
  const med = ups.length % 2 ? ups[(ups.length - 1) / 2] : (ups[ups.length / 2 - 1] + ups[ups.length / 2]) / 2
  const cheap = ups.filter((u) => u >= 10).length
  const dear = ups.filter((u) => u <= -10).length
  const level = med >= 30 ? 4 : med >= 10 ? 3 : med >= -10 ? 2 : med >= -25 ? 1 : 0
  const verdict = cheap > dear ? `${cheap} of ${votes.length} say cheap` : dear > cheap ? `${dear} of ${votes.length} say pricey` : `${votes.length} mixed`
  return {
    ...base,
    level,
    value: verdict,
    lines: [
      ...votes.map((v) => `${v.who}: ${money(v.fv)} (${pct((v.fv / price - 1) * 100)} from ${money(price)})`),
      `Median: ${pct(med)} to fair value`,
      'Cheap = 10%+ below a fair value, pricey = 10%+ above.',
    ],
    source: votes.map((v) => v.who).join(' + '),
  }
}

function pegCheck(q: Quality | null): Check {
  const base = { key: 'peg', label: 'Growth-Adjusted', source: 'ValueSource (PEG)' }
  const peg = num(q, 'Price to Earnings Growth Ratio (TTM)')
  if (peg == null || peg <= 0) return { ...base, level: null, value: '—', lines: ['PEG needs the ValueSource data (and positive earnings growth).'] }
  const level = peg < 1 ? 4 : peg < 1.5 ? 3 : peg < 2 ? 2 : peg < 3 ? 1 : 0
  const pe = num(q, 'Price to Earnings (PE) Ratio (TTM)')
  const g = num(q, 'Projected 3-5 Years EPS Growth Rate')
  return {
    ...base,
    level,
    value: `PEG ${peg.toFixed(2)}`,
    lines: [`P/E: ${pe?.toFixed(1) ?? '—'}`, `Forecast EPS growth: ${g != null ? `${g.toFixed(1)}%` : '—'}`, 'Under 1 = paying less than the growth rate; over 2 = expensive for the growth.'],
  }
}

// ---- Sentiment -----------------------------------------------------------------

function earningsCheck(track: EarningsTrack | null, e: EarningsInfo | null): Check {
  const base = { key: 'earnings', label: 'Earnings Record' }
  const t = track?.stats.eps
  if (t && t.n >= 4 && t.beat_rate != null) {
    const r = t.beat_rate
    const level = r >= 0.9 ? 4 : r >= 0.75 ? 3 : r >= 0.5 ? 2 : r >= 0.25 ? 1 : 0
    return {
      ...base,
      level,
      value: `beat ${t.beat} of ${t.n}`,
      lines: [`EPS beat consensus in ${t.beat} of the last ${t.n} reports${t.median_surprise != null ? `, median surprise ${pct(t.median_surprise * 100, 1)}` : ''}.`],
      source: 'moomoo earnings history',
    }
  }
  const last = e?.last
  if (!last || (last.eps_beat == null && last.revenue_beat == null))
    return { ...base, level: null, value: '—', lines: ['No reported earnings to score.'], source: 'moomoo' }
  const ep = last.eps_beat
  const rv = last.revenue_beat
  const [level, value] = ep && rv ? [3, 'Double beat'] : ep === false && rv === false ? [1, 'Double miss'] : ep || rv ? [2, 'Beat'] : [2, 'Mixed']
  return { ...base, level, value: `${value} · last`, lines: ['Only the latest report is saved; open Earnings Track Record to score the full record.'], source: 'moomoo (last report)' }
}

function analystsCheck(a: AnalystConsensus | null | undefined): Check {
  const base = { key: 'analysts', label: 'Analysts', source: 'moomoo sell-side' }
  if (!a || a.buy == null) return { ...base, level: null, value: '—', lines: ['No sell-side consensus.'] }
  const buy = a.buy
  return {
    ...base,
    level: buy >= 85 ? 4 : buy >= 65 ? 3 : buy >= 45 ? 2 : buy >= 25 ? 1 : 0,
    value: `Buy ${buy.toFixed(0)}%`,
    lines: [`Analysts: ${a.total ?? '—'}`, `Buy: ${buy.toFixed(0)}% · Hold: ${(a.hold ?? 0).toFixed(0)}% · Sell: ${(a.sell ?? 0).toFixed(0)}%`],
  }
}

function consensusCheck(item?: ConsensusItem): Check {
  const base = { key: 'consensus', label: 'Sources', source: 'Insight consensus' }
  if (!item || item.source_count < 2) return { ...base, level: null, value: '—', lines: ['Fewer than two Insight sources flagged it recently.'] }
  const bull = item.sources.filter((s) => s.stance === 'bullish').length
  const bear = item.sources.filter((s) => s.stance === 'bearish').length
  const n = item.source_count
  if (bull && !bear) return { ...base, level: n >= 3 ? 4 : 3, value: `Bullish · ${n}`, lines: [`Bullish: ${bull} · Bearish: 0 · Sources: ${n}`] }
  if (bear && !bull) return { ...base, level: n >= 3 ? 0 : 1, value: `Bearish · ${n}`, lines: [`Bullish: 0 · Bearish: ${bear} · Sources: ${n}`] }
  return { ...base, level: 2, value: bull && bear ? `Mixed · ${n}` : `Watched · ${n}`, lines: [`Bullish: ${bull} · Bearish: ${bear} · Sources: ${n}`] }
}

// ---- verdict -------------------------------------------------------------------

const VERDICTS: [number, string][] = [[3.25, 'Strong'], [2.5, 'Constructive'], [1.75, 'Mixed'], [1, 'Weak'], [0, 'Poor']]
const avgOf = (cs: Check[]) => {
  const s = cs.filter((c) => c.level != null)
  return s.length ? s.reduce((a, c) => a + (c.level as number), 0) / s.length : null
}
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

// Line icons (24-unit, stroked) for the groups and checks.
const ring = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
const ICON: Record<string, string[]> = {
  card: ['M3 3v18h18', 'M7 15l4-4 3 3 5-6'],
  quality: ['M6 3h12l4 6-10 12L2 9z', 'M11 3 8 9l4 12 4-12-3-6', 'M2 9h20'],
  value: ['M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M8 6h8v4H8z', 'M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01'],
  sentiment: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  profit: ['M4 6c0-1.1 3.6-2 8-2s8 .9 8 2-3.6 2-8 2-8-.9-8-2z', 'M4 6v6c0 1.1 3.6 2 8 2s8-.9 8-2V6', 'M4 12v6c0 1.1 3.6 2 8 2s8-.9 8-2v-6'],
  growth: ['M22 7l-8.5 8.5-5-5L2 17', 'M16 7h6v6'],
  predict: [ring(12, 12, 9), ring(12, 12, 5), ring(12, 12, 1)],
  strength: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'M9 12l2 2 4-4'],
  moat: [ring(12, 8, 6), 'M15.5 12.9 17 22l-5-3-5 3 1.5-9.1'],
  fair: ['M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z', 'M7 7h.01'],
  peg: ['M12 20V10', 'M18 20V4', 'M6 20v-4'],
  earnings: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M16 13H8', 'M16 17H8'],
  analysts: ['M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2', ring(9, 7, 4), 'M23 21v-2a4 4 0 0 0-3-3.9', 'M16 3.1a4 4 0 0 1 0 7.8'],
  consensus: ['M4 11a9 9 0 0 1 9 9', 'M4 4a16 16 0 0 1 16 16', ring(5, 19, 1)],
}

function Icon({ name, className = 'h-4 w-4' }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {(ICON[name] ?? []).map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  )
}

// Ten dots: Poor lights 2, Weak 4, Fair 6, Good 8, Strong 10.
function Meter({ level }: { level: number | null }) {
  const lit = level == null ? 0 : 2 + level * 2
  const c = colorOf(level)
  return (
    <span className="flex shrink-0 items-center gap-[3px]" aria-hidden>
      {Array.from({ length: 10 }, (_, i) => (
        <span
          key={i}
          className="score-dot h-[6px] w-[6px] rounded-full"
          style={
            i < lit
              ? { background: c, boxShadow: `0 0 5px ${c}88`, animationDelay: `${i * 35}ms` }
              : { background: 'var(--color-edge)', opacity: 0.7 }
          }
        />
      ))}
    </span>
  )
}

function Badge({ level, text, big = false }: { level: number | null; text?: string; big?: boolean }) {
  const c = colorOf(level)
  return (
    <span
      className={`shrink-0 rounded-full border font-bold uppercase tracking-wider ${big ? 'px-3 py-1 text-[11px]' : 'px-2 py-0.5 text-[10px]'}`}
      style={{ borderColor: `${c}88`, background: `linear-gradient(180deg, ${c}30, ${c}14)`, color: c, boxShadow: `0 0 10px ${c}22` }}
    >
      {text ?? (level == null ? 'n/a' : LEVEL_LABEL[level])}
    </span>
  )
}

// The overall score as a ring out of 10.
function Gauge({ score, color }: { score: number; color: string }) {
  const r = 24
  const len = 2 * Math.PI * r
  const ten = Math.max(0, Math.min(10, score * 2.5))
  return (
    <span className="relative grid h-[46px] w-[46px] shrink-0 place-items-center">
      <svg viewBox="0 0 60 60" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden>
        <circle cx="30" cy="30" r={r} fill="none" stroke="var(--color-edge)" strokeWidth="5" />
        <circle
          cx="30" cy="30" r={r} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round"
          strokeDasharray={`${(ten / 10) * len} ${len}`}
          style={{ filter: `drop-shadow(0 0 4px ${color}88)`, transition: 'stroke-dasharray .6s ease' }}
        />
      </svg>
      <span className="relative text-center leading-none">
        <span className="block text-[14px] font-bold tabular-nums text-ink">{ten.toFixed(1)}</span>
        <span className="block text-[8px] text-ink-muted">/10</span>
      </span>
    </span>
  )
}

function GroupBlock({ g, defaultOpen }: { g: Group; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => setOpen(defaultOpen), [defaultOpen])
  const avg = avgOf(g.checks)
  const lvl = avg == null ? null : clamp(avg)
  const a = g.accent
  const perCheck = Math.max(1, Math.floor(6 / g.checks.length))
  const sources = [...new Set(g.checks.map((c) => c.source).flatMap((x) => x.split(' + ')).filter((x) => x && x !== '—'))]
  return (
    <section
      className="flex min-w-0 flex-col rounded-xl border px-2.5 py-2 [flex-grow:var(--g)] @[60rem]/score:basis-0 @[60rem]/score:[flex-grow:1]"
      style={{
        borderColor: `${a}55`,
        background: `linear-gradient(135deg, ${a}1c, ${a}06 55%, transparent)`,
        // stacked: each open group grows by its row count, so the card fills
        // the Profile's height beside it with evenly spaced rows
        ['--g' as string]: open ? g.checks.length : 0,
      }}
    >
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full cursor-pointer items-center gap-2 text-left">
        <span
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full border"
          style={{ borderColor: `${a}66`, background: `${a}1f`, color: a }}
        >
          <Icon name={g.key} className="h-[13px] w-[13px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-ink">{g.label}</span>
          
        </span>
        <Badge level={lvl} />
        <ExpandIcon open={open} size="sm" />
      </button>
      {open && (
        <ul className="mt-1.5 grid flex-1 grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] content-evenly items-center gap-x-2 gap-y-1 border-t pt-1.5" style={{ borderColor: `${a}2a` }}>
          {g.checks.map((c) => (
            <li
              key={c.key}
              title={[`${c.label} · ${c.level == null ? 'no data' : `${c.level}/4 ${LEVEL_LABEL[c.level]}`}`, ...c.lines, `Source: ${c.source}`].join('\n')}
              className="col-span-4 grid cursor-help grid-cols-subgrid items-center"
            >
              <span style={{ color: a }} className="opacity-80">
                <Icon name={c.key} className="h-[13px] w-[13px]" />
              </span>
              <span className="truncate text-[12px] text-ink-2">{c.label}</span>
              <Meter level={c.level} />
              <span
                className="truncate border-l pl-2 text-[11.5px] font-semibold"
                style={{ borderColor: `${a}33`, color: c.level == null ? 'var(--color-ink-muted)' : colorOf(c.level) }}
              >
                {c.value}
              </span>
              {/* the source figures, shown once the groups sit side by side;
                  groups with fewer checks show more lines so the columns fill evenly */}
              <span className="col-span-3 col-start-2 -mt-1 hidden space-y-px pb-0.5 @[60rem]/score:block">
                {c.lines.slice(0, perCheck).map((l, i) => (
                  <span key={i} className="block truncate text-[11px] leading-snug text-ink-muted">{l}</span>
                ))}
              </span>
            </li>
          ))}
        </ul>
)}
      {open && (
        <p className="mt-auto hidden truncate pt-2 text-[10.5px] text-ink-muted @[60rem]/score:block">
          Weight {Math.round(g.weight * 100)}% · {sources.join(', ') || 'no sources yet'}
        </p>
      )}
    </section>
  )
}

export function StockScorecard({
  code,
  info,
  earnings,
  valuation = null,
  morningstar = null,
  loading: inputsLoading = false,
}: {
  code: string
  info: StockInfo | null
  earnings: EarningsInfo | null
  valuation?: Valuation | null
  morningstar?: MorningstarData | null
  loading?: boolean
}) {
  const consensus = usePolling(getConsensus, 600_000)
  const quality = usePolling(() => getStockQuality(code), 60_000, [code], { readyMs: 300_000, ready: (d) => !!d.q })
  const track = usePolling(() => getEarningsTrack(code, false), 1_800_000, [code])
  const [wide, setWide] = useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 640px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 640px)')
    const on = () => setWide(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  const q = quality.data?.q ?? null
  const price = info?.quote.last_price ?? null
  const groups = useMemo<Group[]>(() => {
    const item = (consensus.data ?? []).find((c) => c.code === code)
    const soMoat = q?.ranks.find((r) => r.name === 'MOAT_RANK')?.value ?? (valuation?.source === 'single' ? valuation.moat : null) ?? valuation?.moat ?? null
    return [
      {
        key: 'quality', label: 'Business Quality', weight: 0.4, accent: '#10b981',
        blurb: 'How profitable, growing and strong the business is.',
        checks: [
          rankCheck(q, 'PROFITABILITY_RANK', 'profit', 'Profitability', (x) =>
            [trend(x, 'Gross Profit Margin', 'Gross margin (TTM)'), trend(x, 'Return on Invested Capital', 'ROIC (TTM)')].filter(Boolean) as string[]),
          rankCheck(q, 'GROWTH_RANK', 'growth', 'Growth', (x) => {
            const r = [1, 5, 10].map((y) => num(x, `${y}-year Revenue Growth Rate`))
            const e = num(x, '5-year EPS Growth Rate')
            return [r.some((v) => v != null) ? `Revenue growth 1 / 5 / 10 yr: ${r.map((v) => (v == null ? '—' : `${v.toFixed(1)}%`)).join(' / ')}` : '', e != null ? `EPS growth 5 yr: ${e.toFixed(1)}%` : ''].filter(Boolean)
          }),
          rankCheck(q, 'PREDICTABILITY_RANK', 'predict', 'Predictability'),
          strengthCheck(q),
          moatCheck(soMoat, morningstar?.moat ?? null, info?.quote.moat ?? null),
        ],
      },
      {
        key: 'value', label: 'Valuation', weight: 0.35, accent: '#3b82f6',
        blurb: 'How fairly priced the stock is.',
        checks: [fairValueCheck(price, valuation, morningstar, earnings?.analyst), pegCheck(q)],
      },
      {
        key: 'sentiment', label: 'Sentiment', weight: 0.25, accent: '#8b5cf6',
        blurb: 'How the market feels about it.',
        checks: [earningsCheck(track.data ?? null, earnings), analystsCheck(earnings?.analyst), consensusCheck(item)],
      },
    ]
  }, [consensus.data, q, track.data, info, earnings, valuation, morningstar, price, code])

  const verdict = useMemo(() => {
    const scored = groups.map((g) => ({ g, avg: avgOf(g.checks) })).filter((x) => x.avg != null) as { g: Group; avg: number }[]
    if (!scored.length) return null
    const w = scored.reduce((a, x) => a + x.g.weight, 0)
    const score = scored.reduce((a, x) => a + x.avg * x.g.weight, 0) / w
    const label = (VERDICTS.find(([min]) => score >= min) ?? VERDICTS[VERDICTS.length - 1])[1]
    const all = groups.flatMap((g) => g.checks)
    return { score, label, color: colorOf(clamp(score)), n: all.filter((c) => c.level != null).length, total: all.length }
  }, [groups])

  const loading = inputsLoading || (consensus.data === null && !consensus.error) || (quality.data === null && !quality.error)
  if (loading)
    return (
      <div className="flex h-full min-h-[15rem] flex-col rounded-2xl border border-hairline bg-surface p-3">
        <SkeletonBar className="mb-2 h-4 w-40" />
        <SkeletonBar className="w-full flex-1 rounded-xl" />
      </div>
    )

  const sym = code.split('.').pop() ?? code
  const soLink = (
    <GoLink
      href={`https://app.valuesource.com/stock-details/${encodeURIComponent(sym)}/overview`}
      target="_blank"
      rel="noreferrer"
      external
      title="With the ValueSource capture extension installed, opening the page switches this to the full sourced scorecard"
    >
      Open {sym} on ValueSource for the Full Scorecard
    </GoLink>
  )
  // Never captured on ValueSource: the classic five-signal card (consensus,
  // analysts, moat, earnings, value) instead of a quality group full of '—'.
  if (!q) return <ClassicScorecard code={code} info={info} earnings={earnings} footer={soLink} />
  return (
    <div className="@container/score flex h-full flex-col gap-2 rounded-2xl border border-hairline bg-surface p-3">
      <div className="flex items-center gap-2.5">
                <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h4 className="text-[13px] font-semibold text-ink">Company Scorecard</h4>
            <InfoTip
              side="bottom"
              maxWidth="22rem"
              content="Three groups, each check naming its source. Business Quality: ValueSource's ranks (backed by Altman Z and Piotroski F) and the moat, cross-checked with Morningstar. Valuation: a vote of ValueSource, Morningstar and the analysts' target, plus PEG. Sentiment: the earnings beat record, analysts and the Insight sources. Each check scores 0-4 (shown as 10 dots); a missing source is left out, never counted as bad. The overall score weighs the groups 40 / 35 / 25, out of 10. A sourced composite, not a back-tested signal or advice."
            />
          </div>
          {verdict && (
            <p className="text-[11px] leading-snug text-ink-muted">
              Based on {verdict.n} of {verdict.total} checks
              {q ? ` · ValueSource data from ${shortDate(q.captured_at)}` : ''}
            </p>
          )}
        </div>
        {verdict && (
          <div
            className="flex shrink-0 items-center gap-2"
            title={`Weighted score ${verdict.score.toFixed(2)} / 4 = ${(verdict.score * 2.5).toFixed(1)} / 10`}
          >
            <Gauge score={verdict.score} color={verdict.color} />
            <div className="hidden flex-col items-center gap-1 @[20rem]/score:flex">
              <Badge level={clamp(verdict.score)} text={verdict.label} />
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 @[60rem]/score:flex-row">
        {groups.map((g) => (
          <GroupBlock key={g.key} g={g} defaultOpen={wide} />
        ))}
      </div>
      {!q && (
        <a
          href={`https://app.valuesource.com/stock-details/${encodeURIComponent(sym)}/overview`}
          target="_blank"
          rel="noreferrer"
          className="text-[11px] font-semibold text-brand hover:underline"
          title="With the ValueSource capture extension installed, opening the page adds the quality ranks here"
        >
          Open {sym} on ValueSource to add its quality ranks ↗
        </a>
      )}
    </div>
  )
}
