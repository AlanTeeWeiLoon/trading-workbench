import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { scanBars } from '../../api/client'
import { extractCandlesFromImage, type CandleGeom } from '../../lib/candleVision'
import { clearChartScanSnapshot, useChartScanSnapshot, type ChartScanSnapshot } from '../../lib/chartScanStore'
import { displayCode } from '../../lib/format'
import type { Account, CandleScanBarHit, ScanBar } from '../../types'
import { ErrorNote } from '../ui/ErrorNote'
import { Hint } from '../ui/Hint'
import { InfoTip } from '../ui/Tooltip'
import { PageIcon } from '../ui/PageIcon'

// SVG palette — matches the app's chart tokens so exports look native.
const UP = '#0ca30c'
const DOWN = '#d03b3b'
const SURFACE = '#1a1a19'
const HAIRLINE = '#2c2c2a'
const INK_MUTED = '#898781'
const FOCUS = '#a78bfa'

const dirColor = (d: string) => (d === 'bullish' ? UP : DOWN)

const PAD = { top: 34, right: 16, bottom: 22, left: 46 }
const PLOT_H = 460

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtDate = (d: string) => {
  const [, m, day] = d.slice(0, 10).split('-')
  return day ? `${Number(day)} ${MONTHS[Number(m) - 1] ?? m}` : d
}

// One row of the shown list: the hit, its stable index in the full hit array
// (drives selection), and its 1-based display number (contiguous over `shown`).
interface Shown {
  h: CandleScanBarHit
  idx: number
  num: number
}
interface Placed {
  x0: number
  x1: number
  yTop: number
  yBot: number
}

/** The numbered pattern badges + boxes, shared by the data (SVG) and image
 *  (pixel-overlay) modes. Each mode supplies `place(hit)` in its own coords. */
function HitBadges({
  items,
  place,
  activeIdx,
  onToggle,
}: {
  items: Shown[]
  place: (s: Shown) => Placed | null
  activeIdx: number | null
  onToggle: (idx: number) => void
}) {
  return (
    <>
      {items.map((s) => {
        const pos = place(s)
        if (!pos) return null
        const col = dirColor(s.h.direction)
        const on = activeIdx === s.idx
        const bx = (pos.x0 + pos.x1) / 2
        const by = pos.yTop - 11
        return (
          <g
            key={`${s.h.key}-${s.h.end_index}`}
            style={{ cursor: 'pointer', pointerEvents: 'all' }}
            onClick={() => onToggle(s.idx)}
          >
            <rect
              x={pos.x0}
              y={pos.yTop}
              width={Math.max(8, pos.x1 - pos.x0)}
              height={Math.max(10, pos.yBot - pos.yTop)}
              rx={4}
              fill={on ? `${col}22` : 'transparent'}
              stroke={col}
              strokeWidth={on ? 2.5 : 1.5}
              strokeOpacity={on ? 1 : 0.85}
            />
            <line x1={bx} x2={bx} y1={by + 7} y2={pos.yTop} stroke={col} strokeWidth={1} strokeOpacity={0.7} />
            <circle cx={bx} cy={by} r={on ? 9.5 : 8} fill={col} stroke={SURFACE} strokeWidth={1.5} />
            <text x={bx} y={by + 3.5} textAnchor="middle" fontSize={10} fontWeight={700} fill="#ffffff" fontFamily="sans-serif">
              {s.num}
            </text>
          </g>
        )
      })}
    </>
  )
}

