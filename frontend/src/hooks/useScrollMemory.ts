import { useEffect } from 'react'

// Restore the window scroll position for a page across unmount / remount (e.g.
// drilling from the Screening Funnel into a stock page and back). The app swaps
// whole pages on hash navigation, so a returning page mounts fresh at scroll 0.
//
// The position is SAVED by the hash router (useHashRoute) at navigation time,
// keyed `scroll:<view>` — captured before the router's forced scroll-to-top and
// while the outgoing page is still current, which avoids the race where a scroll
// listener would save 0 as the page resets. This hook is the reader: it re-applies
// the saved offset every frame while the page's async content (scan/funnel
// results) grows it, until the target is reached, the layout settles too short,
// or a time budget elapses. `key` must match the route's `view` string.
export function useScrollMemory(key: string) {
  useEffect(() => {
    let saved = 0
    try {
      saved = Number(sessionStorage.getItem(`scroll:${key}`) || '0')
    } catch {
      /* private mode / blocked storage — nothing to restore */
    }
    if (saved <= 2) return
    return restoreScroll(saved)
  }, [key])
}

/** Scroll the window to `saved`, re-applying it every frame while the page's
 *  async content grows into it (see above). Returns a cancel function. */
export function restoreScroll(saved: number): () => void {
  {
    let raf = 0
    let aborted = false
    let tries = 0
    let stableFrames = 0
    let lastHeight = -1

    const restore = () => {
      if (aborted) return
      window.scrollTo(0, saved)
      tries += 1
      const reached = Math.abs(window.scrollY - saved) <= 2
      const height = document.documentElement.scrollHeight
      if (height === lastHeight) stableFrames += 1
      else {
        stableFrames = 0
        lastHeight = height
      }
      const maxScroll = height - window.innerHeight
      // Give up ONLY once we're sure the page is genuinely shorter than the
      // target — not merely still loading. The strategy list + funnel results
      // stream in over several hundred ms after mount, keeping the page short at
      // first, so we stay patient: wait at least ~1s (60 frames) AND see the
      // height hold steady for ~0.5s (30 frames) before concluding it's short.
      const settledShort = maxScroll < saved - 2 && stableFrames >= 30 && tries >= 60
      if (!reached && !settledShort && tries < 300) {
        raf = requestAnimationFrame(restore)
      }
    }
    raf = requestAnimationFrame(restore)

    // If the user scrolls themselves while we're still restoring, their intent
    // wins — stop re-applying so we never fight them.
    const abort = () => {
      aborted = true
      if (raf) cancelAnimationFrame(raf)
    }
    window.addEventListener('wheel', abort, { passive: true })
    window.addEventListener('touchmove', abort, { passive: true })
    window.addEventListener('keydown', abort)
    return () => {
      aborted = true
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('wheel', abort)
      window.removeEventListener('touchmove', abort)
      window.removeEventListener('keydown', abort)
    }
  }
}
