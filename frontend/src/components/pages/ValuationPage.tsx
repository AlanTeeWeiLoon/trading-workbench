import { useEffect, useMemo, useState, type ComponentProps } from 'react'
import { QualityCompare } from '../valuation/QualityCompare'
import { focusAnchor } from '../../lib/focusAnchor'
import { useLocalState } from '../../hooks/usePersistentState'
import { ResponsiveContainer, Tooltip, Treemap } from 'recharts'
import { getValuationCrossings, getValuations, getValuationSummary } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import type { Account, Valuation, ValuationCrossings, ValuationQuality, ValuationSummary } from '../../types'
import {
  BUCKET_META,
  BUCKET_ORDER,
  bucketColor,
  bucketLabel,
  discountFill,
  discountTextClass,
  fmtMarketCap,
  fmtPct,
  heatColor,
  moatColor,
  moatLabel,
  textOn, asOfLine } from '../../lib/valuation'
import { PageIcon } from '../ui/PageIcon'
import { Pager, usePager } from '../ui/Pager'
import { ColumnsToggle, useAllColumns } from '../ui/ColumnsToggle'
import { InfoTip } from '../ui/Tooltip'
import { TickerLogo } from '../ui/TickerLogo'

const REFRESH_MS = 600_000 // the data changes weekly; a lazy poll is plenty

function stockHref(code: string, account: Account) {
  return `#/stock/${encodeURIComponent(code)}/${account}`
}

// ---- header freshness ------------------------------------------------------
function ageLabel(days: number | null): { text: string; stale: boolean } {
  if (days == null) return { text: 'never', stale: true }
  if (days <= 0) return { text: 'today', stale: false }
  if (days === 1) return { text: 'yesterday', stale: false }
  return { text: `${days} days ago`, stale: days >= 7 }
}

