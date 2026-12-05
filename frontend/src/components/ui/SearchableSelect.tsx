// A drop-in replacement for a native <select> with the app's dark styling and an
// optional search box — for pickers whose list grows (tickers, strategies) and
// gets awkward to scroll. Controlled: pass `value` + `onChange`. Keyboard: type to
// filter (when searchable), ↑/↓ to move, Enter to pick, Esc to close; closes on
// click-outside and on scroll (so the menu never floats over the sticky header).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

export type SelectOption = { value: string; label: string; sublabel?: string }

// Scrolls its text on hover when the label is too long to fit — so the full name
// is still readable without a wider column. No-op when the text already fits.
function Marquee({ text, className = '' }: { text: string; className?: string }) {
  const outer = useRef<HTMLSpanElement>(null)
  const inner = useRef<HTMLSpanElement>(null)
  const [dist, setDist] = useState(0)
  useLayoutEffect(() => {
    const o = outer.current
    const i = inner.current
    if (!o || !i) return
    setDist(Math.max(0, i.scrollWidth - o.clientWidth))
  }, [text])
  return (
    <span
      ref={outer}
      title={text}
      className={`group/mq relative block min-w-0 flex-1 overflow-hidden whitespace-nowrap ${className}`}
    >
      <span
        ref={inner}
        className="inline-block whitespace-nowrap transition-transform ease-linear group-hover/mq:translate-x-[var(--mq)]"
        style={
          dist > 0
            ? ({ '--mq': `-${dist}px`, transitionDuration: `${Math.max(500, dist * 16)}ms` } as React.CSSProperties)
            : undefined
        }
      >
        {text}
      </span>
    </span>
  )
}

export function SearchableSelect({
  value,
  onChange,
  options,
  emptyLabel,
  placeholder = 'Select…',
  buttonClassName = '',
  menuWidth = 'min-w-full w-56',
  menuAlign = 'left',
  searchable = true,
  title,
}: {
  value: string
  onChange: (v: string) => void
  options: SelectOption[]
  /** When set, prepends an option with value '' (e.g. "All tickers"). */
  emptyLabel?: string
  placeholder?: string
  buttonClassName?: string
  menuWidth?: string
  /** Which edge the popup aligns to. Use 'right' for controls near a panel's
   *  right edge so the menu opens leftward instead of spilling past it. */
  menuAlign?: 'left' | 'right'
  /** Show the filter box. Reserve for long lists (tickers, strategies); plain
   *  enum pickers pass false for the styled menu without a search box. */
  searchable?: boolean
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const all: SelectOption[] = useMemo(
    () => (emptyLabel != null ? [{ value: '', label: emptyLabel }, ...options] : options),
    [options, emptyLabel],
  )
  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase()
    if (!n) return all
    return all.filter(
      (o) =>
        o.label.toLowerCase().includes(n) ||
        o.value.toLowerCase().includes(n) ||
        (o.sublabel ?? '').toLowerCase().includes(n),
    )
  }, [all, q])

  const selected = all.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    setQ('')
    setActive(Math.max(0, all.findIndex((o) => o.value === value)))
    const t = setTimeout(() => (searchable ? inputRef.current : menuRef.current)?.focus(), 0)
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    // Close when the page scrolls — the menu is absolutely positioned and would
    // otherwise slide up over the sticky header. Capture-phase catches scrolling
    // ancestors; ignore scrolls inside our own (long, scrollable) option list.
    const onScroll = (e: Event) => {
      if (rootRef.current && rootRef.current.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      clearTimeout(t)
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (v: string) => {
    onChange(v)
    setOpen(false)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const o = filtered[active]
      if (o) pick(o.value)
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title}
        className={`flex cursor-pointer items-center justify-between gap-2 ${buttonClassName}`}
      >
        <Marquee text={selected ? selected.label : placeholder} className={selected ? '' : 'text-ink-muted'} />
        <span aria-hidden className="shrink-0 text-[9px] text-ink-muted">
          ▾
        </span>
      </button>

      {open && (
        <div
          className={`absolute top-full z-50 mt-1 ${menuAlign === 'right' ? 'right-0' : 'left-0'} ${menuWidth} rounded-lg border border-hairline bg-page shadow-2xl`}
        >
          {searchable && (
            <div className="border-b border-hairline p-1.5">
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value)
                  setActive(0)
                }}
                onKeyDown={onKeyDown}
                placeholder="Search…"
                className="w-full rounded-md border border-hairline bg-surface px-2 py-1 text-xs focus:border-edge focus:outline-none"
              />
            </div>
          )}
          <div
            ref={menuRef}
            tabIndex={searchable ? undefined : -1}
            onKeyDown={searchable ? undefined : onKeyDown}
            className="max-h-60 overflow-y-auto py-1 focus:outline-none"
            role="listbox"
          >
            {filtered.length === 0 ? (
              <p className="px-3 py-2 text-xs text-ink-muted">No match</p>
            ) : (
              filtered.map((o, i) => (
                <button
                  key={o.value || '__all'}
                  type="button"
                  role="option"
                  aria-selected={o.value === value}
                  onClick={() => pick(o.value)}
                  onMouseEnter={() => setActive(i)}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                    i === active ? 'bg-surface' : ''
                  } ${o.value === value ? 'font-semibold text-ink' : 'text-ink-2'}`}
                >
                  <Marquee text={o.label} />
                  {o.sublabel && <span className="shrink-0 text-[11px] text-ink-muted">{o.sublabel}</span>}
                  {o.value === value && (
                    <span aria-hidden className="shrink-0 text-[11px] text-ink-muted">
                      ✓
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
