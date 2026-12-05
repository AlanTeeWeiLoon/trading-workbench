import { useEffect, useState } from 'react'

// PWA glue: register the offline cache, notice when a new build is waiting, and
// track when content was last successfully synced.
//
// The service worker is registered ONLY for the built app (serve.ps1). In dev it
// would sit in front of Vite's HMR and serve stale modules, so there we actively
// unregister any worker left over from testing a production build.

const LAST_SYNC_KEY = 'pwa.lastSync'
/** Read by public/sw-check.html — see the .catch() on register() below. */
const SW_ERROR_KEY = 'pwa.swError'
/* Rate limit for the background precache top-up (see topUpCache).
 *
 * This used to be a six-hour timestamp, and it was the reason pages went black
 * offline after a deploy. Two faults, one symptom:
 *
 *   - it was stamped BEFORE the fill ran, so a fill that was cut short (iOS
 *     stops the worker aggressively, and the tunnel is a phone link) still
 *     bought six hours of silence;
 *   - it ignored the cache VERSION. A new build activates into a brand-new,
 *     EMPTY shell cache and deletes the old one, so the moment a deploy landed
 *     within six hours of the last fill, the new version's per-route chunks
 *     were never precached. The dashboard still opened — it's in the entry
 *     bundle, which `install` fetches synchronously — and every other page was
 *     a cache miss.
 *
 * So completeness, not elapsed time, now decides whether to fill: the worker
 * reports how many manifest entries are actually absent, and anything above
 * zero is a reason to run. The timestamp below survives only as a rate limit
 * on RETRIES, so a file that genuinely cannot be stored is re-attempted every
 * ten minutes rather than on every page load — which is what used to turn the
 * tunnel into a near-continuous download. It can no longer suppress a fill
 * that is actually needed. */
const LAST_FILL_KEY = 'pwa.lastFill'
const FILL_RETRY_MS = 10 * 60 * 1000

type FillStamp = { version: string; at: number }

function lastFill(): FillStamp {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAST_FILL_KEY) || '') as FillStamp
    if (parsed && typeof parsed.version === 'string') return parsed
  } catch {
    // absent, blocked, or the old bare-timestamp format — treat as never filled
  }
  return { version: '', at: 0 }
}

function markFilled(version: string) {
  try {
    localStorage.setItem(LAST_FILL_KEY, JSON.stringify({ version, at: Date.now() }))
  } catch {
    // storage blocked — the top-up just runs every load, as it used to
  }
}

/** Called by the API client on every successful content GET. */
export function markSynced() {
  try {
    localStorage.setItem(LAST_SYNC_KEY, String(Date.now()))
  } catch {
    // private mode / blocked storage — the banner just won't show a time
  }
  setBackendUp(true)
}

/* Is the PC answering?
 *
 * Not the same question as navigator.onLine, which is why the offline banner
 * used to stay hidden exactly when it was needed: with the PC asleep the phone
 * is still perfectly online — it's the one machine on the other end that's
 * gone. Only an actual failed request tells us that, so the API client reports
 * it here. */
let backendUp = true
const upListeners = new Set<() => void>()

/* Getting back UP again, which used to be the broken half.
 *
 * This was a one-way latch: any failed GET set it false, and the only thing
 * that set it true again was the next SUCCESSFUL GET. The only recurring GET
 * is App.tsx's 30s health poll — and that pauses while the tab is hidden. So
 * one dropped request (the PC slept, a --reload restart, a flaky tunnel) left
 * "can't reach the PC" on screen indefinitely, long after the backend was
 * answering again. The giveaway is a banner that says it can't reach the PC
 * and "last synced just now" in the same breath.
 *
 * So the latch now probes its own way back: /api/health, with backoff. Three
 * things it is deliberately NOT:
 *   - not an assumption. Focus and `online` events schedule a probe, they
 *     don't clear the flag — the user looking at the window says nothing
 *     about whether the PC woke up, and a banner that lies the other way is
 *     the original bug in reverse.
 *   - not a tight loop. On a phone with the PC genuinely asleep, every probe
 *     hangs until TCP gives up; backing off to PROBE_MAX_MS keeps it from
 *     competing with the app's own calls for the tunnel.
 *   - not running while hidden. A background tab probing a sleeping PC is
 *     pure waste; the visibilitychange listener picks it up on return.
 *
 * `res.ok` is the bar, not "a response arrived": `tailscale serve` answers
 * 502 of its own accord when nothing is listening on 127.0.0.1:8000, and
 * that is precisely the case the banner exists for. */
const PROBE_TIMEOUT_MS = 5_000
const PROBE_MIN_MS = 3_000
const PROBE_MAX_MS = 30_000
let probeTimer = 0
let probeDelay = PROBE_MIN_MS

