import { QUOTE_POLL } from '../../lib/marketClock'
import { CompareListButton } from '../compare/CompareButton'
import { TradeChip } from '../orders/TradeChip'
import { SavedStamp } from '../ui/SavedStamp'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PageIcon } from '../ui/PageIcon'
import { Pager, usePager } from '../ui/Pager'
import { WATCHLISTS_CHANGED, type WatchlistChange, getActivityBatch, getQuotes, getSavedBacktests, getTechSignals, getWatchlists, lookupValuations, syncWatchlists } from '../../api/client'
import { pushToast } from '../../lib/toast'
import { stockHref } from '../../hooks/useHashRoute'
import { usePolling } from '../../hooks/usePolling'
import { ErrorNote } from '../ui/ErrorNote'
import { useSort } from '../../hooks/useSort'
import { useTickerTags } from '../../hooks/useTickerTags'
import { displayCode, money } from '../../lib/format'
import type { Account, Quote, SavedBacktest, SignalSummary, TechSignal, Valuation } from '../../types'
import { SignalMiniCard, SignalPill } from '../stock/TechnicalSignals'
import { HeatGrid } from '../dashboard/MarketOverview'
import { ExtendedHoursBadge } from '../ui/ExtendedHours'
import { SkeletonRows } from '../ui/Skeleton'
import { TickerTags } from '../ui/TickerTags'
import { FilterPills } from '../ui/FilterPills'
import { ColumnsToggle, useAllColumns } from '../ui/ColumnsToggle'
import { WatchlistButton } from '../ui/WatchlistButton'
import { ValuationChip } from '../valuation/ValuationChip'
import { Th } from '../ui/Th'
import { Hint } from '../ui/Hint'
import { InfoTip } from '../ui/Tooltip'
import { VerdictChip } from '../stock/SignalSummary'
import { useSignalSummaries } from '../../hooks/useSignalSummaries'
import { GoLink } from '../ui/GoLink'
import { WatchlistHealth } from '../watchlist/WatchlistHealth'
import { InboxIdeas } from '../watchlist/InboxIdeas'

const TF_SHORT: Record<string, string> = { '15m': '15m', '30m': '30m', '60m': '1h', DAY: 'D', WEEK: 'W' }

