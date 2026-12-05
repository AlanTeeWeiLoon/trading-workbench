import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createAlert, getAlertSuggestions } from '../../api/client'
import { displayCode, money } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import type { Account, Alert, AlertSuggestion, AlertSuggestionFeed } from '../../types'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { InfoTip } from '../ui/Tooltip'
import { Collapse, ExpandIcon } from '../ui/Disclosure'

/* Levels the app already knows about, offered as one-tap alerts.
 *
 * Two sources it already had and never crossed: the support/resistance the
 * assistant writes into each day's video summaries, and the ValueSource fair
 * value from the weekly import. Separately each is a number on a page you have
 * to go and read; together, against the live price, they are a shortlist of
 * levels worth being told about. A level BOTH point at is the one case where
 * two soft signals beat either alone, so confluence is flagged and sorted
 * first.
 *
 * Presented as a SWIPEABLE RAIL OF PER-TICKER CARDS rather than a flat list,
 * because the flat list was 61 rows deep and a ticker with two levels appeared
 * twice, pages apart. Grouping takes it to 50 cards, one per stock, with that
 * stock's levels together where they can be compared — and a rail means the
 * panel costs one row of height no matter how long the shortlist gets, instead
 * of burying the rest of the page under it.
 *
 * The list is built on the SERVER and cached (services/suggestion_cache.py):
 * it costs a watchlist sweep plus a quote on every followed stock, which is
 * three times the browser's read timeout, so rebuilding it per page visit
 * only ever produced "signal timed out". It refreshes when the inputs change
 * — a new video note, a new fair-value import — or on the Refresh button.
 *
 * What it deliberately won't do is guess. The levels are free text written by
 * a human ('10日均线' is a ten-day moving average, not $10), so the parsing and
 * its range check live in the backend where they are tested — see
 * services/alert_suggestions.py. Anything it can't read with confidence is
 * dropped rather than offered as a plausible-looking wrong number.
 */

const KIND: Record<string, { label: string; icon: string; cls: string }> = {
  support: { label: 'Support', icon: '▼', cls: 'text-up' },
  resistance: { label: 'Resistance', icon: '▲', cls: 'text-down' },
  fair_value: { label: 'Fair value', icon: '◆', cls: 'text-warn' },
}

const DAYS = 21
// While a rebuild is in flight the answer is about a minute away, so check back
// often enough that the list appears on its own.
const BUILDING_POLL_MS = 15_000
// Otherwise this is a cheap read of a server-side cache that only changes when
// a video note or the fair-value import does.
const IDLE_POLL_MS = 10 * 60_000

/* The panel's data, paced by what the server is doing rather than a fixed timer.
 *
 * This used to be a ten-minute usePolling straight at the endpoint, and the
 * endpoint built the whole shortlist on every call — a watchlist sweep plus a
 * quote on every followed stock, about a minute, against a 20 s read timeout.
 * The panel reliably showed "signal timed out" while the server carried on
 * working, and ten minutes later it asked for all of it again, spending a
 * moomoo quota the rest of the app shares.
 *
 * Now the server caches the list and rebuilds it in the background (see
 * services/suggestion_cache.py), so the ordinary fetch is a DB read. The only
 * moment worth asking often is while a rebuild is running.
 */
function useSuggestionFeed() {
  const [feed, setFeed] = useState<AlertSuggestionFeed | null>(null)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const alive = useRef(true)

  const run = useCallback(async (force = false) => {
    if (timer.current != null) window.clearTimeout(timer.current)
    let next: AlertSuggestionFeed | null = null
    try {
      next = await getAlertSuggestions(DAYS, force)
      if (!alive.current) return
      setFeed(next)
      setError(null)
    } catch (e) {
      if (!alive.current) return
      setError(e instanceof Error ? e.message : String(e))
    }
    if (!alive.current) return
    timer.current = window.setTimeout(
      () => void run(),
      next?.building ? BUILDING_POLL_MS : IDLE_POLL_MS,
    )
  }, [])

  useEffect(() => {
    alive.current = true
    void run()
    return () => {
      alive.current = false
      if (timer.current != null) window.clearTimeout(timer.current)
    }
  }, [run])

  return { feed, error, refresh: () => void run(true) }
}

type Group = {
  code: string
  name: string | null
  last: number | null
  rows: AlertSuggestion[]
  confluence: boolean
  nearest: number
}