function setBackendUp(up: boolean) {
  if (up) {
    if (probeTimer) {
      clearTimeout(probeTimer)
      probeTimer = 0
    }
    probeDelay = PROBE_MIN_MS
  }
  if (backendUp === up) return
  backendUp = up
  upListeners.forEach((l) => l())
}

function scheduleProbe(delay: number) {
  if (backendUp || typeof window === 'undefined') return
  if (probeTimer) clearTimeout(probeTimer)
  probeTimer = window.setTimeout(() => void probeBackend(), delay)
}

async function probeBackend() {
  probeTimer = 0
  if (backendUp) return
  // Hidden: skip entirely rather than reschedule — wake() re-probes on return.
  if (typeof document !== 'undefined' && document.hidden) return
  try {
    const signal =
      typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
        ? AbortSignal.timeout(PROBE_TIMEOUT_MS)
        : undefined
    const res = await fetch('/api/health', { cache: 'no-store', signal })
    if (res.ok) {
      setBackendUp(true)
      return
    }
  } catch {
    // still unreachable — fall through to the backoff below
  }
  probeDelay = Math.min(probeDelay * 2, PROBE_MAX_MS)
  scheduleProbe(probeDelay)
}

/** Called by the API client when a request fails at the network level. */
export function markBackendUnreachable() {
  setBackendUp(false)
  // Only arm it if nothing is pending. A page load against a dead backend
  // fails a dozen requests at once, and re-arming on each would push the
  // probe out by a fresh delay every time — the one thing that must never
  // happen is the probe being starved by the failures it exists to recover
  // from. wake() can still preempt a pending timer, which is the point.
  if (!probeTimer) scheduleProbe(probeDelay)
}

if (typeof window !== 'undefined') {
  // Any sign the situation may have changed: probe now instead of sitting out
  // the rest of the backoff.
  const wake = () => {
    if (backendUp || document.hidden) return
    probeDelay = PROBE_MIN_MS
    scheduleProbe(0)
  }
  window.addEventListener('focus', wake)
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', wake)
}

/** Outside React: run `cb` whenever the backend flips up / down. */
export function onBackendChange(cb: (up: boolean) => void): () => void {
  const l = () => cb(backendUp)
  upListeners.add(l)
  return () => {
    upListeners.delete(l)
  }
}

export function useBackendUp(): boolean {
  const [up, setUp] = useState(backendUp)
  useEffect(() => {
    const cb = () => setUp(backendUp)
    upListeners.add(cb)
    cb()
    return () => {
      upListeners.delete(cb)
    }
  }, [])
  return up
}

export function lastSynced(): number | null {
  try {
    const raw = localStorage.getItem(LAST_SYNC_KEY)
    return raw ? Number(raw) || null : null
  } catch {
    return null
  }
}

let updateReady = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

type SwStatus = { version: string; missing: number; quotaHit: boolean; hasIndex: boolean }
type SwFilled = { version: string; missing: number; stored: number; quotaHit: boolean }

/** Round-trip a message to the worker over a MessageChannel, resolving null on
 *  timeout. A stopped worker never replies, and a top-up that hangs must not
 *  hold the caller open — this is the one place the app talks to the worker. */
function askWorker<T>(sw: ServiceWorker, message: unknown, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: T | null) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    try {
      const channel = new MessageChannel()
      channel.port1.onmessage = (event) => finish(event.data as T)
      sw.postMessage(message, [channel.port2])
      setTimeout(() => finish(null), timeoutMs)
    } catch {
      finish(null) // no MessageChannel / worker gone
    }
  })
}

/* Make sure every per-route chunk is actually saved, and fill the gaps if not.
 *
 * Called on load, and again by the page error boundary when a route's chunk
 * fails to load — that failure IS this cache being incomplete, so the boundary
 * asking for a top-up is what lets "Try Again" succeed instead of failing the
 * same way twice. */
export async function topUpCache(): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  try {
    // Registration first, and `ready` only after it: with no worker installed
    // — dev, or a first visit that hasn't registered yet — `ready` never
    // resolves, and the boundary calls this too, so it can't be left pending.
    const reg = await navigator.serviceWorker.getRegistration()
    if (!reg) return
    await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 10_000))])
    const sw = reg.active || navigator.serviceWorker.controller
    if (!sw) return

    const status = await askWorker<SwStatus>(sw, { type: 'STATUS' }, 10_000)
    if (!status) return
    // Everything's saved: record the version and do NOT re-walk the manifest.
    // This is the steady state, and it now costs nothing at all.
    if (status.missing === 0) {
      markFilled(status.version)
      return
    }
    // Out of storage — every remaining put fails the same way, so retrying is
    // pure bandwidth. /sw-check.html is where this gets surfaced.
    if (status.quotaHit) return

    const last = lastFill()
    if (last.version === status.version && Date.now() - last.at < FILL_RETRY_MS) return
    // Stamped before the fill deliberately: this is the retry rate limit, and
    // it has to hold even if the worker is stopped mid-fill. Correctness is
    // not riding on it any more — `status.missing` decides that, and it is
    // re-read from the cache on the next load.
    markFilled(status.version)

    const filled = await askWorker<SwFilled>(sw, { type: 'FILL_CACHE' }, 180_000)
    if (filled && filled.missing === 0) markFilled(filled.version)
  } catch {
    // No worker, or it went away mid-question — the next load tries again.
  }
}

