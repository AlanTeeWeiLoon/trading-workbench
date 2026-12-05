import { useXAxisDomain, useXAxisScale, useYAxisScale } from 'recharts'

/** A detected chart pattern (services/chart_patterns.py) drawn on the price
 *  chart: the shape through its swing points, its breakout level, the
 *  measured move (the pattern's height, and the same height projected from the
 *  breakout) and the target zone it implies, plus the stop. */
export type PatternOverlay = {
  pattern: string
  direction: 'bullish' | 'bearish'
  breakout: number
  target: number
  stop: number
  breakoutDate: string | null
  points: { d: string; p: number; label: string }[]
  lines: { kind: 'level' | 'trend'; p0: number; p1: number; d0: string; d1: string }[]
}

const UP = '#22c55e'
const DOWN = '#ef4444'
const SHAPE = '#60a5fa'
const LEVEL = '#e5e7eb'
const SURFACE = '#1a1a19'
const STOP = '#f97316'
const MOVE = '#fbbf24'

/** What the breakout level is called on each pattern. */
export function levelName(pattern: string, direction: 'bullish' | 'bearish'): string {
  if (pattern.startsWith('double')) return 'Neckline'
  if (pattern.endsWith('triangle')) return direction === 'bullish' ? 'Resistance' : 'Support'
  return 'Flag Edge'
}

/** The price the pattern's height is measured FROM (the far side of the
 *  pattern), with the date it sits on and the price it's measured TO. */
export function heightLeg(o: PatternOverlay): { d: string; from: number; to: number } | null {
  const bull = o.direction === 'bullish'
  if (o.pattern.startsWith('double')) {
    const ends = o.points.filter((p) => p.label !== 'Neckline')
    if (!ends.length) return null
    const ext = ends.reduce((m, p) => ((bull ? p.p < m.p : p.p > m.p) ? p : m), ends[0])
    return { d: ext.d, from: ext.p, to: o.breakout }
  }
  if (o.pattern.endsWith('triangle')) {
    const s = o.points.find((p) => p.label === 'Higher low' || p.label === 'Lower high')
    return s ? { d: s.d, from: s.p, to: o.breakout } : null
  }
  const a = o.points.find((p) => p.label === 'Pole start')
  const b = o.points.find((p) => p.label.startsWith('Pole ') && p.label !== 'Pole start')
  return a && b ? { d: a.d, from: a.p, to: b.p } : null
}

const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })

/** Raw SVG off the chart's own scales (like CandleLayer), so it tracks zoom and
 *  pan exactly. `dates` is the WHOLE series (the reserved future bars too): a
 *  bar scrolled out of the window is placed by its index, so lines run off the
 *  edge (clipped) instead of vanishing. */
