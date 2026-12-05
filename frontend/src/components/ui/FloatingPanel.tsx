import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/** A panel that floats OVER the page without blocking it: no backdrop, the
 *  page (a chart pop-up) stays scrollable and clickable around it. On a wide
 *  screen it is a card you drag by its header (where you left it is
 *  remembered); on a phone a bottom sheet. Either can be folded to its header
 *  to see everything behind it. Esc closes it (and only it). */
export function FloatingPanel({
  title,
  subtitle,
  onClose,
  children,
  footer,
  storageKey,
  accent,
}: {
  title: React.ReactNode
  subtitle?: React.ReactNode
  onClose: () => void
  children: React.ReactNode
  /** Pinned under the scrolling body (the Place / Cancel row). */
  footer?: React.ReactNode
  /** localStorage key for the dragged position. */
  storageKey: string
  /** Header accent colour (CSS). */
  accent?: string
}) {
  const [folded, setFolded] = useState(false)
  const [phone, setPhone] = useState(() => window.innerWidth < 640)
  const [at, setAt] = useState<{ x: number; y: number } | null>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
      return v && typeof v.x === 'number' && typeof v.y === 'number' ? v : null
    } catch {
      return null
    }
  })
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onResize = () => setPhone(window.innerWidth < 640)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Esc closes this panel only: caught before the pop-up under it sees it.
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      close.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Keep a remembered position on screen after a resize.
  const clamp = (x: number, y: number) => {
    const el = box.current
    const w = el?.offsetWidth ?? 360
    return {
      x: Math.min(Math.max(8, x), Math.max(8, window.innerWidth - w - 8)),
      y: Math.min(Math.max(8, y), Math.max(8, window.innerHeight - 56)),
    }
  }
  useLayoutEffect(() => {
    if (at && !phone) {
      const c = clamp(at.x, at.y)
      if (c.x !== at.x || c.y !== at.y) setAt(c)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone])

  const startDrag = (e: React.PointerEvent) => {
    if (phone || (e.target as HTMLElement).closest('button')) return
    const el = box.current
    if (!el) return
    e.preventDefault()
    const r = el.getBoundingClientRect()
    const dx = e.clientX - r.left
    const dy = e.clientY - r.top
    let last = { x: r.left, y: r.top }
    const move = (ev: PointerEvent) => {
      last = clamp(ev.clientX - dx, ev.clientY - dy)
      setAt(last)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.userSelect = ''
      try {
        localStorage.setItem(storageKey, JSON.stringify(last))
      } catch {
        /* position just isn't remembered */
      }
    }
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const place: React.CSSProperties = phone
    ? { left: 0, right: 0, bottom: 0 }
    : at
      ? { left: at.x, top: at.y }
      : { right: 16, top: 72 }
  const maxH = phone ? '58vh' : `calc(100vh - ${(at?.y ?? 72) + 12}px)`

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-modal="false"
      className={`ui-rise fixed z-[70] flex flex-col overflow-hidden border border-edge bg-surface shadow-[0_18px_50px_-12px_rgba(0,0,0,0.7)] ${
        phone ? 'rounded-t-2xl pb-[env(safe-area-inset-bottom)]' : 'w-[22.5rem] rounded-2xl'
      }`}
      style={{ ...place, maxHeight: maxH }}
    >
      <div
        onPointerDown={startDrag}
        onDoubleClick={() => setFolded((f) => !f)}
        className={`flex shrink-0 items-center gap-2 border-b border-hairline px-3.5 py-2 ${phone ? '' : 'cursor-grab active:cursor-grabbing'}`}
        style={accent ? { background: `linear-gradient(90deg, color-mix(in srgb, ${accent} 16%, transparent), transparent 70%)` } : undefined}
        title={phone ? undefined : 'Drag to move · double-click to fold'}
      >
        {!phone && (
          <span aria-hidden className="text-[11px] leading-none text-ink-muted">
            ⠿
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-ink">{title}</div>
          {subtitle && !folded && <div className="truncate text-[11px] text-ink-muted">{subtitle}</div>}
        </div>
        <button
          type="button"
          onClick={() => setFolded((f) => !f)}
          title={folded ? 'Open the ticket' : 'Fold it down to see the chart'}
          aria-expanded={!folded}
          className="cursor-pointer rounded-lg border border-edge px-2 py-0.5 text-xs text-ink-muted hover:text-ink"
        >
          {folded ? '▴' : '▾'}
        </button>
        <button
          type="button"
          onClick={onClose}
          title="Close (Esc)"
          className="cursor-pointer rounded-lg border border-edge px-2 py-0.5 text-xs text-ink-muted hover:text-ink"
        >
          ✕
        </button>
      </div>
      <div hidden={folded} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-3">
        {children}
      </div>
      {footer && <div className="shrink-0 border-t border-hairline px-3.5 py-2.5">{footer}</div>}
    </div>,
    document.body,
  )
}