export function registerPWA() {
  if (!('serviceWorker' in navigator)) return
  if (!import.meta.env.PROD) {
    navigator.serviceWorker
      .getRegistrations()
      .then((rs) => rs.forEach((r) => r.unregister()))
      .catch(() => {})
    return
  }

  // Captured before registering: on a FIRST install the worker calls
  // clients.claim(), which fires controllerchange even though no new code is
  // waiting. Reloading there would bounce the page on every first visit.
  const hadController = !!navigator.serviceWorker.controller

  window.addEventListener('load', () => {
    // Ask for storage the browser won't evict under pressure. Without it the
    // saved copy is "best effort": iOS in particular clears an origin's caches
    // after a stretch of disuse, which is exactly when you'd reach for offline.
    // Chrome grants it silently to installed apps; a refusal changes nothing.
    try {
      void navigator.storage?.persist?.().catch(() => {})
    } catch {
      // not supported
    }
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        try {
          localStorage.removeItem(SW_ERROR_KEY)
        } catch {
          // storage blocked — sw-check.html just won't show a previous error
        }
        // A worker may already be waiting from a previous visit's update check.
        if (reg.waiting && navigator.serviceWorker.controller) {
          updateReady = true
          emit()
        }
        // Re-drive the background precache of the per-route chunks: the worker
        // starts it on activate, but that call sits outside waitUntil and can
        // be stopped part-way (backgrounded tab, flaky link, iOS reclaiming
        // the worker), and a half-filled cache means some pages won't open
        // offline. topUpCache asks what's missing first, so this is free when
        // there's nothing to do.
        void topUpCache()
        reg.addEventListener('updatefound', () => {
          const sw = reg.installing
          if (!sw) return
          sw.addEventListener('statechange', () => {
            // Installed AND something already controls the page => a genuine
            // update, not the first install.
            if (sw.state === 'installed' && navigator.serviceWorker.controller) {
              updateReady = true
              emit()
            }
          })
        })
      })
      .catch((err: unknown) => {
        // Recorded, not swallowed: when the app won't open on the phone there's
        // no console to read, so /sw-check.html displays this.
        try {
          localStorage.setItem(SW_ERROR_KEY, String(err))
        } catch {
          // storage blocked — nothing more we can do
        }
      })
  })

  // The new worker took over (after applyUpdate) — reload once onto new code.
  let reloading = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return
    reloading = true
    window.location.reload()
  })
}

/** Tell the waiting worker to activate; controllerchange then reloads us.
 *  Never a dead tap: with no worker waiting (the home-screen app and Safari
 *  share one registration, so the other may already have applied it) we
 *  reload at once, and if iOS never fires controllerchange (it can skip it
 *  for an app resumed from the background) a fallback reloads after 2.5 s. */
export async function applyUpdate() {
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const waiting = reg?.waiting
    if (!waiting) {
      window.location.reload()
      return
    }
    waiting.postMessage({ type: 'SKIP_WAITING' })
    window.setTimeout(() => window.location.reload(), 2500)
  } catch {
    window.location.reload()
  }
}

export function useUpdateReady(): boolean {
  const [ready, setReady] = useState(updateReady)
  useEffect(() => {
    const cb = () => setReady(updateReady)
    listeners.add(cb)
    return () => {
      listeners.delete(cb)
    }
  }, [])
  return ready
}

/* Can the app change anything right now?
 *
 * Both halves matter and they fail differently. `useOnline` is the phone
 * having no connection at all; `useBackendUp` is the PC being asleep or
 * serve.ps1 being stopped, which navigator.onLine cannot see — the request
 * leaves the device and hangs in the tailnet. Either way a write cannot land,
 * so every CRUD control in the app disables against this and says why.
 *
 * Advisory, not the enforcement: the hard refusal lives in api() where no
 * module can forget it. This is the half that stops you typing a whole note
 * before finding out. */
export function useCanWrite(): boolean {
  const online = useOnline()
  const backendUp = useBackendUp()
  return online && backendUp
}

/** Title/tooltip for a control disabled by useCanWrite. */
export const CANNOT_WRITE_HINT =
  "Can't reach the server — changes are paused until it's back"

/** Live online/offline flag (the browser's own signal). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}
