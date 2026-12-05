import { useRef, useState } from 'react'
import { useDismiss } from '../../hooks/useDismiss'
import type { FilterOption } from './FilterPills'

/** The menu surface every filter dropdown shares: the page colour (darker than
 *  the cards it opens over), a brighter edge and a heavy shadow, so it reads
 *  as a layer above a table rather than more rows of it. */
export const MENU_CLS =
  'absolute z-30 mt-1 max-h-72 w-full min-w-[13rem] overflow-y-auto rounded-xl border border-edge bg-page py-1 shadow-[0_18px_40px_rgb(0_0_0/0.55)] ring-1 ring-black/40'

/** Many-of-many filter: a dropdown checklist. `value` is the picked options;
 *  empty means everything (the "All" row). Ticking keeps the menu open so you
 *  can pick several in one go; it closes on an outside tap, Escape or Done.
 *  The trigger names what's picked: "All", the one name, or "Hit, Miss" / "3
 *  picked" once it no longer fits. */
export function MultiFilter({
  label,
  options,
  value,
  onChange,
  allLabel = 'All',
  allCount,
}: {
  label: string
  options: FilterOption[]
  value: string[]
  onChange: (value: string[]) => void
  allLabel?: string
  /** count shown on the All row */
  allCount?: number
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useDismiss(wrap, () => setOpen(false), { active: open })
  const picked = new Set(value)
  const names = options.filter((o) => picked.has(o.value)).map((o) => o.label)
  const summary = names.length === 0 ? allLabel : names.length <= 2 ? names.join(', ') : `${names.length} picked`
  const toggle = (v: string) => onChange(picked.has(v) ? value.filter((x) => x !== v) : [...value, v])

  return (
    <div ref={wrap} className="relative w-full md:w-fit md:min-w-[12rem]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border bg-surface px-3 text-sm hover:border-edge md:h-8 md:text-[13px] ${
          value.length ? 'border-brand/50' : 'border-hairline'
        }`}
      >
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{label}</span>
        <span className={`min-w-0 flex-1 truncate text-left font-medium ${value.length ? 'text-brand' : 'text-ink'}`}>{summary}</span>
        {value.length > 1 && (
          <span className="rounded-full bg-brand/15 px-1.5 text-[11px] font-bold tabular-nums text-brand">{value.length}</span>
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
        <div role="listbox" aria-multiselectable className={MENU_CLS}>
          <Row on={value.length === 0} label={allLabel} count={allCount} onClick={() => onChange([])} />
          <div className="mx-3 my-1 h-px bg-hairline" />
          {options.map((o) => (
            <Row key={o.value} on={picked.has(o.value)} label={o.label} count={o.count} onClick={() => toggle(o.value)} box />
          ))}
          <div className="mt-1 flex items-center justify-between gap-2 border-t border-hairline px-3 pb-1 pt-2">
            <button
              type="button"
              onClick={() => onChange([])}
              disabled={!value.length}
              className="cursor-pointer text-[12px] font-semibold text-ink-muted hover:text-ink disabled:cursor-default disabled:opacity-40"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="cursor-pointer rounded-md bg-brand/15 px-2.5 py-1 text-[12px] font-semibold text-brand hover:bg-brand/25"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Row({ on, label, count, onClick, box = false }: { on: boolean; label: string; count?: number; onClick: () => void; box?: boolean }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={on}
      onClick={onClick}
      className={`flex h-11 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-sm hover:bg-surface active:bg-surface md:h-9 md:text-[13px] ${
        on ? 'font-semibold text-ink' : 'text-ink-2'
      }`}
    >
      <span
        aria-hidden
        className={`grid h-4 w-4 shrink-0 place-items-center border ${box ? 'rounded' : 'rounded-full'} ${
          on ? 'border-brand bg-brand text-page' : 'border-edge'
        }`}
      >
        {on && (
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 12l5 5L20 6" />
          </svg>
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count != null && <span className="tabular-nums text-xs text-ink-muted">{count}</span>}
    </button>
  )
}