/** Compact large-number format ($5.1T, 124.4M). */
const big = (v: number | null | undefined) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  if (a >= 1e12) return `$${(v / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `$${(v / 1e6).toFixed(0)}M`
  return `$${Math.round(v)}`
}

const ALL = '__all__'
const VIEW_TABS: [WatchView, string, string, string][] = [
  ['table', 'Table', 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14', 'Table\nPrice, setup, fair value and indicator read for every stock'],
  ['heat', 'Heat Map', 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z', "Heat Map\nThe list sized by market value, coloured by today's move"],
  ['signals', 'Indicator Read', 'M3 12h4l3-7 4 14 3-7h4', 'Indicator Read\nEach stock\'s chart indicators as one bullish / bearish read'],
  ['health', 'Health', 'M12 21s-7-4.5-9.5-9A5.5 5.5 0 0112 6a5.5 5.5 0 019.5 6c-2.5 4.5-9.5 9-9.5 9z', 'Health\nThe five-stage funnel checked, every fix one click away'],
  ['ideas', 'Ideas', 'M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9V16h7v-2.1A6 6 0 0012 3z', 'Ideas\nStocks worth a look today, and the list each one fits'],
]
/** how long a removed row's retire animation plays (index.css .wl-retire) */
const RETIRE_MS = 520

type WatchView = 'table' | 'heat' | 'signals' | 'health' | 'ideas'
const VIEW_KEY = 'watchlist.view'
const GROUP_KEY = 'watchlist.group'
const VIEWS: WatchView[] = ['table', 'heat', 'signals', 'health', 'ideas']
const asView = (v: string | null): WatchView | null => (VIEWS.includes(v as WatchView) ? (v as WatchView) : null)
const remembered = (k: string): string | null => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const remember = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* private mode: just not remembered */
  }
}

interface Row {
  code: string
  name: string
  last: number | null
  change_pct: number | null
  market_val: number | null
  pe_ttm: number | null
  dividend_yield: number | null
  week52: number | null // position in the 52-week range, 0..100
  signal: number | null // Indicator Read net vote (-6..6); null = no read
  setup: number | null // Signal Summary verdict rank: 3 Ready, 2 Wait, 1 Caution; null = no setup
  quote: Quote // kept for the pre/after-hours badge under "Last"
}

const VERDICT_RANK: Record<string, number> = { READY: 3, WAIT: 2, CAUTION: 1 }

/** The Signal Summary verdict for a row: a chip plus the lead strategy, or a
 *  quiet dash when there's no setup. `compact` (phone list) shows the chip only. */
function SetupCell({ sum, compact = false }: { sum: SignalSummary | undefined; compact?: boolean }) {
  if (!sum || sum.verdict === 'NO_SETUP' || !sum.setup)
    return compact ? null : <span className="text-ink-muted">—</span>
  const s = sum.setup
  return (
    <span className="inline-flex items-center gap-1.5" title={sum.headline}>
      <VerdictChip verdict={sum.verdict} title={sum.headline} size="xs" />
      {!compact && (
        <span className="whitespace-nowrap text-[11px] text-ink-muted">
          {s.strategy} · {s.timeframe === 'WEEK' ? 'W' : 'D'}
        </span>
      )}
    </span>
  )
}

function toRow(q: Quote, sig?: TechSignal, sum?: SignalSummary): Row {
  const w =
    q.week52_low != null && q.week52_high != null && q.last_price != null && q.week52_high > q.week52_low
      ? ((q.last_price - q.week52_low) / (q.week52_high - q.week52_low)) * 100
      : null
  return {
    code: q.code,
    name: q.name ?? '',
    last: q.last_price,
    change_pct: q.change_pct,
    market_val: q.market_val,
    pe_ttm: q.pe_ttm,
    dividend_yield: q.dividend_yield,
    week52: w,
    signal: sig?.available && !sig.stale ? sig.net : null, // stale reads sort with the blanks
    setup: sum ? VERDICT_RANK[sum.verdict] ?? null : null,
    quote: q,
  }
}

/** Highest win-rate saved backtests whose ticker isn't watched yet — ideas to
 *  add. Best row per ticker, needs a couple of trades to mean anything. */
function ideasFrom(saved: SavedBacktest[], watched: Set<string>): SavedBacktest[] {
  const best = new Map<string, SavedBacktest>()
  for (const r of saved) {
    if (watched.has(r.code) || r.trades < 2 || r.win_rate == null) continue
    const cur = best.get(r.code)
    if (!cur || (r.win_rate ?? 0) > (cur.win_rate ?? 0)) best.set(r.code, r)
  }
  return [...best.values()]
    .sort((a, b) => (b.win_rate ?? 0) - (a.win_rate ?? 0) || b.net_pnl - a.net_pnl)
    .slice(0, 8)
}

export function WatchlistPage({ account, initialView }: { account: Account; initialView?: 'signals' | 'health' | 'ideas' }) {
  const groups = usePolling(getWatchlists, 120_000)
  // a star / move anywhere on the page edits a list: re-read it at once. A
  // stock leaving the list on screen first plays its retire animation.
  const reloadGroups = groups.refresh
  const [retiring, setRetiring] = useState<Set<string>>(new Set())
  const shownGroupRef = useRef<string>('')
  useEffect(() => {
    const on = (e: Event) => {
      const c = (e as CustomEvent<WatchlistChange>).detail
      const leaves = !!c && c.removed.includes(shownGroupRef.current) && !c.added.includes(shownGroupRef.current)
      if (!leaves) return void reloadGroups()
      setRetiring((s) => new Set(s).add(c.code))
      window.setTimeout(() => {
        void Promise.resolve(reloadGroups()).finally(() =>
          setRetiring((s) => {
            const n = new Set(s)
            n.delete(c.code)
            return n
          }),
        )
      }, RETIRE_MS)
    }
    window.addEventListener(WATCHLISTS_CHANGED, on)
    return () => window.removeEventListener(WATCHLISTS_CHANGED, on)
  }, [reloadGroups])
  const { tagsFor } = useTickerTags()
  // The view and list are remembered (per browser), so opening a stock and
  // pressing Back lands on the same tab - Health included.
  const [group, setGroupRaw] = useState<string>(() => remembered(GROUP_KEY) ?? ALL)
  shownGroupRef.current = group // the list on screen, read by the retire listener above
  const [view, setViewRaw] = useState<WatchView>(() => initialView ?? asView(remembered(VIEW_KEY)) ?? 'table')
  const setGroup = (g: string) => {
    setGroupRaw(g)
    remember(GROUP_KEY, g)
  }
  const setView = (v: WatchView) => {
    setViewRaw(v)
    remember(VIEW_KEY, v)
  }
  // Ideas and Health look across every list: no list picker, no Compare
  const usesGroup = view !== 'ideas' && view !== 'health'
  const [syncing, setSyncing] = useState(false)
  const [healthKey, setHealthKey] = useState(0)
  useEffect(() => {
    if (initialView) setView(initialView)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialView])
  // a remembered list that has since been deleted in moomoo: back to All
  useEffect(() => {
    if (group !== ALL && groups.data && !groups.data.some((g) => g.name === group)) setGroup(ALL)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups.data, group])
  const [saved, setSaved] = useState<SavedBacktest[] | null>(null)
  useEffect(() => {
    getSavedBacktests().then(setSaved).catch(() => setSaved([]))
  }, [])

  const groupList = groups.data ?? []
  const allCodes = useMemo(() => {
    const s = new Set<string>()
    for (const g of groupList) for (const it of g.items) s.add(it.code)
    return [...s].slice(0, 200)
  }, [groupList])
  const codeKey = allCodes.join(',')
  const quotes = usePolling(
    () => (allCodes.length ? getQuotes(allCodes) : Promise.resolve([])),
    QUOTE_POLL,
    [codeKey],
  )
  const byCode = useMemo(
    () => new Map((quotes.data ?? []).map((q) => [q.code, q])),
    [quotes.data],
  )
  // ValueSource fair-value read per ticker (only S&P 500 names come back).
  const valuations = usePolling<Record<string, Valuation>>(
    () => (allCodes.length ? lookupValuations(allCodes) : Promise.resolve({})),
    600_000,
    [codeKey],
  )
  const valByCode = valuations.data ?? {}
  // Technical Signals per ticker — cache-only on the server, so a 100-ticker
  // watchlist never spends moomoo's history quota; daily bars, so 10 min.
  const signals = usePolling(
    () => (allCodes.length ? getTechSignals(allCodes) : Promise.resolve([] as TechSignal[])),
    600_000,
    [codeKey],
  )
  const sigByCode = useMemo(
    () => new Map((signals.data ?? []).map((s) => [s.code, s])),
    [signals.data],
  )
  // Signal Summary verdict per ticker (cache-only batch; ~0.5 s once warm).
  const sums = useSignalSummaries(allCodes)
  // unread Stock Activity per ticker (the stock page's 🔔), as a dot on its row
  const activity = usePolling(
    () => (allCodes.length ? getActivityBatch({ codes: allCodes, days: 7, limit: 1 }) : Promise.resolve(null)),
    300_000,
    [codeKey],
  )
  const unread = activity.data?.unread ?? {}
  const dot = (code: string) =>
    unread[code] ? (
      <a
        href={stockHref(code, account)}
        title={`${unread[code]} new on ${displayCode(code)} since you last opened its 🔔`}
        className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-brand px-1 text-[9.5px] font-bold leading-none text-on-brand"
      >
        {unread[code] > 9 ? '9+' : unread[code]}
      </a>
    ) : null

  // Codes for the currently-selected group (or all).
  const groupCodes = useMemo(() => {
    if (group === ALL) return allCodes
    const g = groupList.find((x) => x.name === group)
    return g ? g.items.map((it) => it.code) : []
  }, [group, groupList, allCodes])

  const rows = useMemo<Row[]>(
    () =>
      groupCodes
        .map((c) => byCode.get(c))
        .filter((q): q is Quote => q != null)
        .map((q) => toRow(q, sigByCode.get(q.code), sums?.get(q.code))),
    [groupCodes, byCode, sigByCode, sums],
  )
  const groupQuotes = useMemo(
    () => groupCodes.map((c) => byCode.get(c)).filter((q): q is Quote => q != null),
    [groupCodes, byCode],
  )
  const sort = useSort<Row>(rows, 'change_pct', 'desc')
  const sorted_ = sort.sorted ?? []
  const pg = usePager(sorted_, 'watchlist', `${group}|${String(sort.key)}|${sort.dir}`)
  const view_ = pg.rows

  const ideas = useMemo(
    () => ideasFrom(saved ?? [], new Set(allCodes)),
    [saved, allCodes],
  )

  const loading = groups.data === null && !groups.error
  const quotesLoading = quotes.data === null && !quotes.error
  const cols = useAllColumns()

  return (
    <div className="space-y-4">
      {/* Row 1: what the page is, and the page-level actions (compare the
          list on screen, re-read the lists from moomoo). */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="watchlist" size="sm" />
          Watchlists
          <InfoTip content={'Watchlists\nYour moomoo watchlist groups with live quotes\nAdd or remove tickers with the ★: it syncs to your moomoo apps\nIdeas: stocks worth a look today and the list each fits\nHealth: the five-stage funnel checked, with one-click fixes'} />
        </h2>
        <SavedStamp match={(p) => p.startsWith('/quotes')} />
        <div className="ml-auto flex items-center gap-2">
          {usesGroup && <CompareListButton codes={groupCodes} label={group === ALL ? 'Compare' : `Compare ${group}`} />}
          <button
            type="button"
            disabled={syncing}
            onClick={() => {
              setSyncing(true)
              syncWatchlists()
                .then(() => {
                  groups.refresh()
                  setHealthKey((k) => k + 1)
                  pushToast('Watchlists re-read from moomoo', { tone: 'success' })
                })
                .catch((e: Error) => pushToast(`Sync failed: ${e.message}`, { tone: 'error' }))
                .finally(() => setSyncing(false))
            }}
            title={'Sync with moomoo\nRe-read every list: lists you created, renamed or deleted in the moomoo app show up now (takes ~30 s)'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand/40 bg-brand/10 px-2.5 py-1 text-[12px] font-semibold text-brand transition hover:bg-brand/20 disabled:opacity-50"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden>
              <path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7" />
            </svg>
            {syncing ? 'Syncing…' : 'Sync with moomoo'}
          </button>
        </div>
      </div>

      {groups.error && <ErrorNote onRetry={groups.refresh}>{groups.error}</ErrorNote>}

      {/* Row 2: one toolbar - HOW to look (the views, left) and WHICH list
          (right). Ideas and Health cover every list, so the picker hides
          there. Phone: the views scroll sideways, the picker under them. */}
      <div className="flex flex-col gap-2 rounded-2xl border border-hairline bg-surface p-1.5 md:flex-row md:items-center md:gap-3">
        <div role="tablist" aria-label="View" className="-mx-0.5 flex min-w-0 gap-1 overflow-x-auto px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {VIEW_TABS.map(([v, lbl, icon, tip]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              title={tip}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-[12.5px] font-semibold transition ${
                view === v ? 'bg-brand/15 text-brand ring-1 ring-brand/40' : 'text-ink-muted hover:bg-page hover:text-ink-2'
              }`}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
                <path d={icon} />
              </svg>
              {lbl}
            </button>
          ))}
        </div>
        {usesGroup && (
          <>
            <span aria-hidden className="hidden h-6 w-px bg-hairline md:ml-auto md:block" />
        <div className="w-full min-w-0 md:w-56 md:flex-none">
          <FilterPills
            label="Group"
            showLabel={false}
            value={group}
            onChange={setGroup}
            dropdown
            options={[
              { value: ALL, label: 'All Lists', count: allCodes.length },
              ...groupList.map((g) => ({ value: g.name, label: g.name, count: g.items.length })),
            ]}
          />
        </div>
          </>
        )}
      </div>

      {loading ? (
        <div className="rounded-xl border border-hairline bg-surface px-2 pb-2">
          <table className="w-full text-sm">
            <tbody>
              <SkeletonRows cols={6} rows={8} />
            </tbody>
          </table>
        </div>
      ) : allCodes.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface p-8 text-center text-sm text-ink-muted">
          No custom watchlists found. Create groups in the moomoo app and they will show up here.
        </p>
      ) : view === 'ideas' ? (
        <InboxIdeas account={account} onAdded={groups.refresh} />
      ) : view === 'health' ? (
        <WatchlistHealth key={healthKey} account={account} onChanged={groups.refresh} />
      ) : view === 'signals' ? (
        <ChartSignalsView
          codes={groupCodes}
          sigByCode={sigByCode}
          byCode={byCode}
          account={account}
          loading={signals.data === null && !signals.error}
          error={signals.error}
          title={group === ALL ? 'All watchlists' : group}
        />
      ) : view === 'heat' ? (
        <div className="rounded-xl border border-hairline bg-surface p-5">
          <h3 className="mb-3 text-sm font-semibold text-ink-2">
            {group === ALL ? 'All watchlists' : group} — last session
            <span className="ml-1.5 font-normal text-ink-muted">({groupQuotes.length})</span>
          </h3>
          {quotesLoading ? (
            <SkeletonRows cols={1} rows={4} />
          ) : (
            <HeatGrid quotes={groupQuotes} account={account} />
          )}
        </div>
      ) : (
        <div ref={pg.top} className={`rounded-xl border border-hairline bg-surface ${cols.cls}`}>
          <div className="cols-keep flex justify-end px-3 pt-2 md:hidden">
            <ColumnsToggle all={cols.all} setAll={cols.setAll} />
          </div>
          {/* Phone: eight columns of fundamentals in a sideways-scrolling table
              is not something anyone reads on a 360px screen. A row keeps the
              three things you actually scan a watchlist FOR — price, the day's
              move, and whether it's cheap — and the rest (mkt cap, P/E, div,
              52w range) is one tap away on the stock page. */}
          <ul className="divide-y divide-hairline md:hidden">
            {view_.map((r) => (
              <li key={r.code} className={`flex items-start gap-2 px-3 py-2.5 ${retiring.has(r.code) ? 'wl-retire' : ''}`}>
                <span className="pt-0.5">
                  <WatchlistButton code={r.code} variant="icon" />
                </span>
                {/* Ticker over name on the left, price over day % on the right,
                    then one quiet row of chips (fair value · indicator read ·
                    setup) that never squeezes the name. */}
                <a href={stockHref(r.code, account)} className="min-w-0 flex-1 active:opacity-70">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-semibold text-ink">{displayCode(r.code)}</span>
                    {dot(r.code)}
                    <TickerTags tags={tagsFor(r.code)} showWatch={false} />
                  </span>
                  {r.name && <span className="mt-0.5 block truncate text-xs text-ink-muted">{r.name}</span>}
                  {(valByCode[r.code] || sigByCode.get(r.code)?.available || sums?.get(r.code)?.setup) && (
                    <span className="mt-1.5 flex flex-wrap items-center gap-1">
                      {valByCode[r.code] && <ValuationChip v={valByCode[r.code]} size="xs" link={false} />}
                      <SignalPill s={sigByCode.get(r.code)} compact />
                      <SetupCell sum={sums?.get(r.code)} compact />
                    </span>
                  )}
                </a>
                <span className="shrink-0 text-right tabular-nums">
                  <span className="block text-sm font-semibold text-ink">
                    {r.last != null ? money(r.last) : '—'}
                  </span>
                  <span
                    className={`mt-0.5 block text-xs font-medium ${
                      r.change_pct == null
                        ? 'text-ink-2'
                        : r.change_pct > 0
                          ? 'text-up'
                          : r.change_pct < 0
                            ? 'text-down'
                            : 'text-ink-2'
                    }`}
                  >
                    {r.change_pct == null
                      ? '—'
                      : `${r.change_pct > 0 ? '+' : ''}${r.change_pct.toFixed(2)}%`}
                  </span>
                </span>
              </li>
            ))}
            {!quotesLoading && view_.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-ink-muted">This group is empty.</li>
            )}
          </ul>
          <div className="hidden max-h-[36rem] overflow-x-auto overflow-y-auto px-2 pb-2 md:block">
            <table className="w-full text-sm tabular-nums">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="text-xs text-ink-muted">
                  <Th<Row> label="Ticker" k="code" sort={sort} gutter />
                  <Th<Row> label="Last" k="last" sort={sort} align="right" />
                  <Th<Row> label="Day %" k="change_pct" sort={sort} align="right" />
                  <th className="px-3 py-2 text-left text-[11px] font-semibold">Fair Value</th>
                  <Th<Row> label="Setup" k="setup" sort={sort} />
                  <Th<Row> label="Indicator Read" k="signal" sort={sort} />
                  <Th<Row> label="Mkt Cap" k="market_val" sort={sort} align="right" />
                  <Th<Row> label="P/E" k="pe_ttm" sort={sort} align="right" />
                  <Th<Row> label="Div %" k="dividend_yield" sort={sort} align="right" />
                  <Th<Row> label="52w range" k="week52" sort={sort} align="right" />
                </tr>
              </thead>
              <tbody>
                {quotesLoading && <SkeletonRows cols={10} rows={8} />}
                {view_.map((r) => (
                  <tr key={r.code} className={`group border-t border-hairline ${retiring.has(r.code) ? 'wl-retire' : ''}`}>
                    <td className="px-3 py-2">
                      {/* The star is this page's row ACTION (remove from the
                          group), so it takes the leading fixed slot the tag
                          gutter would have used — the passive watch glyph is
                          redundant here anyway. It used to sit at `ml-auto`,
                          which flung it to the far edge of a stretched column,
                          yards from the row it belonged to. */}
                      <div className="flex items-center gap-1.5">
                        <span className="flex w-10 shrink-0 items-center justify-end">
                          <WatchlistButton code={r.code} variant="icon" />
                        </span>
                        <a href={stockHref(r.code, account)} className="font-medium ticker-link">
                          {displayCode(r.code)}
                        </a>
                        {dot(r.code)}
                        <TickerTags tags={tagsFor(r.code)} showWatch={false} />
                        {r.name && <span className="ml-0.5 truncate text-xs text-ink-muted">{r.name}</span>}
                        <span className="ml-auto pl-2">
                          <TradeChip code={r.code} source="watchlist" lastPrice={r.last} hoverOnly />
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex flex-col items-end leading-tight">
                        <span>{r.last != null ? money(r.last) : '—'}</span>
                        <ExtendedHoursBadge quote={r.quote} size="sm" />
                      </div>
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-medium ${
                        r.change_pct == null ? 'text-ink-2' : r.change_pct > 0 ? 'text-up' : r.change_pct < 0 ? 'text-down' : 'text-ink-2'
                      }`}
                    >
                      {r.change_pct == null ? '—' : `${r.change_pct > 0 ? '+' : ''}${r.change_pct.toFixed(2)}%`}
                    </td>
                    <td className="px-3 py-2">
                      {valByCode[r.code] ? (
                        <ValuationChip v={valByCode[r.code]} size="sm" />
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <SetupCell sum={sums?.get(r.code)} />
                    </td>
                    <td className="px-3 py-2">
                      <SignalPill s={sigByCode.get(r.code)} />
                    </td>
                    <td className="px-3 py-2 text-right text-ink-2">{big(r.market_val)}</td>
                    <td className="px-3 py-2 text-right text-ink-2">
                      {r.pe_ttm != null ? r.pe_ttm.toFixed(1) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right text-ink-2">
                      {r.dividend_yield ? `${r.dividend_yield.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <Week52Cell pos={r.week52} />
                    </td>
                  </tr>
                ))}
                {!quotesLoading && view_.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-ink-muted">
                      This group is empty.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager p={pg} className="border-t border-hairline px-4 py-2.5" />
        </div>
      )}

      {/* Ideas from backtests */}
      <div className="rounded-xl border border-hairline bg-surface p-5">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink-2">Ideas to Watch — Top Backtest Win Rates</h3>
          <GoLink href="#/backtest">Run More Backtests</GoLink>
        </div>
        <Hint className="mb-3">
          Highest win-rate tickers from your saved backtests that aren&apos;t in a watchlist yet —
          open one and use the ★ to add it to a group.
        </Hint>
        {saved === null ? (
          <SkeletonRows cols={1} rows={3} />
        ) : ideas.length === 0 ? (
          <p className="text-sm text-ink-muted">
            No suggestions yet — save some backtests on the{' '}
            <a href="#/backtest" className="underline decoration-edge hover:text-ink">
              Backtest page
            </a>{' '}
            and the best performers show up here.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {ideas.map((r) => (
              <a
                key={r.id}
                href={stockHref(r.code, account)}
                className="ui-lift flex min-w-40 flex-1 flex-col gap-1 rounded-lg border border-hairline bg-page/40 p-3 hover:border-edge"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{displayCode(r.code)}</span>
                  <span className="text-sm font-bold text-up">
                    {r.win_rate != null ? `${(r.win_rate * 100).toFixed(0)}%` : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[12px] text-ink-muted">
                  <span>
                    {r.trades} trades · {TF_SHORT[r.timeframe] ?? r.timeframe}
                  </span>
                  <span className={r.return_pct >= 0 ? 'text-up' : 'text-down'}>
                    {r.return_pct > 0 ? '+' : ''}
                    {r.return_pct.toFixed(0)}%
                  </span>
                </div>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

type SigFilter = 'all' | 'bull' | 'neutral' | 'bear'

const toneOk = (s: TechSignal, f: SigFilter) =>
  f === 'all' ? true : f === 'bull' ? s.tone > 0 : f === 'bear' ? s.tone < 0 : s.tone === 0

/** Watchlist -> Indicator Read: a glowing mini card per ticker, strongest
 *  bullish first, with Bullish / Neutral / Bearish filters. Tickers the cache
 *  has no daily history for are listed underneath instead of as empty cards. */
function ChartSignalsView({
  codes,
  sigByCode,
  byCode,
  account,
  loading,
  error,
  title,
}: {
  codes: string[]
  sigByCode: Map<string, TechSignal>
  byCode: Map<string, Quote>
  account: Account
  loading: boolean
  error: string | null
  title: string
}) {
  const [filter, setFilter] = useState<SigFilter>('all')
  const read = codes.map((c) => sigByCode.get(c)).filter((s): s is TechSignal => !!s?.available)
  const missing = codes.filter((c) => !sigByCode.get(c)?.available)
  const count = (f: SigFilter) => read.filter((s) => toneOk(s, f)).length
  const shown = read
    .filter((s) => toneOk(s, filter))
    // fresh before stale, then strongest bullish -> strongest bearish
    .sort((a, b) => Number(a.stale) - Number(b.stale) || b.net - a.net || a.code.localeCompare(b.code))

  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-semibold text-ink-2">
          {title} — Indicator Read
          <span className="ml-1.5 font-normal text-ink-muted">({read.length})</span>
        </h3>
        <div className="ml-auto">
          <FilterPills
            label="Signal"
            value={filter}
            onChange={(v) => setFilter(v as SigFilter)}
            options={[
              { value: 'all', label: 'All', count: count('all') },
              { value: 'bull', label: 'Bullish', count: count('bull') },
              { value: 'neutral', label: 'Neutral', count: count('neutral') },
              { value: 'bear', label: 'Bearish', count: count('bear') },
            ]}
          />
        </div>
      </div>
      <Hint className="mb-3">
        Six daily-bar checks per ticker (trend, MACD, RSI, Stochastic, Bollinger, volume) vote bullish or
        bearish. Read from cached daily bars only; dimmed cards are stale — open the stock to refresh it.
      </Hint>
      {error && <ErrorNote tone="muted">Signals unavailable: {error}</ErrorNote>}
      {loading ? (
        <SkeletonRows cols={1} rows={4} />
      ) : shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">No tickers match this filter.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {shown.map((s) => (
            <SignalMiniCard key={s.code} s={s} account={account} name={byCode.get(s.code)?.name} />
          ))}
        </div>
      )}
      {!loading && missing.length > 0 && (
        <p className="mt-3 text-[12px] text-ink-muted">
          No cached daily history yet ({missing.length}):{' '}
          {missing.map((c, i) => (
            <span key={c}>
              {i > 0 && ', '}
              <a href={stockHref(c, account)} className="underline decoration-edge hover:text-ink">
                {displayCode(c)}
              </a>
            </span>
          ))}
        </p>
      )}
    </div>
  )
}

/** Mini 52-week range bar with the current-price marker. */
function Week52Cell({ pos }: { pos: number | null }) {
  if (pos == null) return <span className="block text-right text-ink-muted">—</span>
  const clamped = Math.min(100, Math.max(0, pos))
  return (
    <div className="ml-auto w-24">
      <div className="relative h-1.5 rounded-full bg-edge">
        <div
          className="absolute -top-1 h-3.5 w-1 rounded-full bg-ink"
          style={{ left: `calc(${clamped.toFixed(0)}% - 2px)` }}
        />
      </div>
      <p className="mt-0.5 text-right text-[11px] text-ink-muted">{clamped.toFixed(0)}% of range</p>
    </div>
  )
}
