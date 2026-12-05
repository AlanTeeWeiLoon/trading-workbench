import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TickerPrice } from '../ui/TickerPrice'
import { setPositionKind } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import { requestRealReveal, useRealShown } from '../../lib/privacy'
import { pushToast } from '../../lib/toast'
import type { Account, PaAction, PaFacts, PaReview, PaSourceRead, PaTrend } from '../../types'
import { Collapse, ExpandIcon } from '../ui/Disclosure'
import { TickerLogo } from '../ui/TickerLogo'
import { Tooltip } from '../ui/Tooltip'

/* One holding in the Position Analyzer, laid out as a small dashboard instead
 * of a list of rows: the verdict up top, the 6-month chart with the lines the
 * rule watches, a ring of how the evidence leans, and one tile per evidence
 * group with its own little graphic. Every number's note is on hover / tap. */

export { ACTION } from './AnalyzerChip'
import { ACTION } from './AnalyzerChip'
const RED = '#e5534b'
const GREEN = '#22c55e'
const GREY = '#8b95a5'
const C50 = '#60a5fa'
const C200 = '#f59e42'

const pct = (v: number | null | undefined, dp = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(dp)}%`)
const money = (v: number | null | undefined) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a.toLocaleString()
  return `${v < 0 ? '−' : '+'}$${s}`
}
const px = (v: number | null | undefined) => (v == null ? '—' : `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const tone = (v: number | null | undefined) => (v == null ? GREY : v > 0 ? GREEN : v < 0 ? RED : GREY)

/* ---------------------------------------------------------------- chart */

