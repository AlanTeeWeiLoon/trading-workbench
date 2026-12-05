import { AccountSwitch, useAccount } from '../../lib/account'
import { RealAmountsToggle } from '../../lib/privacy'
import { useCurrency } from '../../lib/currency'
import { toggleHints, useHints } from '../../lib/hints'
import { useEffect, useRef, useState } from 'react'
import type { NavBadge } from '../../api/client'
import { useHeaderHeight } from '../../hooks/useHeaderHeight'
import { useLocalState } from '../../hooks/usePersistentState'
import type { Route } from '../../hooks/useHashRoute'
import { BADGE_KIND, BADGE_TITLE, hasBadge, useNavBadges } from '../../lib/navBadges'
import type { Health } from '../../types'
import { GoLink } from '../ui/GoLink'
import { SimulationBadge } from '../ui/SimulationBadge'

// The nav has two modes, remembered across sessions:
//   pinned   — always expanded, holds its own column in the layout (default)
//   collapsed— a narrow icon rail; hovering floats the full menu OVER the page
//              (an overlay, so the content underneath never reflows) and the
//              footer's toggle locks it back open.
// Items carry "new since you last looked" badges (lib/navBadges), and the foot
// of the rail holds the account status + preferences that used to crowd the
// header.

export interface NavLink {
  href: string
  label: string
  view: string
  icon: string // key into ICONS
}

/** 24×24 stroke paths — one per destination, so the collapsed rail stays
 *  readable without labels. Exported so page headers can show the SAME icon
 *  beside their title (see ui/PageIcon). */
export const ICONS: Record<string, string> = {
  dashboard: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  account: 'M3 8a2 2 0 012-2h14a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 10h18M16 15h2',
  watchlist: 'M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.9-5.3-2.8-5.3 2.8 1-5.9-4.2-4.1 5.9-.9z',
  alerts: 'M18 8a6 6 0 10-12 0c0 6-2.5 8-2.5 8h17S18 14 18 8M13.7 20a2 2 0 01-3.4 0',
  signals: 'M4.9 19.1a10 10 0 010-14.2M19.1 4.9a10 10 0 010 14.2M8.1 15.9a5 5 0 010-7.8M15.9 8.1a5 5 0 010 7.8M12 12h.01',
  screener: 'M3 5h18l-7 8.5V20l-4-2.2v-4.3z',
  themes: 'M3 11.6V4a1 1 0 011-1h7.6l9.1 9.1a1 1 0 010 1.4l-7.2 7.2a1 1 0 01-1.4 0zM7.5 7.5h.01',
  earnings: 'M4 5h16a1 1 0 011 1v13a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1zM3 9h18M8 3v4M16 3v4M7.5 13h2M14.5 13h2M7.5 16.5h2M14.5 16.5h2',
  valuation: 'M3.5 16a8.5 8.5 0 0117 0M12 16l4.2-4.4M12 16h.01M4 20h16',
  qmi: 'M9 5h11M9 12h11M9 19h11M4 5l1 1 2-2M4 12l1 1 2-2M4 19l1 1 2-2',
  strategies: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z',
  backtest: 'M9 3h6M10 3v6.2L4.7 18a2 2 0 001.7 3h11.2a2 2 0 001.7-3L14 9.2V3M7.5 15h9',
  'chart-scan': 'M10 4a6 6 0 100 12 6 6 0 000-12zM14.5 14.5L20 20M8 11v-2M10 12v-4M12 11v-3',
  news: 'M4 5h11a1 1 0 011 1v13H5a1 1 0 01-1-1zM16 9h3a1 1 0 011 1v8a1 1 0 01-1 1M7 9h6M7 12.5h6M7 16h4',
  insight: 'M9.5 18h5M10.5 21h3M12 3a6 6 0 00-3.6 10.8c.6.4.9 1.1.9 1.8v.4h5.4v-.4c0-.7.3-1.4.9-1.8A6 6 0 0012 3z',
  learn: 'M3 7l9-4 9 4-9 4zM7 9.5V15c0 1.1 2.2 2.5 5 2.5s5-1.4 5-2.5V9.5M21 7v5',
  notes: 'M5 4a1 1 0 011-1h8l5 5v11a1 1 0 01-1 1H6a1 1 0 01-1-1zM14 3v5h5M8.5 13h7M8.5 16.5h4.5',
  mail: 'M3 6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2zM3.5 6.5l8.5 6.5 8.5-6.5',
  // Not a destination in SECTIONS — it's the phone's More tab and the More
  // page's own title glyph, so both wear the same three bars.
  more: 'M4 6h16M4 12h16M4 18h16',
  // the stock page's Chart group (candlesticks)
  candles: 'M7 3v3M7 16v4M5 6h4v10H5zM17 5v4M17 17v2M15 9h4v8h-4z',
  compare: 'M4 20V11M9.5 20V5M15 20v-6M20.5 20V8M2 20h20',
  rankings: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3',
  tools: 'M14.7 6.3a4 4 0 00-5.4 5.4L3.5 17.5a1.5 1.5 0 002.1 2.1l5.8-5.8a4 4 0 005.4-5.4l-2.5 2.5-2.1-.4-.4-2.1z',
  preferences: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4',
}

