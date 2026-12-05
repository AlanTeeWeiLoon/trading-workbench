// Live-math demo charts for the Indicators reference. A single deterministic
// synthetic price path (a downtrend → base → breakout, so every indicator has
// something to say) is run through the SAME indicator functions the real chart
// uses (lib/indicators). So these pictures are genuine output, not hand-drawn —
// the golden cross, the squeeze, the oversold bounce all fall where the maths
// puts them.
import { useMemo } from 'react'
import { bollinger, macd, rsi, stochastic, type OhlcBar } from '../../lib/indicators'
import type { IndicatorKey } from '../../lib/indicatorGuide'

// indicator line colours — echo the live chart (Charts.tsx)
const BOLL_UP = '#e6b422'
const BOLL_MID = '#e35d9c'
const BOLL_LOW = '#3987e5'
const MACD_LINE = '#3987e5'
const MACD_SIG = '#fab219'
const OSC = '#c084d8'
const OSC_2 = '#5aa9e6'
const UP = '#0ca30c'
const DOWN = '#d03b3b'
const GRID = '#8a8a86'

// ---- the synthetic series (built once) --------------------------------------

interface Bar extends OhlcBar {
  o: number
  v: number
}

function buildSeries(): Bar[] {
  const N = 90
  const closes: number[] = []
  for (let i = 0; i < N; i++) {
    // piecewise trend: fall 100→83, base ~84, then rally 84→114
    let trend: number
    if (i <= 44) trend = 100 - (17 * i) / 44
    else if (i <= 54) trend = 83 + (i - 44) * 0.15
    else trend = 84.5 + ((114 - 84.5) * (i - 54)) / 35
    // deterministic ripple so the oscillators cross and the candles alternate
    const ripple = 1.4 * Math.sin(i * 0.8) + 0.6 * Math.sin(i * 1.9 + 1)
    closes.push(trend + ripple)
  }
  const bars: Bar[] = []
  for (let i = 0; i < N; i++) {
    const c = closes[i]
    const o = i === 0 ? c - 0.3 : closes[i - 1]
    const wick = 0.6 + 0.5 * Math.abs(Math.sin(i * 1.3))
    const h = Math.max(o, c) + wick
    const l = Math.min(o, c) - wick
    // volume: quiet in the base, climax on the decline low + the breakout
    const climax = Math.exp(-((i - 44) ** 2) / 8) * 1.3 // capitulation low
    const breakout = Math.exp(-((i - 56) ** 2) / 14) * 1.7 // breakout thrust
    const base = 0.55 + 0.35 * Math.abs(Math.sin(i * 0.8))
    const v = base + climax + breakout
    bars.push({ o, h, l, c, v })
  }
  return bars
}

const SERIES = buildSeries()
const VIS_FROM = 36 // first visible bar (indicators warm by here)

// ---- geometry helpers -------------------------------------------------------

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Build an SVG polyline `points` string for a value series over the visible
 *  window, skipping nulls (breaks the line rather than drawing through gaps). */
function polyline(
  vals: (number | null)[],
  xOf: (i: number) => number,
  yOf: (v: number) => number,
): string[] {
  const segs: string[] = []
  let cur: string[] = []
  for (let i = VIS_FROM; i < vals.length; i++) {
    const v = vals[i]
    if (v == null || !Number.isFinite(v)) {
      if (cur.length) segs.push(cur.join(' '))
      cur = []
      continue
    }
    cur.push(`${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`)
  }
  if (cur.length) segs.push(cur.join(' '))
  return segs
}

// ---- the component ----------------------------------------------------------

