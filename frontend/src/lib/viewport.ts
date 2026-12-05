import { useSyncExternalStore } from 'react'

/* Is this a phone-sized viewport?
 *
 * Layout itself should reflow with CSS — container queries where a panel's own
 * width is what matters (see `@container/stock`), breakpoints otherwise. This
 * is for the cases CSS can't express: passing a *different prop* to a component
 * because the phone build of it should behave differently, not just look
 * different. The chart is the motivating case — on a phone it drops to its lite
 * mode and a shorter frame, which is a prop, not a class.
 *
 * Reach for a Tailwind breakpoint first; only use this when a prop has to change.
 */

// Tailwind's `md` (768px): below it the chart's MA / indicator / drawing rows
// have nowhere to go, which is the line this hook actually draws.
const COMPACT_MAX = 767

const mq = () => window.matchMedia(`(max-width: ${COMPACT_MAX}px)`)

function subscribe(cb: () => void) {
  const m = mq()
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}

const snapshot = () => mq().matches

/** True on phone-width viewports. Server/SSR-safe default: false (desktop). */
export function useIsCompact(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
