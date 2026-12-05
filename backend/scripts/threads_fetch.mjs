// node threads_fetch.mjs <handle> [out.json]
//
// Reads a PUBLIC Threads profile the way a logged-out browser does: headless
// Chrome loads https://www.threads.com/@<handle>, scrolls until the page stops
// loading more (Threads shows a login wall after ~15 posts, i.e. about a day of
// TrendFeed's posts), and collects every post object from the page's own
// responses — the document and its GraphQL calls. No login, no paging past
// what the page itself loads.
//
// Prints (or writes) JSON: [{code, taken_at, text, alt, ocr, like_count, url,
// images: [{url, width, height}], media_type}]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const handle = (process.argv[2] || 'trendfeed').replace(/^@/, '')
const outFile = process.argv[3]
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const port = 9400 + Math.floor(Math.random() * 400)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'threads-cdp-'))
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, '--window-size=1200,1600',
  `--user-data-dir=${profile}`, '--lang=en-US', 'about:blank',
], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function cleanup(code) {
  try { chrome.kill() } catch {}
  setTimeout(() => {
    try { fs.rmSync(profile, { recursive: true, force: true }) } catch {}
    process.exit(code)
  }, 500)
}

let target
for (let i = 0; i < 60; i++) {
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')
    if (target) break
  } catch {}
  await sleep(300)
}
if (!target) { console.error('chrome did not start'); cleanup(2) }

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
const bodies = [] // requestIds worth reading
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id) }
  if (m.method === 'Network.responseReceived') {
    const u = m.params.response.url
    if (m.params.type === 'Document' || /\/graphql|\/api\//.test(u)) bodies.push(m.params.requestId)
  }
}
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }))?.result?.value

await send('Network.enable', { maxTotalBufferSize: 64 * 1024 * 1024 })
await send('Page.enable')
await send('Page.navigate', { url: `https://www.threads.com/@${handle}` })
await sleep(8000)
let lastH = 0
for (let i = 0; i < 12; i++) {
  await ev('window.scrollBy(0, 3000)')
  await sleep(1600)
  const h = await ev('document.documentElement.scrollHeight')
  if (h === lastH) break
  lastH = h
}
await sleep(1500)

// every JSON object carrying a post, from any body
const posts = new Map()
function walk(o) {
  if (Array.isArray(o)) { for (const v of o) walk(v); return }
  if (!o || typeof o !== 'object') return
  if (o.taken_at && o.code && (o.caption !== undefined || o.image_versions2)) {
    if (!posts.has(o.code)) posts.set(o.code, o)
  }
  for (const v of Object.values(o)) walk(v)
}
function scan(text) {
  // GraphQL bodies are JSON (sometimes several lines); the document embeds JSON
  // inside <script type="application/json"> blocks
  for (const chunk of text.split(/\n/)) {
    const t = chunk.trim()
    if (t.startsWith('{')) { try { walk(JSON.parse(t)) } catch {} }
  }
  for (const m of text.matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    if (!m[1].includes('taken_at')) continue
    try { walk(JSON.parse(m[1])) } catch {}
  }
}
for (const rid of bodies) {
  try {
    const b = await send('Network.getResponseBody', { requestId: rid })
    if (b?.body && b.body.includes('taken_at')) scan(b.base64Encoded ? Buffer.from(b.body, 'base64').toString('utf8') : b.body)
  } catch {}
}

const pick = (iv) => {
  const c = (iv?.candidates || []).slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0]
  return c ? { url: c.url, width: c.width, height: c.height } : null
}
const out = [...posts.values()].map((p) => {
  const media = p.carousel_media?.length ? p.carousel_media : [p]
  return {
    code: p.code,
    taken_at: p.taken_at,
    text: p.caption?.text ?? '',
    alt: p.accessibility_caption ?? null,
    ocr: p.seo_ocr_for_related_post ?? null,
    like_count: p.like_count ?? null,
    media_type: p.media_type ?? null,
    url: `https://www.threads.com/@${handle}/post/${p.code}`,
    images: media.map((m) => pick(m.image_versions2)).filter(Boolean),
    is_reply: !!p.text_post_app_info?.reply_to_author,
  }
}).sort((a, b) => b.taken_at - a.taken_at)

const json = JSON.stringify(out, null, 1)
if (outFile) fs.writeFileSync(outFile, json)
else process.stdout.write(json)
ws.close()
cleanup(0)
