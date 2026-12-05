import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useScrollLock } from '../../hooks/useScrollLock'
import { useTicketDraft } from '../../lib/orderTicket'

/** Centered overlay dialog. Closes on backdrop click or Escape. The body
 *  scrolls if the content is taller than the viewport. */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  actions,
  subheader,
  footer,
  children,
  width = 'max-w-4xl',
  sheet = false,
  dense = false,
  compact = false,
}: {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  subtitle?: React.ReactNode
  /** Controls in the header, left of the close button (e.g. Quick Trade). */
  actions?: React.ReactNode
  /** A row pinned under the header (it does not scroll with the body). */
  subheader?: React.ReactNode
  /** A row pinned under the body (e.g. Cancel / Place). */
  footer?: React.ReactNode
  children: React.ReactNode
  width?: string
  /** Full-screen on phones (below `md`): no outer margin or rounding, the
   *  header clears the status bar / notch, tighter body padding. For content
   *  that wants every pixel, like the annotated strategy charts. */
  sheet?: boolean
  /** Tighter frame for a tool that wants the room (the chart pop-up): smaller
   *  outer margin, a one-line header, thinner body padding. */
  dense?: boolean
  /** Tighter padding throughout (header, body, footer) for a dense form. */
  compact?: boolean
}) {
  // Freeze the page behind the dialog so the background can't scroll.
  useScrollLock(open)
  // A floating order ticket (Quick Trade) docks on the right: on a wide
  // screen the dialog steps aside so the ticket covers none of it.
  const ticketOpen = useTicketDraft() != null
  const [wide, setWide] = useState(() => window.innerWidth >= 1100)
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= 1100)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  const makeRoom = ticketOpen && wide

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  // Portaled to <body> so an ancestor with a transform (e.g. a page-entrance
  // animation) can't become the containing block and trap this fixed overlay
  // inside the content column.
  return createPortal(
    <div
      // The phone's status bar / home indicator overlap the page in the
      // Home Screen app, so the gap clears the safe-area insets as well.
      className={`fixed inset-0 z-50 flex items-start justify-center bg-black/60 ${
        sheet
          ? 'p-0 md:p-8'
          : dense
            ? 'p-2 pt-[max(0.5rem,calc(env(safe-area-inset-top)+0.25rem))] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-4'
            : 'p-4 pt-[max(1rem,calc(env(safe-area-inset-top)+0.5rem))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-8'
      }`}
      style={makeRoom ? { paddingRight: 'calc(23.5rem + 1rem)' } : undefined}
      onClick={onClose}
    >
      {/* Capped to the viewport (minus the outer padding) and laid out as a
          column: the header stays fixed and only the body scrolls, so the ✕ /
          Esc affordance is always in reach no matter how tall the content is. */}
      <div
        className={`flex max-h-full w-full ${width} flex-col overflow-hidden bg-surface shadow-2xl ${
          sheet ? 'h-full md:h-auto md:rounded-xl md:border md:border-hairline' : 'rounded-xl border border-hairline'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`flex shrink-0 items-start justify-between gap-4 border-b border-hairline ${
            sheet ? 'px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-5 md:py-3' : dense ? 'items-center px-4 py-2' : compact ? 'items-center px-3.5 py-2.5' : 'px-5 py-3'
          }`}
        >
          <div className={`min-w-0 ${dense ? 'flex flex-wrap items-baseline gap-x-3' : ''}`}>
            <div className={`${typeof title === 'string' ? 'truncate ' : ''}text-sm font-semibold text-ink`}>{title}</div>
            {subtitle && <div className={`${dense ? 'truncate' : 'mt-0.5'} text-xs text-ink-muted`}>{subtitle}</div>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {actions}
            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              className="shrink-0 cursor-pointer rounded-lg border border-edge px-2 py-1 text-sm text-ink-muted hover:text-ink"
            >
              ✕
            </button>
          </div>
        </div>
        {subheader && <div className={`shrink-0 border-b border-hairline bg-page/40 ${compact ? 'px-2.5 py-1' : 'px-4 py-1.5 sm:px-5'}`}>{subheader}</div>}
        <div
          className={`min-h-0 flex-1 overflow-y-auto ${
            sheet ? 'px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 md:p-5' : dense ? 'p-2 sm:p-3' : compact ? 'p-3' : 'p-5'
          }`}
        >
          {children}
        </div>
        {footer && (
          <div className={`shrink-0 border-t border-hairline ${compact ? 'px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5' : 'px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-5'}`}>{footer}</div>
        )}
      </div>
    </div>,
    document.body,
  )
}
