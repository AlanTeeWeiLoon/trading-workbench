// One rule for every floating panel (settings pop-ups, menus, pinned cards):
// it closes when you press anywhere outside it, scroll the page or press Esc.
// (Not on resize, and not on a scroll while you're typing in it: a phone's
// keyboard resizes and scrolls the page the moment an input gets focus.) Pressing inside it — or on its own trigger, when the
// trigger sits in `root` — keeps it open, so a toggle button still toggles.
import { useEffect, useRef, type RefObject } from 'react'

export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  opts: {
    /** false while the panel is closed (nothing is listened for) */
    active?: boolean
    /** the element whose inside counts as "inside" (default: the panel) —
     *  pass the wrapper that also holds the trigger button */
    root?: () => HTMLElement | null
    /** a second element that also counts as inside (a trigger kept outside a
     *  portalled panel) */
    also?: () => HTMLElement | null
    /** also close when the page scrolls (default true) */
    scroll?: boolean
  } = {},
) {
  const { active = true, scroll = true } = opts
  const close = useRef(onClose)
  close.current = onClose
  const rootFn = useRef(opts.root)
  rootFn.current = opts.root
  const alsoFn = useRef(opts.also)
  alsoFn.current = opts.also
  useEffect(() => {
    if (!active) return
    const inside = (t: EventTarget | null) => {
      const box = rootFn.current?.() ?? ref.current
      const also = alsoFn.current?.()
      return t instanceof Node && ((!!box && box.contains(t)) || (!!also && also.contains(t)))
    }
    const onDown = (e: PointerEvent) => {
      if (!inside(e.target)) close.current()
    }
    const onScroll = (e: Event) => {
      // scrolling inside the panel (a long list) is fine; the page moving is not
      if (inside(e.target)) return
      const f = document.activeElement
      if (f && inside(f) && /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName)) return
      close.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current()
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    if (scroll) window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [active, scroll, ref])
}