function PriceChart({ t, exit, color }: { t: PaTrend; exit: number | null | undefined; color: string }) {
  const pts = t.spark ?? []
  const ref = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const W = 520
  const H = 250
  const P = { l: 6, r: 52, t: 10, b: 18 }
  const geo = useMemo(() => {
    const vals = pts.flatMap((p) => [p.c, p.s50, p.s200]).filter((v): v is number => v != null)
    if (exit != null) vals.push(exit)
    const lo = Math.min(...vals)
    const hi = Math.max(...vals)
    const pad = (hi - lo) * 0.08 || 1
    const y0 = lo - pad
    const y1 = hi + pad
    const x = (i: number) => P.l + (i / Math.max(1, pts.length - 1)) * (W - P.l - P.r)
    const y = (v: number) => P.t + (1 - (v - y0) / (y1 - y0)) * (H - P.t - P.b)
    const line = (k: 'c' | 's50' | 's200') =>
      pts.reduce((d, p, i) => (p[k] == null ? d : `${d}${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]!).toFixed(1)}`), '')
    const c = line('c')
    return { x, y, c, area: `${c}L${x(pts.length - 1)},${H - P.b}L${x(0)},${H - P.b}Z`, s50: line('s50'), s200: line('s200') }
  }, [pts, exit])
  if (pts.length < 2) return null
  const last = pts[pts.length - 1]
  const h = hover != null ? pts[hover] : null
  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    const fx = ((e.clientX - r.left) / r.width) * W
    const i = Math.round(((fx - P.l) / (W - P.l - P.r)) * (pts.length - 1))
    setHover(Math.max(0, Math.min(pts.length - 1, i)))
  }
  const months = pts.map((p, i) => ({ i, m: p.d?.slice(0, 7) })).filter((p, i, a) => i > 0 && p.m !== a[i - 1].m)
  const gid = `pa-area-${t.close}-${pts.length}`
  const tag = (v: number, c: string, label: string) => (
    <g>
      <rect x={W - P.r + 3} y={geo.y(v) - 8} width={P.r - 4} height={16} rx={4} fill={c} opacity={0.18} />
      <text x={W - P.r + 6} y={geo.y(v) + 4} fontSize={10.5} fontWeight={700} fill={c}>{label}</text>
    </g>
  )
  return (
    <div className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label={`6-month price with the 50- and 200-day averages; last close ${px(last.c)}`}
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {months.map(({ i, m }) => (
          <g key={i}>
            <line x1={geo.x(i)} x2={geo.x(i)} y1={P.t} y2={H - P.b} stroke="currentColor" className="text-hairline" strokeWidth={1} />
            <text x={geo.x(i) + 3} y={H - 5} fontSize={9.5} className="fill-ink-muted">
              {new Date(`${m}-15`).toLocaleString('en', { month: 'short' })}
            </text>
          </g>
        ))}
        <path d={geo.area} fill={`url(#${gid})`} className="home-donut" />
        <path d={geo.s200} pathLength={1} fill="none" stroke={C200} strokeWidth={1.6} strokeDasharray="1" className="pa-draw" style={{ animationDelay: '0.25s' }} />
        <path d={geo.s50} pathLength={1} fill="none" stroke={C50} strokeWidth={1.6} className="pa-draw" style={{ animationDelay: '0.15s' }} />
        <path d={geo.c} pathLength={1} fill="none" stroke={color} strokeWidth={2.2} strokeLinejoin="round" className="pa-draw" />
        {exit != null && (
          <g>
            <line x1={P.l} x2={W - P.r} y1={geo.y(exit)} y2={geo.y(exit)} stroke={RED} strokeWidth={1.2} strokeDasharray="5 4" opacity={0.9} />
          </g>
        )}
        {last.s200 != null && tag(last.s200, C200, '200d')}
        {last.s50 != null && Math.abs(geo.y(last.s50) - geo.y(last.s200 ?? -1e9)) > 14 && tag(last.s50, C50, '50d')}
        {tag(last.c, color, px(last.c).replace('$', ''))}
        <circle cx={geo.x(pts.length - 1)} cy={geo.y(last.c)} r={3.5} fill={color} />
        <circle cx={geo.x(pts.length - 1)} cy={geo.y(last.c)} r={3.5} fill={color} className="home-ping" />
        {h && hover != null && (
          <g>
            <line x1={geo.x(hover)} x2={geo.x(hover)} y1={P.t} y2={H - P.b} stroke="currentColor" className="text-ink-muted" strokeWidth={1} />
            <circle cx={geo.x(hover)} cy={geo.y(h.c)} r={4} fill={color} stroke="var(--color-surface, #111)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {h && (
        <div className="pointer-events-none absolute left-2 top-1 rounded-md border border-hairline bg-surface/95 px-2 py-1 text-[11px] leading-tight shadow-lg backdrop-blur">
          <div className="text-ink-muted">{h.d}</div>
          <div className="font-semibold text-ink tabular-nums">{px(h.c)}</div>
          <div className="tabular-nums" style={{ color: C50 }}>50d {px(h.s50)}</div>
          <div className="tabular-nums" style={{ color: C200 }}>200d {px(h.s200)}</div>
        </div>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
        <Key color={color} label="Price" />
        <Key color={C50} label={`50-day ${t.sma50_up ? '↗' : '↘'}`} />
        <Key color={C200} label={`200-day ${t.sma200_up ? '↗' : '↘'}`} />
        {exit != null && <Key color={RED} dashed label={`Exit ${px(exit)}`} />}
      </div>
    </div>
  )
}

/** The compact view's strip: the numbers that matter most, each coloured. */
function QuickStats({ t, f, exit }: { t: PaTrend; f?: PaFacts; exit: number | null | undefined }) {
  const d200 = (t.close / t.sma200 - 1) * 100
  const bull = f?.sources.filter((s) => s.value.toLowerCase().startsWith('bull')).length ?? 0
  const bear = f?.sources.filter((s) => s.value.toLowerCase().startsWith('bear')).length ?? 0
  const flow = f?.flow
  const stats: { label: string; value: string; color?: string; sub?: string }[] = [
    { label: 'vs 200-day', value: pct(d200), color: tone(d200), sub: exit != null ? `exit ${px(exit)}` : t.sma200_up ? 'rising' : 'falling' },
    { label: '1Y high', value: pct(t.off_high), color: t.off_high != null && t.off_high < -20 ? RED : undefined },
  ]
  if (f?.discount != null) stats.push({ label: 'Fair value', value: pct(f.discount, 0), color: f.discount <= -10 ? GREEN : f.discount >= 10 ? RED : undefined, sub: f.discount <= -10 ? 'cheap' : f.discount >= 10 ? 'expensive' : 'fair' })
  if (flow) stats.push({ label: 'Big money', value: flow.label, color: flow.label === 'Buying' ? GREEN : flow.label === 'Selling' ? RED : GREY, sub: '20 days' })
  if (bull + bear) stats.push({ label: 'Insight', value: `${bull}▲ ${bear}▼`, color: bull > bear ? GREEN : bear > bull ? RED : GREY, sub: `${bull + bear} source${bull + bear > 1 ? 's' : ''}` })
  if (f?.ni_yoy != null) stats.push({ label: 'Profit YoY', value: pct(f.ni_yoy, 0), color: tone(f.ni_yoy) })
  if (f?.next_days != null && f.next_days >= 0 && f.next_days <= 60) stats.push({ label: 'Earnings', value: f.next_days === 0 ? 'Today' : `${f.next_days}d`, color: f.next_days <= 14 ? '#e3a33b' : undefined })
  return (
    <div className="grid min-w-0 flex-1 grid-cols-3 gap-1.5 @lg:grid-cols-4 @3xl:grid-cols-7">
      {stats.map((s) => (
        <div key={s.label} className="min-w-0 rounded-md bg-surface/70 px-2 py-1">
          <div className="truncate text-[10px] text-ink-muted">{s.label}</div>
          <div className="truncate text-[13px] font-bold tabular-nums" style={{ color: s.color }}>{s.value}</div>
          {s.sub && <div className="truncate text-[9.5px] text-ink-muted">{s.sub}</div>}
        </div>
      ))}
    </div>
  )
}

function Key({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block h-0.5 w-4 rounded" style={{ background: dashed ? `repeating-linear-gradient(90deg, ${color} 0 4px, transparent 4px 7px)` : color }} />
      {label}
    </span>
  )
}

/* ---------------------------------------------------------------- verdict ring */

function LeanRing({ leans, action }: { leans?: { sell: number; hold: number; buy: number }; action: PaAction }) {
  const a = ACTION[action]
  const segs = leans ? ([['sell', leans.sell, RED], ['hold', leans.hold, '#2ec5d3'], ['buy', leans.buy, GREEN]] as const) : []
  const total = segs.reduce((s, x) => s + x[1], 0)
  const r = 30
  const c = 2 * Math.PI * r
  let off = 0
  return (
    <Tooltip content={leans ? `How the evidence leans\n**Sell:** ${leans.sell}\n**Hold:** ${leans.hold}\n**Buy:** ${leans.buy}\nThe action comes from the rule, not this count.` : 'No evidence'}>
      <div className="relative h-[84px] w-[84px] shrink-0">
        <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90">
          <circle cx="40" cy="40" r={r} fill="none" stroke="currentColor" strokeWidth={7} className="text-page" />
          {total > 0 &&
            segs.map(([k, n, col], i) => {
              if (!n) return null
              const len = (n / total) * c - 2
              const el = (
                <circle
                  key={k}
                  cx="40" cy="40" r={r} fill="none" stroke={col} strokeWidth={7} strokeLinecap="round"
                  strokeDasharray={`${Math.max(0, len)} ${c}`} strokeDashoffset={-off}
                  className="home-donut" style={{ animationDelay: `${0.15 * i}s` }}
                />
              )
              off += (n / total) * c
              return el
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[15px] font-extrabold uppercase tracking-wide" style={{ color: a.color }}>{a.label}</span>
          {leans && <span className="text-[10px] tabular-nums text-ink-muted">{leans.sell}·{leans.hold}·{leans.buy}</span>}
        </div>
      </div>
    </Tooltip>
  )
}

/* ---------------------------------------------------------------- tiles */

/** A tooltip around a block (the stock Tooltip wraps an inline-flex span). */
function BlockTip({ content, children, maxWidth }: { content: ReactNode; children: ReactNode; maxWidth?: string }) {
  return (
    <Tooltip content={content} align="start" maxWidth={maxWidth} className="!flex w-full">
      <div className="w-full min-w-0">{children}</div>
    </Tooltip>
  )
}

function Tile({ title, icon, children, measured, delay = 0, className = '' }: { title: string; icon: string; children: ReactNode; measured?: boolean; delay?: number; className?: string }) {
  return (
    <section className={`ui-rise ui-lift min-w-0 rounded-xl border border-hairline bg-page/50 p-3 hover:border-edge ${className}`} style={{ animationDelay: `${delay}ms` }}>
      <header className="mb-2 flex items-center gap-1.5">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-ink-muted" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
        <h4 className="text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">{title}</h4>
        {measured != null && (
          <Tooltip content={measured ? 'Measured: this read decides the action and its rule was tested' : 'Background: context only, it never moves the action'}>
            <span className={`ml-auto rounded px-1.5 py-px text-[9px] font-bold uppercase tracking-wider ${measured ? 'bg-brand/15 text-brand' : 'bg-surface text-ink-muted'}`}>
              {measured ? 'Measured' : 'Context'}
            </span>
          </Tooltip>
        )}
      </header>
      {children}
    </section>
  )
}

/** A bar centred on zero: grows left (red) or right (green), capped at `cap`. */
function Diverge({ v, cap, color }: { v: number | null; cap: number; color?: string }) {
  if (v == null) return <div className="h-1.5 rounded-full bg-surface" />
  const w = Math.min(50, (Math.abs(v) / cap) * 50)
  const col = color ?? tone(v)
  return (
    <div className="relative h-1.5 rounded-full bg-surface">
      <span className="absolute top-[-2px] h-[10px] w-px bg-edge" style={{ left: '50%' }} />
      <span
        className="home-grow absolute top-0 h-full rounded-full"
        style={{ background: `linear-gradient(90deg, ${col}aa, ${col})`, width: `${w}%`, left: v >= 0 ? '50%' : `${50 - w}%`, transformOrigin: v >= 0 ? 'left' : 'right' }}
      />
    </div>
  )
}

function Metric({ label, value, color, note, children }: { label: string; value: string; color?: string; note?: string; children?: ReactNode }) {
  const body = (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[11.5px] text-ink-2">{label}</span>
        <span className="shrink-0 text-[13px] font-bold tabular-nums" style={{ color: color ?? undefined }}>{value}</span>
      </div>
      {children && <div className="mt-1">{children}</div>}
    </div>
  )
  return note ? <BlockTip content={note}>{body}</BlockTip> : body
}

function TrendTile({ t, measured }: { t: PaTrend; measured: boolean }) {
  const d50 = ((t.close / t.sma50 - 1) * 100)
  const d200 = ((t.close / t.sma200 - 1) * 100)
  const vol = t.vol != null ? t.vol * 100 : null
  return (
    <Tile title="Trend & Risk" icon="M3 17l6-6 4 4 8-8M14 7h7v7" measured={measured}>
      <div className="space-y-2.5">
        <Metric label="vs 50-day" value={pct(d50)} color={tone(d50)} note={`50-day average ${px(t.sma50)}, ${t.sma50_up ? 'rising' : 'falling'}`}>
          <Diverge v={d50} cap={30} />
        </Metric>
        <Metric label="vs 200-day" value={pct(d200)} color={tone(d200)} note={`200-day average ${px(t.sma200)}, ${t.sma200_up ? 'rising' : 'falling'}. The speculative exit fires below a FALLING 200-day.`}>
          <Diverge v={d200} cap={40} />
        </Metric>
        <Metric label="From 1-year high" value={pct(t.off_high)} color={t.off_high != null && t.off_high < -20 ? RED : undefined}>
          <div className="h-1.5 rounded-full bg-surface">
            <span className="home-grow block h-full rounded-full" style={{ width: `${Math.min(100, Math.abs(t.off_high ?? 0))}%`, background: `linear-gradient(90deg, ${RED}66, ${RED})` }} />
          </div>
        </Metric>
        {vol != null && (
          <Metric label="Volatility" value={`${vol.toFixed(0)}%/yr`} color={vol > 50 ? '#e3a33b' : undefined} note={vol > 50 ? 'Volatile (over 50% a year): 30-50% drops are normal for it' : 'Calm to moderate (under 50% a year)'}>
            <div className="relative h-1.5 rounded-full" style={{ background: `linear-gradient(90deg, ${GREEN}55, #e3a33b77 50%, ${RED}88)` }}>
              <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-ink shadow" style={{ left: `${Math.min(100, vol)}%` }} />
            </div>
          </Metric>
        )}
      </div>
    </Tile>
  )
}

function BusinessTile({ f }: { f: PaFacts }) {
  const [b, n] = f.eps_beat ?? [0, 0]
  return (
    <Tile title={`Business${f.fin_period ? ` · ${f.fin_period}` : ''}`} icon="M3 21h18M5 21V10M10 21V4M15 21v-8M20 21V7" measured={f.broken ? true : undefined} delay={60}>
      <div className="space-y-2.5">
        <Metric label="Revenue YoY" value={pct(f.rev_yoy)} color={tone(f.rev_yoy)}><Diverge v={f.rev_yoy} cap={60} /></Metric>
        <Metric label="Net income YoY" value={pct(f.ni_yoy)} color={tone(f.ni_yoy)}><Diverge v={f.ni_yoy} cap={100} /></Metric>
        <div className="grid grid-cols-2 gap-2">
          <MiniStat label="Profit · 4Q" value={money(f.ni4)} color={tone(f.ni4)} />
          <MiniStat label="Free cash · 4Q" value={money(f.fcf4)} color={tone(f.fcf4)} />
        </div>
        {n > 0 && (
          <BlockTip content={`Beat EPS consensus ${b} of the last ${n} reports${f.eps_comparable === false ? '\nGAAP actual vs adjusted consensus: beats look worse than they were' : ''}`}>
            <div>
              <div className="mb-1 flex justify-between text-[11.5px]"><span className="text-ink-2">EPS beats</span><span className="font-bold tabular-nums text-ink">{b}/{n}</span></div>
              <div className="flex gap-0.5">
                {Array.from({ length: n }).map((_, i) => (
                  <span key={i} className="ui-rise h-2 flex-1 rounded-sm" style={{ background: i < b ? GREEN : `${RED}88`, animationDelay: `${i * 35}ms` }} />
                ))}
              </div>
            </div>
          </BlockTip>
        )}
      </div>
    </Tile>
  )
}

function MiniStat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="rounded-lg bg-surface/70 px-2 py-1.5">
      <div className="text-[10px] text-ink-muted">{label}</div>
      <div className="text-[13px] font-bold tabular-nums" style={{ color }}>{value}</div>
    </div>
  )
}

function ValueTile({ f, price }: { f: PaFacts; price: number | null | undefined }) {
  const d = f.discount
  const pos = d == null ? 50 : Math.max(2, Math.min(98, 50 + d))
  return (
    <Tile title="Fair Value" icon="M12 3v18M5 7h14M7 7l-3 7a3 3 0 0 0 6 0zM17 7l-3 7a3 3 0 0 0 6 0z" delay={120} measured={false}>
      {d == null ? (
        <p className="text-[12px] text-ink-muted">No fair value on file</p>
      ) : (
        <div>
          <div className="flex items-baseline justify-between">
            <span className="text-[22px] font-extrabold tabular-nums" style={{ color: d <= -10 ? GREEN : d >= 10 ? RED : undefined }}>{pct(d, 0)}</span>
            <span className="text-[11px] text-ink-muted">{d <= -10 ? 'Cheap' : d >= 10 ? 'Expensive' : 'About fair'}</span>
          </div>
          <div className="relative mt-2 h-2 rounded-full" style={{ background: `linear-gradient(90deg, ${GREEN}, ${GREY}55 50%, ${RED})` }}>
            <span className="absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink shadow-[0_0_8px_rgba(255,255,255,0.4)] home-slide" style={{ left: `${pos}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[9.5px] text-ink-muted"><span>−50%</span><span>Fair</span><span>+50%</span></div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <MiniStat label="Fair value" value={px(f.fair_value)} color="var(--color-ink)" />
            <MiniStat label="Price" value={px(price)} color="var(--color-ink)" />
          </div>
          {f.moat && <p className="mt-1.5 text-[11px] text-ink-muted">{f.moat.replace('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} · ValueSource</p>}
        </div>
      )}
    </Tile>
  )
}

function FlowTile({ f, note }: { f: PaFacts['flow']; note: string }) {
  return (
    <Tile title="Big Money vs Retail" icon="M4 19V9M10 19V5M16 19v-6M22 19H2" measured={false} delay={180}>
      {!f ? (
        <p className="text-[12px] text-ink-muted">No capital-flow data for this code</p>
      ) : (
        <BlockTip content={`Main (big + super) orders net ${money(f.main20)} over 20 days, to ${f.as_of}\n${note}`} maxWidth="20rem">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="rounded-full px-2 py-0.5 text-[12px] font-bold" style={{ color: f.label === 'Buying' ? GREEN : f.label === 'Selling' ? RED : GREY, background: `color-mix(in srgb, ${f.label === 'Buying' ? GREEN : f.label === 'Selling' ? RED : GREY} 14%, transparent)` }}>
                {f.label === 'Buying' ? '▲' : f.label === 'Selling' ? '▼' : '◆'} {f.label}
              </span>
              <span className="text-[11px] text-ink-muted">last 20 days</span>
            </div>
            <Metric label="Big money · 20d" value={pct(f.ratio20, 2)} color={tone(f.ratio20)}><Diverge v={f.ratio20} cap={2} color="#3987e5" /></Metric>
            <Metric label="Big money · 60d" value={pct(f.ratio60, 2)} color={tone(f.ratio60)}><Diverge v={f.ratio60} cap={2} color="#3987e5" /></Metric>
            <Metric label="Retail · 20d" value={pct(f.small20, 2)} color={tone(f.small20)}><Diverge v={f.small20} cap={2} color="#a77be0" /></Metric>
            <p className="text-[10px] text-ink-muted">% of turnover · tested: no edge</p>
          </div>
        </BlockTip>
      )}
    </Tile>
  )
}

const shortSource = (s: string) => s.replace(/说美股|美股|财经|突击/g, '').replace('Finance', '').trim() || s

function InsightTile({ sources }: { sources: PaSourceRead[] }) {
  const bull = sources.filter((s) => s.value.toLowerCase().startsWith('bull')).length
  const bear = sources.filter((s) => s.value.toLowerCase().startsWith('bear')).length
  return (
    <Tile title="Insight Calls" icon="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" measured={sources.some((s) => s.measured) ? true : sources.length ? false : undefined} delay={240}>
      {sources.length === 0 ? (
        <p className="text-[12px] text-ink-muted">No source called it in the last weeks</p>
      ) : (
        <div>
          <div className="mb-2 flex h-2 overflow-hidden rounded-full bg-surface">
            {bull > 0 && <span className="home-grow h-full" style={{ flex: bull, background: GREEN }} />}
            {bear > 0 && <span className="home-grow h-full" style={{ flex: bear, background: RED }} />}
          </div>
          <div className="mb-2 flex justify-between text-[11px]"><span style={{ color: GREEN }}>{bull} bullish</span><span style={{ color: RED }}>{bear} bearish</span></div>
          <div className="flex flex-wrap gap-1.5">
            {sources.map((s) => {
              const isBull = s.value.toLowerCase().startsWith('bull')
              const col = isBull ? GREEN : s.value.toLowerCase().startsWith('bear') ? RED : GREY
              const when = s.value.split('·')[1]?.trim()
              return (
                <Tooltip key={s.key} content={`**${s.label}:** ${s.value}\n${s.note}`} maxWidth="22rem">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold transition-transform hover:scale-105"
                    style={{ color: col, background: `color-mix(in srgb, ${col} 13%, transparent)`, boxShadow: s.measured ? `0 0 0 1.5px ${col}` : undefined }}
                  >
                    {isBull ? '▲' : '▼'} {shortSource(s.label)}
                    {when && <span className="font-normal opacity-70">{when.replace(' ago', '')}</span>}
                    {s.measured && <span title="Measured source">★</span>}
                  </span>
                </Tooltip>
              )
            })}
          </div>
          <p className="mt-2 text-[10px] text-ink-muted">★ = a source measured above a coin flip</p>
        </div>
      )}
    </Tile>
  )
}

function SetupTile({ f, action }: { f: PaFacts; action: PaAction }) {
  const v = f.verdict
  const vCol = v === 'READY' ? GREEN : v === 'CAUTION' ? '#e3a33b' : v === 'WAIT' ? '#60a5fa' : GREY
  const ind = f.indicator
  const iCol = ind?.includes('Bull') ? GREEN : ind?.includes('Bear') ? RED : GREY
  const days = f.next_days
  return (
    <Tile title="Setup & Events" icon="M12 3a9 9 0 1 0 .01 0M12 8v4l3 2" measured={action === 'ADD' ? true : undefined} delay={300}>
      <div className="grid items-center gap-x-6 gap-y-2 @xl:grid-cols-3">
        {v && (
          <BlockTip content={f.verdict_headline ?? ''}>
            <div className="flex items-center justify-between gap-2 @xl:justify-start @xl:gap-3">
              <span className="text-[11.5px] text-ink-2">Signal Summary</span>
              <span className="rounded-full px-2 py-0.5 text-[11.5px] font-bold" style={{ color: vCol, background: `color-mix(in srgb, ${vCol} 14%, transparent)` }}>{v.replace('_', ' ')}</span>
            </div>
          </BlockTip>
        )}
        {ind && (
          <BlockTip content="6-indicator vote. Measured: no edge on its own, so it's context only">
            <div className="flex items-center justify-between gap-2 @xl:justify-start @xl:gap-3">
              <span className="text-[11.5px] text-ink-2">Indicator Read</span>
              <span className="rounded-full px-2 py-0.5 text-[11.5px] font-bold" style={{ color: iCol, background: `color-mix(in srgb, ${iCol} 14%, transparent)` }}>{ind}</span>
            </div>
          </BlockTip>
        )}
        {days != null && days >= 0 && days <= 60 && (
          <div className="rounded-lg bg-surface/70 px-2.5 py-2">
            <div className="flex items-baseline justify-between">
              <span className="text-[11.5px] text-ink-2">Next earnings</span>
              <span className="text-[13px] font-bold tabular-nums" style={{ color: days <= 14 ? '#e3a33b' : undefined }}>{days === 0 ? 'Today' : `${days}d`}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-page">
              <span className="home-grow block h-full rounded-full" style={{ width: `${Math.max(4, 100 - (days / 60) * 100)}%`, background: 'linear-gradient(90deg, #e3a33b66, #e3a33b)' }} />
            </div>
            <div className="mt-1 text-[10px] text-ink-muted">{f.next_report?.slice(0, 10)} · a report can gap past any level</div>
          </div>
        )}
      </div>
    </Tile>
  )
}

/* ---------------------------------------------------------------- the card */

export function PositionCard({ r, account, onChanged, rules, flowNote, index = 0, compact = false, open, onOpenChange }: {
  r: PaReview
  account: Account
  onChanged: () => void
  rules: Record<string, { text: string }>
  flowNote: string
  index?: number
  /** header + verdict + a mini price line only; a tap opens the full card */
  compact?: boolean
  /** controlled open state (the Analyzer keeps one card open at a time) */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const shown = useRealShown()
  const masked = r.account === 'real' && !shown
  const [why, setWhy] = useState(false)
  // every card opens and closes from its header: Compact view starts them
  // closed, Detailed (and a card opened by link) starts them open
  const [openedLocal, setOpenedLocal] = useState(!compact)
  useEffect(() => setOpenedLocal(!compact), [compact])
  const opened = open ?? openedLocal
  const setOpened = (v: boolean) => (onOpenChange ? onOpenChange(v) : setOpenedLocal(v))
  const slim = !opened
  const cardRef = useRef<HTMLLIElement>(null)
  const [flash, setFlash] = useState(false)
  const toggle = () => (opened ? collapse() : expand())
  // An opened card takes the whole row, so the grid can move it below the next
  // wide card: follow it there and flash it so it's easy to spot.
  const expand = () => {
    setOpened(true)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const el = cardRef.current
        if (!el) return
        const top = el.getBoundingClientRect().top
        if (top < 80 || top > window.innerHeight * 0.4) el.scrollIntoView({ block: 'start', behavior: 'smooth' })
        setFlash(true)
        window.setTimeout(() => setFlash(false), 1400)
      }),
    )
  }
  const onHeader = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('a, button')) return // the ticker link / PIN keep their own job
    toggle()
  }
  const collapse = () => {
    setOpened(false)
    // back to the card's top, so a collapse from the bottom doesn't strand you
    requestAnimationFrame(() => {
      const el = cardRef.current
      if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    })
  }
  const [busy, setBusy] = useState(false)
  const a = ACTION[r.action]
  const t = r.trend
  const f = r.facts
  const sym = displayCode(r.code)
  const urgent = r.action === 'SELL' || r.action === 'REVIEW' || r.action === 'ADD'
  const changed = r.prev_action && r.prev_action !== r.action && r.prev_action !== 'NO_DATA'
  const trendCol = !t ? GREY : t.direction === 'up' ? GREEN : t.direction === 'down' ? RED : GREY

  const pick = async (kind: 'long' | 'spec' | null) => {
    setBusy(true)
    try {
      await setPositionKind(account, r.code, kind)
      pushToast(kind ? `${sym} set to ${kind === 'long' ? 'Long-Term' : 'Speculative'}. Re-reading…` : `${sym} back to automatic. Re-reading…`)
      onChanged()
    } catch (e) {
      pushToast(`Couldn't change it: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  const manual = r.kind_why?.[0] === 'You set this yourself'

  return (
    <li
      ref={cardRef}
      id={`${r.account}-${r.code}`}
      className={`ui-rise @container relative min-w-0 scroll-mt-32 overflow-hidden rounded-2xl border border-hairline bg-surface transition-shadow duration-500 ${!slim ? '@4xl:col-span-2' : ''} ${flash ? 'ring-2 ring-brand/60' : ''}`}
      style={{ animationDelay: `${Math.min(index, 8) * 70}ms` }}
    >
      {/* a wash of the action's colour behind the header */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28" style={{ background: `linear-gradient(180deg, color-mix(in srgb, ${a.color} 13%, transparent), transparent)` }} />
      {/* Compact view: the header (and the verdict line) opens / closes the card */}
      <div
        onClick={onHeader}
        role="button"
        tabIndex={0}
        aria-expanded={opened}
        title={opened ? 'Close this card' : 'Open the full breakdown'}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle())}
        className="group cursor-pointer select-none"
      >
      <div className="relative flex flex-wrap items-center gap-3 p-4 pb-3">
        <TickerLogo symbol={sym} size={40} rounded="rounded-xl" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <a href={stockHref(r.code, account)} className="text-[18px] font-extrabold tracking-tight text-ink ticker-link">{sym}</a>
            <TickerPrice code={r.code} />
            {r.name && <span className="truncate text-[12px] text-ink-muted">{r.name}</span>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px]">
            {r.pl_ratio != null &&
              (masked ? (
                <button type="button" onClick={requestRealReveal} className="rounded-full bg-page px-2 py-0.5 text-ink-muted hover:text-ink" title="Real account: enter the PIN to show">P&amp;L ••••</button>
              ) : (
                <span data-private className="rounded-full bg-page px-2 py-0.5">
                  <span data-money className="font-bold tabular-nums" style={{ color: tone(r.pl_ratio) }}>P&amp;L {pct(r.pl_ratio)}</span>
                </span>
              ))}
            {r.kind && (
              <Tooltip content={(r.kind_why ?? []).join('\n')}>
                <span className={`rounded-full px-2 py-0.5 font-semibold ${r.kind === 'long' ? 'bg-brand/14 text-brand' : 'bg-warn/14 text-warn'}`}>
                  {r.kind === 'long' ? '◆ Long-Term' : '⚡ Speculative'}
                </span>
              </Tooltip>
            )}
            {t && (
              <span className="rounded-full px-2 py-0.5 font-semibold" style={{ color: trendCol, background: `color-mix(in srgb, ${trendCol} 13%, transparent)` }}>
                {t.direction === 'up' ? '▲' : t.direction === 'down' ? '▼' : '◆'} {t.state}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Tooltip content={a.tip} align="end">
            <span
              className={`rounded-xl px-4 py-1.5 text-[15px] font-extrabold uppercase tracking-wider ${urgent ? 'pa-glow' : ''}`}
              style={{ color: a.color, background: `color-mix(in srgb, ${a.color} 18%, transparent)`, boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${a.color} 55%, transparent)`, ['--pa-glow' as string]: `color-mix(in srgb, ${a.color} 45%, transparent)` }}
            >
              {a.label}
            </span>
          </Tooltip>
          {changed && <span className="text-[10.5px] text-ink-muted">was {ACTION[r.prev_action!].label}</span>}
        </div>
        <ExpandIcon open={opened} className="self-center" />
      </div>
      <p className="relative mx-4 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border-l-[3px] bg-page/50 px-3 py-2 text-[13.5px] font-medium leading-snug text-ink" style={{ borderColor: a.color }}>
        <span className="min-w-0 flex-1">{r.headline}</span>
        {/* a live setup behind the call: open it on Signals (verdict, rules, chart, Buy / Track) */}
        {f?.setup?.strategy && (
          <a
            href={`#/signals/${encodeURIComponent(r.code)}`}
            title={`Open ${sym}'s ${f.setup.strategy} setup on Signals: its rules, chart and Buy / Track`}
            className="shrink-0 rounded-md border border-brand/40 bg-brand/10 px-2 py-0.5 text-[11.5px] font-semibold text-brand hover:bg-brand/20"
          >
            View Signal →
          </a>
        )}
      </p>
      </div>

      {slim && t && (
        <button
          type="button"
          onClick={expand}
          className="group relative mx-4 mb-3 flex w-[calc(100%-2rem)] flex-wrap items-stretch gap-2 rounded-lg border border-hairline bg-page/40 p-2 text-left hover:border-edge"
          aria-label={`Open ${sym}'s full breakdown`}
        >
          <QuickStats t={t} f={f} exit={r.exit_level} />
          <span className="ml-auto self-center px-1 text-[11.5px] font-semibold text-brand group-hover:underline">Details ▾</span>
        </button>
      )}
      {!slim && t && f && (
        <div className="grid gap-3 px-4 pb-3 @3xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div className="min-w-0 rounded-xl border border-hairline bg-page/40 p-3">
            <div className="mb-1 flex items-center justify-between gap-2">
              <h4 className="text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">6-Month Chart</h4>
              {r.bars_as_of && <span className="text-[10px] text-ink-muted">to {r.bars_as_of}</span>}
            </div>
            <PriceChart t={t} exit={r.exit_level} color={trendCol === GREY ? '#cbd5e1' : trendCol} />
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center gap-3 rounded-xl border border-hairline bg-page/40 p-3">
              <LeanRing leans={r.leans} action={r.action} />
              <div className="min-w-0 flex-1 space-y-1.5 text-[11.5px]">
                {(['sell', 'hold', 'buy'] as const).map((k) => {
                  const n = r.leans?.[k] ?? 0
                  const total = (r.leans?.sell ?? 0) + (r.leans?.hold ?? 0) + (r.leans?.buy ?? 0) || 1
                  const col = k === 'sell' ? RED : k === 'hold' ? '#2ec5d3' : GREEN
                  return (
                    <div key={k} className="flex items-center gap-2">
                      <span className="w-[5.5rem] shrink-0 whitespace-nowrap text-ink-2">Points to {k === 'sell' ? 'Sell' : k === 'hold' ? 'Hold' : 'Buy'}</span>
                      <div className="h-1.5 flex-1 rounded-full bg-surface">
                        <span className="home-grow block h-full rounded-full" style={{ width: `${(n / total) * 100}%`, background: col }} />
                      </div>
                      <span className="w-4 text-right font-bold tabular-nums text-ink">{n}</span>
                    </div>
                  )
                })}
                <p className="text-[10px] text-ink-muted">The action comes from the tested rule; this is how the rest of the evidence leans.</p>
              </div>
            </div>
            <TrendTile t={t} measured={r.kind === 'spec'} />
          </div>
        </div>
      )}

      {!slim && f && (
        <div className="grid gap-3 px-4 pb-3 @lg:grid-cols-2 @5xl:grid-cols-4">
          <BusinessTile f={f} />
          <ValueTile f={f} price={r.price ?? t?.close} />
          <FlowTile f={f.flow} note={flowNote} />
          <InsightTile sources={f.sources} />
          <div className="@lg:col-span-2 @5xl:col-span-4">
            <SetupTile f={f} action={r.action} />
          </div>
        </div>
      )}

      {!f && r.action !== 'NO_DATA' && <p className="px-4 pb-3 text-[12px] text-ink-muted">Re-read to load the full breakdown.</p>}

      {!slim && r.rule && (
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-4 py-2.5">
          <button
            type="button"
            onClick={() => setWhy((w) => !w)}
            aria-expanded={why}
            className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-3 py-1 text-[12px] font-semibold text-brand hover:bg-brand/20"
          >
            <span className={`transition-transform ${why ? 'rotate-90' : ''}`}>▸</span> Why This Rule
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <span className="text-ink-muted">Treat as</span>
            <span
              title={manual ? 'You picked this type. Automatic hands it back to the rule.' : `The rule picked this type:\n${(r.kind_why ?? []).join('\n')}`}
              className={`rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wider ${manual ? 'bg-warn/15 text-warn' : 'bg-page text-ink-muted'}`}
            >
              {manual ? 'Manual' : 'Auto'}
            </span>
            {(['long', 'spec'] as const).map((k) => (
              <button
                key={k}
                type="button"
                disabled={busy || r.kind === k}
                onClick={() => pick(k)}
                className={`rounded-full border px-2.5 py-0.5 transition-colors ${r.kind === k ? 'border-brand/50 bg-brand/15 font-semibold text-brand' : 'border-edge text-ink-2 hover:border-brand/40 hover:text-ink'}`}
              >
                {k === 'long' ? 'Long-Term' : 'Speculative'}
              </button>
            ))}
            {manual && <button type="button" disabled={busy} onClick={() => pick(null)} className="text-ink-muted hover:text-ink hover:underline">Automatic</button>}
          </div>
          <Collapse open={why} className="basis-full">
            <div className="mt-1 grid gap-2 @2xl:grid-cols-2">
              <div className="rounded-lg bg-page/60 p-3 text-[12px] leading-relaxed text-ink-2">
                <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wider text-brand">The Rule · {r.kind === 'long' ? 'Long-Term' : 'Speculative'}</div>
                {r.rule.rule}
              </div>
              <div className="rounded-lg bg-page/60 p-3 text-[12px] leading-relaxed text-ink-2">
                <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wider text-brand">How It Tested</div>
                {r.rule.text}
                {r.kind === 'long' && rules.after_break && <p className="mt-1">{rules.after_break.text}</p>}
              </div>
            </div>
          </Collapse>
        </div>
      )}
    </li>
  )
}