/** Faithful candlestick re-render of captured bars (data mode) + the badges. */
function ScanChart({
  bars,
  items,
  activeIdx,
  onToggle,
  focusIdx,
  svgRef,
}: {
  bars: ScanBar[]
  items: Shown[]
  activeIdx: number | null
  onToggle: (idx: number) => void
  focusIdx: { from: number; to: number } | null
  svgRef: React.RefObject<SVGSVGElement | null>
}) {
  const n = bars.length
  const slot = Math.max(6, Math.min(16, Math.round(1100 / Math.max(1, n))))
  const plotW = n * slot
  const W = PAD.left + plotW + PAD.right
  const H = PAD.top + PLOT_H + PAD.bottom

  const { lo, hi } = useMemo(() => {
    let lo = Infinity
    let hi = -Infinity
    for (const b of bars) {
      lo = Math.min(lo, b.l)
      hi = Math.max(hi, b.h)
    }
    if (!Number.isFinite(lo)) return { lo: 0, hi: 1 }
    const pad = (hi - lo) * 0.06 || 1
    return { lo: lo - pad, hi: hi + pad }
  }, [bars])

  const y = (p: number) => PAD.top + ((hi - p) / (hi - lo || 1)) * PLOT_H
  const cx = (i: number) => PAD.left + i * slot + slot / 2
  const bodyW = Math.max(2, slot * 0.6)

  const place = (s: Shown): Placed | null => {
    const first = Math.max(0, s.h.end_index - s.h.span + 1)
    const last = s.h.end_index
    if (last >= n) return null
    const seg = bars.slice(first, last + 1)
    const hh = Math.max(...seg.map((b) => b.h))
    const ll = Math.min(...seg.map((b) => b.l))
    return { x0: cx(first) - bodyW / 2 - 3, x1: cx(last) + bodyW / 2 + 3, yTop: y(hh) - 4, yBot: y(ll) + 4 }
  }

  const grid = useMemo(() => {
    const out: { p: number; yy: number }[] = []
    for (let k = 0; k <= 4; k++) {
      const p = lo + ((hi - lo) * k) / 4
      out.push({ p, yy: PAD.top + ((hi - p) / (hi - lo || 1)) * PLOT_H })
    }
    return out
  }, [lo, hi])
  const ticks = n > 1 ? [0, Math.floor(n / 2), n - 1] : [0]

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      className="block h-auto w-full select-none"
      style={{ maxHeight: '32rem' }}
      preserveAspectRatio="xMidYMid meet"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x={0} y={0} width={W} height={H} fill={SURFACE} rx={10} />
      {/* trade-window band (data mode, when scanning a selected trade) */}
      {focusIdx && (
        <rect
          x={cx(focusIdx.from) - slot / 2}
          y={PAD.top}
          width={(focusIdx.to - focusIdx.from) * slot + slot}
          height={PLOT_H}
          fill={FOCUS}
          fillOpacity={0.08}
          stroke={FOCUS}
          strokeOpacity={0.35}
          strokeDasharray="4 3"
        />
      )}
      {grid.map((g, i) => (
        <g key={i}>
          <line x1={PAD.left} x2={W - PAD.right} y1={g.yy} y2={g.yy} stroke={HAIRLINE} strokeWidth={1} />
          <text x={PAD.left - 6} y={g.yy + 3} textAnchor="end" fontSize={10} fill={INK_MUTED} fontFamily="sans-serif">
            {g.p >= 1000 ? `${(g.p / 1000).toFixed(1)}k` : g.p.toFixed(g.p < 20 ? 2 : 1)}
          </text>
        </g>
      ))}
      {ticks.map((i) => (
        <text
          key={i}
          x={cx(i)}
          y={H - 6}
          textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
          fontSize={10}
          fill={INK_MUTED}
          fontFamily="sans-serif"
        >
          {fmtDate(bars[i].date)}
        </text>
      ))}
      {bars.map((b, i) => {
        const up = b.c >= b.o
        const col = up ? UP : DOWN
        const bTop = y(Math.max(b.o, b.c))
        const bBot = y(Math.min(b.o, b.c))
        return (
          <g key={i}>
            <line x1={cx(i)} x2={cx(i)} y1={y(b.h)} y2={y(b.l)} stroke={col} strokeWidth={1} />
            <rect x={cx(i) - bodyW / 2} y={bTop} width={bodyW} height={Math.max(1, bBot - bTop)} fill={col} />
          </g>
        )
      })}
      <HitBadges items={items} place={place} activeIdx={activeIdx} onToggle={onToggle} />
    </svg>
  )
}

/** External-image mode: the pasted screenshot with the badges overlaid on the
 *  candles the CV reconstructed. */
function ImageAnnotator({
  src,
  width,
  height,
  geom,
  items,
  activeIdx,
  onToggle,
  svgRef,
}: {
  src: string
  width: number
  height: number
  geom: CandleGeom[]
  items: Shown[]
  activeIdx: number | null
  onToggle: (idx: number) => void
  svgRef: React.RefObject<SVGSVGElement | null>
}) {
  const place = (s: Shown): Placed | null => {
    const first = Math.max(0, s.h.end_index - s.h.span + 1)
    const last = s.h.end_index
    if (last >= geom.length) return null
    const seg = geom.slice(first, last + 1)
    const yTop = Math.min(...seg.map((g) => g.wickTopY))
    const yBot = Math.max(...seg.map((g) => g.wickBotY))
    return { x0: geom[first].x0 - 3, x1: geom[last].x1 + 3, yTop: yTop - 4, yBot: yBot + 4 }
  }
  return (
    <div className="relative overflow-hidden rounded-lg border border-hairline">
      <img src={src} alt="pasted chart" className="block h-auto w-full" />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full"
        xmlns="http://www.w3.org/2000/svg"
      >
        <HitBadges items={items} place={place} activeIdx={activeIdx} onToggle={onToggle} />
      </svg>
    </div>
  )
}

