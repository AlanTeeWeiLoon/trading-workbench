import { useDismiss } from '../../hooks/useDismiss'
// The CLASSIC Company Scorecard, shown while a stock has no ValueSource capture
// (StockScorecard.tsx switches to the sourced three-group card once it has one).
// A "should I buy?" signal scorecard for one stock — a ValueSource-style line of
// scored dots over labelled bands, composed from the app's OWN signals:
//   • Cross-source Consensus — do multiple sources agree, and which way
//   • Analysts — sell-side buy/hold/sell mix from moomoo
//   • Moat — the ROE-based economic-moat estimate
//   • Earnings — the latest reported beat/miss
//   • Valuation — price vs the average analyst target
// Each dimension scores 0–4 (or n/a); higher sits higher and greener. Hover or
// tap a dimension for a card explaining how its level was set. It's a heuristic
// composite, not advice.
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { getConsensus } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { money } from '../../lib/format'
import type { AnalystConsensus, ConsensusItem, EarningsInfo, StockInfo } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'

type Dim = {
  key: string
  label: string
  icon: string
  level: number | null // 0 (poor) … 4 (strong); null = not scored / n/a
  value: string // short chip under the label
  detail: string // hover explanation
}

// 0 → 4 colour ramp (red → green), plus a neutral for n/a.
const LEVEL_COLOR = ['#dc2626', '#ea580c', '#ca8a04', '#65a30d', '#16a34a']
const LEVEL_LABEL = ['Poor', 'Weak', 'Fair', 'Good', 'Strong']
const NA_COLOR = '#6b7280'
const LINE = '#3987e5'
const colorOf = (lvl: number | null) => (lvl == null ? NA_COLOR : LEVEL_COLOR[lvl])

// Per-dimension "how the 0–4 level is set" rubric, shown in the hover/tap card.
const RUBRIC: Record<string, string> = {
  consensus:
    'Sources agreeing one way score higher: all-bullish across ≥3 sources is strongest, a lone bull is middling, mixed or all-bearish sink it. Needs ≥2 sources to score.',
  analysts: 'Sell-side Buy %: ≥85 strongest · 65–84 strong · 45–64 fair · 25–44 weak · under 25 lowest.',
  moat: 'ROE-based economic moat: Wide = strongest · Narrow = middle · None = low.',
  earnings:
    'Latest report: beat BOTH EPS & revenue = strongest · one beat · mixed · one miss · missed both = lowest.',
  valuation:
    'Upside to the average analyst target: ≥30% strongest · 15–29 · 5–14 · −5–4 · below target (overvalued) lowest.',
}

// ---- per-dimension scoring ---------------------------------------------------

function scoreConsensus(item?: ConsensusItem): Dim {
  const base = { key: 'consensus', label: 'Consensus', icon: '🧭' }
  if (!item || item.source_count < 2)
    return { ...base, level: null, value: '—', detail: 'Fewer than two sources have flagged this recently — no cross-source read.' }
  const bull = item.sources.filter((s) => s.stance === 'bullish').length
  const bear = item.sources.filter((s) => s.stance === 'bearish').length
  const n = item.source_count
  if (bull > 0 && bear === 0)
    return { ...base, level: n >= 3 ? 4 : 3, value: `Bullish · ${n} src`, detail: `${bull} directional source${bull === 1 ? '' : 's'} bullish, none bearish, across ${n} sources.` }
  if (bear > 0 && bull === 0)
    return { ...base, level: n >= 3 ? 0 : 1, value: `Bearish · ${n} src`, detail: `${bear} source${bear === 1 ? '' : 's'} bearish, none bullish, across ${n} sources.` }
  if (bull > 0 && bear > 0)
    return { ...base, level: 2, value: `Mixed · ${n} src`, detail: `${bull} bullish vs ${bear} bearish — sources disagree.` }
  return { ...base, level: 2, value: `Watched · ${n} src`, detail: `${n} sources mention it, but without a clear direction.` }
}

