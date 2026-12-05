import type { ReactElement } from 'react'
import type { BounceFilter } from '../../types'

// Small schematic scenes (not live data) for each Bounce quality filter, shown in
// the filter's hover tooltip so the many toggles are self-explanatory. Colour-
// matched to the annotated chart: green up / red down candles, amber EMA, blue
// MACD. Neutral strokes use currentColor so they read in light AND dark tooltips.
const GREEN = '#0ca30c'
const RED = '#d03b3b'
const AMBER = '#fab219'
const BLUE = '#3987e5'

function Candle({
  x,
  yo,
  yc,
  yh,
  yl,
  up,
  w = 9,
}: {
  x: number
  yo: number
  yc: number
  yh: number
  yl: number
  up: boolean
  w?: number
}) {
  const col = up ? GREEN : RED
  const top = Math.min(yo, yc)
  const bot = Math.max(yo, yc)
  return (
    <g>
      <line x1={x} x2={x} y1={yh} y2={yl} stroke={col} strokeWidth={1.3} />
      <rect x={x - w / 2} y={top} width={w} height={Math.max(2.5, bot - top)} rx={1} fill={col} />
    </g>
  )
}

const Tick = ({ x, y }: { x: number; y: number }) => (
  <path d={`M${x - 4} ${y} l3 3 l6 -7`} fill="none" stroke={GREEN} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
)
const Cross = ({ x, y }: { x: number; y: number }) => (
  <g stroke={RED} strokeWidth={2} strokeLinecap="round">
    <line x1={x - 4} y1={y - 4} x2={x + 4} y2={y + 4} />
    <line x1={x + 4} y1={y - 4} x2={x - 4} y2={y + 4} />
  </g>
)

// A short flat EMA = a fresh / unproven line; a long one with touch dots = proven.
const Ema = ({ d, dash }: { d: string; dash?: boolean }) => (
  <path d={d} fill="none" stroke={AMBER} strokeWidth={2} strokeDasharray={dash ? '3 3' : undefined} />
)

const Lbl = ({
  x,
  y,
  children,
  anchor = 'middle',
}: {
  x: number
  y: number
  children: string
  anchor?: 'middle' | 'start' | 'end'
}) => (
  <text x={x} y={y} fontSize={8.5} textAnchor={anchor} fill="currentColor" opacity={0.75}>
    {children}
  </text>
)

const VB = '0 0 232 84'
const wrap = 'w-full text-ink-2'

function Stochastics() {
  // Oscillator dipping into the oversold band, then a bullish turn.
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="Stochastics oversold">
      <rect x={6} y={8} width={220} height={68} rx={4} fill="none" stroke="currentColor" opacity={0.25} />
      <line x1={6} y1={22} x2={226} y2={22} stroke="currentColor" strokeDasharray="3 3" opacity={0.3} />
      <line x1={6} y1={62} x2={226} y2={62} stroke="currentColor" strokeDasharray="3 3" opacity={0.3} />
      <Lbl x={16} y={19}>80</Lbl>
      <Lbl x={16} y={72}>20</Lbl>
      <path d="M12 30 C50 34, 70 70, 108 70 S150 40, 180 30 200 26 220 24" fill="none" stroke={BLUE} strokeWidth={2} />
      <circle cx={108} cy={70} r={3.5} fill={GREEN} />
      <Lbl x={118} y={54} anchor="start">oversold turn</Lbl>
    </svg>
  )
}

function Macd() {
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="MACD on the trade's side">
      <line x1={6} y1={44} x2={226} y2={44} stroke="currentColor" strokeDasharray="3 3" opacity={0.35} />
      <Lbl x={222} y={41} anchor="end">0</Lbl>
      {/* histogram flips negative→positive across the cross */}
      {[[40, 8, false], [64, 14, false], [120, 6, true], [150, 16, true], [180, 22, true]].map(
        ([x, h, up], i) => (
          <rect key={i} x={(x as number) - 3} y={up ? 44 - (h as number) : 44} width={6} height={h as number} fill={up ? GREEN : RED} opacity={0.55} />
        ),
      )}
      <path d="M12 60 C50 58, 80 52, 110 48 S170 34, 222 26" fill="none" stroke={BLUE} strokeWidth={2} />
      <path d="M12 50 C50 50, 90 50, 118 50 S180 46, 222 40" fill="none" stroke="currentColor" strokeWidth={1.6} opacity={0.6} />
      <circle cx={114} cy={49} r={3.5} fill={GREEN} />
      <Lbl x={120} y={70} anchor="start">line crosses up</Lbl>
    </svg>
  )
}

