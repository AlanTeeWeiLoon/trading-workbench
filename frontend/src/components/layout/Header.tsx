import { useEffect, useMemo, useRef, useState } from 'react'
import { getConsensus, getThemes } from '../../api/client'
import { stockHref, themeHref } from '../../hooks/useHashRoute'
import { usePolling } from '../../hooks/usePolling'
import { useRecentValues } from '../../hooks/useRecentValues'
import { useCurrency } from '../../lib/currency'
import { displayCode, looksLikeTicker, withMarket } from '../../lib/format'
import { rememberThemeName } from '../../lib/themes'
import { SHELL } from '../../lib/layout'
import type { Account, ConsensusItem, Health, ThemeTag } from '../../types'
import { SimulationBadge } from '../ui/SimulationBadge'
import { TickerLogo } from '../ui/TickerLogo'
import { Tooltip } from '../ui/Tooltip'
import { ActivityPanel } from './ActivityPanel'
import { DailyTasks } from './DailyTasks'

/** Normalize free-text to a moomoo code: "nvda" -> "US.NVDA", "HK.700" kept. */
function normalizeCode(raw: string): string | null {
  const s = raw.trim().toUpperCase()
  if (!s) return null
  return withMarket(s)
}

const symOf = (code: string) => (code.split('.').pop() ?? code).toUpperCase()

/** Cross-source stance of a consensus item → a coloured dot + label. */
function stanceOf(it: ConsensusItem): { label: string; color: string } {
  const bull = it.sources.filter((s) => s.stance === 'bullish').length
  const bear = it.sources.filter((s) => s.stance === 'bearish').length
  if (bull > 0 && bear === 0) return { label: 'Bullish', color: '#0ca30c' }
  if (bear > 0 && bull === 0) return { label: 'Bearish', color: '#d03b3b' }
  if (bull > 0 && bear > 0) return { label: 'Mixed', color: '#fab219' }
  return { label: 'Watched', color: '#898781' }
}

