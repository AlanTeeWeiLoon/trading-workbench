# 📱 Mobile Access — use the dashboard from your phone

Everything needed to open the dashboard on your phone, at home **and** away, from
your own trusted devices only. Set up once, then it "just works."

> [!IMPORTANT]
> **moomoo OpenD is desktop-only.** There is no mobile gateway, so the backend +
> OpenD must keep running on the **PC**; your phone is only ever a **browser**
> talking to it. That's why remote access (not a mobile app) is the answer.

## Contents

- [How it fits together](#-how-it-fits-together)
- [One launcher: serve.ps1](#-one-launcher-servps1)
- [Developing while viewing on the phone](#-developing-while-viewing-on-the-phone)
- [The URLs (what's stable, what isn't)](#-the-urls-whats-stable-what-isnt)
- [One-time Tailscale setup](#-one-time-tailscale-setup)
- [HTTPS + install as an app (offline)](#-https--install-as-an-app-offline)
- [Phone notifications](#-phone-notifications)
- [Security & battery](#-security--battery)
- [Daily routine](#-daily-routine)
- [Troubleshooting](#-troubleshooting)

---

## 🧩 How it fits together

- **One backend serves everything.** `serve.ps1` builds the frontend and runs a
  single backend on `0.0.0.0:8000` that serves **both** the web UI and the `/api`.
- That one process is reachable by **many devices at once** — your PC browser,
  your phone, a tablet — all simultaneously. You do **not** run a second backend
  (only one may run: the moomoo history quota is shared).
- **Remote access = Tailscale**, a private mesh VPN. Only devices **logged into
  your Tailscale account** can reach the PC — the public internet cannot see it.

```
 Phone browser ─┐
 Tablet ────────┼──►  http://<pc>:8000  ──►  ONE backend (serve.ps1)  ──►  OpenD  ──►  moomoo
 PC browser ────┘        (LAN or Tailscale)      serves UI + /api        (desktop only)
```

---

## 🚀 One launcher: serve.ps1

```powershell
.\serve.ps1                # everyday use (PC + phone + the installed app)
.\serve.ps1 -Dev           # the same, PLUS hot-reload for writing code
.\serve.ps1 -SkipBuild     # restart fast, reuse the last build
.\serve.ps1 -Force         # stop whatever already holds port 8000, then start
.\serve.ps1 -BindHost 100.116.193.43   # bind ONLY the Tailscale IP
```

It builds the frontend and runs **one** backend on `0.0.0.0:8000` serving both
the built UI and the `/api`, so the PC and the phone talk to the same process.
`.\start.ps1` still works and is now just a shim for `serve.ps1 -Dev`.

> [!IMPORTANT]
> **Only one backend may run** — the moomoo history quota is shared. `serve.ps1`
> checks port 8000 before starting and names what holds it; `-Force` clears it.
> That check exists because the failure is otherwise invisible: Windows binds
> `0.0.0.0:8000` **and** `127.0.0.1:8000` with no "port in use" error, then routes
> to the more specific one. A leftover dev backend therefore captures everything
> `tailscale serve` proxies (it targets `127.0.0.1:8000`) while direct-IP requests
> reach the other — both answering 200, so nothing looks wrong.

> [!NOTE]
> The port-8000 and HTTPS URLs always serve a **built** copy. After a code change,
> re-run `.\serve.ps1` (without `-SkipBuild`) to rebuild, or the phone's installed
> app keeps showing the previous build.

---

## 🛠️ Developing while viewing on the phone

```powershell
.\serve.ps1 -Dev
```

One backend, two front ends. `-Dev` adds a Vite dev server on **:5173** and
`--reload` on the backend, so both frontend and Python edits take effect without
a rebuild. Vite proxies `/api` **server-side** to that same backend, which is why
this isn't a second instance — it's another view of the one that's already running.

On the phone (Tailscale on) open port **5173**:

- `http://atlas:5173` (MagicDNS name — allowed via `server.allowedHosts`), or
- `http://100.116.193.43:5173` (Tailscale IP — always works), or
- `http://my-pc.tailnet.ts.net:5173` (full MagicDNS name).

Edit code → the phone hot-reloads.

| Mode | Command | Phone opens | Hot-reload? |
|---|---|---|---|
| **Everyday use** | `serve.ps1` | the HTTPS URL | no (built copy) |
| **Development** | `serve.ps1 -Dev` | `…:5173` | ✅ yes (HMR) |

> [!WARNING]
> **While developing, use `:5173` — not the HTTPS URL.** `tailscale serve` proxies
> to `127.0.0.1:8000`, which still serves the last *build*, so the HTTPS URL will
> happily show you stale UI while you edit and look like your changes aren't
> applying. The offline / installed-app behaviour also exists only in the build:
> the service worker registers for production only, and dev actively unregisters
> any leftover one. Anything PWA-related must be tested with plain `.\serve.ps1`.

> [!NOTE]
> Vite validates the Host header, so a name must be in `server.allowedHosts`
> (`vite.config.ts`) — `my-pc` and any `*.ts.net` are listed; IPs/localhost are
> always allowed. If you add another device name and get "Blocked request," add
> that name there (or set `allowedHosts: true` for a private dev server).

---

## 🔗 The URLs (what's stable, what isn't)

`serve.ps1` prints these on launch. Prefer the **Tailscale** address — it works
everywhere and never changes.

| URL | Works | Stable? |
|---|---|---|
| `http://atlas:8000` *(after MagicDNS)* | anywhere, Tailscale on | ✅ permanent, easiest to remember |
| `http://my-pc.tailnet.ts.net:8000` | anywhere, Tailscale on | ✅ permanent (full MagicDNS name) |
| `http://100.116.193.43:8000` | anywhere, Tailscale on | ✅ permanent (this PC's Tailscale IP) |
| `http://<LAN-IP>:8000` (printed on launch) | **home Wi-Fi only** | ⚠️ changes with the network |

**This tailnet's devices** (from `tailscale status`):

| Tailscale IP | Device | Role |
|---|---|---|
| `100.116.193.43` | **atlas** (Windows PC) | 🖥️ runs the dashboard → **open this from the phone** |
| `100.96.215.68` | **atlas-iphone** (iOS) | 📱 the phone itself → *not* something you open |

> Always point the phone at the **PC's** address (`my-pc` / `100.116.193.43`), never
> the phone's own `100.96.x`. Bookmark it / "Add to Home Screen" for an app-like icon.

---

## 🔧 One-time Tailscale setup

1. **On the PC:** install Tailscale from **tailscale.com/download** → sign in. It
   starts with Windows automatically.
2. **On the phone:** install **Tailscale** (App Store / Play Store) → sign in with
   the **same account** → toggle **ON**.
3. **Enable MagicDNS** (names instead of IPs): admin console
   **https://login.tailscale.com/admin/dns** → **Enable MagicDNS**. Then the phone
   can open `http://atlas:8000`.
4. **Harden the link** (do both — see below): add **2FA** to your Tailscale login,
   and in **Machines → atlas → Disable key expiry** so the PC never silently drops
   off the tailnet.
5. Run `.\serve.ps1` on the PC and open the Tailscale URL on the phone.

---

## 📥 HTTPS + install as an app (offline)

The app installs to your Home Screen and keeps a **local copy of the reading
material**, so when the PC is asleep you can still open it and read what last
synced. Live figures are never cached (see below).

**Step 1 — HTTPS (required).** Service workers refuse to run on plain HTTP.
In the Tailscale admin console enable **DNS → HTTPS Certificates**, then on the PC:

```powershell
tailscale serve --bg 8000      # proxies https://my-pc.tailnet.ts.net -> localhost:8000
tailscale serve status         # check it
tailscale serve --bg off       # undo
```

> [!WARNING]
> Use `tailscale serve` (private, tailnet-only). **Never `tailscale funnel`** —
> that publishes the dashboard to the public internet.

Then open **`https://my-pc.tailnet.ts.net`** (no `:8000` — serve listens on 443).

**Step 2 — install it.** On the phone: open that HTTPS URL → Share →
**Add to Home Screen**. This matters on iOS: Safari evicts cached data for sites
unused ~7 days, but **not** for an installed web app.

**Step 3 — let it finish downloading.** The install itself grabs only the app
shell (18 files, ~1 MB); the 114 per-route chunks (~5.4 MB) then download in the
background. Stay connected for ~30 seconds after that first load, *then* test
offline. You don't need to visit each page — every route is precached, and the
reading material is pre-downloaded (check **More → Saved For Offline**).

**Step 4 — verify, don't guess: `/sw-check.html`.** Open
**`https://my-pc.tailnet.ts.net/sw-check.html`** on the phone (PC awake). It's a
plain page outside the React app, so it works even when the app itself won't
load — the only diagnostic available, since there's no Mac for Safari remote
devtools. It reports HTTPS, whether a worker is registered/active, the cache
version, `App files cached: n / 138`, whether the offline page is ready, and how
many content responses are saved — plus **Download all for offline**, and
**Reset cache** (unregister + delete all caches) when a bad worker is stuck.
That count is asked of the cache **per file**, and anything missing is listed by
name. It used to count cache *entries* against the manifest length, which is not
the same thing: the Tailscale/uvicorn hop can attach `Vary: Accept-Encoding`, so
one file can occupy two entries and the total drifts **above** the manifest while
files are genuinely absent — it once read a green `145 / 138` on a phone whose
pages wouldn't open.
Installed to the Home Screen there is no address bar, so the way back in from
inside the app is **More → Offline Status**.

**What works with the PC off** (saved while the PC is up, served when it isn't):

Creating or changing anything — alerts, notes, watchlists, Discord digests, presets, saved
backtests, chart drawings — needs the PC. Every mutation goes through one choke point in
`api/client.ts` that refuses while the phone is offline, and **every** component that writes
greys its controls with a reason rather than failing on tap. Reading is unaffected, and so is
the app's own background bookkeeping: a Daily-Review reminder it derives for itself just isn't
created, and is re-derived on the next load.

| Cached — readable offline | Never cached — needs the PC |
|---|---|
| Insight summaries · Consensus | Quotes, positions, P&L, orders |
| Discord digests (+ images) · News · Mail | Candles / price charts |
| Learn lessons (every one) · patterns · shapes | Screener, live scans, Verify |
| Source Accuracy ledger | Daily Review tasks, alerts |
| Notes (+ images) · Fair Value | A stock's live quote / profile |
| Signals: tracked, history, record | Running a backtest |
| Watchlists · chart levels · Indicator Read | |
| Saved backtests · measured win rates | |
| Earnings dates · fundamentals (once viewed) | |

Three layers decide what you actually get: the app's **own files are all
precached**, so every page opens offline; the **data** comes from the explicit
allowlist in `CONTENT_PATHS` (`frontend/public/sw.js`); and most of that data is
**pre-downloaded** by `frontend/src/lib/offlineSync.ts`, so it's there without
having opened each page first. The sync walks the same reads the pages make
(the cache is keyed by exact URL) in two tiers:

- **Light, every 30 min** — Insight, Discord, News, Mail, the Learn list, Notes,
  Fair Value, Signals (tracked + history + record), Source Accuracy, saved
  backtests, strategies, patterns, watchlists, chart levels, and the images
  inside notes and Discord digests.
- **Deep, every 6 h** — every lesson's full page, plus per ticker on your
  watchlists **and** held positions: fair value, measured win rate, chart
  levels and the end-of-day Indicator Read (cache-only — never spends the
  moomoo history quota). Held tickers also get their news and source calls.

It runs ~8 s after the app opens, whenever it comes back to the foreground, and
every 10 min while open; each kick is free unless a tier is due. It probes
`/api/health` first, so a pass with the PC asleep doesn't count saved copies as
fresh, and a pass that reaches nothing doesn't stamp itself done.
**More → Saved For Offline** shows when it last ran and how many items it
saved, with **Save Now** to force a full pass (before a flight, say). About
600 items, ~6 MB. The app also asks for **persistent storage**
(`navigator.storage.persist()`), so the browser won't evict the saved copy
under storage pressure.

Fundamentals, a stock's earnings detail and the current earnings week are
moomoo round-trips, so they're **not** pre-downloaded. They're saved the first
time you open them online.

Price data (a stock's profile and chart, quotes, positions, account and P&L,
orders, alerts, the Signal Summary, Trade Review, Daily Review) is kept as a
separate **snapshot** cache (`snapshot-v1` in `sw.js`): saved only as you view
it, never pre-downloaded (candles could spend the moomoo history quota), the
last 150 reads kept. Every saved copy carries `X-Saved-At`, and wherever saved
prices show, the page says so: an amber **"⏱ Saved 5:30 PM · not live"** chip
beside the stock's price, on the Account and Watchlist pages, and the banner
reads *"Offline — showing saved content · prices shown are saved 5:30 PM, not
live · edits paused"* (`lib/savedReads.ts`). Only your held names get a profile
snapshot pre-downloaded (one quote read each). Anything never opened online
says *"Not saved on this phone yet — open it once while the PC is on"*.

Also kept as stored content since 2026-10-16: TrendFeed posts, Mentor's trades
and blurred picks, Ask answers, QMI results, saved Morningstar / ratings
checks, a stock's saved news, signal evidence, your trade journal, themes and
the Core Assessment score.

That banner is **app-wide**, not phone-only — it renders on the desktop too, so
a dropped request while you're sitting at the PC shows it as well. It clears
itself: once a request fails, `lib/pwa.ts` probes `/api/health` on a backoff
(and immediately when the tab regains focus or the browser comes back online),
so the band disappears within seconds of the backend answering again.

> [!IMPORTANT]
> **"PC asleep" is not the same as "phone offline"**, and the difference is what
> makes this work. With the PC asleep the phone still has perfectly good
> internet: `navigator.onLine` stays `true`, and a request into the tailnet
> doesn't fail — it **hangs** until TCP gives up (~75s). Safari abandons the
> navigation at ~30s and shows *"the server stopped responding"*, so a
> fallback that only runs on a failed request never runs at all.
>
> So the worker doesn't wait for the failure: a navigation races the PC for
> **2.5s** and then serves the saved page, as does content that already has a
> saved copy — **unless the PC answered something in the last 60s**, in which
> case a content read waits up to **20s**. Without that, the legitimately slow
> reads (the earnings week ~4s, one stock's earnings ~12s) lost the race every
> time and showed the saved copy with the PC sitting right there. Either way a
> late answer still refreshes the saved copy in the background, and a **502/504**
> (`tailscale serve` answering for a backend that isn't there) counts as
> unreachable, not as an answer. Content with nothing saved — and any **build asset** that isn't in
> the cache — waits **15s**, because there's no copy to fall back on and giving
> up early would just mean failing early. API reads abort at **20s** (GETs only
> — backtests and scans are POSTs and legitimately take minutes). The banner
> keys off a real failed request, not `navigator.onLine`, which cannot see this
> at all.

**Notes & limits**
- It's a **snapshot**: nothing new arrives while the PC is off.
- Roughly **~12 MB** of storage (app ~5.6 MB + content ~6 MB). Persistent
  storage is requested, but clearing Safari site data still wipes it.
- The app shell is **precached at install**, not cached as you browse. It has to
  be: the first visit fetches the JS/CSS *before* the worker controls the page
  (so those requests are never intercepted), and every route is a lazy chunk that
  would otherwise only be cached if you'd opened that exact page online. Either
  gap rendered a **blank screen** offline. `npm run build` therefore runs
  `frontend/scripts/gen-sw-manifest.mjs`, which bakes the hashed asset list into
  `dist/sw.js` and derives the cache version from it.
- That precache is **split in two**, and the split is load-bearing: only the
  ~1 MB shell is fetched inside `install`, with the 5.4 MB of route chunks filled
  in afterwards. Downloading all 6.4 MB during `install` got the install killed
  part-way on mobile, and a **failed install leaves no active worker at all** —
  so an offline navigation wasn't handled by the worker and Safari showed
  *"the server stopped responding"* rather than any offline page.
- Filling the rest is gated on **completeness, not elapsed time**. The worker
  reports how many manifest entries are genuinely absent and the app tops it up
  whenever that's above zero; a timestamp only rate-limits *retries*. It used to
  be a six-hour timer, stamped before the fill ran and blind to the cache
  version — and since a new build activates into an **empty** cache and deletes
  the old one, any deploy within six hours of the last fill left the new
  version's route chunks unfetched. The dashboard still opened (it's in the
  shell), and every other page was a cache miss.
- If a route chunk is missing anyway, the app now **says so** rather than
  disappearing. Every route is a lazy chunk, and an uncaught error loading one
  unmounts the entire React root — leaving the page background, which in this
  theme is nearly black. `PageErrorBoundary` catches it, keeps the header,
  banner and nav alive, and offers **Try Again** (a full reload, because
  `React.lazy` caches a rejected import permanently) and **Go to Dashboard**,
  with the real error message behind a **Details** toggle since the phone has no
  console.
- Cached content sits unencrypted in the browser cache; your **device passcode**
  is the protection, not Tailscale.
- If the app never draws at all (a script that failed to load, a stale offline
  copy, a crash on start), a **boot guard** in `index.html` replaces the black
  page after 12 s (1.5 s after an error) with what went wrong plus **Reset
  Cache & Reload** and **Reload**.
- When a new build ships, a purple **"A new version is ready — Reload"** bar
  appears (the worker would otherwise keep serving the old code). The tap always
  reloads: with no worker waiting it reloads at once, otherwise it activates the
  new worker and reloads after 2.5 s even if iOS never reports the switch.
- The worker is registered for the **built** app only; `-Dev` mode is never
  affected (it actively unregisters any leftover worker).
- Stuck on a bad cache? On the phone: Safari settings → clear website data, or
  delete and re-add the Home Screen app.
- **Blank screen, or "the server stopped responding", with the PC asleep** → open
  **`/sw-check.html`** while the PC is awake; it says which part failed. "No worker
  installed" → tap **Reset cache**, reload the app once, come back and **Re-check**.
  "Partly ready" → tap **Download all for offline**; it names the missing files. If
  it says **Ready for offline** and it still fails, you're on an old worker — the
  fallback timeouts above and the per-file count were added later; tap **Reset
  cache** and reload once while the PC is awake.
- **A single page fails while the rest of the app works** → that page's chunk was
  never saved. The card on screen says as much; reconnect once with the PC awake
  and it's fetched in the background, then **Try Again**.

Implementation: `frontend/public/sw.js` (split precache + strategies + the
cached-endpoint allowlist), `frontend/scripts/gen-sw-manifest.mjs` (build-time
asset manifests & cache version), `frontend/public/sw-check.html` (on-phone
diagnostics), `frontend/public/manifest.webmanifest`, `frontend/src/lib/pwa.ts`
(registration, update prompt, last-synced, the `/api/health` recovery probe,
persistent storage), `frontend/src/lib/offlineSync.ts` (the background
pre-download + **More → Saved For Offline**),
`components/system/OfflineBanner.tsx`.

---

## 🔔 Phone notifications

The backend can push **alerts fired, paper fills, managed exits and bearish source calls** on your
watched / held names straight to the phone, even with the app closed (checked every 5 minutes while
the PC is on). Turn it on per device:

1. Open the **HTTPS URL** (not `:8000` or `:5173`: push needs a secure context and the service worker).
   On iPhone, use the **Home Screen app** (iOS 16.4+); Safari tabs can't receive pushes.
2. **Preferences → Daily Review → Phone Notifications → Turn On For This Device**, allow notifications,
   then **Send Test**.

The kind switches just above it choose what's sent. The message is end-to-end encrypted to the device;
Apple's / Google's push service only relays it. When the PC sleeps nothing is sent (the backend is off).
Code: `backend/app/services/push_service.py`, `frontend/src/lib/push.ts`, `public/sw.js`.

---

## 🔒 Security & battery

- **Trusted devices only.** Only devices signed into *your* Tailscale account can
  reach the PC; the public internet cannot. Traffic is end-to-end encrypted
  (WireGuard). Tailscale's servers broker the connection but do **not** see your
  traffic.
- **Protect the Tailscale account** — it's the keys to the tailnet. Put **2FA** on
  the login you used. This is the single most important safeguard.
- **Disable key expiry** on the `my-pc` machine so remote access doesn't die every
  ~6 months when a key would otherwise expire.
- **Split-tunnel by default** — only the `100.x` addresses (your PC) route through
  Tailscale. Your phone's normal browsing, apps and data go out as usual, not
  through Tailscale. No speed or privacy hit to general use.
- **Battery** — WireGuard is near-idle when you're not using the dashboard; the
  persistent VPN/key icon is normal, not drain. Leaving it on 24/7 is fine.
- **Do not port-forward** the app to the public internet — keep it on the LAN /
  Tailscale only. There is currently no app-level login (that's a possible
  phase 3); Tailscale's private network is the access control.

---

## 📆 Daily routine

**PC (always, to be reachable):** on + Tailscale running (auto-starts) +
`serve.ps1` running.

**Phone — pick one style:**

- **Leave Tailscale on (recommended):** just open your bookmark. Trivial battery
  cost, normal internet unaffected.
- **Toggle on demand:** open the Tailscale app → turn **ON** → open the bookmark;
  when done, Tailscale app → turn **OFF**.

---

## 🩺 Troubleshooting

- **Phone can't load it** → is Tailscale **ON** on the phone? Is `serve.ps1`
  running on the PC? Is the PC awake?
- **Worked on Wi-Fi, not on mobile data** → you used the `192.168.x` LAN URL;
  switch to the Tailscale URL (`my-pc` / `100.116.193.43`).
- **Windows Firewall blocks it** → allow `python.exe` on **Private** networks (the
  Tailscale interface counts as private). Ask and we'll add the exact rule.
- **LAN URL stopped working** → the router changed the `192.168.x` IP; use the
  Tailscale URL (stable) or set a DHCP reservation on the router.
- **Everything is down after a code change** → re-run `.\serve.ps1` to rebuild.
- **Data looks stale / errors** → OpenD may have logged out on the PC (periodic
  re-login / 2FA). Re-open OpenD on the PC. Never start a second backend.

---

See also: **[ROADMAP.md](ROADMAP.md)** → *Mobile view* for the remaining phases
(per-page mobile polish, optional HTTPS via `tailscale serve`, optional access
token + always-on host).
