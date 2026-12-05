import { useSyncExternalStore } from 'react'
import type { CandlePoint, ScanBar, Timeframe } from '../types'

// The snapshot a chart hands to the Chart Scan page: the EXACT OHLC bars it
// drew (not a raster). Kept at module scope + mirrored to sessionStorage so it
// survives the navigation from Backtest → #/chart-scan and a reload. The scan
// page re-renders a pixel-faithful chart from these bars and annotates the
// pattern matches the detector finds — accurate, because it reads real data.

export interface ChartScanSnapshot {
  code: string
  title: string
  timeframe: 'DAY' | 'WEEK'
  bars: ScanBar[]
  createdAt: number
  /** When sent from a SELECTED backtest trade: the trade's window, so the scan
   *  page can focus on just the patterns inside the trade (entry → exit). */
  focus?: { x1: string; x2: string; label: string } | null
}

const KEY = 'chartscan.snapshot.v1'

function load(): ChartScanSnapshot | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as ChartScanSnapshot) : null
  } catch {
    return null
  }
}

let snapshot: ChartScanSnapshot | null = load()
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

export function setChartScanSnapshot(snap: ChartScanSnapshot) {
  snapshot = snap
  try {
    sessionStorage.setItem(KEY, JSON.stringify(snap))
  } catch {
    // best-effort — a large series may exceed the sessionStorage quota; the
    // in-memory copy still drives the page for this navigation.
  }
  emit()
}

export function clearChartScanSnapshot() {
  snapshot = null
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  emit()
}

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function useChartScanSnapshot(): ChartScanSnapshot | null {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
}

// ---- capture helper ----------------------------------------------------------

/** ISO-week resample (dated at the last day) — mirrors Charts.tsx so a WEEK
 *  chart scans the same weekly bars it displays. */
function weekly(rows: ScanBar[]): ScanBar[] {
  const out: ScanBar[] = []
  let key = ''
  for (const b of rows) {
    const d = new Date(b.date + 'T00:00:00Z')
    const day = (d.getUTCDay() + 6) % 7
    const thu = new Date(d)
    thu.setUTCDate(d.getUTCDate() - day + 3)
    const wk = `${thu.getUTCFullYear()}-${Math.ceil(
      ((+thu - +new Date(Date.UTC(thu.getUTCFullYear(), 0, 1))) / 86_400_000 + 1) / 7,
    )}`
    if (wk === key && out.length) {
      const last = out[out.length - 1]
      last.h = Math.max(last.h, b.h)
      last.l = Math.min(last.l, b.l)
      last.c = b.c
      last.date = b.date
    } else {
      key = wk
      out.push({ ...b })
    }
  }
  return out
}

/** Turn a chart's CandlePoint series into the exact bars it draws: clean OHLC,
 *  resample WEEK, then drop warm-up history before `visibleFrom` — so the scan
 *  sees the same candles the user is looking at. */
export function candlesToScanBars(
  candles: CandlePoint[] | null,
  timeframe: Timeframe,
  visibleFrom?: string | null,
): ScanBar[] {
  let rows: ScanBar[] = (candles ?? [])
    .filter((c) => c.open != null && c.high != null && c.low != null && c.close != null)
    .map((c) => ({
      date: c.time,
      o: c.open as number,
      h: c.high as number,
      l: c.low as number,
      c: c.close as number,
    }))
  if (timeframe === 'WEEK') rows = weekly(rows)
  if (visibleFrom) rows = rows.filter((r) => r.date >= visibleFrom)
  return rows
}
