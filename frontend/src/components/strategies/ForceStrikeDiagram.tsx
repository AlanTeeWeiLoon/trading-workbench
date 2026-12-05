// Schematic (not live data) of the Bullish Force Strike formation, colour-matched
// to the annotated chart: blue mother range, red bear-trap strike, amber EXE bar,
// with the action zone and the entry / stop / 2R levels.

const BLUE = '#3987e5'
const RED = '#d03b3b'
const AMBER = '#fab219'
const GREEN = '#0ca30c'
const MUTED = '#898781'
const HAIR = '#2c2c2a'
const SURFACE = '#1a1a19' // hollow candle fill (reads as "empty" on the panel)
const LINE = '#b8b7ad' // default candle outline (neutral, not role-coloured)

type Kind = 'mother' | 'baby' | 'neutral' | 'strike' | 'exe' | 'after'
interface Bar {
  x: number
  o: number
  h: number
  l: number
  c: number
  kind: Kind
}

// price → y (higher price sits higher on screen). The scale focuses on the
// formation; the 2R target sits above it and is drawn as an off-scale callout.
const PMIN = 42
const PMAX = 120
const YTOP = 30
const YBOT = 214
const yOf = (p: number) => YBOT - ((p - PMIN) / (PMAX - PMIN)) * (YBOT - YTOP)

// One baby (inside) bar follows the mother; the next bar is neutral (does
// nothing — not every bar in the coil is a tradeable inside bar); then the
// strike, then the bullish EXE bar.
const BARS: Bar[] = [
  { x: 70, o: 95, h: 100, l: 60, c: 66, kind: 'mother' },
  { x: 125, o: 90, h: 92, l: 70, c: 76, kind: 'baby' },
  { x: 180, o: 84, h: 89, l: 79, c: 83, kind: 'neutral' },
  { x: 235, o: 78, h: 85, l: 48, c: 58, kind: 'strike' },
  { x: 290, o: 62, h: 96, l: 55, c: 90, kind: 'exe' },
  { x: 345, o: 91, h: 112, l: 88, c: 108, kind: 'after' },
]

// Solid candles: bullish green, bearish red, neutral grey; the special bars get
// a role-coloured outline (mother blue / strike red / EXE amber). The mother and
// baby bars may be EITHER colour, so a "/" slash marks them as colour-agnostic
// (see the remark under the diagram).
const OUTLINE: Partial<Record<Kind, string>> = { mother: BLUE, strike: RED, exe: AMBER }
const BODY_W = 22

function Candle({ b }: { b: Bar }) {
  const up = b.c >= b.o
  const fill = b.kind === 'neutral' ? MUTED : up ? GREEN : RED
  const outline = OUTLINE[b.kind]
  const bodyTop = yOf(Math.max(b.o, b.c))
  const bodyBot = yOf(Math.min(b.o, b.c))
  const bodyH = Math.max(3, bodyBot - bodyTop)
  const faded = b.kind === 'after' || b.kind === 'neutral'
  const slash = b.kind === 'mother' || b.kind === 'baby'
  return (
    <g opacity={faded ? 0.5 : 1}>
      <line x1={b.x} x2={b.x} y1={yOf(b.h)} y2={yOf(b.l)} stroke={fill} strokeWidth={1.5} />
      <rect
        x={b.x - BODY_W / 2}
        y={bodyTop}
        width={BODY_W}
        height={bodyH}
        fill={fill}
        stroke={outline ?? fill}
        strokeWidth={outline ? 2 : 0}
        rx={1.5}
      />
      {slash && (
        <line
          x1={b.x - BODY_W / 2 + 3}
          x2={b.x + BODY_W / 2 - 3}
          y1={bodyBot - 3}
          y2={bodyTop + 3}
          stroke="#fff"
          strokeWidth={2}
          strokeLinecap="round"
          opacity={0.9}
        />
      )}
    </g>
  )
}

