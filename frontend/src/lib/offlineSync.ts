import { useEffect, useState } from 'react'
import {
  getBacktestStatsByStock,
  getBounceShapeStats,
  getBounceShapes,
  getChartDrawings,
  getConsensus,
  getDiscordNotes,
  getLesson,
  getLessons,
  getMailBriefs,
  getNews,
  getNewsletters,
  getNotes,
  getPatternExitStats,
  getPatterns,
  getPositions,
  getSavedBacktests,
  getSignalRecord,
  getSourceCalls,
  getSourceScoreboard,
  getStockNews,
  getStrategies,
  getTechSignals,
  getTradeChances,
  getValuation,
  getValuationHistory,
  getValuationSummary,
  getValuations,
  getVideoNotes,
  getWatchlists,
  getTraderBoard,
  getTraderPicks,
  getSocialPosts,
  getAskRecent,
  getAskHistory,
  getQmiResults,
  getQmiStored,
  getSignalEvidence,
  getStockQuality,
  getEarningsTrack,
  getStockExtras,
  getStockInfo,
} from '../api/client'

/* Save the reading material for offline BEFORE it's needed.
 *
 * The service worker caches a content read as it passes through (see
 * CONTENT_PATHS in public/sw.js) — but only reads that actually happen. Left
 * at that, offline only had the pages you'd happened to open while the PC was
 * up, and an Insight summary you never opened was simply not there on the
 * train. So while the PC is reachable this walks the same reads the pages make
 * and lets the worker save each one.
 *
 * It calls the SAME client functions with the SAME arguments the pages use,
 * because the cache is keyed by the exact URL: `/news?limit=40` saved here is
 * what the News page asks for offline. A getter called here with different
 * arguments would save a copy nothing ever reads.
 *
 * Two tiers, by how fast they change and how much they cost:
 *   LIGHT — the global pages (Insight, Discord, News, Mail, Learn list, Notes,
 *     Fair Value, Signals, Source Accuracy, Backtests…). Every 30 min.
 *   DEEP — per-item detail: every lesson, plus each watchlist / held ticker's
 *     fair value, measured win rate, chart levels and end-of-day chart signals,
 *     and for HELD tickers the
 *     news and source calls. Every 6 h. Per-stock news does a live pull, so it
 *     stays on held names rather than all ~100 watchlist tickers.
 *
 * Nothing here is a price — see the CONTENT_PATHS note in sw.js. Only runs in
 * the built app with a worker in control: without one there's nowhere to save
 * to, and it would just be load on the PC. */

const KEY = 'pwa.offlineSync'
const LIGHT_MS = 30 * 60 * 1000
const DEEP_MS = 6 * 60 * 60 * 1000
const CONCURRENCY = 3

export type OfflineSyncState = {
  lightAt: number
  deepAt: number
  saved: number
  failed: number
}

const EMPTY: OfflineSyncState = { lightAt: 0, deepAt: 0, saved: 0, failed: 0 }

export function offlineSyncState(): OfflineSyncState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null') as OfflineSyncState | null
    if (v && typeof v.lightAt === 'number') return { ...EMPTY, ...v }
  } catch {
    // absent or blocked — treat as never synced
  }
  return EMPTY
}

function save(state: OfflineSyncState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // storage blocked — the sync still ran, it just can't remember when
  }
}

let running: Promise<void> | null = null
let progress: { done: number; total: number } | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Wait for a quiet moment: the walk is ~1,000 small reads, and on a phone it
 *  must never compete with the page being scrolled or tapped. */
const idle = () =>
  new Promise<void>((resolve) => {
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
    if (ric) ric(() => resolve(), { timeout: 2000 })
    else window.setTimeout(resolve, 60)
  })

/** Run jobs a few at a time, each in an idle moment; each one's failure is
 *  counted, never thrown. */
async function pool(jobs: (() => Promise<unknown>)[]): Promise<{ ok: number; failed: number }> {
  let next = 0
  let ok = 0
  let failed = 0
  progress = { done: 0, total: (progress?.total ?? 0) + jobs.length }
  emit()
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++]
      await idle()
      try {
        await job()
        ok++
      } catch {
        failed++
      }
      if (progress) progress = { ...progress, done: progress.done + 1 }
      emit()
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return { ok, failed }
}

/** Images inside notes are referenced by URL in the note text; fetch them so
 *  the worker saves them too, or an offline note shows broken pictures. */
function mediaUrls(rows: unknown, prefix: string): string[] {
  const found = JSON.stringify(rows ?? '').match(new RegExp(`${prefix}/[^"\\\\)\\s]+`, 'g'))
  return [...new Set(found ?? [])]
}

const fetchMedia = (url: string) => () =>
  fetch(url).then((r) => {
    if (!r.ok) throw new Error(String(r.status))
  })

