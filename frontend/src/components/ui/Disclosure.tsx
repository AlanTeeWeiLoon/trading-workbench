import { useEffect, useState } from 'react'

/* The ONE expand / collapse language for the whole app.
 *
 *   - <ExpandIcon open />  the round chevron badge: points down while folded,
 *     turns up (and lights in the brand colour) when open. Every foldable
 *     section, panel, card and row shows this — never ▾ / ▸ glyphs, never the
 *     words "Expand" / "Collapse" / "Show" / "Hide" on their own.
 *   - The WHOLE header (or row) is the click target, with the badge at its
 *     right end — not a separate little button. Use <DisclosureButton> for a
 *     header that has nothing else clickable in it; a header that also holds
 *     links / other buttons wraps its title area in one and keeps the badge.
 *   - <Collapse open> folds the body with a height + fade animation.
 *   - Long lists: <ShowMoreButton> (components/ui/ShowMore.tsx). Long text and
 *     chip rows: <ReadMoreButton>. Both use the same chevron.
 *
 * Menus / dropdowns (FilterPills, SearchableSelect, the watchlist picker) and
 * drawers (Daily Review) are not disclosures and keep their own controls. */

function Chevron({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={className}>
      <path d="M4 6.25 8 10.25l4-4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** The round chevron badge. `size`: md for section / panel headers, sm for
 *  rows, pills and inline toggles. Put it inside an element with `group` so it
 *  lights on hover of the whole header. */
export function ExpandIcon({ open, size = 'md', className = '' }: { open: boolean; size?: 'sm' | 'md'; className?: string }) {
  const box = size === 'md' ? 'h-6 w-6' : 'h-[18px] w-[18px]'
  const svg = size === 'md' ? 'h-3.5 w-3.5' : 'h-3 w-3'
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full border transition-all duration-300 ease-out motion-reduce:transition-none ${box} ${
        open
          ? 'rotate-180 border-brand/45 bg-brand/15 text-brand shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-brand)_10%,transparent)]'
          : 'border-edge bg-page/60 text-ink-muted group-hover:border-brand/40 group-hover:text-ink'
      } ${className}`}
    >
      <Chevron className={svg} />
    </span>
  )
}

/** A header that folds its section: the whole row is the button, the badge sits
 *  at its right end. Children = the title (and any summary shown beside it). */
export function DisclosureButton({
  open,
  onToggle,
  children,
  className = '',
  size = 'md',
  title,
}: {
  open: boolean
  onToggle: () => void
  children: React.ReactNode
  className?: string
  size?: 'sm' | 'md'
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      title={title}
      className={`group flex w-full min-w-0 cursor-pointer items-center gap-2.5 text-left ${className}`}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      <ExpandIcon open={open} size={size} />
    </button>
  )
}

/** Folds its children with a height + fade animation (grid-rows 0fr → 1fr, so
 *  nothing is measured). `lazy` (default) mounts the body only once it's first
 *  opened — panels that fetch on open keep doing so — and keeps it mounted
 *  after, so closing animates instead of vanishing. Overflow is clipped only
 *  while folded / animating, so menus and sticky bits inside work when open. */
export function Collapse({ open, children, lazy = true, className = '' }: { open: boolean; children: React.ReactNode; lazy?: boolean; className?: string }) {
  const [mounted, setMounted] = useState(open || !lazy)
  const [shown, setShown] = useState(open) // in the layout at all (a folded one leaves no gap)
  const [expanded, setExpanded] = useState(open) // drives the height animation
  const [settled, setSettled] = useState(open) // fully open: stop clipping overflow
  useEffect(() => {
    if (open) {
      setMounted(true)
      setShown(true)
      // two frames: let it lay out at 0 height first, so the open animates
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setExpanded(true)))
      const t = window.setTimeout(() => setSettled(true), 340)
      return () => {
        cancelAnimationFrame(r)
        window.clearTimeout(t)
      }
    }
    setSettled(false)
    setExpanded(false)
    const t = window.setTimeout(() => setShown(false), 320)
    return () => window.clearTimeout(t)
  }, [open])
  return (
    <div
      hidden={!shown}
      inert={!open}
      className={`grid grid-cols-1 transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${
        expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      } ${className}`}
    >
      {/* min-w-0 + grid-cols-1 (minmax(0,1fr)): a wide child (a chip row that
          scrolls sideways) must not stretch the column past the screen */}
      <div className={`min-h-0 min-w-0 ${settled ? '' : 'overflow-hidden'}`}>{mounted && children}</div>
    </div>
  )
}

/** The look every Show / Hide toggle shares: a neutral surface pill with a soft
 *  lift and a brand glow ring on hover, its chevron badge turning as it opens.
 *  (Redirections use the brand GoLink pill instead, so "go" and "reveal"
 *  never look alike.) */
export const TOGGLE_PILL =
  'group inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-edge bg-surface py-0.5 pl-2.5 pr-0.5 text-[11.5px] font-semibold text-ink-2 shadow-[0_6px_16px_-12px_rgba(0,0,0,0.85)] transition duration-200 hover:-translate-y-px hover:border-brand/45 hover:text-ink hover:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-brand)_12%,transparent),0_8px_20px_-12px_rgba(0,0,0,0.9)] active:translate-y-0 aria-expanded:border-brand/40 aria-expanded:text-ink motion-reduce:transition-none'

/** Inline "Read More ⌄" / "Show Less ⌃" — for clamped text and short inline
 *  lists, in the shared TOGGLE_PILL look (`chip` is kept for old callers; every
 *  toggle is a pill now). */
export function ReadMoreButton({
  open,
  onToggle,
  label = 'Read More',
  lessLabel = 'Show Less',
  chip = false,
  className = '',
}: {
  open: boolean
  onToggle: () => void
  label?: React.ReactNode
  lessLabel?: React.ReactNode
  chip?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      data-chip={chip || undefined}
      className={`${TOGGLE_PILL} ${className}`}
    >
      <span className="truncate">{open ? lessLabel : label}</span>
      <ExpandIcon open={open} size="sm" />
    </button>
  )
}
