// Oscillator math for the strategy-chart criteria sub-panel — Stochastics
// (5,3,3) and MACD. Ported 1:1 from the backend (`bounce_service.py`
// `stochastic` / `macd_series` / `ema_series`) so the panel shows exactly the
// values the detector judged the STOCH_OS / MACD_OK criteria on.

import { emaSeries } from './sma'

export interface OhlcBar {
  h: number
  l: number
  c: number
}

/** SMA over a series that may contain nulls; a window with any null → null. */
function smaOf(vals: (number | null)[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(vals.length).fill(null)
  for (let i = 0; i < vals.length; i++) {
    if (i + 1 < n) continue
    const seg = vals.slice(i - n + 1, i + 1)
    if (seg.every((v) => v != null)) out[i] = (seg as number[]).reduce((a, b) => a + b, 0) / n
  }
  return out
}

/** Slow stochastic (5,3,3): raw %K over `kPeriod`, smoothed by `kSmooth`;
 *  %D = SMA(`dSmooth`) of %K. Returns { k, d } aligned to `bars`. */
export function stochastic(
  bars: OhlcBar[],
  kPeriod = 5,
  kSmooth = 3,
  dSmooth = 3,
): { k: (number | null)[]; d: (number | null)[] } {
  const n = bars.length
  const raw: (number | null)[] = new Array(n).fill(null)
  for (let i = kPeriod - 1; i < n; i++) {
    const seg = bars.slice(i - kPeriod + 1, i + 1)
    const hh = Math.max(...seg.map((b) => b.h))
    const ll = Math.min(...seg.map((b) => b.l))
    raw[i] = hh === ll ? 50 : ((bars[i].c - ll) / (hh - ll)) * 100
  }
  const k = smaOf(raw, kSmooth)
  const d = smaOf(k, dSmooth)
  return { k, d }
}

/** MACD: line = EMA(fast) − EMA(slow); signal = EMA(signal) of the line,
 *  seeded on the first `signal` non-null line values (matches the backend). */
export function macd(
  closes: number[],
  fast = 50,
  slow = 100,
  signal = 9,
): { line: (number | null)[]; signal: (number | null)[] } {
  const ef = emaSeries(closes, fast)
  const es = emaSeries(closes, slow)
  const line: (number | null)[] = closes.map((_, i) =>
    ef[i] != null && es[i] != null ? (ef[i] as number) - (es[i] as number) : null,
  )
  const sig: (number | null)[] = new Array(closes.length).fill(null)
  const vals = line.map((v, i) => [i, v] as const).filter(([, v]) => v != null) as [number, number][]
  if (vals.length >= signal) {
    const k = 2 / (signal + 1)
    const seedIdx = vals[signal - 1][0]
    let prev = vals.slice(0, signal).reduce((a, [, v]) => a + v, 0) / signal
    sig[seedIdx] = prev
    for (let i = seedIdx + 1; i < line.length; i++) {
      if (line[i] == null) continue
      prev = (line[i] as number) * k + prev * (1 - k)
      sig[i] = prev
    }
  }
  return { line, signal: sig }
}

/** Wilder's RSI over `period` (standard 14). Seeds with a simple average of the
 *  first `period` gains/losses, then smooths Wilder-style. Aligned to `closes`;
 *  the first `period` values are null (no average yet). */
export function rsi(closes: number[], period = 14): (number | null)[] {
  const n = closes.length
  const out: (number | null)[] = new Array(n).fill(null)
  if (n < period + 1) return out
  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const ch = closes[i] - closes[i - 1]
    if (ch >= 0) gain += ch
    else loss -= ch
  }
  let avgG = gain / period
  let avgL = loss / period
  out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL)
  for (let i = period + 1; i < n; i++) {
    const ch = closes[i] - closes[i - 1]
    const g = ch > 0 ? ch : 0
    const l = ch < 0 ? -ch : 0
    avgG = (avgG * (period - 1) + g) / period
    avgL = (avgL * (period - 1) + l) / period
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL)
  }
  return out
}

/** Bollinger Bands: middle = SMA(`period`), upper/lower = middle ± `mult`·σ
 *  (population standard deviation over the same window). Aligned to `closes`. */
export function bollinger(
  closes: number[],
  period = 20,
  mult = 2,
): { mid: (number | null)[]; upper: (number | null)[]; lower: (number | null)[] } {
  const n = closes.length
  const mid: (number | null)[] = new Array(n).fill(null)
  const upper: (number | null)[] = new Array(n).fill(null)
  const lower: (number | null)[] = new Array(n).fill(null)
  for (let i = period - 1; i < n; i++) {
    const seg = closes.slice(i - period + 1, i + 1)
    const m = seg.reduce((a, b) => a + b, 0) / period
    const variance = seg.reduce((a, b) => a + (b - m) * (b - m), 0) / period
    const sd = Math.sqrt(variance)
    mid[i] = m
    upper[i] = m + mult * sd
    lower[i] = m - mult * sd
  }
  return { mid, upper, lower }
}
