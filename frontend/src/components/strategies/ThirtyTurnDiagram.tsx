// Schematic (not live data) of the Thirty Turn setup — Mentor's EMA30 playbook —
// placing every level where the detector puts it (thirty_turn_service.py):
//   (1) an UPTREND STACK — EMA20 over EMA50 over EMA150, all rising;
//   (2) a PULLBACK whose low tests the EMA30 (within 1%, or under it);
//   (3) the TURN-UP DAY — a green bar that closes above the prior bar's HIGH and
//       back above EMA30; ENTRY = that close;
//   (4) STOP just under the pullback low (kept 3-8% away), then breakeven at
//       +1R and a 1R trail on closes — the runner is what pays.
//
// Layout rule: nothing is written over the price action. Line names sit in a
// right-hand gutter (spread apart so they never collide, with a leader back to
// their line), and each step is a solid callout chip in clear space.

const E20 = '#8fb0cc'
const E30 = '#4f9cf0'
const E50 = '#d39a3e'
const E150 = '#c97ad8'
const RED = '#e05252'
const AMBER = '#fab219'
const GREEN = '#22c55e'
const INK = '#e8e6e1'
const MUTED = '#a3a19b'
const CHIP = '#1a1a19'

type Kind = 'trend' | 'pull' | 'prior' | 'turn' | 'after'
interface Bar {
  x: number
  o: number
  h: number
  l: number
  c: number
  kind: Kind
}

const W = 518
const H = 290
const PLOT_R = 440 // the plot ends here; the gutter (line names) is to the right
const PMIN = 72
const PMAX = 124
const YTOP = 10
const YBOT = 284
const yOf = (p: number) => YBOT - ((p - PMIN) / (PMAX - PMIN)) * (YBOT - YTOP)

const X0 = 46
const DX = 29
const BARS: Bar[] = (
  [
    // (1) the trend — higher highs above a rising stack
    [84, 89, 83, 88, 'trend'],
    [88, 94, 87, 93, 'trend'],
    [93, 99, 92, 98, 'trend'],
    [98, 105, 97, 104, 'trend'],
    [104, 110, 103, 108, 'trend'], // the high
    // (2) the pullback into EMA30
    [108, 109, 102, 103, 'pull'],
    [103, 104, 98, 99, 'pull'],
    [99, 101, 95.2, 97, 'pull'], // tests EMA30
    [97, 99, 95, 98, 'prior'], // its HIGH is the line to beat
    // (3) the Turn-Up Day — closes above the prior high, back over EMA30
    [98, 104, 97.5, 103, 'turn'],
    // the run
    [103, 108, 102, 107, 'after'],
    [107, 113, 106, 112, 'after'],
    [112, 118, 111, 116, 'after'],
  ] as [number, number, number, number, Kind][]
).map(([o, h, l, c, kind], i) => ({ x: X0 + i * DX, o, h, l, c, kind }))
const bx = (i: number) => BARS[i].x
const TEST = 7
const PRIOR = 8
const TURN = 9

