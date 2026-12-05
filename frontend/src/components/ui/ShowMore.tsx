import { useEffect, useState } from 'react'
import { ExpandIcon } from './Disclosure'

/** The first `n` items of a long list, the rest behind a Show More button.
 *  `resetKey` folds it back when the list's context changes (a filter, a
 *  different stock) so a new list never opens pre-expanded. */
export function useShowMore<T>(items: T[], n: number, resetKey: unknown = null) {
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [resetKey])
  const extra = Math.max(0, items.length - n)
  return {
    shown: open || extra === 0 ? items : items.slice(0, n),
    extra,
    open,
    toggle: () => setOpen((v) => !v),
  }
}

/** The app's one "show more" control for a long list: a pill centred on a
 *  fading hairline — "Show More Days  +12  ⌄" / "Show Less  ⌃" — with the same
 *  chevron badge as every fold (see Disclosure.tsx). Pass `noun` for the
 *  standard wording, or `label` / `lessLabel` for a custom one ("Show All 30
 *  Firms", "Read the Rest of the Letter"). */
export function ShowMoreButton({
  extra,
  open,
  onToggle,
  noun,
  one,
  detail,
  label,
  lessLabel = 'Show Less',
  className = '',
}: {
  extra: number
  open: boolean
  onToggle: () => void
  /** plural noun for the hidden items: "days", "videos", "headlines" */
  noun?: string
  /** singular, when exactly one is hidden (default: noun minus a trailing s) */
  one?: string
  /** optional tail on the collapsed label, e.g. "back to Sep 15" */
  detail?: string
  /** custom collapsed wording (replaces "Show More {Noun}") */
  label?: string
  lessLabel?: string
  className?: string
}) {
  if (extra <= 0) return null
  const word = noun ? (extra === 1 ? (one ?? noun.replace(/s$/, '')) : noun).replace(/\b\w/g, (c) => c.toUpperCase()) : ''
  const text = open ? lessLabel : `${label ?? `Show More${word ? ` ${word}` : ''}`}${detail ? ` · ${detail}` : ''}`
  return (
    // contain inline-size: the one-line (truncated) label must never set the
    // width of the column it sits in — it made whole panels wider than a phone
    <div className={`relative flex items-center justify-center py-1 [contain:inline-size] ${className}`}>
      <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-gradient-to-r from-transparent via-edge to-transparent" />
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="group relative inline-flex max-w-full cursor-pointer items-center gap-2 rounded-full border border-edge bg-surface py-1 pl-3.5 pr-1 text-[12px] font-semibold text-ink-2 shadow-[0_6px_16px_-10px_rgba(0,0,0,0.85)] transition duration-200 hover:-translate-y-px hover:border-brand/45 hover:text-ink hover:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-brand)_12%,transparent),0_8px_20px_-12px_rgba(0,0,0,0.9)] active:translate-y-0 motion-reduce:transition-none"
      >
        <span className="truncate">{text}</span>
        {!open && label == null && (
          <span className="rounded-full bg-brand/15 px-1.5 py-px text-[10.5px] font-bold tabular-nums text-brand">+{extra}</span>
        )}
        <ExpandIcon open={open} size="sm" />
      </button>
    </div>
  )
}