export function PatternLayer({
  o,
  dates,
  lastReal,
  clipId,
}: {
  o: PatternOverlay
  dates: string[]
  lastReal: number
  clipId: string
}) {
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()
  const xDomain = useXAxisDomain()
  if (!xScale || !yScale || !Array.isArray(xDomain) || xDomain.length < 2 || dates.length === 0) return null
  const idx = new Map(dates.map((d, i) => [d, i]))
  const x0 = xScale(xDomain[0], { position: 'middle' })
  const x1 = xScale(xDomain[1], { position: 'middle' })
  const i0 = idx.get(String(xDomain[0]))
  if (typeof x0 !== 'number' || typeof x1 !== 'number' || i0 == null) return null
  const step = x1 - x0
  const xi = (i: number) => x0 + (i - i0) * step
  const xd = (d: string) => {
    const i = idx.get(d.slice(0, 10)) ?? idx.get(d)
    return i == null ? null : xi(i)
  }
  const y = (p: number) => {
    const v = yScale(p)
    return typeof v === 'number' && Number.isFinite(v) ? v : null
  }
  const bull = o.direction === 'bullish'
  const col = bull ? UP : DOWN
  const sorted = [...o.points].sort((a, b) => (a.d < b.d ? -1 : 1))
  const startD = sorted[0]?.d
  const xs = startD ? xd(startD) : null
  // The target zone runs from the breakout bar (or today, while it's still
  // forming) forward into the empty future bars: a projection, not history.
  const anchorI = o.breakoutDate ? idx.get(o.breakoutDate) ?? lastReal : lastReal
  const ahead = Math.max(8, Math.min(30, dates.length - 1 - lastReal))
  const endI = Math.min(dates.length - 1, lastReal + ahead)
  const xa = xi(anchorI)
  const xe = xi(endI)
  const yb = y(o.breakout)
  const yt = y(o.target)
  const ys = y(o.stop)
  if (yb == null || yt == null || ys == null || xs == null) return null

  // the shape: the swing points in order, then on to the breakout bar
  const path: [number, number][] = []
  for (const p of sorted) {
    const px = xd(p.d)
    const py = y(p.p)
    if (px != null && py != null) path.push([px, py])
  }
  if (o.breakoutDate && path.length) path.push([xa, yb])
  const pathD = path.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('')
  const trends = o.lines.filter((l) => l.kind === 'trend' || !o.pattern.startsWith('double'))

  const leg = heightLeg(o)
  const legX = leg ? xd(leg.d) : null
  const legY0 = leg ? y(leg.from) : null
  const legY1 = leg ? y(leg.to) : null
  const pct = (o.target / o.breakout - 1) * 100
  const zoneMid = (xa + xe) / 2
  const above = (p: number) => (bull ? p >= o.breakout * 0.995 : p > o.breakout * 1.005)
  const name = levelName(o.pattern, o.direction)

  const placed: ({ x: number; w: number; bump: number } | null)[] = [null, null]
  const roomRight = xe - zoneMid > 80
  const tag = (tx: number, ty: number, text: string, fill: string, anchor: 'start' | 'middle' | 'end' = 'start', size = 10) => (
    <text x={tx} y={ty} textAnchor={anchor} fontSize={size} fontWeight={700} fill={fill} stroke={SURFACE} strokeWidth={3} paintOrder="stroke">
      {text}
    </text>
  )
  const arrow = (ax: number, ay0: number, ay1: number, c: string) => {
    const dir = ay1 < ay0 ? -1 : 1 // -1: pointing up
    return (
      <g stroke={c} strokeWidth={1.5} fill="none">
        <path d={`M${ax} ${ay0}V${ay1}`} />
        <path d={`M${ax - 4} ${ay1 - dir * 6}L${ax} ${ay1}L${ax + 4} ${ay1 - dir * 6}`} />
        <path d={`M${ax - 4} ${ay0}h8`} />
      </g>
    )
  }

  return (
    <g className="pattern-overlay" pointerEvents="none" clipPath={`url(#${clipId})`}>
      {/* target zone: breakout → target, projected forward */}
      <rect x={Math.min(xa, xe)} y={Math.min(yb, yt)} width={Math.abs(xe - xa)} height={Math.abs(yt - yb)} fill={col} fillOpacity={0.1} />
      <path d={`M${xa} ${yt}H${xe}`} stroke={col} strokeWidth={1.5} strokeDasharray="5 3" />
      {tag(xe - 4, yt + (bull ? -6 : 14), `Target ${fmt(o.target)} (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)`, col, 'end', 11)}
      {/* stop */}
      <path d={`M${xa} ${ys}H${xe}`} stroke={STOP} strokeOpacity={0.85} strokeWidth={1.2} strokeDasharray="2 3" />
      {tag(xe - 4, ys + (bull ? 13 : -6), `Stop ${fmt(o.stop)}`, STOP, 'end')}
      {/* breakout level, across the whole pattern and the projection */}
      <path d={`M${xs} ${yb}H${xe}`} stroke={LEVEL} strokeOpacity={0.75} strokeWidth={1.2} strokeDasharray="6 4" />
      {tag(xs + 2, yb + (bull ? -6 : 13), `${name} ${fmt(o.breakout)}`, LEVEL)}
      {/* triangle sides / flag channel */}
      {trends.map((l, i) => {
        const a = xd(l.d0)
        const b = xd(l.d1)
        const ya = y(l.p0)
        const yb2 = y(l.p1)
        return a != null && b != null && ya != null && yb2 != null ? (
          <path key={i} d={`M${a} ${ya}L${b} ${yb2}`} stroke={SHAPE} strokeOpacity={0.8} strokeWidth={1.4} strokeDasharray={l.kind === 'level' ? '4 3' : undefined} />
        ) : null
      })}
      {/* the pattern's shape */}
      {pathD && <path d={pathD} fill="none" stroke={SHAPE} strokeWidth={2.2} strokeLinejoin="round" strokeOpacity={0.95} />}
      {sorted.map((p) => {
        const px = xd(p.d)
        const py = y(p.p)
        if (px == null || py == null) return null
        const up = above(p.p)
        // two labels close together on the same side: step the later one out
        const text = `${p.label} ${fmt(p.p)}`
        const w = text.length * 5.6
        const prev = placed[up ? 0 : 1]
        const bump = prev && Math.abs(px - prev.x) < (w + prev.w) / 2 + 4 ? prev.bump + 12 : 0
        if (p.label !== name) placed[up ? 0 : 1] = { x: px, w, bump }
        return (
          <g key={p.d + p.label}>
            <circle cx={px} cy={py} r={4} fill={SHAPE} stroke={SURFACE} strokeWidth={1.5} />
            {/* a swing ON the breakout level is named by the level's own label */}
            {p.label !== name && tag(px, py + (up ? -9 - bump : 17 + bump), text, SHAPE, 'middle')}
          </g>
        )
      })}
      {/* breakout bar */}
      {o.breakoutDate && (
        <g>
          <circle cx={xa} cy={yb} r={5} fill="none" stroke={col} strokeWidth={2} />
          {tag(xa, yb + (bull ? 20 : -12), 'Breakout', col, 'middle')}
        </g>
      )}
      {/* measured move: the pattern's height, and the same height from the breakout */}
      {legX != null && legY0 != null && legY1 != null && (
        <g>
          {arrow(legX - 14, legY0, legY1, MOVE)}
          {tag(legX - 20, (legY0 + legY1) / 2 + 4, `Height ${Math.abs(pct).toFixed(1)}%`, MOVE, 'end')}
        </g>
      )}
      {arrow(zoneMid, yb, yt, MOVE)}
      {tag(roomRight ? zoneMid + 8 : zoneMid - 8, (yb + yt) / 2 + 4, 'Same height', MOVE, roomRight ? 'start' : 'end')}
    </g>
  )
}
