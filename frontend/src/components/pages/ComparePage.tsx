import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getCandles } from '../../api/client'
import { BENCH, BENCH_COLOR, MAX_COMPARE, PRESETS, SERIES_COLORS, WINDOWS, compareHash, focusCss, type ChartMetric, type WindowId } from '../../lib/compare'
import { displayCode } from '../../lib/format'
import type { Account } from '../../types'
import { Champions, GrowthMap, StrengthRadar } from '../compare/Insights'
import { FairValueBars, MetricRaces } from '../compare/Numbers'
import { PerfChart } from '../compare/PerfChart'
import { Projection } from '../compare/Projection'
import { ChartCheck, ReportCard, SourcesSay } from '../compare/Phase2'
import { useCompareExtras } from '../compare/useCompareExtras'
import { Picker } from '../compare/Picker'
import { useCompareData } from '../compare/useCompareData'
import { ErrorNote } from '../ui/ErrorNote'
import { PageIcon } from '../ui/PageIcon'
import { SkeletonBar } from '../ui/Skeleton'

/* Compare: up to eight companies side by side, built to be seen rather than
 * read. Top to bottom:
 *   The chart        — price from one start (even / % scale) with what
 *                      $10,000 became, or any key number's 10-year history
 *                      (P/E, P/S, margins, ROIC…) against each one's own range
 *                      (Growth / Drawdown / Rolling 1Y, dividends in or out)
 *   then tabs: Overview · Outlook · Valuation · Chart Check · Quality · Sources
 *   Outlook          — a 10-year scenario (bear / base / bull) vs the past 10
 *   Who Wins What    — the leader on each question (return, cheapest, growth…)
 *   Strength Shape   — a radar of five factors ranked inside the group
 *   Price vs Growth  — forward P/E against expected growth, by size
 *   Chart Check      — signal verdict, six chart readings, RSI, 52W range, setup
 *   Price vs Fair Value, Report Card (ValueSource grades + EPS beats),
 *   What the Sources Say, and every metric as a ranked bar race
 * Hovering a ticker anywhere lights it up on every chart. Prices come from the
 * saved candle cache (no history quota); a ticker without saved history gets a
 * one-tap load. Later phases: docs/ROADMAP.md → Compare. */

const LS = 'compare.codes'

type TabId = 'overview' | 'outlook' | 'valuation' | 'chart' | 'quality' | 'sources'
const TABS: { id: TabId; label: string; icon: string; blurb: string }[] = [
  { id: 'overview', label: 'Overview', icon: '🏆', blurb: 'Who wins what, strength, price vs growth' },
  { id: 'outlook', label: 'Outlook', icon: '🔭', blurb: '10-year scenario vs the past' },
  { id: 'valuation', label: 'Valuation', icon: '🏷️', blurb: 'Fair value and every key number' },
  { id: 'chart', label: 'Chart Check', icon: '📈', blurb: 'Signals, RSI, 52-week range, setups' },
  { id: 'quality', label: 'Quality', icon: '🛡️', blurb: 'ValueSource grades and EPS beats' },
  { id: 'sources', label: 'Sources', icon: '🎙️', blurb: 'What the video sources said' },
]
const readSaved = (): string[] | null => {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || 'null')
    return Array.isArray(v) && v.length ? v.slice(0, MAX_COMPARE) : null
  } catch {
    return null
  }
}

