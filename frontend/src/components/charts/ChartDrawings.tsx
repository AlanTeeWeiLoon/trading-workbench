/** Chart drawings — the levels the user marks up themselves.
 *
 *  Phase 1: a horizontal price line (saved, colourable, labelable, movable,
 *  removable) and a date-and-price range box for measuring a move.
 *
 *  Two rules shape the whole design, both borrowed from how the established
 *  platforms do it (TradingView, ChartIQ):
 *
 *  1. A drawing is anchored to DATA — a price, and for the range box a bar
 *     date — never to a pixel or a bar index. A pixel is wrong the moment you
 *     zoom; a bar index shifts the moment new bars arrive. That is also why a
 *     saved line needs no timeframe: a level at 180 is the same level on the
 *     daily and the 5-minute, so one row draws on every chart of that ticker.
 *
 *  2. Anything that must stay put while the chart moves is drawn by RECHARTS
 *     (ReferenceLine / ReferenceArea), which owns the data→pixel mapping and
 *     therefore can't drift. The overlay in this file is used only for things
 *     that live for the duration of a gesture — the placement ghost and the
 *     in-progress measure box — where the geometry is frozen anyway because
 *     you can't zoom mid-drag. That split is what keeps drawings exact without
 *     re-implementing the scales.
 */
import { useDismiss } from '../../hooks/useDismiss'
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { ChartGeom } from './ChartCrosshair'
import type { ChartDrawing } from '../../types'

export type DrawTool = 'none' | 'hline' | 'trend' | 'measure' | 'position'

/** How a line is stroked. SVG dash patterns, kept here so the toolbar preview,
 *  the placement ghost and the saved line can't drift apart. */
export const LINE_STYLES = [
  { key: 'solid', label: 'Solid', dash: undefined as string | undefined },
  { key: 'dashed', label: 'Dashed', dash: '6 4' },
  { key: 'dotted', label: 'Dotted', dash: '1 4' },
] as const
/** What an unrecognised style falls back to (and what the DB column defaults
 *  to), so the fallback lives in one place. */
const DEFAULT_STYLE = LINE_STYLES[1] // dashed

export const dashOf = (style: string | null | undefined): string | undefined => {
  // Deliberately NOT `?.dash ?? DEFAULT`: a SOLID line's dash is `undefined` on
  // purpose, and `??` can't tell "no such style" from "found, and it has no
  // dash pattern" — which silently rendered every solid line dashed.
  const hit = LINE_STYLES.find((s) => s.key === style)
  return (hit ?? DEFAULT_STYLE).dash
}

type Geom = NonNullable<ChartGeom>

/** The palette offered for a line. Chart tokens, not arbitrary hexes, so a
 *  drawing sits in the same visual language as the series around it. */
export const DRAW_COLORS: { hex: string; name: string }[] = [
  { hex: '#fab219', name: 'Amber' },
  { hex: '#3987e5', name: 'Blue' },
  { hex: '#0ca30c', name: 'Green' },
  { hex: '#d03b3b', name: 'Red' },
  { hex: '#1fb3a6', name: 'Teal' }, // not purple: violet is the fair-value line
  { hex: '#898781', name: 'Grey' },
]

/** Blue reads as support, red as resistance: picking either colour names the
 *  line for you. Only an empty or still-automatic label is replaced, so a name
 *  you typed yourself is never overwritten. */
const AUTO_LABELS: Record<string, string> = { '#3987e5': 'Support', '#d03b3b': 'Resistance' }
export function autoLabel(color: string, current: string | null | undefined): string | null | undefined {
  const cur = (current ?? '').trim()
  if (cur && !Object.values(AUTO_LABELS).includes(cur)) return current
  return AUTO_LABELS[color] ?? (cur ? null : current)
}

// ---- geometry ---------------------------------------------------------------
// The crosshair already publishes the live y-scale and the plot rect into a ref
// (see ChartCrosshair). It hands us price←y; these derive the rest.

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

// Bar index ↔ pixel. Recharts' own scale is used whenever it published one
// (see ChartGeom.xAt): with candles the x axis is a BAND scale, so bar 0 sits
// half a band in from the plot's left edge — the even-spread fallback below is
// exact in the middle of the window and half a bar out at either end, which is
// where a trend line's handles usually sit. The fallback only runs for a chart
// whose scale we couldn't read.

/** Nearest bar under an x pixel. */
export function idxOfX(g: Geom, x: number, n: number): number {
  if (n <= 1) return 0
  if (g.xIdx) return clamp(g.xIdx(x), 0, n - 1)
  const frac = (x - g.left) / Math.max(1, g.right - g.left)
  return clamp(Math.round(frac * (n - 1)), 0, n - 1)
}

/** Centre x of bar `idx`. */
export function xOfIdx(g: Geom, idx: number, n: number): number {
  if (n <= 1) return g.xAt ? g.xAt(0) : g.left
  if (g.xAt) return g.xAt(clamp(idx, 0, n - 1))
  return g.left + (idx / (n - 1)) * (g.right - g.left)
}

