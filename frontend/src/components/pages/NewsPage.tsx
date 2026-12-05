import { useEffect, useMemo, useState } from 'react'
import { PageIcon } from '../ui/PageIcon'
import { completeTask, getNews, getNewsItem, refreshNews } from '../../api/client'
import { previousPage, stockHref } from '../../hooks/useHashRoute'
import { withMarket } from '../../lib/format'
import { percentile } from '../../lib/freshness'
import type { Account, NewsItem } from '../../types'
import { ErrorNote } from '../ui/ErrorNote'
import { CornerBadge, FreshBadge } from '../ui/FreshBadge'
import { InfoTip } from '../ui/Tooltip'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLogo } from '../ui/TickerLogo'
import { Hint } from '../ui/Hint'
import { ShowMoreButton, useShowMore } from '../ui/ShowMore'
import { BackLink } from '../ui/BackLink'

type Filter = 'all' | 'good' | 'bad'

const SENT: Record<
  string,
  { label: string; badge: string; dot: string; grad: string }
> = {
  good: { label: 'Good', badge: 'border-up/50 text-up', dot: '#0ca30c', grad: 'from-up/20' },
  bad: { label: 'Bad', badge: 'border-down/50 text-down', dot: '#d03b3b', grad: 'from-down/20' },
  neutral: { label: 'Neutral', badge: 'border-edge text-ink-muted', dot: '#898781', grad: 'from-edge/30' },
}

