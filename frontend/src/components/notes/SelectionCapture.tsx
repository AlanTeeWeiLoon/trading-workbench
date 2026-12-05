import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { captureNote } from '../../lib/noteCapture'

// Highlight-to-capture: select any text anywhere in the app and a small
// "Add to note" button appears right above the selection. Clicking it opens the
// composer with the selected text kept verbatim as the note's quote, plus the
// page it came from. Rendered once at the App root — no page has to opt in.

const MIN_CHARS = 3
const MAX_CHARS = 2000

interface Anchor {
  text: string
  x: number
  y: number
}

/** Skip selections inside inputs — there, selecting text means editing it. */
function inEditable(node: Node | null): boolean {
  let el = node instanceof Element ? node : node?.parentElement
  while (el) {
    const tag = el.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (el as HTMLElement).isContentEditable) return true
    // Don't offer capture from inside the composer or another dialog.
    if (el.getAttribute?.('role') === 'dialog' || el.hasAttribute?.('data-no-capture')) return true
    el = el.parentElement
  }
  return false
}

export function SelectionCapture() {
  const [anchor, setAnchor] = useState<Anchor | null>(null)

  const read = useCallback(() => {
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!sel || sel.isCollapsed || text.length < MIN_CHARS || inEditable(sel.anchorNode)) {
      setAnchor(null)
      return
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      setAnchor(null)
      return
    }
    setAnchor({
      text: text.slice(0, MAX_CHARS),
      x: Math.min(window.innerWidth - 90, Math.max(80, rect.left + rect.width / 2)),
      // Above the selection, unless it's near the top of the viewport.
      y: rect.top > 56 ? rect.top - 8 : rect.bottom + 34,
    })
  }, [])

  useEffect(() => {
    // `selectionchange` fires mid-drag; settle on mouseup/keyup so the button
    // doesn't jitter while the user is still selecting.
    const onUp = () => setTimeout(read, 0)
    const onDown = (e: MouseEvent) => {
      // Clicking anywhere except the button itself dismisses it.
      if (!(e.target as Element)?.closest?.('[data-selection-capture]')) setAnchor(null)
    }
    document.addEventListener('mouseup', onUp)
    document.addEventListener('keyup', onUp)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', () => setAnchor(null), true)
    return () => {
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('keyup', onUp)
      document.removeEventListener('mousedown', onDown)
    }
  }, [read])

  if (!anchor) return null

  return createPortal(
    <button
      type="button"
      data-selection-capture
      onClick={() => {
        captureNote({ quote: anchor.text })
        window.getSelection()?.removeAllRanges()
        setAnchor(null)
      }}
      style={{ left: anchor.x, top: anchor.y }}
      className="fixed z-[60] -translate-x-1/2 -translate-y-full cursor-pointer rounded-lg border border-[#a78bfa]/60 bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink shadow-2xl transition hover:border-[#a78bfa]"
    >
      <span className="text-[#a78bfa]">✎</span> Add to note
    </button>,
    document.body,
  )
}
