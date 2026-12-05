import { useEffect, useMemo, useState } from 'react'
import { getComparePeers, getQuotes, getSetting, getValuations, putSetting } from '../../api/client'
import { MAX_COMPARE, PRESETS, parseCodes } from '../../lib/compare'
import { displayCode, looksLikeTicker } from '../../lib/format'
import type { Valuation } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { TickerLogo } from '../ui/TickerLogo'

/** Named ticker sets, kept on the server so the phone sees them too. */
type SavedSet = { name: string; codes: string[] }
const SETS_KEY = 'compare_sets'
const MAX_SETS = 20

/** The ticker set: chips (each in its colour), an add box checked against
 *  moomoo, the user's saved sets, quick groups, the biggest names in a
 *  sector, and one ticker's industry peers (its moomoo industry plate). */
export function Picker({
  codes,
  setCodes,
  colorOf,
  setFocus,
}: {
  codes: string[]
  setCodes: (c: string[]) => void
  colorOf: (c: string) => string
  setFocus: (c: string | null) => void
}) {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sectors, setSectors] = useState<Valuation[] | null>(null)
  useEffect(() => {
    getValuations().then(setSectors).catch(() => setSectors([]))
  }, [])
  const confirm = useConfirm()
  const [sets, setSets] = useState<SavedSet[]>([])
  const [naming, setNaming] = useState<string | null>(null)
  useEffect(() => {
    getSetting<SavedSet[]>(SETS_KEY)
      .then((r) => setSets(Array.isArray(r.value) ? r.value : []))
      .catch(() => setSets([]))
  }, [])
  const storeSets = async (next: SavedSet[]) => {
    const prev = sets
    setSets(next)
    try {
      await putSetting(SETS_KEY, next)
    } catch {
      setSets(prev)
      setMsg("Couldn't save the set right now")
    }
  }
  const saveSet = async () => {
    const name = (naming ?? '').trim() || codes.map(displayCode).join(', ')
    setNaming(null)
    // the same name replaces the old set
    await storeSets([{ name, codes }, ...sets.filter((s) => s.name !== name)].slice(0, MAX_SETS))
  }
  const dropSet = async (s: SavedSet) => {
    const ok = await confirm({ title: `Delete "${s.name}"?`, message: `${s.codes.map(displayCode).join(', ')} will no longer be a saved set.`, confirmLabel: 'Delete', tone: 'danger' })
    if (ok) await storeSets(sets.filter((x) => x.name !== s.name))
  }
  const [peerBusy, setPeerBusy] = useState(false)
  const peersOf = async (c: string) => {
    setPeerBusy(true)
    setMsg(null)
    try {
      const p = await getComparePeers(c)
      if (p.codes.length < 2) setMsg(p.plate ? `${displayCode(c)} has no similar-sized peers in ${p.plate}` : `moomoo lists no industry for ${displayCode(c)}`)
      else {
        setCodes(p.codes)
        setMsg(`${p.plate}: ${displayCode(c)} and the ${p.codes.length - 1} closest in size (of ${p.size})`)
      }
    } catch {
      setMsg("Couldn't read the industry right now")
    } finally {
      setPeerBusy(false)
    }
  }
  const sectorNames = useMemo(
    () => [...new Set((sectors ?? []).map((v) => v.sector).filter((s): s is string => !!s))].sort(),
    [sectors],
  )
  const topOf = (sector: string) =>
    (sectors ?? [])
      .filter((v) => v.sector === sector && v.market_cap != null)
      .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0))
      .slice(0, MAX_COMPARE)
      .map((v) => v.code)

  const add = async () => {
    const raw = text.trim()
    if (!raw) return
    const bad = raw.split(/[\s,;]+/).filter((s) => s && !looksLikeTicker(s))
    if (bad.length) return setMsg(`"${bad[0]}" doesn't look like a ticker`)
    const want = parseCodes(raw).filter((c) => !codes.includes(c))
    if (!want.length) return setText('')
    setBusy(true)
    try {
      // only tickers moomoo knows
      const ok = new Set((await getQuotes(want)).filter((q) => q.last_price != null).map((q) => q.code))
      const good = want.filter((c) => ok.has(c))
      const room = MAX_COMPARE - codes.length
      setCodes([...codes, ...good.slice(0, room)])
      const unknown = want.filter((c) => !ok.has(c))
      setMsg(unknown.length ? `No quote for ${unknown.map(displayCode).join(', ')}` : good.length > room ? `Up to ${MAX_COMPARE} at a time` : null)
      setText('')
    } catch {
      setMsg("Couldn't check those tickers right now")
    } finally {
      setBusy(false)
    }
  }

  const chip = 'cursor-pointer whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-semibold transition'
  const same = (list: string[]) => list.length === codes.length && list.every((c) => codes.includes(c))
  return (
    <section
      className="relative overflow-hidden rounded-2xl border border-hairline bg-surface p-4"
      style={{ backgroundImage: 'radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, #f472b6 9%, transparent), transparent 55%)' }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {codes.map((c) => (
          <span
            key={c}
            data-cmp={c}
            onMouseEnter={() => setFocus(c)}
            onMouseLeave={() => setFocus(null)}
            className="inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-1 pr-1.5 text-[12.5px] font-semibold text-ink transition-all duration-200"
            style={{ borderColor: `${colorOf(c)}66`, background: `linear-gradient(90deg, ${colorOf(c)}26, transparent)` }}
          >
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf(c) }} />
            <TickerLogo symbol={displayCode(c)} size={18} rounded="rounded" />
            {displayCode(c)}
            <button
              type="button"
              onClick={() => setCodes(codes.filter((x) => x !== c))}
              aria-label={`Remove ${displayCode(c)}`}
              className="cursor-pointer rounded px-0.5 text-ink-muted hover:text-ink"
            >
              ✕
            </button>
          </span>
        ))}
        {codes.length < MAX_COMPARE && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void add()
            }}
            className="flex min-w-[10rem] flex-1 items-center gap-1.5"
          >
            <input
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setMsg(null)
              }}
              placeholder="Add tickers: AMD, INTC…"
              className="min-w-0 flex-1 rounded-full border border-hairline bg-page px-3 py-1 text-[13px] text-ink placeholder:text-ink-muted focus:border-edge focus:outline-none"
            />
            <button type="submit" disabled={busy || !text.trim()} className={`${chip} border-brand/50 text-brand disabled:opacity-40`}>
              {busy ? 'Checking…' : 'Add'}
            </button>
          </form>
        )}
        {codes.length > 0 && (
          <button type="button" onClick={() => setCodes([])} className="ml-auto cursor-pointer text-[12px] font-semibold text-ink-muted hover:text-ink">
            Clear
          </button>
        )}
      </div>
      {msg && <p className="mt-1.5 text-[12px] text-warn">{msg}</p>}
      {(sets.length > 0 || codes.length > 1) && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">My Sets</span>
          {sets.map((s) => (
            <span key={s.name} className={`inline-flex items-center rounded-full border text-[12px] font-semibold transition ${same(s.codes) ? 'border-[#f472b6]/60 bg-[#f472b6]/10 text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'}`}>
              <button type="button" onClick={() => setCodes(s.codes.slice(0, MAX_COMPARE))} title={s.codes.map(displayCode).join(', ')} className="max-w-[14rem] cursor-pointer truncate py-1 pl-2.5 pr-1">
                {s.name}
              </button>
              <button type="button" onClick={() => void dropSet(s)} aria-label={`Delete set ${s.name}`} className="cursor-pointer rounded-full py-1 pl-0.5 pr-2 text-ink-muted hover:text-down">
                ✕
              </button>
            </span>
          ))}
          {codes.length > 1 &&
            !sets.some((s) => same(s.codes)) &&
            (naming == null ? (
              <button type="button" onClick={() => setNaming('')} className={`${chip} border-dashed border-[#f472b6]/50 text-[#f472b6] hover:bg-[#f472b6]/10`}>
                ★ Save This Set
              </button>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void saveSet()
                }}
                className="flex items-center gap-1"
              >
                <input
                  autoFocus
                  value={naming}
                  onChange={(e) => setNaming(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && setNaming(null)}
                  maxLength={40}
                  placeholder={codes.map(displayCode).join(', ')}
                  className="w-44 rounded-full border border-hairline bg-page px-3 py-1 text-[12px] text-ink placeholder:text-ink-muted focus:border-edge focus:outline-none"
                />
                <button type="submit" className={`${chip} border-[#f472b6]/50 text-[#f472b6]`}>
                  Save
                </button>
                <button type="button" onClick={() => setNaming(null)} className="cursor-pointer px-1 text-[12px] text-ink-muted hover:text-ink">
                  Cancel
                </button>
              </form>
            ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Quick Groups</span>
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            title={p.blurb}
            onClick={() => setCodes(p.codes)}
            className={`${chip} ${same(p.codes) ? 'border-edge bg-edge text-ink' : 'border-hairline text-ink-muted hover:text-ink-2'}`}
          >
            {p.label}
          </button>
        ))}
        {sectorNames.length > 0 && (
          <select
            value=""
            onChange={(e) => e.target.value && setCodes(topOf(e.target.value))}
            title="The biggest S&P 500 companies in one sector, by market cap"
            className={`${chip} border-hairline bg-transparent text-ink-muted hover:text-ink-2`}
          >
            <option value="">Top {MAX_COMPARE} in a Sector…</option>
            {sectorNames.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
        {codes.length > 0 && (
          <select
            value=""
            disabled={peerBusy}
            onChange={(e) => e.target.value && void peersOf(e.target.value)}
            title="One ticker and the companies closest to it in size in its moomoo industry"
            className={`${chip} border-hairline bg-transparent text-ink-muted hover:text-ink-2 disabled:opacity-50`}
          >
            <option value="">{peerBusy ? 'Finding Peers…' : 'Industry Peers of…'}</option>
            {codes.map((c) => (
              <option key={c} value={c}>
                {displayCode(c)}
              </option>
            ))}
          </select>
        )}
      </div>
    </section>
  )
}

