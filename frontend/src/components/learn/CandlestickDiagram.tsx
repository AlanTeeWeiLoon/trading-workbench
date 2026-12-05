// Schematic (not live data) renderer for a candlestick pattern. Generalises the
// hand-drawn ForceStrikeDiagram into a data-driven component: it takes a
// CandleDiagramSpec (a few context candles + the labelled formation + guide
// lines + callouts) and draws it as SVG.
//
// Callouts are NUMBERED off to the side of the candle they point at — a small
// dot marks the exact spot, a thin leader line runs out to the numbered badge in
// the clear gap between candles, and the same numbers are captioned beneath. So
// the badge never sits on top of (and hides) the candle it is describing.
import type { CandleBar, CandleDiagramSpec, CandleGuide } from '../../types'

const GREEN = '#0ca30c'
const RED = '#d03b3b'
const AMBER = '#fab219'
const BLUE = '#3987e5'
const MUTED = '#898781'
const HAIR = '#2c2c2a'
const SUB = '#b8b7ad'
const INK = '#161615'

// role → coloured outline on the candle body
const ROLE_OUTLINE: Record<string, string> = { signal: AMBER, setup: BLUE, confirm: GREEN }
const TEAL = '#46b3a3'
const GUIDE_COLOR: Record<CandleGuide['kind'], string> = {
  support: GREEN,
  resistance: RED,
  neckline: BLUE,
  mid: MUTED,
  ema: TEAL,
}

// Bigger canvas than before so the candles + callouts read large and crisp.
const W = 560
const H = 320
const PAD_T = 30
const PAD_B = 40
const PAD_L = 18
const PAD_R = 116 // room for the guide labels on the right (full mode only)

const MK_R = 10 // numbered badge radius
const MK_OFF = 34 // how far the badge sits from the point it marks

function Candle({ b, x, w, yOf }: { b: CandleBar; x: number; w: number; yOf: (p: number) => number }) {
  const up = b.c >= b.o
  const fill = b.role === 'context' ? MUTED : up ? GREEN : RED
  const outline = b.role ? ROLE_OUTLINE[b.role] : undefined
  const faded = b.role === 'context'
  const bodyTop = yOf(Math.max(b.o, b.c))
  const bodyBot = yOf(Math.min(b.o, b.c))
  // Keep a generous floor so a small (pin-bar / doji) body still shows its fill
  // inside the outline instead of being swallowed by it.
  const bodyH = Math.max(9, bodyBot - bodyTop)
  return (
    <g opacity={faded ? 0.5 : 1}>
      <line x1={x} x2={x} y1={yOf(b.h)} y2={yOf(b.l)} stroke={fill} strokeWidth={2.5} strokeLinecap="round" />
      <rect
        x={x - w / 2}
        y={bodyTop}
        width={w}
        height={bodyH}
        fill={fill}
        stroke={outline ?? fill}
        strokeWidth={outline ? 2 : 0}
        rx={2}
      />
    </g>
  )
}