/** The single source of truth for "every page this app has": the desktop rail
 *  renders it as a column, the phone's More page (pages/MorePage) renders the
 *  same list as a full screen. Add a destination here and it lights up in
 *  both. */
/** Each menu group's dot colour (the app's section accents). */
const SECTION_TINT: Record<string, string> = {
  Portfolio: '#6366f1',
  Setups: '#199e70',
  Research: '#22b8cf',
  Sources: '#a78bfa',
  Library: '#46b3a3',
}

export const SECTIONS: { title: string; links: NavLink[] }[] = [
  // Grouped by what you're doing: your money, setups to act on, stocks to dig
  // into, what the sources say, and your own reference shelf.
  {
    title: 'Portfolio',
    links: [
      { href: '#/', label: 'Dashboard', view: 'home', icon: 'dashboard' },
      { href: '#/account', label: 'Account', view: 'account', icon: 'account' },
      { href: '#/watchlist', label: 'Watchlist', view: 'watchlist', icon: 'watchlist' },
      { href: '#/alerts', label: 'Alerts', view: 'alerts', icon: 'alerts' },
    ],
  },
  {
    title: 'Setups',
    links: [
      { href: '#/signals', label: 'Signals', view: 'signals', icon: 'signals' },
      { href: '#/strategies', label: 'Strategies', view: 'strategies', icon: 'strategies' },
      { href: '#/backtest', label: 'Backtest', view: 'backtest', icon: 'backtest' },
    ],
  },
  {
    title: 'Research',
    links: [
      { href: '#/screener', label: 'Screener', view: 'screener', icon: 'screener' },
      { href: '#/rankings', label: 'Rankings', view: 'rankings', icon: 'rankings' },
      // one entry for both valuation tools (Fair Value + QMI Scanner tabs)
      { href: '#/valuation', label: 'Valuation', view: 'valuation', icon: 'valuation' },
      { href: '#/earnings', label: 'Earnings', view: 'earnings', icon: 'earnings' },
      { href: '#/compare', label: 'Compare', view: 'compare', icon: 'compare' },
    ],
  },
  {
    title: 'Sources',
    links: [
      { href: '#/insight', label: 'Insight', view: 'insight', icon: 'insight' },
      { href: '#/news', label: 'News', view: 'news', icon: 'news' },
      { href: '#/mail', label: 'Mail Digest', view: 'mail', icon: 'mail' },
    ],
  },
  {
    title: 'Library',
    links: [
      { href: '#/learn', label: 'Learn', view: 'learn', icon: 'learn' },
      { href: '#/notes', label: 'Notes', view: 'notes', icon: 'notes' },
      { href: '#/tools', label: 'Tools', view: 'tools', icon: 'tools' },
    ],
  },
]

