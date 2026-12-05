// The cross-reference chip: a compact fair-value read that rides alongside a
// ticker anywhere in the app (stock page, watchlist, source calls). One visual
// language with the Fair Value page — same diverging colours, same wording.
import { useRefreshTick } from '../../lib/refreshAll'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getValuation } from '../../api/client'
import type { Valuation } from '../../types'
import {
  bucketColor,
  bucketLabel,
  discountTextClass,
  fmtPct,
  moatLabel,
  asOfLine,
} from '../../lib/valuation'

/** The hover card, rendered in a PORTAL with fixed positioning. The chip often
 *  sits inside a scrolling, clipping table (watchlist) whose overflow box would
 *  cut off an in-flow absolute tooltip — and ui-lift's hover transform traps a
 *  z-index inside the row. A body-level fixed popover escapes both. */
function TipCard({ v, anchor }: { v: Valuation; anchor: DOMRect }) {
  const vh = window.innerHeight
  const openBelow = vh - anchor.bottom > 130 // enough room under the chip?
  const style: React.CSSProperties = {
    position: 'fixed',
    // Anchor the card's RIGHT edge to the chip's right edge so it grows leftward
    // (safe from the window's right edge), and clamp away from the left edge.
    right: Math.max(8, window.innerWidth - anchor.right),
    zIndex: 9999,
    maxWidth: '17rem',
  }
  if (openBelow) style.top = anchor.bottom + 6
  else style.bottom = vh - anchor.top + 6
  return createPortal(
    <div
      role="tooltip"
      style={style}
      className="tip-surface"
    >
      <div className="tip-title">{bucketLabel(v.bucket)}</div>
      <div>
        Price ${v.price?.toFixed(2)} vs fair ${v.oracle_value?.toFixed(2)}
      </div>
      <div>{moatLabel(v.moat)}</div>
      {asOfLine(v) && <div className="pt-0.5 text-[11px] text-ink-muted">{asOfLine(v)}</div>}
    </div>,
    document.body,
  )
}

/** Presentational chip for a known valuation. `size='sm'` for dense table rows. */
export function ValuationChip({
  v,
  size = 'md',
  link = true,
}: {
  v: Valuation
  size?: 'xs' | 'sm' | 'md'
  link?: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const show = () => ref.current && setAnchor(ref.current.getBoundingClientRect())
  const hide = () => setAnchor(null)
  // Re-measuring on scroll is more effort than a transient hover card is worth;
  // just dismiss it if the page scrolls while it's open.
  useEffect(() => {
    if (!anchor) return
    const off = () => setAnchor(null)
    window.addEventListener('scroll', off, true)
    return () => window.removeEventListener('scroll', off, true)
  }, [anchor])

  const pad =
    size === 'xs' ? 'px-1.5 py-px text-[10.5px]' : size === 'sm' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-xs'
  const body = (
    <span
      ref={ref}
      tabIndex={0}
      onPointerEnter={show}
      onPointerLeave={hide}
      onFocus={show}
      onBlur={hide}
      className={`inline-flex shrink-0 cursor-default items-center gap-1 whitespace-nowrap rounded-full border border-hairline bg-page/60 outline-none ${pad}`}
    >
      <span
        aria-hidden
        className={`${size === 'xs' ? 'h-1.5 w-1.5' : 'h-2 w-2'} shrink-0 rounded-full`}
        style={{ backgroundColor: bucketColor(v.bucket) }}
      />
      <span className={`font-semibold tabular-nums ${discountTextClass(v.discount_pct)}`}>
        {fmtPct(v.discount_pct)}
      </span>
      {v.moat === 'WIDE' && <span className="text-ink-muted">· moat</span>}
    </span>
  )
  const card = anchor && <TipCard v={v} anchor={anchor} />
  if (!link)
    return (
      <>
        {body}
        {card}
      </>
    )
  return (
    <a href="#/valuation" title="Open Fair Value" className="ui-lift inline-block">
      {body}
      {card}
    </a>
  )
}

/** Self-fetching variant: give it a code, it renders nothing until it knows the
 *  ticker is in the S&P 500 valuation set (so it never shows a broken/empty
 *  chip for a stock the model doesn't cover). */
export function StockValuationChip({ code, size }: { code: string; size?: 'sm' | 'md' }) {
  const [v, setV] = useState<Valuation | null>(null)
  const tick = useRefreshTick()
  useEffect(() => {
    let alive = true
    getValuation(code)
      .then((r) => alive && setV(r))
      .catch(() => alive && setV(null))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, tick])
  if (!v) return null
  return <ValuationChip v={v} size={size} />
}
