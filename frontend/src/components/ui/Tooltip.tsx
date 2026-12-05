import { useDismiss } from '../../hooks/useDismiss'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { TipText } from './TipText'

type Side = 'top' | 'bottom' | 'left' | 'right'

type Align = 'center' | 'start' | 'end'

/* Why a portal.
 *
 * The popover used to be absolutely positioned inside its trigger. That made it
 * a prisoner of every ancestor: any `overflow: hidden/auto` box it sat in - a
 * trades panel, a card, a horizontal rail - cut it off at that box's edge,
 * and the auto-flip couldn't help because it only measured the window, which
 * that box's edge isn't. (A horizontal scroller is worse still: the CSS spec
 * forces its overflow-y to auto as well, so a tip could never escape upward.)
 *
 * Now the box renders into document.body with position:fixed, placed from the
 * trigger's on-screen rect and clamped to the window with a small gutter. No
 * ancestor can clip it, and it can never run off-screen in either direction.
 */
const GAP = 8 // space between trigger and box
const GUTTER = 8 // minimum space from the window edge

/** A styled hover/focus tooltip - the app's `.tip-surface` card (index.css),
 *  the same look as every plain `title` hint (system/TitleTooltips). Wrap any trigger; the message shows on hover and on
 *  keyboard focus, and it escapes any clipping container (see above). */