// ---- filter + selection over a hit list -------------------------------------

const DIRS = [
  { key: 'all', label: 'All' },
  { key: 'bullish', label: '🟢 Bullish' },
  { key: 'bearish', label: '🔴 Bearish' },
] as const
type DirFilter = (typeof DIRS)[number]['key']

function useScan(bars: ScanBar[] | null, requireTrend: boolean) {
  const [hits, setHits] = useState<CandleScanBarHit[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!bars || bars.length === 0) {
      setHits(bars ? [] : null)
      return
    }
    let alive = true
    setLoading(true)
    setError(null)
    scanBars(bars, { requireTrend })
      .then((h) => alive && setHits(h.sort((a, b) => a.end_index - b.end_index)))
      .catch((e) => alive && (setError(e instanceof Error ? e.message : String(e)), setHits([])))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [bars, requireTrend])
  return { hits, loading, error }
}

/** Direction + trade-focus filter, plus click-to-isolate selection, over the
 *  hits. `shown` are the visible matches (contiguously numbered); `sel` is the
 *  isolated one (chart draws only it); hovering a row previews it. */
function useMatches(hits: CandleScanBarHit[] | null, focusScope: ((h: CandleScanBarHit) => boolean) | null) {
  const [dir, setDir] = useState<DirFilter>('all')
  const [focusOnly, setFocusOnly] = useState(true)
  const [sel, setSel] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)

  // A fresh scan / new focus resets the transient state.
  useEffect(() => {
    setSel(null)
    setHover(null)
  }, [hits])
  useEffect(() => {
    setFocusOnly(true)
  }, [focusScope])

  const inScope = useCallback((h: CandleScanBarHit) => !focusScope || !focusOnly || focusScope(h), [focusScope, focusOnly])
  const scope = useMemo(
    () => (hits ?? []).map((h, idx) => ({ h, idx })).filter(({ h }) => inScope(h)),
    [hits, inScope],
  )
  const counts = useMemo(() => {
    let bull = 0
    let bear = 0
    for (const { h } of scope) h.direction === 'bullish' ? bull++ : bear++
    return { total: scope.length, bull, bear }
  }, [scope])
  const shown: Shown[] = useMemo(
    () =>
      scope
        .filter(({ h }) => dir === 'all' || h.direction === dir)
        .map((s, i) => ({ ...s, num: i + 1 })),
    [scope, dir],
  )
  const drawItems = useMemo(
    () => (sel != null ? shown.filter((s) => s.idx === sel) : shown),
    [shown, sel],
  )
  const active = sel ?? hover
  const toggle = (idx: number) => setSel((cur) => (cur === idx ? null : idx))
  return {
    dir, setDir, focusOnly, setFocusOnly, sel, setSel, hover, setHover,
    counts, shown, drawItems, active, toggle,
  }
}

// ---- image loading -----------------------------------------------------------

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

interface ImageState {
  src: string
  el: HTMLImageElement
  width: number
  height: number
  geom: CandleGeom[]
  bars: ScanBar[]
}

// ---- shared UI ---------------------------------------------------------------

