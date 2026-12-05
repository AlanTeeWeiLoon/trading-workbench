/* Trading Workbench — offline cache.
 *
 * Why this exists: the backend (and OpenD) live on the PC, so when the PC
 * sleeps the phone has nothing to talk to. The READING material — Insight
 * summaries, Discord digests, News, Mail digests, Learn lessons — is stored
 * text that doesn't need OpenD at all, so it's cached here and served when the
 * PC is unreachable.
 *
 * Deliberately NOT cached: quotes, positions, P&L, candles, tasks — anything
 * live. Stale prices shown as if current would be worse than showing nothing.
 *
 * The app shell is PRECACHED rather than cached as you browse, because runtime
 * caching can't work here: the first visit fetches index.html's JS/CSS before
 * this worker controls the page (never intercepted, never cached), and every
 * route is a lazy chunk that would only be cached if you'd opened that exact
 * page online. Either gap renders a blank screen offline.
 *
 * But the precache is SPLIT, and that split matters more than it looks:
 *   - CRITICAL (index.html + the entry JS/CSS + its preloaded chunks, ~1 MB) is
 *     fetched inside `install`. Small and quick, so the install can't be killed
 *     part-way. An install that fails leaves NO active worker at all, and then
 *     an offline navigation isn't handled by us — the phone just shows Safari's
 *     "the server stopped responding". Downloading all 131 files (6.4 MB) here,
 *     over a Tailscale tunnel on mobile, is exactly how that happens.
 *   - REST (the per-route chunks) is filled in the background AFTER activation,
 *     a few at a time, and can be re-driven by the page. A slow or interrupted
 *     network then degrades how much is available offline instead of leaving
 *     nothing installed.
 *
 * The lists are generated at build time from dist/ (scripts/gen-sw-manifest.mjs)
 * because the filenames are content-hashed; VERSION is derived from them, so a
 * new build gets a fresh cache and triggers the in-app update prompt.
 */
const VERSION = '__SW_VERSION__'
const SHELL = `shell-${VERSION}`
/* Deliberately NOT version-scoped, unlike the shell.
 *
 * The shell must be replaced wholesale on a new build (its filenames are
 * content-hashed), but the saved reading material is just JSON and has nothing
 * to do with which build fetched it. Naming it content-${VERSION} meant every
 * rebuild dropped it, so each deploy silently left you with no offline content
 * until you'd browsed every page online again. Bump this by hand only if the
 * cached shape itself changes. */
const CONTENT = 'content-v1'

/** Build-time manifests (replaced by scripts/gen-sw-manifest.mjs). */
const CRITICAL = ['__SW_CRITICAL__']
const REST = ['__SW_REST__']

/* Stored material that doesn't need the PC to stay meaningful — safe to serve
 * from cache offline. Anything that is a PRICE (quotes, positions, P&L, orders,
 * candles, alerts, the stock_info quote) stays out: a stale price shown as if
 * current is worse than none. Everything here is either text that was written
 * once (summaries, notes, lessons), a measured result (backtests, win rates),
 * your own setup (watchlists, drawings, tracked signals), or a slow-moving read
 * (fundamentals, earnings dates, the end-of-day chart signals) that carries its
 * own date. Most of it is also pre-downloaded by lib/offlineSync.ts, so it's
 * there offline without having opened each page first. */
const CONTENT_PATHS = [
  '/api/video_notes',
  '/api/discord_notes',
  '/api/discord_media',
  '/api/news',
  '/api/mail_briefs',
  '/api/lessons',
  '/api/newsletters',
  '/api/source_calls',
  '/api/insight/consensus',
  '/api/patterns',
  '/api/bounce_shapes',
  '/api/notes',
  '/api/note_media',
  '/api/valuation',
  '/api/backtests',
  '/api/backtest_stats',
  '/api/pattern_exit_stats',
  '/api/strategies',
  '/api/watchlists',
  '/api/chart_drawings',
  '/api/trade_chances',
  '/api/tech_signals',
  '/api/earnings',
  '/api/financials',
  '/api/screener/presets',
  '/api/settings',
  // added 2026-10-16: more stored material to read offline
  '/api/social', // TrendFeed posts + their images
  '/api/trader', // Mentor: trades, blurred picks, trade charts (cached bars)
  '/api/trader_media',
  '/api/ask', // Ask / Lens answers already given (recent, per stock, each answer)
  '/api/qmi', // QMI results, per-stock stored checks, the Buy Zone record
  '/api/extras', // saved Morningstar / short interest / ratings / business checks (each dated)
  '/api/market_extras',
  '/api/news/stock',
  '/api/signal_evidence',
  '/api/order_plans', // your trade journal
  '/api/themes', // catalogue, why lines, peers, momentum (live levels → dated by the banner)
  '/api/core_score',
]