function TickerSearch({ account }: { account: Account }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [recents, record, clearRecents] = useRecentValues('ticker-search')
  // The recommended list (42 KB) loads the first time the search opens, not on
  // every page load.
  const [wantRecs, setWantRecs] = useState(false)
  const consensus = usePolling(
    () => (wantRecs ? getConsensus() : Promise.resolve(null as unknown as ConsensusItem[])),
    600_000,
    [wantRecs],
  )
  // Themes too, so "robotics" finds the theme (loaded with the recommendations).
  const themeList = usePolling(
    () => (wantRecs ? getThemes() : Promise.resolve(null as unknown as ThemeTag[])),
    3_600_000,
    [wantRecs],
  )
  const themeHits = useMemo(() => {
    const n = q.trim().toLowerCase()
    if (n.length < 2) return []
    return (themeList.data ?? []).filter((t) => t.name.toLowerCase().includes(n)).slice(0, 5)
  }, [themeList.data, q])
  const boxRef = useRef<HTMLDivElement>(null)

  // Recommended = the freshest cross-source names (latest update first, then
  // more sources), so "what's being talked about now" is one click away.
  const recommended = useMemo(() => {
    const items = (consensus.data ?? []).filter((it) => it.source_count >= 2)
    items.sort(
      (a, b) =>
        (b.latest_date ?? '').localeCompare(a.latest_date ?? '') || b.source_count - a.source_count,
    )
    const needle = q.trim().toUpperCase()
    const matched = needle
      ? items.filter(
          (it) => it.symbol.includes(needle) || (it.name ?? '').toUpperCase().includes(needle),
        )
      : items
    return matched.slice(0, 8)
  }, [consensus.data, q])

  const shownRecents = useMemo(() => {
    const needle = q.trim().toUpperCase()
    return needle ? recents.filter((r) => r.toUpperCase().includes(needle)) : recents
  }, [recents, q])

  const goTheme = (t: ThemeTag) => {
    rememberThemeName(t.code, t.name)
    setQ('')
    setOpen(false)
    ;(document.activeElement as HTMLElement | null)?.blur()
    window.location.hash = themeHref(t.code)
  }

  const go = (raw?: string) => {
    const code = normalizeCode(raw ?? q)
    if (!code) return
    if (looksLikeTicker(code)) record(code)
    setQ('')
    setOpen(false)
    // drop focus so a phone's keyboard closes once the stock page opens
    ;(document.activeElement as HTMLElement | null)?.blur()
    window.location.hash = stockHref(code, account)
  }

  // Close when clicking outside the search box.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const typed = normalizeCode(q)
  // a phone shares the row with Daily Review: the box takes what's left and
  // the placeholder is shortened so it shows in full
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 640px)').matches)
  useEffect(() => {
    const m = window.matchMedia('(min-width: 640px)')
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return (
    <div ref={boxRef} className="relative min-w-0 flex-1 sm:flex-none">
      <svg
        viewBox="0 0 24 24"
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        aria-hidden
      >
        <circle cx="11" cy="11" r="7" />
        <path d="M21 21l-4.3-4.3" strokeLinecap="round" />
      </svg>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => {
          setOpen(true)
          setWantRecs(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go()
          else if (e.key === 'Escape') setOpen(false)
        }}
        placeholder={wide ? 'Search ticker or theme…' : 'Ticker or theme…'}
        aria-label="Search ticker"
        // Fixed width (no focus-grow): expanding on focus reflowed the header
        // controls onto a second line.
        className="w-full rounded-full border sm:w-56 border-hairline bg-surface py-1 pl-8 pr-3 text-sm placeholder:text-ink-muted focus:border-edge focus:outline-none"
      />

      {open && (
        <div className="absolute left-0 top-full z-50 mt-2 max-h-[70vh] w-80 overflow-y-auto rounded-xl border border-hairline bg-page shadow-2xl">
          {typed && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => go()}
              className="flex w-full items-center gap-2 border-b border-hairline px-3 py-2.5 text-left text-sm hover:bg-surface"
            >
              <span className="text-ink-muted">↵</span>
              <span className="text-ink-2">
                Go to <span className="font-semibold text-ink">{displayCode(typed)}</span>
              </span>
            </button>
          )}

          {themeHits.length > 0 && (
            <div className="border-b border-hairline px-3 py-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">Themes</span>
              <div className="-mx-1 mt-1">
                {themeHits.map((t) => (
                  <button
                    key={t.code}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => goTheme(t)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface"
                  >
                    <span aria-hidden className="text-brand">#</span>
                    <span className="min-w-0 flex-1 truncate font-semibold text-ink">{t.name}</span>
                    <span className="shrink-0 text-[10px] text-ink-muted">
                      {t.kind === 'basket' ? 'List' : 'Theme'}
                      {t.size != null && ` · ${t.size}`}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {shownRecents.length > 0 && (
            <div className="px-3 py-2">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Recent Searches
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={clearRecents}
                  className="cursor-pointer text-[10px] font-semibold text-ink-muted hover:text-ink-2"
                >
                  Clear All
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {shownRecents.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => go(r)}
                    className="rounded-full border border-hairline bg-surface px-2.5 py-1 text-xs font-semibold text-ink-2 hover:border-edge hover:text-ink"
                  >
                    {displayCode(r)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="px-3 py-2">
            <div className="mb-1 flex items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Recommended Tickers
              </span>
            </div>
            {recommended.length === 0 ? (
              <p className="py-1 text-xs text-ink-muted">
                {consensus.data === null ? 'Loading…' : 'No cross-source names right now.'}
              </p>
            ) : (
              <div className="-mx-1">
                {recommended.map((it) => {
                  const st = stanceOf(it)
                  return (
                    <button
                      key={it.code}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => go(it.code)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-surface"
                    >
                      <TickerLogo symbol={symOf(it.code)} size={22} />
                      <span className="shrink-0 text-sm font-semibold text-ink">{it.symbol}</span>
                      {it.name && (
                        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-muted">{it.name}</span>
                      )}
                      <span
                        className="ml-auto flex shrink-0 items-center gap-1 text-[10px] font-semibold"
                        style={{ color: st.color }}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: st.color }} />
                        {st.label}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function CurrencyToggle({ side = 'bottom', align = 'end' }: { side?: 'top' | 'bottom'; align?: 'start' | 'end' } = {}) {
  const { display, setDisplay } = useCurrency()
  return (
    <Tooltip
      side={side}
      align={align}
      content="Display currency for P&L figures — converted at USD_SGD_RATE (backend/.env)."
    >
      <div className="inline-flex rounded-full border border-hairline bg-surface p-0.5 text-xs">
        {(['USD', 'SGD'] as const).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={display === c}
            onClick={() => setDisplay(c)}
            className={`cursor-pointer rounded-full px-2 py-0.5 font-semibold ${
              display === c ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
            }`}
          >
            {c}
          </button>
        ))}
      </div>
    </Tooltip>
  )
}

export function Header({
  health,
  error,
  account,
}: {
  health: Health | null
  error: string | null
  account: Account
}) {
  // Positioning + frosted background live on the sticky band in App.tsx, so the
  // safe-area inset is applied once for this and the offline banner.
  return (
    <header className="border-b border-hairline">
      <div className={`${SHELL} flex flex-wrap items-center justify-between gap-3 py-4`}>
        {/* No hamburger: on a phone the bottom tab bar's More tab is the way
            into the full menu (a real page now, not a drawer), and a second
            entry point up here only competed with the title for space. */}
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0">
          <h1 className="bg-gradient-to-r from-ink to-brand bg-clip-text text-lg font-semibold text-transparent">
            Trading Workbench
          </h1>
          {/* The normal state (Paper Only, Real · Read-Only, the account line)
              lives at the foot of the sidebar (and the phone's More page) now.
              Only an ALARM shows up here: Backend Offline, or Halted / orders
              not pinned to simulation. */}
          {!(health && !error && health.trd_env === 'SIMULATE') && (health || error) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <SimulationBadge health={health} error={error} />
            </div>
          )}
          </div>
        </div>
        {/* Review Island (desktop): while Start Review runs in this tab, its
            capsule portals in here, centred between the title and the controls. */}
        <div id="review-island-slot" className="hidden min-w-0 flex-1 justify-center lg:flex" />
        {/* flex-wrap (not shrink-0): on a phone these controls wrap to their own
            row instead of overflowing the header and forcing sideways scroll. */}
        <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
          <TickerSearch account={account} />
          <ActivityPanel />
          <DailyTasks />
          {/* Currency + Help: at the foot of the sidebar (desktop) and on the
              More page (phone). */}
        </div>
      </div>
    </header>
  )
}
