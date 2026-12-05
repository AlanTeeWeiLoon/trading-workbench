import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { pushToast } from '../../lib/toast'
import { createPortal } from 'react-dom'
import { addToWatchlist, removeFromWatchlist } from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { useTickerTags } from '../../hooks/useTickerTags'
import { displayCode } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'

const StarIcon = ({ filled }: { filled: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    className="h-4 w-4"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth={filled ? 0 : 1.8}
    aria-hidden
  >
    <path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" />
  </svg>
)

const CheckIcon = () => (
  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
    <path d="m5 12 5 5L20 7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const MENU_WIDTH = 240 // px — matches w-60

/**
 * "Add to Watchlist" control with a group picker (Option A — pick each time,
 * last-used group remembered). Opens a menu of the user's moomoo custom groups;
 * clicking one toggles this ticker in/out of that group. Watchlists are
 * user-level, so the edit syncs to the moomoo desktop/mobile apps too.
 *
 * `variant="button"` renders a labeled pill (stock page); `variant="icon"`
 * renders a bare star (table rows / scan-result chips).
 *
 * The menu renders through a portal with fixed positioning so it is never
 * clipped by a scrollable results container (the funnel / scanner lists).
 */
export function WatchlistButton({
  code,
  variant = 'button',
}: {
  code: string
  variant?: 'button' | 'icon'
}) {
  const { tagsFor, groupNames, refreshWatchlists } = useTickerTags()
  const inGroups = new Set(tagsFor(code).watchlists)
  const watching = inGroups.size > 0

  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null) // group name being changed
  const canWrite = useCanWrite()
  const [error, setError] = useState<string | null>(null)
  const [lastGroup, setLastGroup] = useLocalState<string>('watchlist.lastGroup', '')
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return
    // Right-align the menu to the button, clamped into the viewport.
    const left = Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8))
    setPos({ top: r.bottom + 4, left })
  }

  useLayoutEffect(() => {
    if (open) place()
  }, [open])

  // Close on outside click / Escape; reposition-away (close) on scroll/resize
  // so the fixed menu never drifts away from its button.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    // Close when the PAGE / a results container scrolls (the fixed menu would
    // drift from its button) — but NOT when the user scrolls WITHIN the menu's
    // own list, which is how they reach groups past the first few.
    const onScroll = (e: Event) => {
      const t = e.target as Node | null
      if (t && menuRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true) // capture: catch inner scrollers
    window.addEventListener('resize', onScroll)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [open])

  const toggle = async (group: string) => {
    if (busy || !canWrite) return
    const isIn = inGroups.has(group)
    setBusy(group)
    setError(null)
    try {
      const sym = code.split('.').pop()
      if (isIn) {
        await removeFromWatchlist(group, code)
        pushToast(`${sym} removed from ${group}`, {
          tone: 'success',
          action: {
            label: 'Undo',
            run: () =>
              void addToWatchlist(group, code)
                .then(() => {
                  refreshWatchlists()
                  pushToast(`${sym} back in ${group}`, { tone: 'success' })
                })
                .catch((e) => pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })),
          },
        })
      } else {
        await addToWatchlist(group, code)
        setLastGroup(group)
        pushToast(`${sym} added to ${group}`, { tone: 'success' })
      }
      refreshWatchlists()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  // Show the last-used group first, then the rest in the order returned.
  const ordered = [...groupNames].sort((a, b) => {
    if (a === lastGroup) return -1
    if (b === lastGroup) return 1
    return 0
  })

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={watching ? `In watchlist: ${[...inGroups].join(', ')}` : 'Add to a watchlist'}
        className={
          variant === 'icon'
            ? `cursor-pointer rounded p-0.5 ${watching ? 'text-brand' : 'text-ink-muted hover:text-ink-2'}`
            : `inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                watching
                  ? 'border-brand/50 bg-brand/10 text-brand'
                  : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
              }`
        }
      >
        <StarIcon filled={watching} />
        {variant === 'button' && <span>{watching ? 'Watching' : 'Watchlist'}</span>}
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ position: 'fixed', top: pos.top, left: pos.left, width: MENU_WIDTH }}
            className="z-50 rounded-xl border border-hairline bg-surface p-1.5 shadow-lg"
          >
            <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              {displayCode(code)} · Watchlists
            </p>
            {groupNames.length === 0 ? (
              <p className="px-2 py-2 text-xs text-ink-muted">
                No watchlist groups yet. Create one in the moomoo app and it will show up here.
              </p>
            ) : (
              <div className="max-h-64 overflow-y-auto">
                {ordered.map((g) => {
                  const isIn = inGroups.has(g)
                  const isBusy = busy === g
                  return (
                    <button
                      key={g}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={isIn}
                      disabled={busy != null || !canWrite}
                      title={canWrite ? undefined : CANNOT_WRITE_HINT}
                      onClick={() => toggle(g)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-edge/60 disabled:cursor-wait disabled:opacity-60"
                    >
                      <span className="truncate">
                        {g}
                        {g === lastGroup && !isIn && (
                          <span className="ml-1.5 text-[10px] font-normal text-ink-muted">recent</span>
                        )}
                      </span>
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded ${
                          isIn ? 'bg-brand/20 text-brand' : 'text-ink-muted'
                        }`}
                      >
                        {isBusy ? <Spinner /> : isIn ? <CheckIcon /> : <span className="text-base leading-none">+</span>}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
            {error && <p className="px-2 py-1 text-[11px] text-down">{error}</p>}
          </div>,
          document.body,
        )}
    </>
  )
}

const Spinner = () => (
  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 animate-spin" fill="none" aria-hidden>
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" className="opacity-25" />
    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
)
