import type { FinancialSeries } from '../types'

/** moomoo sometimes ships a broken quarter (TSM 2026/Q3: every line ~3,000x
 *  too big). The server drops it (fundamentals_service.drop_bad_periods, same
 *  rule: 50x away from the quarters beside it); this also cleans a copy the
 *  browser saved before that fix. Real growth (ASTS 1.2M -> 14.7M -> 54.3M)
 *  moves step by step and is kept. */
const STEP = 50
const off = (v: number, n: number | undefined) => !!n && n > 0 && (v > n * STEP || v < n / STEP)

export function dropBadPeriods(data: FinancialSeries | null): FinancialSeries | null {
  if (!data) return data
  const pos = (data.metrics?.revenue ?? []).filter((r): r is typeof r & { value: number } => r.value != null && r.value > 0)
  const bad = new Set<string>()
  pos.forEach((r, i) => {
    const sides = [pos[i - 1]?.value, pos[i + 1]?.value].filter((n): n is number => !!n)
    if (sides.length && sides.every((n) => off(r.value, n))) bad.add(r.period)
  })
  if (!bad.size) return data
  return {
    ...data,
    periods: data.periods.filter((p) => !bad.has(p)),
    metrics: Object.fromEntries(Object.entries(data.metrics).map(([k, rows]) => [k, rows.filter((r) => !bad.has(r.period))])),
  }
}