// The EMAs as smooth rising curves (x → price), ending at the plot edge.
const pts = (p: [number, number][]) => p.map(([x, v]) => [x, yOf(v)] as [number, number])
const path = (p: [number, number][]) => pts(p).map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y.toFixed(1)}`).join(' ')
const EMA20: [number, number][] = [[30, 81], [130, 93], [200, 100.5], [290, 101.5], [PLOT_R, 110]]
const EMA30: [number, number][] = [[30, 78], [130, 89], [200, 94.6], [270, 96.2], [320, 97.5], [PLOT_R, 103.8]]
const EMA50: [number, number][] = [[30, 75], [130, 84], [200, 89.5], [290, 92], [PLOT_R, 97.5]]
const EMA150: [number, number][] = [[30, 74], [180, 77.5], [320, 80.5], [PLOT_R, 83.5]]

const PULL_LOW = 95
const STOP = 94.4
const ENTRY = 103
const PRIOR_HIGH = 99

/** Gutter labels: start at their line's price, then push apart so no two
 *  overlap (min 15px), keeping the stack in price order. */
type GLabel = { text: string; sub?: string; price: number; color: string; bold?: boolean }
function spread(labels: GLabel[]) {
  const sorted = [...labels].sort((a, b) => b.price - a.price).map((l) => ({ ...l, y0: yOf(l.price), y: yOf(l.price) }))
  const GAP = 15
  for (let pass = 0; pass < 20; pass++)
    for (let i = 1; i < sorted.length; i++) {
      const need = sorted[i - 1].y + GAP - sorted[i].y
      if (need > 0) {
        sorted[i - 1].y -= need / 2
        sorted[i].y += need / 2
      }
    }
  return sorted
}
const GUTTER = spread([
  { text: 'EMA20', price: 110, color: E20 },
  { text: 'EMA30', price: 103.8, color: E30, bold: true },
  { text: 'ENTRY', price: ENTRY, color: GREEN, bold: true },
  { text: 'EMA50', price: 97.5, color: E50 },
  { text: 'STOP', price: STOP, color: RED, bold: true },
  { text: 'EMA150', price: 83.5, color: E150 },
])

/** A numbered step badge on the chart; the key under it explains each one. */
function Badge({ x, y, n, color }: { x: number; y: number; n: string; color: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r={11} fill={color} stroke={CHIP} strokeWidth={2.5} />
      <text x={x} y={y + 4.5} textAnchor="middle" fontSize={13} fontWeight={800} fill={CHIP}>
        {n}
      </text>
    </g>
  )
}

const STEPS = [
  { n: '1', color: INK, title: 'Uptrend stack', sub: 'EMA20 › 50 › 150, 5–50% under the 52-week high' },
  { n: '2', color: E30, title: 'Low tests EMA30', sub: 'a pullback low within 1% of EMA30 (or a dip under)' },
  { n: '3', color: GREEN, title: 'Turn-Up Day = ENTRY', sub: 'closes over the prior high (amber dashed) — buy the close' },
  { n: '4', color: AMBER, title: 'Ride the trend', sub: 'STOP 3–8% under the low · breakeven at +1R · trail 1R on closes' },
]

export function ThirtyTurnDiagram() {
  const bw = 14
  const turn = BARS[TURN]
  return (
    <div>
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Thirty Turn setup diagram">
      {/* EMA stack (EMA30 heaviest — it's the line the setup is about) */}
      <path d={path(EMA150)} fill="none" stroke={E150} strokeWidth={1.5} opacity={0.8} />
      <path d={path(EMA50)} fill="none" stroke={E50} strokeWidth={1.5} opacity={0.85} />
      <path d={path(EMA20)} fill="none" stroke={E20} strokeWidth={1.5} opacity={0.9} />
      <path d={path(EMA30)} fill="none" stroke={E30} strokeWidth={3} />

      {/* entry + stop levels, from the turn bar to the plot edge */}
      <line x1={turn.x - 10} x2={PLOT_R} y1={yOf(ENTRY)} y2={yOf(ENTRY)} stroke={GREEN} strokeWidth={1.4} />
      <line x1={bx(TEST) - 12} x2={PLOT_R} y1={yOf(STOP)} y2={yOf(STOP)} stroke={RED} strokeWidth={1.4} strokeDasharray="6 4" />
      {/* the prior bar's high — the level the turn must close above */}
      <line x1={bx(PRIOR) - 12} x2={turn.x + 12} y1={yOf(PRIOR_HIGH)} y2={yOf(PRIOR_HIGH)} stroke={AMBER} strokeDasharray="3 3" strokeWidth={1.4} />

      {/* candles */}
      {BARS.map((b, i) => {
        const up = b.c >= b.o
        const col = b.kind === 'turn' ? GREEN : up ? '#5fa86a' : '#c06060'
        const op = b.kind === 'trend' || b.kind === 'after' ? 0.6 : 1
        const top = yOf(Math.max(b.o, b.c))
        const bot = yOf(Math.min(b.o, b.c))
        return (
          <g key={i} opacity={op}>
            <line x1={b.x} x2={b.x} y1={yOf(b.h)} y2={yOf(b.l)} stroke={col} strokeWidth={1.5} />
            <rect
              x={b.x - bw / 2}
              y={top}
              width={bw}
              height={Math.max(2, bot - top)}
              rx={2}
              fill={col}
              stroke={b.kind === 'turn' ? '#eafff0' : 'none'}
              strokeWidth={b.kind === 'turn' ? 1.4 : 0}
            />
          </g>
        )
      })}

      {/* the trail: breakeven, then 1R under each close */}
      <path
        d={`M${bx(10)},${yOf(101.5)} L${bx(11)},${yOf(106)} L${bx(12)},${yOf(110.5)}`}
        fill="none"
        stroke={AMBER}
        strokeWidth={1.5}
        strokeDasharray="4 3"
      />
      {[10, 11, 12].map((i, k) => (
        <circle key={i} cx={bx(i)} cy={yOf([101.5, 106, 110.5][k])} r={2.6} fill={AMBER} />
      ))}

      {/* (2) the EMA30 test */}
      <circle cx={bx(TEST)} cy={yOf(PULL_LOW + 0.2)} r={10} fill="none" stroke={E30} strokeWidth={1.8} strokeDasharray="3 2" />

      {/* step badges — explained in the key below the chart */}
      <Badge x={bx(2)} y={yOf(106)} n="1" color={INK} />
      <Badge x={bx(TEST) - 24} y={yOf(PULL_LOW - 0.8)} n="2" color={E30} />
      <Badge x={turn.x} y={yOf(turn.h) - 17} n="3" color={GREEN} />
      <Badge x={bx(12)} y={yOf(118) - 17} n="4" color={AMBER} />

      {/* gutter: every line's name, spread apart, with a leader to its line */}
      {GUTTER.map((g) => (
        <g key={g.text}>
          <path d={`M${PLOT_R},${g.y0} L${PLOT_R + 10},${g.y0} L${PLOT_R + 18},${g.y}`} fill="none" stroke={g.color} strokeWidth={1} opacity={0.7} />
          <text x={PLOT_R + 22} y={g.y + 3.5} fontSize={12} fontWeight={g.bold ? 800 : 600} fill={g.color}>
            {g.text}
            {g.sub && (
              <tspan fontSize={9} fontWeight={400} fill={MUTED} dx={5}>
                {g.sub}
              </tspan>
            )}
          </text>
        </g>
      ))}
    </svg>
    <ol className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
      {STEPS.map((st) => (
        <li key={st.n} className="flex gap-2">
          <span
            className="mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-extrabold"
            style={{ backgroundColor: st.color, color: CHIP }}
          >
            {st.n}
          </span>
          <span className="text-[12px] leading-snug">
            <span className="font-semibold" style={{ color: st.color }}>
              {st.title}
            </span>
            <span className="block text-ink-muted">{st.sub}</span>
          </span>
        </li>
      ))}
    </ol>
    </div>
  )
}