function FilterBar({
  counts,
  dir,
  setDir,
  focus,
  focusOnly,
  setFocusOnly,
  requireTrend,
  setRequireTrend,
  onExport,
  onShowAll,
  isolated,
  loading,
  disabled,
}: {
  counts: { total: number; bull: number; bear: number }
  dir: DirFilter
  setDir: (d: DirFilter) => void
  focus: { label: string } | null
  focusOnly: boolean
  setFocusOnly: (v: boolean) => void
  requireTrend: boolean
  setRequireTrend: (v: boolean) => void
  onExport: () => void
  onShowAll: () => void
  isolated: boolean
  loading: boolean
  disabled: boolean
}) {
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2" title="Only flag reversal patterns that appear in the trend they reverse (an uptrend before a bearish signal, a downtrend before a bullish one).">
            <input type="checkbox" checked={requireTrend} onChange={(e) => setRequireTrend(e.target.checked)} className="accent-[#a78bfa]" />
            Trend gate
          </label>
          <button
            type="button"
            onClick={onExport}
            disabled={disabled}
            className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            ⬇ Export PNG
          </button>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {focus && (
          <button
            type="button"
            onClick={() => setFocusOnly(!focusOnly)}
            title="Show only the patterns inside the selected trade's window"
            className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold transition ${
              focusOnly ? 'border-[#a78bfa]/70 bg-[#a78bfa]/20 text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'
            }`}
          >
            🎯 {focus.label}
          </button>
        )}
        {DIRS.map((d) => {
          const c = d.key === 'all' ? counts.total : d.key === 'bullish' ? counts.bull : counts.bear
          const on = dir === d.key
          return (
            <button
              key={d.key}
              type="button"
              onClick={() => setDir(d.key)}
              className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold transition ${
                on ? 'border-[#a78bfa]/60 bg-[#a78bfa]/15 text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'
              }`}
            >
              {d.label} <span className="tabular-nums opacity-70">{c}</span>
            </button>
          )
        })}
        {isolated && (
          <button
            type="button"
            onClick={onShowAll}
            className="cursor-pointer rounded-full border border-edge px-2.5 py-0.5 text-[11.5px] font-semibold text-ink-2 hover:text-ink"
          >
            ⊕ Show all
          </button>
        )}
        {loading && <span className="text-xs text-ink-muted">Scanning…</span>}
      </div>
    </>
  )
}

