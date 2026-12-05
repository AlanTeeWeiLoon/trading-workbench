import type { Route } from '../../hooks/useHashRoute'
import { hasBadge, useNavBadges } from '../../lib/navBadges'
import { ICONS, SECTIONS } from './Sidebar'

// The phone's primary navigation (below `lg`), the way every trading app does
// it: a fixed, thumb-reachable bar with the handful of screens you actually open
// daily, plus "More" for the full menu. On desktop the sidebar rail owns
// navigation and this is hidden.
//
// Only 4 destinations + More: a tab bar stops being scannable past ~5 items, so
// everything else (Screener, Backtest, Earnings, Notes…) lives behind More —
// which is a real route (#/more, pages/MorePage), not a drawer, so it gets a
// lit tab like any other destination and the back button leaves it.

const TABS: { href: string; label: string; view: string; icon: string }[] = [
  { href: '#/', label: 'Home', view: 'home', icon: 'dashboard' },
  { href: '#/watchlist', label: 'Watchlist', view: 'watchlist', icon: 'watchlist' },
  { href: '#/insight', label: 'Insight', view: 'insight', icon: 'insight' },
  { href: '#/learn', label: 'Learn', view: 'learn', icon: 'learn' },
]

function TabIcon({ name }: { name: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[22px] w-[22px]"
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

export function MobileTabBar({ route }: { route: Route }) {
  // A stock detail page is reached from the dashboard — keep Home lit, matching
  // the sidebar's behaviour.
  const active = route.view === 'stock' ? 'home' : route.view
  const badges = useNavBadges(route.view)
  // More lights a dot when anything behind it has something new
  const tabViews = new Set(TABS.map((t) => t.view))
  const moreNew = SECTIONS.some((s) => s.links.some((l) => !tabViews.has(l.view) && l.view !== active && hasBadge(badges[l.view])))
  const dot = <span aria-label="New" className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-down ring-2 ring-page" />

  const itemCls = (on: boolean) =>
    `flex flex-1 cursor-pointer flex-col items-center gap-0.5 py-1.5 text-[10px] font-semibold transition-colors ${
      on ? 'text-brand' : 'text-ink-muted hover:text-ink-2'
    }`

  return (
    <nav
      aria-label="Primary"
      // pb env(safe-area-inset-bottom): clears the iPhone home indicator so the
      // last row of labels isn't sitting under it.
      className="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-hairline bg-page/95 backdrop-blur lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {TABS.map((t) => {
        const on = active === t.view
        return (
          <a key={t.view} href={t.href} aria-current={on ? 'page' : undefined} className={itemCls(on)}>
            <span className="relative">
              <TabIcon name={t.icon} />
              {!on && hasBadge(badges[t.view]) && dot}
            </span>
            {t.label}
          </a>
        )
      })}
      <a
        href="#/more"
        aria-current={active === 'more' ? 'page' : undefined}
        className={itemCls(active === 'more')}
      >
        <span className="relative">
          <TabIcon name="more" />
          {moreNew && dot}
        </span>
        More
      </a>
    </nav>
  )
}