export function ForceStrikeDiagram() {
  const motherHi = 100
  const motherLo = 60
  const strikeLo = 48
  const entry = 90
  const zoneL = 70 - BODY_W / 2 - 6
  const zoneR = 290 + BODY_W / 2 + 6

  const level = (p: number, color: string, label: string, dashed = true) => (
    <g>
      <line
        x1={40}
        x2={392}
        y1={yOf(p)}
        y2={yOf(p)}
        stroke={color}
        strokeWidth={1}
        strokeDasharray={dashed ? '4 4' : undefined}
        opacity={0.85}
      />
      <text x={396} y={yOf(p) + 3} fontSize={10} fontWeight={600} fill={color}>
        {label}
      </text>
    </g>
  )

  return (
    <svg viewBox="0 0 470 260" className="w-full" role="img" aria-label="Bullish Force Strike formation diagram">
      {/* action zone: strike low → mother high across the formation */}
      <rect
        x={zoneL}
        y={yOf(motherHi)}
        width={zoneR - zoneL}
        height={yOf(strikeLo) - yOf(motherHi)}
        fill={AMBER}
        opacity={0.07}
        stroke={AMBER}
        strokeOpacity={0.35}
        strokeDasharray="3 3"
        rx={4}
      />

      {/* levels */}
      {level(motherHi, BLUE, 'Mother high')}
      {level(motherLo, BLUE, 'Mother low')}
      {level(entry, BLUE, 'Entry', false)}
      {level(strikeLo, RED, 'Stop')}

      {/* risk (1R) bracket entry→stop, and the reward pointing up to the 2R
          target which is off the top of this focused scale */}
      <line x1={430} x2={430} y1={yOf(entry)} y2={yOf(strikeLo)} stroke={RED} strokeWidth={1} />
      <text x={436} y={(yOf(entry) + yOf(strikeLo)) / 2 + 3} fontSize={9} fill={RED}>
        1R
      </text>
      <g stroke={GREEN} strokeWidth={1.5}>
        <line x1={430} x2={430} y1={yOf(entry)} y2={34} />
        <path d="M 430 30 l -4 7 l 8 0 z" fill={GREEN} stroke="none" />
      </g>
      <text x={348} y={25} fontSize={10} fontWeight={600} fill={GREEN}>
        ▲ 2R target
      </text>

      {/* candles */}
      {BARS.map((b) => (
        <Candle key={b.x} b={b} />
      ))}

      {/* bar labels */}
      {(
        [
          [70, 'Mother', BLUE],
          [125, 'Baby', MUTED],
          [180, 'Neutral', MUTED],
          [235, 'Strike', RED],
          [290, 'EXE ▲', AMBER],
        ] as [number, string, string][]
      ).map(([x, label, color]) => (
        <text key={x} x={x} y={234} fontSize={9.5} fontWeight={600} textAnchor="middle" fill={color}>
          {label}
        </text>
      ))}

      {/* baseline */}
      <line x1={40} x2={392} y1={YBOT + 4} y2={YBOT + 4} stroke={HAIR} strokeWidth={1} />

      {/* remark: the "/" slash marks colour-agnostic bars */}
      <g fontSize={10}>
        <text x={44} y={250} fontWeight={700} fill="#fff">/</text>
        <text x={53} y={250} fill={MUTED}>
          on the mother &amp; baby bar = may be bullish or bearish (colour doesn't matter)
        </text>
      </g>
    </svg>
  )
}

// ---- tiny EXE-bar icons (entry triggers) -----------------------------------

/** A small single-candle glyph illustrating one EXE bar type. The PIN may be a
 *  bullish OR bearish body (only the long lower tail + top-third close matter),
 *  so it is drawn two-tone; Ice Cream / Mark Up must be bullish, so they're green. */
export function ExeBarIcon({ type }: { type: 'PIN' | 'ICE_CREAM' | 'MARK_UP' }) {
  // viewBox 0 0 40 60, price 0(top)..60(bottom) in svg units already
  const cx = 20
  let body: [number, number] // [top, bottom] y
  let wick: [number, number] // [top, bottom] y
  if (type === 'PIN') {
    wick = [8, 52]
    body = [8, 22] // small body up top, long lower tail
  } else if (type === 'ICE_CREAM') {
    wick = [8, 40]
    body = [10, 30] // body sitting in the top half
  } else {
    wick = [6, 46]
    body = [8, 42] // wide bullish body
  }
  // PIN may be either colour → hollow (outline only). Ice Cream / Mark Up must
  // be bullish → solid green.
  const either = type === 'PIN'
  return (
    <svg viewBox="0 0 40 60" className="h-10 w-7" aria-hidden>
      <line x1={cx} x2={cx} y1={wick[0]} y2={wick[1]} stroke={either ? LINE : GREEN} strokeWidth={2} />
      <rect
        x={cx - 7}
        y={body[0]}
        width={14}
        height={body[1] - body[0]}
        fill={either ? SURFACE : GREEN}
        stroke={either ? LINE : GREEN}
        strokeWidth={either ? 2 : 0}
        rx={1.5}
      />
    </svg>
  )
}
