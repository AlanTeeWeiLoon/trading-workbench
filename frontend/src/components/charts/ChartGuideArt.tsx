/* Small hand-drawn chart illustrations for the chart-tools guide — one per tool,
 * drawn from a fixed synthetic price path so each shows what the tool LOOKS
 * like on a chart (a picture, not a paragraph). */

const UP = '#0ca30c'
const DOWN = '#d03b3b'
const INK = '#c9c7c1'
const MUTED = '#898781'
const GRID = '#2c2c2a'
const BLUE = '#4f9cf0'
const ORANGE = '#e0a43c'
const VIOLET = '#b18aed'
const PINK = '#ec6fae'
const TEAL = '#3fc1b0'

const W = 240
const H = 100
const N = 26
const X0 = 14
const STEP = 8.4
const xs = Array.from({ length: N }, (_, i) => X0 + i * STEP)

/** A rising path with two pullbacks (SVG y: smaller = higher price). */
const CLOSE = Array.from({ length: N }, (_, i) => 74 - i * 1.55 + 7 * Math.sin(i / 2.6) + (i % 3 === 0 ? 1.5 : 0))

function ema(v: number[], n: number) {
  const k = 2 / (n + 1)
  const out: number[] = []
  v.forEach((x, i) => out.push(i === 0 ? x : x * k + out[i - 1] * (1 - k)))
  return out
}
const line = (ys: number[], from = 0) =>
  ys.map((y, i) => `${i === from ? 'M' : 'L'}${xs[i].toFixed(1)} ${y.toFixed(1)}`).slice(from).join('')

function Candles({ fade = 1, until = N }: { fade?: number; until?: number }) {
  return (
    <g opacity={fade}>
      {CLOSE.slice(0, until).map((c, i) => {
        const o = i === 0 ? c + 2 : CLOSE[i - 1]
        const up = c < o
        const top = Math.min(o, c) - 2.5
        const bot = Math.max(o, c) + 2.5
        return (
          <g key={i} stroke={up ? UP : DOWN} fill={up ? UP : DOWN}>
            <line x1={xs[i]} x2={xs[i]} y1={top} y2={bot} strokeWidth={1} />
            <rect x={xs[i] - 2.2} y={Math.min(o, c)} width={4.4} height={Math.max(1, Math.abs(o - c))} stroke="none" />
          </g>
        )
      })}
    </g>
  )
}

function Tag({ x, y, text, color, anchor = 'start' }: { x: number; y: number; text: string; color: string; anchor?: 'start' | 'end' | 'middle' }) {
  const w = text.length * 5.3 + 8
  const x0 = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x
  return (
    <g>
      <rect x={x0} y={y - 7} width={w} height={13} rx={3} fill="#1a1a19" stroke={color} strokeWidth={0.9} />
      <text x={x0 + 4} y={y + 2.6} fontSize={8.5} fontWeight={700} fill={color}>
        {text}
      </text>
    </g>
  )
}

const Frame = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-hidden>
    {[25, 50, 75].map((y) => (
      <line key={y} x1={0} x2={W} y1={y} y2={y} stroke={GRID} strokeWidth={0.6} />
    ))}
    {children}
  </svg>
)

const lows = CLOSE.map((c, i) => Math.max(c, i ? CLOSE[i - 1] : c) + 2.5)
const highs = CLOSE.map((c, i) => Math.min(c, i ? CLOSE[i - 1] : c) - 2.5)
const pivots = [7, 15, 22] // pullback lows on this path

export type ArtKind =
  | 'ma' | 'fair' | 'hi52' | 'rungs' | 'alert'
  | 'bb' | 'volume' | 'osc' | 'atr' | 'rs'
  | 'signals' | 'candles' | 'template'
  | 'line' | 'trend' | 'measure' | 'position' | 'magnet'