export function NavIcon({ name }: { name: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[18px] w-[18px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={ICONS[name]} />
    </svg>
  )
}

/** The "new here" mark beside a menu item: a red count, a dot for busy feeds,
 *  or a "New" tag. `rail` = the collapsed icon rail, where only a corner dot
 *  fits. Exported for the phone tab bar and the More page. */
export function NavBadgeMark({ view, b, rail = false }: { view: string; b: NavBadge | undefined; rail?: boolean }) {
  if (!b || !hasBadge(b)) return null
  const kind = BADGE_KIND[view] ?? 'dot'
  const title = BADGE_TITLE[view]?.(b.count) ?? 'New'
  if (rail) {
    return <span aria-label={title} title={title} className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-down ring-2 ring-page" />
  }
  if (kind === 'new' && !b.count) {
    return (
      <span title={title} className="ml-auto rounded-full bg-up/15 px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wide text-up">
        New
      </span>
    )
  }
  if (kind === 'dot') return <span aria-label={title} title={title} className="ml-auto h-2 w-2 rounded-full bg-down" />
  return (
    <span title={title} className="ml-auto min-w-[18px] rounded-full bg-down px-1.5 text-center text-[10px] font-bold leading-[18px] text-white tabular-nums">
      {b.count > 99 ? '99+' : b.count}
    </span>
  )
}

/** Account status, preferences and the collapse control, docked at the foot of
 *  the rail — always at hand, never shouting from the header. The alarm states
 *  (Backend Offline, Halted) still show in the header. */
function RailFooter({
  expanded,
  pinned,
  onToggle,
  health,
  error,
}: {
  expanded: boolean
  pinned: boolean
  onToggle: () => void
  health: Health | null
  error: string | null
}) {
  const sim = !!health && !error && health.trd_env === 'SIMULATE'
  const status = health
    ? `Paper ${health.paper_acc_id} · ${
        health.real_acc_id != null ? `Real ${health.real_acc_id} (read-only)` : 'No real account attached'
      } · ${health.security_firm} · ${health.market} · ${health.opend_connected ? 'OpenD connected' : 'OpenD unreachable'}`
    : error
      ? 'Backend offline'
      : 'Connecting…'
  const toggle = (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={pinned}
      aria-label={pinned ? 'Collapse the menu' : 'Keep the menu open'}
      title={pinned ? 'Collapse the menu to icons' : 'Keep the menu open'}
      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface hover:text-ink"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 5v14" />
        <path d={pinned ? 'M15 7l-5 5 5 5M10 12h10' : 'M13 7l5 5-5 5M18 12H8'} />
      </svg>
    </button>
  )
  if (!expanded) {
    return (
      <div className="flex flex-col items-center gap-2 border-t border-hairline pt-2">
        <span
          title={status}
          className={`h-2 w-2 rounded-full ${sim ? 'animate-pulse bg-warn' : error ? 'bg-ink-muted' : 'bg-down'}`}
        />
        {health?.real_acc_id != null && <RealAmountsToggle variant="icon" />}
        {toggle}
      </div>
    )
  }
  // One compact row: each chip shows what's picked now; hover (or tap / focus)
  // opens the choices above it. Keeps the foot short, so the menu above fits.
  return (
    <div className="relative flex items-center gap-1 border-t border-hairline px-1.5 pt-2">
      {sim ? <AccountChip status={status} /> : <SimulationBadge health={health} error={error} />}
      {health?.real_acc_id != null && <RealAmountsToggle variant="icon" />}
      <CurrencyChip />
      <SettingsChip />
      <span className="ml-auto">{toggle}</span>
    </div>
  )
}

/** A footer chip: shows the current value; hovering, focusing or tapping it
 *  opens its choices in a small card above (the hover bridge is padding, so
 *  moving the pointer up into the card never closes it). */
function FootChip({
  chip,
  title,
  children,
}: {
  chip: React.ReactNode
  title: string
  children: React.ReactNode
}) {
  const [hover, setOpen] = useState(false)
  // a click pins the card open (until a click elsewhere or Esc), so it never
  // depends on keeping the pointer still
  const [pinned, setPinned] = useState(false)
  const open = hover || pinned
  const ref = useRef<HTMLDivElement>(null)
  // Leaving closes it after a grace period, not at once: the pointer crosses
  // the row's top padding on its way up into the card, and a slightly-off
  // path must not slam it shut. Coming back (chip or card) cancels the close.
  const closeTimer = useRef<number | undefined>(undefined)
  const keep = () => {
    window.clearTimeout(closeTimer.current)
    setOpen(true)
  }
  const later = () => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setOpen(false), 350)
  }
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
        setPinned(false)
      }
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        setPinned(false)
      }
    }
    document.addEventListener('pointerdown', off, true)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', off, true)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div
      ref={ref}
      className="shrink-0"
      onMouseEnter={keep}
      onMouseLeave={later}
      onFocus={() => setOpen(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false)
      }}
    >
      <button
        type="button"
        onClick={() => setPinned((v) => !v)}
        aria-expanded={open}
        aria-label={title}
        className={`flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2 text-[11px] font-bold uppercase tracking-wide transition ${
          open ? 'border-brand/50 bg-brand/10 text-ink' : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
        }`}
      >
        {chip}
      </button>
      {open && (
        <div className="absolute inset-x-0 bottom-full z-30 pb-1.5" onMouseEnter={keep} onMouseLeave={later}>
          <div className="ui-pop rounded-xl border border-hairline bg-surface p-2.5 shadow-2xl">
            <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-widest text-ink-muted">{title}</p>
            {children}
          </div>
        </div>
      )}
    </div>
  )
}

