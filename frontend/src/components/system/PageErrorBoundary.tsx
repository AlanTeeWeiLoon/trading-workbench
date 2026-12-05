import { Component, type ErrorInfo, type ReactNode } from 'react'
import { topUpCache, useBackendUp } from '../../lib/pwa'

/* Why this exists: without it, a phone offline shows a BLACK SCREEN.
 *
 * Every route except the dashboard is a lazy chunk (see App.tsx). When one
 * fails to load, React.lazy throws during render — and an uncaught render
 * error in React 19 unmounts the ENTIRE root. `<div id="root">` empties and
 * what's left on screen is the page background, which in this theme is very
 * nearly black. The app hadn't crashed in any visible way; it had been
 * deleted, with nothing left to say so.
 *
 * That made the real cause (a per-route chunk that never got precached after a
 * deploy — see lib/pwa.ts) undiagnosable from the phone, where there is no
 * console to read. So the boundary is placed around the ROUTE rather than the
 * whole app: the header, the offline banner and the nav all survive, and you
 * can navigate straight out of a broken page.
 *
 * Resetting is handled by placement, not by a prop: this sits inside the
 * route-keyed <div> in App.tsx, so any navigation remounts the boundary with
 * clean state. */

/** Chrome: "Failed to fetch dynamically imported module: <url>".
 *  Safari (the one that matters here): "Importing a module script failed."
 *  Firefox: "error loading dynamically imported module". */
const CHUNK_ERROR =
  /dynamically imported module|Importing a module script failed|error loading dynamically/i

type Props = {
  children: ReactNode
  /** Supplied when the subtree is a panel rather than the route — the
   *  Quick-view drawer, say, where "Go to Dashboard" would navigate the page
   *  behind the panel and leave the broken panel sitting on top of it. */
  onDismiss?: () => void
}
type State = { error: Error | null }

export class PageErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // No console on a Home Screen app, so leave a trace where it can be read
    // if it's ever needed from the desktop.
    console.error('[page]', error, info.componentStack)
    // A chunk that wouldn't load IS an incomplete precache, so ask the worker
    // to fill the gap now. If the PC is reachable this finishes in seconds and
    // "Try Again" then works; if it isn't, it fails quietly and the message
    // below is already the right one.
    if (CHUNK_ERROR.test(error.message)) void topUpCache()
  }

  render() {
    if (!this.state.error) return this.props.children
    return <PageErrorCard error={this.state.error} onDismiss={this.props.onDismiss} />
  }
}

function PageErrorCard({ error, onDismiss }: { error: Error; onDismiss?: () => void }) {
  const backendUp = useBackendUp()
  const isChunk = CHUNK_ERROR.test(error.message)

  return (
    <div className="py-10">
      <div className="mx-auto max-w-md rounded-xl border border-edge bg-surface p-5 text-center">
        <p className="text-sm font-semibold text-ink">
          {isChunk ? "This page isn't saved for offline yet" : 'Something went wrong on this page'}
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
          {isChunk
            ? backendUp
              ? 'Fetching it now — try again in a moment.'
              : "It was never downloaded while the PC was awake, so there's no copy to open. Reconnect once with the PC awake and it will be saved for next time."
            : 'The rest of the app is fine — go back to the dashboard, or try loading this page again.'}
        </p>

        <div className="mt-4 flex items-center justify-center gap-2">
          {/* A full reload, not a re-render, and deliberately so: React.lazy
              caches a rejected import permanently, and the browser's module
              map does the same, so re-rendering this route would re-throw the
              identical error forever. Reloading is what clears both — and it
              works offline, because the worker serves index.html from cache. */}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
          >
            Try Again
          </button>
          <button
            type="button"
            onClick={() => {
              if (onDismiss) onDismiss()
              else window.location.hash = '#/'
            }}
            className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
          >
            {onDismiss ? 'Close' : 'Go to Dashboard'}
          </button>
        </div>

        {/* The phone has no console, so the actual message has to be reachable
            from the screen — collapsed, because it's for diagnosis only. */}
        <details className="mt-4 text-left">
          <summary className="cursor-pointer text-[11px] text-ink-muted">Details</summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words text-[11px] text-ink-muted">
            {error.message || String(error)}
          </pre>
        </details>
      </div>
    </div>
  )
}
