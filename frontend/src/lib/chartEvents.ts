// A level added from outside the chart (a source's level chip: "Set alert" /
// "Add line to chart") tells every open chart of that ticker to re-read its
// lines and alerts at once, then brings the chart into view: the stock page's
// own chart scrolls into view; anywhere else the pop-up chart opens.
const EVT = 'chart-level-added'
const OPEN = 'open-stock-chart'

export type LevelAdded = { code: string; what: 'alert' | 'line' }

export function onLevelAdded(fn: (d: LevelAdded) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<LevelAdded>).detail)
  window.addEventListener(EVT, h)
  return () => window.removeEventListener(EVT, h)
}

export function onOpenChart(fn: (code: string) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<string>).detail)
  window.addEventListener(OPEN, h)
  return () => window.removeEventListener(OPEN, h)
}

/** A line a level chip is saving right now. Saving also arms its moomoo alert,
 *  which takes a few seconds, so the chart draws this draft at once (and a
 *  chart that opens meanwhile picks it up from here) instead of waiting. */
export type LineDraft = { code: string; price: number; color: string; style: string; label: string; origin?: unknown }
const PENDING = 'chart-line-pending'
const pending = new Map<string, LineDraft[]>()
const keyOf = (code: string) => code.toUpperCase()

export function pendingLines(code: string): LineDraft[] {
  return pending.get(keyOf(code)) ?? []
}

export function onLinePending(fn: (d: LineDraft) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<LineDraft>).detail)
  window.addEventListener(PENDING, h)
  return () => window.removeEventListener(PENDING, h)
}

/** Show the draft on every open chart of the ticker now, and bring the chart into view. */
export function linePending(d: LineDraft) {
  pending.set(keyOf(d.code), [...pendingLines(d.code), d])
  window.dispatchEvent(new CustomEvent<LineDraft>(PENDING, { detail: d }))
  showChart(d.code)
}

/** The save finished (or failed): drop the draft; the charts re-read the real lines. */
export function lineSettled(code: string) {
  pending.delete(keyOf(code))
  window.dispatchEvent(new CustomEvent<LevelAdded>(EVT, { detail: { code, what: 'line' } }))
}

function showChart(code: string) {
  // offsetParent: skip the hidden stock page App keeps behind the current one
  const el = [...document.querySelectorAll<HTMLElement>(`[data-page-chart="${CSS.escape(code)}"]`)].find((e) => e.offsetParent !== null)
  if (el && el.offsetParent !== null) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  else window.dispatchEvent(new CustomEvent<string>(OPEN, { detail: code }))
}

/** Announce the new level, then scroll to this ticker's page chart or open the pop-up. */
export function levelAdded(code: string, what: 'alert' | 'line') {
  window.dispatchEvent(new CustomEvent<LevelAdded>(EVT, { detail: { code, what } }))
  // offsetParent: skip the hidden stock page App keeps behind the current one
  const el = [...document.querySelectorAll<HTMLElement>(`[data-page-chart="${CSS.escape(code)}"]`)].find((e) => e.offsetParent !== null)
  if (el && el.offsetParent !== null) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  else window.dispatchEvent(new CustomEvent<string>(OPEN, { detail: code }))
}
