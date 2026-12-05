import type { ReactNode } from 'react'
import { toggleHints, useHints } from '../../lib/hints'
import { Tooltip } from './Tooltip'

/** Explanatory prose — a page subtitle, a panel's "what this is", the rules
 *  under a control. Renders nothing while help text is switched off (header
 *  toggle), so the UI collapses to titles, data and controls.
 *
 *  What belongs in a Hint: anything you could delete and still operate the
 *  screen. What does NOT: empty states ("No trades yet"), warnings, errors,
 *  units and value labels — those are part of the data, and hiding them would
 *  make the app harder to read rather than cleaner. */
export function Hint({
  children,
  className = '',
  as: As = 'p',
}: {
  children: ReactNode
  /** Extra classes; the muted-xs base is applied first so it can be overridden. */
  className?: string
  /** `span` for prose that sits inline in a flex row of controls. */
  as?: 'p' | 'span' | 'div'
}) {
  const on = useHints()
  if (!on) return null
  return <As className={`text-xs text-ink-muted ${className}`}>{children}</As>
}

/** The header switch. Kept as a labelled icon rather than a settings screen:
 *  it is the kind of thing you flip while looking at the text you want gone. */
export function HintsToggle({ side = 'bottom', align = 'end' }: { side?: 'top' | 'bottom'; align?: 'start' | 'end' } = {}) {
  const on = useHints()
  return (
    <Tooltip
      side={side}
      align={align}
      content={
        on
          ? 'Hide the explanatory text under titles and controls. Data, warnings and empty states stay.'
          : 'Show the explanatory text again.'
      }
    >
      <button
        type="button"
        onClick={toggleHints}
        aria-pressed={on}
        aria-label={on ? 'Hide help text' : 'Show help text'}
        className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold ${
          on
            ? 'cursor-pointer border-edge bg-surface text-ink-2 hover:text-ink'
            : 'cursor-pointer border-hairline text-ink-muted hover:text-ink-2'
        }`}
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 16v-5M12 8h.01" strokeLinecap="round" />
          {!on && <path d="M4 20L20 4" strokeLinecap="round" />}
        </svg>
        Help
      </button>
    </Tooltip>
  )
}