// ---- magnet -----------------------------------------------------------------
// Snap a placed point to the nearest open / high / low / close, so a trend line
// actually touches the wicks it is meant to connect instead of landing a pixel
// off. TradingView calls this Magnet mode and ships two strengths: STRONG snaps
// from any distance, WEAK only when you are already near a price point. This is
// the weak one, which is what keeps free placement possible — drop a point in
// open space and it stays exactly where you put it.

/** Pixel radius inside which a point is pulled onto an OHLC value. Big enough
 *  that aiming at a wick is forgiving, small enough that mid-air placement
 *  still feels free. */
export const SNAP_PX = 12

export type SnapRow = { date: string; o?: number; h?: number; l?: number; close?: number }
export type SnapField = 'O' | 'H' | 'L' | 'C'
export type Snapped = { x: number; y: number; idx: number; price: number; field: SnapField }

export function snapPoint(
  g: Geom,
  rows: SnapRow[],
  x: number,
  y: number,
): Snapped | null {
  if (rows.length === 0) return null
  const pTop = g.invert(g.top)
  const pBot = g.invert(g.bottom)
  if (!Number.isFinite(pTop) || !Number.isFinite(pBot) || pTop === pBot) return null
  const yOf = (p: number) => g.top + ((pTop - p) / (pTop - pBot)) * (g.bottom - g.top)
  const hovered = idxOfX(g, x, rows.length)
  // Only bars whose candles could reach the cursor: at a wide zoom that is the
  // hovered bar alone, at a tight one a couple either side.
  const barW = (g.right - g.left) / Math.max(1, rows.length - 1)
  const reach = Math.min(3, Math.max(1, Math.ceil(SNAP_PX / Math.max(barW, 1))))
  let best: Snapped | null = null
  let bestD = Infinity
  for (let i = Math.max(0, hovered - reach); i <= Math.min(rows.length - 1, hovered + reach); i++) {
    const bx = xOfIdx(g, i, rows.length)
    const r = rows[i]
    const fields: [SnapField, number | undefined][] = [
      ['O', r.o],
      ['H', r.h],
      ['L', r.l],
      ['C', r.close],
    ]
    for (const [field, price] of fields) {
      if (typeof price !== 'number' || !Number.isFinite(price)) continue
      const d = Math.hypot(bx - x, yOf(price) - y)
      if (d < bestD) {
        bestD = d
        best = { x: bx, y: yOf(price), idx: i, price, field }
      }
    }
  }
  return bestD <= SNAP_PX ? best : null
}

// ---- the measurement --------------------------------------------------------

/** A finished measurement, held in DATA coordinates so Recharts can redraw it
 *  correctly after a zoom rather than it sliding out of place. */
export type Measure = {
  date1: string
  date2: string
  price1: number
  price2: number
  bars: number
}

export function measureStats(m: Measure) {
  const move = m.price2 - m.price1
  const pct = m.price1 ? (move / m.price1) * 100 : 0
  const d1 = new Date(m.date1.slice(0, 10))
  const d2 = new Date(m.date2.slice(0, 10))
  const days = Math.abs(Math.round((d2.getTime() - d1.getTime()) / 86400000))
  return { move, pct, days, bars: Math.abs(m.bars) }
}

// ---- the interaction layer --------------------------------------------------

type Pending = { x: number; y: number; idx: number; price: number; snap: SnapField | null }

/** Sits over the price pane and is pointer-transparent unless a tool is armed,
 *  so the chart's own hover, tooltip, zoom and pan are untouched in the normal
 *  cursor mode. */