export function AlertSuggestions({
  account,
  onAdded,
}: {
  account: Account
  /** The alert moomoo just created. The page drops it into its list and
   *  says where it landed — no refetch, no reload. */
  onAdded: (alert: Alert) => void
}) {
  const canWrite = useCanWrite()
  const { feed, error: feedError, refresh } = useSuggestionFeed()
  // Open by default. It was collapsed, which made a feature you went looking
  // for invisible until you happened to tap the header.
  const [open, setOpen] = useState(true)
  const [adding, setAdding] = useState<string | null>(null)
  const [done, setDone] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const rail = useRef<HTMLDivElement>(null)

  const rows = useMemo(
    () => (feed?.items ?? []).filter((s) => !done.has(idOf(s))),
    [feed, done],
  )

  /** One card per stock, its levels nearest-first; confluence cards lead. */
  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Group>()
    for (const s of rows) {
      const g = map.get(s.code) ?? {
        code: s.code,
        name: s.name,
        last: s.last_price,
        rows: [],
        confluence: false,
        nearest: 999,
      }
      g.rows.push(s)
      g.confluence = g.confluence || s.confluence
      g.nearest = Math.min(g.nearest, Math.abs(s.distance_pct ?? 999))
      g.name = g.name ?? s.name
      g.last = g.last ?? s.last_price
      map.set(s.code, g)
    }
    for (const g of map.values()) {
      g.rows.sort((a, b) => Math.abs(a.distance_pct ?? 999) - Math.abs(b.distance_pct ?? 999))
    }
    return [...map.values()].sort(
      (a, b) => Number(b.confluence) - Number(a.confluence) || a.nearest - b.nearest,
    )
  }, [rows])

  const loading = feed === null && !feedError
  const building = feed?.building ?? false
  const confluent = groups.filter((g) => g.confluence).length

  const add = async (s: AlertSuggestion) => {
    setAdding(idOf(s))
    setError(null)
    try {
      const made = await createAlert({
        code: s.code,
        reminder_type: s.reminder_type,
        freq: 'ONCE',
        value: s.value,
        note: noteFor(s),
      })
      // Struck locally rather than by refetching: a rebuild is a quote sweep
      // of every followed stock, and running one to remove a single row would
      // spend a lot to say the same thing.
      setDone((d) => new Set(d).add(idOf(s)))
      onAdded({
        ...made,
        name: made.name ?? s.name,
        last_price: made.last_price ?? s.last_price,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setAdding(null)
    }
  }

  const nudge = (dir: 1 | -1) => rail.current?.scrollBy({ left: dir * 248, behavior: 'smooth' })

  if (!loading && !building && groups.length === 0 && !feedError) return null

  return (
    <section className="rounded-xl border border-hairline bg-surface">
      <div className="flex items-center gap-2.5 px-4 py-3">
        <span aria-hidden className="text-sm">
          💡
        </span>
        <span className="text-sm font-semibold text-ink">Suggested Alerts</span>
        {groups.length > 0 && (<InfoTip side="bottom" maxWidth="24rem" content={<SuggestionGuide />} />)}
        {loading ? (
          <span className="text-xs text-ink-muted">reading your levels…</span>
        ) : building && groups.length === 0 ? (
          <span className="text-xs text-ink-muted">
            building your shortlist — about a minute
          </span>
        ) : (
          <span className="text-xs text-ink-muted">
            {groups.length} stock{groups.length === 1 ? '' : 's'} · {rows.length} level
            {rows.length === 1 ? '' : 's'}
            {confluent > 0 && <span className="text-warn"> · {confluent} agreed by both</span>}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {/* How old the list is, and the way to ask for a newer one. Both are
              here because the list is deliberately NOT rebuilt per visit: it
              costs a quote on every stock you follow, so it refreshes when a
              video note or the fair-value import changes. */}
          {feed?.generated_at && (
            <span
              title={`Rebuilt ${new Date(feed.generated_at).toLocaleString()}. Cached on purpose — building it costs a quote on every stock you follow, so it refreshes when your video notes or the fair-value import change.`}
              className="hidden text-[11px] text-ink-muted sm:inline"
            >
              {building
                ? 'refreshing…'
                : `as of ${new Date(feed.generated_at).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}`}
            </span>
          )}
          <button
            type="button"
            onClick={refresh}
            disabled={building}
            aria-label="Rebuild the suggestions"
            title="Rebuild now from your latest video notes and fair value"
            className="cursor-pointer rounded-lg border border-hairline px-2 py-0.5 text-[11px] text-ink-muted hover:border-edge hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            ↻
          </button>
          {/* Arrows are a desktop affordance — a phone swipes the rail. */}
          {open && groups.length > 1 && (
            <div className="hidden md:flex md:items-center md:gap-1">
              <button
                type="button"
                aria-label="Scroll left"
                onClick={() => nudge(-1)}
                className="cursor-pointer rounded-lg border border-hairline px-2 py-0.5 text-[11px] text-ink-muted hover:border-edge hover:text-ink"
              >
                ‹
              </button>
              <button
                type="button"
                aria-label="Scroll right"
                onClick={() => nudge(1)}
                className="cursor-pointer rounded-lg border border-hairline px-2 py-0.5 text-[11px] text-ink-muted hover:border-edge hover:text-ink"
              >
                ›
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={open ? 'Fold suggestions' : 'Show suggestions'}
            className="group cursor-pointer"
          >
            <ExpandIcon open={open} />
          </button>
        </div>
      </div>

      <Collapse open={open}>
        <div className="border-t border-hairline px-4 py-3">
          {loading && <SkeletonBar className="h-28 w-full" />}
          {feedError && <ErrorNote>{feedError}</ErrorNote>}
          {/* The last BACKGROUND rebuild's failure. Worth showing on its own:
              the request that returned this list succeeded, so without it the
              panel would quietly serve an ageing board and look fine. */}
          {feed?.error && (
            <ErrorNote className="mb-2">Last refresh failed: {feed.error}</ErrorNote>
          )}
          {error && <ErrorNote className="mb-2">{error}</ErrorNote>}

          {/* snap-x so a swipe lands on a card rather than halfway through one. */}
          <div ref={rail} className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1">
            {groups.map((g, i) => (
              <article
                key={g.code}
                style={{ animationDelay: `${Math.min(i * 40, 320)}ms` }}
                className={`sa-rise sa-lift w-56 shrink-0 snap-start rounded-xl border bg-page p-3 ${
                  g.confluence ? 'border-warn/40' : 'border-hairline'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <TickerLink
                    code={g.code}
                    account={account}
                    className="truncate text-sm font-semibold text-ink"
                  >
                    {displayCode(g.code)}
                  </TickerLink>
                  <span className="shrink-0 text-xs tabular-nums text-ink-2">{money(g.last)}</span>
                </div>
                <p className="truncate text-[11px] text-ink-muted">{g.name ?? ' '}</p>
                {g.confluence && (
                  <span
                    title="Two different sources named a level within 2% of the same price. One channel repeating itself across two days does not count."
                    className="mt-1.5 inline-block rounded border border-warn/40 bg-warn/10 px-1.5 py-px text-[10px] font-semibold uppercase text-warn"
                  >
                    ★ Both agree
                  </span>
                )}

                <ul className="mt-2 space-y-1.5">
                  {g.rows.map((s) => {
                    const meta = KIND[s.kind] ?? KIND.support
                    const id = idOf(s)
                    return (
                      <li key={id} className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            aria-label={meta.label}
                            title={`${meta.label} · ${s.reason}`}
                            className={`text-[11px] ${meta.cls}`}
                          >
                            {meta.icon}
                          </span>
                          <span className="text-xs font-semibold tabular-nums text-ink">
                            {money(s.value)}
                          </span>
                          {s.distance_pct != null && (
                            <span className="tabular-nums text-[11px] text-ink-muted">
                              {s.distance_pct > 0 ? '+' : ''}
                              {s.distance_pct.toFixed(1)}%
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void add(s)}
                            disabled={adding === id || !canWrite}
                            title={
                              canWrite
                                ? `Set this ${meta.label.toLowerCase()} alert at ${money(s.value)}`
                                : CANNOT_WRITE_HINT
                            }
                            className="ml-auto shrink-0 cursor-pointer rounded-lg border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:border-brand/50 hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {adding === id ? '…' : '+'}
                          </button>
                        </div>
                        {/* Who said it, on the card rather than behind a hover
                            — see the overflow note above. */}
                        <p className="truncate pl-4 text-[10px] text-ink-muted" title={s.reason}>
                          {s.sources.join(' + ')}
                        </p>
                      </li>
                    )
                  })}
                </ul>
              </article>
            ))}
          </div>
        </div>
</Collapse>
    </section>
  )
}

/** The panel's own guide — what these are and how much to trust them. */
function SuggestionGuide() {
  return (
    <>
      <p className="font-semibold text-ink">Where these come from</p>
      <p className="mt-1">
        Levels this app already had, crossed against the live price. Nothing is invented.
      </p>
      <ul className="mt-2 space-y-1">
        <li>
          <span className="text-up">▼</span> <b>Support</b> / <span className="text-down">▲</span>{' '}
          <b>Resistance</b> — named in your daily video summaries, credited to the channel that said
          it.
        </li>
        <li>
          <span className="text-warn">◆</span> <b>Fair value</b> — from the weekly ValueSource
          import, offered only when price sits at least <b>10%</b> away from it.
        </li>
      </ul>
      <p className="mt-2">
        <b className="text-warn">★ Both agree</b> means <b>two different</b> sources named a level
        within <b>2%</b> of the same price — two channels, or a channel and the model. One channel
        repeating itself does not count. Those cards sort first.
      </p>
      <p className="mt-2 text-ink-muted">
        Each level names its source underneath it. <b>+</b> writes the alert straight to moomoo, so
        it fires on your phone. Levels the parser can't read with confidence are dropped rather than
        guessed at.
      </p>
    </>
  )
}

const idOf = (s: AlertSuggestion) => `${s.code}:${s.reminder_type}:${s.value}`

/** The note carried into moomoo, so the reason survives on your phone. */
function noteFor(s: AlertSuggestion): string {
  const label = KIND[s.kind]?.label ?? s.kind
  const who = s.sources.join(' + ')
  return `${label}${who ? ` · ${who}` : ''}`.slice(0, 120)
}