const isContent = (url) =>
  CONTENT_PATHS.some((p) => url.pathname === p || url.pathname.startsWith(p + '/'))

/* SNAPSHOTS - the price data you last viewed, kept so a page still has its
 * numbers offline. Unlike CONTENT these ARE prices, so the rule is different:
 * the page always says so - every saved copy carries X-Saved-At, and the app
 * stamps it "Saved 4:05 PM · not live" wherever it shows one (lib/pwa.ts).
 * Saved only as you browse (never pre-downloaded: candles could spend the
 * moomoo history quota), and capped at SNAPSHOT_MAX reads, oldest dropped. */
const SNAPSHOT = 'snapshot-v1'
const SNAPSHOT_MAX = 150
const SNAPSHOT_PATHS = [
  '/api/stock_info',
  '/api/candles',
  '/api/quotes',
  '/api/positions',
  '/api/account_summary',
  '/api/pnl_curve',
  '/api/orders',
  '/api/ledger',
  '/api/trades',
  '/api/cash_flow',
  '/api/alerts',
  '/api/signal_summary',
  '/api/stock_metrics', // Key Metrics from moomoo (returns are price-derived)
  '/api/managed_exits',
  '/api/trade_review',
  '/api/industries',
  '/api/tasks',
]
const isSnapshot = (url) =>
  SNAPSHOT_PATHS.some((p) => url.pathname === p || url.pathname.startsWith(p + '/'))

/** Store a copy stamped with when it was saved (X-Saved-At, ms). */
async function storeCopy(cache, request, res) {
  const headers = new Headers(res.headers)
  headers.set('X-Saved-At', String(Date.now()))
  const body = await res.blob()
  await cache.put(request, new Response(body, { status: res.status, statusText: res.statusText, headers }))
}

/** Keep the snapshot cache to SNAPSHOT_MAX entries (oldest saved first out). */
async function trimSnapshots(cache) {
  const keys = await cache.keys()
  if (keys.length <= SNAPSHOT_MAX) return
  const dated = await Promise.all(
    keys.map(async (k) => {
      const r = await cache.match(k)
      return { k, at: Number(r?.headers.get('X-Saved-At') || 0) }
    }),
  )
  dated.sort((a, b) => a.at - b.at)
  await Promise.all(dated.slice(0, keys.length - SNAPSHOT_MAX).map((d) => cache.delete(d.k)))
}

/* How long to wait for the PC before falling back to the cache.
 *
 * This is the whole trick, and it's why "offline mode" kept failing while the
 * cache was provably full: when the PC is asleep the PHONE IS STILL ONLINE.
 * The request doesn't fail — it's routed into the tailnet and simply hangs
 * until TCP gives up, around 75 seconds. Safari abandons the navigation at
 * ~30s and shows "the server stopped responding", so the catch() that serves
 * the cached page never ran. navigator.onLine is true throughout, which is
 * also why the offline banner never appeared.
 *
 * So don't wait for a failure that takes too long to arrive: give the PC a
 * short window, then serve what we saved. */
const NAV_TIMEOUT_MS = 2500
/** With a saved copy in hand — bail out fast so offline feels instant. */
const CONTENT_TIMEOUT_MS = 2500
/** Nothing saved yet — wait properly; a slow answer beats an error. */
const CONTENT_COLD_TIMEOUT_MS = 15000
/* A build asset that ISN'T in the cache (see cacheFirst).
 *
 * This path had no timeout at all, which made it the slowest way to fail in
 * the whole app. Every route is a lazy chunk, so a cache miss with the PC
 * asleep didn't fail — it hung the full ~75 s TCP give-up, and only then
 * rejected the dynamic import.
 *
 * There's no cached copy to fall back to here, so we can't bail out at 2.5 s
 * the way the navigation path does: giving up early just means failing early.
 * The window is CONTENT_COLD_TIMEOUT_MS for the same reason that one is long
 * — nothing saved, so wait properly — and it's still well inside the app's
 * own 20 s read timeout and Safari's ~30 s navigation limit. */
const ASSET_TIMEOUT_MS = CONTENT_COLD_TIMEOUT_MS

