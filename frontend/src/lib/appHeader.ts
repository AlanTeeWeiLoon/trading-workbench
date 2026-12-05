import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

// Phones (below lg, where the bottom tab bar is): the app header slides away
// while you scroll down and comes back on the way up, so reading gets the whole
// screen. A page's own bar portaled into the band (#app-header-slot — the stock
// page's section pills) stays pinned: only the title row above it collapses.

const PHONE = '(max-width: 1023.98px)'
let hidden = false
let lockUntil = 0
const subs = new Set<() => void>()
const set = (v: boolean) => {
  if (v === hidden) return
  hidden = v
  subs.forEach((f) => f())
}

export const isPhone = () => window.matchMedia(PHONE).matches

/** A programmatic jump: keep the header tucked away (down) for the scroll it
 *  causes, so it doesn't pop back over where the jump landed. */
export function tuckHeader(ms = 700) {
  if (!isPhone()) return
  lockUntil = Date.now() + ms
  set(true)
}

/** How far below the viewport top content is covered by the band once a
 *  jump on this screen has settled (the title row tucked away on a phone). */
export function headerCover() {
  const band = document.querySelector<HTMLElement>('[data-app-header]')
  if (!band) return 0
  const row = band.querySelector<HTMLElement>('[data-app-header-row]')
  return band.offsetHeight - (isPhone() && row ? row.offsetHeight : 0)
}

/** Drives the band: true while the title row should be tucked away. */
export function useHeaderHidden() {
  const h = useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => hidden,
  )
  const last = useRef(0)
  const [phone, setPhone] = useState(isPhone)
  useEffect(() => {
    const m = window.matchMedia(PHONE)
    const on = () => {
      setPhone(m.matches)
      if (!m.matches) set(false)
    }
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  useEffect(() => {
    if (!phone) return
    last.current = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      const d = y - last.current
      if (y < 60) {
        set(false)
        last.current = y
        return
      }
      if (Date.now() < lockUntil) {
        last.current = y
        return
      }
      // a small dead zone, so a finger resting on the glass doesn't flicker it
      if (d > 8) set(true)
      else if (d < -8) set(false)
      else return
      last.current = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [phone])
  return phone && h
}
