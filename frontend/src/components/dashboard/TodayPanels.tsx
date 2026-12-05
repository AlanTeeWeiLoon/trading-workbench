// The dashboard's "what's happening" row — four self-fetching panels that
// surface the app's daily-driven content on the landing page:
//   • TodayInsight    — the latest video summaries + cross-source consensus
//   • TopNews         — the headlines worth knowing, yours ranked first
//   • UpcomingEarnings — your holdings / watchlist reporting this week
//   • SetupsPanel     — live strategy setups, ranked by the Signal Summary verdict
// Each is compact, links into its full page, and degrades to a quiet empty state.
// Earnings and Setups share the third column (see App.tsx): setups are
// empty most days, and a whole column of "No setups firing right now" was a
// third of the row spent saying nothing.
import { useEffect, useMemo, useState } from 'react'
import {
  getAlerts,
  getConsensus,
  getEarningsWeek,
  getNews,
  getTradeChances,
  getTraderBoard,
  getVideoNotes,
  pushTask,
} from '../../api/client'
import { useHiddenToday } from '../../lib/hiddenSuggestions'
import { useSignalSummaries } from '../../hooks/useSignalSummaries'
import { VerdictChip } from '../stock/SignalSummary'
import { insightHref, stockHref } from '../../hooks/useHashRoute'
import { displayCode, withMarket } from '../../lib/format'
import type {
  Account,
  ConsensusItem,
  EarningsCalItem,
  EarningsWeek,
  NewsItem,
  SummarySetup,
  TradeChance,
  VideoNote,
} from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { useTickerTags } from '../../hooks/useTickerTags'
import { useInWidget } from './widgetContext'
import { fetchMyHoldings, mentorStop, WATCH } from '../../lib/mentorFollow'
import { GoLink } from '../ui/GoLink'