/* With a saved copy AND the PC known to be up, wait this long instead.
 *
 * The 2.5 s bail-out is right when the PC may be asleep, but wrong for the
 * endpoints that are legitimately slow while it's awake — the earnings week
 * takes ~4 s and one stock's earnings detail ~12 s (moomoo round-trips). Those
 * used to lose the race every time and quietly show the saved copy with the PC
 * sitting right there. So the worker remembers what the PC last did: answered
 * recently → wait it out; timed out more recently than it answered → bail fast. */
const CONTENT_UP_TIMEOUT_MS = 20000
const REACH_FRESH_MS = 60000
let lastReachAt = 0
let lastFailAt = 0
const markReached = () => {
  lastReachAt = Date.now()
}
const markFailed = () => {
  lastFailAt = Date.now()
}
const pcLooksUp = () => lastReachAt > lastFailAt && Date.now() - lastReachAt < REACH_FRESH_MS

const rejectAfter = (ms) =>
  new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))

/** Set once the browser refuses to store more; reported by STATUS. */
let quotaHit = false

/** Last-resort page, so a missing shell can never show a blank white screen. */
const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Offline</title><style>
html,body{margin:0;height:100%;background:#0f0f0e;color:#e7e5e4;
font:15px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}
div{height:100%;display:flex;flex-direction:column;align-items:center;
justify-content:center;gap:.5rem;padding:2rem;text-align:center}
b{font-size:17px}p{margin:0;color:#a8a29e;font-size:13px;max-width:22rem}
</style></head><body><div><b>Offline</b>
<p>The saved copy of the app isn't ready yet. Reconnect to the PC once while it's
awake, leave the app open for a few seconds, then this page will work offline.</p>
</div></body></html>`

const offlinePage = () =>
  new Response(OFFLINE_HTML, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })

/** Fetch a list into a cache, a few at a time, skipping what's already there.
 *  Individually tolerant: `cache.addAll` is all-or-nothing, so one 404 would
 *  discard the whole batch. */
async function fillCache(urls, cacheName, concurrency) {
  const cache = await caches.open(cacheName)
  let next = 0
  let stored = 0
  const worker = async () => {
    while (next < urls.length) {
      if (quotaHit) return // nothing more will fit; stop burning bandwidth
      const url = urls[next++]
      try {
        if (await cache.match(url, { ignoreVary: true })) continue
        const res = await fetch(new Request(url, { cache: 'reload' }))
        if (res && res.ok) {
          await cache.put(url, res)
          stored++
        }
      } catch (err) {
        // Out of storage is not a per-file problem — every remaining put will
        // fail the same way. Without this the fill silently re-downloads the
        // whole app on every load, saturating the link and starving the app's
        // own API requests.
        if (err && err.name === 'QuotaExceededError') {
          quotaHit = true
          return
        }
        // Unreachable asset — runtime caching can still pick it up later.
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  return stored
}

/* Which manifest entries are genuinely absent from the shell cache.
 *
 * Counting the cache's keys cannot answer this, and quietly gave the wrong
 * answer for both readers: the Tailscale/uvicorn hop can attach
 * `Vary: Accept-Encoding`, so the precache `put` (keyed by a bare URL string)
 * and a later runtime `put` (keyed by the page's own request) can occupy TWO
 * entries for ONE file. The total then drifts ABOVE the manifest length while
 * files are still missing — which is how the check page could report
 * "145 / 138" in green on a phone whose pages wouldn't open offline.
 *
 * So ask the question directly, per URL, with the same ignoreVary the read
 * path uses. ~140 indexed lookups, only on demand. */
async function missingFromShell() {
  const cache = await caches.open(SHELL)
  const out = []
  for (const url of [...CRITICAL, ...REST]) {
    if (!(await cache.match(url, { ignoreVary: true }))) out.push(url)
  }
  return out
}

/* A new build re-uses what the last one already downloaded.
 *
 * Every file under /assets/ is content-hashed: if its name is in the new
 * manifest AND in the old shell cache, the bytes are identical. So before
 * downloading anything, copy those across (a local cache-to-cache copy, no
 * network) — a typical code change then fetches only index.html and the few
 * chunks that actually changed, instead of the whole ~7 MB app again over the
 * phone's Tailscale link. Runs in `install`, while the old cache still exists
 * (`activate` deletes it). Files without a hash (index.html, the manifest,
 * icons) are never carried over — they're always fetched fresh. */
let lastInstall = { reused: 0, fetched: 0 }
async function reuseFromOld(urls) {
  const old = (await caches.keys()).filter((k) => k.startsWith('shell-') && k !== SHELL)
  if (!old.length) return 0
  const cache = await caches.open(SHELL)
  const olds = await Promise.all(old.map((k) => caches.open(k)))
  let n = 0
  for (const url of urls) {
    if (!url.startsWith('/assets/')) continue
    if (await cache.match(url, { ignoreVary: true })) continue
    for (const o of olds) {
      const hit = await o.match(url, { ignoreVary: true })
      if (hit) {
        await cache.put(url, hit)
        n++
        break
      }
    }
  }
  return n
}

self.addEventListener('install', (event) => {
  // CRITICAL only — see the header comment. Never the full 6.4 MB here.
  event.waitUntil(
    (async () => {
      try {
        lastInstall.reused = await reuseFromOld([...CRITICAL, ...REST])
      } catch {
        // out of space, or an old cache vanished mid-copy: just download instead
      }
      lastInstall.fetched = await fillCache(CRITICAL, SHELL, 4)
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys.filter((k) => k !== SHELL && k !== CONTENT && k !== SNAPSHOT).map((k) => caches.delete(k)),
      )
      await self.clients.claim()
    })(),
  )
  // Background top-up, deliberately outside waitUntil so it cannot fail
  // activation. The page re-drives it after load (FILL_CACHE) in case the
  // worker was stopped mid-way. Only what reuseFromOld couldn't copy is left.
  fillCache(REST, SHELL, 6).then((n) => (lastInstall.fetched += n))
})

self.addEventListener('message', (event) => {
  const data = event.data || {}
  // The page asks for the update to be applied (see lib/pwa.ts) rather than us
  // taking over mid-session and swapping code under a running app.
  if (data.type === 'SKIP_WAITING') self.skipWaiting()

  if (data.type === 'FILL_CACHE') {
    event.waitUntil(
      (async () => {
        await fillCache(CRITICAL, SHELL, 4)
        const stored = await fillCache(REST, SHELL, 6)
        // Report what's STILL missing, not just what we stored: the page uses
        // it to decide whether the top-up actually finished the job, and a
        // fill that was cut short must not be able to read as complete.
        const missing = await missingFromShell()
        event.ports?.[0]?.postMessage({
          type: 'FILLED',
          stored,
          version: VERSION,
          missing: missing.length,
          quotaHit,
        })
      })(),
    )
  }

  // Diagnostics for /sw-check.html — how much is actually cached.
  if (data.type === 'STATUS') {
    event.waitUntil(
      (async () => {
        const shell = await caches.open(SHELL)
        const content = await caches.open(CONTENT)
        const shellKeys = await shell.keys()
        const contentKeys = await content.keys()
        const hasIndex = !!(await shell.match('/index.html', {
          ignoreVary: true,
          ignoreSearch: true,
        }))
        const missing = await missingFromShell()
        event.ports?.[0]?.postMessage({
          type: 'STATUS',
          version: VERSION,
          hasIndex,
          // this build's install: files carried over from the last build vs downloaded
          lastInstall,
          quotaHit,
          shell: shellKeys.length,
          content: contentKeys.length,
          expected: CRITICAL.length + REST.length,
          // The number that actually decides whether pages open offline.
          // `shell` is kept alongside it, but only as a storage figure — it
          // counts entries, which is not the same as counting files.
          missing: missing.length,
          missingSample: missing.slice(0, 8),
          contentUrls: contentKeys.map((r) => new URL(r.url).pathname),
        })
      })(),
    )
  }
})

/** Mark a response as having come from the cache, so the app doesn't mistake a
 *  saved copy for a live one — it would otherwise stamp "last synced just now"
 *  and hide the offline banner while the PC is asleep. */
function tagCached(res) {
  const headers = new Headers(res.headers)
  headers.set('X-From-Cache', '1')
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

/* Freshest copy that can be had quickly, cached copy otherwise.
 *
 * This was stale-while-revalidate, which always returned the saved copy and
 * refreshed in the background — so with the PC right there answering in 30ms
 * you'd still read yesterday's summaries, and only see today's on the NEXT
 * open. For material that's rewritten every morning, being permanently one
 * launch behind is the wrong trade.
 *
 * The PC answers in milliseconds when it's up, so ask it first and only fall
 * back on the timeout. The windows differ by design: with a saved copy in hand
 * give up quickly (offline should feel instant), with nothing to show wait
 * properly, since a slow answer still beats an error. */
async function contentFirst(event, cacheName) {
  const request = event.request
  const cache = await caches.open(cacheName)
  const cached = await cache.match(request, { ignoreVary: true })
  // Started once and shared: if it loses the race below it keeps running, and a
  // late answer still refreshes the saved copy for next time instead of being
  // thrown away (which left slow endpoints permanently one visit behind).
  const network = fetch(request).then((res) => {
    // A 502/504 is `tailscale serve` answering for a backend that isn't there
    // — the PC is NOT up, and the saved copy beats that error page.
    if (res.status === 502 || res.status === 504) throw new Error('gateway')
    markReached()
    if (res.ok) {
      const copy = res.clone()
      event.waitUntil(
        storeCopy(cache, request, copy)
          .then(() => (cacheName === SNAPSHOT ? trimSnapshots(cache) : undefined))
          .catch(() => {}),
      )
    }
    return res
  })
  network.catch(() => {})
  const wait = !cached
    ? CONTENT_COLD_TIMEOUT_MS
    : pcLooksUp()
      ? CONTENT_UP_TIMEOUT_MS
      : CONTENT_TIMEOUT_MS
  try {
    return await Promise.race([network, rejectAfter(wait)])
  } catch {
    markFailed()
    return (
      (cached && tagCached(cached)) ||
      new Response(JSON.stringify({ detail: 'Not saved on this phone yet — open it once while the PC is on' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    )
  }
}

/** Hashed build assets are immutable — cache wins, no revalidation needed. */
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName)
  // ignoreVary: the Tailscale/uvicorn hop can attach `Vary: Accept-Encoding`,
  // and a precache entry stored by URL string carries different request
  // headers than the page's own fetch — without this the match silently misses.
  const hit = await cache.match(request, { ignoreVary: true })
  if (hit) return hit
  try {
    const res = await Promise.race([fetch(request), rejectAfter(ASSET_TIMEOUT_MS)])
    if (res && res.ok) cache.put(request, res.clone())
    return res
  } catch {
    return Response.error()
  }
}

// ---- phone push (backend: services/push_service.py) ----
// The payload is {title, body, url, tag}. A tap focuses an open app window
// (navigating it to the url) or opens one.
self.addEventListener('push', (event) => {
  let d = {}
  try {
    d = event.data ? event.data.json() : {}
  } catch {
    d = { title: 'Trading Workbench', body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    self.registration.showNotification(d.title || 'Trading Workbench', {
      body: d.body || '',
      tag: d.tag || undefined,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: d.url || '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin)
      if (win) return win.navigate(url).then((w) => (w || win).focus())
      return self.clients.openWindow(url)
    }),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // The page itself: network-first so a rebuild is picked up immediately,
  // falling back to the last good copy when the PC is unreachable. iOS
  // standalone mode doesn't always set mode === 'navigate', so check the
  // destination too.
  if (request.mode === 'navigate' || request.destination === 'document') {
    const isAppRoot = url.pathname === '/' || url.pathname === '/index.html'
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL)
        const cached = await cache.match(isAppRoot ? '/index.html' : url.pathname, {
          ignoreVary: true,
          ignoreSearch: true,
        })
        try {
          // Race the PC (see NAV_TIMEOUT_MS) — but only when there's a cached
          // copy to fall back to. With nothing saved yet, a slow-but-alive PC
          // is still better than an error page, so wait it out.
          const res = cached
            ? await Promise.race([fetch(request), rejectAfter(NAV_TIMEOUT_MS)])
            : await fetch(request)
          // Only the app root refreshes the offline fallback: /sw-check.html is
          // also a document, and caching it under /index.html would replace the
          // app with the diagnostics page offline.
          if (res && res.status !== 502 && res.status !== 504) markReached()
          if (isAppRoot && res && res.ok) cache.put('/index.html', res.clone())
          return res
        } catch {
          markFailed()
          return cached || offlinePage()
        }
      })(),
    )
    return
  }

  if (url.pathname.startsWith('/api/')) {
    // Live endpoints fall through to the network untouched.
    if (isContent(url)) {
      event.respondWith(contentFirst(event, CONTENT))
      return
    }
    if (isSnapshot(url)) {
      event.respondWith(contentFirst(event, SNAPSHOT))
      return
    }
    // Live endpoints aren't cached, but they're the best signal of whether the
    // PC is up (they're most of the traffic), which decides how long a saved
    // content read waits — see CONTENT_UP_TIMEOUT_MS. Passed straight through.
    event.respondWith(
      fetch(request).then(
        (res) => {
          if (res.status !== 502 && res.status !== 504) markReached()
          return res
        },
        (err) => {
          // An abort is the page giving up (its own read timeout) — when the
          // PC is asleep that's exactly how a request "fails".
          markFailed()
          throw err
        },
      ),
    )
    return
  }

  event.respondWith(cacheFirst(request, SHELL))
})
