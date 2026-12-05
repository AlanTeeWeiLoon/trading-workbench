import { useLayoutEffect, useState } from 'react'

/** The sticky app header's height (`[data-app-header]`), kept current — for
 *  anything that must sit just under it (the stock page's section rail, the
 *  sidebar). */
export function useHeaderHeight() {
  const [top, setTop] = useState(0)
  useLayoutEffect(() => {
    const h = document.querySelector('[data-app-header]') as HTMLElement | null
    if (!h) return
    const set = () => setTop(h.offsetHeight)
    set()
    const ro = new ResizeObserver(set)
    // border-box: the iOS safe-area inset is padding, which a content-box
    // observer never reports
    ro.observe(h, { box: 'border-box' })
    return () => ro.disconnect()
  }, [])
  return top
}
