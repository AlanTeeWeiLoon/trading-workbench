import { useRef, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { EarningsNext, EarningsTally, EarningsTrack, EarningsTrackReport } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { useSortBy } from '../../hooks/useSortBy'
import { SortTh } from '../ui/SortTh'
import { ShowMoreButton } from '../ui/ShowMore'

/* Earnings Track Record: every recent report vs the market's consensus, the
 * beat rate read against the S&P 500 norm (a beat is the norm, so the size and
 * the price reaction matter more), how the stock moved vs what options priced
 * in, and the next report's consensus with "if it beats by its usual margin".
 * Data: services/earnings_track.py (moomoo earnings calendar + price history). */

const INK_MUTED = '#898781'
const HAIRLINE = '#2c2c2a'
const BASELINE = '#383835'
const SURFACE = '#1a1a19'
const EPS_C = '#3987e5'
const REV_C = '#d6a03a'
const reduceMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtDate = (d: string | null) => {
  if (!d) return '—'
  const [y, m, day] = d.split('-')
  return `${MONTHS[Number(m) - 1] ?? m} ${Number(day)}, ${y}`
}
// calendar days from today (local midnight), not from this moment: rounding from
// now made tomorrow's report read "today" in the afternoon
const daysUntil = (d: string) =>
  Math.round((new Date(d + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000)
const big = (v: number | null | undefined) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = v < 0 ? '−' : ''
  if (a >= 1e12) return `${s}$${(a / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(1)}M`
  return `${s}$${a.toFixed(0)}`
}
const eps = (v: number | null | undefined) => (v == null ? '—' : `${v < 0 ? '−' : ''}$${Math.abs(v).toFixed(2)}`)
const sp = (v: number | null | undefined, dp = 1) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(dp)}%`)
const tone = (v: number | null | undefined) => (v == null ? 'text-ink-muted' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink-2')
const timing = (p: string | null) =>
  p?.startsWith('BEFORE') ? 'Before Open' : p?.startsWith('AFTER') ? 'After Close' : null
const periodLabel = (p: string | null) => (p && p.length >= 6 ? `'${p.slice(2, 4)} ${p.slice(4)}` : p ?? '—')

const Label = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{children}</p>
)

/** Beat count + rate, with the S&P 500 norm marked on the bar. */
function BeatTile({ title, t, base, caution }: { title: string; t: EarningsTally; base: number; caution?: string }) {
  const rate = t.beat_rate
  return (
    <div className="min-w-0 rounded-lg border border-hairline bg-page/50 px-3 py-2.5">
      <Label>{title}</Label>
      <p className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">
        {t.n ? (
          <>
            {t.beat}/{t.n} beat <span className={rate != null && rate >= base ? 'text-up' : 'text-warn'}>{Math.round((rate ?? 0) * 100)}%</span>
          </>
        ) : (
          '—'
        )}
      </p>
      {t.n > 0 && (
        <>
          <div className="relative mt-1.5 h-1.5 rounded-full bg-edge" title={`S&P 500 norm ${Math.round(base * 100)}%`}>
            <div className="h-full rounded-full bg-up/70" style={{ width: `${Math.round((rate ?? 0) * 100)}%` }} />
            <div className="absolute -top-1 h-3.5 w-0.5 bg-ink-2" style={{ left: `${base * 100}%` }} />
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-ink-muted">
            S&P norm {Math.round(base * 100)}% · {t.met} met · {t.missed} missed
          </p>
          <p className="text-[11px] tabular-nums text-ink-muted">
            Typical surprise <b className={tone(t.median_surprise)}>{sp(t.median_surprise)}</b>
          </p>
          {caution && <p className="mt-1 text-[11px] leading-snug text-warn">⚑ {caution}</p>}
        </>
      )}
    </div>
  )
}

