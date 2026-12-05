import { LevelActions } from './LevelActions'
import { planTicket } from '../../lib/planTicket'
import type { TicketRequest } from '../../lib/orderTicket'
import { shortSource } from '../../lib/planLevels'
import { useEffect, useMemo, useState } from 'react'
import { getSocialPosts } from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { displayCode } from '../../lib/format'
import type { Account, SocialPost, SourceScoreboard, VideoPlan } from '../../types'
import { StockChartModal, type StockChartTarget } from '../charts/StockChartModal'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { Pager, usePager } from '../ui/Pager'
import { SourceRecord } from './SourceRecord'
import { GoLink } from '../ui/GoLink'

/* A social-media source (TrendFeed on Threads): many posts a day, mostly a
 * chart image with a setup. The feed is grouped by New York trading day, each
 * post a card with its image (tap to enlarge), what kind of post it is, the
 * tickers it names with stance + levels, and the assistant's short note.
 * Setup / signal posts are scored in Source Accuracy like any other call. */

const SOURCE = 'TrendFeed'
const HANDLE = 'trendfeed'

export const SOCIAL_CATEGORY: Record<string, { label: string; color: string; tip: string }> = {
  setup: { label: 'Setup', color: '#22c55e', tip: 'A technical setup on a chart — scored in Source Accuracy' },
  signal: { label: 'Signal', color: '#46b3a3', tip: 'A scanner / flow / sentiment hint with a direction — scored in Source Accuracy' },
  list: { label: 'Top List', color: '#818cf8', tip: 'Rankings, sector rotation, top movers' },
  view: { label: 'View', color: '#fab219', tip: 'Commentary or a market point of view' },
  news: { label: 'News', color: '#60a5fa', tip: 'A news item' },
  education: { label: 'Learn', color: '#a78bfa', tip: 'A trading concept or method' },
  promo: { label: 'Promo', color: '#898781', tip: 'TrendFeed product promotion' },
  meme: { label: 'Meme', color: '#f472b6', tip: 'Humour' },
}
const ORDER = ['setup', 'signal', 'list', 'view', 'news', 'education', 'promo', 'meme']
// TrendFeed's own ads (sales, product launches): kept out of All; the Promo
// chip still shows them
const ADS = 'promo'
const inAll = (p: SocialPost) => p.category !== ADS

const STANCE: Record<string, { label: string; cls: string; dot: string }> = {
  bullish: { label: '看多', cls: 'border-up/50 bg-up/10 text-up', dot: 'bg-up' },
  bearish: { label: '看空', cls: 'border-down/50 bg-down/10 text-down', dot: 'bg-down' },
  neutral: { label: '中性', cls: 'border-edge text-ink-2', dot: 'bg-ink-muted' },
  watch: { label: '观望', cls: 'border-warn/50 bg-warn/10 text-warn', dot: 'bg-warn' },
}

const nyTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })

function dayLabel(d: string): string {
  const ny = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const days = Math.round((new Date(`${ny}T12:00:00`).getTime() - new Date(`${d}T12:00:00`).getTime()) / 86_400_000)
  const nice = new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  return days <= 0 ? `Today · ${nice}` : days === 1 ? `Yesterday · ${nice}` : nice
}