async function runSync(force: boolean): Promise<void> {
  const state = offlineSyncState()
  const now = Date.now()
  const doLight = force || now - state.lightAt >= LIGHT_MS
  const doDeep = force || now - state.deepAt >= DEEP_MS
  if (!doLight && !doDeep) return
  // PC first. With it asleep the worker would answer each read from its OWN
  // saved copy after 2.5 s — counted here as "saved", and stamped as a fresh
  // sync. One honest probe up front keeps that from ever happening.
  try {
    const res = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (!res.ok) return
  } catch {
    return
  }

  let ok = 0
  let failed = 0
  const tally = (r: { ok: number; failed: number }) => {
    ok += r.ok
    failed += r.failed
  }

  // LIGHT. The three whose results feed the media / deep passes are kept.
  let discord: unknown = null
  let notes: unknown = null
  let lessons: { id: number }[] = []
  let watchlists: { items: { code: string }[] }[] = []
  if (doLight || doDeep) {
    tally(
      await pool([
        () => getVideoNotes(),
        () => getDiscordNotes().then((r) => (discord = r)),
        () => getNews(40),
        () => getMailBriefs(),
        () => getLessons().then((r) => (lessons = r)),
        () => getNewsletters(),
        () => getConsensus(),
        () => getSourceCalls(),
        () => getSourceScoreboard(),
        () => getPatterns(),
        () => getBounceShapes(),
        () => getBounceShapeStats(),
        () => getNotes().then((r) => (notes = r)),
        () => getValuations(),
        () => getValuationSummary(),
        () => getSavedBacktests(),
        () => getStrategies(),
        () => getWatchlists().then((r) => (watchlists = r)),
        () => getTradeChances(true),
        () => getTradeChances(false),
        () => getSignalRecord(),
        () => getPatternExitStats(),
        () => getChartDrawings(),
        // added 2026-10-16 - all SQLite reads, no moomoo calls
        () => getTraderBoard('mentor'),
        () => getTraderPicks('mentor'),
        () => getSocialPosts('TrendFeed', 45),
        () => getAskRecent(8),
        () => getQmiResults(),
        () => getSignalEvidence(),
      ]),
    )
    tally(
      await pool(
        [...mediaUrls(discord, '/api/discord_media'), ...mediaUrls(notes, '/api/note_media')].map(
          fetchMedia,
        ),
      ),
    )
    // A pass that reached nothing (PC asleep mid-way) must not stamp itself as
    // done, or offline would sit on stale copies for the next 30 minutes.
    if (ok > 0) state.lightAt = Date.now()
  }

  if (doDeep && ok > 0) {
    const held = new Set<string>()
    for (const acct of ['paper', 'real'] as const) {
      try {
        for (const p of await getPositions(acct)) held.add(p.code)
      } catch {
        // real account offline / not logged in — held names just come from paper
      }
    }
    const watched = new Set(watchlists.flatMap((g) => g.items.map((i) => i.code)))
    const codes = [...new Set([...held, ...watched])]
    const before = ok
    tally(
      await pool([
        ...lessons.map((l) => () => getLesson(l.id)),
        ...codes.flatMap((c) => [
          () => getValuation(c),
          () => getValuationHistory(c),
          () => getBacktestStatsByStock(c),
          () => getChartDrawings(c),
          // Cache-only (no fetch) — never spends the moomoo history quota.
          // The stock page's card falls back to exactly this read offline.
          () => getTechSignals([c]),
          // stored-only reads (no moomoo): ValueSource quality, the earnings
          // record, saved Morningstar / ratings checks, Ask answers, QMI
          () => getStockQuality(c),
          () => getEarningsTrack(c, false),
          () => getStockExtras(c),
          () => getAskHistory(c),
          () => getQmiStored(c),
        ]),
        // a profile snapshot for what you HOLD (one moomoo quote read each; never
        // candles, which could spend the history quota) - shown stamped offline
        ...[...held].map((c) => () => getStockInfo(c)),
        // saved news only: the offline copy must not search moomoo for every held name
        ...[...held].flatMap((c) => [() => getStockNews(c, 12, false), () => getSourceCalls({ code: c })]),
      ]),
    )
    if (ok > before) state.deepAt = Date.now()
  }

  save({ ...state, saved: ok, failed })
}

/** Start a sync if one is due (or `force`); joins one already running. */
export function syncOffline(force = false): Promise<void> {
  if (!running) {
    running = runSync(force).finally(() => {
      running = null
      progress = null
      emit()
    })
    emit()
  }
  return running
}

/** Keep the offline copy topped up: shortly after load, whenever the app comes
 *  back to the foreground, and every 10 min while open. Each kick is cheap —
 *  runSync returns at once unless a tier is due. */
export function startOfflineSync() {
  if (!import.meta.env.PROD || typeof window === 'undefined') return
  const kick = () => {
    if (!document.hidden && canSyncOffline()) void syncOffline()
  }
  // After load, and after the worker's own precache top-up has had a head start.
  window.addEventListener('load', () => setTimeout(kick, 8000))
  document.addEventListener('visibilitychange', kick)
  window.setInterval(kick, 10 * 60 * 1000)
}

/** Can a sync save anything? Built app, worker in control, tab visible. */
export function canSyncOffline(): boolean {
  return (
    import.meta.env.PROD &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    !!navigator.serviceWorker.controller
  )
}

/** For the More page: what's saved, and the live progress of a running sync. */
export function useOfflineSync() {
  const [, tick] = useState(0)
  useEffect(() => {
    const cb = () => tick((n) => n + 1)
    listeners.add(cb)
    return () => {
      listeners.delete(cb)
    }
  }, [])
  return { state: offlineSyncState(), running: !!running, progress }
}
