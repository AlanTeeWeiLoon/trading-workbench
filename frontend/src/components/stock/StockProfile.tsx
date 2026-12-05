import { useEffect, useRef, useState, type ReactNode } from 'react'
import { money } from '../../lib/format'
import type { StockInfo } from '../../types'
import { ExtendedHoursBadge } from '../ui/ExtendedHours'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { StockFairValue } from '../valuation/StockFairValue'
import { ThemeChips } from './ThemeInsight'
import { ProfileMetricCells } from './ProfileMetrics'
import { SavedStamp } from '../ui/SavedStamp'

/** Compact large-number format for market cap / volume ($5.1T, 124.4M). */
const big = (v: number | null | undefined) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  if (a >= 1e12) return `${(v / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(Math.round(v))
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
      <p className="mt-0.5 text-sm font-semibold tabular-nums">{value}</p>
    </div>
  )
}

const MOAT_STYLE: Record<string, { label: string; cls: string; dot: string }> = {
  WIDE: { label: 'Wide moat', cls: 'text-up', dot: '#0ca30c' },
  NARROW: { label: 'Narrow moat', cls: 'text-warn', dot: '#fab219' },
  NONE: { label: 'No moat', cls: 'text-ink-muted', dot: '#898781' },
}

/** Heuristic economic-moat chip (from ROE) — clearly flagged as an estimate. */
function MoatChip({ moat, roe }: { moat: string | null; roe: number | null }) {
  const s = moat ? MOAT_STYLE[moat] : null
  const tip =
    'Rough estimate from return on equity (net profit ÷ shareholder equity)' +
    (roe != null ? ` — ROE ≈ ${roe.toFixed(0)}%` : '') +
    '. A proxy for durable competitive advantage, not an official Morningstar rating.'
  if (!s) return <span className="text-sm text-ink-muted">—</span>
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border border-hairline bg-page/40 px-2.5 py-1 text-xs font-semibold ${s.cls}`}
      title={tip}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: s.dot }} />
      {s.label}
    </span>
  )
}

/** Where the last price sits within the 52-week range (0 = low, 1 = high). */
function RangeBar({ low, high, last }: { low: number; high: number; last: number }) {
  const pos = high > low ? Math.min(1, Math.max(0, (last - low) / (high - low))) : 0.5
  return (
    <div className="mt-1">
      <div className="relative h-1.5 rounded-full bg-edge">
        <div
          className="absolute -top-1 h-3.5 w-1 rounded-full bg-ink"
          style={{ left: `calc(${(pos * 100).toFixed(1)}% - 2px)` }}
        />
      </div>
      <div className="mt-1 flex justify-between text-[11px] tabular-nums text-ink-muted">
        <span>{money(low)}</span>
        <span>{money(high)}</span>
      </div>
    </div>
  )
}

/** A labelled range bar (52-week, day): label + optional note on one line,
 *  the bar with the last price marked, low / high under its ends. */
function RangeBlock({
  label,
  extra,
  low,
  high,
  last,
  className = '',
}: {
  label: string
  extra?: string
  low: number | null
  high: number | null
  last: number | null
  className?: string
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <p className="flex items-baseline justify-between gap-2 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
        {label}
        {extra && <span className="normal-case tracking-normal">{extra}</span>}
      </p>
      {low != null && high != null && last != null ? <RangeBar low={low} high={high} last={last} /> : <p className="mt-0.5 text-sm">—</p>}
    </div>
  )
}

/** Stock profile: live price + day move, moomoo industry/concept tags and the
 *  key fundamental metrics. Foundation for the fuller stock-page redesign. */
