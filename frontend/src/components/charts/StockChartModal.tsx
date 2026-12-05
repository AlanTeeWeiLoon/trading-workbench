import { QUOTE_POLL } from '../../lib/marketClock'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getPositions, getQuotes, getValuation } from '../../api/client'
import { useCandleCache } from '../../hooks/useCandleCache'
import { useTickerTags } from '../../hooks/useTickerTags'
import { useAccount } from '../../lib/account'
import { useIsCompact } from '../../lib/viewport'
import { usePolling } from '../../hooks/usePolling'
import { displayCode } from '../../lib/format'
import type { Timeframe } from '../../types'
import {
  DEFAULT_RANGE,
  ExtHoursToggle,
  TF_OPTIONS,
  TimeframeRange,
  daysSince,
  rangesByTf,
  MAX_FETCH_DAYS,
} from './TimeframeRange'
import { ErrorNote } from '../ui/ErrorNote'
import { Modal } from '../ui/Modal'
import { StockPriceChart, type StaticMeasure } from './Charts'
import type { Measure } from './ChartDrawings'
import type { PatternOverlay } from './PatternOverlay'
import type { TicketRequest } from '../../lib/orderTicket'

type MeasureInput = { date1: string; price1: number; date2: string; price2: number }

/** What a `StockChartModal` opens on: a ticker, and optionally a measure box to
 *  pre-draw (entry → resolved, editable), read-only measure boxes to annotate
 *  (a flat call's 5d / 10d / 21d drift), and a subtitle line. */
export type StockChartTarget = {
  code: string
  measure?: MeasureInput
  staticMeasures?: (MeasureInput & { label?: string; color?: string })[]
  subtitle?: string
  /** A chart pattern to draw (shape, breakout, measured move, target, stop). */
  pattern?: PatternOverlay
  /** A line above the chart (the pattern's levels + why the target is there). */
  note?: ReactNode
  /** What the chart's Quick Trade opens when you haven't drawn a plan on it
   *  (a pattern's levels, a video's entry / stop / target). */
  trade?: TicketRequest | null
}

/** Trading days (weekdays) strictly after `d1` up to and including `d2` — the
 *  bar-count the Measure tool would report on a daily chart, without needing the
 *  candle series (holidays make it off by at most a day or two). */
function tradingDaysBetween(d1: string, d2: string): number {
  let a = new Date(d1.slice(0, 10) + 'T00:00:00Z')
  let b = new Date(d2.slice(0, 10) + 'T00:00:00Z')
  if (a > b) [a, b] = [b, a]
  let n = 0
  const cur = new Date(a)
  while (cur < b) {
    cur.setUTCDate(cur.getUTCDate() + 1)
    const dow = cur.getUTCDay()
    if (dow !== 0 && dow !== 6) n++
  }
  return n
}

/** Smallest DAY range preset that still reaches back to `startDate` (+ a little
 *  context), so a pre-drawn measure's bars are inside the fetched window and the
 *  focus can frame them. Falls back to the widest preset. */
function coveringRange(presets: [string, number][], startDate?: string | null): string {
  if (!startDate) return DEFAULT_RANGE.DAY
  const need = daysSince(new Date(startDate.slice(0, 10) + 'T00:00:00Z')) + 15
  const hit = presets.find(([, d]) => d >= need)
  return (hit ?? presets[presets.length - 1])[0]
}

/** The full single-stock chart (drawings, indicators, line/candle, zoom, % axis,
 *  future bars — everything the Stock page's chart has) in a modal. Keyed by the
 *  caller so switching targets remounts it with fresh timeframe/range state. */
