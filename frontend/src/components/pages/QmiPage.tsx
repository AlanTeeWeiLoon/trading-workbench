import { useEffect, useMemo, useRef, useState } from 'react'
import { WATCHLISTS_CHANGED, getPositions, getQmiResults, getQmiScan, getWatchlists, startQmiScan } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import type { Account, QmiResult, QmiScanStatus, QmiVerdict } from '../../types'
import { ErrorNote } from '../ui/ErrorNote'
import { FilterPills } from '../ui/FilterPills'
import { PageIcon } from '../ui/PageIcon'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLogo } from '../ui/TickerLogo'
import { StepDots, VERDICT_META, VerdictPill, QmiCard } from '../qmi/QmiCard'
import { BuyZoneRecord } from '../qmi/BuyZoneRecord'
import { Pager, usePager } from '../ui/Pager'
import { GoLink } from '../ui/GoLink'

/* QMI Scanner: the course author's 7-step formula across the watchlists + positions.
 * Results are stored per ticker (backend qmi_results); a scan refreshes them in
 * the background, paced for moomoo. */

type Filter = 'all' | 'buy_zone' | 'great_price' | 'business' | 'not_great'

const symOf = (code: string) => (code.split('.').pop() ?? code).toUpperCase()

const TREND_LABEL: Record<string, string> = {
  uptrend_dip: 'Dip in uptrend',
  uptrend_extended: 'Extended',
  uptrend: 'Uptrend',
  reversal: 'Reversal',
  range_support: 'At support',
  range: 'Sideways',
  downtrend: 'Downtrend',
  downtrend_exception: 'Capitulation low',
  unknown: '—',
}

function valueGap(r: QmiResult): number | null {
  const iv = r.valuation.value
  return iv && r.price ? (r.price / iv - 1) * 100 : null
}

