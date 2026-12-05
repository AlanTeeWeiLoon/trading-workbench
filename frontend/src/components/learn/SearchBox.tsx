// The Learn search field - one look on every Learn tab (Video Lessons and
// Financial Terms): a magnifier on the left, and while typed in, "N found"
// plus a Clear button on the right. Esc clears it.
export function LearnSearchBox({
  value,
  onChange,
  count,
  placeholder,
  label,
}: {
  value: string
  onChange: (v: string) => void
  /** shown as "N found" while there's a query; null hides it */
  count: number | null
  placeholder: string
  label: string
}) {
  return (
    <div className="relative">
      <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onChange('')}
        placeholder={placeholder}
        aria-label={label}
        // the right padding makes room for "N found" + Clear, so only while typed in
        className={`h-9 w-full truncate rounded-xl border border-hairline bg-surface pl-9 ${value ? 'pr-24' : 'pr-3'} text-[13.5px] text-ink placeholder:text-ink-muted focus:border-edge focus:outline-none [&::-webkit-search-cancel-button]:hidden`}
      />
      {value && (
        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-2">
          {count != null && <span className="text-[11.5px] tabular-nums text-ink-muted">{count} found</span>}
          <button
            type="button"
            onClick={() => onChange('')}
            className="rounded-md px-1.5 py-0.5 text-[12px] text-ink-muted hover:bg-page hover:text-ink"
            aria-label="Clear search"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  )
}
