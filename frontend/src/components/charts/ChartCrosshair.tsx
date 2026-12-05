import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { usePlotArea, useXAxisDomain, useXAxisScale, useYAxisInverseScale } from 'recharts'

// A TradingView-style horizontal crosshair: a dashed line that follows the
// cursor's height with the price at that level tagged on the axis. It reads any
// price level under the pointer (not just a data point), which makes it easy to
// eyeball "what price is this".
//
// Two pieces so the (often heavy) chart is NOT re-rendered on every mouse move:
//   • crosshairCapture(geomRef) — a <Customized> placed inside the chart that
//     publishes the live y-scale + plot bounds into a ref (updates only when the
//     chart itself re-renders: zoom, resize, new data).
//   • <CrosshairOverlay> — a pointer-events-none DOM layer over the chart box
//     whose mouse state is LOCAL, so moving the cursor re-renders only the thin
//     overlay, never the chart. Listeners sit on the box so Recharts' own
//     tooltip / vertical cursor keep working underneath.

export type ChartGeom = {
  invert: (y: number) => number
  top: number
  bottom: number
  left: number
  right: number
  /** Centre x of bar `i`, straight from Recharts' own x scale. Do NOT compute
   *  this as `left + i/(n-1) * width`: with a Bar series (our candles) the x
   *  axis is a BAND scale, so bar 0 sits half a band in from the left edge and
   *  the last bar half a band before the right. The naive formula is exact in
   *  the middle and off by half a bar at each end — which is precisely where a
   *  trend line's handles tend to be. */
  xAt?: (i: number) => number
  /** Inverse of xAt: which bar is under this pixel. */
  xIdx?: (x: number) => number
} | null

/** Placed as a DIRECT child of a Recharts cartesian chart. In Recharts 3 the
 *  chart internals are read via hooks (Recharts 2's `<Customized>` no longer
 *  injects the axis maps / offset), so `Capture` calls them from inside the
 *  chart context and publishes the geometry into the ref. */
export const crosshairCapture = (geomRef: RefObject<ChartGeom>) => <Capture geomRef={geomRef} />

function Capture({ geomRef }: { geomRef: RefObject<ChartGeom> }) {
  const plot = usePlotArea()
  const yInvert = useYAxisInverseScale()
  const xScale = useXAxisScale()
  const xDomain = useXAxisDomain()
  useEffect(() => {
    if (!plot || !yInvert) return
    // Bar-index ↔ pixel from the REAL x scale, so band padding / the half-band
    // offset stay Recharts' problem: `position: 'middle'` centres in the band
    // (a no-op for a point/line scale). Both are affine in the category index,
    // so two probes give an exact inverse.
    let xAt: ((i: number) => number) | undefined
    let xIdx: ((x: number) => number) | undefined
    if (xScale && Array.isArray(xDomain) && xDomain.length > 1) {
      const n = xDomain.length
      const at = (i: number) => {
        const v = xDomain[Math.max(0, Math.min(n - 1, Math.round(i)))]
        const px = xScale(v, { position: 'middle' })
        return typeof px === 'number' ? px : NaN
      }
      const x0 = at(0)
      const step = (at(n - 1) - x0) / (n - 1)
      if (Number.isFinite(x0) && Number.isFinite(step) && step !== 0) {
        xAt = at
        xIdx = (x: number) => Math.max(0, Math.min(n - 1, Math.round((x - x0) / step)))
      }
    }
    geomRef.current = {
      invert: (y: number) => Number(yInvert(y)),
      top: plot.y,
      bottom: plot.y + plot.height,
      left: plot.x,
      right: plot.x + plot.width,
      xAt,
      xIdx,
    }
  }, [plot, yInvert, xScale, xDomain, geomRef])
  return null
}

/** Convenience wrapper for charts that render a bare <ResponsiveContainer> (no
 *  ref'd box of their own). Owns the ref + geom and renders the overlay; the
 *  child render-prop drops `crosshairCapture(geomRef)` inside the chart. */