function Plan({ plan, account, onChart }: { plan: VideoPlan; account: Account; onChart: (code: string, trade?: TicketRequest | null) => void }) {
  const st = STANCE[plan.stance] ?? STANCE.watch
  const levels: [string, string | null | undefined][] = [
    ['Entry', plan.entry],
    ['Stop', plan.stop],
    ['Support', plan.support],
    ['Target', plan.resistance],
  ]
  const shown = levels.filter(([, v]) => v)
  return (
    <div className={`rounded-md border px-1.5 py-1 ${st.cls}`}>
      <div className="flex items-center gap-1.5">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${st.dot}`} />
        <TickerLink code={plan.code} account={account} className="text-[11.5px] font-bold">
          {displayCode(plan.code)}
        </TickerLink>
        <span className="text-[10px] font-semibold opacity-80">{st.label}</span>
        <button
          type="button"
          onClick={() => onChart(plan.code.includes('.') ? plan.code : `US.${plan.code}`, planTicket(plan, 'TrendFeed'))}
          title="Chart"
          className="ml-auto cursor-pointer text-[11px] leading-none opacity-60 hover:opacity-100"
        >
          📈
        </button>
      </div>
      {shown.length > 0 && (
        <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-[10px] tabular-nums opacity-90">
          {shown.map(([k, v]) => (
            <span key={k}>
              <span className="opacity-60">{k}</span> {v}
            </span>
          ))}
        </p>
      )}
      <div className="mt-1"><LevelActions code={plan.code.includes('.') ? plan.code : `US.${plan.code}`} plan={plan} source={shortSource('TrendFeed')} /></div>
    </div>
  )
}

function PostCard({
  p,
  account,
  onImage,
  onChart,
}: {
  p: SocialPost
  account: Account
  onImage: (p: SocialPost) => void
  onChart: (code: string, trade?: TicketRequest | null) => void
}) {
  const cat = p.category ? SOCIAL_CATEGORY[p.category] : null
  const img = p.images[0]
  const [showCaption, setShowCaption] = useState(false)
  return (
    <article id={`iv-social:${p.code}`} className="ui-lift flex min-w-0 scroll-mt-28 flex-col overflow-hidden rounded-xl border border-hairline bg-surface">
      {img && (
        <button
          type="button"
          onClick={() => onImage(p)}
          className="relative block cursor-zoom-in bg-page"
          style={{ aspectRatio: img.width && img.height ? `${img.width} / ${img.height}` : '16 / 10' }}
          aria-label="Enlarge the image"
        >
          <img src={img.src} alt={p.alt ?? p.text ?? ''} loading="lazy" className="h-full w-full object-contain" />
          {p.images.length > 1 && (
            <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/70 px-1.5 text-[10px] font-semibold text-white">
              1 / {p.images.length}
            </span>
          )}
          {p.media_type === 2 && (
            <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/70 px-1.5 text-[10px] font-semibold text-white">▶ Video</span>
          )}
        </button>
      )}
      <div className="flex flex-1 flex-col gap-1.5 p-2.5">
        <div className="flex items-center gap-1.5 text-[10.5px]">
          {cat ? (
            <span
              title={cat.tip}
              className="rounded-full px-2 py-px font-bold uppercase tracking-wide"
              style={{ color: cat.color, background: `${cat.color}1f` }}
            >
              {cat.label}
            </span>
          ) : (
            <span className="rounded-full border border-hairline px-2 py-px font-semibold text-ink-muted">Not read yet</span>
          )}
          <span className="text-ink-muted">{nyTime(p.posted_at)} ET</span>
          <GoLink
            href={p.url}
            external
            rel="noreferrer"
            className="ml-auto"
            title="Open the post on Threads"
          >
            Threads
          </GoLink>
        </div>
        {p.summary && <p className="text-[12px] leading-snug text-ink">{p.summary}</p>}
        {p.text && (
          <button
            type="button"
            onClick={() => setShowCaption((v) => !v)}
            className={`cursor-pointer text-left text-[11px] leading-snug text-ink-muted ${showCaption ? 'whitespace-pre-line' : 'line-clamp-1'}`}
            title={showCaption ? undefined : 'Show the full caption'}
          >
            “{p.text}”
          </button>
        )}
        {p.plans.length > 0 && (
          <div className="mt-auto grid gap-1 pt-0.5">
            {p.plans.map((pl) => (
              <Plan key={pl.code} plan={pl} account={account} onChart={onChart} />
            ))}
          </div>
        )}
      </div>
    </article>
  )
}

/** Full-size image, with the caption — click anywhere or press Esc to close. */
function Lightbox({ p, onClose }: { p: SocialPost; onClose: () => void }) {
  const [i, setI] = useState(0)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') setI((v) => Math.min(v + 1, p.images.length - 1))
      if (e.key === 'ArrowLeft') setI((v) => Math.max(v - 1, 0))
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [p, onClose])
  const img = p.images[i]
  return (
    <div className="ui-fade fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-black/85 p-3 sm:p-8" onClick={onClose} role="dialog" aria-label="Post image">
      <img src={img.src} alt={p.alt ?? ''} className="max-h-[80vh] max-w-full rounded-lg object-contain" />
      {p.images.length > 1 && (
        <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
          {p.images.map((_, k) => (
            <button
              key={k}
              type="button"
              onClick={() => setI(k)}
              className={`h-2 w-2 rounded-full ${k === i ? 'bg-white' : 'bg-white/40'}`}
              aria-label={`Image ${k + 1}`}
            />
          ))}
        </div>
      )}
      {p.text && <p className="max-w-2xl text-center text-[13px] text-white/80">{p.text}</p>}
    </div>
  )
}

export function SocialInsight({ account, board, focusVideo }: { account: Account; board: SourceScoreboard | null; focusVideo?: string }) {
  const [posts, setPosts] = useState<SocialPost[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [cat, setCat] = useLocalState<string>('insight.social.cat', 'setup') // setups first (owner, 2026-10-08)
  const [zoom, setZoom] = useState<SocialPost | null>(null)
  const [chart, setChart] = useState<StockChartTarget | null>(null)

  useEffect(() => {
    getSocialPosts(SOURCE, 45) // the whole kept window (cleanup keeps 45 days)
      .then(setPosts)
      .catch((e: Error) => setErr(e.message))
  }, [])

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const p of posts ?? []) c[p.category ?? 'pending'] = (c[p.category ?? 'pending'] ?? 0) + 1
    // per-day totals for the shown category (a page may hold only part of a day)
    for (const p of posts ?? []) if (cat === 'all' ? inAll(p) : p.category === cat) c[`day:${p.posted_date}`] = (c[`day:${p.posted_date}`] ?? 0) + 1
    return c
  }, [posts, cat])
  const keep = useMemo(() => (posts ?? []).filter((p) => (cat === 'all' ? inAll(p) : p.category === cat)), [posts, cat])
  // ~15 posts a day over 45 days: paged like every other long list, the page's
  // posts still grouped under their day
  const pg = usePager(keep, 'insight.social', cat)
  // A link to one post ('social:<code>', e.g. from a stock's What the Sources
  // Say): show every kind if its kind is filtered out, then open its page.
  const focusCode = focusVideo?.startsWith('social:') ? focusVideo.slice(7) : null
  useEffect(() => {
    if (!focusCode || !posts) return
    const post = posts.find((x) => x.code === focusCode)
    if (!post) return
    if (cat === 'all' ? !inAll(post) : post.category !== cat) {
      setCat(post.category && !inAll(post) ? post.category : 'all')
      return
    }
    const i = keep.findIndex((x) => x.code === focusCode)
    if (i >= 0 && Math.floor(i / pg.size) !== pg.page) pg.go(Math.floor(i / pg.size))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCode, posts, cat, keep])
  const days = useMemo(() => {
    const by = new Map<string, SocialPost[]>()
    for (const p of pg.rows) by.set(p.posted_date, [...(by.get(p.posted_date) ?? []), p])
    return [...by.entries()]
  }, [pg.rows])

  const chip = (on: boolean) =>
    `cursor-pointer whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-semibold transition ${
      on ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'
    }`

  return (
    <div className="space-y-4 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            TrendFeed
            <GoLink href={`https://www.threads.com/@${HANDLE}`} external>
              @{HANDLE} on Threads
            </GoLink>
          </h3>
          <p className="text-[12px] text-ink-muted">
            Chart setups, signals and market takes, several a day — read once a day by the /daily routine. Setups and
            signals are scored in Source Accuracy.
          </p>
        </div>
        <SourceRecord board={board} source={SOURCE} />
      </div>

      {posts && posts.length > 0 && (
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" style={{ scrollbarWidth: 'none' }}>
          <button type="button" className={chip(cat === 'all')} onClick={() => setCat('all')}>
            All <span className="opacity-60">{posts.filter(inAll).length}</span>
          </button>
          {ORDER.filter((k) => counts[k]).map((k) => (
            <button key={k} type="button" title={SOCIAL_CATEGORY[k].tip} className={chip(cat === k)} onClick={() => setCat(k)}>
              <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: SOCIAL_CATEGORY[k].color }} />
              {SOCIAL_CATEGORY[k].label} <span className="opacity-60">{counts[k]}</span>
            </button>
          ))}
        </div>
      )}

      {err && <ErrorNote>{err}</ErrorNote>}
      {posts === null && !err && <SkeletonBar className="h-64 w-full" />}
      {posts && posts.length === 0 && (
        <p className="rounded-xl border border-dashed border-hairline px-5 py-10 text-center text-sm text-ink-muted">
          No posts yet — the /daily routine reads TrendFeed's latest posts each day.
        </p>
      )}

      <div ref={pg.top} />
      {days.map(([d, list]) => (
        <section key={d} className="space-y-2">
          <h4 className="flex items-baseline gap-2 text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
            {dayLabel(d)}
            <span className="font-normal normal-case tracking-normal">
              {counts[`day:${d}`] ?? list.length} post{(counts[`day:${d}`] ?? list.length) === 1 ? '' : 's'}
            </span>
          </h4>
          <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {list.map((p) => (
              <PostCard key={p.code} p={p} account={account} onImage={setZoom} onChart={(code, trade) => setChart({ code, trade })} />
            ))}
          </div>
        </section>
      ))}

      <Pager p={pg} />

      {zoom && <Lightbox p={zoom} onClose={() => setZoom(null)} />}
      <StockChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}
