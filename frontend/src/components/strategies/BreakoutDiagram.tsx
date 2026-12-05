// Schematic (not live data) of the Breakout From Base (BFB) setup, drawn to
// read like a real chart and to place every strategy level exactly where the
// detector puts it (see bfb_service.py):
//   (1) a PRIOR UPTREND (20 EMA > 40 EMA) rises into the base;
//   (2) a flat-top RESISTANCE tested ≥ 3 times on same / higher lows — a long,
//       tight consolidation of many small candles that hugs the level;
//   (3) the 20 EMA rises right under price into the break (breakout must be
//       NEAR it, not overextended);
//   (4) a BREAKOUT CANDLE whose body opens AND closes above resistance;
//       ENTRY = buy-stop just above its high, STOP = 1.5 ATR below resistance,
//       TARGET = 2R.

const BLUE = '#3987e5'
const RED = '#d03b3b'
const AMBER = '#fab219'
const GREEN = '#0ca30c'
const PINK = '#e0679b'
const MUTED = '#898781'

type Kind = 'trend' | 'base' | 'breakout' | 'after'
interface Bar {
  x: number
  o: number
  h: number
  l: number
  c: number
  kind: Kind
}

const PMIN = 50
const PMAX = 116
const YTOP = 46
const YBOT = 262
const yOf = (p: number) => YBOT - ((p - PMIN) / (PMAX - PMIN)) * (YBOT - YTOP)

const RES = 100 // flat-top resistance
const BASE_LOW = 90 // lowest low inside the (tight) base
const STOP = 86 // resistance − 1.5 ATR (sits just under the base)
const ENTRY = 108 // buy-stop just above the breakout high
// (2R target sits off the top of this focused scale — drawn as a callout arrow.)

const BARS: Bar[] = [
  // (1) prior uptrend — small, faded, rising into the base
  { x: 60, o: 55, h: 63, l: 54, c: 62, kind: 'trend' },
  { x: 84, o: 62, h: 71, l: 61, c: 70, kind: 'trend' },
  { x: 108, o: 70, h: 79, l: 69, c: 78, kind: 'trend' },
  { x: 132, o: 78, h: 89, l: 77, c: 88, kind: 'trend' },
  // (2) the base — many small candles, flat top at resistance, higher lows
  { x: 160, o: 90, h: 99, l: 89, c: 96, kind: 'base' }, // touch 1  (low 89)
  { x: 181, o: 96, h: 98, l: 91, c: 93, kind: 'base' },
  { x: 202, o: 93, h: 100, l: 92, c: 98, kind: 'base' }, // touch 2  (higher low 92)
  { x: 223, o: 98, h: 99, l: 93, c: 95, kind: 'base' },
  { x: 244, o: 95, h: 99, l: 93, c: 97, kind: 'base' },
  { x: 265, o: 97, h: 100, l: 94, c: 99, kind: 'base' }, // touch 3  (higher low 94)
  { x: 286, o: 99, h: 99, l: 95, c: 96, kind: 'base' },
  { x: 307, o: 96, h: 99, l: 95, c: 98, kind: 'base' },
  { x: 328, o: 98, h: 100, l: 96, c: 99, kind: 'base' }, // tight coil at the level
  // (3) breakout candle — body opens AND closes above resistance
  { x: 356, o: 101, h: 107, l: 100, c: 106, kind: 'breakout' },
  // continuation
  { x: 380, o: 106, h: 111, l: 105, c: 110, kind: 'after' },
  { x: 404, o: 110, h: 114, l: 108, c: 112, kind: 'after' },
]

const BODY_W = 9

