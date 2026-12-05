import { Suspense, lazy, useCallback, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import {
  closeStockPeek,
  paintPeekWidth,
  setPeekDragging,
  setStockPeekWidth,
  useCanDock,
  useStockPeek,
} from '../../lib/stockPeek'
import { GoLink } from '../ui/GoLink'
/* Lazy, and that is the whole point of the drawer being cheap: this component
 * is mounted app-wide by App.tsx, so importing StockPage statically linked the
 * entire stock-detail page — charts, financials, scorecard, news — into the
 * ENTRY bundle for every visitor, defeating the lazy() in App.tsx and the
 * INEFFECTIVE_DYNAMIC_IMPORT warning rollup printed on every build. The page is
 * only rendered once a Quick view is actually opened, so it can arrive then. */
const StockPage = lazy(() =>
  import('../pages/StockPage').then((m) => ({ default: m.StockPage })),
)
import { PageErrorBoundary } from '../system/PageErrorBoundary'
import { useScrollLock } from '../../hooks/useScrollLock'

/** Quick view — the "Behavior B" side of TickerLink: a stock's full detail
 *  page beside whatever you were reading, so checking a chart never costs your
 *  scroll position.
 *
 *  On a wide screen it DOCKS: App pads the shell by exactly this width, so the
 *  page reflows into the remaining space rather than being covered — both
 *  halves stay readable and clickable at once, and the left edge can be
 *  dragged to rebalance them. Narrow screens have no room for two columns, so
 *  it falls back to an overlay with a backdrop.
 *
 *  Portaled to <body>: the sticky header's backdrop-blur makes it a CSS
 *  containing block, which would trap a merely-`fixed` panel inside the header
 *  (see DailyTasks for the same fix). Mounted once at the App root. */
export function StockPeekDrawer() {
  const { target } = useStockPeek()
  const canDock = useCanDock()
  const open = target != null
  const docked = open && canDock
  const dragging = useRef(false)
  // Latest pointer position, applied once per animation frame. Without this a
  // fast drag fires far more pointermove events than the screen can paint.
  const pendingX = useRef(0)
  const frame = useRef(0)
  const body = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeStockPeek()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // Drag the left edge to rebalance the split. Pointer capture keeps the drag
  // alive over the page beneath; each frame only writes the --peek-w CSS
  // variable (no React render), and the final width is committed on drop.
  const onDragStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragging.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    setPeekDragging(true)
    // Freeze the content at its current width for the duration of the drag.
    // Otherwise every frame re-lays-out the whole stock page — and Recharts
    // rebuilds hundreds of SVG nodes per chart, which is what made dragging
    // stutter. The content snaps to the new width once on drop.
    if (body.current) body.current.style.width = `${body.current.offsetWidth}px`
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [])

  const onDragMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    pendingX.current = e.clientX
    if (frame.current) return // a repaint is already queued for this frame
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      paintPeekWidth(window.innerWidth - pendingX.current)
    })
  }, [])

  const onDragEnd = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    dragging.current = false
    if (frame.current) {
      cancelAnimationFrame(frame.current)
      frame.current = 0
    }
    e.currentTarget.releasePointerCapture(e.pointerId)
    setPeekDragging(false)
    if (body.current) body.current.style.width = '' // unfreeze → one reflow
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    setStockPeekWidth(window.innerWidth - e.clientX) // paint + store + persist
  }, [])

  // Never leave the drag styles stuck if the panel unmounts mid-drag.
  useEffect(() => () => setPeekDragging(false), [])

  // Lock the page behind the drawer only in OVERLAY mode — a docked panel
  // shares the screen with the page, which must stay scrollable.
  useScrollLock(open && !canDock)

  // Overlay mode: the phone's Back (button or edge swipe) closes the drawer
  // rather than leaving the page under it. Opening pushes a same-URL history
  // entry (no hashchange, so the router ignores it); Back pops it -> close. A
  // close by ✕ / backdrop / Esc pops our entry so it doesn't linger.
  const overlayOpen = open && !canDock
  const leaving = useRef(false)
  useEffect(() => {
    if (!overlayOpen) return
    history.pushState({ ...(history.state ?? {}), peek: true }, '')
    let popped = false
    const onPop = () => {
      popped = true
      closeStockPeek()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      // not when leaving via "Open full page": a back() there would undo it
      if (!popped && !leaving.current && history.state?.peek) history.back()
      leaving.current = false
    }
  }, [overlayOpen])

  // Overlay mode: a swipe to the right closes it — started on the header or
  // within the panel's left edge, so the chart's own sideways pan (swipe =
  // scroll the bars) never closes the drawer by accident.
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (docked) return
    const t = e.touches[0]
    const left = e.currentTarget.getBoundingClientRect().left
    const onHeader = !!(e.target as HTMLElement).closest('[data-peek-header]')
    swipe.current = onHeader || t.clientX - left < 28 ? { x: t.clientX, y: t.clientY } : null
  }
  const onTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const s = swipe.current
    swipe.current = null
    if (!s) return
    const t = e.changedTouches[0]
    const dx = t.clientX - s.x
    if (dx > 70 && Math.abs(t.clientY - s.y) < dx * 0.6) closeStockPeek()
  }

  return createPortal(
    <>
      {/* Backdrop only in overlay mode — a docked panel must leave the page
          beneath fully interactive. */}
      <div
        onClick={closeStockPeek}
        aria-hidden
        className={`fixed inset-0 bg-black/40 transition-opacity ${canDock ? 'z-20' : 'z-[45]'} ${
          open && !canDock ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      <aside
        aria-hidden={!open}
        aria-label="Stock quick view"
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        style={{ width: docked ? 'var(--peek-w)' : undefined }}
        // Overlay (narrow screens) sits ABOVE the phone tab bar (z-40), and on a
        // phone takes the full width — a 94vw panel left a sliver to tap out.
        className={`peek-panel fixed right-0 top-0 flex h-full flex-col border-l border-hairline bg-page shadow-2xl transition-transform duration-200 ${
          docked ? 'z-30' : 'z-50 w-full sm:w-[46rem] sm:max-w-[94vw]'
        } ${open ? 'translate-x-0' : 'pointer-events-none translate-x-full'}`}
      >
        {/* Resize handle (docked only): a hairline that thickens on hover. */}
        {docked && (
          <div
            onPointerDown={onDragStart}
            onPointerMove={onDragMove}
            onPointerUp={onDragEnd}
            onPointerCancel={onDragEnd}
            title="Drag to resize"
            className="group absolute left-0 top-0 z-10 h-full w-1.5 -translate-x-1/2 cursor-col-resize"
          >
            <div className="mx-auto h-full w-px bg-transparent transition-colors group-hover:bg-ink-muted" />
          </div>
        )}

        {/* clears the iPhone status bar / notch, which hid the ✕ before */}
        <div
          data-peek-header
          className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-2.5 sm:px-5 sm:py-3.5"
          style={docked ? undefined : { paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}
        >
          <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-ink-2">
            <span className="shrink-0 rounded-full border border-edge px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-ink-muted">
              Quick view
            </span>
            <span className="truncate">{target && displayCode(target.code)}</span>
          </h3>
          <div className="flex shrink-0 items-center gap-2">
            {target && (
              // Behavior A from here: a discoverable, explicit way to redirect
              // (real navigation) for anyone who'd rather not learn the
              // Ctrl/Cmd+click shortcut on the ticker itself.
              <GoLink
                href={stockHref(target.code, target.account)}
                onClick={() => {
                  leaving.current = true
                  closeStockPeek()
                }}
                title="Open this as the full page"
                size="md"
              >
                Open Full Page
              </GoLink>
            )}
            {/* a real 40px tap target on a phone (it was a bare ✕ glyph) */}
            <button
              type="button"
              onClick={closeStockPeek}
              title="Close (Esc)"
              aria-label="Close quick view"
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-edge text-base text-ink-2 hover:text-ink sm:h-auto sm:w-auto sm:border-0 sm:px-1.5 sm:text-ink-muted"
            >
              ✕
            </button>
          </div>
        </div>
        {/* Unmounted while closed: StockPage polls several endpoints, and this
            way none of that runs (or spends moomoo quota) in the background. */}
        <div
          ref={body}
          className="flex-1 overflow-auto px-4 py-4 sm:px-5"
          style={docked ? undefined : { paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
        >
          {/* The drawer is rendered OUTSIDE the route boundary in App.tsx, so it
              needs its own: a chunk that will not load here would otherwise
              unmount the whole app from behind the panel. */}
          {target && (
            <PageErrorBoundary onDismiss={closeStockPeek}>
              <Suspense
                fallback={<div className="py-10 text-center text-sm text-ink-muted">Loading…</div>}
              >
                <StockPage code={target.code} account={target.account} embedded />
              </Suspense>
            </PageErrorBoundary>
          )}
        </div>
      </aside>
    </>,
    document.body,
  )
}
