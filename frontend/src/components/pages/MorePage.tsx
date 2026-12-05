import type { Route } from '../../hooks/useHashRoute'
import { canSyncOffline, syncOffline, useOfflineSync } from '../../lib/offlineSync'
import { useCanWrite } from '../../lib/pwa'
import { useNavBadges } from '../../lib/navBadges'
import type { Health } from '../../types'
import { NavBadgeMark, NavIcon, SECTIONS } from '../layout/Sidebar'
import { CurrencyToggle } from '../layout/Header'
import { AccountSwitch } from '../../lib/account'
import { RealAmountsToggle } from '../../lib/privacy'
import { HintsToggle } from '../ui/Hint'
import { PageIcon } from '../ui/PageIcon'
import { useLocalState } from '../../hooks/usePersistentState'
import { SimulationBadge } from '../ui/SimulationBadge'

/* The phone's full menu, as a PAGE rather than a slide-over drawer.
 *
 * A drawer was the wrong shape for this app. It covered the page it was
 * navigating away from, it had no URL so the back button couldn't dismiss it,
 * and on a phone it left a dead 20% strip of the screen showing content you
 * were in the middle of leaving. A real route costs nothing extra — it reads
 * the same SECTIONS the desktop rail does, so the two can never drift — and it
 * behaves like every other screen: linkable, bookmarkable, back-button-able.
 *
 * Desktop keeps the rail and never sends you here, but the page still renders
 * correctly if you land on #/more with a wide window.
 */
/** "3h ago" style, for the saved-for-offline line. */
function ago(ts: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60_000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  return hrs < 24 ? `${hrs}h ago` : `${Math.round(hrs / 24)}d ago`
}

/** When the reading material was last saved for offline, and a button to save
 *  it now — before a flight, say. The sync also runs on its own (lib/offlineSync). */
function OfflineSaveRow() {
  const { state, running, progress } = useOfflineSync()
  const canWrite = useCanWrite()
  const usable = canSyncOffline()
  const last = Math.max(state.lightAt, state.deepAt)
  return (
    <div className="flex min-h-14 items-center gap-3 border-t border-hairline px-4 py-2 text-ink-2">
      <span className="min-w-0 flex-1">
        <span className="block">Saved For Offline</span>
        <span className="block text-xs text-ink-muted">
          {!usable
            ? 'Available in the installed app (serve.ps1 build)'
            : running
              ? `Saving… ${progress ? `${progress.done}/${progress.total}` : ''}`
              : last
                ? `${ago(last)} · ${state.saved} items${state.failed ? ` · ${state.failed} failed` : ''}`
                : 'Not saved yet'}
        </span>
      </span>
      <button
        type="button"
        disabled={!usable || running || !canWrite}
        onClick={() => void syncOffline(true)}
        className="shrink-0 cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink disabled:cursor-default disabled:opacity-40"
      >
        {running ? 'Saving…' : 'Save Now'}
      </button>
    </div>
  )
}

export function MorePage({ route, health, error }: { route: Route; health: Health | null; error: string | null }) {
  // Which row to light up: whatever page you'd go back to. On '#/more' itself
  // nothing is current, which is right — More is a menu, not a destination.
  const active = route.view === 'stock' ? 'home' : route.view
  const [navHidden] = useLocalState<string[]>('nav.hidden', [])
  const badges = useNavBadges(route.view)

  return (
    <div className="space-y-4">
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <PageIcon name="more" size="sm" />
        More
      </h2>

      {SECTIONS.map((section) => ({ ...section, links: section.links.filter((l) => !navHidden.includes(l.view)) }))
        .filter((section) => section.links.length > 0)
        .map((section) => (
        <section key={section.title} className="rounded-xl border border-hairline bg-surface">
          <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-widest text-ink-muted">
            {section.title}
          </p>
          <ul className="divide-y divide-hairline">
            {section.links.map((link) => {
              const on = active === link.view
              return (
                <li key={link.view}>
                  <a
                    href={link.href}
                    aria-current={on ? 'page' : undefined}
                    // h-14: a comfortable thumb target, well past the 44px floor.
                    className={`flex h-14 items-center gap-3 px-4 active:bg-page ${
                      on ? 'font-medium text-ink' : 'text-ink-2'
                    }`}
                  >
                    <span className={on ? 'text-brand' : 'text-ink-muted'}>
                      <NavIcon name={link.icon} />
                    </span>
                    <span className="flex-1 truncate">{link.label}</span>
                    {!on && <NavBadgeMark view={link.view} b={badges[link.view]} />}
                    {/* A chevron reads as "this goes somewhere", the convention
                        every native list row uses. */}
                    <svg
                      viewBox="0 0 24 24"
                      className="h-4 w-4 shrink-0 text-ink-muted"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden
                    >
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </a>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      {/* Preferences + account status: the header no longer carries them (the
          desktop keeps them at the foot of the sidebar), so they live here. */}
      <section className="rounded-xl border border-hairline bg-surface">
        <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-widest text-ink-muted">
          Preferences
        </p>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <AccountSwitch />
          {health?.real_acc_id != null && <RealAmountsToggle />}
          <CurrencyToggle />
          <HintsToggle />
        </div>
        <a href="#/preferences" className="flex h-14 items-center gap-3 border-t border-hairline px-4 font-medium text-ink active:bg-page">
          <span className="text-brand">
            <NavIcon name="preferences" />
          </span>
          <span className="flex-1">All Preferences</span>
          <span className="text-ink-muted">›</span>
        </a>
        <div className="space-y-1.5 border-t border-hairline px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <SimulationBadge health={health} error={error} />
            {health?.real_acc_id != null && (
              <span className="inline-flex items-center rounded-full border border-edge px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">
                Real · Read-Only
              </span>
            )}
          </div>
          {health && (
            <p className="text-[11.5px] leading-relaxed text-ink-muted">
              Paper {health.paper_acc_id} ·{' '}
              {health.real_acc_id != null ? `Real ${health.real_acc_id} (read-only)` : 'No real account attached'} ·{' '}
              {health.security_firm} · {health.market} · {health.opend_connected ? 'OpenD connected' : 'OpenD unreachable'}
            </p>
          )}
        </div>
        {/* Installed to the Home Screen, iOS gives the app its own storage
            container AND no address bar — so the offline cache can't be
            inspected from Safari, and can't be reached by typing a URL. This
            link is the only way in. */}
        <a
          href="/sw-check.html"
          className="flex h-14 items-center gap-3 border-t border-hairline px-4 text-ink-2 active:bg-page"
        >
          <span className="text-ink-muted">
            {/* A cloud with a slash: saved-for-offline, not a nav destination,
                so it isn't in the shared ICONS set. */}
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
              <path d="M7 18h10a4 4 0 00.5-7.97A6 6 0 006.1 8.6 3.7 3.7 0 007 18z" />
              <path d="M4 3l16 18" />
            </svg>
          </span>
          <span className="flex-1">Offline Status</span>
          <span className="text-xs text-ink-muted">Diagnostics</span>
        </a>
        <OfflineSaveRow />
      </section>
    </div>
  )
}