function SentBadge({ s }: { s: string }) {
  const v = SENT[s] ?? SENT.neutral
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-px text-[11px] font-bold uppercase ${v.badge}`}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: v.dot }} />
      {v.label}
    </span>
  )
}

function TickerChip({ t, account }: { t: string; account: Account }) {
  return (
    <a
      href={stockHref(withMarket(t), account)}
      className="inline-flex items-center gap-1 rounded-full border border-edge py-0.5 pl-0.5 pr-2 text-[12px] font-semibold text-ink-2 hover:text-ink"
    >
      <TickerLogo symbol={t} size={16} rounded="rounded-full" />
      {t}
    </a>
  )
}

/** Fallback hero visual when a story names no ticker. */
function HeroGlyph({ sentiment }: { sentiment: string }) {
  const e = sentiment === 'good' ? '📈' : sentiment === 'bad' ? '📉' : '📰'
  return (
    <span className="flex h-28 w-28 items-center justify-center rounded-3xl bg-ink/5 text-6xl shadow-lg">
      {e}
    </span>
  )
}

/** Big rotating hero for the top stories. */
function HeroSlide({ item, account, hot }: { item: NewsItem; account: Account; hot: boolean }) {
  const s = SENT[item.sentiment] ?? SENT.neutral
  const primary = item.tickers[0]
  return (
    <div className="w-full shrink-0">
      <div className={`relative h-[19rem] overflow-hidden bg-gradient-to-br ${s.grad} via-surface to-surface`}>
        {/* Focal visual: the primary company's logo (or a sentiment glyph). */}
        <div className="pointer-events-none absolute right-8 top-1/2 hidden -translate-y-1/2 sm:right-12 sm:block">
          {primary ? (
            <TickerLogo symbol={primary} size={128} rounded="rounded-3xl" className="shadow-xl" />
          ) : (
            <HeroGlyph sentiment={item.sentiment} />
          )}
        </div>
        <div className="relative flex h-full flex-col justify-between p-6 sm:p-8">
          <div className="flex flex-wrap items-center gap-2">
            {hot && <FreshBadge kind="hot" title="Among the most-viewed stories right now" />}
            <SentBadge s={item.sentiment} />
            {item.source && <span className="text-xs font-semibold text-ink-2">{item.source}</span>}
            {item.published_raw && <span className="text-[12px] text-ink-muted">{item.published_raw}</span>}
            <span className="ml-auto text-[12px] font-medium text-ink-muted">
              🔥 {item.view_count.toLocaleString()} views
            </span>
          </div>
          <div className="sm:max-w-[62%]">
            <a
              href={item.link}
              target="_blank"
              rel="noreferrer noopener"
              className="block text-xl font-semibold leading-tight text-ink hover:underline sm:text-2xl [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:3] overflow-hidden"
            >
              {item.title}
            </a>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {item.tickers.map((t) => (
                <TickerChip key={t} t={t} account={account} />
              ))}
              <a
                href={item.link}
                target="_blank"
                rel="noreferrer noopener"
                className="ml-auto rounded-full bg-ink px-4 py-1.5 text-xs font-bold text-page hover:opacity-90"
              >
                Read full story →
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Carousel({
  items,
  account,
  hotThreshold,
}: {
  items: NewsItem[]
  account: Account
  hotThreshold: number
}) {
  const [idx, setIdx] = useState(0)
  const [paused, setPaused] = useState(false)
  const n = items.length
  const firstId = items[0]?.id
  useEffect(() => setIdx(0), [n, firstId])
  useEffect(() => {
    if (n <= 1 || paused) return
    const t = setInterval(() => setIdx((i) => (i + 1) % n), 6000)
    return () => clearInterval(t)
  }, [n, paused])
  if (n === 0) return null
  const go = (d: number) => setIdx((i) => (i + d + n) % n)

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-hairline"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div
        className="flex transition-transform duration-500 ease-out"
        style={{ transform: `translateX(-${idx * 100}%)` }}
      >
        {items.map((it) => (
          <HeroSlide key={it.id} item={it} account={account} hot={it.view_count >= hotThreshold} />
        ))}
      </div>
      {n > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous story"
            className="absolute left-3 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-hairline bg-page/70 text-ink-2 backdrop-blur hover:text-ink"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next story"
            className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-hairline bg-page/70 text-ink-2 backdrop-blur hover:text-ink"
          >
            ›
          </button>
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
            {items.map((it, i) => (
              <button
                key={it.id}
                type="button"
                aria-label={`Go to story ${i + 1}`}
                onClick={() => setIdx(i)}
                className={`h-1.5 rounded-full transition-all ${
                  i === idx ? 'w-5 bg-ink' : 'w-1.5 bg-edge hover:bg-ink-muted'
                }`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** Magazine card in the grid below the hero. */
function NewsCard({ item, account, hot, domId }: { item: NewsItem; account: Account; hot: boolean; domId?: string }) {
  const s = SENT[item.sentiment] ?? SENT.neutral
  const primary = item.tickers[0]
  return (
    <div
      id={domId ?? `news-${item.id}`}
      className="group relative flex flex-col scroll-mt-4 rounded-xl border border-hairline bg-surface p-4 transition-all hover:-translate-y-0.5 hover:border-edge"
    >
      {hot && <CornerBadge kind="hot" title="Among the most-viewed stories right now" />}
      <div className="flex items-center gap-2">
        {primary ? (
          <TickerLogo symbol={primary} size={22} />
        ) : (
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.dot }} />
        )}
        {item.source && <span className="truncate text-xs font-semibold text-ink-2">{item.source}</span>}
        <span
          className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: s.dot }}
          title={s.label}
        />
        <span className="shrink-0 text-[12px] text-ink-muted">
          {item.view_count.toLocaleString()} views
        </span>
      </div>
      <a
        href={item.link}
        target="_blank"
        rel="noreferrer noopener"
        className="mt-2 flex-1 text-sm font-medium leading-snug text-ink hover:underline [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:3] overflow-hidden"
      >
        {item.title}
      </a>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {item.tickers.slice(0, 4).map((t) => (
          <TickerChip key={t} t={t} account={account} />
        ))}
        {item.published_raw && (
          <span className="ml-auto text-[12px] text-ink-muted">{item.published_raw}</span>
        )}
      </div>
      {item.analysis && (
        <p className="mt-2 rounded-lg border border-warn/30 bg-warn/5 px-2.5 py-1.5 text-[12px] leading-relaxed text-ink-2">
          <span className="font-semibold text-warn">Possible Chance · </span>
          {item.analysis}
        </p>
      )}
    </div>
  )
}

export function NewsPage({ account, focusId }: { account: Account; focusId?: number }) {
  const [items, setItems] = useState<NewsItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  // the deep-linked story, pinned on top: a stock's own headline is often not
  // among the popular feed (or sits behind Show More), so it's fetched by id
  const [linked, setLinked] = useState<NewsItem | null>(null)
  useEffect(() => {
    setLinked(null)
    if (focusId) getNewsItem(focusId).then(setLinked).catch(() => {})
  }, [focusId])

  const load = async () => {
    try {
      // Pull a wider set when arriving on a specific item, so it's on the page.
      setItems(await getNews(focusId ? 100 : 40))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setItems([])
    }
  }
  useEffect(() => {
    void load()
    // Visiting the page IS reading the news — tick off today's Daily-Review
    // news task ('en-CA' formats the LOCAL date as YYYY-MM-DD, matching the
    // backend's server-local task key).
    const today = new Intl.DateTimeFormat('en-CA').format(new Date())
    completeTask(`news:${today}`).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId])

  // Scroll to / flash the deep-linked item once the list has rendered.
  useEffect(() => {
    if (!focusId || !linked) return
    const el = document.getElementById(`news-linked`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.style.boxShadow = '0 0 0 2px var(--color-brand)'
    const t = setTimeout(() => {
      el.style.boxShadow = ''
    }, 2200)
    return () => clearTimeout(t)
  }, [focusId, linked])

  const back = previousPage()

  const refresh = async () => {
    setRefreshing(true)
    setError(null)
    try {
      setItems(await refreshNews())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRefreshing(false)
    }
  }

  const shown = useMemo(
    () => (items ?? []).filter((i) => filter === 'all' || i.sentiment === filter),
    [items, filter],
  )
  const featured = shown.slice(0, 5)
  const rest = shown.slice(5)
  // 12 cards (4 rows) under the carousel; the rest behind Show More.
  const more = useShowMore(rest, 12, filter)
  const loading = items === null
  // HOT = the top ~20% by views, measured across ALL loaded stories (stable when
  // the good/bad filter changes). Relative to the day's own numbers, so it adapts
  // whether the top story pulled 3k or 30k views; min 1 avoids flagging 0-view.
  const hotThreshold = useMemo(() => {
    const views = (items ?? []).map((i) => i.view_count)
    return Math.max(1, percentile(views, 0.8))
  }, [items])

  return (
    <div className="space-y-5">
      {focusId != null && (
        <div>
          <BackLink onClick={back.go} label={back.label} title="News" />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            <PageIcon name="news" size="sm" />
            Market News
            <InfoTip
              side="bottom"
              content="Today's most-viewed headlines from reputable outlets (Reuters, Bloomberg, Barron's, CNBC, MarketWatch, Seeking Alpha…), via moomoo. Refreshes automatically every ~12 hours. Good/bad is a headline heuristic; affected tickers are extracted from the headline."
            />
          </h2>
          <Hint>
            Popular, reputable-source news — the top stories rotate above; the rest follow below.
          </Hint>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-full border border-hairline bg-surface p-0.5 text-xs">
            {(
              [
                ['all', 'All'],
                ['good', 'Good'],
                ['bad', 'Bad'],
              ] as [Filter, string][]
            ).map(([f, lbl]) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={`cursor-pointer rounded-full px-3 py-0.5 font-semibold ${
                  filter === f ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="cursor-pointer rounded-lg bg-brand px-4 py-1.5 text-sm font-bold text-on-brand hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {/* the story a link (a stock page, the Dashboard) pointed at */}
      {linked && (
        <section className="space-y-2">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-brand" />
            Linked Story
          </div>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,36rem)_auto] lg:items-start">
            <NewsCard item={linked} account={account} hot={false} domId="news-linked" />
            <a
              href={linked.link}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex w-fit items-center gap-1.5 rounded-full bg-brand px-4 py-1.5 text-[13px] font-semibold text-on-brand hover:brightness-110"
            >
              Read Article ↗
            </a>
          </div>
        </section>
      )}

      {loading ? (
        <div className="space-y-4">
          <SkeletonBar className="h-[19rem] w-full rounded-2xl" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonBar key={i} className="h-32 w-full" />
            ))}
          </div>
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface px-4 py-14 text-center text-sm text-ink-muted">
          {items && items.length > 0
            ? 'No news matches this filter.'
            : 'No news yet — hit Refresh to pull today’s headlines.'}
        </p>
      ) : (
        <>
          <Carousel items={featured} account={account} hotThreshold={hotThreshold} />
          {rest.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {more.shown.map((i) => (
                <NewsCard key={i.id} item={i} account={account} hot={i.view_count >= hotThreshold} />
              ))}
            </div>
          )}
          <ShowMoreButton extra={more.extra} open={more.open} onToggle={more.toggle} noun="headlines" />
        </>
      )}
    </div>
  )
}