export function IndicatorDemo({
  indicator,
  variant = 'full',
  className,
}: {
  indicator: IndicatorKey
  variant?: 'full' | 'card'
  className?: string
}) {
  const model = useMemo(() => {
    const closes = SERIES.map((b) => b.c)
    return {
      bb: bollinger(closes, 20, 2),
      macd: macd(closes, 12, 26, 9),
      rsi: rsi(closes, 14),
      stoch: stochastic(SERIES, 14, 3, 3),
    }
  }, [])

  const W = 520
  const H = variant === 'card' ? 118 : 200
  const padL = 6
  const padR = variant === 'full' ? 34 : 8 // room for right-edge scale labels
  const padT = 8
  const padB = 8
  const n = SERIES.length
  const xOf = (i: number) => padL + ((i - VIS_FROM) / (n - 1 - VIS_FROM)) * (W - padL - padR)
  const plotT = padT
  const plotB = H - padB
  const showLabels = variant === 'full'

  // visible slice for auto-scaling
  const vis = <T,>(arr: T[]) => arr.slice(VIS_FROM)

  let body: React.ReactNode = null

  if (indicator === 'bollinger') {
    const price = SERIES.map((b) => b.c)
    const lows = vis(SERIES).map((b) => b.l)
    const highs = vis(SERIES).map((b) => b.h)
    const lo = Math.min(...lows, ...vis(model.bb.lower).filter((v): v is number => v != null))
    const hi = Math.max(...highs, ...vis(model.bb.upper).filter((v): v is number => v != null))
    const pad = (hi - lo) * 0.06 || 1
    const yOf = (v: number) => plotB - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * (plotB - plotT)
    // shaded band envelope
    const upPts = polyline(model.bb.upper, xOf, yOf)[0]
    const loPts = polyline(model.bb.lower, xOf, yOf)[0]
    const area =
      upPts && loPts
        ? `${upPts} ${loPts
            .split(' ')
            .reverse()
            .join(' ')}`
        : ''
    body = (
      <>
        {area && <polygon points={area} fill={BOLL_MID} opacity={0.06} />}
        {polyline(model.bb.upper, xOf, yOf).map((p, i) => (
          <polyline key={`u${i}`} points={p} fill="none" stroke={BOLL_UP} strokeWidth={1.4} />
        ))}
        {polyline(model.bb.lower, xOf, yOf).map((p, i) => (
          <polyline key={`l${i}`} points={p} fill="none" stroke={BOLL_LOW} strokeWidth={1.4} />
        ))}
        {polyline(model.bb.mid, xOf, yOf).map((p, i) => (
          <polyline key={`m${i}`} points={p} fill="none" stroke={BOLL_MID} strokeWidth={1.2} strokeDasharray="4 3" />
        ))}
        {polyline(price, xOf, yOf).map((p, i) => (
          <polyline key={`p${i}`} points={p} fill="none" stroke="currentColor" strokeWidth={1.6} opacity={0.85} />
        ))}
      </>
    )
  } else if (indicator === 'volume') {
    // volume bars (scaled to pane) + a thin price line in the top portion
    const vols = vis(SERIES).map((b) => b.v)
    const vmax = Math.max(...vols)
    const barW = clamp((W - padL - padR) / (n - VIS_FROM) - 1.5, 2, 10)
    const price = SERIES.map((b) => b.c)
    const plo = Math.min(...vis(price))
    const phi = Math.max(...vis(price))
    const yPrice = (v: number) => plotT + 4 + (1 - (v - plo) / (phi - plo || 1)) * (plotB - plotT) * 0.5
    body = (
      <>
        {SERIES.map((b, i) => {
          if (i < VIS_FROM) return null
          const h = (b.v / vmax) * (plotB - plotT) * 0.82
          const up = b.c >= b.o
          return (
            <rect
              key={i}
              x={xOf(i) - barW / 2}
              y={plotB - h}
              width={barW}
              height={h}
              fill={up ? UP : DOWN}
              opacity={0.55}
              rx={1}
            />
          )
        })}
        {polyline(price, xOf, yPrice).map((p, i) => (
          <polyline key={`p${i}`} points={p} fill="none" stroke="currentColor" strokeWidth={1.6} opacity={0.9} />
        ))}
      </>
    )
  } else if (indicator === 'macd') {
    const line = model.macd.line
    const sig = model.macd.signal
    const hist = line.map((v, i) => (v != null && sig[i] != null ? v - (sig[i] as number) : null))
    const all = [...vis(line), ...vis(sig), ...vis(hist)].filter((v): v is number => v != null)
    const mx = Math.max(0.1, ...all.map(Math.abs))
    const yOf = (v: number) => (plotT + plotB) / 2 - (v / mx) * ((plotB - plotT) / 2) * 0.9
    const barW = clamp((W - padL - padR) / (n - VIS_FROM) - 1.5, 2, 9)
    const zeroY = yOf(0)
    body = (
      <>
        <line x1={padL} x2={W - padR} y1={zeroY} y2={zeroY} stroke={GRID} strokeWidth={1} opacity={0.5} />
        {SERIES.map((_, i) => {
          if (i < VIS_FROM) return null
          const hv = hist[i]
          if (hv == null) return null
          const y = yOf(hv)
          return (
            <rect
              key={i}
              x={xOf(i) - barW / 2}
              y={Math.min(y, zeroY)}
              width={barW}
              height={Math.abs(y - zeroY)}
              fill={hv >= 0 ? UP : DOWN}
              opacity={0.45}
              rx={1}
            />
          )
        })}
        {polyline(line, xOf, yOf).map((p, i) => (
          <polyline key={`ml${i}`} points={p} fill="none" stroke={MACD_LINE} strokeWidth={1.5} />
        ))}
        {polyline(sig, xOf, yOf).map((p, i) => (
          <polyline key={`ms${i}`} points={p} fill="none" stroke={MACD_SIG} strokeWidth={1.5} />
        ))}
      </>
    )
  } else if (indicator === 'rsi' || indicator === 'stochastic') {
    // both ride a fixed 0–100 scale
    const yOf = (v: number) => plotB - (v / 100) * (plotB - plotT)
    const hiBand = indicator === 'rsi' ? 70 : 80
    const loBand = indicator === 'rsi' ? 30 : 20
    const zones = (
      <>
        <rect x={padL} y={plotT} width={W - padL - padR} height={yOf(hiBand) - plotT} fill={DOWN} opacity={0.05} />
        <rect x={padL} y={yOf(loBand)} width={W - padL - padR} height={plotB - yOf(loBand)} fill={UP} opacity={0.05} />
        {[hiBand, loBand].map((lv) => (
          <line
            key={lv}
            x1={padL}
            x2={W - padR}
            y1={yOf(lv)}
            y2={yOf(lv)}
            stroke={GRID}
            strokeWidth={1}
            strokeDasharray="4 3"
            opacity={0.55}
          />
        ))}
        {showLabels &&
          [hiBand, loBand].map((lv) => (
            <text key={`t${lv}`} x={W - padR + 4} y={yOf(lv) + 3.5} fontSize={10} fill={GRID}>
              {lv}
            </text>
          ))}
      </>
    )
    body =
      indicator === 'rsi' ? (
        <>
          {zones}
          <line
            x1={padL}
            x2={W - padR}
            y1={yOf(50)}
            y2={yOf(50)}
            stroke={GRID}
            strokeWidth={0.75}
            strokeDasharray="1 4"
            opacity={0.5}
          />
          {polyline(model.rsi, xOf, yOf).map((p, i) => (
            <polyline key={`r${i}`} points={p} fill="none" stroke={OSC} strokeWidth={1.7} />
          ))}
        </>
      ) : (
        <>
          {zones}
          {polyline(model.stoch.k, xOf, yOf).map((p, i) => (
            <polyline key={`k${i}`} points={p} fill="none" stroke={OSC} strokeWidth={1.7} />
          ))}
          {polyline(model.stoch.d, xOf, yOf).map((p, i) => (
            <polyline key={`d${i}`} points={p} fill="none" stroke={OSC_2} strokeWidth={1.3} />
          ))}
        </>
      )
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={`w-full text-ink ${className ?? ''}`}
      role="img"
      aria-label={`${indicator} demo chart`}
      preserveAspectRatio="none"
    >
      {body}
    </svg>
  )
}