export function QmiPage({ account, embedded = false }: { account: Account; embedded?: boolean }) {
  const [rows, setRows] = useState<QmiResult[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [scan, setScan] = useState<QmiScanStatus | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  // Scope: the stocks on a watchlist or held NOW (default), or every result
  // ever stored. A stock you dropped keeps its last result (never deleted);
  // it just leaves the default view.
  const [scope, setScope] = useState<'lists' | 'all'>('lists')
  const [onLists, setOnLists] = useState<Set<string> | null>(null)
  useEffect(() => {
    const read = () =>
      Promise.all([
        getWatchlists().catch(() => []),
        getPositions('paper').catch(() => []),
        account === 'real' ? getPositions('real').catch(() => []) : Promise.resolve([]),
      ]).then(([groups, paper, real]) => {
        const codes = new Set<string>()
        for (const g of groups) for (const i of g.items) codes.add(i.code)
        for (const pos of [...paper, ...real]) if (pos.code) codes.add(pos.code)
        setOnLists(codes)
      })
    void read()
    window.addEventListener(WATCHLISTS_CHANGED, read)
    return () => window.removeEventListener(WATCHLISTS_CHANGED, read)
  }, [account])
  const scoped = useMemo(
    () => (rows ?? []).filter((r) => scope === 'all' || !onLists || onLists.has(r.code)),
    [rows, scope, onLists],
  )
  const dropped = (rows ?? []).length - (onLists ? (rows ?? []).filter((r) => onLists.has(r.code)).length : 0)
  const [open, setOpen] = useState<string | null>(null)
  const timer = useRef<number | null>(null)

  const load = () =>
    getQmiResults()
      .then(setRows)
      .catch((e: Error) => setErr(e.message))

  const poll = () => {
    getQmiScan()
      .then((s) => {
        setScan(s)
        if (s.running) {
          load()
          timer.current = window.setTimeout(poll, 5000)
        } else load()
      })
      .catch(() => {})
  }

  useEffect(() => {
    load()
    poll()
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ETFs / funds / OTC names have no financial statements: the 7 steps don't
  // apply, so they're listed apart instead of counted as "incomplete"
  const skipped = useMemo(() => scoped.filter((r) => !r.years.length), [scoped])
  const checked = useMemo(() => scoped.filter((r) => r.years.length), [scoped])
  const counts = useMemo(() => {
    const c = { all: 0, buy_zone: 0, great_price: 0, business: 0, not_great: 0 }
    for (const r of checked) {
      c.all++
      if (r.verdict === 'buy_zone') c.buy_zone++
      if (r.verdict === 'great_price') c.great_price++
      if (['buy_zone', 'great_price', 'watchlist'].includes(r.verdict)) c.business++
      if (r.verdict === 'not_great' || r.verdict === 'incomplete') c.not_great++
    }
    return c
  }, [checked])

  const shown = useMemo(() => {
    const keep = (v: QmiVerdict) =>
      filter === 'all' ||
      (filter === 'business' ? ['buy_zone', 'great_price', 'watchlist'].includes(v) : filter === 'not_great' ? v === 'not_great' || v === 'incomplete' : v === filter)
    return checked
      .filter((r) => keep(r.verdict))
      .sort(
        (a, b) =>
          VERDICT_META[a.verdict].rank - VERDICT_META[b.verdict].rank ||
          b.steps.filter((s) => s.status === 'pass').length - a.steps.filter((s) => s.status === 'pass').length ||
          a.code.localeCompare(b.code),
      )
  }, [checked, filter])
  const pg = usePager(shown, 'qmi', filter)

  const run = () =>
    startQmiScan()
      .then((s) => {
        setScan(s)
        poll()
      })
      .catch((e: Error) => setErr(e.message))

  const update = (r: QmiResult) => setRows((rs) => (rs ?? []).map((x) => (x.code === r.code ? r : x)))
  const lastScan = scan?.finished_at

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {!embedded && (
            <h2 className="flex items-center gap-2 text-xl font-semibold">
              <PageIcon name="qmi" />
              QMI Scanner
            </h2>
          )}
          <p className={`${embedded ? '' : 'mt-1 '}text-[13px] text-ink-muted`}>
            the course author's 7-step formula on every ticker in your watchlists and positions (not the whole S&amp;P 500):
            great business, great price, great entry.
          </p>
        </div>
        <button
          type="button"
          onClick={run}
          disabled={scan?.running}
          title={'Scan Now\nRun the 7 steps on every watchlist and position stock (paced for moomoo, a few minutes)'}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-brand/40 bg-brand/10 px-3 py-1.5 text-[12.5px] font-semibold text-brand transition hover:bg-brand/20 disabled:cursor-wait disabled:opacity-70"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className={`h-3.5 w-3.5 ${scan?.running ? 'animate-spin' : ''}`} aria-hidden>
            <path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7" />
          </svg>
          {scan?.running ? 'Scanning…' : 'Scan Now'}
        </button>
      </header>

      {scan?.running && (
        <div className="rounded-xl border border-hairline bg-surface p-3">
          <div className="flex items-center justify-between text-[12px] text-ink-2">
            <span>
              Checking {scan.current ? displayCode(scan.current) : '…'} · {scan.done} of {scan.total || '…'}
            </span>
            <span className="text-ink-muted">10 years of statements per ticker, paced for moomoo</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-edge">
            <div className="h-full rounded-full bg-[#46b3a3] transition-[width] duration-500" style={{ width: `${scan.total ? (scan.done / scan.total) * 100 : 3}%` }} />
          </div>
        </div>
      )}
      {!scan?.running && lastScan && (
        <p className="text-[11.5px] text-ink-muted">
          Last scan finished {lastScan.slice(0, 16).replace('T', ' ')}
          {scan?.errors ? ` · ${scan.errors} ticker(s) failed` : ''}.
        </p>
      )}
      {err && <ErrorNote>{err}</ErrorNote>}

      <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-full border border-hairline bg-surface p-0.5 text-xs" role="group" aria-label="Which stocks">
        {(
          [
            ['lists', 'On My Lists', 'On My Lists\nStocks on a watchlist or held right now'],
            ['all', 'All Checked', `All Checked\nEvery stock ever checked, including ${dropped} no longer on a list (their last result is kept)`],
          ] as const
        ).map(([v, lbl, tip]) => (
          <button
            key={v}
            type="button"
            aria-pressed={scope === v}
            onClick={() => setScope(v)}
            title={tip}
            className={`cursor-pointer rounded-full px-2.5 py-1 font-semibold transition ${scope === v ? 'bg-brand/15 text-brand' : 'text-ink-muted hover:text-ink-2'}`}
          >
            {lbl}
            {v === 'all' && dropped > 0 && <span className="ml-1 font-normal text-ink-muted">+{dropped}</span>}
          </button>
        ))}
      </div>
      <FilterPills
        label="Show"
        value={filter}
        onChange={(v) => setFilter(v as Filter)}
        showLabel={false}
        options={[
          { value: 'all', label: 'All', count: counts.all },
          { value: 'buy_zone', label: 'Buy Zone', count: counts.buy_zone },
          { value: 'great_price', label: 'Great Price', count: counts.great_price },
          { value: 'business', label: 'Great Business', count: counts.business },
          { value: 'not_great', label: 'Not Yet', count: counts.not_great },
        ]}
      />
      </div>

      {rows === null ? (
        <SkeletonBar className="h-64 w-full" />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-hairline bg-surface/40 px-5 py-10 text-center text-sm text-ink-muted">
          Nothing checked yet. Press Scan Now to run the 7 steps on your watchlists and positions.
        </p>
      ) : shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">No tickers in this group.</p>
      ) : (
        <div ref={pg.top} className="space-y-3">
        <div className="overflow-hidden rounded-xl border border-hairline">
          {/* desktop header */}
          <div className="hidden grid-cols-[minmax(0,1.3fr)_auto_minmax(0,0.8fr)_minmax(0,0.8fr)_minmax(0,0.9fr)] items-center gap-4 border-b border-hairline bg-surface px-4 py-2 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted md:grid">
            <span>Ticker</span>
            <span>Steps 1-5 · 6 · 7</span>
            <span>Vs Fair Value</span>
            <span>Chart</span>
            <span>Verdict</span>
          </div>
          {pg.rows.map((r) => {
            const gap = valueGap(r)
            const isOpen = open === r.code
            return (
              <div key={r.code} className="border-b border-hairline last:border-0">
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : r.code)}
                  className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 text-left transition hover:bg-surface md:grid-cols-[minmax(0,1.3fr)_auto_minmax(0,0.8fr)_minmax(0,0.8fr)_minmax(0,0.9fr)] md:gap-4"
                  aria-expanded={isOpen}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <TickerLogo symbol={symOf(r.code)} size={22} />
                    <span className="min-w-0">
                      <span className="block font-semibold text-ink">{displayCode(r.code)}</span>
                      <span className="block truncate text-[11px] text-ink-muted">{r.industry || r.kind_label}</span>
                    </span>
                  </span>
                  <span className="justify-self-end md:justify-self-start">
                    <StepDots steps={r.steps} />
                  </span>
                  <span className={`text-[12.5px] tabular-nums ${gap == null ? 'text-ink-muted' : gap <= 0 ? 'text-up' : 'text-down'}`}>
                    <span className="text-ink-muted md:hidden">Value </span>
                    {gap == null ? '—' : `${gap > 0 ? '+' : ''}${gap.toFixed(1)}%`}
                  </span>
                  <span className="justify-self-end text-[12.5px] text-ink-2 md:justify-self-start">{TREND_LABEL[r.trend] ?? r.trend}</span>
                  <span className="col-span-2 md:col-span-1">
                    <VerdictPill v={r.verdict} small />
                  </span>
                </button>
                {isOpen && (
                  <div className="space-y-2 bg-page/40 px-3 pb-4 pt-1 md:px-4">
                    <QmiCard r={r} onChange={update} />
                    <GoLink href={stockHref(r.code, account)}>Open {displayCode(r.code)}</GoLink>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <Pager p={pg} />
        </div>
      )}
      {skipped.length > 0 && (
        <p className="text-[11.5px] text-ink-muted">
          Skipped (no financial statements, e.g. ETFs and funds): {skipped.map((r) => displayCode(r.code)).join(', ')}.
        </p>
      )}
      <BuyZoneRecord account={account} />
    </div>
  )
}
