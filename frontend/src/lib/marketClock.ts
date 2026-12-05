// The US session, for pacing live reads. Prices only move from the 4:00 ET
// pre-market to the 20:00 ET after-hours close on a weekday. Outside that,
// re-reading quotes every minute just spends moomoo calls on numbers that
// can't have changed, and from Singapore that's most of the day.

/** True from 04:00 to 20:00 New York time, Monday to Friday. */
export function usTradingNow(now = new Date()): boolean {
  const ny = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }))
  const d = ny.getDay()
  const m = ny.getHours() * 60 + ny.getMinutes()
  return d >= 1 && d <= 5 && m >= 240 && m < 1200
}

/** A poll interval that is `liveMs` while the US session is on and `closedMs`
 *  (default 15 min) while it's shut. Make one at MODULE scope and pass it to
 *  usePolling: a new function each render would restart the poller. */
export const marketPaced = (liveMs: number, closedMs = 15 * 60_000) => () => (usTradingNow() ? liveMs : closedMs)

/** The usual live-quote pace: every minute in session, every 15 min outside. */
export const QUOTE_POLL = marketPaced(60_000)
