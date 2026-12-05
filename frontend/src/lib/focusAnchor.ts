import { headerCover, isPhone, tuckHeader } from './appHeader'

/** Land a deep link on the thing it names: once the element with this id is on
 *  screen (pages fetch async, so keep looking for ~8 s), scroll it to just under
 *  the sticky header and flash a ring round it. Returns a cancel. Used by every
 *  page a Daily Review task or a cross-page link can point inside. */
export function focusAnchor(id: string): () => void {
  let tries = 0
  const timer = window.setInterval(() => {
    const el = document.getElementById(id)
    if (el) {
      tuckHeader()
      const y = el.getBoundingClientRect().top + window.scrollY - headerCover() - 12
      window.scrollTo({ top: Math.max(0, y), behavior: isPhone() ? 'auto' : 'smooth' })
      flashRing(el)
    }
    if (el || ++tries > 27) window.clearInterval(timer)
  }, 300)
  return () => window.clearInterval(timer)
}

export function flashRing(el: HTMLElement) {
  el.style.transition = 'box-shadow 0.3s'
  el.style.boxShadow = '0 0 0 2px var(--color-brand)'
  window.setTimeout(() => {
    el.style.boxShadow = ''
  }, 2400)
}