function StrongConfirm() {
  // Red reversal, then a green confirmation that CLOSES above the reversal high.
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="Confirmation closes beyond the reversal high">
      <line x1={70} y1={22} x2={226} y2={22} stroke="currentColor" strokeDasharray="4 3" opacity={0.5} />
      <Lbl x={150} y={16} anchor="start">reversal high</Lbl>
      <Candle x={96} yo={30} yc={58} yh={22} yl={70} up={false} />
      <Candle x={140} yo={56} yc={14} yh={12} yl={60} up />
      <Tick x={172} y={20} />
      <Lbl x={118} y={80}>close clears the high</Lbl>
    </svg>
  )
}

function RequireTested() {
  // A proven EMA: price has tested it as support several times before this bounce.
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="EMA proven as support (tested twice or more)">
      <Ema d="M8 54 L224 44" />
      {[54, 110, 166].map((x, i) => {
        const y = 54 - (x - 8) * (10 / 216)
        return (
          <g key={i}>
            <Candle x={x} yo={y - 16} yc={y - 6} yh={y - 20} yl={y + 3} up w={8} />
            <circle cx={x} cy={y + 1} r={3} fill={AMBER} />
          </g>
        )
      })}
      <Tick x={200} y={40} />
      <Lbl x={116} y={80}>EMA held ≥ 2× before</Lbl>
    </svg>
  )
}

function CoilScene({ tested, breakout, skip }: { tested?: boolean; breakout?: boolean; skip?: boolean }) {
  // Small candles glued to a flat EMA (the coil). Optionally: touch dots (tested),
  // a breakout candle, and a skip/enter verdict.
  const emaY = 46
  const coil = [40, 62, 84, 106]
  return (
    <>
      <Ema d={`M${tested ? 8 : 30} ${emaY} L${breakout ? 130 : tested ? 224 : 150} ${emaY}`} dash={!tested} />
      {tested &&
        [24, 200].map((x, i) => <circle key={i} cx={x} cy={emaY} r={2.6} fill={AMBER} />)}
      {coil.map((x, i) => (
        <Candle key={i} x={x} yo={emaY - 6} yc={emaY + 5} yh={emaY - 10} yl={emaY + 9} up={i % 2 === 0} w={7} />
      ))}
      {breakout && <Candle x={150} yo={emaY} yc={16} yh={12} yl={emaY + 3} up w={9} />}
      {breakout && <Tick x={182} y={22} />}
      {skip && <Cross x={coil[3] + 34} y={emaY} />}
    </>
  )
}

function SkipWeak() {
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="Skip a coil on an unproven EMA">
      <CoilScene skip />
      <Lbl x={116} y={80}>coil on a fresh EMA → skip</Lbl>
    </svg>
  )
}

function ChopBuffer() {
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="Wait one bar for a breakout before entering">
      <CoilScene breakout />
      <Lbl x={116} y={80}>enter only on the breakout bar</Lbl>
    </svg>
  )
}

function SkipAllCoils() {
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="Skip every coil, tested or not">
      <CoilScene tested skip />
      <Lbl x={116} y={80}>any coil → skip (even tested)</Lbl>
    </svg>
  )
}

function VolumeConfirm() {
  // Quiet volume bars, then the confirmation bar's volume clears 1.2× the average.
  const base = 70
  const vols = [8, 11, 7, 10, 9, 8]
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="Confirmation bar volume above 1.2 times its average">
      <Ema d="M20 30 L200 26" />
      <Candle x={150} yo={34} yc={22} yh={34} yl={36} up={false} w={8} />
      <Candle x={176} yo={30} yc={12} yh={10} yl={32} up w={8} />
      {vols.map((h, i) => (
        <rect key={i} x={24 + i * 22 - 4} y={base - h} width={8} height={h} rx={1} fill="currentColor" opacity={0.3} />
      ))}
      <rect x={172} y={base - 24} width={8} height={24} rx={1} fill={GREEN} />
      <line x1={14} y1={base - 13} x2={204} y2={base - 13} stroke="currentColor" strokeDasharray="3 3" opacity={0.55} />
      <Lbl x={14} y={base - 16} anchor="start">1.2× avg</Lbl>
      <Tick x={196} y={44} />
      <Lbl x={116} y={80}>confirm-bar volume beats the average</Lbl>
    </svg>
  )
}

