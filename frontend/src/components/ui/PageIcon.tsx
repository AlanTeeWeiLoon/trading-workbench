// A tinted, rounded icon tile shown beside a page title — the same line icon the
// sidebar uses for that destination, so a page reads as "the Insight page" at a
// glance instead of a wall of text. Pair it with the page's <h2>.
import { ICONS } from '../layout/Sidebar'
import { TitleBackChip } from './BackLink'

// A tasteful accent per page (the tile tint + icon stroke). Keyed by icon name.
const ACCENT: Record<string, string> = {
  dashboard: '#7c6cf0',
  account: '#6366f1',
  watchlist: '#f59e0b',
  alerts: '#ef4444',
  signals: '#0ca30c',
  screener: '#c98a2b',
  themes: '#8b5cf6',
  earnings: '#a855f7',
  valuation: '#0d9488',
  strategies: '#199e70',
  backtest: '#3987e5',
  'chart-scan': '#22b8cf',
  news: '#3987e5',
  insight: '#a78bfa',
  learn: '#14b8a6',
  mail: '#8b5cf6',
  notes: '#eab308',
  discord: '#5865f2',
  more: '#64748b',
  preferences: '#fab219',
  tools: '#2ec5d3',
  compare: '#f472b6',
  rankings: '#eab308',
}

/** `back` (default): the page's back button sits just left of the tile (see
 *  TitleBackChip — it hides itself where the page has its own). */
export function PageIcon({ name, size = 'md', back = true }: { name: string; size?: 'sm' | 'md'; back?: boolean }) {
  const d = ICONS[name]
  if (!d) return null
  const accent = ACCENT[name] ?? '#7c6cf0'
  const box = size === 'sm' ? 'h-8 w-8' : 'h-10 w-10'
  const ic = size === 'sm' ? 'h-[18px] w-[18px]' : 'h-[22px] w-[22px]'
  return (
    <>
    {back && <TitleBackChip size={size} />}
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${box}`}
      style={{ backgroundColor: `${accent}1f`, color: accent, borderColor: `${accent}33` }}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={ic}
      >
        <path d={d} />
      </svg>
    </span>
    </>
  )
}