export function GuideArt({ kind }: { kind: ArtKind }) {
  switch (kind) {
    case 'ma':
      return (
        <Frame>
          <Candles fade={0.55} />
          <path d={line(ema(CLOSE, 4))} stroke={ORANGE} strokeWidth={1.6} fill="none" strokeDasharray="4 3" />
          <path d={line(ema(CLOSE, 10).map((y) => y + 4))} stroke={BLUE} strokeWidth={1.6} fill="none" />
          <Tag x={6} y={14} text="EMA (dashed)" color={ORANGE} />
          <Tag x={80} y={14} text="SMA (solid)" color={BLUE} />
        </Frame>
      )
    case 'fair':
      return (
        <Frame>
          <Candles />
          <line x1={0} x2={W} y1={12} y2={12} stroke={VIOLET} strokeWidth={1.4} strokeDasharray="6 3" />
          <Tag x={6} y={12} text="Fair Value 309" color={VIOLET} />
          <path d="M200 40 V18 M196 23 L200 17 L204 23" stroke={MUTED} strokeWidth={1.1} fill="none" />
          <text x={150} y={92} fontSize={8.5} fill={MUTED}>room to fair value</text>
        </Frame>
      )
    case 'hi52':
      return (
        <Frame>
          <Candles />
          <line x1={0} x2={W} y1={Math.min(...highs)} y2={Math.min(...highs)} stroke="#7fb069" strokeWidth={1.3} strokeDasharray="7 3" />
          <line x1={0} x2={W} y1={Math.max(...lows)} y2={Math.max(...lows)} stroke="#c9776b" strokeWidth={1.3} strokeDasharray="7 3" />
          <Tag x={6} y={Math.min(...highs)} text="52W High (−6%)" color="#7fb069" />
          <Tag x={6} y={Math.max(...lows) - 2} text="52W Low" color="#c9776b" />
        </Frame>
      )
    case 'rungs':
      return (
        <Frame>
          <Candles fade={0.5} />
          {[
            [62, 'Stop −1R', DOWN, '5 3'],
            [48, 'Entry', INK, ''],
            [34, '1R', BLUE, '2 3'],
            [20, '2R target', UP, '5 3'],
          ].map(([y, t, c, d]) => (
            <g key={t as string}>
              <line x1={0} x2={W} y1={y as number} y2={y as number} stroke={c as string} strokeDasharray={d as string} strokeWidth={1.2} />
              <Tag x={W - 4} anchor="end" y={y as number} text={t as string} color={c as string} />
            </g>
          ))}
        </Frame>
      )
    case 'alert':
      return (
        <Frame>
          <Candles />
          <line x1={0} x2={W} y1={30} y2={30} stroke={PINK} strokeWidth={1.3} strokeDasharray="2 3" />
          <Tag x={6} y={30} text="🔔 ≥ 251.00" color={PINK} />
          <circle cx={160} cy={30} r={7} fill="none" stroke={INK} strokeWidth={1} />
          <circle cx={160} cy={30} r={11} fill="none" stroke={INK} strokeWidth={0.6} opacity={0.6} />
          <text x={175} y={48} fontSize={8.5} fill={INK}>double-click</text>
        </Frame>
      )
    case 'bb': {
      const mid = ema(CLOSE, 5)
      const width = xs.map((_, i) => (i > 9 && i < 17 ? 5 : 13))
      return (
        <Frame>
          <path d={line(mid.map((y, i) => y - width[i]))} stroke="#e6b422" strokeWidth={1.2} fill="none" />
          <path d={line(mid.map((y, i) => y + width[i]))} stroke="#e6b422" strokeWidth={1.2} fill="none" />
          <path d={line(mid)} stroke="#e6b422" strokeWidth={0.9} fill="none" strokeDasharray="3 3" opacity={0.7} />
          <Candles />
          <Tag x={xs[13]} anchor="middle" y={92} text="squeeze → big move next" color="#e6b422" />
        </Frame>
      )
    }
    case 'volume': {
      const vol = xs.map((_, i) => 18 + ((i * 37) % 23) + (i === 9 || i === 18 ? 40 : 0))
      return (
        <Frame>
          {vol.map((v, i) => (
            <rect key={i} x={xs[i] - 3} y={H - 6 - v} width={6} height={v} fill={i % 4 === 1 ? DOWN : UP} opacity={v > 50 ? 1 : 0.35} />
          ))}
          <line x1={0} x2={W} y1={H - 38} y2={H - 38} stroke={ORANGE} strokeWidth={1.4} />
          <Tag x={6} y={H - 46} text="50-day average" color={ORANGE} />
          <Tag x={xs[18]} anchor="middle" y={10} text="bright = 1.5× average" color={INK} />
        </Frame>
      )
    }
    case 'osc': {
      const rsi = xs.map((_, i) => 50 - 32 * Math.sin(i / 2.6))
      return (
        <Frame>
          <rect x={0} y={0} width={W} height={22} fill={DOWN} opacity={0.08} />
          <rect x={0} y={78} width={W} height={22} fill={UP} opacity={0.08} />
          <line x1={0} x2={W} y1={22} y2={22} stroke={MUTED} strokeDasharray="3 3" />
          <line x1={0} x2={W} y1={78} y2={78} stroke={MUTED} strokeDasharray="3 3" />
          <path d={line(rsi)} stroke="#c084d8" strokeWidth={1.6} fill="none" />
          <text x={W - 4} y={14} textAnchor="end" fontSize={8.5} fill={DOWN}>70 · stretched</text>
          <text x={W - 4} y={94} textAnchor="end" fontSize={8.5} fill={UP}>30 · washed out</text>
        </Frame>
      )
    }
    case 'atr': {
      const atr = xs.map((_, i) => 68 - i * 1.6 + 6 * Math.sin(i / 2))
      return (
        <Frame>
          <line x1={0} x2={W} y1={46} y2={46} stroke="#fab219" strokeWidth={1.2} strokeDasharray="4 3" />
          <path d={line(atr)} stroke="#c084d8" strokeWidth={1.6} fill="none" />
          <Tag x={6} y={46} text="4% gate" color="#fab219" />
          <text x={W - 4} y={14} textAnchor="end" fontSize={8.5} fill={UP}>above = volatile enough ✓</text>
          <text x={W - 4} y={92} textAnchor="end" fontSize={8.5} fill={MUTED}>below = too quiet</text>
        </Frame>
      )
    }
    case 'rs': {
      const stock = xs.map((_, i) => 70 - i * 2 + 4 * Math.sin(i / 2))
      const spy = xs.map((_, i) => 64 - i * 0.6 + 3 * Math.sin(i / 3))
      return (
        <Frame>
          <path d={`${line(stock)} L${xs[N - 1]} ${spy[N - 1]} ${spy.map((_, i) => `L${xs[N - 1 - i]} ${spy[N - 1 - i]}`).join('')}Z`} fill={UP} opacity={0.1} />
          <path d={line(spy)} stroke={MUTED} strokeWidth={1.3} fill="none" strokeDasharray="4 3" />
          <path d={line(stock)} stroke="#4fb3e8" strokeWidth={1.8} fill="none" />
          <Tag x={W - 4} anchor="end" y={stock[N - 1] - 2} text="Stock" color="#4fb3e8" />
          <Tag x={W - 4} anchor="end" y={spy[N - 1] + 10} text="SPY" color={MUTED} />
          <text x={8} y={14} fontSize={8.5} fill={UP}>gap = beating the market</text>
        </Frame>
      )
    }
    case 'signals':
      return (
        <Frame>
          <Candles />
          {pivots.map((i, k) => (
            <g key={i} opacity={k === 1 ? 0.4 : 1}>
              <path d={`M${xs[i + 1]} ${lows[i + 1] + 4}l-4.5 7h9z`} fill={k === 2 ? BLUE : ORANGE} />
              <text x={xs[i + 1]} y={lows[i + 1] + 19} textAnchor="middle" fontSize={8} fontWeight={800} fill={k === 2 ? BLUE : ORANGE}>
                {k === 2 ? 'B' : 'TT'}
              </text>
            </g>
          ))}
          <text x={W - 4} y={12} textAnchor="end" fontSize={8.5} fill={MUTED}>faded = a rule missing</text>
        </Frame>
      )
    case 'candles':
      return (
        <Frame>
          <Candles />
          {pivots.map((i) => (
            <circle key={i} cx={xs[i]} cy={lows[i] + 6} r={3.2} fill={UP} />
          ))}
          {[11, 19].map((i) => (
            <circle key={i} cx={xs[i]} cy={highs[i] - 6} r={3.2} fill={DOWN} />
          ))}
          <text x={8} y={94} fontSize={8.5} fill={UP}>● bullish pattern</text>
          <text x={W - 4} y={12} textAnchor="end" fontSize={8.5} fill={DOWN}>● bearish pattern</text>
        </Frame>
      )
    case 'template':
      return (
        <Frame>
          <rect x={xs[8]} y={0} width={xs[N - 1] - xs[8] + 4} height={H} fill={UP} opacity={0.12} />
          <Candles fade={0.5} />
          <path d={line(ema(CLOSE, 5).map((y) => y + 3), 4)} stroke={BLUE} strokeWidth={1.3} fill="none" />
          <path d={line(ema(CLOSE, 9).map((y) => y + 10), 4)} stroke={TEAL} strokeWidth={1.3} fill="none" />
          <path d={line(ema(CLOSE, 14).map((y) => y + 17), 4)} stroke={VIOLET} strokeWidth={1.3} fill="none" />
          <Tag x={xs[16]} anchor="middle" y={10} text="50 > 150 > 200 ✓" color={UP} />
        </Frame>
      )
    case 'line': {
      const y = Math.min(...highs.slice(0, 14))
      return (
        <Frame>
          <Candles until={18} />
          <line x1={0} x2={W} y1={y} y2={y} stroke={BLUE} strokeWidth={1.6} />
          <Tag x={6} y={y} text="resistance" color={BLUE} />
        </Frame>
      )
    }
    case 'trend':
      return (
        <Frame>
          <Candles />
          <line x1={xs[pivots[0]]} y1={lows[pivots[0]]} x2={xs[N - 1] + 6} y2={lows[pivots[0]] - (lows[pivots[0]] - lows[pivots[2]]) * ((N - 1 - pivots[0] + 0.7) / (pivots[2] - pivots[0]))} stroke={ORANGE} strokeWidth={1.6} />
          {[pivots[0], pivots[2]].map((i, k) => (
            <g key={i}>
              <circle cx={xs[i]} cy={lows[i]} r={3.5} fill={ORANGE} />
              <text x={xs[i]} y={lows[i] + 13} textAnchor="middle" fontSize={8.5} fontWeight={700} fill={ORANGE}>
                click {k + 1}
              </text>
            </g>
          ))}
        </Frame>
      )
    case 'measure':
      return (
        <Frame>
          <Candles />
          <rect x={xs[7]} y={highs[13]} width={xs[13] - xs[7]} height={lows[7] - highs[13]} fill={UP} opacity={0.14} stroke={UP} strokeOpacity={0.6} />
          <Tag x={xs[10]} anchor="middle" y={highs[13] - 9} text="+12.4% · 9 days" color={UP} />
        </Frame>
      )
    case 'position':
      return (
        <Frame>
          <Candles until={13} />
          <rect x={xs[12]} y={60} width={W - xs[12]} height={14} fill={DOWN} opacity={0.2} />
          <rect x={xs[12]} y={32} width={W - xs[12]} height={28} fill={UP} opacity={0.14} />
          <line x1={xs[12]} x2={W} y1={60} y2={60} stroke={INK} strokeWidth={1.2} />
          <line x1={xs[12]} x2={W} y1={74} y2={74} stroke={DOWN} strokeDasharray="4 3" />
          <line x1={xs[12]} x2={W} y1={32} y2={32} stroke={UP} strokeDasharray="4 3" />
          <path d={`M${xs[12] + 10} 60 V72`} stroke={INK} strokeWidth={1} />
          <Tag x={W - 4} anchor="end" y={60} text="Entry" color={INK} />
          <Tag x={W - 4} anchor="end" y={80} text="Stop" color={DOWN} />
          <Tag x={W - 4} anchor="end" y={32} text="2R" color={UP} />
          <Tag x={xs[2]} y={14} text="31 shares = $500 risk" color={INK} />
        </Frame>
      )
    case 'magnet': {
      const i = 13
      return (
        <Frame>
          <Candles />
          <circle cx={xs[i]} cy={highs[i]} r={7} fill="none" stroke={BLUE} strokeWidth={1.4} />
          <circle cx={xs[i] + 14} cy={highs[i] - 10} r={2.5} fill={MUTED} />
          <path d={`M${xs[i] + 12} ${highs[i] - 8} L${xs[i] + 5} ${highs[i] - 2}`} stroke={MUTED} strokeDasharray="2 2" />
          <Tag x={xs[i] + 20} y={highs[i] - 12} text="snaps to High" color={BLUE} />
        </Frame>
      )
    }
  }
}