/** A tiny line of the recorded consensus readings (one per day). */
function Spark({ values }: { values: number[] }) {
  if (values.length < 3) return null
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const w = 64
  const h = 18
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${hi === lo ? h / 2 : h - ((v - lo) / (hi - lo)) * h}`)
    .join(' ')
  const up = values[values.length - 1] >= values[0]
  return (
    <svg width={w} height={h} className="shrink-0" aria-hidden>
      <polyline points={pts} fill="none" stroke={up ? '#0ca30c' : '#d03b3b'} strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  )
}

/** Estimate revisions (phase 2): how this report's consensus has moved since the
 *  app started writing it down daily. Analysts raising estimates into a report
 *  is the Zacks signal; until there is a week of history it says so. */
function Revisions({ n, epsOk }: { n: EarningsNext; epsOk: boolean }) {
  const chip = (label: string, v: number | null) =>
    v == null ? null : (
      <span key={label} className={`rounded px-1 py-px text-[10.5px] font-semibold tabular-nums ${v > 0.0005 ? 'bg-up/10 text-up' : v < -0.0005 ? 'bg-down/10 text-down' : 'bg-ink-muted/10 text-ink-muted'}`}>
        {label} {v > 0.0005 ? '▲' : v < -0.0005 ? '▼' : '='}
        {Math.abs(v * 100).toFixed(1)}%
      </span>
    )
  const eps = [chip('7d', n.eps_rev_7d), chip('30d', n.eps_rev_30d), chip('90d', n.eps_rev_90d)].filter(Boolean)
  const rev = [chip('7d', n.rev_rev_7d), chip('30d', n.rev_rev_30d), chip('90d', n.rev_rev_90d)].filter(Boolean)
  const epsVals = n.est_history.map((p) => p.eps_est).filter((v): v is number => v != null)
  const revVals = n.est_history.map((p) => p.rev_est).filter((v): v is number => v != null)
  if (!eps.length && !rev.length)
    return (
      <p className="mt-1.5 text-[11px] text-ink-muted">
        Estimate trend: recording the consensus daily{n.est_since ? ` since ${fmtDate(n.est_since)}` : ''}; revisions show after a week.
      </p>
    )
  return (
    <div className="mt-1.5 space-y-1 text-[11px] text-ink-muted">
      <p className="flex flex-wrap items-center gap-1">
        <span className="w-28 shrink-0">EPS estimate trend</span>
        {epsOk ? eps : <span>n/a (GAAP vs adjusted)</span>}
        {epsOk && <Spark values={epsVals} />}
      </p>
      <p className="flex flex-wrap items-center gap-1">
        <span className="w-28 shrink-0">Revenue estimate trend</span>
        {rev}
        <Spark values={revVals} />
      </p>
    </div>
  )
}

/** Plain-language reads computed from the record — only what the numbers say. */
function takeaways(d: EarningsTrack): string[] {
  const out: string[] = []
  const s = d.stats
  const last = d.reports[0]
  const [word, t, base] = s.eps_comparable ? ['EPS', s.eps, s.base_eps_beat] : ['revenue', s.rev, s.base_rev_beat]
  if (t.beat_rate != null && t.n >= 6 && t.beat_rate >= base && s.reaction_n >= 6) {
    const upRate = s.up_after / s.reaction_n
    if (upRate <= 0.6)
      out.push(
        `Beats are the norm here (${word} ${Math.round(t.beat_rate * 100)}% vs the S&P's ${Math.round(base * 100)}%), yet the stock rose after only ${s.up_after} of ${s.reaction_n} reports. A beat alone is usually priced in; the size of the beat and the guidance move it.`,
      )
  }
  const med = t.median_surprise
  const lastSur = s.eps_comparable ? last?.eps_surprise : last?.rev_surprise
  if (lastSur != null && med != null && med > 0.02 && lastSur < med / 2)
    out.push(`The latest ${word} beat (${sp(lastSur)}) was well below its usual ${sp(med)}: beats are shrinking.`)
  if (s.gap_risk && s.gap_risk.ratio >= 1.5)
    out.push(
      `Its usual report-day move is ${s.gap_risk.ratio.toFixed(1)}× a normal 1.5×ATR stop: about 1 in ${Math.round(1 / s.gap_risk.worse_than_1_5r)} such reports cost more than 1.5R in a day. Exit or cut size before earnings.`,
    )
  const n = d.next
  const r30 = n ? (s.eps_comparable ? n.eps_rev_30d : n.rev_rev_30d) : null
  if (r30 != null && Math.abs(r30) >= 0.02)
    out.push(
      `Analysts have ${r30 > 0 ? 'raised' : 'cut'} the ${s.eps_comparable ? 'EPS' : 'revenue'} estimate ${Math.abs(r30 * 100).toFixed(1)}% over 30 days going into the report${r30 > 0 ? ' (rising estimates tend to precede beats)' : ''}.`,
    )
  if (s.avg_implied_move != null && s.avg_abs_reaction != null && s.implied_n >= 6) {
    const ratio = s.avg_abs_reaction / s.avg_implied_move
    if (ratio < 0.8)
      out.push(`Options usually over-price the move (avg ±${(s.avg_abs_reaction * 100).toFixed(1)}% vs ±${(s.avg_implied_move * 100).toFixed(1)}% implied).`)
    else if (ratio > 1.2)
      out.push(`It usually moves MORE than options price in (avg ±${(s.avg_abs_reaction * 100).toFixed(1)}% vs ±${(s.avg_implied_move * 100).toFixed(1)}% implied). Size positions for the bigger move.`)
  }
  return out
}

