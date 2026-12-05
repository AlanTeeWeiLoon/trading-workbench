// The Financial Terms guide: every term, in group order, with lookups and the
// search the Learn → Financial Terms tab uses.
import { ANALYST_TERMS, TRADING_TERMS } from './trading'
import { GROWTH_TERMS, HEALTH_TERMS, SHARE_TERMS } from './health'
import { PROFIT_TERMS, VALUATION_TERMS } from './valuation'
import { RETURN_TERMS } from './returns'
import { CHART_TERMS, ORDER_TERMS, RISK_TERMS } from './orders'
import { TERM_GROUPS, type Term, type TermGroup } from './types'

export * from './types'

export const TERMS: Term[] = [
  ...VALUATION_TERMS,
  ...PROFIT_TERMS,
  ...GROWTH_TERMS,
  ...HEALTH_TERMS,
  ...SHARE_TERMS,
  ...ANALYST_TERMS,
  ...CHART_TERMS,
  ...ORDER_TERMS,
  ...RISK_TERMS,
  ...TRADING_TERMS,
  ...RETURN_TERMS,
]

const BY_KEY = new Map(TERMS.map((t) => [t.key, t]))
export const termByKey = (key: string): Term | undefined => BY_KEY.get(key)

/** The term that explains a Profile Key Metric (lib/profileMetrics.ts id). */
const BY_METRIC = new Map(TERMS.flatMap((t) => (t.metrics ?? []).map((m) => [m, t] as const)))
export const termForMetric = (metricId: string): Term | undefined => BY_METRIC.get(metricId)

export const termsInGroup = (g: TermGroup) => TERMS.filter((t) => t.group === g)
export const groupOf = (g: TermGroup) => TERM_GROUPS.find((x) => x.key === g)!

/** Every term matching all the words of `q` (English, Chinese, abbreviation,
 *  aliases, the one-liner), best name matches first. */
export function searchTerms(q: string): Term[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return TERMS
  const scored: { t: Term; s: number }[] = []
  for (const t of TERMS) {
    const name = [t.name, t.zh, t.abbr ?? '', ...(t.aliases ?? [])].join(' ').toLowerCase()
    const body = [t.oneLine.en, t.oneLine.zh, t.meaning.en, t.meaning.zh].join(' ').toLowerCase()
    let s = 0
    let all = true
    for (const w of words) {
      if (name.includes(w)) s += (t.abbr ?? '').toLowerCase() === w ? 10 : 5
      else if (body.includes(w)) s += 1
      else {
        all = false
        break
      }
    }
    if (all) scored.push({ t, s })
  }
  return scored.sort((a, b) => b.s - a.s).map((x) => x.t)
}
