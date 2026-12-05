import { useEffect, useMemo, useState } from 'react'
import {
  getComparePrices,
  getQuotes,
  getStockMetrics,
  getStockQuality,
  lookupValuations,
  type ComparePrices,
} from '../../api/client'
import { BENCH, statsOf, windowOf, type WindowStats } from '../../lib/compare'
import { metricDef, metricNumber, metricValue, type MetricMap } from '../../lib/profileMetrics'
import type { Quote, StockQuality, Valuation } from '../../types'

export type StockData = { q: Quote | null; so: StockQuality | null; mm: MetricMap | null }

/** Every metric the page reads from ValueSource (the rest come from the quote). */
const SO_IDS = ['fpe', 'peg', 'ps', 'pfcf', 'proj_rev', 'proj_eps', 'rev1', 'rev5', 'eps5', 'gm', 'om', 'nm', 'roic', 'de', 'cr', 'z', 'payout']

/** Everything the Compare page shows, loaded once per ticker set and shared by
 *  every section: weekly prices (saved cache), quote + ValueSource + moomoo
 *  metrics, and fair value. `num` / `text` read one metric for one ticker,
 *  including the page's own: 'fv' (gap to fair value), 'ret' / 'dd' (the
 *  window's yearly return and worst drop). */
export function useCompareData(codes: string[], years: number, reload: number, divs = true) {
  const [prices, setPrices] = useState<ComparePrices | null>(null)
  const [priceErr, setPriceErr] = useState<string | null>(null)
  // a new set's prices are on the way: the chart keeps the old lines under a spinner
  const [pricesPending, setPricesPending] = useState(true)
  const [stock, setStock] = useState<Record<string, StockData> | null>(null)
  const [vals, setVals] = useState<Record<string, Valuation> | null>(null)
  const key = codes.join(',')

  useEffect(() => {
    let alive = true
    setPriceErr(null)
    setPricesPending(true)
    const all = codes.includes(BENCH) ? codes : [...codes, BENCH]
    getComparePrices(all)
      .then((d) => alive && setPrices(d))
      .catch((e: Error) => alive && setPriceErr(e.message))
      .finally(() => alive && setPricesPending(false))
    return () => {
      alive = false
    }
  }, [key, reload]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let alive = true
    setStock(null)
    setVals(null)
    lookupValuations(codes)
      .then((v) => alive && setVals(v))
      .catch(() => alive && setVals({}))
    ;(async () => {
      const quotes = await getQuotes(codes).catch(() => [] as Quote[])
      const out: Record<string, StockData> = {}
      await Promise.all(
        codes.map(async (c) => {
          const so = (await getStockQuality(c).catch(() => ({ q: null }))).q
          // moomoo's own figures fill whatever ValueSource hasn't captured
          const gaps = SO_IDS.some((id) => {
            const m = metricDef(id)
            return !!m?.so && (so?.metrics[m.so]?.v == null || so?.metrics[m.so]?.v === '')
          })
          const mm = gaps ? await getStockMetrics(c).catch(() => null) : null
          out[c] = { q: quotes.find((q) => q.code === c) ?? null, so, mm }
        }),
      )
      if (alive) setStock(out)
    })()
    return () => {
      alive = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  // the lines every chart and stat reads: price only, or with dividends
  // reinvested (the total return) where they've been read
  const series = useMemo(() => {
    const out: Record<string, { points: [string, number][]; withDivs: boolean }> = {}
    for (const [c, s] of Object.entries(prices?.series ?? {})) {
      const tr = divs && s.tr && s.tr.length === s.points.length ? s.tr : null
      out[c] = { points: tr ? s.points.map(([d], i) => [d, tr[i]] as [string, number]) : s.points, withDivs: !!tr }
    }
    return out
  }, [prices, divs])
  const stats = useMemo(() => {
    const out: Record<string, WindowStats> = {}
    for (const [c, s] of Object.entries(series)) {
      const st = statsOf(c, windowOf(s.points, years), years)
      if (st) out[c] = st
    }
    return out
  }, [series, years])

  const num = (c: string, id: string): number | null => {
    if (id === 'fv') return vals?.[c]?.discount_pct ?? null
    if (id === 'ret') return stats[c]?.cagr ?? stats[c]?.total ?? null
    if (id === 'dd') return stats[c]?.maxDD ?? null
    const d = stock?.[c]
    const m = metricDef(id)
    return d?.q && m ? metricNumber(m, d.q, d.so, d.mm) : null
  }
  const text = (c: string, id: string): string | null => {
    const d = stock?.[c]
    const m = metricDef(id)
    return d?.q && m ? (metricValue(m, d.q, d.so, d.mm)?.text ?? null) : null
  }
  return { prices, series, pricesPending, priceErr, stock, vals, stats, num, text, ready: stock != null && vals != null }
}