export function CrosshairBox({
  fmt,
  axisSide = 'left',
  children,
}: {
  fmt: (v: number) => string
  axisSide?: 'left' | 'right'
  children: (geomRef: RefObject<ChartGeom>) => ReactNode
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const geomRef = useRef<ChartGeom>(null)
  return (
    <div ref={boxRef} className="relative h-full w-full">
      {children(geomRef)}
      <CrosshairOverlay boxRef={boxRef} geomRef={geomRef} fmt={fmt} axisSide={axisSide} />
    </div>
  )
}

export function CrosshairOverlay({
  boxRef,
  geomRef,
  fmt,
  axisSide = 'left',
  rightFmt,
}: {
  boxRef: RefObject<HTMLElement | null>
  geomRef: RefObject<ChartGeom>
  fmt: (v: number) => string
  axisSide?: 'left' | 'right'
  /** Optional SECOND tag pinned to the right axis, fed the same price the left
   *  tag shows — used to read the right-hand % scale at the cursor's height. */
  rightFmt?: (price: number) => string
}) {
  const [st, setSt] = useState<{ y: number; price: number } | null>(null)
  // The tags' rendered widths, so they can be kept inside the box. A compact
  // chart sizes its axis to the TICK labels ("440"), and the crosshair tag
  // carries two decimals ("435.05") — wider than the axis, so hanging it off
  // the plot's left edge pushed its first digits out of the box and the
  // overlay's overflow-hidden cut them off.
  const leftTag = useRef<HTMLDivElement>(null)
  const rightTag = useRef<HTMLDivElement>(null)
  const [tagW, setTagW] = useState({ left: 0, right: 0 })
  useLayoutEffect(() => {
    // Only while the tags are on screen; between hovers keep the last widths,
    // so the next hover's first frame is already in the right place.
    if (!leftTag.current) return
    const l = leftTag.current.offsetWidth
    const r = rightTag.current?.offsetWidth ?? 0
    setTagW((w) => (w.left === l && w.right === r ? w : { left: l, right: r }))
  }, [st])

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const move = (e: MouseEvent) => {
      const g = geomRef.current
      if (!g) return setSt(null)
      const y = e.clientY - el.getBoundingClientRect().top
      if (y < g.top || y > g.bottom) return setSt(null)
      setSt({ y, price: g.invert(y) })
    }
    const leave = () => setSt(null)
    el.addEventListener('mousemove', move)
    el.addEventListener('mouseleave', leave)
    return () => {
      el.removeEventListener('mousemove', move)
      el.removeEventListener('mouseleave', leave)
    }
  }, [boxRef, geomRef])

  if (!st) return null
  const g = geomRef.current
  if (!g) return null
  const boxW = boxRef.current?.clientWidth ?? g.right
  // Hang each tag off its axis edge, but never past the box: when the axis is
  // narrower than the tag, the tag slides over the plot instead (it has its
  // own background, so it stays readable over the candles).
  const leftX = Math.max(0, g.left - tagW.left)
  const rightX = Math.min(g.right, boxW - tagW.right)
  const tagStyle =
    axisSide === 'right'
      ? { top: st.y, left: Math.min(g.right, boxW - tagW.left), transform: 'translateY(-50%)' }
      : { top: st.y, left: leftX, transform: 'translateY(-50%)' }

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      <div
        className="absolute border-t border-dashed border-ink-muted/70"
        style={{ top: st.y, left: g.left, width: g.right - g.left }}
      />
      <div
        ref={leftTag}
        className="absolute whitespace-nowrap rounded-sm bg-edge px-1 text-[10px] font-bold tabular-nums text-ink shadow"
        style={tagStyle}
      >
        {fmt(st.price)}
      </div>
      {/* Second tag on the right axis (e.g. the % scale), same cursor height. */}
      {rightFmt && (
        <div
          ref={rightTag}
          className="absolute whitespace-nowrap rounded-sm bg-edge px-1 text-[10px] font-bold tabular-nums text-ink shadow"
          style={{ top: st.y, left: rightX, transform: 'translateY(-50%)' }}
        >
          {rightFmt(st.price)}
        </div>
      )}
    </div>
  )
}
