import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { WATCHLISTS_CHANGED, getAlerts, getChartDrawings, getWatchlists } from '../api/client'
import type { Alert, ChartDrawing, WatchlistGroup } from '../types'
import { onLevelAdded } from '../lib/chartEvents'
import { usePolling } from './usePolling'

export interface TickerTags {
  watchlists: string[] // watchlist group names this code belongs to
  hasAlert: boolean // a price reminder is set on this code
  drawings: number // levels / trend lines you drew on this ticker's chart
}

const EMPTY: TickerTags = { watchlists: [], hasAlert: false, drawings: 0 }
const NO_ALERTS: Alert[] = []

interface TagsCtx {
  tagsFor: (code: string) => TickerTags
  /** The price alerts on one ticker — from the same list the bell chips use,
   *  so a chart that draws them costs no extra moomoo call. */
  alertsFor: (code: string) => Alert[]
  /** The lines / trend lines saved on one ticker's chart. */
  drawingsFor: (code: string) => ChartDrawing[]
  ready: boolean
  /** All custom watchlist group names (for the "Add to Watchlist" picker). */
  groupNames: string[]
  /** Call after drawing or deleting on a chart so the glyph appears at once
   *  instead of on the next poll. */
  refreshDrawings: () => void
  /** Call after adding/removing a ticker so the star + picker update at once. */
  refreshWatchlists: () => void
  /** Re-read the alert list after a chart edits one — without blanking it. */
  refreshAlerts: () => void
}

const Context = createContext<TagsCtx>({
  tagsFor: () => EMPTY,
  alertsFor: () => NO_ALERTS,
  drawingsFor: () => [],
  ready: false,
  groupNames: [],
  refreshDrawings: () => {},
  refreshWatchlists: () => {},
  refreshAlerts: () => {},
})

/**
 * Shared source for "is this ticker in a watchlist / does it have an alert"
 * chips. Fetched ONCE here (both sources are read-only and cached server-side)
 * and consumed by every stock table via `useTickerTags()`. Codes are moomoo
 * codes ("US.NVDA"); comparison is case-insensitive.
 */
export function TickerTagsProvider({ children }: { children: React.ReactNode }) {
  const alerts = usePolling(getAlerts, 300_000)
  // Watchlists + drawings use an imperative refresh (not usePolling): the
  // "Add to Watchlist" control and the chart drawing tool call these the moment
  // you change something, and usePolling blanks its data on a refetch, which
  // would flicker every glyph off.
  const [watchlists, setWatchlists] = useState<WatchlistGroup[] | null>(null)
  const refreshWatchlists = useCallback(() => {
    getWatchlists()
      .then(setWatchlists)
      .catch(() => {})
  }, [])
  const [drawings, setDrawings] = useState<ChartDrawing[] | null>(null)
  const refreshDrawings = useCallback(() => {
    getChartDrawings()
      .then(setDrawings)
      .catch(() => {})
  }, [])
  useEffect(() => {
    refreshWatchlists()
    refreshDrawings()
    const t = window.setInterval(() => {
      refreshWatchlists()
      refreshDrawings()
    }, 300_000)
    // any list edit anywhere (Ideas, Health, a star, a move) re-reads the
    // lists, so every ★ shows solid / hollow at once
    window.addEventListener(WATCHLISTS_CHANGED, refreshWatchlists)
    return () => {
      window.clearInterval(t)
      window.removeEventListener(WATCHLISTS_CHANGED, refreshWatchlists)
    }
  }, [refreshWatchlists, refreshDrawings])

  const byCode = useMemo(() => {
    const map = new Map<string, TickerTags>()
    const get = (code: string): TickerTags => {
      const key = code.toUpperCase()
      let t = map.get(key)
      if (!t) {
        t = { watchlists: [], hasAlert: false, drawings: 0 }
        map.set(key, t)
      }
      return t
    }
    for (const g of watchlists ?? []) {
      for (const it of g.items) {
        if (it.code) get(it.code).watchlists.push(g.name)
      }
    }
    for (const a of alerts.data ?? []) {
      if (a.code) get(a.code).hasAlert = true
    }
    for (const d of drawings ?? []) {
      if (d.code) get(d.code).drawings += 1
    }
    return map
  }, [watchlists, alerts.data, drawings])

  const alertsByCode = useMemo(() => {
    const map = new Map<string, Alert[]>()
    for (const a of alerts.data ?? []) {
      if (!a.code) continue
      const key = a.code.toUpperCase()
      map.set(key, [...(map.get(key) ?? []), a])
    }
    return map
  }, [alerts.data])

  const drawingsByCode = useMemo(() => {
    const map = new Map<string, ChartDrawing[]>()
    for (const d of drawings ?? []) {
      if (!d.code) continue
      const key = d.code.toUpperCase()
      map.set(key, [...(map.get(key) ?? []), d])
    }
    return map
  }, [drawings])

  // a source's level chip just set an alert / saved a line: show it everywhere now
  const refreshAlertsNow = alerts.refresh
  useEffect(
    () => onLevelAdded(({ what }) => (what === 'alert' ? void refreshAlertsNow() : refreshDrawings())),
    [refreshAlertsNow, refreshDrawings],
  )

  const groupNames = useMemo(() => (watchlists ?? []).map((g) => g.name), [watchlists])

  const value = useMemo<TagsCtx>(
    () => ({
      tagsFor: (code: string) => byCode.get(code.toUpperCase()) ?? EMPTY,
      alertsFor: (code: string) => alertsByCode.get(code.toUpperCase()) ?? NO_ALERTS,
      drawingsFor: (code: string) => drawingsByCode.get(code.toUpperCase()) ?? [],
      ready: watchlists != null || alerts.data != null,
      groupNames,
      refreshDrawings,
      refreshWatchlists,
      refreshAlerts: () => void alerts.refresh(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byCode, alertsByCode, drawingsByCode, watchlists, alerts.data, groupNames, refreshDrawings, refreshWatchlists],
  )

  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useTickerTags(): TagsCtx {
  return useContext(Context)
}