function AccountChip({ status }: { status: string }) {
  const { account } = useAccount()
  return (
    <FootChip
      title="Account"
      chip={
        <>
          <span className={`h-1.5 w-1.5 rounded-full ${account === 'real' ? 'bg-ink-2' : 'bg-brand'}`} />
          {account === 'real' ? 'Real' : 'Paper'}
        </>
      }
    >
      <AccountSwitch />
      <p className="mt-2 text-[11px] leading-snug text-ink-muted">{status}</p>
      {account === 'real' && (
        <div className="mt-2 flex items-center gap-2 border-t border-hairline pt-2 text-[11px] text-ink-muted">
          Real Amounts <RealAmountsToggle />
        </div>
      )}
    </FootChip>
  )
}

function CurrencyChip() {
  const { display, setDisplay } = useCurrency()
  return (
    <FootChip title="Display Currency" chip={display}>
      <div className="inline-flex rounded-full border border-hairline bg-page/60 p-0.5 text-xs">
        {(['USD', 'SGD'] as const).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={display === c}
            onClick={() => setDisplay(c)}
            className={`cursor-pointer rounded-full px-2.5 py-0.5 font-semibold ${
              display === c ? 'bg-brand text-on-brand' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {c}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[11px] leading-snug text-ink-muted">P&amp;L figures, converted at USD_SGD_RATE.</p>
    </FootChip>
  )
}

function SettingsChip() {
  const on = useHints()
  return (
    <FootChip
      title="Settings"
      chip={
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d={ICONS.preferences} />
        </svg>
      }
    >
      <p className="mb-1 text-[11.5px] font-semibold text-ink-2">Help Text</p>
      <div className="inline-flex rounded-full border border-hairline bg-page/60 p-0.5 text-xs">
        {([true, false] as const).map((v) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={on === v}
            onClick={() => on !== v && toggleHints()}
            className={`cursor-pointer rounded-full px-2.5 py-0.5 font-semibold ${
              on === v ? 'bg-brand text-on-brand' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {v ? 'Shown' : 'Hidden'}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-ink-muted">The explanatory text under titles and controls.</p>
      <div className="mt-2.5 border-t border-hairline pt-2">
        <GoLink href="#/preferences">All Preferences</GoLink>
      </div>
    </FootChip>
  )
}

/** How long the pointer rests on the collapsed rail before the menu opens. */
const DWELL_MS = 700

export function Sidebar({ route, health, error }: { route: Route; health: Health | null; error: string | null }) {
  const [pinned, setPinned] = useLocalState('nav.pinned', true)
  // Preferences → Navigation: menu items you chose to hide (never the page you're on).
  const [navHidden] = useLocalState<string[]>('nav.hidden', [])
  const [hover, setHover] = useState(false)
  // Pointer resting on the collapsed rail, before it opens: drives the
  // "charging" bar along its edge so the wait reads as intent, not lag.
  const [charging, setCharging] = useState(false)
  // After you collapse it the pointer is still over the rail: without this the
  // hover fly-out would open it straight back up. Cleared once you leave.
  const [suppress, setSuppress] = useState(false)
  const enterTimer = useRef(0)
  const leaveTimer = useRef(0)
  const top = useHeaderHeight()
  const badges = useNavBadges(route.view)
  // Collapsed + hovered = the menu floats over the page; pinned = it holds a
  // real column. `expanded` is what the panel renders; `pinned` is what the
  // layout reserves.
  const expanded = pinned || (hover && !suppress)
  const floating = !pinned && hover && !suppress
  // Stock detail pages are reached from the dashboard — keep it highlighted.
  // Chart Scan has no menu entry (it's opened from a Backtest chart), so it
  // lights Backtest.
  const active =
    route.view === 'stock' ? 'home' : route.view === 'chart-scan' ? 'backtest' : route.view === 'qmi' ? 'valuation' : route.view

  const onEnter = () => {
    window.clearTimeout(leaveTimer.current)
    if (hover) return // came back before it closed: stay open
    // Rest on the rail for DWELL_MS to open it: passing the pointer over it
    // on the way to the page no longer flings the menu across the content.
    // The icons stay clickable the whole time.
    setCharging(true)
    enterTimer.current = window.setTimeout(() => {
      setCharging(false)
      setHover(true)
    }, DWELL_MS)
  }
  const onLeave = () => {
    window.clearTimeout(enterTimer.current)
    setCharging(false)
    leaveTimer.current = window.setTimeout(() => {
      setHover(false)
      setSuppress(false)
    }, 180)
  }
  useEffect(
    () => () => {
      window.clearTimeout(enterTimer.current)
      window.clearTimeout(leaveTimer.current)
    },
    [],
  )
  const toggle = () => {
    if (pinned) setSuppress(true) // collapse now, even with the pointer on it
    setPinned((v) => !v)
  }

  // The rail is desktop-only. Below `lg` there is no rail and no drawer: the
  // phone gets a bottom tab bar for the four daily screens and a real More
  // PAGE for the rest (pages/MorePage) — navigable, linkable and reachable
  // with the back button in a way a slide-over overlay never was.
  return (
    <nav
      className={`relative hidden shrink-0 transition-[width] duration-200 lg:block ${pinned ? 'w-48' : 'w-12'}`}
      aria-label="Main"
    >
      <div
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        // keyboard users open it at once (no dwell for focus)
        onFocus={(e) => {
          // keyboard focus only - a mouse click on an icon just navigates
          if (!pinned && !suppress && (e.target as HTMLElement).matches?.(':focus-visible')) {
            window.clearTimeout(enterTimer.current)
            setCharging(false)
            setHover(true)
          }
        }}
        style={{ top: top + 16, maxHeight: `calc(100vh - ${top + 32}px)` }}
        className={`sticky flex flex-col overflow-hidden transition-[width,box-shadow] duration-300 ease-[cubic-bezier(0.2,0.7,0.2,1)] ${
          expanded ? 'w-48' : 'w-12'
        } ${
          pinned ? '' : `rounded-xl border py-2 ${floating ? 'z-20 border-hairline bg-surface shadow-2xl' : 'border-transparent'}`
        }`}
      >
        {/* The dwell, made visible: an accent line fills down the rail's edge
            while the pointer rests on it, and the menu opens as it completes.
            Leaving early drains it back. */}
        {!pinned && !expanded && (
          <span aria-hidden className="pointer-events-none absolute inset-y-3 right-0 w-[2px] overflow-hidden rounded-full">
            <span
              className={`block h-full w-full origin-top rounded-full bg-gradient-to-b from-brand via-brand/70 to-[#7c6cf0]/40 ${
                charging ? 'scale-y-100 opacity-100' : 'scale-y-0 opacity-0'
              }`}
              style={{
                transitionProperty: 'scale, transform, opacity',
                transitionDuration: charging ? `${DWELL_MS}ms, ${DWELL_MS}ms, 150ms` : '220ms, 220ms, 220ms',
                transitionTimingFunction: charging ? 'cubic-bezier(0.4,0,0.6,1)' : 'ease-out',
              }}
            />
          </span>
        )}
        <div
          className={`min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden pb-3 ${floating ? 'px-1.5' : ''}`}
          style={{ scrollbarWidth: 'none' }}
        >
          {SECTIONS.map((section) => ({ ...section, links: section.links.filter((l) => !navHidden.includes(l.view) || l.view === active) }))
            .filter((section) => section.links.length > 0)
            .map((section, si) => (
            <div key={section.title}>
              {/* The group header is the SAME height in both states (title when
                  open, a hairline when collapsed), so opening the rail never
                  shifts the icons: the item under the pointer stays under it. */}
              {expanded ? (
                // a coloured dot + brighter label + a fading rule, so each group
                // reads as its own block (same h-5 as the collapsed hairline)
                // A label, not a link: small muted caps on a rule, no hover, no
                // pointer — set apart from the items by size, colour and the
                // group's tinted tick (same h-5 as the collapsed hairline).
                <p className="pointer-events-none mb-1 flex h-5 cursor-default select-none items-center gap-1.5 pl-3 pr-1 text-[9.5px] font-semibold uppercase leading-5 tracking-[0.2em] text-ink-muted">
                  <span aria-hidden className="h-2.5 w-[2px] shrink-0 rounded-full opacity-80" style={{ backgroundColor: SECTION_TINT[section.title] ?? 'var(--color-brand)' }} />
                  <span className="truncate">{section.title}</span>
                  <span aria-hidden className="ml-1 h-px min-w-3 flex-1 bg-gradient-to-r from-hairline via-hairline to-transparent" />
                </p>
              ) : (
                <div aria-hidden className="mb-1 flex h-5 items-center px-3">
                  {si > 0 && <span className="w-full border-t border-hairline" />}
                </div>
              )}
              <ul className="space-y-0.5">
                {section.links.map((link) => {
                  const on = active === link.view
                  return (
                    <li key={link.view}>
                      <a
                        href={link.href}
                        title={expanded ? undefined : link.label}
                        aria-current={on ? 'page' : undefined}
                        className={`group relative flex h-8 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 text-sm transition-colors ${
                          on ? 'bg-surface font-medium text-ink' : 'text-ink-2 hover:bg-surface hover:text-ink'
                        }`}
                      >
                        {/* Accent bar marks the current page. */}
                        {on && (
                          <span
                            aria-hidden
                            className="absolute inset-y-1.5 left-0 w-[3px] rounded-full"
                            style={{ backgroundColor: 'var(--color-brand)' }}
                          />
                        )}
                        <span className={`transition-colors ${on ? 'text-brand' : 'text-ink-muted group-hover:text-ink-2'}`}>
                          <NavIcon name={link.icon} />
                        </span>
                        {expanded && <span>{link.label}</span>}
                        {!on && <NavBadgeMark view={link.view} b={badges[link.view]} rail={!expanded} />}
                      </a>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
        <RailFooter expanded={expanded} pinned={pinned} onToggle={toggle} health={health} error={error} />
      </div>
    </nav>
  )
}