function Candle({ b }: { b: Bar }) {
  const up = b.c >= b.o
  const fill = b.kind === 'breakout' ? GREEN : up ? GREEN : RED
  const bodyTop = yOf(Math.max(b.o, b.c))
  const bodyBot = yOf(Math.min(b.o, b.c))
  const bodyH = Math.max(2, bodyBot - bodyTop)
  const isBreak = b.kind === 'breakout'
  const op = b.kind === 'trend' ? 0.5 : b.kind === 'after' ? 0.5 : 0.95
  return (
    <g opacity={op}>
      <line x1={b.x} x2={b.x} y1={yOf(b.h)} y2={yOf(b.l)} stroke={fill} strokeWidth={1.2} />
      <rect
        x={b.x - BODY_W / 2}
        y={bodyTop}
        width={BODY_W}
        height={bodyH}
        fill={fill}
        stroke={isBreak ? GREEN : fill}
        strokeWidth={isBreak ? 2.5 : 0}
        rx={1}
      />
    </g>
  )
}

export function BreakoutDiagram() {
  const boxL = 160 - BODY_W / 2 - 6
  const boxR = 328 + BODY_W / 2 + 6

  const level = (p: number, color: string, label: string, dashed = true) => (
    <g>
      <line
        x1={46}
        x2={458}
        y1={yOf(p)}
        y2={yOf(p)}
        stroke={color}
        strokeWidth={p === RES ? 1.75 : 1}
        strokeDasharray={dashed ? '5 4' : undefined}
        opacity={0.9}
      />
      <text x={462} y={yOf(p) + 3.5} fontSize={10} fontWeight={600} fill={color}>
        {label}
      </text>
    </g>
  )

  // 20 EMA — rises right under price into the breakout (the "near 20 EMA" rule)
  const emaPts: [number, number][] = [
    [52, 66], [108, 76], [150, 84], [190, 90], [230, 93], [270, 95], [310, 97], [356, 98], [410, 99.5],
  ]
  const emaPath = emaPts.map(([x, p], k) => `${k === 0 ? 'M' : 'L'} ${x} ${yOf(p)}`).join(' ')

  // circled stage number
  const stage = (x: number, y: number, n: string) => (
    <g>
      <circle cx={x} cy={y} r={8} fill="#0d0d0d" stroke={MUTED} strokeWidth={1} />
      <text x={x} y={y + 3.5} fontSize={10} fontWeight={700} textAnchor="middle" fill="#d7d5cf">
        {n}
      </text>
    </g>
  )

  return (
    <svg viewBox="0 0 560 320" className="w-full" role="img" aria-label="Breakout From Base formation diagram">
      {/* base box: the tight consolidation under resistance */}
      <rect
        x={boxL}
        y={yOf(RES)}
        width={boxR - boxL}
        height={yOf(BASE_LOW) - yOf(RES)}
        fill={BLUE}
        opacity={0.09}
        stroke={BLUE}
        strokeOpacity={0.45}
        strokeDasharray="3 3"
        rx={3}
      />

      {/* prior-uptrend arrow sweeping up into the base */}
      <g opacity={0.9}>
        <line x1={42} y1={yOf(55)} x2={126} y2={yOf(86)} stroke={PINK} strokeWidth={3} strokeLinecap="round" />
        <path d={`M ${126} ${yOf(86)} l -11 -1 l 4 10 z`} fill={PINK} />
        <text x={42} y={yOf(63)} fontSize={10} fontWeight={600} fill={PINK} transform={`rotate(-24 42 ${yOf(63)})`}>
          Prior uptrend
        </text>
      </g>

      {/* the 20 EMA */}
      <path d={emaPath} fill="none" stroke={AMBER} strokeWidth={2} opacity={0.9} />
      <text x={300} y={yOf(94) + 14} fontSize={10} fontWeight={600} fill={AMBER}>
        20 EMA
      </text>

      {/* levels */}
      {level(RES, BLUE, 'Resistance', false)}
      {level(ENTRY, BLUE, 'Entry · buy-stop')}
      {level(STOP, RED, 'Stop · 1.5 ATR')}

      {/* resistance touch markers */}
      {[160, 202, 265].map((x, k) => (
        <g key={x}>
          <circle cx={x} cy={yOf(RES)} r={3.2} fill={BLUE} stroke="#0d0d0d" strokeWidth={1} />
          <text x={x} y={yOf(RES) - 6} fontSize={9} fontWeight={700} textAnchor="middle" fill={BLUE}>
            {k + 1}
          </text>
        </g>
      ))}

      {/* candles */}
      {BARS.map((b) => (
        <Candle key={b.x} b={b} />
      ))}

      {/* breakout up-arrow */}
      <g opacity={0.95}>
        <line x1={356} y1={yOf(RES) + 3} x2={356} y2={yOf(112)} stroke={GREEN} strokeWidth={2.5} />
        <path d={`M 356 ${yOf(114)} l -6 9 l 12 0 z`} fill={GREEN} />
      </g>
      <text x={356} y={yOf(114) - 5} fontSize={10.5} fontWeight={700} textAnchor="middle" fill={GREEN}>
        Breakout ▲
      </text>

      {/* 1.5-ATR bracket: resistance → stop (the risk beneath the base) */}
      <g stroke={RED} strokeWidth={1} opacity={0.8}>
        <line x1={430} y1={yOf(RES)} x2={430} y2={yOf(STOP)} />
        <line x1={426} y1={yOf(RES)} x2={434} y2={yOf(RES)} />
        <line x1={426} y1={yOf(STOP)} x2={434} y2={yOf(STOP)} />
      </g>
      <text x={410} y={(yOf(RES) + yOf(STOP)) / 2 + 3} fontSize={9} fontWeight={600} textAnchor="end" fill={RED}>
        1.5 ATR
      </text>

      {/* base-period bracket under the base */}
      <g stroke={MUTED} strokeWidth={1} opacity={0.85}>
        <line x1={boxL} y1={yOf(BASE_LOW) + 10} x2={boxR} y2={yOf(BASE_LOW) + 10} />
        <line x1={boxL} y1={yOf(BASE_LOW) + 6} x2={boxL} y2={yOf(BASE_LOW) + 14} />
        <line x1={boxR} y1={yOf(BASE_LOW) + 6} x2={boxR} y2={yOf(BASE_LOW) + 14} />
      </g>

      {/* stage badges + captions along the bottom */}
      {stage(96, YBOT + 22, '1')}
      <text x={96} y={YBOT + 40} fontSize={9.5} fontWeight={600} textAnchor="middle" fill={MUTED}>
        Uptrend
      </text>
      {stage((boxL + boxR) / 2, YBOT + 22, '2')}
      <text x={(boxL + boxR) / 2} y={YBOT + 40} fontSize={9.5} fontWeight={600} textAnchor="middle" fill={MUTED}>
        The base — flat-top, ≥ 3 touches, higher lows
      </text>
      {stage(392, YBOT + 22, '3')}
      <text x={392} y={YBOT + 40} fontSize={9.5} fontWeight={600} textAnchor="middle" fill={MUTED}>
        Breakout &amp; entry
      </text>

      {/* 2R target — off the top of this focused scale */}
      <g stroke={GREEN} strokeWidth={1.5}>
        <line x1={512} x2={512} y1={yOf(ENTRY)} y2={54} />
        <path d="M 512 50 l -4 8 l 8 0 z" fill={GREEN} stroke="none" />
      </g>
      <text x={476} y={44} fontSize={10.5} fontWeight={600} fill={GREEN}>
        ▲ 2R target
      </text>
      {/* 1R bracket entry → stop */}
      <line x1={512} x2={512} y1={yOf(ENTRY)} y2={yOf(STOP)} stroke={RED} strokeWidth={1} />
      <text x={516} y={(yOf(ENTRY) + yOf(STOP)) / 2 + 3} fontSize={9} fill={RED}>
        1R
      </text>

      {/* remark */}
      <g fontSize={10.5}>
        <text x={48} y={312} fill={MUTED}>
          Breakout candle body <tspan fill="#fff">opens &amp; closes above resistance</tspan> while still near the 20 EMA — buy-stop just above its high.
        </text>
      </g>
    </svg>
  )
}
