// A strategy setup's rules as a checklist — what the Signal Summary card lists
// under a setup so it can be verified at a glance (the annotated chart behind
// Verify on Chart draws the same rules on the bars). Labels are shared with
// components/charts/StrategyChart.tsx so both read identically.
import type { BfbMatch, BounceMatch, FsMatch, ThirtyTurnMatch } from '../types'

export const EXE_LABEL: Record<string, string> = {
  PIN: 'Pin bar',
  ICE_CREAM: 'Ice-cream bar',
  MARK_UP: 'Mark-up bar',
}
export const BOUNCE_PATTERN_LABEL: Record<string, string> = {
  PIN: 'Pin-bar reversal',
  TWO_CANDLE: '2-candle reversal',
  TRADE_THROUGH: 'Trade-through reversal',
  RECLAIM: 'Reclaim reversal',
  NEAR: 'Near-EMA bounce',
}
export const BOUNCE_CTX_LABEL: Record<string, string> = {
  STOCH_OS: 'Stochastics oversold (<30) at the reversal',
  STOCH_OB: 'Stochastics overbought (>70) at the reversal',
  MACD_OK: 'MACD (50,100,9) on side / no adverse cross <5 bars',
  STRONG_CONFIRM: 'Strong confirmation — closed beyond the reversal’s extreme, not just its body',
  // Required by the full Bounce strategy; recorded (but optional) on Basic.
  TREND_STACKED: 'Confirmed trend — EMA 18/50/100/200 stacked',
  EMA_TESTED_2X: 'EMA tested ≥2 times before',
  WAVE_TREND: 'Trend wave intact (higher lows / lower highs)',
  RISK_1_1p5_ATR: '1R within 1–1.5 ATR (ideal)',
}
export const CTX_LABEL: Record<string, string> = {
  TEST_20SMA: 'Tests 20 SMA',
  TEST_50SMA: 'Tests 50 SMA',
  TEST_100SMA: 'Tests 100 SMA',
  TEST_150SMA: 'Tests 150 SMA',
  TEST_200SMA: 'Tests 200 SMA',
  FORCE_BOTTOM: 'Force bottom',
}

/** The detector match behind a setup (GET /setup_match): one of these. */
export type SetupMatch = {
  match?: FsMatch
  bounce?: BounceMatch
  bfb?: BfbMatch
  tt?: ThirtyTurnMatch
  /** found on the setup's own signal date (else the latest signal) */
  exact?: boolean
}

/** One rule: held (true), missed (false), or an optional extra (`optional`). */
export type Rule = { label: string; ok: boolean; optional?: boolean }

const n = (v: number) => v.toFixed(2)

export function setupRules(m: SetupMatch): Rule[] {
  if (m.match) {
    const f = m.match
    return [
      { label: `Mother bar + inside bar(s): ${f.bars_used} bars (3–6)`, ok: true },
      { label: `False break under the mother low (${n(f.mother_low)} → ${n(f.strike_low)})`, ok: true },
      { label: `Bullish return into the range: ${EXE_LABEL[f.exe_bar] ?? f.exe_bar}`, ok: true },
      {
        label: f.contexts.length
          ? `Context: ${f.contexts.map((c) => CTX_LABEL[c] ?? c).join(', ')}`
          : 'Context: no 20 / 50 / 200 SMA test or force bottom',
        ok: f.valid,
      },
    ]
  }
  if (m.bounce) {
    const b = m.bounce
    const long = b.direction === 'LONG'
    const has = (c: string) => b.contexts.includes(c)
    return [
      { label: `Trend stacked: EMA 18${long ? '>' : '<'}50${long ? '>' : '<'}100${long ? '>' : '<'}200`, ok: has('TREND_STACKED') },
      { label: `${BOUNCE_PATTERN_LABEL[b.pattern] ?? b.pattern} testing the ${b.ema.replace('EMA', '')} EMA (${n(b.ema_value)})`, ok: true },
      { label: `Confirmation closed back ${long ? 'above' : 'below'} the reversal body (${b.confirm_date})`, ok: true },
      { label: stochLabel(long, b.stoch_k, b.stoch_d, has('STOCH_OS') || has('STOCH_OB')), ok: has('STOCH_OS') || has('STOCH_OB') },
      { label: BOUNCE_CTX_LABEL.MACD_OK, ok: has('MACD_OK') },
      { label: BOUNCE_CTX_LABEL.EMA_TESTED_2X, ok: has('EMA_TESTED_2X'), optional: true },
      { label: BOUNCE_CTX_LABEL.WAVE_TREND, ok: has('WAVE_TREND'), optional: true },
      { label: BOUNCE_CTX_LABEL.RISK_1_1p5_ATR, ok: has('RISK_1_1p5_ATR'), optional: true },
    ]
  }
  if (m.bfb) {
    const b = m.bfb
    const mom = (['MOM_FORCE', 'MOM_MACD', 'MOM_SAR'] as const)
      .filter((c) => b.contexts.includes(c))
      .map((c) => ({ MOM_FORCE: 'Force Index', MOM_MACD: 'MACD', MOM_SAR: 'Parabolic SAR' })[c])
    return [
      { label: `Flat-top resistance ${n(b.resistance)} tested ${b.touches}× over a ${b.base_bars}-bar base`, ok: true },
      { label: `Breakout body cleared it (${n(b.breakout_open)} → ${n(b.breakout_close)})`, ok: true },
      { label: 'Uptrend: 20 EMA > 40 EMA', ok: b.contexts.includes('UPTREND_EMA') },
      { label: `Momentum (≥1): ${mom.join(', ') || 'none'}`, ok: mom.length > 0 },
    ]
  }
  if (m.tt) {
    const t = m.tt
    return [
      { label: `Uptrend: EMA 20 > 50 > 150 (${n(t.ema20)} / ${n(t.ema50)} / ${n(t.ema150)})`, ok: true },
      { label: `Pulled back to test EMA30 (${t.touch_date})`, ok: true },
      { label: `Turn-Up Day: closed over the prior high ${n(t.prior_high)} and back above EMA30`, ok: true },
      { label: `${t.off_high_pct.toFixed(1)}% under the 52-week high (5–50%)`, ok: true },
      { label: `Volatile name: ATR ${t.atr_pct.toFixed(1)}% (≥ 4%)`, ok: t.contexts.includes('VOLATILE') || t.valid },
    ]
  }
  return []
}

/** The Bounce stochastics check in words. It passes two ways (bounce_service
 *  _stoch_ok): %K or %D in the zone (<30 long / >70 short) at the reversal, or
 *  a fresh cross OUT of that zone in the 3 bars before it. The second way can
 *  leave %K far from the zone (13 on a short), so it's named for what it is
 *  instead of "overbought — %K 13". */
export function stochLabel(long: boolean, k: number | null, d: number | null, ok: boolean): string {
  const inZone = k != null && d != null && (long ? k < 30 || d < 30 : k > 70 || d > 70)
  const kd = k != null ? ` (%K ${k.toFixed(0)}${d != null ? ` / %D ${d.toFixed(0)}` : ''})` : ''
  if (ok && !inZone) return `Stochastics turned ${long ? 'up from oversold' : 'down from overbought'} just before the reversal${kd}`
  return `Stochastics ${long ? 'oversold' : 'overbought'}${kd}`
}