export function DrawingLayer({
  boxRef,
  geomRef,
  height,
  rows,
  tool,
  color,
  style,
  magnet,
  priceFmt,
  onPlace,
  onTrend,
  onMeasure,
  onPosition,
  onCancel,
}: {
  boxRef: RefObject<HTMLElement | null>
  geomRef: RefObject<ChartGeom>
  height: number
  rows: SnapRow[]
  tool: DrawTool
  color: string
  style: string
  /** Weak magnet: pull a placed point onto the nearest OHLC when it's close. */
  magnet: boolean
  priceFmt: (v: number) => string
  onPlace: (price: number) => void
  onTrend: (t: { date1: string; date2: string; price1: number; price2: number }) => void
  onMeasure: (m: Measure) => void
  /** Position tool: dragged from the ENTRY price to the STOP price. */
  onPosition?: (p: { date: string; entry: number; stop: number }) => void
  onCancel: () => void
}) {
  // Cursor position while a tool is armed, and the anchor of an in-progress
  // measure drag. Both are local, so moving the pointer re-renders this thin
  // layer and never the chart.
  const [cur, setCur] = useState<Pending | null>(null)
  // The measure box is a drag (press, move, release). The trend line is two
  // separate CLICKS — easier to place precisely, and it lets you see the line
  // before you commit the second end.
  const anchorRef = useRef<Pending | null>(null)
  const [anchor, setAnchor] = useState<Pending | null>(null)
  const [start, setStart] = useState<Pending | null>(null)

  const read = (e: { clientX: number; clientY: number }): Pending | null => {
    const g = geomRef.current
    const el = boxRef.current
    if (!g || !el) return null
    const r = el.getBoundingClientRect()
    const x = clamp(e.clientX - r.left, g.left, g.right)
    const y = clamp(e.clientY - r.top, g.top, g.bottom)
    if (magnet) {
      const hit = snapPoint(g, rows, x, y)
      if (hit) return { ...hit, snap: hit.field }
    }
    const idx = idxOfX(g, x, rows.length)
    return { x, y, idx, price: g.invert(y), snap: null }
  }
  // Kept in a ref so the window listeners below always call the current one
  // without re-subscribing on every pointer move.
  const readRef = useRef(read)
  readRef.current = read

  useEffect(() => {
    if (tool !== 'trend') setStart(null)
    if (tool === 'none') {
      setCur(null)
      setAnchor(null)
      anchorRef.current = null
    }
  }, [tool])

  // Esc gets you out of a tool mid-gesture — the universal chart convention.
  useEffect(() => {
    if (tool === 'none') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // First Escape drops a half-placed trend line, so you can restart it
      // without losing the tool; a second one leaves the tool.
      if (start) return setStart(null)
      setAnchor(null)
      anchorRef.current = null
      onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tool, onCancel, start])

  // The two-point drag (trend line, measure) is finished on the WINDOW, not on
  // the overlay: releasing the button outside the chart — easy to do when
  // dragging to the very top of a move — must still complete it rather than
  // leaving the tool armed with a stuck anchor.
  useEffect(() => {
    if ((tool !== 'measure' && tool !== 'position') || !anchor) return
    const onMove = (e: MouseEvent) => setCur(readRef.current(e))
    const onUp = (e: MouseEvent) => {
      const a = anchorRef.current
      const b = readRef.current(e)
      anchorRef.current = null
      setAnchor(null)
      if (!a || !b) return
      // A click without a drag isn't a measurement — ignore it rather than
      // emitting a zero-width box.
      if (Math.abs(b.x - a.x) < 4 && Math.abs(b.y - a.y) < 4) return
      if (tool === 'position') {
        // Where you pressed is the entry (its bar + price); where you let go
        // is the stop. Only the price of the release point matters.
        if (Math.abs(b.price - a.price) > 1e-9) onPosition?.({ date: rows[a.idx]?.date ?? '', entry: a.price, stop: b.price })
        return
      }
      const first = a.idx <= b.idx ? a : b
      const last = a.idx <= b.idx ? b : a
      onMeasure({
        date1: rows[first.idx]?.date ?? '',
        date2: rows[last.idx]?.date ?? '',
        price1: a.price,
        price2: b.price,
        bars: last.idx - first.idx,
      })
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, anchor, rows])

  if (tool === 'none') return null

  const onMove = (e: React.MouseEvent) => setCur(read(e))

  const onDown = (e: React.MouseEvent) => {
    // Swallow it: the chart's pan handler sits on the box above us, and a
    // drag meant for a measurement must not scroll the window as well.
    e.stopPropagation()
    e.preventDefault()
    const p = read(e)
    if (!p) return
    if (tool === 'hline') {
      onPlace(p.price)
      return
    }
    if (tool === 'trend') {
      // Click one: drop the first end. Click two: the line exists.
      if (!start) return setStart(p)
      if (p.idx === start.idx) return // same bar — that's a vertical, not a trend
      const first = start.idx <= p.idx ? start : p
      const last = start.idx <= p.idx ? p : start
      setStart(null)
      onTrend({
        date1: rows[first.idx]?.date ?? '',
        date2: rows[last.idx]?.date ?? '',
        price1: first.price,
        price2: last.price,
      })
      return
    }
    anchorRef.current = p
    setAnchor(p)
  }

  const g = geomRef.current
  const live = anchor && cur ? { a: anchor, b: cur } : null

  return (
    <div
      onMouseMove={onMove}
      onMouseDown={onDown}
      onMouseLeave={() => !anchor && setCur(null)}
      className="absolute inset-0 z-20 cursor-crosshair select-none"
      style={{ height }}
    >
      <svg className="pointer-events-none absolute inset-0 h-full w-full">
        {/* Placement ghost: the line you are about to commit, at the price
            under the cursor. */}
        {tool === 'hline' && cur && g && (
          <line
            x1={g.left}
            x2={g.right}
            y1={cur.y}
            y2={cur.y}
            stroke={color}
            strokeWidth={2}
            strokeDasharray={dashOf(style)}
            opacity={0.9}
          />
        )}
        {/* Trend line: after the FIRST click the line rubber-bands to the
            cursor in the colour and style it will be saved with, so you judge
            the slope before committing the second end. */}
        {tool === 'trend' && start && cur && (
          <line
            x1={start.x}
            y1={start.y}
            x2={cur.x}
            y2={cur.y}
            stroke={color}
            strokeWidth={2}
            strokeDasharray={dashOf(style)}
            opacity={0.9}
          />
        )}
        {tool === 'trend' && start && (
          <circle cx={start.x} cy={start.y} r={4} fill={color} stroke="#1a1a19" strokeWidth={1.5} />
        )}
        {tool === 'trend' && cur && (
          <circle cx={cur.x} cy={cur.y} r={3.5} fill={color} opacity={0.9} />
        )}
        {/* Snapped: ring the exact OHLC point and name it, so you can see the
            point was taken from the candle rather than from your pixel. */}
        {cur?.snap && (
          <>
            <circle
              cx={cur.x}
              cy={cur.y}
              r={7}
              fill="none"
              stroke={color}
              strokeWidth={1.5}
              opacity={0.9}
            />
            <rect
              x={cur.x + 10}
              y={cur.y - 8}
              width={(cur.snap.length + priceFmt(cur.price).length) * 6 + 12}
              height={16}
              rx={3}
              fill="#1a1a19"
              stroke={color}
            />
            <text x={cur.x + 16} y={cur.y} dy={3.6} fontSize={10} fontWeight={700} fill={color}>
              {cur.snap} {priceFmt(cur.price)}
            </text>
          </>
        )}
        {/* In-progress measurement. Geometry can't change mid-drag, so drawing
            it here is safe; on release it is handed to Recharts. */}
        {/* In-progress position: entry→stop is the risk (red); the green box
            above it is the 2R reward the plan aims for. */}
        {tool === 'position' && live && g && (
          <>
            <rect
              x={live.a.x}
              y={Math.min(live.a.y, live.b.y)}
              width={Math.max(60, g.right - live.a.x)}
              height={Math.abs(live.b.y - live.a.y)}
              fill="#d03b3b"
              fillOpacity={0.16}
              stroke="#d03b3b"
              strokeOpacity={0.6}
            />
            <rect
              x={live.a.x}
              y={live.b.y > live.a.y ? live.a.y - 2 * (live.b.y - live.a.y) : live.a.y}
              width={Math.max(60, g.right - live.a.x)}
              height={2 * Math.abs(live.b.y - live.a.y)}
              fill="#0ca30c"
              fillOpacity={0.12}
              stroke="#0ca30c"
              strokeOpacity={0.5}
            />
            <text x={live.a.x + 6} y={live.a.y - 4} fontSize={10.5} fontWeight={700} fill="#e8e6e1">
              Entry {priceFmt(live.a.price)} · Stop {priceFmt(live.b.price)} ({(((live.b.price - live.a.price) / live.a.price) * 100).toFixed(1)}%)
            </text>
          </>
        )}
        {tool === 'measure' && live && (
          <>
            <rect
              x={Math.min(live.a.x, live.b.x)}
              y={Math.min(live.a.y, live.b.y)}
              width={Math.abs(live.b.x - live.a.x)}
              height={Math.abs(live.b.y - live.a.y)}
              fill={live.b.price >= live.a.price ? '#0ca30c' : '#d03b3b'}
              fillOpacity={0.13}
              stroke={live.b.price >= live.a.price ? '#0ca30c' : '#d03b3b'}
              strokeOpacity={0.5}
            />
            <line
              x1={live.a.x}
              x2={live.b.x}
              y1={live.a.y}
              y2={live.b.y}
              stroke={live.b.price >= live.a.price ? '#0ca30c' : '#d03b3b'}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          </>
        )}
      </svg>
    </div>
  )
}

// ---- toolbar ----------------------------------------------------------------

export function DrawToolbar({
  tool,
  setTool,
  magnet,
  setMagnet,
  count,
  onClear,
  hidden = false,
  onToggleHidden,
  children,
}: {
  tool: DrawTool
  setTool: (t: DrawTool) => void
  magnet: boolean
  setMagnet: (v: boolean) => void
  count: number
  onClear: () => void
  /** every drawing hidden from the chart (still saved) */
  hidden?: boolean
  onToggleHidden?: () => void
  /** Chips for the saved drawings — a way to select one that works even when
   *  it has been scrolled off screen. */
  children?: React.ReactNode
}) {
  const btn = (active: boolean) =>
    `cursor-pointer rounded-full px-2 py-px text-[11px] font-semibold transition ${
      active ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
    }`
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {/* The control panel row supplies the "Draw" label. */}
      <span className="inline-flex rounded-full border border-hairline bg-surface p-px">
        <button
          type="button"
          aria-pressed={tool === 'none'}
          onClick={() => setTool('none')}
          title="Cursor — normal hover, zoom and pan"
          className={btn(tool === 'none')}
        >
          ↖
        </button>
        <button
          type="button"
          aria-pressed={tool === 'hline'}
          onClick={() => setTool(tool === 'hline' ? 'none' : 'hline')}
          title="Horizontal line — click the chart to mark a price level. Saved for this ticker on every timeframe."
          className={btn(tool === 'hline')}
        >
          — Line
        </button>
        <button
          type="button"
          aria-pressed={tool === 'trend'}
          onClick={() => setTool(tool === 'trend' ? 'none' : 'trend')}
          title="Trend line — click one bar, then click another. Pinned to those two bars, so it holds through zoom and pan; select it afterwards to drag either end."
          className={btn(tool === 'trend')}
        >
          ╱ Trend
        </button>
        <button
          type="button"
          aria-pressed={tool === 'measure'}
          onClick={() => setTool(tool === 'measure' ? 'none' : 'measure')}
          title="Measure — drag a box to read the price move and the time it took. Not saved."
          className={btn(tool === 'measure')}
        >
          ⬚ Measure
        </button>
        <button
          type="button"
          aria-pressed={tool === 'position'}
          onClick={() => setTool(tool === 'position' ? 'none' : 'position')}
          title="Position — press at your ENTRY price and drag to your STOP. Shows the share count for the dollar risk you set, plus the 1R / 2R / 3R targets. Not saved."
          className={btn(tool === 'position')}
        >
          ⇅ Position
        </button>
      </span>
      {/* Magnet DOES belong here, unlike colour and style: it changes where the
          very next click lands, so it has to be reachable before you draw. */}
      <button
        type="button"
        onClick={() => setMagnet(!magnet)}
        aria-pressed={magnet}
        title={
          magnet
            ? 'Magnet on — a point placed near a candle snaps to its open, high, low or close. Drop one in open space and it stays put.'
            : 'Magnet off — points land exactly where you click.'
        }
        className={`cursor-pointer rounded-full border px-2 py-px text-[11px] font-semibold transition ${
          magnet
            ? 'border-edge bg-edge text-ink'
            : 'border-hairline text-ink-muted hover:text-ink-2'
        }`}
      >
        🧲 Magnet
      </button>
      {/* The saved lines are a separate group from the tools + magnet above:
          those are CONTROLS (what your next click does), these are the DRAWN
          OBJECTS already on the chart. A divider + its own "Lines" label keeps
          the magnet toggle from reading like just another line chip. Neither
          colour nor style sits here: placing a line opens its editor straight
          away and clicking one reopens it, so both are offered in context. */}
      {count > 0 && (
        <span className="inline-flex flex-wrap items-center gap-1.5 border-l border-hairline pl-2.5">
          <span className="text-[11px] text-ink-muted">Lines</span>
          {onToggleHidden && (
            <>
            <button
              type="button"
              onClick={onToggleHidden}
              aria-pressed={hidden}
              title={hidden ? 'Show every drawing on the chart again' : 'Hide every drawing from the chart (they stay saved)'}
              // a visibility switch, not a tool or a line chip: square-ish, brand-tinted,
              // and amber while the lines are hidden so the state can't be missed
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide transition ${
                hidden
                  ? 'border-warn bg-warn/20 text-warn hover:bg-warn/30'
                  : 'border-brand/60 bg-brand/10 text-brand hover:bg-brand/20'
              }`}
            >
              {hidden ? `👁 Show All · ${count} hidden` : '🙈 Hide All'}
            </button>
            {!hidden && <span className="h-4 w-px bg-hairline" aria-hidden />}
            </>
          )}
          {!hidden && children}
          <button
            type="button"
            onClick={onClear}
            title="Remove every line on this ticker"
            className="cursor-pointer text-[11px] text-ink-muted hover:text-down"
          >
            clear {count}
          </button>
        </span>
      )}
    </span>
  )
}

// ---- the editor for a selected line ----------------------------------------

export function DrawingEditor({
  drawing,
  onPatch,
  onDelete,
  onClose,
  priceFmt,
  alert,
  trendAlert,
}: {
  drawing: ChartDrawing
  onPatch: (body: { price?: number; color?: string; style?: string; label?: string | null }) => void
  onDelete: () => void
  onClose: () => void
  priceFmt: (v: number) => string
  /** The moomoo price alert sitting on this line. Absent = the chart has no
   *  alert access (popup / embedded), so the row isn't offered at all. */
  alert?: {
    /** Fires on the way up (≥) or down (≤); null = no alert at this price yet. */
    set: { up: boolean } | null
    onSet: () => void
    onRemove: () => void
  }
  /** Trend lines: the app-side cross alert (the drawing carries its state). */
  trendAlert?: { onArm: () => void; onDisarm: () => void }
}) {
  const [label, setLabel] = useState(drawing.label ?? '')
  const [price, setPrice] = useState(String(drawing.price))
  const box = useRef<HTMLDivElement>(null)
  useDismiss(box, onClose, { root: () => box.current?.parentElement ?? null })
  // Re-seed when a different line is picked — the panel is reused, not remounted.
  useEffect(() => {
    setLabel(drawing.label ?? '')
    setPrice(String(drawing.price))
  }, [drawing.id, drawing.label, drawing.price])

  const commitPrice = () => {
    const v = Number(price)
    if (Number.isFinite(v) && v > 0 && v !== drawing.price) onPatch({ price: v })
    else setPrice(String(drawing.price))
  }

  return (
    <div
      // Swallow the mousedown so interacting with the editor never reaches the
      // chart's pan handler and so never reads as an empty-area click (which
      // clears the selection and would close this panel mid-edit).
      ref={box}
      onMouseDown={(e) => e.stopPropagation()}
      // a double-click inside the editor (selecting the label text, say) must not
      // reach the chart, where it opens the add-a-line menu
      onDoubleClick={(e) => e.stopPropagation()}
      className="absolute right-3 top-3 z-30 w-60 rounded-lg border border-edge bg-page/95 p-2.5 shadow-xl backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: drawing.color }}
        />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-2">
          {drawing.kind === 'trendline'
            ? `Trend ${priceFmt(drawing.price)} → ${priceFmt(drawing.price2 ?? drawing.price)}`
            : `Line at ${priceFmt(drawing.price)}`}
        </span>
        <button
          type="button"
          onClick={onClose}
          title="Done"
          className="ml-auto cursor-pointer text-[13px] leading-none text-ink-muted hover:text-ink"
        >
          ✕
        </button>
      </div>

      <input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => label !== (drawing.label ?? '') && onPatch({ label })}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
        placeholder="Label (e.g. Support)"
        maxLength={80}
        className="mt-2 w-full rounded border border-hairline bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-edge"
      />

      {drawing.kind === 'trendline' ? (
        <p className="mt-2 text-[11px] tabular-nums text-ink-muted">
          {drawing.date1} → {drawing.date2}
        </p>
      ) : (
        <div className="mt-2 flex items-center gap-1.5">
          <span className="text-[10px] uppercase tracking-wider text-ink-muted">Price</span>
          <input
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            onBlur={commitPrice}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            }}
            inputMode="decimal"
            className="w-24 rounded border border-hairline bg-surface px-2 py-1 text-right text-xs tabular-nums text-ink outline-none focus:border-edge"
          />
        </div>
      )}

      {drawing.kind === 'trendline' && trendAlert && (
        drawing.alert && !drawing.alert.fired_at ? (
          <div className="mt-2 flex items-center gap-1.5 rounded border border-warn/40 bg-warn/10 px-2 py-1">
            <span className="text-[11px] font-semibold text-warn" title="The app checks this line against the live price every 5 minutes while the PC is on; it fires once, then turns off">
              🔔 Alert On · breaks {drawing.alert.dir === 'above' ? 'up' : 'down'}
            </span>
            <button
              type="button"
              onClick={trendAlert.onDisarm}
              title="Stop watching this line (the line stays)"
              className="ml-auto cursor-pointer text-[11px] text-ink-muted hover:text-down"
            >
              Remove
            </button>
          </div>
        ) : (
          <>
            {drawing.alert?.fired_at && (
              <p className="mt-2 text-[10.5px] leading-snug text-ink-muted">
                Fired {new Date(drawing.alert.fired_at).toLocaleString()} at {priceFmt(drawing.alert.fired_price ?? 0)}
              </p>
            )}
            <button
              type="button"
              onClick={trendAlert.onArm}
              title="The app projects this line to today and alerts when price crosses it (checked every 5 minutes; reaches your phone with Phone Notifications on)"
              className="mt-2 w-full cursor-pointer rounded border border-hairline px-2 py-1 text-left text-[11px] font-semibold text-ink-2 transition hover:border-brand/60 hover:text-brand"
            >
              🔔 {drawing.alert?.fired_at ? 'Alert Me Again' : 'Alert Me When Price Crosses'}
            </button>
          </>
        )
      )}
      {alert &&
        (drawing.kind === 'trendline' ? null : alert.set ? (
          <div className="mt-2 flex items-center gap-1.5 rounded border border-warn/40 bg-warn/10 px-2 py-1">
            <span className="text-[11px] font-semibold text-warn">
              🔔 Alert On · {alert.set.up ? '≥' : '≤'} {priceFmt(drawing.price)}
            </span>
            <button
              type="button"
              onClick={alert.onRemove}
              title="Delete the moomoo alert (the line stays)"
              className="ml-auto cursor-pointer text-[11px] text-ink-muted hover:text-down"
            >
              Remove
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={alert.onSet}
            title="Sets a moomoo price alert at this line — it reaches your phone, and moves with the line"
            className="mt-2 w-full cursor-pointer rounded border border-hairline px-2 py-1 text-left text-[11px] font-semibold text-ink-2 transition hover:border-brand/60 hover:text-brand"
          >
            🔔 Alert Me When Price Crosses
          </button>
        ))}

      <div className="mt-2 flex items-center gap-1.5">
        <span className="text-[10px] uppercase tracking-wider text-ink-muted">Style</span>
        {LINE_STYLES.map((st) => (
          <button
            key={st.key}
            type="button"
            onClick={() => onPatch({ style: st.key })}
            title={`${st.label} line`}
            aria-pressed={drawing.style === st.key}
            className={`cursor-pointer rounded px-1.5 py-1 transition ${
              drawing.style === st.key ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
            }`}
          >
            <svg width="24" height="8" aria-hidden>
              <line x1="1" y1="4" x2="23" y2="4" stroke="currentColor" strokeWidth="1.8" strokeDasharray={st.dash} />
            </svg>
          </button>
        ))}
      </div>

      <div className="mt-2 flex items-center gap-1.5">
        {DRAW_COLORS.map((c) => (
          <button
            key={c.hex}
            type="button"
            onClick={() => {
              const next = autoLabel(c.hex, drawing.label)
              onPatch(next !== drawing.label ? { color: c.hex, label: next ?? null } : { color: c.hex })
            }}
            title={c.name}
            aria-label={c.name}
            className={`h-4 w-4 cursor-pointer rounded-full border transition ${
              drawing.color === c.hex ? 'scale-110 border-ink' : 'border-transparent'
            }`}
            style={{ backgroundColor: c.hex }}
          />
        ))}
        <button
          type="button"
          onClick={onDelete}
          className="ml-auto cursor-pointer rounded border border-down/50 px-2 py-0.5 text-[11px] font-semibold text-down hover:bg-down/10"
        >
          Delete
        </button>
      </div>
    </div>
  )
}

// ---- plot geometry, as state -------------------------------------------------

/** The live plot geometry, re-rendering whatever uses it when the scales move.
 *
 *  The overlays can't just read `geomRef` during render: that ref is filled by
 *  an effect INSIDE the chart, so at render time it still holds the previous
 *  zoom's scales and anything positioned from it sits one frame behind. This
 *  effect runs after that one and only sets state when the numbers actually
 *  changed, so it settles in a single extra pass instead of looping. */
function usePlotGeom(geomRef: RefObject<ChartGeom>) {
  const [, bump] = useState(0)
  const seen = useRef<number[]>([])
  useEffect(() => {
    const g = geomRef.current
    if (!g) return
    const probe = [
      g.top,
      g.bottom,
      g.left,
      g.right,
      g.invert(g.top),
      g.invert(g.bottom),
      xOfIdx(g, 0, 2),
    ]
    const same =
      seen.current.length === probe.length &&
      probe.every((v, i) => Math.abs(v - seen.current[i]) < 1e-6)
    if (!same) {
      seen.current = probe
      bump((n) => n + 1)
    }
  })
  return geomRef.current
}

/** price to y for a geometry. The y axis is linear, so two probes fix the map. */
function yMap(g: Geom): ((price: number) => number) | null {
  const pTop = g.invert(g.top)
  const pBot = g.invert(g.bottom)
  if (!Number.isFinite(pTop) || !Number.isFinite(pBot) || pTop === pBot) return null
  return (price: number) => g.top + ((pTop - price) / (pTop - pBot)) * (g.bottom - g.top)
}

// ---- click-to-select --------------------------------------------------------

/** Invisible fat strokes over every drawing so the LINE itself is clickable,
 *  not just its axis tag — a 1.4px line is not a hit target anyone can hit.
 *  The layer is pointer-transparent except within ~10px of a line, so the
 *  chart's own hover and tooltip are untouched everywhere else. */
export function DrawingHitLayer({
  geomRef,
  rows,
  drawings,
  segments,
  onPick,
  onGrabLevel,
}: {
  geomRef: RefObject<ChartGeom>
  rows: SnapRow[]
  /** Horizontal levels; trend lines arrive pre-clipped as `segments`. */
  drawings: ChartDrawing[]
  segments: { id: number; x1: string; y1: number; x2: string; y2: number }[]
  onPick: (id: number) => void
  /** Press on a horizontal line: the parent drags it to a new price (a press
   *  that never moves is treated as a click and selects it). */
  onGrabLevel?: (id: number, e: React.MouseEvent) => void
}) {
  const g = usePlotGeom(geomRef)
  if (!g) return null
  const yOf = yMap(g)
  if (!yOf) return null
  const xOfDate = (date: string) => {
    const i = rows.findIndex((r) => r.date === date)
    return i < 0 ? null : xOfIdx(g, i, rows.length)
  }

  const hit = (id: number) => ({
    stroke: 'transparent',
    strokeWidth: 11,
    // "stroke", not "all": only the fat band around the line takes the click,
    // so the rest of the layer stays invisible to the pointer.
    pointerEvents: 'stroke' as const,
    style: { cursor: 'pointer' },
    onMouseDown: (e: React.MouseEvent) => e.stopPropagation(), // don't start a pan
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation()
      onPick(id)
    },
  })

  return (
    <svg className="pointer-events-none absolute inset-0 z-10 h-full w-full">
      {drawings
        .filter((d) => d.kind !== 'trendline')
        .map((d) => {
          const y = yOf(d.price)
          if (!Number.isFinite(y) || y < g.top || y > g.bottom) return null
          if (!onGrabLevel) return <line key={d.id} x1={g.left} x2={g.right} y1={y} y2={y} {...hit(d.id)} />
          return (
            <line
              key={d.id}
              x1={g.left}
              x2={g.right}
              y1={y}
              y2={y}
              {...hit(d.id)}
              style={{ cursor: 'ns-resize' }}
              onMouseDown={(e) => {
                e.stopPropagation() // don't start a pan
                if (e.button === 0) onGrabLevel(d.id, e)
              }}
              onClick={(e) => e.stopPropagation()} // the drag's release already picked it
            />
          )
        })}
      {segments.map((sg) => {
        const x1 = xOfDate(sg.x1)
        const x2 = xOfDate(sg.x2)
        if (x1 == null || x2 == null) return null
        return (
          <line key={sg.id} x1={x1} y1={yOf(sg.y1)} x2={x2} y2={yOf(sg.y2)} {...hit(sg.id)} />
        )
      })}
    </svg>
  )
}

// ---- adjust handles ---------------------------------------------------------

/** Draggable end-points for the SELECTED trend line. Only mounted while one is
 *  picked and the chart is idle, so it never competes with hover, pan or zoom. */
export function TrendHandles({
  boxRef,
  geomRef,
  rows,
  drawing,
  magnet,
  onCommit,
}: {
  boxRef: RefObject<HTMLElement | null>
  geomRef: RefObject<ChartGeom>
  rows: SnapRow[]
  drawing: ChartDrawing
  magnet: boolean
  onCommit: (body: { date1?: string; price?: number; date2?: string; price2?: number }) => void
}) {
  const g = usePlotGeom(geomRef)
  const [drag, setDrag] = useState<{
    end: 1 | 2
    x: number
    y: number
    snap: SnapField | null
  } | null>(null)
  const dragRef = useRef(drag)
  dragRef.current = drag

  useEffect(() => {
    if (!drag) return
    // Dragging an end goes through the same magnet as placing one, so a handle
    // nudged onto a wick lands on the wick.
    const read = (e: MouseEvent) => {
      const gg = geomRef.current
      const el = boxRef.current
      if (!gg || !el) return null
      const r = el.getBoundingClientRect()
      const x = clamp(e.clientX - r.left, gg.left, gg.right)
      const y = clamp(e.clientY - r.top, gg.top, gg.bottom)
      if (magnet) {
        const h = snapPoint(gg, rows, x, y)
        if (h) return { x: h.x, y: h.y, idx: h.idx, price: h.price, snap: h.field }
      }
      return { x, y, idx: idxOfX(gg, x, rows.length), price: gg.invert(y), snap: null }
    }
    const onMove = (e: MouseEvent) => {
      const p = read(e)
      const d = dragRef.current
      if (p && d) setDrag({ end: d.end, x: p.x, y: p.y, snap: p.snap })
    }
    const onUp = (e: MouseEvent) => {
      const p = read(e)
      const d = dragRef.current
      setDrag(null)
      if (!p || !d) return
      const date = rows[p.idx]?.date
      if (!date) return
      const price = Math.round(p.price * 100) / 100
      onCommit(d.end === 1 ? { date1: date, price } : { date2: date, price2: price })
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null, rows, magnet])

  if (!g || drawing.kind !== 'trendline' || !drawing.date1 || !drawing.date2) return null
  const yOf = yMap(g)
  if (!yOf) return null
  const xOf = (date: string) => {
    const i = rows.findIndex((r) => r.date === date)
    return i < 0 ? null : xOfIdx(g, i, rows.length) // null = that end is off screen
  }
  const ends = [
    { end: 1 as const, x: xOf(drawing.date1), y: yOf(drawing.price) },
    { end: 2 as const, x: xOf(drawing.date2), y: yOf(drawing.price2 ?? drawing.price) },
  ]

  return (
    <svg className="pointer-events-none absolute inset-0 z-20 h-full w-full">
      {ends.map((e) => {
        const live = drag?.end === e.end ? drag : null
        const x = live ? live.x : e.x
        const y = live ? live.y : e.y
        if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null
        return (
          <g key={e.end}>
            {/* A generous invisible target: the visible dot is 5px, which is
                far too small to grab reliably. */}
            <circle
              cx={x}
              cy={y}
              r={11}
              fill="transparent"
              pointerEvents="all"
              style={{ cursor: 'grab' }}
              onMouseDown={(ev) => {
                ev.stopPropagation()
                ev.preventDefault()
                setDrag({ end: e.end, x, y, snap: null })
              }}
            />
            <circle cx={x} cy={y} r={5} fill="#1a1a19" stroke={drawing.color} strokeWidth={2.5} />
            {live?.snap && (
              <circle
                cx={x}
                cy={y}
                r={9}
                fill="none"
                stroke={drawing.color}
                strokeWidth={1.2}
                opacity={0.8}
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}