function scoreAnalysts(a: AnalystConsensus | null | undefined): Dim {
  const base = { key: 'analysts', label: 'Analysts', icon: '🏦' }
  if (!a || a.buy == null)
    return { ...base, level: null, value: '—', detail: 'No sell-side analyst consensus available from moomoo.' }
  const buy = a.buy ?? 0
  const hold = a.hold ?? 0
  const sell = a.sell ?? 0
  const level = buy >= 85 ? 4 : buy >= 65 ? 3 : buy >= 45 ? 2 : buy >= 25 ? 1 : 0
  const rating = a.rating != null ? ` · rating ${a.rating.toFixed(1)}/5` : ''
  const tgt = a.target_avg != null ? ` · avg target ${money(a.target_avg)}` : ''
  return {
    ...base,
    level,
    value: `Buy ${buy.toFixed(0)}%`,
    detail: `${a.total ?? '—'} analysts: ${buy.toFixed(0)}% buy · ${hold.toFixed(0)}% hold · ${sell.toFixed(0)}% sell${rating}${tgt}.`,
  }
}

function scoreMoat(moat: 'WIDE' | 'NARROW' | 'NONE' | null | undefined): Dim {
  const base = { key: 'moat', label: 'Moat', icon: '🛡️' }
  if (!moat) return { ...base, level: null, value: '—', detail: 'No ROE-based moat estimate available.' }
  const map: Record<string, [number, string]> = { WIDE: [4, 'Wide'], NARROW: [2, 'Narrow'], NONE: [1, 'None'] }
  const [level, txt] = map[moat]
  return { ...base, level, value: txt, detail: 'Heuristic economic moat from return on equity — not an official rating.' }
}

function scoreEarnings(e: EarningsInfo | null): Dim {
  const base = { key: 'earnings', label: 'Earnings', icon: '📊' }
  const last = e?.last
  if (!last || (last.eps_beat == null && last.revenue_beat == null))
    return { ...base, level: null, value: '—', detail: 'No recently reported earnings to score.' }
  const ep = last.eps_beat
  const rv = last.revenue_beat
  if (ep && rv) return { ...base, level: 4, value: 'Double beat', detail: 'Beat consensus on BOTH EPS and revenue.' }
  if (ep === false && rv === false) return { ...base, level: 0, value: 'Double miss', detail: 'Missed on both EPS and revenue.' }
  if ((ep && rv == null) || (rv && ep == null)) return { ...base, level: 3, value: 'Beat', detail: 'Beat on the reported metric.' }
  if ((ep === false && rv == null) || (rv === false && ep == null)) return { ...base, level: 1, value: 'Miss', detail: 'Missed on the reported metric.' }
  return { ...base, level: 2, value: 'Mixed', detail: 'Beat one metric and missed the other.' }
}

// Valuation from moomoo's data: how far the price sits below the average
// analyst price target (a sector-neutral, forward "cheap vs fair value" read —
// more room to the target scores higher). Distinct from the Analysts dimension,
// which measures the buy/hold/sell mix, not price-vs-value.
function scoreValuation(a: AnalystConsensus | null | undefined, last: number | null | undefined): Dim {
  const base = { key: 'valuation', label: 'Value', icon: '💲' }
  const tgt = a?.target_avg
  if (tgt == null || last == null || last <= 0)
    return { ...base, level: null, value: '—', detail: 'No average analyst price target to gauge valuation against.' }
  const up = ((tgt - last) / last) * 100
  const level = up >= 30 ? 4 : up >= 15 ? 3 : up >= 5 ? 2 : up >= -5 ? 1 : 0
  const sign = up >= 0 ? '+' : ''
  return {
    ...base,
    level,
    value: `${sign}${up.toFixed(0)}% vs tgt`,
    detail: `Last ${money(last)} vs avg analyst target ${money(tgt)} — ${sign}${up.toFixed(0)}% ${up >= 0 ? 'upside' : 'downside'}. More room to the target scores higher.`,
  }
}

// ---- overall verdict ---------------------------------------------------------

const VERDICTS: [number, string, number][] = [
  // min avg (0..4), label, colour-ramp index
  [3.25, 'Strong', 4],
  [2.5, 'Constructive', 3],
  [1.75, 'Mixed', 2],
  [1.0, 'Weak', 1],
  [0, 'Poor', 0],
]

// ---- component ---------------------------------------------------------------

