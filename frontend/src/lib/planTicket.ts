import type { TicketRequest } from './orderTicket'
import type { VideoPlan } from '../types'

/** First number in a level string ("128-130", "~$95"): the presenters write
 *  levels as text, so only a clean leading number is used to prefill. */
export const firstNum = (v: string | null | undefined) => {
  const m = (v ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : null
}

const withMkt = (code: string) => (code.includes('.') ? code : `US.${code}`)

/** A video / post's named levels as a paper-ticket request: entry (or the
 *  support), stop, and the resistance (support, for a bearish call) as the
 *  target. Null when no entry can be read. */
export function planTicket(plan: VideoPlan, channel: string | null): TicketRequest | null {
  const entry = firstNum(plan.entry) ?? firstNum(plan.support)
  if (entry == null) return null
  const long = plan.stance !== 'bearish'
  return {
    code: withMkt(plan.code),
    side: long ? 'BUY' : 'SELL',
    source: 'insight',
    sourceRef: channel,
    plan: {
      long,
      entry,
      stop: firstNum(plan.stop),
      target: long ? firstNum(plan.resistance) : firstNum(plan.support),
    },
    context: channel ? `${channel}'s levels` : "the video's levels",
  }
}
