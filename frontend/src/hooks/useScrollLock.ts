import { useEffect } from 'react'

/** Freeze the page behind an overlay so the background can't scroll while a
 *  modal, drawer or lightbox is open.
 *
 *  Reference-counted: overlays stack (a Modal can open a confirm on top, a
 *  drawer can open a Modal), so the body is only unlocked once the LAST active
 *  lock releases. We also compensate for the vanished scrollbar with matching
 *  padding, so the page doesn't jump sideways when the lock engages.
 *
 *  Both <html> and <body> are locked: index.css gives them `overflow-x: clip`,
 *  which stops body's overflow from propagating to the viewport, so locking
 *  body alone left the page (the root scroller) free to scroll behind. */

let locks = 0
let prevOverflow = ''
let prevPaddingRight = ''
let prevHtmlOverflow = ''

function engage() {
  locks += 1
  if (locks > 1) return // already locked by an outer overlay
  const body = document.body
  prevOverflow = body.style.overflow
  prevPaddingRight = body.style.paddingRight
  // The scrollbar disappears with overflow:hidden; pad by its width so fixed
  // and full-width content doesn't shift.
  const gap = window.innerWidth - document.documentElement.clientWidth
  if (gap > 0) {
    const current = parseFloat(getComputedStyle(body).paddingRight) || 0
    body.style.paddingRight = `${current + gap}px`
  }
  // 'clip', not 'hidden': hidden makes <body> a scroll container, and every
  // position: sticky element (the app header, the stock page's sticky strip)
  // then sticks to the body instead of the window, jumping back to the top of
  // the page while an overlay is open. The <html> lock below is what stops the
  // page scrolling. Touch screens keep 'hidden': iOS Safari only stops the
  // page behind from scrolling when the body itself is hidden (and a phone
  // sheet covers the page behind a dim overlay anyway).
  body.style.overflow = window.matchMedia('(pointer: coarse)').matches ? 'hidden' : 'clip'
  prevHtmlOverflow = document.documentElement.style.overflow
  document.documentElement.style.overflow = 'hidden'
}

function release() {
  locks = Math.max(0, locks - 1)
  if (locks > 0) return // an outer overlay is still open
  const body = document.body
  body.style.overflow = prevOverflow
  body.style.paddingRight = prevPaddingRight
  document.documentElement.style.overflow = prevHtmlOverflow
}

/** Lock body scroll while `active` is true; releases on false/unmount. */
export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return
    engage()
    return release
  }, [active])
}
