import { useEffect, useRef, type RefObject } from 'react'

/** A phone bottom sheet's touch behaviour (Lens, Signal Summary, Orders, Daily
 *  Review): the page behind never scrolls (iOS ignores body overflow:hidden),
 *  and the sheet drags down to close from any `[data-sheet-handle]` (its grab
 *  bar / header) or the backdrop, or from its scrolling body once that's
 *  scrolled to the top. The scrolling body is `scroller`, or any
 *  `[data-sheet-scroll]` element (a sheet whose body swaps, like Daily Review's
 *  Review mode). `active` = open AND shown as a sheet (the caller knows its own
 *  breakpoint). Native non-passive listeners — React touch handlers are passive
 *  and can't stop the page. A sheet that stays mounted while closed gets its
 *  inline transform cleared after it closes, so its own classes take over. */
export function useSheetGestures(
  active: boolean,
  overlay: RefObject<HTMLDivElement | null>,
  sheet: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLDivElement | null>,
  onClose: () => void,
) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const box = overlay.current
    if (!active || !box) return
    let y0 = 0
    let t0 = 0
    let dy = 0
    let canDrag = false
    let dragging = false
    const inside = (el: Element | null | undefined, t: EventTarget | null) => !!el && t instanceof Node && el.contains(t)
    // the scroll area a touch is in: a [data-sheet-scroll] element, else `scroller`
    const scrollOf = (t: EventTarget | null) => {
      const tagged = t instanceof Element ? t.closest<HTMLElement>('[data-sheet-scroll]') : null
      return tagged && inside(sheet.current, tagged) ? tagged : inside(scroller.current, t) ? scroller.current : null
    }
    const onHandle = (t: EventTarget | null) => {
      const h = t instanceof Element ? t.closest('[data-sheet-handle]') : null
      return !!h && inside(sheet.current, h)
    }
    const onStart = (e: TouchEvent) => {
      y0 = e.touches[0].clientY
      t0 = performance.now()
      dy = 0
      dragging = false
      const sc = scrollOf(e.target)
      canDrag = onHandle(e.target) || !inside(sheet.current, e.target) || (!!sc && sc.scrollTop <= 0)
    }
    const onMove = (e: TouchEvent) => {
      const el = sheet.current
      if (!el) return
      dy = e.touches[0].clientY - y0
      if (!dragging && canDrag && dy > 6 && !(document.activeElement instanceof HTMLInputElement)) {
        dragging = true
        el.style.transition = 'none'
      }
      if (dragging) {
        e.preventDefault()
        el.style.transform = `translateY(${Math.max(0, dy)}px)`
        return
      }
      // only the sheet's scroll area and chip rows may scroll; never the page behind
      const t = e.target as Element
      if (!scrollOf(t) && !t.closest?.('.overflow-x-auto')) e.preventDefault()
    }
    const onEnd = () => {
      const el = sheet.current
      if (!el || !dragging) return
      dragging = false
      const fast = dy > 40 && dy / Math.max(1, performance.now() - t0) > 0.6
      el.style.transition = 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)'
      if (dy > 120 || fast) {
        el.style.transform = 'translateY(100%)'
        window.setTimeout(() => {
          close.current()
          // once React has applied the closed state (a sheet that stays mounted)
          window.setTimeout(() => {
            el.style.transition = ''
            el.style.transform = ''
          }, 60)
        }, 200)
      } else {
        el.style.transform = 'translateY(0)'
        window.setTimeout(() => {
          el.style.transition = ''
          el.style.transform = ''
        }, 230)
      }
    }
    box.addEventListener('touchstart', onStart, { passive: true })
    box.addEventListener('touchmove', onMove, { passive: false })
    box.addEventListener('touchend', onEnd)
    box.addEventListener('touchcancel', onEnd)
    return () => {
      box.removeEventListener('touchstart', onStart)
      box.removeEventListener('touchmove', onMove)
      box.removeEventListener('touchend', onEnd)
      box.removeEventListener('touchcancel', onEnd)
    }
  }, [active, overlay, sheet, scroller])
}