export function ComparePage({ account, codes: fromLink }: { account: Account; codes?: string[] }) {
  const [codes, setCodes] = useState<string[]>(() => (fromLink?.length ? fromLink.slice(0, MAX_COMPARE) : (readSaved() ?? PRESETS[0].codes)))
  useEffect(() => {
    if (fromLink?.length) setCodes(fromLink.slice(0, MAX_COMPARE))
  }, [fromLink?.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      localStorage.setItem(LS, JSON.stringify(codes))
    } catch {
      /* private mode */
    }
    if (codes.length) history.replaceState(null, '', compareHash(codes))
  }, [codes])

  // colour follows the ticker: it keeps its slot while it stays in the set
  const slots = useRef(new Map<string, number>())
  const colorOf = useMemo(() => {
    const m = slots.current
    for (const k of [...m.keys()]) if (!codes.includes(k)) m.delete(k)
    for (const c of codes) {
      if (m.has(c)) continue
      const used = new Set(m.values())
      m.set(c, SERIES_COLORS.findIndex((_, i) => !used.has(i)))
    }
    return (c: string) => (c === BENCH && !codes.includes(BENCH) ? BENCH_COLOR : SERIES_COLORS[m.get(c) ?? 0])
  }, [codes])

  const [win, setWin] = useState<WindowId>('5Y')
  const [metric, setMetric] = useState<ChartMetric>('price')
  const [tab, setTabRaw] = useState<TabId>(() => {
    try {
      const v = localStorage.getItem('compare.tab') as TabId | null
      return v && TABS.some((t) => t.id === v) ? v : 'overview'
    } catch {
      return 'overview'
    }
  })
  const setTab = (t: TabId) => {
    setTabRaw(t)
    try {
      localStorage.setItem('compare.tab', t)
    } catch {
      /* private mode */
    }
  }
  const [bench, setBench] = useState(true)
  // hover highlight: one style rule rewritten, no re-render (lib/compare focusCss)
  const focusStyle = useRef<HTMLStyleElement>(null)
  const setFocus = useCallback((c: string | null) => {
    if (focusStyle.current) focusStyle.current.textContent = focusCss(c)
  }, [])
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState<string | null>(null)
  const years = WINDOWS.find((w) => w.id === win)!.years
  // total return (dividends reinvested) unless switched to price only
  const [divs, setDivsRaw] = useState(() => {
    try {
      return localStorage.getItem('compare.divs') !== '0'
    } catch {
      return true
    }
  })
  const setDivs = (v: boolean) => {
    setDivsRaw(v)
    try {
      localStorage.setItem('compare.divs', v ? '1' : '0')
    } catch {
      /* private mode */
    }
  }
  const d = useCompareData(codes, years, reload, divs)
  const x = useCompareExtras(codes)
  const quotes = useMemo(() => Object.fromEntries(codes.map((c) => [c, d.stock?.[c]?.q ?? null])), [codes, d.stock])
  const quality = useMemo(() => Object.fromEntries(codes.map((c) => [c, d.stock?.[c]?.so ?? null])), [codes, d.stock])
  const series = d.series
  const shown = useMemo(() => [...codes, ...(bench && !codes.includes(BENCH) ? [BENCH] : [])], [codes, bench])
  const missing = (d.prices?.missing ?? []).filter((c) => codes.includes(c))

  const load = async (c: string) => {
    setLoading(c)
    try {
      await getCandles(c, 3700) // ~10 years; the one call that spends history quota
      setReload((r) => r + 1)
    } finally {
      setLoading(null)
    }
  }
  // saved history shorter than the window asked for: offer the full load once
  // (a recent listing stays short; moomoo then has nothing earlier)
  const [tried, setTried] = useState<string[]>([])
  const short = years ? codes.filter((c) => d.stats[c]?.short && !missing.includes(c)) : []
  const loadFull = async (c: string) => {
    setTried((t) => [...t, c])
    await load(c)
  }
  const missingNote =
    missing.length > 0 || short.length > 0 ? (
      <>
      {short.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-page px-3 py-2 text-[12px] text-ink-2">
          {short.map((c) => (
            <span key={c} className="flex flex-wrap items-center gap-1.5">
              <b className="text-ink">{displayCode(c)}</b>
              <span>has saved prices only from {d.stats[c]?.start}, so it joins the chart there.</span>
              {tried.includes(c) ? (
                loading === c ? <span className="text-ink-muted">Loading…</span> : <span className="text-ink-muted">moomoo has nothing earlier (a newer listing).</span>
              ) : (
                <button
                  type="button"
                  disabled={loading != null}
                  onClick={() => void loadFull(c)}
                  title="Fetch about 10 years of daily prices from moomoo (uses one of the monthly history slots)"
                  className="cursor-pointer rounded-full border border-warn/50 px-2 py-0.5 font-semibold text-warn hover:bg-warn/10 disabled:opacity-50"
                >
                  Load Full History
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {missing.length > 0 && (
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-warn/30 bg-warn/5 px-3 py-2 text-[12px] text-ink-2">
        <span>No saved price history yet:</span>
        {missing.map((c) => (
          <button
            key={c}
            type="button"
            disabled={loading != null}
            onClick={() => void load(c)}
            title="Fetch about 10 years of daily prices from moomoo (uses one of the monthly history slots)"
            className="cursor-pointer rounded-full border border-warn/50 px-2 py-0.5 font-semibold text-warn hover:bg-warn/10 disabled:opacity-50"
          >
            {loading === c ? `Loading ${displayCode(c)}…` : `Load ${displayCode(c)}`}
          </button>
        ))}
      </div>
      )}
      </>
    ) : null
  const common = { codes, colorOf, setFocus }
  // a Numbers card's "chart it": that metric's history on the big chart
  const chartRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLElement>(null)
  const chartIt = (m: ChartMetric) => {
    setMetric(m)
    chartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div data-cmp-root className="page-enter @container space-y-4">
      <style ref={focusStyle} />
      <div className="relative">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="compare" />
          Compare
        </h2>
        <p className="mt-1 text-[12.5px] text-ink-muted">Up to {MAX_COMPARE} companies, head to head. Hover any ticker to follow it through every chart.</p>
      </div>
      <Picker codes={codes} setCodes={setCodes} colorOf={colorOf} setFocus={setFocus} />
      {codes.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-hairline px-4 py-16 text-center text-sm text-ink-muted">Add a ticker or pick a group above to start comparing.</p>
      ) : (
        <>
          {d.priceErr && <ErrorNote>{d.priceErr}</ErrorNote>}
          {d.prices ? (
            <div ref={chartRef} className="scroll-mt-24">
              <PerfChart series={series} shown={shown} win={win} setWin={setWin} bench={bench} setBench={setBench} colorOf={colorOf} setFocus={setFocus} missing={missingNote} pending={d.pricesPending} divs={divs} setDivs={setDivs} metric={metric} setMetric={setMetric} codes={codes} />
            </div>
          ) : (
            <SkeletonBar className="h-[28rem] w-full rounded-3xl" />
          )}
          {/* the rest, one tab at a time instead of one long scroll */}
          <nav ref={tabsRef} className="-mx-1 flex scroll-mt-24 gap-1.5 overflow-x-auto px-1 pb-1" style={{ scrollbarWidth: 'none' }} aria-label="Compare sections">
            {TABS.map((t) => {
              const on = tab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setTab(t.id)}
                  className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-2xl border px-3.5 py-2 text-left transition ${
                    on ? 'border-[#f472b6]/60 bg-surface shadow-[0_10px_30px_-18px_#f472b6]' : 'border-hairline bg-surface/50 hover:border-edge'
                  }`}
                >
                  <span className="text-[18px]" aria-hidden>
                    {t.icon}
                  </span>
                  <span>
                    <span className={`block text-[13px] font-bold ${on ? 'text-ink' : 'text-ink-2'}`}>{t.label}</span>
                    <span className="block text-[10.5px] text-ink-muted">{t.blurb}</span>
                  </span>
                </button>
              )
            })}
          </nav>
          <div key={tab} className="ui-rise space-y-4">
            {(tab === 'overview' || tab === 'valuation' || tab === 'outlook') && !d.ready ? (
              <SkeletonBar className="h-80 w-full rounded-3xl" />
            ) : tab === 'overview' ? (
              <>
                <div className="@container">
                  <Champions {...common} num={d.num} />
                </div>
                <div className="grid gap-4 @4xl:grid-cols-2">
                  <StrengthRadar {...common} num={d.num} />
                  <GrowthMap {...common} num={d.num} />
                </div>
              </>
            ) : tab === 'outlook' ? (
              <div className="@container">
                <Projection {...common} num={d.num} series={d.series} />
              </div>
            ) : tab === 'valuation' ? (
              <>
                <FairValueBars {...common} vals={d.vals} account={account} />
                <div className="@container">
                  <MetricRaces {...common} num={d.num} text={d.text} onChart={chartIt} />
                </div>
              </>
            ) : tab === 'chart' ? (
              <ChartCheck {...common} account={account} tech={x.tech} summary={x.summary} quotes={quotes} />
            ) : tab === 'quality' ? (
              <ReportCard {...common} account={account} quality={quality} earnings={x.earnings} />
            ) : (
              <SourcesSay {...common} account={account} calls={x.calls} />
            )}
          </div>
          <p className="text-[11px] text-ink-muted">
            {divs ? 'Returns include dividends, reinvested on each ex-date' : 'Returns are price only (dividends not included)'}, from saved daily prices. Strength scores rank these tickers against each other, not
            against the market. Past returns don&apos;t promise future ones.
          </p>
        </>
      )}
    </div>
  )
}