export function ClassicScorecard({
  code,
  info,
  earnings,
  footer,
  loading: inputsLoading = false,
}: {
  code: string
  info: StockInfo | null
  earnings: EarningsInfo | null
  footer?: ReactNode
  // True while the stock-page inputs this card scores (profile + earnings) are
  // still fetching — so the card lazy-loads a skeleton instead of briefly
  // showing every dimension as "—" and then popping to real values.
  loading?: boolean
}) {
  const consensus = usePolling(getConsensus, 600_000)
  // Which dimension's explainer card is showing: pinned (click/tap) wins over a
  // transient hover/focus.
  const [hovered, setHovered] = useState<number | null>(null)
  const [pinned, setPinned] = useState<number | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  useDismiss(cardRef, () => setPinned(null), { active: pinned != null })
  const active = pinned ?? hovered

  const dims = useMemo<Dim[]>(() => {
    const item = (consensus.data ?? []).find((c) => c.code === code)
    return [
      scoreConsensus(item),
      scoreAnalysts(earnings?.analyst),
      scoreMoat(info?.quote.moat),
      scoreEarnings(earnings),
      scoreValuation(earnings?.analyst, info?.quote.last_price),
    ]
  }, [consensus.data, info, earnings, code])

  const overall = useMemo(() => {
    const scored = dims.filter((d) => d.level != null) as (Dim & { level: number })[]
    if (!scored.length) return null
    const avg = scored.reduce((a, d) => a + d.level, 0) / scored.length
    const [, label, ci] = VERDICTS.find(([min]) => avg >= min) ?? VERDICTS[VERDICTS.length - 1]
    return { avg, label, color: LEVEL_COLOR[ci] }
  }, [dims])

  // Lazy-load until every input has resolved (data OR error) — the card's own
  // consensus poll plus the profile/earnings passed from the page.
  const loading = inputsLoading || (consensus.data === null && !consensus.error)
  if (loading)
    return (
      <div className="flex h-full min-h-[15rem] flex-col rounded-2xl border border-hairline bg-surface p-3">
        <SkeletonBar className="mb-2 h-4 w-40" />
        <SkeletonBar className="w-full flex-1 rounded-xl" />
      </div>
    )

  // geometry: dots + line + guides in the SVG; icon/label/value bands below.
  // The viewBox is a tall-ish aspect (~2.3:1) so the chart FILLS the card that
  // sits beside the taller Overview panel, instead of floating as a thin strip.
  const n = dims.length
  const COLW = 100
  const W = n * COLW
  const H = Math.round(W * 0.42) // ~210 for 5 columns — keeps the aspect if n changes
  const TOP = Math.round(H * 0.14) // level-4 (top) dot band
  const BOT = Math.round(H * 0.82) // level-0 dot band; guides run on to the SVG bottom (H)
  const xOf = (i: number) => i * COLW + COLW / 2
  const yOf = (lvl: number | null) => (lvl == null ? (TOP + BOT) / 2 : BOT - (lvl / 4) * (BOT - TOP))
  const pts = dims.map((d, i) => [xOf(i), yOf(d.level)] as const)

  return (
    <div ref={cardRef} className="relative flex h-full flex-col rounded-2xl border border-hairline bg-surface p-3">
      <div className="mb-1.5 flex items-center gap-1.5">
        <h4 className="text-[13px] font-semibold text-ink">Company Scorecard</h4>
        <InfoTip
          side="bottom"
          content="A quick composite of this stock's signals — cross-source consensus, sell-side analyst buy/hold/sell, moat, the latest earnings beat, and valuation (price vs the average analyst target). Each scores 0–4; higher sits higher and greener. Hover or tap a dimension to see how its level was set. A heuristic snapshot, not advice."
        />
        {overall && (
          <span
            className="ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
            style={{ backgroundColor: `${overall.color}22`, color: overall.color }}
            title={`Average score ${overall.avg.toFixed(1)} / 4 across the scored signals`}
          >
            {overall.label}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col overflow-x-auto">
        {/* 360px was wider than a phone's content column (~337px on a 393px
            screen), so the whole scorecard scrolled sideways for the sake of
            23px. 300px still keeps the five bands legible and fits. */}
        <div className="flex min-h-0 min-w-[300px] flex-1 flex-col">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="xMidYMid meet"
            className="max-h-64 min-h-0 w-full flex-1"
            role="img"
            aria-label={`${code} signal scorecard`}
          >
            {dims.map((d, i) => (
              <line
                key={`g${i}`}
                x1={xOf(i)}
                x2={xOf(i)}
                y1={yOf(d.level)}
                y2={H}
                stroke={colorOf(d.level)}
                strokeWidth={1.25}
                opacity={d.level == null ? 0.25 : 0.4}
              />
            ))}
            <polyline
              points={pts.map(([x, y]) => `${x},${y}`).join(' ')}
              fill="none"
              stroke={LINE}
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity={0.9}
            />
            {dims.map((d, i) => {
              const [x, y] = pts[i]
              const c = colorOf(d.level)
              return d.level == null ? (
                <circle key={`d${i}`} cx={x} cy={y} r={6} fill="none" stroke={c} strokeWidth={2} strokeDasharray="2.5 2.5" opacity={0.7} />
              ) : (
                <circle key={`d${i}`} cx={x} cy={y} r={7} fill={c} stroke="#0b0b0b" strokeWidth={1.5} />
              )
            })}
          </svg>

          {/* bands: icon + label + value, tinted by the dimension's level.
              Hover / focus previews its explainer card; click pins it. */}
          <div className="grid overflow-hidden rounded-md" style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>
            {dims.map((d, i) => {
              const c = colorOf(d.level)
              const isActive = active === i
              return (
                <button
                  type="button"
                  key={d.key}
                  onMouseEnter={() => setHovered(i)}
                  onMouseLeave={() => setHovered((h) => (h === i ? null : h))}
                  onFocus={() => setHovered(i)}
                  onBlur={() => setHovered((h) => (h === i ? null : h))}
                  onClick={() => setPinned((p) => (p === i ? null : i))}
                  aria-expanded={isActive}
                  className={`flex cursor-pointer flex-col items-center gap-0.5 border-r border-black/30 px-0.5 py-1.5 text-center outline-none transition last:border-r-0 ${isActive ? 'ring-1 ring-inset ring-white/40' : ''}`}
                  style={{ backgroundColor: `${c}${d.level == null ? '14' : isActive ? '40' : '26'}` }}
                >
                  <span aria-hidden className="text-[13px] leading-none">{d.icon}</span>
                  <span className="text-[10px] font-semibold leading-tight text-ink">{d.label}</span>
                  <span
                    className="text-[9px] font-medium leading-tight"
                    style={{ color: d.level == null ? 'var(--ink-muted, #898781)' : c }}
                  >
                    {d.value}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {footer && <div className="mt-1.5">{footer}</div>}

      {/* Explainer card for the hovered / pinned dimension — overlays the chart
          area, centred so it never spills past the card edges. */}
      {active != null && (
        <div className="pointer-events-none absolute left-1/2 top-9 z-20 w-60 max-w-[92%] -translate-x-1/2 rounded-xl border border-hairline bg-page/95 p-3 shadow-2xl backdrop-blur">
          <div className="flex items-center gap-1.5">
            <span aria-hidden className="text-[14px] leading-none">{dims[active].icon}</span>
            <span className="text-[12px] font-semibold text-ink">{dims[active].label}</span>
            <span
              className="ml-auto rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide"
              style={{ backgroundColor: `${colorOf(dims[active].level)}22`, color: colorOf(dims[active].level) }}
            >
              {dims[active].level == null ? 'n/a' : `${dims[active].level}/4 · ${LEVEL_LABEL[dims[active].level as number]}`}
            </span>
          </div>
          <p
            className="mt-1 text-[12px] font-semibold"
            style={{ color: dims[active].level == null ? 'var(--ink-muted, #898781)' : colorOf(dims[active].level) }}
          >
            {dims[active].value}
          </p>
          <p className="mt-1 text-[11px] leading-snug text-ink-2">{dims[active].detail}</p>
          <div className="mt-2 border-t border-hairline pt-1.5">
            <p className="text-[8.5px] font-semibold uppercase tracking-wider text-ink-muted">How the level is set</p>
            <p className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">{RUBRIC[dims[active].key]}</p>
          </div>
        </div>
      )}
    </div>
  )
}
