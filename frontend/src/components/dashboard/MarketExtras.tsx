import { useCallback, useEffect, useRef, useState } from 'react'
import { checkMarketExtras, getMarketExtras } from '../../api/client'
import type { Account, ListsData, MacroData, MarketExtras, MoverRow } from '../../types'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import { CheckPrompt } from '../ui/CheckButton'
import { RefreshIcon, refreshNote } from '../stock/MoreData'
import { InfoTip } from '../ui/Tooltip'
import { useInWidget } from './widgetContext'

/* Dashboard cards fed by moomoo's market-wide data (services/market_extras.py):
 * Macro (FedWatch odds + the next two weeks' US economic events) and Market
 * Lists (pre-market, after-hours, gainers, losers, most discussed, sectors,
 * analyst up/downgrades). Saved answers show at once; Update fetches fresh. */

type Kind = 'macro' | 'lists'

const ago = (iso: string) => {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (mins < 60) return `${Math.max(1, mins)}m ago`
  const h = Math.round(mins / 60)
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const ymd = (d: string) => {
  const [, m, day] = d.split('-')
  return `${MONTHS[Number(m) - 1]} ${Number(day)}`
}
const signed = (v: number | null, dp = 1) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(dp)}%`)
const tone = (v: number | null) => (v == null ? 'text-ink-muted' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink-2')
const money = (v: number | null) => (v == null ? '—' : `$${v.toFixed(2)}`)

/** US extended session (04:00-20:00 New York, weekdays): when the lists move. */
function usSessionOpen(now = new Date()): boolean {
  const ny = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }))
  const day = ny.getDay()
  const mins = ny.getHours() * 60 + ny.getMinutes()
  return day >= 1 && day <= 5 && mins >= 240 && mins < 1200
}

/* How old a saved answer may get before the card reloads it by itself. */
const maxAge = (kind: Kind) => (kind === 'macro' ? 86_400_000 : usSessionOpen() ? 15 * 60_000 : 12 * 3_600_000)

function useMarketExtras(kinds: Kind[]) {
  const [data, setData] = useState<MarketExtras | null>(null)
  const [busy, setBusy] = useState<Set<Kind>>(new Set())
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    getMarketExtras()
      .then((d) => alive && setData(d))
      .catch(() => alive && setData({}))
    return () => {
      alive = false
    }
  }, [])
  const check = useCallback((kinds: Kind[], quiet = false) => {
    setBusy((b) => new Set([...b, ...kinds]))
    if (!quiet) setError(null)
    return checkMarketExtras(kinds)
      .then((d) => {
        setData((p) => ({ ...(p ?? {}), ...d }))
        if (!quiet) refreshNote(kinds, d._up_to_date, d._next_in)
        const err = kinds.map((k) => d._errors?.[k]).find(Boolean)
        if (err && !quiet) setError(err)
      })
      .catch((e: Error) => {
        if (!quiet) setError(e.message)
      })
      .finally(() => setBusy((b) => new Set([...b].filter((k) => !kinds.includes(k)))))
  }, [])
  // Auto-load what's missing or old once the saved copy is in, then look again
  // every 5 min while the Dashboard stays open (only refetches when stale).
  const dataRef = useRef(data)
  dataRef.current = data
  const loaded = data !== null
  useEffect(() => {
    if (!loaded) return
    const tick = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (document.visibilityState === 'hidden') return
      const d = dataRef.current ?? {}
      const now = Date.now()
      const stale = kinds.filter((k) => {
        const s = d[k]
        return !s || now - new Date(s.fetched_at).getTime() > maxAge(k)
      })
      if (stale.length) void check(stale, true)
    }
    tick()
    const t = window.setInterval(tick, 5 * 60_000)
    return () => window.clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, check, kinds.join()])
  return { data, busy, error, check }
}

function Card({
  title,
  tip,
  fetchedAt,
  busy,
  onCheck,
  children,
}: {
  title: string
  tip: string
  fetchedAt?: string
  busy: boolean
  onCheck: () => void
  children: React.ReactNode
}) {
  if (useInWidget()) {
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {fetchedAt && (
          <div className="flex items-center justify-end gap-1.5 text-[11px] text-ink-muted">
            Updated {ago(fetchedAt)}
            <RefreshIcon busy={busy} onClick={onCheck} />
          </div>
        )}
        {children}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-hairline bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-2">
          {title}
          <InfoTip content={tip} maxWidth="22rem" />
        </h3>
        {fetchedAt && (
          <div className="flex items-center gap-2">
            <span className="hidden text-[11px] text-ink-muted sm:inline">Updated {ago(fetchedAt)}</span>
            <RefreshIcon busy={busy} onClick={onCheck} />
          </div>
        )}
      </div>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------- Macro

function MacroBody({ m }: { m: MacroData }) {
  const now = Date.now() / 1000
  const upcoming = m.events.filter((e) => (e.ts ?? 0) >= now - 12 * 3600)
  const high = upcoming.filter((e) => e.importance === 'high')
  const shown = (high.length >= 4 ? high : upcoming).slice(0, 8)
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Fed Rate Odds (FedWatch)</p>
        <ul className="space-y-2">
          {m.fed.slice(0, 3).map((mt) => (
            <li key={mt.date} className="space-y-1">
              <div className="flex items-baseline justify-between text-[12.5px]">
                <span className="font-semibold text-ink">{ymd(mt.date)} meeting</span>
                <span className="text-ink-muted">most likely {mt.odds[0]?.range ?? '—'}</span>
              </div>
              <div className="flex h-2 overflow-hidden rounded-full bg-page" role="img" aria-label={mt.odds.map((o) => `${o.range} ${o.prob}%`).join(', ')}>
                {mt.odds.map((o, i) => (
                  <span
                    key={o.range}
                    title={`${o.range}: ${o.prob?.toFixed(1)}%`}
                    className="h-full border-r-2 border-surface last:border-r-0"
                    style={{ width: `${o.prob ?? 0}%`, background: i === 0 ? '#3987e5' : i === 1 ? '#1fb3a6' : '#5a5a56' }}
                  />
                ))}
              </div>
              <p className="text-[11px] tabular-nums text-ink-muted">
                {mt.odds.slice(0, 3).map((o) => `${o.range} ${o.prob?.toFixed(0)}%`).join(' · ')}
              </p>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-1.5">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
          {high.length >= 4 ? 'High-Impact US Events' : 'Upcoming US Events'}
        </p>
        {shown.length === 0 ? (
          <p className="text-[12.5px] text-ink-muted">No medium or high-impact events in the next two weeks.</p>
        ) : (
          <ul className="divide-y divide-hairline">
            {shown.map((e, i) => {
              const d = e.ts ? new Date(e.ts * 1000) : null
              return (
                <li key={i} className="flex items-center gap-2 py-1.5 text-[12.5px]">
                  <span className="w-[4.5rem] shrink-0 text-[11px] tabular-nums text-ink-muted">
                    {d ? `${WD[d.getDay()]} ${d.getDate()} ${d.toTimeString().slice(0, 5)}` : '—'}
                  </span>
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${e.importance === 'high' ? 'bg-down' : 'bg-warn'}`} title={`${e.importance} impact`} />
                  <span className="min-w-0 flex-1 truncate text-ink-2">{e.title}</span>
                  <span className="shrink-0 text-right text-[11px] tabular-nums text-ink-muted">
                    {e.actual ? <span className="font-semibold text-ink">{e.actual}</span> : e.consensus ? `exp ${e.consensus}` : e.previous ? `prev ${e.previous}` : ''}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Lists