export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  className = '',
  maxWidth,
  hoverOnly = false,
  interactive = false,
}: {
  content: ReactNode
  children: ReactNode
  side?: Side
  /** Which edge of the popover lines up with the trigger: 'start' opens toward
   *  the right, 'end' toward the left. A box that would still leave the window
   *  is slid back inside it, so this is a preference, not a risk. */
  align?: Align
  className?: string
  /** Override the 17rem cap for tips that hold a small table rather than a
   *  sentence. */
  maxWidth?: string
  /** Hover only - drop the focus trigger. Use when the trigger is an
   *  interactive control (a toggle button): otherwise clicking it focuses it and
   *  the tip stays pinned open until you click elsewhere. Plain info triggers
   *  leave this off so the tip is still keyboard-reachable. */
  hoverOnly?: boolean
  /** The tip holds links: the pointer can cross the gap into it and click
   *  them (a short grace before closing; pressing inside doesn't dismiss). */
  interactive?: boolean
}) {
  const wrapRef = useRef<HTMLSpanElement>(null)
  const tipRef = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  // Measure after the (invisible) box has rendered, then place it. Layout
  // effect, so the first painted frame is already in the right spot.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    const wrap = wrapRef.current
    const tip = tipRef.current
    if (!wrap || !tip) return
    const t = wrap.getBoundingClientRect()
    const w = tip.offsetWidth
    const h = tip.offsetHeight
    const vw = document.documentElement.clientWidth
    const vh = document.documentElement.clientHeight
    const clampX = (x: number) => Math.max(GUTTER, Math.min(x, vw - w - GUTTER))
    const clampY = (y: number) => Math.max(GUTTER, Math.min(y, vh - h - GUTTER))
    const alongX = align === 'start' ? t.left : align === 'end' ? t.right - w : t.left + t.width / 2 - w / 2
    const alongY = align === 'start' ? t.top : align === 'end' ? t.bottom - h : t.top + t.height / 2 - h / 2

    let left: number
    let top: number
    if (side === 'top' || side === 'bottom') {
      const above = t.top - GAP - h
      const below = t.bottom + GAP
      const fitsAbove = above >= GUTTER
      const fitsBelow = below + h <= vh - GUTTER
      // The requested side unless it doesn't fit and the other one does.
      const useTop = side === 'top' ? fitsAbove || !fitsBelow : !fitsBelow && fitsAbove
      top = clampY(useTop ? above : below)
      left = clampX(alongX)
    } else {
      const leftOf = t.left - GAP - w
      const rightOf = t.right + GAP
      const fitsLeft = leftOf >= GUTTER
      const fitsRight = rightOf + w <= vw - GUTTER
      const useLeft = side === 'left' ? fitsLeft || !fitsRight : !fitsRight && fitsLeft
      left = clampX(useLeft ? leftOf : rightOf)
      top = clampY(alongY)
    }
    setPos({ left, top })
  }, [open, side, align, content])

  // Opened by a tap (touch has no hover-out) or by focus: a press anywhere else
  // closes it — anywhere outside the trigger AND the (portalled) tip itself.
  useDismiss(wrapRef, () => setOpen(false), {
    active: open,
    root: interactive ? () => tipRef.current : undefined,
    also: interactive ? () => wrapRef.current : undefined,
  })

  // Interactive tips close a beat after the pointer leaves, so it can travel
  // from the trigger across the gap into the tip; entering either cancels it.
  const closeTimer = useRef(0)
  const show = () => {
    window.clearTimeout(closeTimer.current)
    setOpen(true)
  }
  const hide = () => {
    window.clearTimeout(closeTimer.current)
    if (interactive) closeTimer.current = window.setTimeout(() => setOpen(false), 160)
    else setOpen(false)
  }

  // A fixed box doesn't follow its trigger when the page scrolls under it, so
  // any scroll closes it rather than leaving it floating over the wrong row.
  useLayoutEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  return (
    <span
      ref={wrapRef}
      onPointerEnter={show}
      onPointerLeave={hide}
      onFocusCapture={hoverOnly ? undefined : () => setOpen(true)}
      onBlurCapture={
        hoverOnly
          ? undefined
          : (e) => {
              // focus moving onto a link inside the tip keeps it open
              const to = e.relatedTarget as Node | null
              if (interactive && to && tipRef.current?.contains(to)) return
              setOpen(false)
            }
      }
      className={`relative inline-flex ${className}`}
    >
      {children}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          // `normal-case tracking-normal` are load-bearing: an InfoTip usually
          // sits inside an uppercase/letter-spaced label. The portal no longer
          // inherits from it, but the classes stay as a belt-and-braces reset.
          <span
            ref={tipRef}
            role="tooltip"
            onPointerEnter={interactive ? show : undefined}
            onPointerLeave={interactive ? hide : undefined}
            // following a link inside closes the tip behind it
            onClick={interactive ? (e) => (e.target as HTMLElement).closest('a') && setOpen(false) : undefined}
            style={{
              position: 'fixed',
              left: pos?.left ?? 0,
              top: pos?.top ?? 0,
              // Hidden for the measuring frame, so it never flashes at 0,0.
              visibility: pos ? 'visible' : 'hidden',
              ...(maxWidth ? { maxWidth } : {}),
              ...(interactive ? { pointerEvents: 'auto' as const } : {}),
            }}
            className="tip-surface block normal-case tracking-normal"
          >
            {typeof content === 'string' ? <TipText text={content} /> : content}
          </span>,
          document.body,
        )}
    </span>
  )
}

/** A small "i" info icon that reveals a Tooltip — for the "what does this mean?"
 *  hints next to labels and card titles. */
export function InfoTip({
  content,
  side = 'top',
  align = 'start',
  className = '',
  maxWidth,
  interactive = false,
}: {
  content: ReactNode
  side?: Side
  /** Defaults to 'start': an info tip usually sits just after a heading on the
   *  left of the content column, where a centred popover would run off-screen. */
  align?: Align
  className?: string
  /** Widen past the 17rem default — a long paragraph at that width becomes a
   *  tall narrow column that struggles to fit above or below the trigger. */
  maxWidth?: string
  /** the tip holds links you can move into and click */
  interactive?: boolean
}) {
  return (
    <Tooltip content={content} side={side} align={align} className={className} maxWidth={maxWidth} interactive={interactive}>
      <span
        tabIndex={0}
        role="img"
        aria-label="More information"
        className="inline-flex h-3.5 w-3.5 cursor-help items-center justify-center rounded-full border border-edge text-[10px] font-bold leading-none text-ink-muted transition-colors hover:border-ink-muted hover:text-ink-2 focus:outline-none focus-visible:border-ink-muted"
      >
        i
      </span>
    </Tooltip>
  )
}
