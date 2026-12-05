import { useState } from 'react'
import { getComparePeers, getThemePeers, getValuations } from '../../api/client'
import { MAX_COMPARE, compareHash } from '../../lib/compare'

const ICON = 'M4 20V11M9.5 20V5M15 20v-6M20.5 20V8M2 20h20'
const cls =
  'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-hairline bg-surface px-2.5 py-1 text-[12px] font-semibold text-ink-2 transition hover:border-[#f472b6]/60 hover:text-ink disabled:opacity-50'

function Icon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-[#f472b6]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <path d={ICON} />
    </svg>
  )
}

/** Stock page: open Compare with this ticker and its peers: the closest in
 *  size in its moomoo industry, then the stocks sharing the most themes with
 *  it, then the biggest in its S&P 500 sector. */
export function ComparePeersButton({ code }: { code: string }) {
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    let peers: string[] = []
    try {
      peers = (await getComparePeers(code)).codes.filter((c) => c !== code).slice(0, 5)
    } catch {
      /* no industry read: themes below */
    }
    if (peers.length < 3) {
      try {
        for (const p of await getThemePeers(code)) {
          if (peers.length >= 4) break
          if (p.code !== code && p.code.startsWith('US.') && !peers.includes(p.code)) peers.push(p.code)
        }
      } catch {
        /* no theme peers: the sector fallback below */
      }
    }
    // few theme peers: fill with the biggest S&P 500 names in its sector
    if (peers.length < 4) {
      try {
        const all = await getValuations()
        const sector = all.find((v) => v.code === code)?.sector
        if (sector)
          for (const v of all.filter((x) => x.sector === sector && x.code !== code).sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0))) {
            if (peers.length >= 4) break
            if (!peers.includes(v.code)) peers.push(v.code)
          }
      } catch {
        /* compare what we have; the user can add more */
      }
    }
    setBusy(false)
    window.location.hash = compareHash([code, ...peers])
  }
  return (
    <button type="button" onClick={() => void go()} disabled={busy} className={cls} title="Compare this stock with its peers (the closest in size in its industry)">
      <Icon />
      {busy ? 'Finding Peers…' : 'Compare'}
    </button>
  )
}

/** Watchlist / Positions: open Compare with a list's tickers (the first 8). */
export function CompareListButton({ codes, label = 'Compare', title }: { codes: string[]; label?: string; title?: string }) {
  const list = [...new Set(codes.filter((c) => c.startsWith('US.')))].slice(0, MAX_COMPARE)
  if (list.length < 2) return null
  return (
    <a href={compareHash(list)} className={cls} title={title ?? `Compare ${list.length === MAX_COMPARE && codes.length > MAX_COMPARE ? `the first ${MAX_COMPARE}` : 'these'} side by side`}>
      <Icon />
      {label}
    </a>
  )
}
