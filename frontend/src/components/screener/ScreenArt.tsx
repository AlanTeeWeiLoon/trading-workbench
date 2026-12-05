/* Small drawn illustrations for the Quick Screen cards — one per screen idea
 * (a rising line, a volume spike, a stacked trend, a castle for quality…).
 * Plain SVG in the card's category colour on a soft tinted backdrop. */

const W = 220
const H = 92

const path = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('')
const wave = (n: number, f: (i: number) => number, x0 = 14, x1 = 206) =>
  Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), f(i)] as [number, number])

function Base({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={`g-${color.slice(1)}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.32" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[30, 52, 74].map((y) => (
        <line key={y} x1={0} x2={W} y1={y} y2={y} stroke="currentColor" strokeOpacity={0.07} />
      ))}
      {children}
    </svg>
  )
}

/** A filled line chart: the line in the colour, a gradient under it. */
function Area({ pts, color, width = 2.2 }: { pts: [number, number][]; color: string; width?: number }) {
  const d = path(pts)
  return (
    <>
      <path d={`${d}L${pts[pts.length - 1][0]} ${H}L${pts[0][0]} ${H}Z`} fill={`url(#g-${color.slice(1)})`} />
      <path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </>
  )
}
const Dot = ({ x, y, color }: { x: number; y: number; color: string }) => (
  <circle cx={x} cy={y} r={4.2} fill={color} stroke="#1a1a19" strokeWidth={2} />
)

export function ScreenArt({ art, color }: { art: string; color: string }) {
  const up = '#22c55e'
  const down = '#ef6b6b'
  switch (art) {
    case 'up': {
      const p = wave(12, (i) => 74 - i * 4.6 + (i % 3 === 1 ? 5 : 0))
      return (
        <Base color={color}>
          <Area pts={p} color={color} />
          <Dot x={p[11][0]} y={p[11][1]} color={color} />
        </Base>
      )
    }
    case 'down': {
      const p = wave(12, (i) => 22 + i * 4.6 - (i % 3 === 1 ? 5 : 0))
      return (
        <Base color={color}>
          <Area pts={p} color={color} />
          <Dot x={p[11][0]} y={p[11][1]} color={color} />
        </Base>
      )
    }
    case 'volume':
      return (
        <Base color={color}>
          {Array.from({ length: 15 }, (_, i) => {
            const h = i === 11 ? 68 : 12 + ((i * 29) % 17)
            return <rect key={i} x={14 + i * 13} y={H - 6 - h} width={8} height={h} rx={2} fill={color} opacity={i === 11 ? 1 : 0.35} />
          })}
          <line x1={0} x2={W} y1={H - 30} y2={H - 30} stroke={color} strokeDasharray="4 4" opacity={0.7} />
        </Base>
      )
    case 'high': {
      const p = wave(12, (i) => 70 - i * 4 + 6 * Math.sin(i))
      return (
        <Base color={color}>
          <line x1={0} x2={W} y1={22} y2={22} stroke={color} strokeDasharray="5 4" opacity={0.8} />
          <Area pts={p} color={color} />
          <Dot x={p[11][0]} y={p[11][1]} color={color} />
        </Base>
      )
    }
    case 'rocket': {
      return (
        <Base color={color}>
          {Array.from({ length: 7 }, (_, i) => (
            <rect key={i} x={20 + i * 22} y={H - 10 - (8 + i * i * 1.5)} width={14} height={8 + i * i * 1.5} rx={2} fill={color} opacity={0.25 + i * 0.1} />
          ))}
          <g transform="translate(176 14) rotate(35)">
            <path d="M0 0c7 6 9 16 6 30H-6C-9 16-7 6 0 0z" fill={color} />
            <circle cx={0} cy={13} r={3} fill="#1a1a19" />
            <path d="M-6 26l-6 8h6M6 26l6 8H6" fill={color} />
            <path d="M-3 32l3 10 3-10" fill="#fab219" />
          </g>
        </Base>
      )
    }
    case 'align':
      return (
        <Base color={color}>
          <path d={path(wave(10, (i) => 70 - i * 5.2))} fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
          <path d={path(wave(10, (i) => 78 - i * 4.4))} fill="none" stroke={color} strokeWidth={2} opacity={0.6} strokeLinecap="round" />
          <path d={path(wave(10, (i) => 84 - i * 3.4))} fill="none" stroke={color} strokeWidth={1.8} opacity={0.35} strokeLinecap="round" />
        </Base>
      )
    case 'cross': {
      const a = wave(10, (i) => 60 - i * 3.6)
      const b = wave(10, (i) => 40 + Math.sin(i / 3) * 3)
      return (
        <Base color={color}>
          <path d={path(b)} fill="none" stroke="currentColor" strokeOpacity={0.45} strokeWidth={2} strokeDasharray="5 4" />
          <path d={path(a)} fill="none" stroke={color} strokeWidth={2.4} />
          <Dot x={98} y={44} color={color} />
        </Base>
      )
    }
    case 'macd':
      return (
        <Base color={color}>
          <line x1={0} x2={W} y1={56} y2={56} stroke="currentColor" strokeOpacity={0.2} />
          {Array.from({ length: 15 }, (_, i) => {
            const v = Math.sin((i - 7) / 3) * 18
            return <rect key={i} x={14 + i * 13} y={v < 0 ? 56 + v : 56} width={8} height={Math.abs(v)} rx={1.5} fill={v < 0 ? down : up} opacity={0.6} />
          })}
          <path d={path(wave(15, (i) => 56 - Math.sin((i - 7) / 3) * 26))} fill="none" stroke={color} strokeWidth={2.2} />
        </Base>
      )
    case 'boll': {
      const mid = (i: number) => 60 - i * 2.2
      const w = (i: number) => (i < 8 ? 10 : 10 + (i - 8) * 4)
      return (
        <Base color={color}>
          <path d={path(wave(14, (i) => mid(i) - w(i)))} fill="none" stroke={color} strokeWidth={1.6} opacity={0.6} />
          <path d={path(wave(14, (i) => mid(i) + w(i)))} fill="none" stroke={color} strokeWidth={1.6} opacity={0.6} />
          <path d={path(wave(14, (i) => (i < 9 ? mid(i) + Math.sin(i) * 4 : mid(i) - w(i) - 4)))} fill="none" stroke={color} strokeWidth={2.4} />
        </Base>
      )
    }
    case 'diverge':
      return (
        <Base color={color}>
          <path d="M14 30 L60 56 L90 40 L140 66 L170 50" fill="none" stroke="currentColor" strokeOpacity={0.5} strokeWidth={2} />
          <path d="M60 56 L140 66" stroke={down} strokeWidth={1.6} strokeDasharray="4 3" />
          <path d="M14 70 L60 84 L90 76 L140 74 L200 62" fill="none" stroke={color} strokeWidth={2.2} />
          <path d="M60 84 L140 74" stroke={up} strokeWidth={1.6} strokeDasharray="4 3" />
        </Base>
      )
    case 'pullback': {
      const p = wave(13, (i) => (i < 7 ? 72 - i * 7 : i < 10 ? 30 + (i - 6) * 6 : 48 - (i - 9) * 8))
      return (
        <Base color={color}>
          <path d={path(wave(13, (i) => 76 - i * 3.6))} fill="none" stroke="currentColor" strokeOpacity={0.4} strokeWidth={2} strokeDasharray="5 4" />
          <Area pts={p} color={color} />
          <Dot x={p[9][0]} y={p[9][1]} color={color} />
        </Base>
      )
    }
    case 'oversold':
    case 'overbought': {
      const lowZone = art === 'oversold'
      const p = wave(14, (i) => 46 + (lowZone ? 1 : -1) * (Math.sin(i / 2.2) * 14 + (i > 8 ? (i - 8) * 4 : 0)))
      return (
        <Base color={color}>
          <rect x={0} y={lowZone ? 66 : 0} width={W} height={26} fill={color} opacity={0.1} />
          <line x1={0} x2={W} y1={lowZone ? 66 : 26} y2={lowZone ? 66 : 26} stroke={color} strokeDasharray="4 4" opacity={0.7} />
          <path d={path(p)} fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
        </Base>
      )
    }
    case 'fallen': {
      const p = wave(12, (i) => (i < 4 ? 20 + i * 2 : i < 8 ? 26 + (i - 3) * 11 : 70 - (i - 7) * 1.5))
      return (
        <Base color={color}>
          <line x1={0} x2={W} y1={20} y2={20} stroke="currentColor" strokeOpacity={0.35} strokeDasharray="4 4" />
          <Area pts={p} color={color} />
          <path d="M120 30v26" stroke={color} strokeWidth={1.6} strokeDasharray="3 3" />
          <text x={128} y={44} fontSize={11} fontWeight={700} fill={color}>−30%</text>
        </Base>
      )
    }
    case 'castle':
      return (
        <Base color={color}>
          <path
            d="M70 80V44h10v-8h8v8h10v-8h8v8h10v-8h8v8h10v36z M95 80V64a7 7 0 0 1 14 0v16"
            fill={color}
            fillOpacity={0.25}
            stroke={color}
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {[0, 1, 2, 3].map((i) => (
            <rect key={i} x={160 + i * 11} y={70 - i * 12} width={7} height={12 + i * 12} rx={1.5} fill={color} opacity={0.4 + i * 0.15} />
          ))}
        </Base>
      )
    case 'tag':
      return (
        <Base color={color}>
          <line x1={0} x2={W} y1={26} y2={26} stroke={color} strokeDasharray="6 4" opacity={0.8} />
          <text x={8} y={20} fontSize={10} fontWeight={700} fill={color}>fair value</text>
          <path d="M80 44h44l16 16-16 16H80z" fill={color} fillOpacity={0.25} stroke={color} strokeWidth={2} strokeLinejoin="round" />
          <circle cx={128} cy={60} r={3.5} fill={color} />
          <text x={88} y={64} fontSize={12} fontWeight={800} fill={color}>P/E</text>
        </Base>
      )
    case 'coins':
      return (
        <Base color={color}>
          {[0, 1, 2, 3, 4].map((i) => (
            <ellipse key={i} cx={96} cy={78 - i * 9} rx={26} ry={7} fill={color} fillOpacity={0.25 + i * 0.1} stroke={color} strokeWidth={1.6} />
          ))}
          {[0, 1, 2].map((i) => (
            <ellipse key={i} cx={140} cy={78 - i * 9} rx={20} ry={6} fill={color} fillOpacity={0.2 + i * 0.1} stroke={color} strokeWidth={1.4} />
          ))}
        </Base>
      )
    case 'shield':
      return (
        <Base color={color}>
          <path d="M110 12l32 12v20c0 20-14 32-32 38-18-6-32-18-32-38V24z" fill={color} fillOpacity={0.22} stroke={color} strokeWidth={2.2} strokeLinejoin="round" />
          <path d="M97 46l9 9 17-18" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
        </Base>
      )
    case 'growth':
      return (
        <Base color={color}>
          {Array.from({ length: 6 }, (_, i) => (
            <rect key={i} x={30 + i * 26} y={H - 10 - (10 + i * 11)} width={16} height={10 + i * 11} rx={2.5} fill={color} opacity={0.3 + i * 0.12} />
          ))}
          <path d={path(wave(6, (i) => H - 26 - i * 11, 38, 168))} fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
        </Base>
      )
    case 'seed':
      return (
        <Base color={color}>
          <path d="M110 84V46" stroke={color} strokeWidth={2.6} strokeLinecap="round" />
          <path d="M110 58c-16 0-26-10-28-24 16 0 26 8 28 24zM110 48c4-16 16-24 30-24-2 16-14 24-30 24z" fill={color} fillOpacity={0.35} stroke={color} strokeWidth={2} />
          <path d="M70 84h80" stroke="currentColor" strokeOpacity={0.3} strokeWidth={2} />
        </Base>
      )
    default:
      return (
        <Base color={color}>
          <Area pts={wave(10, (i) => 60 - Math.sin(i) * 10 - i * 2)} color={color} />
        </Base>
      )
  }
}