function RsLeader() {
  // Both start level; the stock out-climbs SPY over the lookback.
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="Stock outperformed SPY over 13 weeks">
      <path d="M14 60 C60 56, 90 40, 130 36 S180 18, 196 14" fill="none" stroke={GREEN} strokeWidth={2} />
      <path d="M14 60 C60 60, 100 54, 140 52 S180 46, 196 46" fill="none" stroke="currentColor" strokeWidth={1.6} strokeDasharray="4 3" opacity={0.6} />
      <circle cx={14} cy={60} r={2.6} fill="currentColor" opacity={0.6} />
      <Lbl x={200} y={17} anchor="start">stock</Lbl>
      <Lbl x={200} y={49} anchor="start">SPY</Lbl>
      <Tick x={176} y={30} />
      <Lbl x={116} y={80}>beat SPY over the last 13 weeks</Lbl>
    </svg>
  )
}

function MarketRegime() {
  // SPY riding above its long EMA = the market's trend agrees with a long.
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="SPY above its 200-day EMA">
      <Ema d="M10 62 C70 56, 140 46, 222 36" />
      <path d="M10 50 C30 42, 46 52, 66 40 S100 36, 118 30 150 34, 170 22 200 20, 222 14" fill="none" stroke={BLUE} strokeWidth={2} />
      <Lbl x={222} y={10} anchor="end">SPY</Lbl>
      <Lbl x={222} y={50} anchor="end">200-day EMA</Lbl>
      <Lbl x={116} y={80}>SPY on the trade's side of its 200 EMA</Lbl>
    </svg>
  )
}

function AdxTrend() {
  // ADX climbing through 20: the market moved from ranging to trending.
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="ADX above 20">
      <rect x={6} y={8} width={220} height={62} rx={4} fill="none" stroke="currentColor" opacity={0.25} />
      <line x1={6} y1={44} x2={226} y2={44} stroke="currentColor" strokeDasharray="3 3" opacity={0.4} />
      <Lbl x={16} y={41}>20</Lbl>
      <Lbl x={60} y={64}>ranging</Lbl>
      <path d="M14 58 C50 60, 80 56, 110 46 S160 26, 220 20" fill="none" stroke={BLUE} strokeWidth={2} />
      <circle cx={114} cy={44} r={3.5} fill={GREEN} />
      <Lbl x={172} y={36} anchor="middle">trending</Lbl>
      <Lbl x={116} y={80}>ADX(14) over 20 on the signal bar</Lbl>
    </svg>
  )
}

function AtrStopFloor() {
  // A stop hugging the entry is pushed down to a full ATR instead of skipping the trade.
  return (
    <svg viewBox={VB} className={wrap} role="img" aria-label="Too-tight stop widened to one ATR">
      <Candle x={40} yo={30} yc={18} yh={14} yl={34} up />
      <line x1={50} y1={20} x2={226} y2={20} stroke="currentColor" strokeDasharray="4 3" opacity={0.6} />
      <Lbl x={224} y={16} anchor="end">entry</Lbl>
      <line x1={50} y1={30} x2={140} y2={30} stroke={RED} strokeDasharray="3 3" opacity={0.6} />
      <Cross x={150} y={30} />
      <Lbl x={160} y={33} anchor="start">too tight</Lbl>
      <line x1={50} y1={62} x2={226} y2={62} stroke={RED} strokeWidth={2} />
      <Lbl x={224} y={58} anchor="end">1× ATR stop</Lbl>
      <path d="M100 32 L100 58 M96 53 L100 58 L104 53" fill="none" stroke="currentColor" strokeWidth={1.4} opacity={0.7} />
      <Lbl x={116} y={80}>widen it to 1× ATR, still take the trade</Lbl>
    </svg>
  )
}

const SCENES: Partial<Record<BounceFilter, () => ReactElement>> = {
  VOLUME_CONFIRM: VolumeConfirm,
  RS_LEADER: RsLeader,
  MARKET_REGIME: MarketRegime,
  ADX_TREND: AdxTrend,
  ATR_STOP_FLOOR: AtrStopFloor,
  STOCH: Stochastics,
  MACD: Macd,
  STRONG_CONFIRM: StrongConfirm,
  REQUIRE_TESTED: RequireTested,
  SKIP_CHOP: SkipWeak,
  CHOP_BUFFER: ChopBuffer,
  SKIP_ALL_COILS: SkipAllCoils,
}

/** Schematic illustration for a Bounce quality filter, for its hover tooltip. */
export function FilterDiagram({ filter }: { filter: BounceFilter }) {
  const Scene = SCENES[filter]
  return Scene ? <Scene /> : null
}
