import { useDismiss } from '../../hooks/useDismiss'
import { useLayoutEffect, useRef, useState } from 'react'
import { ReadMoreButton } from './Disclosure'
import { MENU_CLS } from './MultiFilter'

/* One-of-many filter: pills on a wide screen, a dropdown on a phone.
 *
 * Written because filter rows grow with your data. Eleven watchlist groups is
 * two tidy rows on a desktop and FIVE on a phone — more than half the screen
 * spent choosing what to look at before you've seen any of it. The chips are
 * genuinely the better control when they fit (every option visible, one tap,
 * no menu to open), so this keeps them where there's room and collapses to a
 * single-line dropdown where there isn't, rather than making one screen pay
 * for the other's problem.
 *
 * Both renderings are always in the DOM, switched by CSS at `md`, so there's
 * no JS breakpoint to get wrong and no flash while a hook measures the window.
 * They share one `value`, so which one you used is invisible.
 *
 * Wide screens get a cap too: past `maxVisible` pills the tail folds behind a
 * "+N" toggle, so a page with forty groups can't push its own content below
 * the fold either.
 */

export interface FilterOption {
  value: string
  label: string
  /** Shown dimmed after the label — the number of rows behind this option. */
  count?: number
}

export function FilterPills({
  options,
  value,
  onChange,
  /** Named in the dropdown's label so it reads as "Group: Trade", not "Trade". */
  label,
  /** How many pills to show on a wide screen before folding the rest away. */
  maxVisible = 14,
  tone = 'warn',
  /** Phone dropdown: show the label word before the value. Off where the value
   *  needs every pixel (a watchlist name) - it stays as the aria-label. */
  showLabel = true,
  /** Phone: drop the label word and show only the picked value (several
   *  dropdowns share a row there; name the 'All' option instead, e.g. "All
   *  Sources"). Desktop keeps the label. */
  phoneLabel = true,
  /** Dropdown on EVERY screen. Defaults to on past 3 options (owner, 2026-10-08:
   *  a one-of-many filter with more than 3 choices is a dropdown, not a long
   *  row of pills); pass `false` to keep the pills on a wide screen. */
  dropdown,
}: {
  options: FilterOption[]
  value: string
  onChange: (value: string) => void
  label: string
  maxVisible?: number
  tone?: 'warn' | 'accent'
  showLabel?: boolean
  phoneLabel?: boolean
  dropdown?: boolean
}) {
  const asDropdown = dropdown ?? options.length > 3
  const [expanded, setExpanded] = useState(false)
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  // The menu (at least 13rem, often wider than its button) opens leftward
  // when it would be cut off: measured once it is open, against the viewport
  // AND every scrolling / clipping container around it (a page panel can clip
  // well inside the window).
  const [alignRight, setAlignRight] = useState(false)
  const menuRef = useRef<HTMLUListElement>(null)
  const toggle = () => {
    setAlignRight(false)
    setOpen((v) => !v)
  }
  useLayoutEffect(() => {
    const m = menuRef.current
    if (!open || !m) return
    let edge = document.documentElement.clientWidth
    for (let el = wrapRef.current?.parentElement; el; el = el.parentElement) {
      const ox = getComputedStyle(el).overflowX
      if (ox !== 'visible') edge = Math.min(edge, el.getBoundingClientRect().right)
    }
    if (m.getBoundingClientRect().right > edge - 4) setAlignRight(true)
  }, [open])

  // Close the dropdown on an outside tap or Escape — a menu you can only
  // dismiss by picking something is a trap on a touch screen.
  useDismiss(wrapRef, () => setOpen(false), { active: open })

  const current = options.find((o) => o.value === value) ?? options[0]
  const hidden = Math.max(0, options.length - maxVisible)
  const shown = expanded ? options : options.slice(0, maxVisible)
  const activeCls =
    tone === 'warn'
      ? 'border-brand/50 bg-brand/10 text-brand'
      : 'border-[#a78bfa]/50 bg-[#a78bfa]/10 text-[#a78bfa]'

  return (
    <>
      {/* Phone: one line, whatever the option count (and everywhere when it's a dropdown). */}
      <div ref={wrapRef} className={asDropdown ? 'relative w-full md:w-fit md:min-w-[11rem]' : 'relative md:hidden'}>
        <button
          type="button"
          onClick={toggle}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={label}
          className={`flex w-full cursor-pointer items-center gap-2 rounded-lg border border-hairline bg-surface px-3 text-sm hover:border-edge ${
            asDropdown ? 'h-9 md:h-8 md:text-[13px]' : 'h-9'
          }`}
        >
          {showLabel && (
            <span className={`text-[11px] font-semibold uppercase tracking-wider text-ink-muted ${phoneLabel ? '' : 'hidden md:inline'}`}>{label}</span>
          )}
          <span className="min-w-0 flex-1 truncate text-left font-medium text-ink">
            {current?.label}
          </span>
          {current?.count != null && (
            <span className="tabular-nums text-xs text-ink-muted">{current.count}</span>
          )}
          <svg
            viewBox="0 0 24 24"
            className={`h-4 w-4 shrink-0 text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        {open && (
          <ul
            ref={menuRef}
            role="listbox"
            // max-h + scroll: forty groups must not become a forty-row menu
            // that buries the page under itself.
            className={`${MENU_CLS} ${alignRight ? 'right-0' : 'left-0'}`}
          >
            {options.map((o) => {
              const on = o.value === value
              return (
                <li key={o.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    onClick={() => {
                      onChange(o.value)
                      setOpen(false)
                    }}
                    className={`flex h-11 w-full cursor-pointer items-center gap-2 px-3 text-left text-sm hover:bg-surface active:bg-surface md:h-9 md:text-[13px] ${
                      on ? 'font-semibold text-brand' : 'text-ink-2'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    {o.count != null && (
                      <span className="tabular-nums text-xs text-ink-muted">{o.count}</span>
                    )}
                    {on && (
                      <svg
                        viewBox="0 0 24 24"
                        className="h-4 w-4 shrink-0"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <path d="M4 12l5 5L20 6" />
                      </svg>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Wide: every option visible and one click away (when it isn't a dropdown). */}
      <div className={asDropdown ? 'hidden' : 'hidden flex-wrap items-center gap-1.5 md:flex'}>
        {shown.map((o) => {
          const on = o.value === value
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => onChange(o.value)}
              aria-pressed={on}
              className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold ${
                on ? activeCls : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
              }`}
            >
              {o.label}
              {o.count != null && (
                <span className="ml-1 tabular-nums font-normal opacity-70">{o.count}</span>
              )}
            </button>
          )
        })}
        {hidden > 0 && (
          <ReadMoreButton chip open={expanded} onToggle={() => setExpanded((v) => !v)} label={`+${hidden} More`} />
        )}
      </div>
    </>
  )
}
