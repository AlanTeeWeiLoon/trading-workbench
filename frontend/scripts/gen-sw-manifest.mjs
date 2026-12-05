/* Bake the precache manifests into dist/sw.js after `vite build`.
 *
 * The worker has to precache the shell during install, because the first visit
 * fetches index.html's JS/CSS before the worker controls the page (never
 * intercepted, never cached) and because every route is a lazy chunk that would
 * only be cached if you'd opened that exact page online. Either gap renders a
 * blank screen offline.
 *
 * The list is SPLIT in two, which is the part that actually made it work on a
 * phone:
 *   CRITICAL — index.html, the icons/manifest, and every asset index.html
 *     references directly (entry script, stylesheet, modulepreload chunks).
 *     ~1 MB, fetched inside `install`.
 *   REST — the per-route chunks. Filled in the background after activation.
 *
 * Doing all 131 files (6.4 MB) inside install is what broke it: over a
 * Tailscale tunnel on mobile the install got killed part-way, and a failed
 * install leaves NO active worker, so an offline navigation isn't handled at
 * all and Safari shows "the server stopped responding".
 *
 * Filenames are content-hashed, so VERSION is derived from the manifests: a new
 * build gets a fresh cache and triggers the in-app update prompt.
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, posix, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dist = join(root, 'dist')

/** Every file under a dist subdirectory, as root-absolute URLs. */
function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push('/' + posix.join(...relative(dist, full).split(/[\\/]/)))
  }
  return out
}

const exists = (url) => {
  try {
    return statSync(join(dist, url.slice(1))).isFile()
  } catch {
    return false
  }
}

const html = readFileSync(join(dist, 'index.html'), 'utf8')

// Assets index.html pulls in up front: <script src>, <link href> (stylesheet,
// modulepreload). These must be present for the app to render at all.
const referenced = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1])

const roots = [
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/sw-check.html',
]

const critical = [...new Set([...roots, ...referenced])].filter(exists)
const rest = walk(join(dist, 'assets'))
  .filter((p) => !critical.includes(p))
  .sort()

const size = (list) =>
  list.reduce((n, p) => {
    try {
      return n + statSync(join(dist, p.slice(1))).size
    } catch {
      return n
    }
  }, 0)

const swPath = join(dist, 'sw.js')
const src = readFileSync(swPath, 'utf8')

// Version tracks the exact build: same assets AND same worker logic => same
// version => cache reused. The worker source is part of it because a fix to
// the caching strategy itself doesn't change any asset hash, and without this
// the old caches would be kept and the update prompt wouldn't fire.
const version = createHash('sha256')
  .update([...critical, '--', ...rest].join('\n'))
  .update(src)
  .digest('hex')
  .slice(0, 10)

for (const token of ['__SW_VERSION__', '__SW_CRITICAL__', '__SW_REST__']) {
  if (!src.includes(token)) {
    console.error(`[sw] placeholder ${token} missing in dist/sw.js — is public/sw.js still templated?`)
    process.exit(1)
  }
}
writeFileSync(
  swPath,
  src
    .replace("'__SW_VERSION__'", JSON.stringify(version))
    .replace("['__SW_CRITICAL__']", JSON.stringify(critical))
    .replace("['__SW_REST__']", JSON.stringify(rest)),
)

const mb = (n) => (n / 1024 / 1024).toFixed(1)
console.log(
  `[sw] v${version} — install: ${critical.length} files (${mb(size(critical))} MB) · ` +
    `background: ${rest.length} files (${mb(size(rest))} MB)`,
)
