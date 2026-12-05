import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/* The bottom-right floating column: ONE aligned stack instead of buttons that
 * each pick their own spot and dodge one another. Top to bottom:
 *   lens    Ask Lens (every page)
 *   chart   back to the price chart (stock page, once you've scrolled past it)
 *   orders  the Orders dock (every page)
 * Each floater portals into its slot (FloatSlot) and draws with FloatPill, so
 * they share one size, one look and one hover animation (the label slides out
 * to the left). An empty slot takes no room. Toasts sit to the left of it. */

export type FloatSlotName = 'lens' | 'chart' | 'orders'
const SLOTS: FloatSlotName[] = ['lens', 'chart', 'orders']

export function FloatStack() {
  return (
    <div
      data-float-stack
      className="pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] right-4 z-40 flex flex-col items-end gap-2.5 md:right-6 lg:bottom-6"
    >
      {SLOTS.map((s) => (
        <div key={s} data-float-slot={s} className="flex flex-col items-end empty:hidden" />
      ))}
    </div>
  )
}

/** Render `children` into one slot of the floating column. */
export function FloatSlot({ name, children }: { name: FloatSlotName; children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setEl(document.querySelector<HTMLElement>(`[data-float-slot="${name}"]`))
  }, [name])
  return el ? createPortal(children, el) : null
}

/** One floating button: an icon (+ an optional badge) whose label slides out
 *  on hover / keyboard focus. Every floater in the column uses it. */
export function FloatPill({
  icon,
  label,
  badge,
  onClick,
  ariaLabel,
  title,
  tone = 'border-hairline',
  className = '',
  dataAttr,
  expanded,
}: {
  icon: ReactNode
  label: string
  badge?: ReactNode
  onClick: () => void
  ariaLabel: string
  title?: string
  /** border colour class (an attention state, e.g. orders working) */
  tone?: string
  className?: string
  dataAttr?: Record<string, string | boolean>
  expanded?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-expanded={expanded}
      title={title}
      {...dataAttr}
      className={`group pointer-events-auto flex h-11 min-w-11 cursor-pointer items-center justify-end rounded-full border bg-surface/95 px-[7px] text-ink-2 shadow-xl backdrop-blur transition-[border-color,color,box-shadow] duration-300 ease-out hover:border-brand/50 hover:text-ink focus-visible:border-brand/50 ${tone} ${className}`}
    >
      <span className="max-w-0 overflow-hidden whitespace-nowrap text-[12.5px] font-semibold opacity-0 transition-all duration-300 ease-out group-hover:ml-1.5 group-hover:mr-2 group-hover:max-w-28 group-hover:opacity-100 group-focus-visible:ml-1.5 group-focus-visible:mr-2 group-focus-visible:max-w-28 group-focus-visible:opacity-100">
        {label}
      </span>
      <span className="flex h-7 w-7 shrink-0 items-center justify-center">{icon}</span>
      {badge}
    </button>
  )
}