export function StockProfile({
  info,
  loading,
  code,
  footer,
  onFooterShown,
}: {
  info: StockInfo | null
  loading: boolean
  /** Ticker (US.XXXX) — drives the ValueSource fair-value block. */
  code?: string
  /** Shown at the bottom of the card ONLY when the card is stretched taller
   *  than its content (the Company Scorecard beside it is taller) and it fits
   *  in that spare room; it never makes the card taller. */
  footer?: ReactNode
  onFooterShown?: (shown: boolean) => void
}) {
  const cardRef = useRef<HTMLElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(false)
  useEffect(() => {
    const card = cardRef.current
    const content = contentRef.current
    const foot = footerRef.current
    if (!footer || !card || !content || !foot) return setFits(false)
    const check = () => {
      const pad = parseFloat(getComputedStyle(card).paddingTop) + parseFloat(getComputedStyle(card).paddingBottom)
      const spare = card.clientHeight - pad - content.offsetHeight
      setFits(spare >= foot.offsetHeight + 16)
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(card)
    ro.observe(content)
    ro.observe(foot)
    return () => ro.disconnect()
  }, [footer, loading, info])
  useEffect(() => onFooterShown?.(fits), [fits, onFooterShown])
  if (loading) return <SkeletonBar className="h-full min-h-40 w-full" />
  if (!info) return null
  const q = info.quote
  const upDay = (q.change_pct ?? 0) >= 0
  // A fund or index: no sector, moat, fair value, P/E or EPS to show, so
  // those give way to the fund's own numbers (AUM, NAV, premium to NAV).
  const isFund = q.kind === 'etf' || q.kind === 'index'

  return (
    // @container/profile: the metric grid below reflows on THIS panel's width, so
    // it drops from 7 → 4 → 2 columns when the panel is narrow (e.g. the Quick-view
    // drawer) instead of keeping 7 columns whose values collide.
    <section ref={cardRef} className="@container/profile relative h-full rounded-xl border border-hairline bg-surface p-5">
      <div ref={contentRef}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-2">
            {q.last_price != null && (
              <span className="text-2xl font-semibold tabular-nums">{money(q.last_price)}</span>
            )}
            {q.change_pct != null && (
              <span className={`text-sm font-semibold tabular-nums ${upDay ? 'text-up' : 'text-down'}`}>
                {q.change_pct > 0 ? '+' : ''}
                {q.change_pct.toFixed(2)}%
                {q.prev_close != null && q.last_price != null && (
                  <span className="ml-1 font-normal">
                    ({q.last_price - q.prev_close > 0 ? '+' : ''}
                    {money(q.last_price - q.prev_close)})
                  </span>
                )}
              </span>
            )}
            <ExtendedHoursBadge quote={q} size="md" />
            {code && <SavedStamp match={(p) => p.startsWith('/stock_info') && p.includes(encodeURIComponent(code))} />}
          </div>
          {isFund ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#3987e5]/40 bg-[#3987e5]/[0.06] px-2.5 py-1 text-xs font-semibold text-ink">
                <span className="h-1.5 w-1.5 rounded-full bg-[#3987e5]" />
                {q.kind === 'index' ? 'Index' : 'ETF'}
              </span>
              {q.etf_asset_class && (
                <span className="rounded-md border border-hairline bg-page/40 px-2 py-1 text-[12px] text-ink-2">
                  {q.etf_asset_class}
                </span>
              )}
              <span className="text-xs text-ink-muted">
                A fund — no earnings, analysts or moat; those panels are hidden.
              </span>
            </div>
          ) : (
          <div className="mt-3 flex flex-wrap items-start gap-x-8 gap-y-3">
            <div>
              <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                Sector / Industry
              </p>
              {info.industry ? (
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold text-ink"
                  style={{ borderColor: 'rgba(57,135,229,0.4)', backgroundColor: 'rgba(57,135,229,0.06)' }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: '#3987e5' }} />
                  {info.industry}
                </span>
              ) : (
                <span className="text-xs text-ink-muted">
                  {info.quote.kind === 'stock' ? '— not classified' : '— not classified (ETFs have no sector)'}
                </span>
              )}
            </div>
            <div>
              <p className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                Moat (est.)
                <InfoTip content="A rough competitive-moat estimate inferred from the stock's return on equity (wide / narrow / none) — a heuristic, not an official rating." />
              </p>
              <MoatChip moat={q.moat} roe={q.roe} />
            </div>
            {(info.themes?.length ?? 0) > 0 && (
              <div className="w-full min-w-0">
                <p className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                  Themes &amp; Concepts
                  <InfoTip content="The stories this stock trades on, as moomoo groups them — most specific first. Click one for why the stock is in it (the Themes & Concepts panel under Fundamentals)." />
                </p>
                <ThemeChips themes={info.themes} />
              </div>
            )}
          </div>
          )}
        </div>
        {/* ValueSource fair-value block — beside the header on a wide Overview,
            below it when the panel is narrow (e.g. the Quick-view drawer).
            In the flow, NOT absolutely pinned: pinned, it overlapped the metric
            row as soon as it grew (the history trend made it taller). Renders
            only when the ticker is covered. */}
        {code && !isFund && (
          <div className="w-full @2xl/profile:w-auto @2xl/profile:shrink-0">
            <StockFairValue code={code} livePrice={info.quote.last_price} />
          </div>
        )}
      </div>

      {/* Key numbers and both ranges on ONE grid inside a quiet inset, so every
          label lines up: the 52-week range sits under the first columns and
          the day range under the rest (7 / 4 / 2 columns as the panel narrows;
          6 / 3 / 2 for a fund). */}
      <div
        className={`mt-4 grid grid-cols-2 gap-x-6 gap-y-3.5 rounded-lg border border-hairline bg-page/30 p-3.5 ${
          isFund || code ? '@sm/profile:grid-cols-3 @2xl/profile:grid-cols-6' : '@sm/profile:grid-cols-4 @2xl/profile:grid-cols-7'
        }`}
      >
        {isFund ? (
          <>
          <Metric label="AUM" value={q.etf_aum != null ? `$${big(q.etf_aum)}` : '—'} />
          <Metric label="NAV" value={q.etf_nav != null ? money(q.etf_nav) : '—'} />
          <div>
            <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
              Premium / Discount
              <InfoTip content="Market price vs the fund's net asset value (what its holdings are worth). Liquid ETFs normally trade within about 0.1% of NAV; a gap that persists above 0.5% is worth noticing. Careful on a big-move day: moomoo's NAV is usually the PREVIOUS close's, so a large figure here often just reflects today's move, not a real premium." />
            </p>
            <p
              className={`mt-0.5 text-sm font-semibold tabular-nums ${
                q.etf_premium_pct == null
                  ? ''
                  : Math.abs(q.etf_premium_pct) < 0.5
                    ? 'text-ink'
                    : 'text-warn'
              }`}
            >
              {q.etf_premium_pct == null
                ? '—'
                : `${q.etf_premium_pct > 0 ? '+' : ''}${q.etf_premium_pct.toFixed(2)}%`}
            </p>
          </div>
          <Metric
            label="Dist. Yield"
            value={q.etf_dividend_yield != null ? `${q.etf_dividend_yield.toFixed(2)}%` : '—'}
          />
          <Metric label="Volume" value={big(q.volume)} />
          <Metric label="$ Traded Today" value={q.turnover != null ? `$${big(q.turnover)}` : '—'} />
          </>
        ) : code ? (
          <ProfileMetricCells q={q} code={code} />
        ) : (
          <>
        <Metric label="Market Cap" value={q.market_val != null ? `$${big(q.market_val)}` : '—'} />
        <Metric label="P/E (TTM)" value={q.pe_ttm != null ? q.pe_ttm.toFixed(1) : '—'} />
        <Metric label="P/B" value={q.pb != null ? q.pb.toFixed(2) : '—'} />
        <Metric label="ROE" value={q.roe != null ? `${q.roe.toFixed(1)}%` : '—'} />
        <Metric label="EPS (TTM)" value={q.eps != null ? money(q.eps) : '—'} />
        <Metric
          label="Div Yield"
          value={q.dividend_yield ? `${q.dividend_yield.toFixed(2)}%` : '—'}
        />
        <Metric label="Volume" value={big(q.volume)} />
          </>
        )}
        <div className="col-span-full h-px bg-hairline" />
        <RangeBlock
          label="52-Week Range"
          low={q.week52_low}
          high={q.week52_high}
          last={q.last_price}
          className={isFund || code ? 'col-span-2 @sm/profile:col-span-3 @2xl/profile:col-span-3' : 'col-span-2 @sm/profile:col-span-2 @2xl/profile:col-span-4'}
        />
        <RangeBlock
          label="Day Range"
          extra={q.amplitude != null ? `${q.amplitude.toFixed(2)}% amplitude` : undefined}
          low={q.low}
          high={q.high}
          last={q.last_price}
          className={isFund || code ? 'col-span-2 @sm/profile:col-span-3 @2xl/profile:col-span-3' : 'col-span-2 @sm/profile:col-span-2 @2xl/profile:col-span-3'}
        />
      </div>
      </div>
      {/* pinned to the bottom, out of the flow, so it can't stretch the card */}
      {footer && (
        <div
          ref={footerRef}
          className={`absolute inset-x-5 bottom-5 border-t border-hairline pt-3 ${fits ? '' : 'invisible'}`}
          aria-hidden={!fits}
          inert={!fits}
        >
          {footer}
        </div>
      )}
    </section>
  )
}