// EPS and revenue surprises live on very different scales (EPS +214% vs
// revenue +2%), so each gets its own chart and axis. Within one chart a single
// quarter against a near-zero estimate would still flatten every other bar, so
// a lone outlier is clipped to just above the next-biggest and labelled with its
// real figure (the tooltip keeps it too).
function outlierCap(vals: (number | null)[]): number | null {
  const abs = vals.filter((v): v is number => v != null).map(Math.abs).sort((a, b) => b - a)
  if (abs.length < 3 || abs[0] < 30 || abs[0] < abs[1] * 2.5) return null
  return Math.max(5, Math.ceil((abs[1] * 1.35) / 5) * 5)
}

type SurpriseRow = { label: string; date: string | null; real: number | null; v: number | null; clipped: boolean; gap: boolean }

const pctTxt = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`)

function SurpriseBars({ title, color, grad, rows, gapNote }: {
  title: string
  color: string
  grad: [string, string]
  rows: SurpriseRow[]
  gapNote?: boolean
}) {
  const id = `trk-${title.replace(/\W/g, '')}`
  const beats = rows.filter((r) => r.real != null && r.real > 0).length
  const known = rows.filter((r) => r.real != null).length
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center gap-1.5 text-[11px] text-ink-2">
        <span className="h-2 w-2 rounded-sm" style={{ background: color }} />
        <span className="font-semibold">{title}</span>
        {known > 0 && <span className="text-ink-muted">· beat {beats} of {known}</span>}
      </div>
      <div className="h-36 w-full">
        <ResponsiveContainer debounce={80}>
          <BarChart data={rows} margin={{ top: 14, right: 4, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={grad[0]} />
                <stop offset="100%" stopColor={grad[1]} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={HAIRLINE} vertical={false} />
            <XAxis dataKey="label" tick={{ fill: INK_MUTED, fontSize: 10 }} tickLine={false} axisLine={{ stroke: BASELINE }} interval="preserveStartEnd" minTickGap={10} />
            <YAxis orientation="right" tick={{ fill: INK_MUTED, fontSize: 10 }} tickLine={false} axisLine={false} width={40} tickFormatter={(v: number) => `${v.toFixed(0)}%`} />
            <ReferenceLine y={0} stroke={BASELINE} />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              content={({ active, payload }: any) => {
                if (!active || !payload?.length) return null
                const r = payload[0].payload as SurpriseRow
                return (
                  <div style={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}` }} className="rounded-lg px-3 py-2 text-xs">
                    <div className="mb-1 font-semibold text-ink">
                      {r.label} · {fmtDate(r.date)}
                    </div>
                    <div className="tabular-nums text-ink-2">
                      {title} <b>{pctTxt(r.real)}</b>
                      {gapNote && r.gap && <span className="text-warn"> · GAAP, likely one-off charges</span>}
                    </div>
                    {r.clipped && <div className="text-ink-muted">Bar shortened to keep the others readable</div>}
                  </div>
                )
              }}
            />
            <Bar dataKey="v" fill={`url(#${id})`} radius={99 as any} maxBarSize={14} isAnimationActive={!reduceMotion()} animationDuration={700} animationEasing="ease-out">
              {rows.map((r) => (
                <Cell key={r.date ?? r.label} fillOpacity={gapNote && r.gap ? 0.25 : r.v != null && r.v < 0 ? 0.55 : 1} />
              ))}
              <LabelList
                dataKey="v"
                content={(p: any) => {
                  const r = rows[p.index]
                  if (!r?.clipped || p.x == null) return null
                  const up = (r.real ?? 0) >= 0
                  const y = up ? p.y - 4 : p.y + p.height + 11
                  return (
                    <text x={p.x + p.width / 2} y={y} textAnchor="middle" fontSize={10} fontWeight={700} fill={color}>
                      {up ? '▲' : '▼'}
                      {pctTxt(r.real)}
                    </text>
                  )
                }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function SurpriseChart({ reports }: { reports: EarningsTrackReport[] }) {
  const [slide, setSlide] = useState(0)
  const track = useRef<HTMLDivElement>(null)
  const base = [...reports].reverse()
  const build = (pick: (r: EarningsTrackReport) => number | null | undefined): SurpriseRow[] => {
    const real = base.map((r) => {
      const v = pick(r)
      return v != null ? v * 100 : null
    })
    const c = outlierCap(real)
    return base.map((r, i) => {
      const v = real[i]
      const clipped = c != null && v != null && Math.abs(v) > c
      return { label: periodLabel(r.period), date: r.date, real: v, v: clipped ? Math.sign(v as number) * (c as number) : v, clipped, gap: !!r.basis_gap }
    })
  }
  const eps = build((r) => r.eps_surprise)
  const rev = build((r) => r.rev_surprise)
  const charts: { key: string; tab: string; node: React.ReactNode }[] = []
  if (eps.some((r) => r.real != null))
    charts.push({ key: 'eps', tab: 'EPS', node: <SurpriseBars title="EPS Surprise" color={EPS_C} grad={['#7cc0ff', '#2a62b8']} rows={eps} gapNote /> })
  if (rev.some((r) => r.real != null))
    charts.push({ key: 'rev', tab: 'Revenue', node: <SurpriseBars title="Revenue Surprise" color={REV_C} grad={['#f2c46b', '#a8741c']} rows={rev} /> })
  if (!charts.length) return null
  const go = (i: number) => {
    const el = track.current
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: reduceMotion() ? 'auto' : 'smooth' })
  }
  return (
    <div className="@container/surp">
      <div className="mb-1 flex items-center gap-2">
        <Label>Surprise vs Consensus</Label>
        {/* slide tabs: only when the two charts don't fit side by side */}
        {charts.length > 1 && (
          <div className="ml-auto flex items-center gap-1 @2xl/surp:hidden">
            {charts.map((c, i) => (
              <button
                key={c.key}
                type="button"
                onClick={() => go(i)}
                aria-pressed={slide === i}
                className={`cursor-pointer rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                  slide === i ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                {c.tab}
              </button>
            ))}
          </div>
        )}
      </div>
      {/* Side by side when there's room; otherwise a swipeable two-slide row. */}
      <div
        ref={track}
        onScroll={(e) => {
          const el = e.currentTarget
          setSlide(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)))
        }}
        className="flex snap-x snap-mandatory overflow-x-auto @2xl/surp:grid @2xl/surp:grid-cols-2 @2xl/surp:gap-6 @2xl/surp:overflow-visible"
        // inline: the global unlayered `* { scrollbar-width: thin }` beats a utility class
        style={{ scrollbarWidth: 'none' }}
      >
        {charts.map((c) => (
          <div key={c.key} className="w-full shrink-0 snap-start @2xl/surp:w-auto">
            {c.node}
          </div>
        ))}
      </div>
    </div>
  )
}

function Reaction({ r }: { r: EarningsTrackReport }) {
  if (r.reaction == null) return <span className="text-ink-muted">—</span>
  const beyond = r.implied_move != null && Math.abs(r.reaction) * 100 > r.implied_move
  return (
    <span className={`tabular-nums ${tone(r.reaction)}`} title={beyond ? 'Moved more than options priced in' : undefined}>
      {sp(r.reaction)}
      {beyond && <span className="ml-0.5 text-warn">!</span>}
    </span>
  )
}

function ReportList({ reports }: { reports: EarningsTrackReport[] }) {
  const [all, setAll] = useState(false)
  const sort = useSortBy(reports, {
    date: (r) => r.date,
    eps: (r) => r.eps_actual,
    eps_s: (r) => r.eps_surprise,
    rev: (r) => r.rev_actual,
    rev_s: (r) => r.rev_surprise,
    implied: (r) => r.implied_move,
    reaction: (r) => r.reaction,
  })
  const shown = all ? sort.sorted : sort.sorted.slice(0, 4)
  return (
    <div>
      <Label>Report History</Label>
      {/* Phones: one compact row per report. */}
      <ul className="mt-1 divide-y divide-hairline md:hidden">
        {shown.map((r) => (
          <li key={r.date ?? r.period} className="py-1.5 text-[12px] tabular-nums">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-ink">{periodLabel(r.period)}</span>
              <span className="text-[11px] text-ink-muted">{r.source === 'statements' ? 'From Financials' : fmtDate(r.date)}</span>
              <span className="ml-auto text-[11px] text-ink-muted">
                {r.implied_move != null ? `±${r.implied_move.toFixed(1)}% → ` : ''}
              </span>
              <Reaction r={r} />
            </div>
            <div className="flex flex-wrap gap-x-3 text-[11px] text-ink-muted">
              <span>
                EPS {eps(r.eps_actual)} vs {eps(r.eps_est)}{' '}
                <b className={r.basis_gap ? 'text-ink-muted' : tone(r.eps_surprise)}>{sp(r.eps_surprise)}</b>
                {r.basis_gap && <span className="text-warn" title="GAAP EPS vs an adjusted consensus: likely one-off charges"> ⚑</span>}
              </span>
              <span>
                Rev {big(r.rev_actual)} vs {big(r.rev_est)} <b className={tone(r.rev_surprise)}>{sp(r.rev_surprise)}</b>
              </span>
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="mt-1 w-full text-[12.5px] tabular-nums">
          <thead>
            <tr className="whitespace-nowrap text-[11px] text-ink-muted">
              <th className="px-2 py-1 text-left font-medium">Quarter</th>
              <SortTh label="Reported" k="date" sort={sort} className="px-2 py-1 text-left font-medium" />
              <SortTh label="EPS vs Est." k="eps" sort={sort} align="right" className="px-2 py-1 text-right font-medium" />
              <SortTh label="Surprise" k="eps_s" sort={sort} align="right" className="px-2 py-1 text-right font-medium" />
              <SortTh label="Revenue vs Est." k="rev" sort={sort} align="right" className="px-2 py-1 text-right font-medium" />
              <SortTh label="Surprise" k="rev_s" sort={sort} align="right" className="px-2 py-1 text-right font-medium" />
              <SortTh label="Implied" k="implied" sort={sort} align="right" className="px-2 py-1 text-right font-medium" title="Options-implied move before the report · click to sort" />
              <SortTh label="Reaction" k="reaction" sort={sort} align="right" className="px-2 py-1 text-right font-medium" title="First session after the report · click to sort" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.date ?? r.period} className="border-t border-hairline/60">
                <td className="px-2 py-1 font-semibold text-ink">{periodLabel(r.period)}</td>
                <td className="whitespace-nowrap px-2 py-1 text-ink-muted">
                  {r.source === 'statements' ? (
                    <span title="moomoo's report list skips this quarter, so its date, consensus and reaction aren't known. The actual EPS and revenue come from the quarterly statements.">
                      From Financials
                    </span>
                  ) : (
                    fmtDate(r.date)
                  )}
                  {timing(r.pub_type) && <span className="ml-1 text-[10.5px]">· {timing(r.pub_type)}</span>}
                </td>
                <td className="whitespace-nowrap px-2 py-1 text-right text-ink-2">
                  {eps(r.eps_actual)} <span className="text-ink-muted">/ {eps(r.eps_est)}</span>
                </td>
                <td
                  className={`px-2 py-1 text-right font-semibold ${r.basis_gap ? 'text-ink-muted' : tone(r.eps_surprise)}`}
                  title={r.basis_gap ? 'GAAP EPS vs an adjusted consensus: likely one-off charges, not a real miss' : undefined}
                >
                  {sp(r.eps_surprise)}
                  {r.basis_gap && <span className="ml-0.5 text-warn">⚑</span>}
                </td>
                <td className="whitespace-nowrap px-2 py-1 text-right text-ink-2">
                  {big(r.rev_actual)} <span className="text-ink-muted">/ {big(r.rev_est)}</span>
                </td>
                <td className={`px-2 py-1 text-right font-semibold ${tone(r.rev_surprise)}`}>{sp(r.rev_surprise)}</td>
                <td className="px-2 py-1 text-right text-ink-muted">{r.implied_move != null ? `±${r.implied_move.toFixed(1)}%` : '—'}</td>
                <td className="px-2 py-1 text-right">
                  <Reaction r={r} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {reports.length > 4 && (
        <ShowMoreButton extra={reports.length - 4} open={all} onToggle={() => setAll((v) => !v)} noun="reports" className="mt-1" />
      )}
    </div>
  )
}

const HOW =
  'Consensus = the average analyst estimate moomoo shows before each report. Beat = actual above it; met = equal ' +
  '(EPS to the cent, revenue within 0.1%). moomoo reports GAAP EPS against a usually ADJUSTED consensus, so an EPS ' +
  '"miss" of 10%+ with revenue in line is flagged ⚑ as likely one-off charges. ' +
  'Typical surprise is the median, so one odd quarter does not skew it. ' +
  'Implied = the move options priced in before the report; Reaction = the first session after it (! = moved more ' +
  'than implied). S&P norm = FactSet 5-year averages: 78% of companies beat EPS, 70% beat revenue.'

export function EarningsTrackCard({
  data,
  loading,
  bare = false,
}: {
  data: EarningsTrack | null
  loading: boolean
  /** inside a host card (the stock page's collapsible section): no own frame */
  bare?: boolean
}) {
  const frame = bare ? '' : 'rounded-xl border border-hairline bg-surface'

  if (loading) return <SkeletonBar className="h-56 w-full rounded-xl" />
  if (!data) return null
  if (data.reports.length === 0)
    return (
      <div className={`${frame} p-4 text-sm text-ink-muted`}>
        {data.filling ? (
          <>
            <SkeletonBar className="mb-3 h-5 w-48" />
            Fetching data...
          </>
        ) : (
          'No earnings history for this security (typical for ETFs and thinly covered names).'
        )}
      </div>
    )
  const s = data.stats
  const n = data.next
  const dU = n ? daysUntil(n.date) : null
  const reads = takeaways(data)
  return (
    <div className={`@container/trk space-y-4 ${frame} p-4 md:p-5`}>
      <div className="flex items-center gap-2">
        <p className="text-[13px] font-semibold text-ink">Last {data.reports.length} Reports vs Consensus</p>
        <InfoTip side="bottom" maxWidth="24rem" content={HOW} />
        {data.filling && <span className="text-[11px] text-ink-muted">updating…</span>}
      </div>

      {/* Next report: what the market expects */}
      {n ? (
        <div className="rounded-lg border border-[#3987e5]/30 bg-[#3987e5]/5 px-3 py-2.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <Label>Next Report{n.period ? ` · ${periodLabel(n.period)}` : ''}</Label>
            <span className="text-[13px] font-semibold text-ink">{fmtDate(n.date)}</span>
            <span className="text-[12px] text-ink-muted">
              {dU != null && (dU > 0 ? `in ${dU} day${dU === 1 ? '' : 's'}` : dU === 0 ? 'today' : '')}
              {timing(n.pub_type) && ` · ${timing(n.pub_type)}`}
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-3 text-[12.5px] tabular-nums">
            <div>
              <p className="text-ink-muted">Consensus EPS</p>
              <p className="text-[15px] font-semibold text-ink">{eps(n.eps_est)}</p>
              {n.eps_yoy != null && <p className={`text-[11px] ${tone(n.eps_yoy)}`}>{sp(n.eps_yoy, 0)} vs a year ago</p>}
              {n.eps_if_usual != null && (
                <p className="text-[11px] text-ink-muted" title="Consensus × (1 + its median past surprise)">
                  Usual beat → <b className="text-ink-2">{eps(n.eps_if_usual)}</b>
                </p>
              )}
            </div>
            <div>
              <p className="text-ink-muted">Consensus Revenue</p>
              <p className="text-[15px] font-semibold text-ink">{big(n.rev_est)}</p>
              {n.rev_yoy != null && <p className={`text-[11px] ${tone(n.rev_yoy)}`}>{sp(n.rev_yoy, 0)} vs a year ago</p>}
              {n.rev_if_usual != null && (
                <p className="text-[11px] text-ink-muted" title="Consensus × (1 + its median past surprise)">
                  Usual beat → <b className="text-ink-2">{big(n.rev_if_usual)}</b>
                </p>
              )}
            </div>
          </div>
          <Revisions n={n} epsOk={s.eps_comparable} />
          {s.avg_implied_move != null && (
            <p className="mt-1.5 text-[11px] text-ink-muted">
              Options have priced a typical ±{(s.avg_implied_move * 100).toFixed(1)}% move on report day; it actually moved ±
              {((s.avg_abs_reaction ?? 0) * 100).toFixed(1)}% on average.
            </p>
          )}
        </div>
      ) : data.filling ? (
        <p className="text-[12px] text-ink-muted">Looking up the next report…</p>
      ) : null}

      <div className="grid grid-cols-1 gap-2 @lg/trk:grid-cols-2 @4xl/trk:grid-cols-4">
        <BeatTile
          title={s.eps_comparable ? 'EPS' : 'EPS (GAAP vs Adjusted)'}
          t={s.eps}
          base={s.base_eps_beat}
          caution={
            s.eps_comparable
              ? undefined
              : `${s.basis_gaps} "misses" look like one-off charges: moomoo compares GAAP EPS with the adjusted consensus. Revenue is the cleaner read.`
          }
        />
        <BeatTile title="Revenue" t={s.rev} base={s.base_rev_beat} />
        <div className="min-w-0 rounded-lg border border-hairline bg-page/50 px-3 py-2.5">
          <Label>After the Report</Label>
          <p className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">
            {s.reaction_n ? `Up ${s.up_after}/${s.reaction_n}` : '—'}
          </p>
          {s.reaction_n > 0 && (
            <div className="mt-1 space-y-0.5 text-[11px] tabular-nums text-ink-muted">
              <p>
                Double beats <b className="text-ink-2">{s.double_beats}/{s.both_n}</b> · beat but fell{' '}
                <b className="text-ink-2">{s.beat_but_fell}</b>
              </p>
              {s.implied_n > 0 && (
                <p>
                  Moved more than options priced <b className="text-ink-2">{s.beyond_implied}/{s.implied_n}</b>
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {s.typical_move != null && (
        <div className="rounded-lg border border-hairline bg-page/50 px-3 py-2.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <Label>Report-Day Risk</Label>
            <span className="text-[15px] font-semibold tabular-nums text-ink">±{(s.typical_move * 100).toFixed(1)}% typical move</span>
            {s.gap_risk && s.atr_pct != null && (
              <span className="text-[12px] tabular-nums text-ink-muted">
                = {s.gap_risk.ratio.toFixed(1)}× a 1.5×ATR stop ({(s.atr_pct * 150).toFixed(1)}%)
              </span>
            )}
          </div>
          {s.gap_risk && (
            <p className="mt-1 text-[12px] leading-snug text-ink-2">
              Measured on {s.gap_risk_n.toLocaleString()} US reports (2022-26): when the usual move is this size vs the stop,{' '}
              <b className={s.gap_risk.down_past >= 0.2 ? 'text-down' : 'text-ink'}>{Math.round(s.gap_risk.down_past * 100)}%</b> gapped down
              straight through the stop at the open and{' '}
              <b className={s.gap_risk.worse_than_1_5r >= 0.2 ? 'text-down' : 'text-ink'}>{Math.round(s.gap_risk.worse_than_1_5r * 100)}%</b> ended
              the day worse than −1.5R. A stop can't protect a position through the report.
            </p>
          )}
        </div>
      )}

      {reads.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-hairline bg-page/40 px-3 py-2">
          {reads.map((t) => (
            <li key={t} className="text-[12.5px] leading-snug text-ink-2">
              <span className="mr-1.5 text-warn">›</span>
              {t}
            </li>
          ))}
        </ul>
      )}

      <SurpriseChart reports={data.reports} />
      <ReportList reports={data.reports} />
    </div>
  )
}