const TABS: { key: keyof ListsData; label: string }[] = [
  { key: 'gainers', label: 'Gainers' },
  { key: 'losers', label: 'Losers' },
  { key: 'pre_market', label: 'Pre-Market' },
  { key: 'after_hours', label: 'After-Hours' },
  { key: 'hot', label: 'Most Discussed' },
  { key: 'sectors', label: 'Sectors' },
  { key: 'rating_changes', label: 'Up/Downgrades' },
]

function MoverList({ rows, account }: { rows: MoverRow[]; account: Account }) {
  if (!rows.length) return <p className="py-6 text-center text-[12.5px] text-ink-muted">Nothing in this list right now (it fills during its session).</p>
  return (
    <ul className="divide-y divide-hairline">
      {rows.slice(0, 10).map((r) => (
        <li key={r.code}>
          <a href={stockHref(r.code, account)} className="flex items-center gap-2 rounded px-1 py-1.5 text-[12.5px] hover:bg-page">
            <span className="w-14 shrink-0 font-semibold text-ink">{displayCode(r.code)}</span>
            <span className="min-w-0 flex-1 truncate text-ink-muted">{r.name}</span>
            <span className="w-16 shrink-0 text-right tabular-nums text-ink-2">{money(r.price)}</span>
            <span className={`w-16 shrink-0 text-right font-semibold tabular-nums ${tone(r.change)}`}>{signed(r.change)}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}

function ListsBody({ l, account }: { l: ListsData; account: Account }) {
  const [tab, setTab] = useState<keyof ListsData>('gainers')
  return (
    <div className="space-y-2">
      <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`shrink-0 rounded-lg px-2.5 py-1 text-[12px] font-semibold transition ${tab === t.key ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'hot' ? (
        <ul className="divide-y divide-hairline">
          {l.hot.slice(0, 10).map((h, i) => (
            <li key={h.code} className="flex items-center gap-2 py-1.5 text-[12.5px]">
              <span className="w-4 shrink-0 text-right text-[11px] text-ink-muted">{i + 1}</span>
              <a href={stockHref(h.code, account)} className="w-14 shrink-0 font-semibold text-ink ticker-link">
                {displayCode(h.code)}
              </a>
              {h.news && h.news_url ? (
                <a href={h.news_url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-ink-muted hover:text-ink-2">
                  {h.news}
                </a>
              ) : (
                <span className="min-w-0 flex-1 truncate text-ink-muted">{h.name}</span>
              )}
            </li>
          ))}
        </ul>
      ) : tab === 'sectors' ? (
        <SectorList l={l} />
      ) : tab === 'rating_changes' ? (
        <ul className="divide-y divide-hairline">
          {l.rating_changes.slice(0, 12).map((r, i) => {
            const up = r.type === 'upgrade'
            return (
              <li key={i} className="flex items-center gap-2 py-1.5 text-[12.5px]">
                <span className={`w-4 shrink-0 text-center font-bold ${up ? 'text-up' : 'text-down'}`}>{up ? '▲' : '▼'}</span>
                <a href={stockHref(r.code, account)} className="w-14 shrink-0 font-semibold text-ink ticker-link">
                  {displayCode(r.code)}
                </a>
                <span className="min-w-0 flex-1 truncate text-ink-muted">
                  {r.firm} · {r.prev_rating && r.prev_rating !== r.rating ? `${r.prev_rating} → ` : ''}
                  {r.rating}
                </span>
                <span className="shrink-0 tabular-nums text-ink-2">
                  {r.prev_target != null && <span className="text-ink-muted">{money(r.prev_target)} → </span>}
                  {money(r.target)}
                </span>
              </li>
            )
          })}
        </ul>
      ) : (
        <MoverList rows={l[tab] as MoverRow[]} account={account} />
      )}
    </div>
  )
}

function SectorList({ l }: { l: ListsData }) {
  const s = [...l.sectors].sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
  const rows = [...s.slice(0, 5), ...s.slice(-5)]
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.change ?? 0)))
  return (
    <ul className="space-y-1">
      {rows.map((r, i) => (
        <li key={r.name} className={`flex items-center gap-2 text-[12.5px] ${i === 5 ? 'border-t border-hairline pt-1.5' : ''}`}>
          <span className="min-w-0 flex-1 truncate text-ink-2" title={`${r.up} up · ${r.down} down${r.leader ? ` · leader ${displayCode(r.leader)}` : ''}`}>
            {r.name}
          </span>
          <span className="relative h-2 w-20 shrink-0 rounded-full bg-page">
            <span
              className={`absolute top-0 h-2 rounded-full ${(r.change ?? 0) >= 0 ? 'left-1/2 bg-up' : 'right-1/2 bg-down'}`}
              style={{ width: `${(Math.abs(r.change ?? 0) / max) * 50}%` }}
            />
          </span>
          <span className={`w-14 shrink-0 text-right font-semibold tabular-nums ${tone(r.change)}`}>{signed(r.change)}</span>
        </li>
      ))}
    </ul>
  )
}

// ---------------------------------------------------------------- widgets

const MACRO_TIP =
  "FedWatch: the market's odds (from fed funds futures) for where the Fed sets rates at each meeting. Events: the next two weeks' medium and high-impact US data (CPI, jobs, GDP…), when big moves cluster. Times are your local time."
const LISTS_TIP =
  "moomoo's market-wide lists. Gainers / Losers keep only $1B+ companies with real volume; Pre-Market / After-Hours keep names with $2M+ traded; Sectors shows the 5 best and worst industries today; Up/Downgrades are the latest analyst rating changes."
const MACRO: Kind[] = ['macro']
const LISTS: Kind[] = ['lists']

export function MacroWidget() {
  const x = useMarketExtras(MACRO)
  const macro = x.data?.macro
  return (
    <Card title="Macro" tip={MACRO_TIP} fetchedAt={macro?.fetched_at} busy={x.busy.has('macro')} onCheck={() => void x.check(MACRO)}>
      {x.data === null ? (
        <div className="h-24 animate-pulse rounded-lg bg-page/50" />
      ) : macro ? (
        <MacroBody m={macro.data} />
      ) : (
        <CheckPrompt busy={x.busy.has('macro')} onClick={() => void x.check(MACRO)} text="Load the Fed's rate odds and the next two weeks of US economic events." />
      )}
      {x.error && <p className="text-[11.5px] text-warn">Update failed: {x.error}</p>}
    </Card>
  )
}

export function MoversWidget({ account }: { account: Account }) {
  const x = useMarketExtras(LISTS)
  const lists = x.data?.lists
  return (
    <Card title="Market Lists" tip={LISTS_TIP} fetchedAt={lists?.fetched_at} busy={x.busy.has('lists')} onCheck={() => void x.check(LISTS)}>
      {x.data === null ? (
        <div className="h-24 animate-pulse rounded-lg bg-page/50" />
      ) : lists ? (
        <ListsBody l={lists.data} account={account} />
      ) : (
        <CheckPrompt busy={x.busy.has('lists')} onClick={() => void x.check(LISTS)} text="Load today's gainers, losers, pre-market and after-hours movers, sectors and analyst changes." />
      )}
      {x.error && <p className="text-[11.5px] text-warn">Update failed: {x.error}</p>}
    </Card>
  )
}