// LOCAL date: toISOString() is UTC, which in Singapore made Monday morning
// read as Sunday (two keys for one week's reminder)
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const mondayOf = (d: Date) => {
  const x = new Date(d)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return iso(x)
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** 'YYYY-MM-DD' / ISO → Today / Yesterday / "Mon 14". */
function relDay(s: string | null): string {
  if (!s) return ''
  const d = new Date(s.length <= 10 ? `${s}T00:00:00` : s)
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date()
  const dayDiff = Math.round(
    (new Date(iso(today)).getTime() - new Date(iso(d)).getTime()) / 86_400_000,
  )
  if (dayDiff === 0) return 'Today'
  if (dayDiff === 1) return 'Yesterday'
  return `${WD[d.getDay()]} ${d.getDate()}`
}

/** Shared card chrome: a titled panel with an optional "view all" link header. */
function PanelCard({
  title,
  count,
  href,
  linkText = 'View All',
  children,
}: {
  title: string
  count?: number
  href: string
  linkText?: string
  children: React.ReactNode
}) {
  // In a Dashboard widget the frame carries the title and the link.
  if (useInWidget()) return <div className="flex flex-col">{children}</div>
  return (
    <div className="flex flex-col rounded-xl border border-hairline bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink-2">
          {title}
          {count != null && count > 0 && (
            <span className="ml-1.5 font-normal text-ink-muted">({count})</span>
          )}
        </h3>
        <GoLink href={href}>{linkText}</GoLink>
      </div>
      {children}
    </div>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-8 text-center text-sm text-ink-muted">{children}</p>
}

// ---------------------------------------------------------------- Today Insight

const stanceCls = (s: string | null): string => {
  const v = (s ?? '').toLowerCase()
  if (v.includes('bull')) return 'text-up'
  if (v.includes('bear')) return 'text-down'
  return 'text-ink-muted'
}

export function TodayInsight() {
  const [notes, setNotes] = useState<VideoNote[] | null>(null)
  const [consensus, setConsensus] = useState<ConsensusItem[]>([])
  useEffect(() => {
    let alive = true
    getVideoNotes()
      .then((r) => alive && setNotes(r))
      .catch(() => alive && setNotes([]))
    getConsensus()
      .then((r) => alive && setConsensus(r))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const latest = useMemo(() => {
    return [...(notes ?? [])]
      .sort((a, b) =>
        (b.published ?? b.created_at).localeCompare(a.published ?? a.created_at),
      )
      .slice(0, 5)
  }, [notes])

  const topConsensus = useMemo(
    () => [...consensus].sort((a, b) => b.source_count - a.source_count).slice(0, 3),
    [consensus],
  )

  const loading = notes === null

  return (
    <PanelCard title="Today's Insights" href={insightHref('nova')}>
      {loading ? (
        <div className="space-y-2">
          <SkeletonBar className="h-10 w-full" />
          <SkeletonBar className="h-10 w-full" />
          <SkeletonBar className="h-10 w-full" />
        </div>
      ) : latest.length === 0 ? (
        <Empty>No summaries yet — run /daily.</Empty>
      ) : (
        <>
          {topConsensus.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-hairline bg-page px-2.5 py-1.5">
              <span className="text-[11px] font-medium text-ink-muted">🤝 Sources agree</span>
              {topConsensus.map((c) => (
                <a
                  key={c.code}
                  href={insightHref('nova')}
                  className="rounded-full bg-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink"
                  title={`${c.source_count} sources · ${c.name ?? c.symbol}`}
                >
                  {c.symbol} ×{c.source_count}
                </a>
              ))}
            </div>
          )}
          <ul className="space-y-1">
            {latest.map((n) => {
              const tab = n.source === 'meridian_investing' ? 'mer' : 'nova'
              return (
                <li key={n.id}>
                  <a
                    href={insightHref(tab, n.video_id)}
                    className="block rounded-lg px-2 py-1.5 transition-colors hover:bg-page"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-ink-2">
                        {n.channel ?? n.source}
                      </span>
                      <span className="shrink-0 text-[11px] text-ink-muted">
                        {relDay(n.published ?? n.created_at)}
                      </span>
                    </div>
                    <p className="truncate text-[13px] text-ink" title={n.title}>
                      {n.title}
                    </p>
                    {n.plans.length > 0 && (
                      <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                        {n.plans.slice(0, 4).map((p) => (
                          <span key={p.code} className="text-[11px] tabular-nums">
                            <span className="font-semibold text-ink-2">{displayCode(p.code)}</span>{' '}
                            <span className={stanceCls(p.stance)}>{p.stance}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </a>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </PanelCard>
  )
}

// ------------------------------------------------------------ Upcoming Earnings

const timingLabel = (t: EarningsCalItem['timing']) =>
  t === 'before' ? 'BMO' : t === 'after' ? 'AMC' : ''

export function UpcomingEarnings({ account }: { account: Account }) {
  const [week, setWeek] = useState<EarningsWeek | null>(null)
  const [nextWeek, setNextWeek] = useState<EarningsWeek | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let alive = true
    // notable mega-caps too: they fill in when few of your names report
    getEarningsWeek(mondayOf(new Date()), 'position,watchlist', true)
      .then((r) => alive && setWeek(r))
      .catch(() => alive && setErr(true))
    // next week too, so late in the week the panel shows what's coming
    const nx = new Date()
    nx.setDate(nx.getDate() + 7)
    getEarningsWeek(mondayOf(nx), 'position,watchlist', true)
      .then((r) => alive && setNextWeek(r))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const { allUpcoming, notable } = useMemo(() => {
    const mine: EarningsCalItem[] = []
    const other: EarningsCalItem[] = []
    for (const d of week?.days ?? [])
      for (const it of [...d.before, ...d.regular, ...d.after])
        if (!it.released) (it.held || it.watched ? mine : other).push(it)
    return { allUpcoming: mine, notable: other }
  }, [week])
  // yours first; notable mega-caps fill the rest so the panel is never empty
  const thisWeek = [...allUpcoming, ...notable].slice(0, 7)
  // then next week's (yours first), under a divider
  const coming = useMemo(() => {
    const mine: EarningsCalItem[] = []
    const other: EarningsCalItem[] = []
    for (const d of nextWeek?.days ?? [])
      for (const it of [...d.before, ...d.regular, ...d.after]) (it.held || it.watched ? mine : other).push(it)
    return [...mine, ...other]
  }, [nextWeek])
  const nextItems = coming.slice(0, Math.max(0, 7 - thisWeek.length))
  const upcoming = [...thisWeek, ...nextItems]
  const firstNext = nextItems[0]

  // Push a Daily Review reminder when your names report this week (earnings live
  // on moomoo, not SQLite, so the reminder can't be derived server-side — the
  // browser already has the data here on the landing page). Idempotent per week.
  useEffect(() => {
    if (!week || allUpcoming.length === 0) return
    const todayIso = iso(new Date())
    const todayCount = allUpcoming.filter((it) => (it.date ?? '').slice(0, 10) === todayIso).length
    const names = allUpcoming.slice(0, 5).map((it) => displayCode(it.code)).join(', ')
    const more = allUpcoming.length > 5 ? '…' : ''
    const title = todayCount
      ? `${todayCount} of your names report earnings today`
      : `${allUpcoming.length} of your names report earnings this week`
    pushTask({
      key: `earnings-week:${mondayOf(new Date())}`,
      category: 'earnings',
      title,
      detail: `${names}${more}. Check the timing (BMO/AMC) and consider trimming risk into the print.`,
      href: '#/earnings',
      reopen: false, // re-pushed on every visit: once ticked off, it stays done
    }).catch(() => {})
  }, [week, allUpcoming])

  const loading = week === null && !err
  // the week at a glance: reports per day (bars), yours as dots, today lit
  const todayIso = iso(new Date())
  const strip = (week?.days ?? []).map((d) => {
    const items = [...d.before, ...d.regular, ...d.after]
    return { date: d.date.slice(0, 10), wd: d.weekday.slice(0, 3), n: items.length, mine: items.filter((it) => it.held || it.watched).length }
  })
  const peak = Math.max(1, ...strip.map((d) => d.n))

  return (
    <PanelCard title="Earnings This Week" count={upcoming.length} href="#/earnings">
      {!loading && strip.length > 0 && (
        <a href="#/earnings" className="mb-3 grid grid-cols-5 gap-1.5" title="Reports per day this week — dots are your names">
          {strip.slice(0, 5).map((d, i) => {
            const isToday = d.date === todayIso
            const past = d.date < todayIso
            return (
              <div
                key={d.date}
                className={`ui-rise flex flex-col items-center gap-1 rounded-lg border px-1 pb-1.5 pt-1 ${isToday ? 'border-[#a855f7]/60 bg-[#a855f7]/10' : 'border-hairline bg-page/40'} ${past ? 'opacity-55' : ''}`}
                style={{ animationDelay: `${i * 50}ms` }}
              >
                <span className={`text-[10px] font-bold uppercase ${isToday ? 'text-[#c79af7]' : 'text-ink-muted'}`}>{d.wd}</span>
                <span className="flex h-9 w-full items-end justify-center">
                  <span
                    className="home-rise-y w-3 rounded-t-sm"
                    style={{ height: `${Math.max(8, (d.n / peak) * 100)}%`, background: 'linear-gradient(180deg, #a855f7, color-mix(in srgb, #a855f7 35%, transparent))', animationDelay: `${i * 60}ms` }}
                  />
                </span>
                <span className="text-[11px] font-bold tabular-nums text-ink">{d.n}</span>
                <span className="flex h-1.5 gap-0.5">
                  {Array.from({ length: Math.min(d.mine, 4) }, (_, k) => (
                    <span key={k} className="h-1.5 w-1.5 rounded-full bg-up" />
                  ))}
                </span>
              </div>
            )
          })}
        </a>
      )}
      {loading ? (
        <div className="space-y-2">
          <SkeletonBar className="h-8 w-full" />
          <SkeletonBar className="h-8 w-full" />
          <SkeletonBar className="h-8 w-full" />
        </div>
      ) : upcoming.length === 0 ? (
        <Empty>No earnings this week.</Empty>
      ) : (
        <ul className="space-y-1">
          {upcoming.map((it) => (
            <li key={`${it.code}${it.date}`}>
              {it === firstNext && (
                <p className="px-2 pb-0.5 pt-1.5 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">Next week</p>
              )}
              <a
                href={stockHref(it.code, account)}
                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-page"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${it.held ? 'bg-up' : 'bg-edge'}`}
                    style={it.watched && !it.held ? { backgroundColor: '#3987e5' } : undefined}
                    title={it.held ? 'Held' : it.watched ? 'Watchlist' : 'Notable'}
                  />
                  <span className="truncate text-[13px] font-semibold text-ink">
                    {displayCode(it.code)}
                  </span>
                  {it.name && (
                    <span className="truncate text-[11px] text-ink-muted">{it.name}</span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
                  {it.iv != null && (
                    // moomoo sends IV already in percent (25.9 = 25.9%), annualized -
                    // not the expected earnings move, so no "±"
                    <span className="tabular-nums text-ink-muted" title="Implied volatility (annualized, from options)">
                      IV {it.iv.toFixed(0)}%
                    </span>
                  )}
                  {timingLabel(it.timing) && (
                    <span className="rounded bg-edge px-1 py-0.5 font-semibold text-ink-2">
                      {timingLabel(it.timing)}
                    </span>
                  )}
                  <span className="tabular-nums text-ink-2">{it.date ? relDay(it.date) : '—'}</span>
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  )
}

// --------------------------------------------------------------------- Top News

/* Which headlines are "important"?
 *
 * There is no importance field, so it is ranked from what the data actually
 * knows, in this order:
 *   1. Does it name a ticker YOU track (watchlist / alert / a level you drew)?
 *      A headline about a name you hold beats a louder one about a name you
 *      do not. This comes from the app-wide TickerTags context, so it costs no
 *      extra request.
 *   2. How recent (by day, not timestamp — the feed only dates to the day).
 *   3. moomoo's own view count, as a proxy for what the market is reading.
 *
 * Sentiment is shown but deliberately NOT ranked on: "bad" news is not more
 * important than good, and sorting by it would quietly turn this into a
 * doom feed.
 */
const sentimentDot: Record<string, string> = {
  good: 'bg-up',
  bad: 'bg-down',
  neutral: 'bg-edge',
}

export function TopNews() {
  const [news, setNews] = useState<NewsItem[] | null>(null)
  const { tagsFor } = useTickerTags()

  useEffect(() => {
    let alive = true
    getNews(40)
      .then((r) => alive && setNews(r))
      .catch(() => alive && setNews([]))
    return () => {
      alive = false
    }
  }, [])

  // News carries bare symbols ("NVDA"); the tag map is keyed by the
  // market-prefixed code ("US.NVDA"), hence withMarket.
  const isMine = useMemo(
    () => (code: string) => {
      const t = tagsFor(withMarket(code.toUpperCase()))
      return t.watchlists.length > 0 || t.hasAlert || t.drawings > 0
    },
    [tagsFor],
  )

  const top = useMemo(() => {
    const scored = (news ?? []).map((n) => ({
      n,
      mine: (n.tickers ?? []).some(isMine),
      day: (n.published_sort ?? '').slice(0, 10),
    }))
    return scored
      .sort(
        (a, b) =>
          Number(b.mine) - Number(a.mine) ||
          b.day.localeCompare(a.day) ||
          (b.n.view_count ?? 0) - (a.n.view_count ?? 0),
      )
      .slice(0, 6)
  }, [news, isMine])

  const mineCount = top.filter((t) => t.mine).length
  const loading = news === null

  return (
    <PanelCard title="Top News" href="#/news">
      {loading ? (
        <div className="space-y-2">
          <SkeletonBar className="h-10 w-full" />
          <SkeletonBar className="h-10 w-full" />
          <SkeletonBar className="h-10 w-full" />
        </div>
      ) : top.length === 0 ? (
        <Empty>No news fetched yet — open the News page to pull the feed.</Empty>
      ) : (
        <>
          {mineCount > 0 && (
            <p className="mb-2 text-[11px] font-medium text-warn">
              {mineCount} on {mineCount === 1 ? 'a name' : 'names'} you track
            </p>
          )}
          <ul className="space-y-1">
            {top.map(({ n, mine }) => (
              <li key={n.id}>
                <a
                  href={`#/news/${n.id}`}
                  className="flex gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-page"
                >
                  <span
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                      sentimentDot[n.sentiment] ?? 'bg-edge'
                    }`}
                    title={`Sentiment: ${n.sentiment}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[13px] leading-snug text-ink">
                      {n.title}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-ink-muted">
                      {(n.tickers ?? []).slice(0, 3).map((t) => (
                        <span
                          key={t}
                          className={`font-semibold ${isMine(t) ? 'text-brand' : 'text-ink-2'}`}
                          title={isMine(t) ? 'A name you track' : undefined}
                        >
                          {t}
                        </span>
                      ))}
                      {n.source && <span className="truncate">{n.source}</span>}
                      {n.published_sort && <span>· {relDay(n.published_sort)}</span>}
                      {mine && <span className="text-brand">★</span>}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </PanelCard>
  )
}

// ---------------------------------------------------------------------- Setups

const VERDICT_ORDER: Record<string, number> = { READY: 0, WAIT: 1, CAUTION: 2 }
const STAGE_WORD: Record<string, string> = { TRIGGERED: 'Filled', ARMED: 'Armed', WATCHING: 'Forming' }
const DASH_SETUPS = 6

/** One list of every live strategy setup across your positions, watchlists and
 *  tracked signals - tracked and newly detected alike - ranked by the Signal
 *  Summary verdict (Ready, then Wait, then Caution). Replaces the old Live
 *  Setups + Suggested pair. ✕ hides an untracked one for today (shared with
 *  the Signals page, lib/hiddenSuggestions). */
export function SetupsPanel({ account, codes }: { account: Account; codes: string[] | null }) {
  // in a Dashboard widget: enough rows to match Insights / News beside it
  const limit = useInWidget() ? 13 : DASH_SETUPS
  const [chances, setChances] = useState<TradeChance[] | null>(null)
  const [hidden, hide] = useHiddenToday()
  useEffect(() => {
    let alive = true
    getTradeChances(false)
      .then((r) => alive && setChances(r))
      .catch(() => alive && setChances([]))
    return () => {
      alive = false
    }
  }, [])
  const all = useMemo(
    () => [...new Set([...(codes ?? []), ...(chances ?? []).filter((c) => !c.dismissed).map((c) => c.code)])],
    [codes, chances],
  )
  const ready0 = chances !== null && codes !== null
  const sums = useSignalSummaries(ready0 ? all : [])
  const rows = useMemo(() => {
    const out: { code: string; s: SummarySetup; why: string }[] = []
    for (const sum of sums?.values() ?? []) {
      const s = sum.setup
      if (!s || sum.verdict === 'NO_SETUP') continue
      if (!s.tracked && hidden.has(`${sum.code}|${s.signal_date}|${s.direction}`)) continue
      out.push({ code: sum.code, s, why: sum.headline })
    }
    return out.sort(
      (a, b) =>
        (VERDICT_ORDER[a.s.verdict ?? 'CAUTION'] ?? 3) - (VERDICT_ORDER[b.s.verdict ?? 'CAUTION'] ?? 3) ||
        Number(b.s.tracked) - Number(a.s.tracked),
    )
  }, [sums, hidden])
  const ready = rows.filter((r) => r.s.verdict === 'READY').length
  const loading = !ready0 || sums === null
  return (
    <PanelCard title="Setups" count={rows.length} href="#/signals" linkText="Signals">
      {loading ? (
        <div className="space-y-2">
          <SkeletonBar className="h-8 w-full" />
          <SkeletonBar className="h-8 w-full" />
          <SkeletonBar className="h-8 w-full" />
        </div>
      ) : rows.length === 0 ? (
        <Empty>No strategy setups on your tickers right now.</Empty>
      ) : (
        <>
          {ready > 0 && <p className="mb-2 text-[11px] font-medium text-up">{ready} ready to trade</p>}
          <ul className="space-y-0.5">
            {rows.slice(0, limit).map(({ code, s, why }) => (
              <li key={code} className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-page">
                <span className={`text-[10px] font-bold ${s.direction === 'LONG' ? 'text-up' : 'text-down'}`}>
                  {s.direction === 'LONG' ? '▲' : '▼'}
                </span>
                <a href={stockHref(code, account)} className="text-[13px] font-semibold text-ink ticker-link">
                  {displayCode(code)}
                </a>
                <a
                  href={stockHref(code, account)}
                  title={why}
                  className="min-w-0 flex-1 truncate text-[11px] text-ink-muted hover:text-ink"
                >
                  {s.strategy} · {s.timeframe === 'WEEK' ? 'Weekly' : 'Daily'} · {STAGE_WORD[s.stage] ?? s.stage}
                  {!s.tracked && <span className="ml-1 text-ink-muted/70">· new</span>}
                </a>
                {s.verdict && <VerdictChip verdict={s.verdict} title={why} size="xs" />}
                {!s.tracked ? (
                  <button
                    type="button"
                    onClick={() => hide(`${code}|${s.signal_date}|${s.direction}`)}
                    title="Hide for the rest of today"
                    aria-label={`Hide ${displayCode(code)} for today`}
                    className="-mr-1 cursor-pointer rounded px-1 text-[12px] leading-none text-ink-muted hover:bg-white/5 hover:text-ink"
                  >
                    ✕
                  </button>
                ) : (
                  <span className="w-4" aria-hidden />
                )}
              </li>
            ))}
          </ul>
          {rows.length > limit && (
            <GoLink href="#/signals" className="mx-auto mt-2 flex w-fit">
              +{rows.length - limit} More on Signals
            </GoLink>
          )}
        </>
      )}
    </PanelCard>
  )
}

// ------------------------------------------------------------ Following Mentor
// Invisible: when his stories show an exit (sold / trimmed / possibly sold) in
// a stock you also hold - paper or real - push a Daily Review task. Positions
// are live moomoo reads, so it runs here, where the browser has them. One task
// per trade per exit state per day.
export function MentorFollowNudge() {
  useEffect(() => {
    let alive = true
    Promise.all([getTraderBoard('mentor'), fetchMyHoldings()])
      .then(([b, mine]) => {
        if (!alive) return
        for (const t of b.trades) {
          if (!t.watch_state) continue
          // a caption sale now also closes the trade: still remind for a week
          const recent = Date.now() - new Date(t.watch_at ?? 0).getTime() < 7 * 86_400_000
          if (t.status !== 'open' && !(t.watch_state === 'sold' && recent)) continue
          const held = mine[t.code]
          if (!held?.length) continue
          const w = WATCH[t.watch_state]
          const qty = held.map((h) => `${h.qty.toLocaleString()} (${h.account === 'real' ? 'Real' : 'Paper'})`).join(' + ')
          pushTask({
            key: `mentor-exit:${t.code}:${t.watch_state}:${(t.watch_at ?? '').slice(0, 10)}`,
            category: 'trader',
            title: `Mentor ${w.verb} ${displayCode(t.code)} — you still hold ${qty}`,
            detail: `${t.watch_note ?? ''} · his cost ${t.entry_price}, stop ~${mentorStop(t)}`,
            href: insightHref('mentor', `trader:${t.id}`),
          }).catch(() => {})
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  return null
}

// ------------------------------------------------------------ Alerts nudge
// Invisible: on the landing page, check whether any moomoo price alert is close
// to firing and push a Daily Review reminder if so. Alerts + live prices come
// from moomoo (not SQLite), so this can't be a server-derived task — the browser
// already has the data here. Idempotent per day.
const NEAR_PCT = 2

export function AlertsNudge() {
  useEffect(() => {
    let alive = true
    getAlerts()
      .then((rows) => {
        if (!alive) return
        const near = rows.filter((a) => {
          if (a.enabled === false) return false
          if (a.value == null || a.last_price == null || a.value === 0) return false
          return (Math.abs(a.last_price - a.value) / a.value) * 100 <= NEAR_PCT
        })
        if (near.length === 0) return
        const codes = [...new Set(near.map((a) => a.code))]
        const names = codes.slice(0, 5).map(displayCode).join(', ')
        pushTask({
          key: `alerts-near:${iso(new Date())}`,
          category: 'alerts',
          title: `${near.length} price alert${near.length !== 1 ? 's' : ''} near triggering`,
          detail: `${names} within ${NEAR_PCT}% of a level you set. Tap one to see it on the Alerts page.`,
          // one stock: straight to its card; several: each line goes to its own
          href: codes.length === 1 ? `#/alerts/${encodeURIComponent(codes[0])}` : '#/alerts',
          // ticked off today stays ticked off when the Dashboard is opened again
          reopen: false,
          items: near.slice(0, 8).map((a) => {
            const v = a.value as number
            const p = a.last_price as number
            const side = a.reminder_type === 'PRICE_UP' ? '≥' : a.reminder_type === 'PRICE_DOWN' ? '≤' : '@'
            return {
              label: displayCode(a.code),
              text: `${side} ${v.toFixed(2)} · now ${p.toFixed(2)} (${((Math.abs(p - v) / v) * 100).toFixed(1)}% away)${a.note ? ` · ${a.note}` : ''}`,
              tone: 'neutral' as const,
              href: `#/alerts/${encodeURIComponent(a.code)}`,
            }
          }),
        }).catch(() => {})
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  return null
}
