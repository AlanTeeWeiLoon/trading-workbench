import { useState } from 'react'
import { getStockNews } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import type { NewsItem } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { CheckButton } from '../ui/CheckButton'
import { ShowMoreButton } from '../ui/ShowMore'

// How many headlines to show before the "Show more" toggle.
const NEWS_PREVIEW = 4

/** Sentiment → a left-rail accent colour + a short label. */
const SENT: Record<string, { color: string; label: string }> = {
  good: { color: '#0ca30c', label: 'Bullish' },
  bad: { color: '#d03b3b', label: 'Bearish' },
  neutral: { color: '#898781', label: 'Neutral' },
}

/** "N minutes / hours / days ago" from an ISO timestamp. */
function ago(iso: string | null): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const s = (Date.now() - t) / 1000
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

function NewsCard({ item }: { item: NewsItem }) {
  const s = SENT[item.sentiment] ?? SENT.neutral
  return (
    <a
      href={item.link}
      target="_blank"
      rel="noreferrer noopener"
      title="Read the article"
      style={{ borderLeftColor: s.color }}
      className="ui-lift block rounded-lg border border-hairline border-l-[3px] bg-surface p-3 hover:border-edge"
    >
      <p className="line-clamp-2 text-[13px] font-medium leading-snug text-ink">{item.title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-muted">
        <span
          className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
          style={{ color: s.color, backgroundColor: `${s.color}1f` }}
        >
          {s.label}
        </span>
        {item.source && <span className="font-semibold text-ink-2">{item.source}</span>}
        {item.published_sort && <span>· {ago(item.published_sort)}</span>}
        {item.view_count > 0 && <span>· 👁 {item.view_count.toLocaleString()}</span>}
      </div>
      {item.analysis && (
        <p className="mt-2 text-[12px] read-body">{item.analysis}</p>
      )}
    </a>
  )
}

/** News about this stock — headlines tagged with the ticker, newest first,
 *  each with a sentiment accent. On demand: a visit shows what the app's news
 *  store already has for the ticker (no moomoo call); "Search moomoo" pulls
 *  the latest for this symbol. */
export function StockNews({ code }: { code: string }) {
  const news = usePolling(() => getStockNews(code, 12, false), 600_000, [code])
  const [fresh, setFresh] = useState<{ code: string; items: NewsItem[] } | null>(null)
  const [searching, setSearching] = useState(false)
  const loading = news.data === null && !news.error
  const items = (fresh?.code === code ? fresh.items : null) ?? news.data ?? []
  const searched = fresh?.code === code
  const [expanded, setExpanded] = useState(false)
  const search = () => {
    setSearching(true)
    getStockNews(code, 12, true)
      .then((x) => {
        setFresh({ code, items: x })
        setExpanded(true)
      })
      .catch(() => {})
      .finally(() => setSearching(false))
  }
  const shown = expanded ? items : items.slice(0, NEWS_PREVIEW)
  const hidden = items.length - shown.length
  return (
    <section className="space-y-3">
      {/* Header + the item count beside the title. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {/* same title style as the stock page's other panels (its group colour) */}
        <h3 data-toc="" className="flex items-center gap-2 text-[13.5px] font-semibold text-ink-2" style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}>
          <span className="h-3.5 w-1 shrink-0 rounded-full" style={{ background: 'var(--grp, #3987e5)' }} />
          Latest News
        </h3>
        {!loading && items.length > 0 && (
          <span className="text-[11px] text-ink-muted">
            {items.length} {items.length === 1 ? 'item' : 'items'}
          </span>
        )}
        {!loading && (
          <span className="ml-auto">
            <CheckButton
              busy={searching}
              onClick={search}
              label={searched ? 'Searched' : 'Search moomoo'}
              title="Search moomoo for this stock's latest headlines"
            />
          </span>
        )}
      </div>

      {loading ? (
        <SkeletonBar className="h-28 w-full" />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-hairline bg-surface/40 px-4 py-6 text-center text-sm text-ink-muted">
          {searched
            ? 'moomoo has no recent news for this stock.'
            : 'No saved news mentions this stock yet. Search moomoo for its latest headlines.'}
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map((it) => (
            <NewsCard key={it.id} item={it} />
          ))}
          {items.length > NEWS_PREVIEW && (
            <ShowMoreButton extra={hidden} open={expanded} onToggle={() => setExpanded((v) => !v)} noun="headlines" />
          )}
        </div>
      )}
    </section>
  )
}