function MatchesList({
  shown,
  active,
  sel,
  toggle,
  setHover,
  loading,
}: {
  shown: Shown[]
  active: number | null
  sel: number | null
  toggle: (idx: number) => void
  setHover: (i: number | null) => void
  loading: boolean
}) {
  return (
    <div className="rounded-2xl border border-hairline bg-surface p-4">
      <h3 className="mb-3 text-sm font-semibold text-ink-2">
        {shown.length} match{shown.length === 1 ? '' : 'es'}
        {sel != null && <span className="font-normal text-ink-muted"> · isolating one — click it again or “Show all”</span>}
      </h3>
      {shown.length === 0 ? (
        <p className="text-sm text-ink-muted">
          {loading ? 'Scanning…' : 'No candlestick patterns detected here at this setting.'}
        </p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((s) => {
            const h = s.h
            const col = dirColor(h.direction)
            const on = active === s.idx
            const dim = sel != null && sel !== s.idx
            return (
              <li
                key={`${h.key}-${h.end_index}`}
                onMouseEnter={() => setHover(s.idx)}
                onMouseLeave={() => setHover(null)}
                onClick={() => toggle(s.idx)}
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg border bg-page/40 p-2.5 transition ${
                  on ? 'border-[#a78bfa]/70 ring-1 ring-[#a78bfa]/40' : 'border-hairline'
                } ${dim ? 'opacity-40' : ''}`}
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ backgroundColor: col }}>
                  {s.num}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <a
                      href={`#/learn/patterns/${h.key}`}
                      onClick={(e) => e.stopPropagation()}
                      className="truncate text-[13px] font-semibold text-ink hover:underline"
                      title="Open in the Learn pattern library"
                    >
                      {h.name_en}
                    </a>
                    {h.strong && (
                      <span className="shrink-0 rounded bg-current/20 px-1 text-[8px] font-black uppercase" style={{ color: col }}>
                        Strong
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    <span style={{ color: col }}>{h.direction === 'bullish' ? 'Bullish' : 'Bearish'}</span>
                    {!/^\d+$/.test(h.date) && ` · ${h.date}`}
                    {h.span > 1 && ` · ${h.span} candles`}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// serialize an SVG (optionally over a base image) → PNG download.
function exportSvgPng(svg: SVGSVGElement, name: string, base?: HTMLImageElement) {
  const xml = new XMLSerializer().serializeToString(svg)
  const vb = svg.viewBox.baseVal
  const scale = base ? 1 : 2
  const w = (vb.width || svg.clientWidth) * scale
  const h = (vb.height || svg.clientHeight) * scale
  const overlay = new Image()
  overlay.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    if (base) ctx.drawImage(base, 0, 0, w, h)
    else {
      ctx.fillStyle = SURFACE
      ctx.fillRect(0, 0, w, h)
    }
    ctx.drawImage(overlay, 0, 0, w, h)
    canvas.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, 'image/png')
  }
  overlay.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(xml)))}`
}

// ---- data (our-chart) mode ---------------------------------------------------

function DataScan({ snap }: { snap: ChartScanSnapshot }) {
  const [requireTrend, setRequireTrend] = useState(true)
  const svgRef = useRef<SVGSVGElement>(null)
  const { hits, loading, error } = useScan(snap.bars, requireTrend)

  const focusScope = useMemo(() => {
    const f = snap.focus
    if (!f) return null
    return (h: CandleScanBarHit) => h.date >= f.x1 && h.date <= f.x2
  }, [snap.focus])

  const m = useMatches(hits, focusScope)

  const focusIdx = useMemo(() => {
    const f = snap.focus
    if (!f || !m.focusOnly) return null
    const from = snap.bars.findIndex((b) => b.date === f.x1)
    const to = snap.bars.findIndex((b) => b.date === f.x2)
    return from >= 0 && to >= 0 ? { from: Math.min(from, to), to: Math.max(from, to) } : null
  }, [snap, m.focusOnly])

  return (
    <>
      <div className="rounded-2xl border border-hairline bg-surface p-4">
        <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <h3 className="text-sm font-semibold text-ink-2">{snap.title}</h3>
          <span className="rounded-full border border-hairline px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
            {snap.timeframe} · {snap.bars.length} bars
          </span>
          {snap.focus && (
            <span className="rounded-full border border-[#a78bfa]/40 bg-[#a78bfa]/10 px-2 py-0.5 text-[11px] font-semibold text-ink-2">
              🎯 from a selected trade
            </span>
          )}
        </div>
        <FilterBar
          counts={m.counts}
          dir={m.dir}
          setDir={m.setDir}
          focus={snap.focus ? { label: snap.focus.label } : null}
          focusOnly={m.focusOnly}
          setFocusOnly={m.setFocusOnly}
          requireTrend={requireTrend}
          setRequireTrend={setRequireTrend}
          onExport={() => svgRef.current && exportSvgPng(svgRef.current, `chart-scan-${displayCode(snap.code)}-${Date.now()}.png`)}
          onShowAll={() => m.setSel(null)}
          isolated={m.sel != null}
          loading={loading}
          disabled={loading || m.shown.length === 0}
        />
        {error && <ErrorNote className="mb-2">{error}</ErrorNote>}
        <ScanChart
          bars={snap.bars}
          items={m.drawItems}
          activeIdx={m.active}
          onToggle={m.toggle}
          focusIdx={focusIdx}
          svgRef={svgRef}
        />
      </div>
      <MatchesList shown={m.shown} active={m.active} sel={m.sel} toggle={m.toggle} setHover={m.setHover} loading={loading} />
    </>
  )
}

// ---- external-image mode -----------------------------------------------------

function ImageScan({ image, onClear }: { image: ImageState; onClear: () => void }) {
  const [requireTrend, setRequireTrend] = useState(true)
  const svgRef = useRef<SVGSVGElement>(null)
  const { hits, loading, error } = useScan(image.bars, requireTrend)
  const m = useMatches(hits, null)

  return (
    <>
      <div className="rounded-2xl border border-hairline bg-surface p-4">
        <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-sm font-semibold text-ink-2">Pasted chart</h3>
          <span className="rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[11px] font-semibold text-warn">
            Experimental — reconstructed {image.bars.length} candles from pixels
          </span>
          <button type="button" onClick={onClear} className="cursor-pointer text-[11px] font-semibold text-ink-muted hover:text-ink">
            ✕ Clear image
          </button>
        </div>
        <Hint className="mb-3">
          Reads candles straight from the image, so results are approximate — best on clean green/red
          candlestick charts without heavy indicator overlays. For rule-exact matches, scan from a
          Backtest chart instead.
        </Hint>
        <FilterBar
          counts={m.counts}
          dir={m.dir}
          setDir={m.setDir}
          focus={null}
          focusOnly={m.focusOnly}
          setFocusOnly={m.setFocusOnly}
          requireTrend={requireTrend}
          setRequireTrend={setRequireTrend}
          onExport={() => svgRef.current && exportSvgPng(svgRef.current, `chart-scan-image-${Date.now()}.png`, image.el)}
          onShowAll={() => m.setSel(null)}
          isolated={m.sel != null}
          loading={loading}
          disabled={loading || m.shown.length === 0}
        />
        {error && <ErrorNote className="mb-2">{error}</ErrorNote>}
        <ImageAnnotator
          src={image.src}
          width={image.width}
          height={image.height}
          geom={image.geom}
          items={m.drawItems}
          activeIdx={m.active}
          onToggle={m.toggle}
          svgRef={svgRef}
        />
      </div>
      <MatchesList shown={m.shown} active={m.active} sel={m.sel} toggle={m.toggle} setHover={m.setHover} loading={loading} />
    </>
  )
}

// ---- page --------------------------------------------------------------------

export function ChartScanPage({ account: _account }: { account: Account }) {
  const snap = useChartScanSnapshot()
  const [image, setImage] = useState<ImageState | null>(null)
  const [imgError, setImgError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const ingestImage = useCallback(async (file: Blob) => {
    setImgError(null)
    setBusy(true)
    try {
      const src = await new Promise<string>((res, rej) => {
        const fr = new FileReader()
        fr.onload = () => res(String(fr.result))
        fr.onerror = rej
        fr.readAsDataURL(file)
      })
      const el = await loadImage(src)
      const extracted = extractCandlesFromImage(el)
      if (!extracted) {
        setImgError("Couldn't read candlesticks from that image. It works best on a clean green/red candlestick chart without heavy indicator lines.")
        return
      }
      setImage({ src, el, width: extracted.width, height: extracted.height, geom: extracted.geom, bars: extracted.bars })
    } catch {
      setImgError('That file could not be read as an image.')
    } finally {
      setBusy(false)
    }
  }, [])

  // Paste an image from anywhere on the page.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((it) => it.type.startsWith('image/'))
      const file = item?.getAsFile()
      if (file) {
        e.preventDefault()
        void ingestImage(file)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [ingestImage])

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'))
    if (file) void ingestImage(file)
  }

  // Clear whatever is being scanned (pasted image and/or Backtest snapshot) and
  // return to the empty drop-zone, ready for another chart.
  const reset = useCallback(() => {
    setImage(null)
    setImgError(null)
    clearChartScanSnapshot()
  }, [])

  const hasContent = !!image || !!snap

  return (
    <div className="space-y-5" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="chart-scan" size="sm" />
          Chart Scan
          <InfoTip
            side="bottom"
            content="Finds candlestick patterns and circles the exact candle. From a Backtest chart, “🔎 Scan patterns” gives rule-exact matches off the real data (a selected trade focuses on its own window). You can also paste/drop an external chart screenshot for an approximate, pixel-based scan."
          />
          {(snap || hasContent) && (
            <span className="ml-auto flex items-center gap-2">
              {/* A data snapshot only ever comes from the Backtest page, so offer a
                  way straight back to it (the run is kept in the backtest store). */}
              {snap && (
                <a
                  href="#/backtest"
                  title="Return to the Backtest page — your run is kept"
                  className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink"
                >
                  ← Back to Backtest
                </a>
              )}
              {hasContent && (
                <button
                  type="button"
                  onClick={reset}
                  title="Clear the current chart and start over — then paste or drop another"
                  className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink"
                >
                  ↺ Reset
                </button>
              )}
            </span>
          )}
        </h2>
        <Hint>
          Candlestick-pattern scanner. Send a chart from <span className="font-semibold text-ink-2">Backtest</span> for
          rule-exact matches, or <span className="font-semibold text-ink-2">paste / drop an image</span> of any chart for an
          approximate scan. Click a match (chart or list) to isolate just that one.
        </Hint>
      </div>

      {imgError && <ErrorNote>{imgError}</ErrorNote>}
      {busy && <p className="text-sm text-ink-muted">Reading candles from the image…</p>}

      {image ? (
        <ImageScan image={image} onClear={() => setImage(null)} />
      ) : snap ? (
        <DataScan snap={snap} />
      ) : (
        <label
          className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-dashed border-hairline bg-surface p-10 text-center hover:border-edge"
        >
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => e.target.files?.[0] && ingestImage(e.target.files[0])}
          />
          <span className="text-sm text-ink-2">No chart to scan yet.</span>
          <span className="text-xs text-ink-muted">
            Go to <a href="#/backtest" onClick={(e) => e.stopPropagation()} className="font-semibold text-ink underline">Backtest</a>{' '}
            → run a strategy → <span className="font-semibold">🔎 Scan patterns</span> for a rule-exact scan,
            <br />or <span className="font-semibold">paste / drop / click</span> to scan an external chart image (approximate).
          </span>
        </label>
      )}
    </div>
  )
}
