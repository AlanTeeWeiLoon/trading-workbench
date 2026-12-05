import { useState } from 'react'

/* "Key columns" ⇄ "All columns", for the phone.
 *
 * Wide tables shed supporting columns below `md` so they stay readable. That is
 * the right default, but on its own it makes the dropped numbers unreachable on
 * a phone — and a column you deliberately added isn't noise, it just isn't the
 * first thing you look at. This is the way back to it.
 *
 * All the work is one class. `cols-all` on a table's container overrides the
 * `hidden md:table-cell` on its cells (and swaps a card list back to its table),
 * so the full desk table returns and scrolls sideways. See index.css — the rules
 * are deliberately unlayered, which is what lets them beat Tailwind's `.hidden`;
 * nothing needs !important, and nothing changes at `md` and up, where the
 * columns were never hidden in the first place.
 *
 * Deliberately per-table and not remembered: it's "let me check that number",
 * not a mode you live in. If it turns out you always want it, that's a signal
 * the default column set is wrong, not that this should persist.
 */
export function useAllColumns(): {
  all: boolean
  setAll: (v: boolean) => void
  /** Spread onto the table's container. */
  cls: string
} {
  const [all, setAll] = useState(false)
  return { all, setAll, cls: all ? 'cols-all' : '' }
}

export function ColumnsToggle({
  all,
  setAll,
  className = '',
}: {
  all: boolean
  setAll: (v: boolean) => void
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={() => setAll(!all)}
      aria-pressed={all}
      title={
        all
          ? 'Back to the columns that matter most on a phone'
          : 'Show every column — the table scrolls sideways'
      }
      // md:hidden: above `md` no column is hidden, so the control would be a
      // button that does nothing.
      // cols-keep: this button is `md:hidden`, and `.cols-all` hides those --
      // without the opt-out it would vanish the moment you switched it on.
      className={`cols-keep cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold md:hidden ${
        all
          ? 'border-brand/50 bg-brand/10 text-brand'
          : 'border-hairline text-ink-muted active:text-ink-2'
      } ${className}`}
    >
      {all ? '↹ Key columns' : '↹ All columns'}
    </button>
  )
}