function StockChartBody({
  code,
  measureInput,
  staticInput,
  pattern,
  note,
  trade,
}: {
  code: string
  measureInput: StockChartTarget['measure'] | null
  staticInput: StockChartTarget['staticMeasures'] | null
  pattern?: PatternOverlay
  note?: ReactNode
  trade?: TicketRequest | null
}) {
  const presets = useMemo(rangesByTf, [])
  const [tf, setTf] = useState<Timeframe>('DAY')
  const patternStart = pattern?.points.reduce<string | null>((m, p) => (m == null || p.d < m ? p.d : m), null) ?? null
  const earliest = measureInput?.date1 ?? staticInput?.[0]?.date1 ?? patternStart
  const [rangeLabel, setRangeLabel] = useState<string>(() =>
    coveringRange(presets.DAY, earliest),
  )
  const tfPresets = presets[tf]
  const days = useMemo(() => {
    const p = tfPresets.find(([l]) => l === rangeLabel) ?? tfPresets[tfPresets.length - 1]
    return p[1]
  }, [tfPresets, rangeLabel])
  // Warm-up buffer before the visible window so the long MAs carry a value at the
  // left edge (same math as the Stock page).
  const visibleFrom = useMemo(() => {
    const d = new Date()
    d.setUTCDate(d.getUTCDate() - days)
    return d.toISOString().slice(0, 10)
  }, [days])
  const fetchDays = useMemo(() => {
    const calPerBar =
      tf === 'WEEK' ? 7 : tf === 'DAY' ? 1.4 : tf === '60m' ? 0.22 : tf === '30m' ? 0.11 : 0.06
    const warmup = Math.ceil(1000 * calPerBar)
    return Math.max(days, Math.min(MAX_FETCH_DAYS, days + warmup))
  }, [days, tf])
  const changeTf = (t: Timeframe) => {
    setTf(t)
    setRangeLabel(DEFAULT_RANGE[t])
  }
  // Same as the stock page: extended hours (intraday), the shared candle cache,
  // the fair-value line, your cost line and your alerts on this ticker.
  const [extHours, setExtHours] = useState(false)
  const intraday = tf === '15m' || tf === '30m' || tf === '60m'
  const useExt = extHours && intraday
  const candles = useCandleCache(code, fetchDays, tf, useExt, intraday ? 300_000 : 600_000)
  const compact = useIsCompact()
  const { account } = useAccount()
  const { alertsFor } = useTickerTags()
  const valuation = usePolling(() => getValuation(code), 3_600_000, [code])
  const positions = usePolling(() => getPositions(account), 60_000, [account])
  const quote = usePolling(() => getQuotes([code]).then((q) => q[0] ?? null), QUOTE_POLL, [code])
  const pos = positions.data?.find((p) => p.code === code) ?? null
  const lastPx = quote.data?.last_price ?? null

  // The single editable pre-drawn measure (hit/miss), with its bar span filled in.
  const measure = useMemo<Measure | null>(
    () =>
      measureInput
        ? { ...measureInput, bars: tradingDaysBetween(measureInput.date1, measureInput.date2) }
        : null,
    [measureInput],
  )
  // Read-only horizon boxes (a flat call's 5d / 10d / 21d), each with its span.
  const staticMeasures = useMemo<StaticMeasure[]>(
    () =>
      (staticInput ?? []).map((s) => ({
        ...s,
        bars: tradingDaysBetween(s.date1, s.date2),
      })),
    [staticInput],
  )
  const lastDate = candles.data?.length ? candles.data[candles.data.length - 1].time.slice(0, 10) : null
  // Frame the entry → resolved (single) or entry → furthest horizon (flat).
  const focusRange = useMemo(() => {
    if (measureInput) return { x1: measureInput.date1, x2: measureInput.date2 }
    if (staticInput && staticInput.length) {
      const x2 = staticInput.reduce((m, s) => (s.date2 > m ? s.date2 : m), staticInput[0].date2)
      return { x1: staticInput[0].date1, x2 }
    }
    // a pattern: from its first swing to the latest bar (the projection sits in
    // the empty bars past it)
    if (patternStart && lastDate) return { x1: patternStart, x2: lastDate }
    return null
  }, [measureInput, staticInput, patternStart, lastDate])

  // The height the card may use: from its top down to the pop-up's bottom
  // padding, so the whole chart (tools, indicator panes, range row) fits the
  // window without scrolling. Re-read on resize / rotation.
  const wrap = useRef<HTMLDivElement>(null)
  const [fitTo, setFitTo] = useState<number | null>(null)
  useLayoutEffect(() => {
    const read = () => {
      const el = wrap.current
      if (!el) return
      const vh = window.visualViewport?.height ?? window.innerHeight
      const bottom = window.innerWidth < 640 ? 8 + 8 : 16 + 12 // outer margin + body padding
      setFitTo(Math.max(360, Math.floor(vh - el.getBoundingClientRect().top - bottom)))
    }
    read()
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])

  return (
    <>
    {note}
    <div ref={wrap}>
      <StockPriceChart
        candles={candles.data}
        fills={[]}
        loading={candles.data === null && !candles.error}
        title={displayCode(code)}
        timeframe={tf}
        visibleFrom={visibleFrom}
        zoomable
        // daily / weekly fit the range on open (a pre-drawn measure frames itself instead)
        fitInitial={!intraday && !focusRange}
        simple={compact}
        markExtendedHours={useExt}
        fairValue={valuation.data?.oracle_value ?? null}
        costBasis={pos && pos.qty && pos.cost_price ? { price: pos.cost_price, qty: pos.qty, last: lastPx } : null}
        alerts={alertsFor(code)}
        alertCode={code}
        maximizable
        actionsBelow
        drawingsCode={code}
        initialMeasure={measure}
        staticMeasures={staticMeasures}
        pattern={pattern ?? null}
        tradeDefault={trade ?? null}
        focusRange={focusRange}
        heightClass={compact ? 'h-[20rem]' : 'h-[34rem]'}
        fitTo={fitTo}
        actions={
          <TimeframeRange
            tf={tf}
            onTf={changeTf}
            presets={tfPresets}
            rangeLabel={rangeLabel}
            onRange={setRangeLabel}
            options={TF_OPTIONS}
            extra={intraday ? <ExtHoursToggle on={extHours} onToggle={setExtHours} /> : undefined}
          />
        }
      />
      {candles.error && <ErrorNote onRetry={candles.refresh} className="mt-2">Chart: {candles.error}</ErrorNote>}
    </div>
    </>
  )
}

export function StockChartModal({
  target,
  onClose,
}: {
  target: StockChartTarget | null
  onClose: () => void
}) {
  return (
    <Modal
      open={target != null}
      onClose={onClose}
      title={target ? displayCode(target.code) : ''}
      subtitle={target?.subtitle ?? 'Daily candlesticks'}
      width="max-w-7xl"
      dense
    >
      {target && (
        <StockChartBody
          key={`${target.code}:${target.measure?.date1 ?? ''}:${target.measure?.date2 ?? ''}:${
            target.staticMeasures?.map((s) => `${s.date1}-${s.date2}`).join(',') ?? ''
          }:${target.pattern?.pattern ?? ''}`}
          code={target.code}
          measureInput={target.measure ?? null}
          staticInput={target.staticMeasures ?? null}
          pattern={target.pattern}
          note={target.note}
          trade={target.trade ?? null}
        />
      )}
    </Modal>
  )
}
