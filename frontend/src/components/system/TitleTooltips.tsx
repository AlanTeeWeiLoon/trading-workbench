import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { tipPoints } from '../../lib/tipText'
import { TipText } from '../ui/TipText'

/* One tooltip look for the whole app.
 *
 * ~600 controls carry a plain `title` hint, which the browser draws as its own
 * small grey box (a different one per OS and browser, after a long delay).
 * Mounted once (App), this takes over every `title` on hover: the attribute is
 * parked in data-tip while the pointer is on the element (so the native box
 * never shows) and drawn as the app's `.tip-surface` card instead, then put
 * back on leave. Keyboard focus shows it too. Touch is left alone - phones
 * show no title box anyway. A multi-line title gets its first line as a
 * heading, and "Term: value" parts become labelled rows. The <Tooltip> / <InfoTip> components use the same card.
 */
const DELAY_MS = 280
const GAP = 8
const GUTTER = 8

type Tip = { text: string; rect: DOMRect }

// Every link to a stock page gets the same tip, so clicking a ticker always
// says where it goes. A link's own title (or a titled child) still wins.
const STOCK_LINK = 'a[href^="#/stock/"]'
const stockTip = (a: HTMLElement): string => {
  const code = decodeURIComponent(a.getAttribute('href')?.split('/')[2] ?? '')
  const sym = code.replace(/^[A-Z]{2}\./, '')
  const peek = a.hasAttribute('data-peek') && window.matchMedia('(min-width: 1024px)').matches
  const hint = peek ? 'Click to preview · Ctrl/Cmd+click to open the full page' : 'Click to open the stock page'
  return `${sym}\n${hint}`
}

// Key terms get a label so a dense hint scans at a glance: "ROE: High ·
// ROIC: High" becomes one labelled row per term, and a short leading term
// before a figure ("Altman Z 18.9", "Gross margin 63.1% vs …") is split the
// same way. Plain sentences stay as they are.
const KEYED = /^([A-Za-z][^:]{0,34}?):\s+(.+)$/
const TERM_NUM = /^([A-Za-z][A-Za-z/&'.-]*(?: [A-Za-z/&'.-]+){0,2}) ([-+−$]?\d.*)$/
type Seg = { key: string | null; val: string }
const parseSeg = (seg: string): Seg => {
  const k = KEYED.exec(seg)
  if (k && !/^(https?|click|tap)$/i.test(k[1])) return { key: k[1], val: k[2] }
  const t = TERM_NUM.exec(seg)
  if (t && t[1].length <= 24) return { key: t[1], val: t[2] }
  return { key: null, val: seg }
}

function Body({ line }: { line: string }) {
  const segs = line.split(' · ').map((x) => parseSeg(x.trim())).filter((x) => x.val)
  if (!segs.some((x) => x.key)) return <TipText text={line} />
  return (
    <div className="tip-rows">
      {segs.map((x, i) =>
        x.key ? (
          <div key={i} className="tip-row">
            <span className="tip-key">{x.key}</span>
            <span className="tip-val">{x.val}</span>
          </div>
        ) : (
          <div key={i} className="tip-row">
            <span className="tip-val tip-wide">{x.val}</span>
          </div>
        ),
      )}
    </div>
  )
}

export function TitleTooltips() {
  const [tip, setTip] = useState<Tip | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let el: HTMLElement | null = null
    let timer: number | undefined

    const restore = () => {
      window.clearTimeout(timer)
      if (el) {
        const t = el.getAttribute('data-tip')
        if (t != null && !el.hasAttribute('title')) el.setAttribute('title', t)
        el.removeAttribute('data-tip')
      }
      el = null
      setTip(null)
    }
    const take = (target: HTMLElement, delay: number) => {
      if (target === el) return
      restore()
      const own = target.getAttribute('title')
      const text = own?.trim() ? own : target.matches(STOCK_LINK) ? stockTip(target) : null
      if (!text) return
      if (own) {
        target.setAttribute('data-tip', own)
        target.removeAttribute('title')
      }
      el = target
      timer = window.setTimeout(() => {
        if (el === target && target.isConnected) setTip({ text, rect: target.getBoundingClientRect() })
      }, delay)
    }
    const titled = (n: EventTarget | null): HTMLElement | null => {
      if (!(n instanceof Element) || n.closest('[role="tooltip"]')) return null
      const e = n.closest<HTMLElement>('[title]')
      const a = n.closest<HTMLElement>(STOCK_LINK)
      // a stock link beats a title on something AROUND it; a title on the
      // link itself or inside it is more specific and stays
      if (a && (!e || (e !== a && e.contains(a)))) return a
      return e
    }

    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      const t = titled(e.target)
      if (t) take(t, DELAY_MS)
      else if (el && !el.contains(e.target as Node)) restore()
    }
    const out = (e: PointerEvent) => {
      if (el && !el.contains(e.relatedTarget as Node | null)) restore()
    }
    const focus = (e: FocusEvent) => {
      const t = titled(e.target)
      if (t && t === e.target && t.matches(':focus-visible')) take(t, 0)
    }
    const blur = (e: FocusEvent) => {
      if (el && e.target === el) restore()
    }
    const hide = () => {
      window.clearTimeout(timer)
      setTip(null)
    }
    document.addEventListener('pointerover', over, true)
    document.addEventListener('pointerout', out, true)
    document.addEventListener('focusin', focus, true)
    document.addEventListener('focusout', blur, true)
    document.addEventListener('pointerdown', hide, true)
    document.addEventListener('keydown', hide, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      restore()
      document.removeEventListener('pointerover', over, true)
      document.removeEventListener('pointerout', out, true)
      document.removeEventListener('focusin', focus, true)
      document.removeEventListener('focusout', blur, true)
      document.removeEventListener('pointerdown', hide, true)
      document.removeEventListener('keydown', hide, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [])

  // Place above the element (below when there's no room), clamped to the window.
  useLayoutEffect(() => {
    if (!tip) {
      setPos(null)
      return
    }
    const box = boxRef.current
    if (!box) return
    const t = tip.rect
    const w = box.offsetWidth
    const h = box.offsetHeight
    const vw = document.documentElement.clientWidth
    const vh = document.documentElement.clientHeight
    const above = t.top - GAP - h
    const below = above < GUTTER && t.bottom + GAP + h <= vh - GUTTER
    const top = below ? t.bottom + GAP : Math.max(GUTTER, above)
    const left = Math.max(GUTTER, Math.min(t.left + t.width / 2 - w / 2, vw - w - GUTTER))
    setPos({ left, top, below })
  }, [tip])

  if (!tip) return null
  const lines = tip.text.split('\n').map((l) => l.trim()).filter(Boolean)
  return createPortal(
    <div
      ref={boxRef}
      role="tooltip"
      style={{ position: 'fixed', left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      className={`tip-surface ${lines.length > 1 || tipPoints(lines[0]) ? '' : 'tip-compact'} ${pos?.below ? 'tip-below' : ''}`}
    >
      {lines.length > 1 ? (
        <>
          <div className="tip-title">{lines[0]}</div>
          {lines.slice(1).map((l, i) => (
            // a closing "Click to …" / "Tap to …" line is an action hint, not content
            /^(click|tap|double-click|drag|shift)\b/i.test(l) ? (
              <div key={i} className="tip-hint">
                {l}
              </div>
            ) : (
              <Body key={i} line={l} />
            )
          ))}
        </>
      ) : (
        <TipText text={lines[0]} />
      )}
    </div>,
    document.body,
  )
}
