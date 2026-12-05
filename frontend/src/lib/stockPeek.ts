import { useSyncExternalStore } from 'react'
import type { Account } from '../types'
import { tradableCode } from './format'

// Stock Peek — a tiny global store (same pattern as toast.tsx / backtestStore)
// so any component, anywhere, can open the stock detail view WITHOUT
// navigating away from the page it's on. `<StockPeekDrawer/>` renders the
// panel once at the App root; `openStockPeek(...)` can be called from any
// ticker link. See components/ui/TickerLink.tsx for the click contract this
// exists to support.
//
// On a wide screen the panel is DOCKED: the app shell gets padded by exactly
// its width, so the page reflows beside it instead of being covered — you can
// read the summary and the chart at the same time. Below DOCK_MIN_VIEWPORT
// there isn't room for two columns, so it falls back to an overlay.

export interface StockPeekTarget {
  code: string
  account: Account
}

// The drag bounds are computed from the screen, not fixed, so the panel can
// never be dragged so narrow its content breaks (nor so wide the page beside it
// is crushed). `MIN_FLOOR` is the smallest width at which the (now responsive)
// panels still lay out cleanly; the min scales up a little on big monitors so
// the drawer stays usefully wide, and the max always leaves `PAGE_MIN` of page.
const MIN_FLOOR = 400 // never allow narrower than this — content starts to break
const MIN_CAP = 560 // …but don't force a min so wide it's annoying on huge screens
const MAX_CAP = 1100
const PAGE_MIN = 460 // keep at least this much page visible beside a docked panel
const DEFAULT_WIDTH = 620
const WIDTH_KEY = 'peek.width'

/** Narrower than this and docking would squeeze the page too hard — overlay. */
export const DOCK_MIN_VIEWPORT = 1180

/** Smallest width the panel may be dragged to, scaled to the screen. Exposed so
 *  the drawer can hint the floor (e.g. stop the resize handle). */
export function minPeekWidth(vw = window.innerWidth): number {
  return Math.round(Math.min(MIN_CAP, Math.max(MIN_FLOOR, vw * 0.24)))
}
/** Widest the panel may be dragged to — never crushing the page beside it. */
export function maxPeekWidth(vw = window.innerWidth): number {
  return Math.round(Math.max(minPeekWidth(vw), Math.min(MAX_CAP, vw - PAGE_MIN)))
}

const clampWidth = (px: number) =>
  Math.min(maxPeekWidth(), Math.max(minPeekWidth(), Math.round(px)))

function loadWidth(): number {
  try {
    const raw = localStorage.getItem(WIDTH_KEY)
    return raw ? clampWidth(Number(raw)) || DEFAULT_WIDTH : DEFAULT_WIDTH
  } catch {
    return DEFAULT_WIDTH
  }
}

export interface PeekState {
  target: StockPeekTarget | null
  width: number
}

let state: PeekState = { target: null, width: loadWidth() }
const listeners = new Set<() => void>()

// Seed the CSS variable before first paint so the panel opens at the
// remembered width instead of flashing at the default.
document.documentElement.style.setProperty('--peek-w', `${state.width}px`)

// The bounds are screen-relative, so a window resize can invalidate the current
// width — re-clamp it (and refresh the CSS var) whenever the viewport changes.
window.addEventListener('resize', () => {
  const w = clampWidth(state.width)
  if (w !== state.width) setStockPeekWidth(w)
  else paintPeekWidth(w)
})

function set(patch: Partial<PeekState>) {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

export function openStockPeek(code: string, account: Account) {
  set({ target: { code: tradableCode(code), account } })
}

export function closeStockPeek() {
  set({ target: null })
}

// The panel width is published as a CSS variable rather than a React prop:
// the drawer and the app-shell padding both read `var(--peek-w)`, so a drag
// can repaint at full frame rate by touching one style property, with NO React
// re-render of the (chart-heavy) stock page on every pointermove. React state
// is only updated once, on drop.

/** Paint a width immediately — the hot path during a drag. */
export function paintPeekWidth(px: number) {
  document.documentElement.style.setProperty('--peek-w', `${clampWidth(px)}px`)
}

/** Commit a width: repaint, store it, and persist it. Called on drop. */
export function setStockPeekWidth(px: number) {
  const width = clampWidth(px)
  paintPeekWidth(width)
  set({ width })
  try {
    localStorage.setItem(WIDTH_KEY, String(width))
  } catch {
    // best-effort
  }
}

/** Suspend the layout transitions that would otherwise lag a drag by 200 ms. */
export function setPeekDragging(on: boolean) {
  document.documentElement.classList.toggle('peek-dragging', on)
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const getSnapshot = () => state

export function useStockPeek(): PeekState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

// ---- viewport: is there room to dock the panel beside the page? ----

const mq = () => window.matchMedia(`(min-width: ${DOCK_MIN_VIEWPORT}px)`)

function subscribeViewport(cb: () => void) {
  const m = mq()
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const viewportSnapshot = () => mq().matches

export function useCanDock(): boolean {
  return useSyncExternalStore(subscribeViewport, viewportSnapshot, () => true)
}
