import { ReadableText } from '../ui/ReadableText'
import { TermLink } from '../learn/TermLink'
import { requestRefreshAll } from '../../lib/refreshAll'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bar, BarChart, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { checkStockExtras, getStockExtras } from '../../api/client'
import type {
  BusinessData,
  FlowData,
  MorningstarData,
  RatingsData,
  Saved,
  ShortData,
  StockExtraKind,
  StockExtras,
} from '../../types'
import { CheckPrompt } from '../ui/CheckButton'
import { pushToast } from '../../lib/toast'
import { InfoTip } from '../ui/Tooltip'
import { ReadMoreButton } from '../ui/Disclosure'
import { ShowMoreButton } from '../ui/ShowMore'
import { GoLink } from '../ui/GoLink'

/* The stock page's on-demand moomoo panels (services/market_extras.py):
 * Morningstar, Valuation History (ValuationHistory.tsx), Analyst Ratings, Business & Dividends, and
 * Short Interest & Money Flow. A visit shows only what's saved; each panel's
 * Check fetches its own data (no history-download quota is used). */

const UP = '#0ca30c'
const DOWN = '#d03b3b'
const INK_MUTED = '#898781'
const HAIRLINE = '#2c2c2a'
const SURFACE = '#1a1a19'
const ACCENT = '#3987e5'
const MSTAR = '#e08a3c'
// Recharts tooltips: without an explicit text colour the value line falls back
// to the series' fill (undefined on a per-Cell bar = black on the dark box).
const TIP = {
  contentStyle: { background: SURFACE, border: `1px solid ${HAIRLINE}`, borderRadius: 8, fontSize: 12 },
  labelStyle: { color: '#c3c2b7' },
  itemStyle: { color: '#ffffff' },
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const shortDate = (d: string | null | undefined) => {
  if (!d) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d)
  if (m) return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`
  const us = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(d) // moomoo dividends: MM/DD/YYYY
  return us ? `${MONTHS[Number(us[1]) - 1]} ${Number(us[2])}, ${us[3]}` : d
}
const ago = (iso: string) => {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (mins < 60) return `${Math.max(1, mins)}m ago`
  const h = Math.round(mins / 60)
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}
const big = (v: number | null | undefined, cur = '$') => {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = v < 0 ? '−' : ''
  if (a >= 1e12) return `${s}${cur}${(a / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${s}${cur}${(a / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${s}${cur}${(a / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `${s}${cur}${(a / 1e3).toFixed(0)}K`
  return `${s}${cur}${a.toFixed(0)}`
}
const money = (v: number | null | undefined) => (v == null ? '—' : `$${v.toFixed(2)}`)
const pct = (v: number | null | undefined, dp = 1) => (v == null ? '—' : `${v.toFixed(dp)}%`)
const signed = (v: number, dp = 1) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(dp)}%`

const Label = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{children}</p>
)

function Tile({ label, value, sub, tone, term }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: string; term?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-hairline bg-page/50 px-2.5 py-1.5 sm:px-3 sm:py-2">
      <Label>{term ? <TermLink term={term}>{label}</TermLink> : label}</Label>
      <p className={`mt-0.5 truncate text-[15px] font-semibold tabular-nums ${tone ?? 'text-ink'}`}>{value}</p>
      {sub && <p className="truncate text-[11px] text-ink-muted">{sub}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- data hook

/* How old a saved answer may get before the panel reloads it by itself (none of
 * these calls uses the history-download quota; Update still refreshes at will). */
const DAY = 86_400_000
const MAX_AGE: Record<StockExtraKind, number> = {
  morningstar: 7 * DAY,
  business: 7 * DAY,
  ratings: DAY,
  valuation: DAY,
  short: DAY,
  flow: DAY,
}
const ALL_KINDS = Object.keys(MAX_AGE) as StockExtraKind[]

const mins = (s: number) => (s >= 3600 ? `${Math.round(s / 3600)}h` : `${Math.max(1, Math.round(s / 60))}m`)

/** After a manual refresh: say when nothing (or only part) was re-fetched
 *  because the saved copy is already current (the server's refresh floor). */
export function refreshNote(asked: string[], upToDate: string[] | undefined, nextIn: Record<string, number> | undefined) {
  const fresh = (upToDate ?? []).filter((k) => asked.includes(k))
  if (!fresh.length) return
  const soonest = Math.min(...fresh.map((k) => nextIn?.[k] ?? 0))
  if (fresh.length === asked.length) {
    pushToast(`Already up to date — you have the latest data. Next refresh in ${mins(soonest)}.`, { tone: 'info' })
  } else {
    pushToast(`Refreshed ${asked.length - fresh.length} section${asked.length - fresh.length === 1 ? '' : 's'}; ${fresh.length} already up to date.`, { tone: 'info' })
  }
}

/** Saved extras for one stock + a per-panel Check. With `auto`, sections that
 *  are missing or older than MAX_AGE load themselves once the saved copy is in. */
export function useStockExtras(code: string, auto = true) {
  const [data, setData] = useState<StockExtras | null>(null)
  const [busy, setBusy] = useState<Set<StockExtraKind>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    let alive = true
    setData(null)
    setErrors({})
    getStockExtras(code)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData({}))
    return () => {
      alive = false
    }
  }, [code])

  const check = useCallback(
    (kinds: StockExtraKind[], quiet = false) => {
      setBusy((b) => new Set([...b, ...kinds]))
      return checkStockExtras(code, kinds)
        .then((d) => {
          setData((prev) => ({ ...(prev ?? {}), ...d }))
          if (!quiet) refreshNote(kinds, d._up_to_date, d._next_in)
          setErrors((e) => {
            const next = { ...e }
            for (const k of kinds) delete next[k]
            return quiet ? next : { ...next, ...(d._errors ?? {}) }
          })
        })
        .catch((err: Error) => {
          if (!quiet) setErrors((e) => ({ ...e, ...Object.fromEntries(kinds.map((k) => [k, err.message])) }))
        })
        .finally(() => setBusy((b) => new Set([...b].filter((k) => !kinds.includes(k)))))
    },
    [code],
  )
  // Auto-load: once per stock visit, only the stale sections, only online.
  const [autoDone, setAutoDone] = useState<string | null>(null)
  useEffect(() => {
    if (!auto || data === null || autoDone === code) return
    setAutoDone(code)
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const now = Date.now()
    const stale = ALL_KINDS.filter((k) => {
      const s = data[k]
      return !s || now - new Date(s.fetched_at).getTime() > MAX_AGE[k]
    })
    if (stale.length) void check(stale, true)
  }, [auto, data, code, autoDone, check])

  const refreshAll = useCallback(() => check(ALL_KINDS), [check])
  return { data, busy, errors, check, refreshAll }
}
export type StockExtrasState = ReturnType<typeof useStockExtras>

/** Panel chrome: title row with "updated Xh ago" + Check, the empty prompt, errors. */
export function Panel<T>({
  x,
  kinds,
  saved,
  title,
  tip,
  prompt,
  term,
  children,
}: {
  x: StockExtrasState
  kinds: StockExtraKind[]
  saved: Saved<T> | undefined
  title: string
  /** the Financial Terms entry the title opens (in the drawer) */
  term?: string
  tip?: string
  prompt: string
  children: (d: T) => React.ReactNode
}) {
  const busy = kinds.some((k) => x.busy.has(k))
  const err = kinds.map((k) => x.errors[k]).find(Boolean)
  const loading = x.data === null
  return (
    <div className="flex h-full flex-col gap-2.5 rounded-xl border border-hairline bg-surface p-3 sm:gap-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 data-toc={title} className="flex items-center gap-2 text-[13.5px] font-semibold text-ink-2" style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}>
          <span className="h-3.5 w-1 shrink-0 rounded-full" style={{ background: 'var(--grp, #3987e5)' }} />
          {term ? <TermLink term={term}>{title}</TermLink> : title}
          {tip && saved && !saved.data.empty && <InfoTip content={tip} maxWidth="22rem" />}
        </h3>
        {saved && (
          <div className="flex items-center gap-1.5">
            <span className="hidden text-[11px] text-ink-muted sm:inline">Updated {ago(saved.fetched_at)}</span>
            <RefreshIcon busy={busy} onClick={() => void x.check(kinds)} />
          </div>
        )}
      </div>
      {loading ? (
        <div className="h-16 animate-pulse rounded-lg bg-page/50" />
      ) : !saved ? (
        <CheckPrompt busy={busy} onClick={() => void x.check(kinds)} text={prompt} />
      ) : saved.data.empty ? (
        <p className="text-[12.5px] text-ink-muted">moomoo has no data for this one.</p>
      ) : (
        children(saved.data)
      )}
      {err && <p className="text-[11.5px] text-warn">Check failed: {err}</p>}
    </div>
  )
}

/** The round refresh icon: reloads from moomoo (the server answers from the
 *  database instead when the saved copy is already current). */
export function RefreshIcon({ busy, onClick, label = 'Refresh from moomoo' }: { busy: boolean; onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={label}
      aria-label={label}
      className="group/r inline-flex h-7 w-7 items-center justify-center rounded-full border border-edge text-ink-muted transition hover:border-ink-muted hover:text-ink disabled:opacity-60"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`h-3.5 w-3.5 transition-transform duration-500 group-hover/r:rotate-180 ${busy ? 'motion-safe:animate-spin' : ''}`}>
        <path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7" />
      </svg>
    </button>
  )
}

/** The page-wide ↻ Refresh — the same action as Refresh All, small enough to
 *  ride in the title row and the sticky header so it's always in reach while
 *  you scroll. `checks` = also re-run the moomoo data checks (not for funds). */
export function PageRefreshButton({ x, checks = true, label = true }: { x: StockExtrasState; checks?: boolean; label?: boolean }) {
  const [spin, setSpin] = useState(false)
  const busy = spin || x.busy.size > 0
  return (
    <button
      type="button"
      onClick={() => {
        requestRefreshAll()
        if (checks) void x.refreshAll()
        setSpin(true)
        window.setTimeout(() => setSpin(false), 1200) // the page re-reads in the background; a beat of feedback
      }}
      disabled={busy}
      title="Refresh everything on this page — price, profile, key metrics, ValueSource, scorecard, chart, sources, news and the moomoo checks"
      aria-label="Refresh all data on this page"
      className="group/r inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-edge bg-surface px-2.5 py-1 text-[12px] font-semibold text-ink-2 transition hover:border-brand/50 hover:text-ink disabled:opacity-60"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`h-3.5 w-3.5 transition-transform duration-500 group-hover/r:rotate-180 ${busy ? 'motion-safe:animate-spin' : ''}`} aria-hidden>
        <path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7" />
      </svg>
      {label && <span>{busy ? 'Refreshing…' : 'Refresh All'}</span>}
    </button>
  )
}

/** "moomoo data · oldest updated 2h ago" — how fresh the moomoo checks are.
 *  The ↻ Refresh All button itself sits in the title row and the sticky
 *  header (PageRefreshButton), so it's always in reach. */
export function RefreshAllBar({ x }: { x: StockExtrasState }) {
  const stamps = ALL_KINDS.map((k) => x.data?.[k]?.fetched_at).filter((t): t is string => !!t)
  const oldest = stamps.length ? stamps.reduce((a, b) => (a < b ? a : b)) : null
  if (!oldest) return null
  return (
    <span className="text-[11.5px] text-ink-muted" title="When the oldest of the moomoo checks (Morningstar, ratings, valuation, business, short interest, money flow) was last fetched">
      moomoo data · oldest updated {ago(oldest)}
    </span>
  )
}

// ---------------------------------------------------------------- Morningstar

function Stars({ n }: { n: number }) {
  return (
    <span className="tracking-[0.1em]" aria-label={`${n} of 5 stars`}>
      <span style={{ color: MSTAR }}>{'★'.repeat(n)}</span>
      <span className="text-edge">{'★'.repeat(Math.max(0, 5 - n))}</span>
    </span>
  )
}

function Chip({ label, value, tone }: { label: string; value: string | null; tone?: 'good' | 'bad' }) {
  if (!value) return null
  const cls = tone === 'good' ? 'border-up/40 text-up' : tone === 'bad' ? 'border-down/40 text-down' : 'border-edge text-ink-2'
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[11px] ${cls}`}>
      <span className="text-ink-muted">{label} </span>
      <span className="font-semibold">{value}</span>
    </span>
  )
}

const GOOD = new Set(['Wide', 'Exemplary', 'Low', 'Strong'])
const BAD = new Set(['None', 'Poor', 'Very High', 'Extreme', 'Weak'])
const chipTone = (v: string | null) => (v && GOOD.has(v) ? 'good' : v && BAD.has(v) ? 'bad' : undefined)

export function MorningstarPanel({ x, lastPrice }: { x: StockExtrasState; lastPrice: number | null }) {
  return (
    <Panel<MorningstarData>
      x={x}
      kinds={['morningstar']}
      saved={x.data?.morningstar}
      title="Morningstar Rating"
      tip="Morningstar's star rating (5 = most undervalued vs its fair value) and fair value. 'Analyst' means a Morningstar analyst covers it; 'Quant' is their model's estimate for names without one. The fair value also shows on the price chart as an orange line."
      prompt="See Morningstar's star rating, fair value, moat and the bull / bear case for this stock."
    >
      {(m) => {
        const gap = m.fair_value && lastPrice ? (lastPrice / m.fair_value - 1) * 100 : null
        const cases = [
          { t: 'Bull Case', items: m.bull, c: 'text-up', dot: 'bg-up' },
          { t: 'Bear Case', items: m.bear, c: 'text-down', dot: 'bg-down' },
        ].filter((col) => col.items.length > 0)
        const note = m.note_title && m.note
        const cols = cases.length + (note ? 1 : 0)
        // the columns of row 2: as many as there are (a lone column takes the row).
        // An opened analyst note drops to its own full-width row below, so it
        // reads wide instead of running long down a narrow column; the bull and
        // bear cases then share the row above.
        const grid =
          cols >= 3
            ? '@3xl/stock:grid-cols-2 @5xl/stock:grid-cols-3 @5xl/stock:[&:has([data-expanded])]:grid-cols-2'
            : cols === 2
              ? '@3xl/stock:grid-cols-2'
              : ''
        return (
          // Two rows that fill the panel on a wide page: the numbers and chips
          // side by side, then the bull case, bear case and analyst note as
          // columns (stacked on a phone).
          <div className="space-y-3">
            <div className="flex flex-col gap-3 @4xl/stock:flex-row @4xl/stock:items-center">
              <div className="grid grid-cols-2 gap-2 @2xl/stock:grid-cols-3 @4xl/stock:w-[34rem] @4xl/stock:shrink-0">
                <Tile
                  label={m.type === 'quantitative' ? 'Stars (Quant)' : 'Stars (Analyst)'}
                  value={m.stars ? <Stars n={m.stars} /> : '—'}
                  sub={m.stars_date ? `as of ${shortDate(m.stars_date)}` : undefined}
                />
                <Tile label="Fair Value" value={money(m.fair_value)} sub={m.fair_value_date ? `set ${shortDate(m.fair_value_date)}` : undefined} />
                <Tile
                  label="Price vs Fair Value"
                  value={gap == null ? '—' : gap < 0 ? `${Math.abs(gap).toFixed(0)}% below` : `${gap.toFixed(0)}% above`}
                  tone={gap == null ? undefined : gap < 0 ? 'text-up' : 'text-down'}
                  sub={lastPrice ? `price ${money(lastPrice)}` : undefined}
                />
              </div>
              <div className="flex flex-wrap gap-1.5 @4xl/stock:flex-1">
                <Chip label="Moat" value={m.moat} tone={chipTone(m.moat)} />
                <Chip label="Uncertainty" value={m.uncertainty} tone={chipTone(m.uncertainty)} />
                <Chip label="Capital Allocation" value={m.capital_allocation} tone={chipTone(m.capital_allocation)} />
                <Chip label="Financial Health" value={m.financial_health} tone={chipTone(m.financial_health)} />
                {m.pdf_url && (
                  <GoLink href={m.pdf_url} external>
                    Full Morningstar Report (PDF)
                  </GoLink>
                )}
              </div>
            </div>
            {cols > 0 && (
              <div className={`grid gap-4 ${grid}`}>
                {cases.map((col) => (
                  <div key={col.t} className="min-w-0 space-y-1.5">
                    <p className={`text-[11.5px] font-semibold ${col.c}`}>{col.t}</p>
                    <CaseList items={col.items} dot={col.dot} />
                  </div>
                ))}
                {note && (
                  <div className={`read-full min-w-0 space-y-1 rounded-lg border border-hairline bg-page/40 p-3 [&:has([data-expanded])]:col-span-full! ${cols >= 3 ? '@3xl/stock:col-span-2 @5xl/stock:col-span-1' : ''}`}>
                    <Label>Latest Analyst Note{m.note_date ? ` · ${shortDate(m.note_date)}` : ''}</Label>
                    <p className="text-[13.5px] font-semibold text-read-strong text-balance">{m.note_title}</p>
                    <ReadableText text={m.note as string} variant="note" collapsed size="text-[13.5px]" />
                  </div>
                )}
              </div>
            )}
            {!m.note && m.thesis && <ReadableText text={m.thesis} variant="note" collapsed size="text-[13.5px] sm:text-[14.5px]" />}
          </div>
        )
      }}
    </Panel>
  )
}

/** Bull / bear points: all of them on a wide screen; two on a phone, the rest
 *  behind "+N more" (the five-and-five ran over a screen). */
function CaseList({ items, dot }: { items: string[]; dot: string }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <ul className="space-y-1.5">
        {items.map((b, i) => (
          <li key={i} className={`gap-2 text-[12.5px] leading-snug text-ink-2 ${!all && i >= 2 ? 'hidden sm:flex' : 'flex'}`}>
            <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
            {b}
          </li>
        ))}
      </ul>
      {items.length > 2 && (
        <ReadMoreButton open={all} onToggle={() => setAll(!all)} label={`+${items.length - 2} More`} className="sm:hidden" />
      )}
    </>
  )
}

// ---------------------------------------------------------------- Analyst ratings

const ratingCls = (r: string | null) => {
  const v = (r ?? '').toUpperCase()
  if (v.includes('BUY') || v.includes('OUTPERFORM') || v.includes('OVERWEIGHT')) return 'bg-up/15 text-up'
  if (v.includes('SELL') || v.includes('UNDER')) return 'bg-down/15 text-down'
  return 'bg-edge/60 text-ink-2'
}

export function AnalystRatingsPanel({ x, lastPrice }: { x: StockExtrasState; lastPrice: number | null }) {
  const [all, setAll] = useState(false)
  return (
    <Panel<RatingsData>
      x={x}
      kinds={['ratings']}
      saved={x.data?.ratings}
      title="Analyst Ratings"
        term="analyst-rating"
      tip="Each research firm's latest rating and price target, newest first, with the change from its previous call. Sourced from TipRanks via moomoo."
      prompt="List each research firm's latest rating and price target for this stock."
    >
      {(r) => {
        const recent = r.firms.filter((f) => f.date && Date.now() - new Date(f.date).getTime() < 90 * 86_400_000)
        const counted = recent.length ? recent : r.firms
        const buys = counted.filter((f) => ratingCls(f.rating).includes('up')).length
        const sells = counted.filter((f) => ratingCls(f.rating).includes('down')).length
        const targets = counted.map((f) => f.target).filter((t): t is number => t != null).sort((a, b) => a - b)
        const median = targets.length ? targets[Math.floor(targets.length / 2)] : null
        const shown = all ? r.firms : r.firms.slice(0, 8)
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Tile label="Last 90 Days" value={`${counted.length} firms`} sub={`${buys} buy · ${counted.length - buys - sells} hold · ${sells} sell`} />
              <Tile
                label="Median Target"
                value={money(median)}
                tone={median && lastPrice ? (median > lastPrice ? 'text-up' : 'text-down') : undefined}
                sub={median && lastPrice ? `${signed((median / lastPrice - 1) * 100, 0)} from price` : undefined}
              />
              <Tile label="Target Range" value={targets.length ? `${money(targets[0])}–${money(targets[targets.length - 1])}` : '—'} />
            </div>
            <ul className="divide-y divide-hairline">
              {shown.map((f, i) => {
                const moved = f.prev_target != null && f.target != null && f.prev_target !== f.target
                return (
                  // a phone lists 4 firms before "Show all", a wide screen 8
                  <li key={`${f.firm}-${i}`} className={`items-center gap-2 py-1.5 text-[12.5px] ${!all && i >= 4 ? 'hidden sm:flex' : 'flex'}`}>
                    <span className="min-w-0 flex-1 truncate text-ink">
                      {f.url ? (
                        <a href={f.url} target="_blank" rel="noreferrer" className="hover:underline">
                          {f.firm}
                        </a>
                      ) : (
                        f.firm
                      )}
                    </span>
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-bold ${ratingCls(f.rating)}`}>{f.rating ?? '—'}</span>
                    <span className="w-28 shrink-0 text-right tabular-nums text-ink-2">
                      {moved && <span className="text-ink-muted">{money(f.prev_target)} → </span>}
                      <span className={moved ? (f.target! > f.prev_target! ? 'text-up' : 'text-down') : ''}>{money(f.target)}</span>
                    </span>
                    <span className="w-12 shrink-0 text-right text-[11px] text-ink-muted">{shortDate(f.date)}</span>
                  </li>
                )
              })}
            </ul>
            {r.firms.length > 4 && (
              <ShowMoreButton
                extra={r.firms.length - 4}
                open={all}
                onToggle={() => setAll((v) => !v)}
                label={`Show All ${r.firms.length} Firms`}
                className={r.firms.length > 8 ? '' : 'sm:hidden'}
              />
            )}
          </div>
        )
      }}
    </Panel>
  )
}

// ---------------------------------------------------------------- Business & dividends

const SEG_COLORS = ['#3987e5', '#1fb3a6', '#d6a03a', '#b18aed', '#e08a3c', '#898781']
const HIDE_FACTS = new Set(['Symbol', 'Company Name'])

export function BusinessPanel({ x }: { x: StockExtrasState }) {
  return (
    <Panel<BusinessData>
      x={x}
      kinds={['business']}
      saved={x.data?.business}
      title="Business & Dividends"
        term="dividend-yield"
      tip="Where the revenue comes from (latest reported quarter), the dividend history, and the company facts moomoo lists."
      prompt="See revenue by segment, the dividend history and company facts."
    >
      {(b) => {
        const profile = (b.profile ?? []).filter((p) => !HIDE_FACTS.has(p.name))
        return (
          <div className="flex flex-1 flex-col gap-4">
            {b.revenue?.groups.map((g) => (
              <div key={g.type} className="space-y-1.5">
                <Label>
                  Revenue by {g.type === 'business' ? 'Segment' : g.type === 'region' ? 'Region' : g.type} · {b.revenue!.period}
                </Label>
                <div className="flex h-2.5 overflow-hidden rounded-full bg-page" role="img" aria-label="Revenue split">
                  {g.items.map((it, i) => (
                    <span key={it.name} style={{ width: `${it.pct ?? 0}%`, background: SEG_COLORS[i % SEG_COLORS.length] }} className="h-full border-r-2 border-surface last:border-r-0" />
                  ))}
                </div>
                <ul className="grid gap-x-4 gap-y-1 @2xl/stock:grid-cols-2">
                  {g.items.map((it, i) => (
                    <li key={it.name} className="flex items-center gap-2 text-[12.5px]">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: SEG_COLORS[i % SEG_COLORS.length] }} />
                      <span className="min-w-0 flex-1 truncate text-ink-2">{it.name}</span>
                      <span className="tabular-nums text-ink">{pct(it.pct, 0)}</span>
                      <span className="w-16 text-right tabular-nums text-ink-muted">{big(it.revenue)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="space-y-1.5">
              <Label>Dividends</Label>
              {b.dividends?.length ? (
                <ul className="space-y-1">
                  {b.dividends.slice(0, 5).map((d, i) => (
                    <li key={i} className={`items-center gap-2 text-[12.5px] ${i >= 3 ? 'hidden sm:flex' : 'flex'}`}>
                      <span className="min-w-0 flex-1 truncate text-ink-2">{d.statement.replace(/^Cash Dividend:\s*/i, '')}</span>
                      <span className="shrink-0 text-[11px] text-ink-muted">ex {shortDate(d.ex_date)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12.5px] text-ink-muted">No dividends on record.</p>
              )}
            </div>
            {profile.length > 0 && <CompanyFacts profile={profile} />}
          </div>
        )
      }}
    </Panel>
  )
}

type Fact = { name: string; value: string }
const FACTS_SHOWN = 6
const LINE_PX = 20.6 // 12.5px text at leading-relaxed

/** Company Facts. Shows 6 (4 on a phone) behind Show All, but when the panel
 *  is stretched to match a taller neighbour it fills the spare room: first
 *  with more facts, then with more lines of the description. The spare room
 *  is the box (flex-1) minus its content, so a panel that sets its own height
 *  (stacked on a phone) never grows itself. */
function CompanyFacts({ profile }: { profile: Fact[] }) {
  const [all, setAll] = useState(false)
  const [extra, setExtra] = useState(0)
  const [lines, setLines] = useState(2)
  const boxRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const dlRef = useRef<HTMLDListElement>(null)
  // Long text (the company description) leaves the two-column grid: a
  // right-aligned paragraph squeezed into half a column made the panel twice
  // as tall. It reads full width below.
  const long = (p: Fact) => String(p.value ?? '').length > 80
  const short = profile.filter((p) => !long(p))
  const longs = profile.filter(long)
  const shownShort = all ? short : short.slice(0, FACTS_SHOWN + extra)
  const shownLong = all || shownShort.length >= short.length ? longs : []
  const hidden = profile.length - shownShort.length - shownLong.length

  useLayoutEffect(() => {
    const box = boxRef.current
    const inner = innerRef.current
    if (!box || !inner || all) return
    let width = box.clientWidth
    const fill = () => {
      if (box.clientWidth !== width) {
        // a new width re-flows the neighbour too: start over from the default
        width = box.clientWidth
        setExtra(0)
        setLines(2)
        return
      }
      const spare = box.clientHeight - inner.offsetHeight
      const dl = dlRef.current
      const row = ((dl?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 20) + 4
      if (spare < Math.min(row, LINE_PX)) return
      if (shownShort.length < short.length) {
        const cols = dl ? getComputedStyle(dl).gridTemplateColumns.split(' ').filter(Boolean).length || 1 : 1
        const add = Math.min(short.length - shownShort.length, Math.floor(spare / row) * cols)
        if (add > 0) setExtra((e) => e + add)
      } else if (longs.length) {
        const add = Math.floor(spare / LINE_PX)
        if (add > 0) setLines((l) => l + add)
      }
    }
    fill()
    const ro = new ResizeObserver(fill)
    ro.observe(box)
    return () => ro.disconnect()
  }, [all, extra, lines, shownShort.length, short.length, longs.length])

  return (
    <div ref={boxRef} className="flex flex-1 flex-col">
      <div ref={innerRef} className="space-y-1.5">
        <Label>Company Facts</Label>
        <dl ref={dlRef} className="grid gap-x-4 gap-y-1 text-[12.5px] @2xl/stock:grid-cols-2">
          {shownShort.map((p, i) => (
            <div key={p.name} className={`min-w-0 gap-2 ${!all && extra === 0 && i >= 4 ? 'hidden sm:flex' : 'flex'}`}>
              <dt className="shrink-0 text-ink-muted">{p.name}</dt>
              <dd className={`min-w-0 flex-1 text-right text-ink-2 ${all ? 'break-words' : 'truncate'}`}>
                {/^(https?:\/\/|www\.)\S+$/i.test(String(p.value ?? '').trim()) ? (
                  // a website fact opens the company's site in a new tab
                  <a
                    href={/^https?:/i.test(String(p.value).trim()) ? String(p.value).trim() : `https://${String(p.value).trim()}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
                  >
                    {String(p.value).trim().replace(/^https?:\/\//i, '').replace(/\/$/, '')} ↗
                  </a>
                ) : (
                  p.value
                )}
              </dd>
            </div>
          ))}
        </dl>
        {shownLong.map((p) => (
          <div key={p.name} className="space-y-0.5 pt-1.5 text-[12.5px]">
            <p className="text-ink-muted">{p.name}</p>
            <p className="text-left leading-relaxed text-ink-2" style={all ? undefined : { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden' }}>
              {p.value}
            </p>
          </div>
        ))}
        {(hidden > 0 || all || shownLong.length > 0) && (
          <ShowMoreButton
            extra={Math.max(hidden, 1)}
            open={all}
            onToggle={() => setAll((v) => !v)}
            label={`Show All ${profile.length} Facts`}
          />
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Short interest & money flow

const sum = (xs: (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0)

const RETAIL = '#a77be0'
const FLOW_RANGES = [
  { key: '3M', days: 63 },
  { key: '6M', days: 126 },
  { key: '1Y', days: 260 },
] as const

/** Running total of big-money (large + super-large orders) and retail (small
 *  orders) net flow over the chosen window: rising = that group net buying,
 *  falling = net selling. The two lines diverging is the read. */
function FlowLines({ days }: { days: FlowData['days'] }) {
  const [range, setRange] = useState<(typeof FLOW_RANGES)[number]['key']>('6M')
  const n = FLOW_RANGES.find((r) => r.key === range)!.days
  // one running total from the first day of data (like OBV, and the same line
  // as the price chart's Big Money pane): the range only zooms, never restarts it
  let bigRun = 0
  let retailRun = 0
  const rows = days
    .map((r) => {
      bigRun += r.main ?? 0
      retailRun += r.small ?? 0
      return { date: r.date, big: bigRun, retail: retailRun }
    })
    .slice(-n)
  const last = rows[rows.length - 1]
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label>
          <TermLink term="money-flow">Big Money vs Retail</TermLink>, Running Total
        </Label>
        {days.length > 63 && (
          <div className="flex gap-1" role="group" aria-label="Flow range">
            {FLOW_RANGES.filter((r) => r.days <= 63 || days.length > r.days * 0.6).map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRange(r.key)}
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${range === r.key ? 'bg-brand/20 text-brand' : 'text-ink-muted hover:text-ink'}`}
              >
                {r.key}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-ink-muted">
        <span className="inline-flex items-center gap-1">
          <i className="inline-block h-0.5 w-3 rounded" style={{ background: ACCENT }} /> Big Money <b className="font-semibold tabular-nums text-ink">{big(last?.big)}</b>
        </span>
        <span className="inline-flex items-center gap-1">
          <i className="inline-block h-0.5 w-3 rounded" style={{ background: RETAIL }} /> Retail <b className="font-semibold tabular-nums text-ink">{big(last?.retail)}</b>
        </span>
      </div>
      <div className="mt-1 min-h-32 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <XAxis dataKey="date" tickFormatter={(v: string) => shortDate(v)} minTickGap={30} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={{ stroke: HAIRLINE }} tickLine={false} />
            <YAxis tickFormatter={(v: number) => big(v)} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={false} tickLine={false} width={62} />
            <ReferenceLine y={0} stroke={HAIRLINE} strokeDasharray="3 3" />
            <Tooltip
              {...TIP}
              labelFormatter={(v) => shortDate(String(v))}
              formatter={(v, name) => [big(Number(v)), name === 'big' ? 'Big money (running)' : 'Retail (running)']}
            />
            <Line type="monotone" dataKey="big" stroke={ACCENT} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="retail" stroke={RETAIL} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export function ShortFlowPanel({ x }: { x: StockExtrasState }) {
  return (
    <div className="grid items-stretch gap-4 @4xl/stock:grid-cols-2">
      <Panel<ShortData>
        x={x}
        kinds={['short']}
        saved={x.data?.short}
        title="Short Interest"
        term="short-interest"
        tip="Short Interest: shares sold short as a % of the float, reported twice a month. Days to Cover: how many days of average volume it would take shorts to buy back — high (5+) plus rising price can fuel a squeeze. Daily Short Volume: the share of each day's trading that was short sales (much of it routine market-maker shorting) - compare with the stock's own recent days; a run well above its usual level is the signal."
        prompt="See how heavily this stock is shorted and how many days shorts need to cover."
      >
        {(s) => {
          const [now, prev] = s.interest
          const change = now?.shares && prev?.shares ? (now.shares / prev.shares - 1) * 100 : null
          const vol = [...s.volume].reverse()
          return (
            <div className="flex flex-1 flex-col gap-3">
              <div className="grid grid-cols-3 gap-2">
                <Tile
                  label="Short % of Float"
                  term="short-interest"
                  value={pct(now?.pct, 2)}
                  tone={now?.pct != null ? (now.pct >= 15 ? 'text-down' : now.pct >= 5 ? 'text-warn' : 'text-ink') : undefined}
                  sub={now ? `as of ${shortDate(now.date)}` : undefined}
                />
                <Tile label="Days to Cover" term="days-to-cover" value={now?.days_to_cover?.toFixed(1) ?? '—'} tone={(now?.days_to_cover ?? 0) >= 5 ? 'text-warn' : undefined} />
                <Tile
                  label="Vs Last Report"
                  value={change == null ? '—' : signed(change)}
                  tone={change == null ? undefined : change > 0 ? 'text-down' : 'text-up'}
                  sub={change == null ? undefined : change > 0 ? 'more shorts' : 'shorts covering'}
                />
              </div>
              {vol.length > 2 && (
                <div className="flex flex-1 flex-col">
                  <Label><TermLink term="short-volume">Daily Short Volume</TermLink> (% of trading)</Label>
                  <div className="mt-1 min-h-24 flex-1">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={vol} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                        <XAxis dataKey="date" tickFormatter={(d: string) => shortDate(d)} minTickGap={30} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={{ stroke: HAIRLINE }} tickLine={false} />
                        <YAxis tickFormatter={(v: number) => `${v}%`} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={false} tickLine={false} width={34} />
                        <Tooltip
                          cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                          {...TIP}
                          labelFormatter={(d) => shortDate(String(d))}
                          formatter={(v) => [`${Number(v).toFixed(1)}%`, 'Short volume']}
                        />
                        <Bar dataKey="pct" fill={ACCENT} radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>
          )
        }}
      </Panel>
      <Panel<FlowData>
        x={x}
        kinds={['flow']}
        saved={x.data?.flow}
        title="Money Flow"
        term="money-flow"
        tip="moomoo's estimate of money flowing in (buy-side trades) minus out (sell-side), split by order size. 'Big Money' is large + super-large orders, a rough read of institutions; small orders are mostly retail. Big Money vs Retail: each group's running total from the first day of data, the same line as the price chart's Big Money pane - the range only zooms. Rising = net buying, falling = net selling. A pullback with big money still flowing in is healthier than one where it's leaving. Order size is a proxy: big players also split orders."
        prompt="See whether big money is flowing into or out of this stock, day by day."
      >
        {(f) => {
          const d = f.days.slice(-40)
          const last5 = sum(d.slice(-5).map((r) => r.main))
          const last20 = sum(d.slice(-20).map((r) => r.main))
          const t = f.today
          const bigIn = t ? Number(t.in_super ?? 0) + Number(t.in_big ?? 0) : null
          const bigOut = t ? Number(t.out_super ?? 0) + Number(t.out_big ?? 0) : null
          return (
            <div className="flex flex-1 flex-col gap-3">
              <div className="grid grid-cols-3 gap-2">
                <Tile label="Big Money · 5 Days" term="money-flow" value={big(last5)} tone={last5 >= 0 ? 'text-up' : 'text-down'} />
                <Tile label="Big Money · 20 Days" term="money-flow" value={big(last20)} tone={last20 >= 0 ? 'text-up' : 'text-down'} />
                <Tile
                  label="Last Session"
                  value={bigIn != null && bigOut != null ? big(bigIn - bigOut) : '—'}
                  tone={bigIn != null && bigOut != null ? (bigIn >= bigOut ? 'text-up' : 'text-down') : undefined}
                  sub={bigIn != null && bigOut != null ? `in ${big(bigIn)} · out ${big(bigOut)}` : undefined}
                />
              </div>
              {d.length > 2 && (
                <div className="flex flex-1 flex-col">
                  <Label><TermLink term="money-flow">Big Money Net Flow</TermLink>, Daily</Label>
                  <div className="mt-1 min-h-24 flex-1">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={d} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                        <XAxis dataKey="date" tickFormatter={(v: string) => shortDate(v)} minTickGap={30} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={{ stroke: HAIRLINE }} tickLine={false} />
                        <YAxis tickFormatter={(v: number) => big(v)} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={false} tickLine={false} width={62} />
                        <ReferenceLine y={0} stroke={HAIRLINE} />
                        <Tooltip
                          cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                          {...TIP}
                          labelFormatter={(v) => shortDate(String(v))}
                          formatter={(v) => [big(Number(v)), 'Big money net']}
                        />
                        <Bar dataKey="main" radius={[3, 3, 3, 3]} maxBarSize={12} isAnimationActive={false}>
                          {d.map((r) => (
                            <Cell key={r.date} fill={(r.main ?? 0) >= 0 ? UP : DOWN} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
              {f.days.length > 5 && <FlowLines days={f.days} />}
            </div>
          )
        }}
      </Panel>
    </div>
  )
}