export function CandlestickDiagram({
  spec,
  ariaLabel,
  compact = false,
}: {
  spec: CandleDiagramSpec
  ariaLabel?: string
  /** Grid-card mode: no right-hand gutter for guide labels, so the candles fill
   *  the width and read crisp at small sizes. Guide LINES still draw. */
  compact?: boolean
}) {
  const n = spec.candles.length
  if (n === 0) return null

  // price → y, auto-fit to the candles and any guide lines with a little headroom
  const prices = spec.candles.flatMap((b) => [b.h, b.l]).concat(spec.guides.map((g) => g.price))
  const pmin = Math.min(...prices)
  const pmax = Math.max(...prices)
  const pad = (pmax - pmin) * 0.14 || 1
  const lo = pmin - pad
  const hi = pmax + pad
  const plotT = PAD_T
  const plotB = H - PAD_B
  const yOf = (p: number) => plotB - ((p - lo) / (hi - lo)) * (plotB - plotT)

  const plotL = PAD_L + 8
  const plotR = W - (compact ? 18 : PAD_R)
  const step = (plotR - plotL) / n
  const xOf = (i: number) => plotL + step * (i + 0.5)
  const bodyW = Math.min(38, step * 0.58)
  const midX = (plotL + plotR) / 2

  // annotation target point on a candle, by which part it points at
  const target = (at: number, part?: string | null): [number, number] => {
    const b = spec.candles[at]
    const x = xOf(at)
    switch (part) {
      case 'upper':
        return [x, yOf((b.h + Math.max(b.o, b.c)) / 2)]
      case 'lower':
        return [x, yOf((b.l + Math.min(b.o, b.c)) / 2)]
      case 'top':
        return [x, yOf(Math.max(b.o, b.c))]
      case 'bottom':
        return [x, yOf(Math.min(b.o, b.c))]
      default:
        return [x, yOf((b.o + b.c) / 2)]
    }
  }

  // Badge placement: push OUT of the candle into the empty gap beside it (toward
  // the roomier side), nudged up/down by which part it points at, then clamped
  // inside the plot so it never runs off the edge.
  const badge = (at: number, part: string | null | undefined, tx: number, ty: number) => {
    const dir = xOf(at) > midX ? -1 : 1 // offset toward the side with more room
    const dy = part === 'lower' || part === 'bottom' ? 12 : part === 'upper' || part === 'top' ? -12 : 0
    const mx = Math.max(plotL + MK_R, Math.min(plotR - MK_R, tx + dir * MK_OFF))
    const my = Math.max(plotT + MK_R, Math.min(plotB - MK_R, ty + dy))
    return [mx, my] as const
  }

  return (
    <div className="space-y-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={ariaLabel}>
        {/* guide lines */}
        {spec.guides.map((g, i) => {
          const y = yOf(g.price)
          const color = GUIDE_COLOR[g.kind]
          return (
            <g key={`g${i}`}>
              <line
                x1={plotL - 6}
                x2={plotR + 6}
                y1={y}
                y2={y}
                stroke={color}
                strokeWidth={1.25}
                strokeDasharray="5 4"
                opacity={0.85}
              />
              {g.label && !compact && (
                <text x={plotR + 10} y={y + 3.5} fontSize={11.5} fontWeight={600} fill={color}>
                  {g.label}
                </text>
              )}
            </g>
          )
        })}

        {/* candles */}
        {spec.candles.map((b, i) => (
          <Candle key={i} b={b} x={xOf(i)} w={bodyW} yOf={yOf} />
        ))}

        {/* per-candle captions under the baseline. In the grid card the whole
            SVG is scaled down hard, so the caption font is bumped up there to
            stay legible (it renders small on screen even at this size). */}
        {spec.candles.map((b, i) =>
          b.label ? (
            <text
              key={`l${i}`}
              x={xOf(i)}
              y={plotB + (compact ? 24 : 18)}
              fontSize={compact ? 22 : 12.5}
              fontWeight={600}
              textAnchor="middle"
              fill={b.role === 'context' ? MUTED : SUB}
            >
              {b.label}
            </text>
          ) : null,
        )}

        {/* baseline */}
        <line x1={plotL - 6} x2={plotR + 6} y1={plotB + 5} y2={plotB + 5} stroke={HAIR} strokeWidth={1.25} />

        {/* numbered callouts — dot on the spot, leader line, badge in the gap */}
        {spec.annotations.map((a, i) => {
          const [tx, ty] = target(a.at, a.part)
          const [mx, my] = badge(a.at, a.part, tx, ty)
          return (
            <g key={`a${i}`}>
              <line x1={tx} y1={ty} x2={mx} y2={my} stroke={AMBER} strokeWidth={1.5} opacity={0.9} />
              <circle cx={tx} cy={ty} r={3} fill={AMBER} />
              <circle cx={mx} cy={my} r={MK_R} fill={AMBER} stroke={INK} strokeWidth={0.75} />
              <text x={mx} y={my + 3.6} fontSize={11} fontWeight={700} textAnchor="middle" fill={INK}>
                {i + 1}
              </text>
            </g>
          )
        })}
      </svg>

      {/* annotation captions */}
      {spec.annotations.length > 0 && (
        <ul className="space-y-1.5">
          {spec.annotations.map((a, i) => (
            <li key={i} className="flex items-start gap-2 text-[12.5px] leading-snug text-ink-2">
              <span
                className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold text-black"
                style={{ backgroundColor: AMBER }}
              >
                {i + 1}
              </span>
              {a.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