// ---- the bucket distribution bar -------------------------------------------
function BucketBar({ summary }: { summary: ValuationSummary }) {
  const total = summary.total || 1
  return (
    <div className="space-y-2">
      <div className="flex h-7 w-full overflow-hidden rounded-lg ring-1 ring-inset ring-hairline">
        {BUCKET_ORDER.map((b) => {
          const n = summary.buckets.find((x) => x.bucket === b)?.count ?? 0
          if (!n) return null
          const pct = (n / total) * 100
          return (
            <div
              key={b}
              title={`${bucketLabel(b)}: ${n} (${pct.toFixed(0)}%)`}
              style={{ width: `${pct}%`, backgroundColor: BUCKET_META[b].color }}
              className="flex items-center justify-center text-[11px] font-semibold text-black/70"
            >
              {pct > 7 ? n : ''}
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {BUCKET_ORDER.map((b) => {
          const n = summary.buckets.find((x) => x.bucket === b)?.count ?? 0
          return (
            <span key={b} className="flex items-center gap-1.5 text-xs text-ink-2">
              <span
                aria-hidden
                className="h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: BUCKET_META[b].color }}
              />
              {bucketLabel(b)} <span className="font-semibold text-ink">{n}</span>
            </span>
          )
        })}
      </div>
    </div>
  )
}

// ---- per-sector rollup -----------------------------------------------------
function SectorRollup({ summary }: { summary: ValuationSummary }) {
  const max = Math.max(1, ...summary.sectors.map((s) => Math.abs(s.avg_discount_pct)))
  return (
    <div className="space-y-1.5">
      {summary.sectors.map((s) => {
        const w = (Math.abs(s.avg_discount_pct) / max) * 50 // % of half-width
        const neg = s.avg_discount_pct < 0
        return (
          <div key={s.sector} className="flex items-center gap-2 text-xs">
            <span className="w-40 shrink-0 truncate text-ink-2" title={s.sector}>
              {s.sector}
            </span>
            {/* diverging bar around a centre line: left = cheap, right = rich */}
            <div className="relative h-3.5 flex-1">
              <div className="absolute inset-y-0 left-1/2 w-px bg-edge" />
              <div
                className="absolute inset-y-0 rounded-sm"
                style={{
                  backgroundColor: discountFill(s.avg_discount_pct),
                  width: `${w}%`,
                  ...(neg ? { right: '50%' } : { left: '50%' }),
                }}
              />
            </div>
            <span className={`w-14 shrink-0 text-right font-semibold ${discountTextClass(s.avg_discount_pct)}`}>
              {fmtPct(s.avg_discount_pct)}
            </span>
            <span className="w-24 shrink-0 text-right text-ink-muted">
              {s.undervalued}↓ / {s.overvalued}↑
            </span>
          </div>
        )
      })}
    </div>
  )
}

// ---- flagship idea cards ---------------------------------------------------
function IdeaCard({ v, account }: { v: Valuation; account: Account }) {
  const upside =
    v.price && v.oracle_value && v.price > 0 ? (v.oracle_value / v.price - 1) * 100 : null
  return (
    <a
      href={stockHref(v.code, account)}
      className="ui-lift flex flex-col gap-1 rounded-xl border border-hairline bg-page/50 p-3 hover:border-edge"
    >
      <div className="flex items-center gap-2">
        <TickerLogo symbol={v.symbol} size={20} />
        <span className="text-sm font-bold text-ink">{v.symbol}</span>
        <span
          className="ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold text-black/75"
          style={{ backgroundColor: bucketColor(v.bucket) }}
        >
          {fmtPct(v.discount_pct)}
        </span>
      </div>
      <span className="truncate text-xs text-ink-muted" title={v.company_name ?? ''}>
        {v.company_name ?? v.sector}
      </span>
      <div className="mt-1 flex items-baseline justify-between text-xs">
        <span className="text-ink-2">
          ${v.price?.toFixed(2)} → <span className="font-semibold text-ink">${v.oracle_value?.toFixed(2)}</span>
        </span>
        {upside != null && (
          <span className="font-semibold text-up">{upside > 0 ? '+' : ''}{upside.toFixed(0)}% to fair</span>
        )}
      </div>
    </a>
  )
}

// ---- the treemap -----------------------------------------------------------
interface Leaf {
  name: string
  size: number
  dp: number | null
  bucket: string | null
  sector: string | null
  code: string
  account: Account
}

/** A sector's name, drawn by its LAST tile: Recharts paints a sector's tiles
 *  in order, so the last one draws over all its siblings, and no other
 *  sector's tile overlaps this sector's box. Clicking it zooms to the sector. */
function SectorLabel({ root, onPick, zoomed }: { root: any; onPick?: (s: string | null) => void; zoomed: boolean }) {
  const label = String(root.name ?? '')
  if (root.width < 46 || root.height < 22 || !label) return null
  const size = 10.5
  const maxChars = Math.floor((root.width - 16) / (size * 0.74))
  const text = label.length > maxChars ? `${label.slice(0, Math.max(3, maxChars - 1))}…` : label
  const w = Math.min(root.width - 6, text.length * size * 0.74 + 12)
  return (
    <g
      onClick={(e) => {
        e.stopPropagation()
        onPick?.(zoomed ? null : label)
      }}
      style={{ cursor: 'pointer' }}
    >
      <title>{zoomed ? 'Back to all sectors' : `Zoom into ${label}`}</title>
      <rect x={root.x + 3} y={root.y + 3} width={w} height={17} rx={4} fill="rgba(8,10,12,0.78)" stroke="rgba(255,255,255,0.18)" />
      <text x={root.x + 9} y={root.y + 12} dominantBaseline="central" fontSize={size} fontWeight={700} fill="#e8eaed" stroke="none" letterSpacing={0.4}>
        {text.toUpperCase()}
      </text>
    </g>
  )
}

function TreemapTile(props: any) {
  const { x, y, width, height, name, dp, code, account, children, root, index, onPick, zoomed } = props
  const sectorLabel =
    root && root.depth === 1 && Array.isArray(root.children) && index === root.children.length - 1 ? (
      <SectorLabel root={root} onPick={onPick} zoomed={zoomed} />
    ) : null
  // Only paint leaf tiles (a stock). Sector container nodes carry `children`
  // and are left transparent so their leaves show through — robust across the
  // recharts versions that number `depth` differently.
  if (width <= 0 || height <= 0 || (Array.isArray(children) && children.length)) {
    return null
  }
  const fill = heatColor(dp)
  const ink = textOn(fill)
  const cx = x + width / 2
  const cy = y + height / 2
  // Largest ticker font that genuinely FITS the tile: bounded by width
  // (≈0.66em per bold char, 14% side margin), by height, and a sensible cap.
  // No lower clamp — if that size is below the legible floor the label is
  // hidden entirely (the hover tooltip still shows the full detail), so text
  // can never overflow its tile.
  const MIN_NAME = 7
  const len = Math.max(name.length, 2)
  const nameSize = Math.min(22, (width * 0.86) / (len * 0.66), height * 0.5)
  const showName = nameSize >= MIN_NAME
  // The % sits under the ticker: it must also fit the width AND leave stacking
  // room in the tile height.
  const pctText = dp != null ? fmtPct(dp, 0) : ''
  const pctSize = Math.min(nameSize * 0.62, (width * 0.86) / (Math.max(pctText.length, 3) * 0.62))
  const showPct =
    showName && dp != null && pctSize >= 6 && height > nameSize + pctSize + 5
  const clipId = `vt-${Math.round(x)}-${Math.round(y)}-${Math.round(width)}`
  return (
    <>
    <g
      onClick={() => code && (window.location.hash = stockHref(code, account ?? 'paper'))}
      style={{ cursor: code ? 'pointer' : 'default' }}
    >
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={1}
        style={{ fill, stroke: '#0d0d0d', strokeWidth: 1 }}
      />
      {showName && (
        <>
          <clipPath id={clipId}>
            <rect x={x} y={y} width={width} height={height} />
          </clipPath>
          <g clipPath={`url(#${clipId})`}>
            <text
              x={cx}
              y={showPct ? cy - pctSize * 0.55 : cy}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={nameSize}
              fontWeight={700}
              fill={ink}
              stroke="none"
            >
              {name}
            </text>
            {showPct && (
              <text
                x={cx}
                y={cy + nameSize * 0.62}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={pctSize}
                fontWeight={600}
                fill={ink}
                stroke="none"
                opacity={0.95}
              >
                {fmtPct(dp, 0)}
              </text>
            )}
          </g>
        </>
      )}
    </g>
    {sectorLabel}
    </>
  )
}

function TreemapTip({ active, payload }: any) {
  if (!active || !payload?.length) return null
  const n = payload[0]?.payload as Leaf | undefined
  if (!n || !n.code) return null
  return (
    <div className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs shadow-xl">
      <div className="flex items-center gap-1.5">
        <span
          aria-hidden
          className="h-2.5 w-2.5 rounded-sm"
          style={{ backgroundColor: heatColor(n.dp) }}
        />
        <span className="font-bold text-ink">{n.name}</span>
        <span className={`font-semibold ${discountTextClass(n.dp)}`}>{fmtPct(n.dp)}</span>
      </div>
      <div className="mt-0.5 text-ink-muted">{n.sector}</div>
      <div className="text-ink-muted">{bucketLabel(n.bucket)}</div>
    </div>
  )
}

function ValuationTreemap({ rows, account }: { rows: Valuation[]; account: Account }) {
  const [zoom, setZoom] = useState<string | null>(null)
  const all = useMemo(() => {
    const bySector = new Map<string, Leaf[]>()
    // A single-stock lookup carries no market cap: size it like a typical
    // stock (the median) so it's visible instead of a 1-pixel sliver.
    const caps = rows.map((r) => r.market_cap).filter((c): c is number => c != null && c > 0).sort((a, b) => a - b)
    const typical = caps.length ? caps[Math.floor(caps.length / 2)] : 1
    for (const v of rows) {
      const sec = v.sector ?? 'Other'
      const list = bySector.get(sec) ?? []
      list.push({
        name: v.symbol,
        size: Math.max(1, v.market_cap ?? typical),
        dp: v.discount_pct,
        bucket: v.bucket,
        sector: v.sector,
        code: v.code,
        account,
      })
      bySector.set(sec, list)
    }
    return [...bySector.entries()]
      .map(([name, children]) => ({ name, children }))
      .sort(
        (a, b) =>
          b.children.reduce((s, c) => s + c.size, 0) - a.children.reduce((s, c) => s + c.size, 0),
      )
  }, [rows, account])
  // a sector that's no longer in the rows (a filter changed) drops the zoom
  const shown = zoom ? all.filter((s) => s.name === zoom) : []
  const data = shown.length ? shown : all
  const zoomed = shown.length > 0

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <button
          type="button"
          onClick={() => setZoom(null)}
          disabled={!zoomed}
          className={`rounded-full px-2.5 py-0.5 font-semibold transition ${zoomed ? 'cursor-pointer border border-edge text-ink-2 hover:border-brand/50 hover:text-ink' : 'text-ink'}`}
        >
          {zoomed ? '← All Sectors' : 'All Sectors'}
        </button>
        {zoomed && (
          <span className="text-ink-2">
            › <b className="text-ink">{zoom}</b> · {shown[0].children.length} stocks
          </span>
        )}
        <span className="text-ink-muted">{zoomed ? 'Click the label to go back.' : 'Click a sector label to zoom in.'}</span>
      </div>
      <div className="h-[480px] w-full overflow-hidden rounded-lg bg-[#0d0d0d]">
        <ResponsiveContainer>
          <Treemap
            // Recharts 3 types Treemap data as TreemapDataType[] (requires an
            // index signature); our concrete Leaf shape is structurally fine.
            data={data as unknown as ComponentProps<typeof Treemap>['data']}
            dataKey="size"
            stroke="#0d0d0d"
            isAnimationActive={false}
            nodeInset={zoomed ? 0 : 1.5}
            content={<TreemapTile account={account} onPick={setZoom} zoomed={zoomed} />}
          >
            <Tooltip content={<TreemapTip />} isAnimationActive={false} />
          </Treemap>
        </ResponsiveContainer>
      </div>
      {/* Legend — a continuous green→dark→red scale, matching the tiles. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-up">
            Undervalued
          </span>
          <span className="flex items-center">
            {[-40, -25, -12, 0, 12, 25, 40].map((d) => (
              <span
                key={d}
                aria-hidden
                title={fmtPct(d, 0)}
                className="h-3.5 w-6 first:rounded-l-sm last:rounded-r-sm"
                style={{ backgroundColor: heatColor(d) }}
              />
            ))}
          </span>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-down">
            Overvalued
          </span>
        </div>
        <span className="ml-auto text-[11px] text-ink-muted">
          Tile size = market cap · grouped by sector · hover for detail · click to open
        </span>
      </div>
    </div>
  )
}

// ---- the sortable / filterable table ---------------------------------------
type SortKey = 'discount_pct' | 'market_cap' | 'symbol' | 'perf_1y' | 'price'

/** Moat rating as a colour-coded pill — wide (teal) / narrow (amber) / none
 *  (grey) — so the quality read is scannable down the column. */
function MoatBadge({ moat }: { moat: string | null }) {
  if (!moat) return <span className="text-ink-muted">—</span>
  const color = moatColor(moat)
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
      style={{ backgroundColor: `${color}26`, color }}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      {moatLabel(moat)}
    </span>
  )
}

/** The previous import's fair value, with how far today's moved from it (the
 *  model's own revision, not the price). Hover: the old gap and its date. */
function LastFairValueCell({ v }: { v: Valuation }) {
  const prev = v.prev_oracle_value
  if (prev == null) return <td className="hidden px-2 py-1.5 text-right text-ink-muted md:table-cell">—</td>
  const moved = v.oracle_value != null && prev ? (v.oracle_value / prev - 1) * 100 : null
  const flat = moved == null || Math.abs(moved) < 0.05
  return (
    <td
      className="hidden whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-ink-muted md:table-cell"
      title={`${(v.prev_imported_at ?? '').slice(0, 10)}: fair value $${prev.toFixed(2)}${
        v.prev_discount_pct != null ? `, ${fmtPct(v.prev_discount_pct)} vs price` : ''
      }`}
    >
      ${prev.toFixed(2)}
      {!flat && (
        <span className={`ml-1 text-[10px] font-semibold ${moved! > 0 ? 'text-up' : 'text-down'}`}>
          {moved! > 0 ? '▲' : '▼'}
          {Math.abs(moved!).toFixed(1)}%
        </span>
      )}
    </td>
  )
}

const RANK_LABEL: Record<string, string> = {
  HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', NEGATIVE: 'Negative', WIDE: 'Wide', NARROW: 'Narrow', NO_MOAT: 'None',
}
const rankText = (v: string | null) => (v ? RANK_LABEL[v] ?? v.replace(/_/g, ' ').toLowerCase() : '—')

/** "4/4 · F8" with the ranks in the hover, as 'Term: value' rows. */
function QualityCell({ q }: { q?: ValuationQuality | null }) {
  if (!q) return <span className="text-ink-muted">—</span>
  const tip = [
    `Predictability: ${rankText(q.predictability)}`,
    `Profitability: ${rankText(q.profitability)}`,
    `Growth: ${rankText(q.growth)}`,
    `Financial Strength: ${rankText(q.financial_strength)}`,
    `Moat: ${rankText(q.moat)}`,
    `Piotroski F: ${q.f_score ?? '—'} of 9`,
    `Altman Z: ${q.z_score != null ? q.z_score.toFixed(1) : '—'}`,
  ].join('\n')
  return (
    <span title={tip} className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">
      <span
        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
          q.high_quality ? 'bg-up/15 text-up' : q.high_count >= 2 ? 'bg-warn/15 text-warn' : 'bg-page text-ink-muted'
        }`}
      >
        {q.high_count}/4
      </span>
      {q.f_score != null && <span className="text-[10.5px] text-ink-muted">F{q.f_score}</span>}
    </span>
  )
}

function ValuationTable({ rows, account }: { rows: Valuation[]; account: Account }) {
  // Filter / sort / page-size choices persist across navigation (and browser
  // sessions) so the user's All-Stocks view is exactly where they left it.
  const [bucket, setBucket] = useLocalState('valuation.filter.bucket', '')
  const [moat, setMoat] = useLocalState('valuation.filter.moat', '')
  const [sector, setSector] = useLocalState('valuation.filter.sector', '')
  // '' | 'hq' (high quality) | 'hq_under' (high quality and >= 10% below fair value)
  const [quality, setQuality] = useLocalState('valuation.filter.quality', '')
  const [minF, setMinF] = useLocalState('valuation.filter.minF', 0)
  const [q, setQ] = useLocalState('valuation.filter.q', '')
  const [sort, setSort] = useLocalState<SortKey>('valuation.filter.sort', 'discount_pct')
  const [dir, setDir] = useLocalState<'asc' | 'desc'>('valuation.filter.dir', 'asc')

  const sectors = useMemo(
    () => [...new Set(rows.map((r) => r.sector).filter(Boolean))].sort() as string[],
    [rows],
  )

  const filtered = useMemo(() => {
    const needle = q.trim().toUpperCase()
    let out = rows.filter(
      (r) =>
        (!bucket || r.bucket === bucket) &&
        (!moat || r.moat === moat) &&
        (!sector || r.sector === sector) &&
        (!quality || (r.quality?.high_quality && (quality !== 'hq_under' || (r.discount_pct ?? 0) <= -10))) &&
        (!minF || (r.quality?.f_score ?? -1) >= minF) &&
        (!needle ||
          r.symbol.includes(needle) ||
          (r.company_name ?? '').toUpperCase().includes(needle)),
    )
    out = [...out].sort((a, b) => {
      const av = a[sort]
      const bv = b[sort]
      if (typeof av === 'string' || typeof bv === 'string') {
        return dir === 'asc'
          ? String(av).localeCompare(String(bv))
          : String(bv).localeCompare(String(av))
      }
      const an = av ?? Number.POSITIVE_INFINITY
      const bn = bv ?? Number.POSITIVE_INFINITY
      return dir === 'asc' ? an - bn : bn - an
    })
    return out
  }, [rows, bucket, moat, sector, quality, minF, q, sort, dir])
  const captured = useMemo(() => rows.filter((r) => r.quality).length, [rows])

  // a filter or sort change goes back to page 1
  const pg = usePager(filtered, 'valuation', `${bucket}|${moat}|${sector}|${quality}|${minF}|${q}|${sort}|${dir}`)
  const paged = pg.rows
  const cols = useAllColumns()

  const th = (key: SortKey, label: string, extra = '', mdOnly = false, phoneLabel?: string) => (
    <th
      className={`cursor-pointer select-none whitespace-nowrap px-2 py-1.5 font-semibold hover:text-ink ${extra} ${
        mdOnly ? 'hidden md:table-cell' : ''
      }`}
      onClick={() => {
        if (sort === key) setDir((d) => (d === 'asc' ? 'desc' : 'asc'))
        else {
          setSort(key)
          setDir(key === 'symbol' ? 'asc' : key === 'discount_pct' ? 'asc' : 'desc')
        }
      }}
    >
      {phoneLabel ? (
        <>
          <span className="md:hidden">{phoneLabel}</span>
          <span className="hidden md:inline">{label}</span>
        </>
      ) : (
        label
      )}
      {sort === key && <span className="ml-0.5 text-brand">{dir === 'asc' ? '↑' : '↓'}</span>}
    </th>
  )

  const selCls =
    'rounded-lg border border-hairline bg-page px-2 py-1.5 text-xs text-ink-2 focus:border-edge focus:outline-none'

  return (
    <div ref={pg.top} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search symbol or company…"
          className={`${selCls} w-52`}
        />
        <select value={bucket} onChange={(e) => setBucket(e.target.value)} className={selCls}>
          <option value="">All ratings</option>
          {BUCKET_ORDER.map((b) => (
            <option key={b} value={b}>
              {bucketLabel(b)}
            </option>
          ))}
        </select>
        <select value={moat} onChange={(e) => setMoat(e.target.value)} className={selCls}>
          <option value="">Any moat</option>
          <option value="WIDE">Wide moat</option>
          <option value="NARROW">Narrow moat</option>
          <option value="NO_MOAT">No moat</option>
        </select>
        <select value={sector} onChange={(e) => setSector(e.target.value)} className={selCls}>
          <option value="">All sectors</option>
          {sectors.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={quality}
          onChange={(e) => setQuality(e.target.value)}
          className={selCls}
          title={`ValueSource's QRANK ranks. High Quality: at least 3 of Predictability, Profitability, Growth and Financial Strength are High, none is Low, and the moat is narrow or wide. Only the ${captured} stocks opened on ValueSource have ranks.`}
        >
          <option value="">Any quality</option>
          <option value="hq">High Quality</option>
          <option value="hq_under">High Quality + Undervalued</option>
        </select>
        <select
          value={String(minF)}
          onChange={(e) => setMinF(Number(e.target.value))}
          className={selCls}
          title="Piotroski F-Score (0-9): nine pass/fail tests of profitability, debt and efficiency. 7+ is strong, 3 or less is weak. Captured stocks only."
        >
          <option value="0">Any F-Score</option>
          <option value="5">F-Score 5+</option>
          <option value="7">F-Score 7+</option>
        </select>
        <span className="ml-auto text-xs text-ink-muted">
          {filtered.length === rows.length
            ? `${rows.length} stocks`
            : `${filtered.length} of ${rows.length}`}
        </span>
      </div>
      {(quality || minF > 0) && (
        <p className="text-[11.5px] text-ink-muted">
          Quality filters read ValueSource&apos;s ranks, which exist only for the {captured} stocks opened on ValueSource
          (the capture extension). Open more there to widen the list.
        </p>
      )}

      {/* Five of nine columns hide on a phone; this brings them back. */}
      <div className="flex justify-end md:hidden">
        <ColumnsToggle all={cols.all} setAll={cols.setAll} />
      </div>
      <div className={`overflow-x-auto rounded-xl border border-hairline ${cols.cls}`}>
        <table className="w-full text-xs">
          <thead className="border-b border-hairline bg-page/60 text-left text-ink-muted">
            <tr>
              {/* Nine columns is a desktop table. On a phone it keeps the four
                  that answer "is this cheap?" — symbol, price, discount, rating
                  — and folds the sector under the symbol; fair value, moat, mkt
                  cap and 1Y return at `md`. */}
              {th('symbol', 'Symbol')}
              <th className="hidden px-2 py-1.5 font-semibold md:table-cell">Sector</th>
              {th('price', 'Price', 'text-right')}
              <th className="hidden px-2 py-1.5 text-right font-semibold md:table-cell">Fair Value</th>
              <th className="hidden px-2 py-1.5 text-right font-semibold md:table-cell" title="Fair value at the previous import, and how much it moved since">
                Last Fair Value
              </th>
              {th('discount_pct', 'Disc / Prem', 'text-right', false, 'Disc')}
              <th className="px-2 py-1.5 font-semibold">Rating</th>
              <th className="hidden px-2 py-1.5 font-semibold md:table-cell">Moat</th>
              <th className="hidden px-2 py-1.5 font-semibold md:table-cell" title="ValueSource's core QRANK ranks that are High (of 4), and the Piotroski F-Score">
                Quality
              </th>
              {th('market_cap', 'Mkt Cap', 'text-right', true)}
              {th('perf_1y', '1Y', 'text-right', true)}
            </tr>
          </thead>
          <tbody>
            {paged.map((v) => (
              <tr
                key={v.symbol}
                className="border-b border-hairline/60 hover:bg-page/50"
              >
                <td className="px-2 py-1.5">
                  <a href={stockHref(v.code, account)} className="flex items-center gap-1.5 font-semibold text-ink ticker-link">
                    <TickerLogo symbol={v.symbol} size={16} />
                    {v.symbol}
                    {v.source === 'single' && (
                      <span
                        title={asOfLine(v) ?? 'Single-stock lookup'}
                        className="rounded border border-brand/40 px-1 text-[9.5px] font-semibold uppercase tracking-wide text-brand"
                      >
                        Lookup
                      </span>
                    )}
                  </a>
                  {/* The sector column is gone below `md`, so it rides along here. */}
                  <span className="mt-0.5 block truncate text-[10px] text-ink-muted md:hidden">
                    {v.sector}
                  </span>
                </td>
                <td className="hidden max-w-[9rem] truncate px-2 py-1.5 text-ink-muted md:table-cell" title={v.company_name ?? ''}>
                  {v.sector}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-ink-2">
                  {v.price != null ? `$${v.price.toFixed(2)}` : '—'}
                </td>
                <td className="hidden px-2 py-1.5 text-right tabular-nums text-ink-2 md:table-cell">
                  {v.oracle_value != null ? `$${v.oracle_value.toFixed(2)}` : '—'}
                </td>
                <LastFairValueCell v={v} />
                <td className={`px-2 py-1.5 text-right font-semibold tabular-nums ${discountTextClass(v.discount_pct)}`}>
                  {fmtPct(v.discount_pct)}
                </td>
                <td className="px-2 py-1.5">
                  <span
                    className="inline-block whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-black/75 md:px-2"
                    style={{ backgroundColor: bucketColor(v.bucket) }}
                  >
                    {/* one word on phones (the colour carries the rest), the full label on desktop */}
                    <span className="md:hidden">{BUCKET_META[v.bucket ?? '']?.tiny ?? '—'}</span>
                    <span className="hidden md:inline">{BUCKET_META[v.bucket ?? '']?.short ?? '—'}</span>
                  </span>
                </td>
                <td className="hidden px-2 py-1.5 md:table-cell"><MoatBadge moat={v.moat} /></td>
                <td className="hidden px-2 py-1.5 md:table-cell"><QualityCell q={v.quality} /></td>
                <td className="hidden px-2 py-1.5 text-right tabular-nums text-ink-2 md:table-cell">
                  {fmtMarketCap(v.market_cap)}
                </td>
                <td className={`hidden px-2 py-1.5 text-right tabular-nums md:table-cell ${v.perf_1y != null && v.perf_1y < 0 ? 'text-down' : 'text-up'}`}>
                  {fmtPct(v.perf_1y)}
                </td>
              </tr>
            ))}
            {paged.length === 0 && (
              <tr>
                <td colSpan={11} className="px-3 py-8 text-center text-ink-muted">
                  No stocks match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pager p={pg} />
    </div>
  )
}

// ---- newly undervalued -----------------------------------------------------
/** The stocks that crossed into undervalued at the latest import: Step 6 of
 *  the QMI formula just came true. Your watchlist / position names first. */
function NewlyUndervalued({ x, account }: { x: ValuationCrossings; account: Account }) {
  const shortDate = (iso: string | null) => (iso ? iso.slice(5, 10).replace('-', '/') : '?')
  return (
    <section id="newly-undervalued" className="rounded-2xl border border-up/35 bg-up/[0.06] p-4">
      <h3 className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold uppercase tracking-wider text-up">
        Newly Undervalued
        <span className="rounded-full bg-up/15 px-2 py-px text-[11px] tabular-nums">{x.items.length}</span>
        <InfoTip content="Stocks that weren't undervalued at the previous import but are now (10%+ below fair value). A great price is only step 6: check the business (steps 1-5) and the chart before buying. ★ = on your watchlists or positions." />
      </h3>
      <p className="mb-3 text-xs text-ink-muted">
        Crossed below fair value between the imports of {shortDate(x.previous_import)} and {shortDate(x.latest_import)}.
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {x.items.map((c) => (
          <a
            key={c.code}
            href={stockHref(c.code, account)}
            className="ui-lift flex flex-col gap-1 rounded-xl border border-hairline bg-page/50 p-3 hover:border-edge"
          >
            <div className="flex items-center gap-2">
              <TickerLogo symbol={c.symbol} size={20} />
              <span className="text-sm font-bold text-ink">{c.symbol}</span>
              {c.tracked && (
                <span className="text-[11px] text-brand" title="On your watchlists or positions">
                  ★
                </span>
              )}
              <span
                className="ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold text-black/75"
                style={{ backgroundColor: bucketColor(c.bucket) }}
              >
                {fmtPct(c.discount_pct)}
              </span>
            </div>
            <span className="truncate text-xs text-ink-muted" title={c.name ?? ''}>
              {c.name ?? c.sector}
            </span>
            <div className="mt-1 flex items-baseline justify-between gap-2 text-xs">
              <span className="text-ink-muted">
                was <span className="tabular-nums text-ink-2">{fmtPct(c.prev_discount_pct)}</span>
              </span>
              <span className="text-ink-2">{moatLabel(c.moat)}</span>
            </div>
          </a>
        ))}
      </div>
    </section>
  )
}

// ---- section shell ---------------------------------------------------------
function Card({ title, tip, children, className = '' }: { title?: string; tip?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-hairline bg-surface p-4 ${className}`}>
      {title && (
        <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
          {title}
          {tip && <InfoTip content={tip} />}
        </h3>
      )}
      {children}
    </section>
  )
}

export function ValuationPage({ account, focusId, embedded = false }: { account: Account; focusId?: string; embedded?: boolean }) {
  useEffect(() => (focusId ? focusAnchor(focusId) : undefined), [focusId])
  const summary = usePolling<ValuationSummary>(getValuationSummary, REFRESH_MS, [])
  const list = usePolling<Valuation[]>(getValuations, REFRESH_MS, [])
  const crossings = usePolling<ValuationCrossings>(getValuationCrossings, REFRESH_MS, [])

  const s = summary.data
  const rows = list.data
  const age = ageLabel(s?.age_days ?? null)

  const marketRead = useMemo(() => {
    if (!s || !s.total) return null
    const c = (b: string) => s.buckets.find((x) => x.bucket === b)?.count ?? 0
    const cheap = c('highlyUndervalued') + c('undervalued')
    const rich = c('overvalued') + c('highlyOvervalued')
    return { cheap, rich, cheapPct: (cheap / s.total) * 100, richPct: (rich / s.total) * 100 }
  }, [s])

  const empty = s != null && s.total === 0

  return (
    <div className={`${embedded ? '' : 'page-enter '}space-y-4`}>
      <div className="flex flex-wrap items-center gap-3">
        {!embedded && <PageIcon name="valuation" />}
        <div>
          {!embedded && <h2 className="text-xl font-semibold">Fair Value</h2>}
          <p className={embedded ? 'text-[13px] text-ink-muted' : 'text-xs text-ink-muted'}>
            Where the S&P 500 trades vs. its estimated fair value.
          </p>
        </div>
        {s && (
          <span
            className={`ml-auto rounded-full border px-2.5 py-1 text-xs ${
              age.stale ? 'border-warn/40 text-warn' : 'border-hairline text-ink-muted'
            }`}
            title={s.imported_at ?? ''}
          >
            Updated {age.text}
            {age.stale && s.total > 0 ? ' · refresh due' : ''}
          </span>
        )}
      </div>

      {empty && (
        <Card>
          <p className="text-sm text-ink-2">
            No valuation data loaded yet. Save the fair-value export to{' '}
            <code className="rounded bg-page px-1 py-0.5 text-xs">data/valuation/valuesource_export.txt</code>{' '}
            and run <code className="rounded bg-page px-1 py-0.5 text-xs">python scripts/insight.py valuation</code>.
          </p>
        </Card>
      )}

      {(summary.error || list.error) && !empty && (
        <Card>
          <p className="text-sm text-down">Couldn't load valuations: {summary.error || list.error}</p>
        </Card>
      )}

      {s && !empty && (
        <>
          {/* Market read + bucket bar */}
          <Card
            title="Market Read"
            tip="How the S&P 500 sits versus its estimated fair value. Undervalued names trade below the model's estimate; overvalued above it."
          >
            {marketRead && (
              <p className="mb-3 text-sm text-ink-2">
                <span className="font-semibold text-up">{marketRead.cheap}</span> names
                ({marketRead.cheapPct.toFixed(0)}%) trade below fair value and{' '}
                <span className="font-semibold text-down">{marketRead.rich}</span>{' '}
                ({marketRead.richPct.toFixed(0)}%) above it, across {s.total} stocks.
              </p>
            )}
            <BucketBar summary={s} />
          </Card>

          {crossings.data && crossings.data.items.length > 0 && (
            <NewlyUndervalued x={crossings.data} account={account} />
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card
              title="Cheapest Sectors"
              tip="Average discount/premium to fair value per sector — the most undervalued sectors first."
            >
              <SectorRollup summary={s} />
            </Card>
            <Card
              title="Value Ideas · Cheap Wide-Moat Names"
              tip="The flagship screen: quality businesses (wide economic moat) trading well below their estimated fair value. Click through to the stock page."
            >
              {s.top_ideas.length === 0 ? (
                <p className="text-sm text-ink-muted">No wide-moat names are undervalued right now.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {s.top_ideas.map((v) => (
                    <IdeaCard key={v.symbol} v={v} account={account} />
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Treemap */}
          <Card
            title="Valuation Map"
            tip="Every S&P 500 stock, grouped by sector and sized by market cap. Colour = the fair-value rating, from green (undervalued) through slate (fair) to red (overvalued). Hover a tile for detail; click to open the stock."
          >
            {rows ? (
              <ValuationTreemap rows={rows} account={account} />
            ) : (
              <div className="h-[460px] animate-pulse rounded-xl bg-page/50" />
            )}
          </Card>

          {/* the captured stocks, side by side */}
          {rows && (
            <Card title="Quality Compare" tip="Every stock you've opened on ValueSource with the capture extension, side by side: ranks, Piotroski F, Altman Z, margins and ROIC against their own 5-year average, growth, forward P/E and PEG.">
              <QualityCompare rows={rows} account={account} />
            </Card>
          )}

          {/* Table */}
          <Card title="All Stocks">
            {rows ? (
              <ValuationTable rows={rows} account={account} />
            ) : (
              <div className="h-64 animate-pulse rounded-xl bg-page/50" />
            )}
          </Card>
        </>
      )}
    </div>
  )
}
