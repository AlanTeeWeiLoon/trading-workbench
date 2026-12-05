import { recordStockView } from '../../lib/recentStocks'
import { dropBadPeriods } from '../../lib/financialsGuard'
import { hasDilutedCost, useCostBasis, withBasis } from '../../lib/costBasis'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SavedStamp } from '../ui/SavedStamp'
import { createPortal } from 'react-dom'
import { KeyMetricsPanel } from '../stock/KeyMetricsPanel'
import { SHELL } from '../../lib/layout'
import { headerCover, isPhone, tuckHeader } from '../../lib/appHeader'
import { useHeaderHeight } from '../../hooks/useHeaderHeight'
import {
  getEarnings,
  getEarningsTrack,
  getFinancials,
  getLedger,
  getOpenOrders,
  getOrders,
  getPositions,
  getStockInfo,
  getValuation,
} from '../../api/client'
import { previousPage, stockHref } from '../../hooks/useHashRoute'
import { usePageVisible } from '../../lib/pageVisible'
import { useCandleCache } from '../../hooks/useCandleCache'
import { useCachedResource } from '../../hooks/useCachedResource'
import { usePolling } from '../../hooks/usePolling'
import { useTickerTags } from '../../hooks/useTickerTags'
import { usePnlFmt } from '../../lib/currency'
import { displayCode, money } from '../../lib/format'
import { useIsCompact } from '../../lib/viewport'
import type { Account, EarningsTrack, Position, Timeframe } from '../../types'
import { StockPriceChart, type FillMarker, type FairSd } from '../charts/Charts'
import {
  DEFAULT_RANGE,
  TF_OPTIONS,
  ExtHoursToggle,
  TF_OPTIONS_DRAWER,
  TimeframeRange,
  rangesByTf,
  MAX_FETCH_DAYS,
} from '../charts/TimeframeRange'
import { FinancialsChart } from '../charts/FinancialsChart'
import { AskBox, AskPanel, useAsk } from '../stock/CoreAssessment'
import { EarningsTrackCard } from '../stock/EarningsTrack'
import { QmiPanel } from '../qmi/QmiPanel'
import { CheckButton, CheckPrompt } from '../ui/CheckButton'
import { ICONS } from '../layout/Sidebar'
import { StockCustomize } from '../stock/StockCustomize'
import { DEFAULT_GROUP_ORDER, STOCK_GROUP_META, STOCK_PANELS, useStockLayout, type StockGroupDef, type StockGroupId } from '../../lib/stockLayout'
import { BacktestWinRate } from '../stock/BacktestWinRate'
import { EarningsCard } from '../stock/EarningsCard'
import { FundSnapshot } from '../stock/FundSnapshot'
import { StockProfile } from '../stock/StockProfile'
import { ThemesPanel } from '../stock/ThemeInsight'
import { StockScorecard } from '../stock/StockScorecard'
import { OracleDetails } from '../stock/OracleDetails'
import { TechnicalSignals } from '../stock/TechnicalSignals'
import { StockNews } from '../stock/StockNews'
import { AnalystRatingsPanel, BusinessPanel, MorningstarPanel, PageRefreshButton, RefreshAllBar, ShortFlowPanel, useStockExtras } from '../stock/MoreData'
import { ValuationHistoryPanel } from '../stock/ValuationHistory'
import { StockSourceInsight } from '../stock/StockSourceInsight'
import { OrdersTable } from '../trading/OrdersTable'
import { OpenOrders } from '../orders/OpenOrders'
import { StockTradeReview } from '../account/TradeReview'
import { PositionReview } from '../stock/PositionReview'
import { EarningsKeyPoints } from '../earnings/EarningsKeyPoints'
import { AnalyzerChip, usePositionReviews } from '../account/AnalyzerChip'
import { ManagedExits } from '../orders/ManagedExits'
import { ORDERS_CHANGED } from '../orders/OrderWatcher'
import { OrderTicket } from '../orders/OrderTicket'
import { SignalBeacon, SignalSummaryCard, useSignalSummary } from '../stock/SignalSummary'
import { StockActivityBell } from '../stock/StockActivity'
import { ChartJump } from '../stock/ChartJump'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { ErrorNote } from '../ui/ErrorNote'
import { StatTile } from '../ui/StatTile'
import { SkeletonBar } from '../ui/Skeleton'
import { WatchlistButton } from '../ui/WatchlistButton'
import { BackPill, HeaderStrip, TopButton, useRegisterBack, useScrolledPast } from '../ui/BackLink'
import { Collapse, ExpandIcon } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'
import { ComparePeersButton } from '../compare/CompareButton'

/** Returns to whatever page the user opened this stock from (Insight, News,
 *  Watchlist…), falling back to the dashboard on a direct/bookmarked load. */
function BackButton() {
  // register it itself, so the app's fallback back row (PageBack) never doubles
  // it: the header strip's copy registered too, but only once that strip mounted
  useRegisterBack()
  const back = previousPage()
  return (
    <button
      type="button"
      onClick={back.go}
      title={`Back to ${back.label}`}
      aria-label={`Back to ${back.label}`}
      className="shrink-0 cursor-pointer rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-sm text-ink-2 hover:text-ink sm:px-3"
    >
      ←<span className="hidden sm:inline"> {back.label}</span>
    </button>
  )
}

/** Your position in one panel (owner, 2026-11-17: the Open Position and Cost
 *  vs Price tiles were thin on their own): floating P&L as the headline, then
 *  shares, cost, price now, value and today as full-size figures that wrap
 *  to a new row instead of being cut off, and a cost-to-now bar. */
function OpenPositionTile({
  pos: raw,
  cur,
  fmt,
  account,
  price,
}: {
  pos: Position
  cur: string
  fmt: (v: number | null | undefined) => string
  account: Account
  price: number | null
}) {
  const review = usePositionReviews(account).get(raw.code)
  const [basis] = useCostBasis() // Average cost unless Diluted is picked (Positions table / Preferences)
  const pos = withBasis(raw, basis)
  const diluted = basis === 'diluted' && hasDilutedCost(raw)
  // cost and prices are in the stock's own currency; the P&L in the display one
  const ccy = pos.code.startsWith('SG.') ? 'S$' : pos.code.startsWith('HK.') ? 'HK$' : 'US$'
  const pl = pos.pl_val
  const tone = pl == null ? 'text-ink' : pl > 0 ? 'text-up' : pl < 0 ? 'text-down' : 'text-ink'
  const chip = pl == null ? 'border-edge text-ink-muted' : pl >= 0 ? 'border-up/40 bg-up/10 text-up' : 'border-down/40 bg-down/10 text-down'
  const sign = (v: number | null | undefined) => (v != null && v > 0 ? '+' : '')
  const now = price ?? pos.current_price
  const cost = pos.cost_price
  const perShare = now != null && cost != null ? now - cost : null
  const stats: { label: string; value: string; sub?: string; tone?: string; big?: boolean }[] = [
    { label: 'Shares', value: String(pos.qty), big: true },
    { label: diluted ? 'Diluted Cost' : 'Avg Cost', value: cost != null ? `${ccy}${money(cost)}` : '—' },
    {
      label: 'Price Now',
      value: now != null ? `${ccy}${money(now)}` : '—',
      sub: perShare != null ? `${perShare >= 0 ? '+' : '−'}${ccy}${money(Math.abs(perShare))} a share` : undefined,
      tone: perShare == null ? undefined : perShare >= 0 ? 'text-up' : 'text-down',
    },
    { label: 'Value', value: `${ccy}${money(pos.market_val)}` },
  ]
  if (pos.today_pl_val != null)
    stats.push({
      label: `Today (${cur})`,
      value: `${sign(pos.today_pl_val)}${fmt(pos.today_pl_val)}`,
      tone: pos.today_pl_val > 0 ? 'text-up' : pos.today_pl_val < 0 ? 'text-down' : undefined,
    })
  // cost -> now on one bar: how far price sits from what you paid
  const gap = now != null && cost ? now / cost - 1 : null
  return (
    <div className="h-full rounded-xl border border-hairline bg-surface px-3.5 py-3 sm:p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted sm:text-[11px]">Open Position · Floating P&amp;L ({cur})</p>
        <AnalyzerChip review={review} account={account} />
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className={`text-[28px] font-bold leading-none tabular-nums sm:text-[32px] ${tone}`}>
          {sign(pl)}
          {fmt(pl)}
        </span>
        {pos.pl_ratio != null && (
          <span className={`rounded-full border px-2 py-0.5 text-[13px] font-bold tabular-nums ${chip}`}>
            {sign(pos.pl_ratio)}
            {pos.pl_ratio.toFixed(2)}%
          </span>
        )}
      </div>
      {gap != null && (
        <div className="mt-3">
          <div className="relative h-1.5 rounded-full bg-page">
            <div
              className={`absolute top-0 h-full rounded-full ${gap >= 0 ? 'left-1/2 bg-up/70' : 'right-1/2 bg-down/70'}`}
              style={{ width: `${Math.min(50, Math.abs(gap) * 100)}%` }}
            />
            <span className="absolute left-1/2 top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded bg-brand" />
          </div>
          <p className="mt-1 text-[11px] text-ink-muted">
            Price is <b className={gap >= 0 ? 'text-up' : 'text-down'}>{`${gap >= 0 ? '+' : ''}${(gap * 100).toFixed(1)}%`}</b> {gap >= 0 ? 'above' : 'below'} your cost
          </p>
        </div>
      )}
      {/* full-size figures that wrap instead of being cut off ("US$89....") */}
      <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] gap-2">
        {stats.map((s) => (
          <div key={s.label} className="min-w-0 rounded-lg border border-hairline/70 bg-page/50 px-2.5 py-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{s.label}</p>
            <p className={`whitespace-nowrap font-bold tabular-nums ${s.tone ?? 'text-ink'} ${s.big ? 'text-[20px]' : 'text-[16px]'}`}>{s.value}</p>
            {s.sub && <p className={`whitespace-nowrap text-[11px] tabular-nums ${s.tone ?? 'text-ink-muted'}`}>{s.sub}</p>}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Your closed-trade record in this stock in one panel: realized P&L as the
 *  headline, then wins vs losses on one bar (was two thin tiles). */
function TradeRecordTile({
  stats,
  cur,
  fmt,
  loading,
}: {
  stats: { realized_pnl: number; closed_trades: number; wins: number; losses: number; win_rate: number | null } | null
  cur: string
  fmt: (v: number | null | undefined) => string
  loading: boolean
}) {
  const pnl = stats?.realized_pnl ?? 0
  const n = stats?.closed_trades ?? 0
  return (
    <div className="h-full rounded-xl border border-hairline bg-surface px-3.5 py-3 sm:p-4">
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted sm:text-[11px]">Closed Trades · Realized P&amp;L ({cur})</p>
      {loading ? (
        <SkeletonBar className="mt-2 h-8 w-32" />
      ) : (
        <>
          <p className={`mt-1 text-[28px] font-bold leading-none tabular-nums sm:text-[32px] ${pnl > 0 ? 'text-up' : pnl < 0 ? 'text-down' : 'text-ink'}`}>
            {pnl > 0 ? '+' : ''}
            {fmt(pnl)}
          </p>
          {n > 0 && stats ? (
            <div className="mt-3">
              <div className="flex h-2 overflow-hidden rounded-full bg-page">
                <div className="h-full bg-up/70" style={{ width: `${(stats.wins / n) * 100}%` }} />
                <div className="h-full bg-down/70" style={{ width: `${(stats.losses / n) * 100}%` }} />
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                {[
                  ['Trades', String(n), 'text-ink'],
                  ['Won', String(stats.wins), 'text-up'],
                  ['Win Rate', stats.win_rate != null ? `${Math.round(stats.win_rate * 100)}%` : '—', 'text-ink'],
                ].map(([l, v, c]) => (
                  <div key={l} className="rounded-lg border border-hairline/70 bg-page/50 py-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{l}</p>
                    <p className={`text-[17px] font-bold tabular-nums ${c}`}>{v}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-2 text-[12px] text-ink-muted">No closed trades in this stock yet.</p>
          )}
        </>
      )}
    </div>
  )
}

/** The Position Review with the Analyzer read it quotes (shared 5-min poll). */
function PositionReviewSlot(props: { code: string; account: Account; pos: Position; nextEarnings: string | null }) {
  const review = usePositionReviews(props.account).get(props.code)
  return <PositionReview {...props} review={review} />
}

/** A titled page section, so the stock page reads as clear blocks. */
const REPORT_WINDOW_DAYS = 7
const dayDiff = (iso: string) => Math.round((new Date(iso.slice(0, 10) + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000)
const shortDate = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** The Earnings Track Record, collapsed except around a report: it opens by
 *  itself when the next report is within 7 days, or the last one was within
 *  the past 7 days. A tap toggles it either way (remembered per ticker for
 *  the visit). Closed, the header still shows the beat record + next date. */
function EarningsTrackSection({
  code,
  data,
  loading,
  nextDate,
  onCheck,
}: {
  code: string
  data: EarningsTrack | null
  loading: boolean
  nextDate: string | null
  onCheck: () => Promise<unknown>
}) {
  const [checking, setChecking] = useState(false)
  const busy = checking || !!data?.filling
  const empty = !!data && !data.reports.length && !data.filling
  const [manual, setManual] = useState<{ code: string; open: boolean } | null>(null)
  const next = data?.next?.date ?? nextDate
  const last = data?.reports?.[0]?.date ?? null
  const toNext = next ? dayDiff(next) : null
  const sinceLast = last ? -dayDiff(last) : null
  const near =
    (toNext != null && toNext >= 0 && toNext <= REPORT_WINDOW_DAYS) ||
    (sinceLast != null && sinceLast >= 0 && sinceLast <= REPORT_WINDOW_DAYS)
  const open = manual?.code === code ? manual.open : near
  const check = () => {
    setChecking(true)
    setManual({ code, open: true })
    void onCheck().finally(() => setChecking(false))
  }
  const eps = data?.stats?.eps
  const rev = data?.stats?.rev
  const badge =
    toNext != null && toNext >= 0 && toNext <= REPORT_WINDOW_DAYS
      ? toNext === 0 ? 'Reports today' : `Reports in ${toNext} day${toNext === 1 ? '' : 's'}`
      : sinceLast != null && sinceLast >= 0 && sinceLast <= REPORT_WINDOW_DAYS
        ? sinceLast === 0 ? 'Reported today' : `Reported ${sinceLast} day${sinceLast === 1 ? '' : 's'} ago`
        : null
  return (
    // One card: the header row (toggle + Update) and, when open, the record
    // underneath it in the same frame — they used to float as two boxes.
    <section className={`overflow-hidden rounded-xl border bg-surface/50 transition-colors ${open ? 'border-edge' : 'border-hairline hover:border-edge'}`}>
      <div className="flex items-center gap-2 pr-2">
        <button
          type="button"
          onClick={() => setManual({ code, open: !open })}
          aria-expanded={open}
          className="group flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2.5 text-left"
        >
          <h3 data-toc="" className="text-xs font-semibold uppercase tracking-wider text-ink-muted group-hover:text-ink-2" style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}>Earnings Track Record</h3>
          {badge && (
            <span className="rounded-full border border-warn/40 bg-warn/10 px-2 py-px text-[10.5px] font-semibold text-warn">{badge}</span>
          )}
          <span className="ml-auto flex flex-wrap items-center gap-x-3 text-[11.5px] tabular-nums text-ink-muted">
            {eps?.n ? <span>EPS beat <b className="text-ink-2">{eps.beat}/{eps.n}</b></span> : null}
            {rev?.n ? <span>Revenue beat <b className="text-ink-2">{rev.beat}/{rev.n}</b></span> : null}
            {next && (toNext ?? -1) >= 0 && <span>Next <b className="text-ink-2">{shortDate(next)}</b></span>}
            {empty && <span>Not checked yet</span>}
          </span>
          <ExpandIcon open={open} />
        </button>
        <CheckButton busy={busy} onClick={check} label={empty ? 'Check' : 'Update'} title="Pull the latest reports and consensus from moomoo" />
      </div>
      <Collapse open={open}>
        <div className="ui-fade border-t border-hairline bg-surface">
          {empty ? (
            <div className="p-3">
              <CheckPrompt busy={busy} onClick={check} text="The last 12 reports vs consensus, the beat record and how the stock reacted. Pulled from moomoo only when you ask." />
            </div>
          ) : (
            <EarningsTrackCard data={data} loading={loading} bare />
          )}
          <EarningsKeyPoints code={code} lastReport={last} sinceLast={sinceLast} />
        </div>
</Collapse>
    </section>
  )
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      {action ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SubTitle>{title}</SubTitle>
          {action}
        </div>
      ) : (
        <SubTitle>{title}</SubTitle>
      )}
      {children}
    </section>
  )
}

/** A panel's title inside a group: readable size, led by the group's colour. */
function SubTitle({ children, toc }: { children: React.ReactNode; toc?: string }) {
  return (
    // data-toc: listed in the page's contents (a label overrides the text)
    <h3 data-toc={toc ?? ''} className="flex items-center gap-2 text-[13.5px] font-semibold text-ink-2" style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}>
      <span className="h-3.5 w-1 shrink-0 rounded-full" style={{ background: 'var(--grp, #898781)' }} />
      {children}
    </h3>
  )
}

// ---- page groups ------------------------------------------------------------

type GroupId = StockGroupId
type GroupDef = StockGroupDef
const G = STOCK_GROUP_META

function GroupHeader({
  g,
  collapsed,
  onToggle,
  onCustomize,
}: {
  g: GroupDef
  collapsed?: boolean
  onToggle?: () => void
  onCustomize?: () => void
}) {
  const tool =
    'grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-hairline text-ink-muted transition hover:border-edge hover:text-ink'
  return (
    <div className="flex items-center gap-3">
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
        style={{ background: `${g.color}1f`, boxShadow: `inset 0 0 0 1px ${g.color}55` }}
      >
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke={g.color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d={ICONS[g.icon]} />
        </svg>
      </span>
      <div className="min-w-0">
        <h2 className="text-[17px] font-semibold leading-tight text-ink">{g.title}</h2>
        <p className="text-[12px] leading-snug text-ink-muted">{g.sub}</p>
      </div>
      <span className="ml-2 hidden h-px flex-1 sm:block" style={{ background: `linear-gradient(90deg, ${g.color}66, transparent)` }} />
      <span className="ml-auto flex shrink-0 items-center gap-1.5 sm:ml-0">
        {onCustomize && (
          <button type="button" onClick={onCustomize} className={tool} title="Customize: reorder or hide groups and panels" aria-label="Customize this page">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
              <circle cx="16" cy="6" r="2" />
              <circle cx="10" cy="12" r="2" />
              <circle cx="18" cy="18" r="2" />
            </svg>
          </button>
        )}
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            className={`group ${tool}`}
            aria-expanded={!collapsed}
            title={collapsed ? `Show ${g.title}` : `Fold ${g.title}`}
            aria-label={collapsed ? `Show ${g.title}` : `Fold ${g.title}`}
          >
            <ExpandIcon open={!collapsed} />
          </button>
        )}
      </span>
    </div>
  )
}

/** One group of panels. `--grp` tints every panel title inside it. */
function Group({
  g,
  children,
  collapsed = false,
  onToggle,
  onCustomize,
}: {
  g: GroupDef
  children: React.ReactNode
  collapsed?: boolean
  onToggle?: () => void
  onCustomize?: () => void
}) {
  return (
    <section
      id={`grp-${g.id}`}
      data-grp={g.id}
      className="space-y-4 pt-4"
      style={{ ['--grp' as string]: g.color, scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}
    >
      <GroupHeader g={g} collapsed={collapsed} onToggle={onToggle} onCustomize={onCustomize} />
      {/* children keep the group's spacing: space-y only reaches direct children */}
      <Collapse open={!collapsed}>
        <div className="space-y-4">{children}</div>
      </Collapse>
    </section>
  )
}

// The page's table of contents. Wide screens (xl+) get a sticky rail on the
// right listing every group and the panels inside it; narrower screens keep the
// one-row pill bar under the app header. Both highlight what's being read and
// jump on click. Panels are found from the DOM (`h3[data-toc]`), so a panel
// that shows / hides appears in the list by itself.

interface TocItem {
  id: string
  label: string
}

/** True at the width where the contents rail replaces the pill bar (xl). */
function useWide() {
  const q = '(min-width: 1280px)'
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

/** Scroll-spy: the group and panel being read, plus each group's panels. */
function useToc(groups: GroupDef[], top: number, enabled: boolean) {
  const [active, setActive] = useState<{ group: GroupId; item: string | null }>({ group: groups[0].id, item: null })
  const [items, setItems] = useState<Record<string, TocItem[]>>({})

  // collect the panel titles, again whenever a group's content changes
  useEffect(() => {
    if (!enabled) return
    let t = 0
    const collect = () => {
      const next: Record<string, TocItem[]> = {}
      for (const g of groups) {
        const sec = document.getElementById(`grp-${g.id}`)
        if (!sec) continue
        next[g.id] = Array.from(sec.querySelectorAll<HTMLElement>('h3[data-toc]')).map((el, i) => {
          if (!el.id) el.id = `toc-${g.id}-${i}`
          return { id: el.id, label: el.dataset.toc || (el.textContent ?? '').trim() }
        })
      }
      setItems((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    collect()
    const mo = new MutationObserver(() => {
      window.clearTimeout(t)
      t = window.setTimeout(collect, 150)
    })
    for (const g of groups) {
      const sec = document.getElementById(`grp-${g.id}`)
      if (sec) mo.observe(sec, { childList: true, subtree: true, characterData: true })
    }
    return () => {
      mo.disconnect()
      window.clearTimeout(t)
    }
  }, [groups, enabled])

  useEffect(() => {
    if (!enabled) return
    // where a jump lands: under the header (which holds the pill bar when it
    // shows). Set once per header change, not per scroll frame — restyling the
    // root on every frame is costly on a phone.
    const offset = top + 16
    document.documentElement.style.setProperty('--stock-nav-offset', `${offset}px`)
    let raf = 0
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        if (Date.now() < pinnedUntil) return
        // measured live: on a phone the band's title row slides away and back
        const band = document.querySelector<HTMLElement>('[data-app-header]')
        const line = (band ? band.getBoundingClientRect().bottom : top) + 56
        let group = groups[0].id
        for (const g of groups) {
          const el = document.getElementById(`grp-${g.id}`)
          if (el && el.getBoundingClientRect().top <= line) group = g.id
        }
        let item: string | null = null
        for (const el of document.querySelectorAll<HTMLElement>(`#grp-${group} h3[data-toc]`)) {
          if (el.getBoundingClientRect().top <= line) item = el.id
        }
        // at the very bottom, the last group (and its last panel) is being read
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
          group = groups[groups.length - 1].id
          const last = document.querySelectorAll<HTMLElement>(`#grp-${group} h3[data-toc]`)
          item = last.length ? last[last.length - 1].id : null
        }
        setActive((a) => (a.group === group && a.item === item ? a : { group, item }))
      })
    }
    // a tap on a section: light it now and hold the spy off while the page lands
    let pinnedUntil = 0
    let settle = 0
    const onJump = (e: Event) => {
      const group = (e as CustomEvent<GroupId>).detail
      pinnedUntil = Date.now() + 600
      setActive({ group, item: null })
      window.clearTimeout(settle)
      settle = window.setTimeout(onScroll, 650)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    window.addEventListener(JUMP_EVENT, onJump)
    return () => {
      window.removeEventListener(JUMP_EVENT, onJump)
      window.clearTimeout(settle)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(raf)
    }
  }, [groups, top, enabled])

  return { active, items }
}

/** Scroll a group / panel to just under the header band. On a phone it's
 *  instant (a long smooth scroll over the heavy page lagged, then landed) and
 *  the title row is tucked away first, so the landing spot is measured against
 *  the band as it will be, not as it is. */
const jump = (id: string) => {
  const el = document.getElementById(id)
  if (!el) return
  const phone = isPhone()
  tuckHeader()
  const y = el.getBoundingClientRect().top + window.scrollY - headerCover() - 12
  window.scrollTo({ top: Math.max(0, y), behavior: phone ? 'auto' : 'smooth' })
}
/** Lets the section bar light the picked pill at once, not when the spy catches up. */
const JUMP_EVENT = 'stock-group-jump'

/** Narrow screens: one pill per group in a bar under the app header; scrolls
 *  sideways. Portaled INTO the header's sticky band (`#app-header-slot`) rather
 *  than being a second sticky layer below it: that was positioned from a
 *  measured header height, which left a seam and jumped during iOS momentum
 *  scrolling. */
function GroupNav({
  groups,
  top,
  onCustomize,
  lead,
}: {
  groups: GroupDef[]
  /** the app header's height (where a jump lands) */
  top: number
  onCustomize: () => void
  /** back + ticker, shown at the bar's start once the page title has scrolled away */
  lead?: React.ReactNode
}) {
  // The scroll-spy lives HERE (and in GroupToc), not in StockPage: a group
  // change used to re-render the whole page — every chart and panel — mid-
  // scroll, and on iOS that heavy frame made the page leap.
  const wide = useWide()
  const active = useToc(groups, top, !wide).active.group
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => setSlot(document.getElementById('app-header-slot')), [])
  const visible = usePageVisible() // a kept-but-hidden page must not show its header
  const row = useRef<HTMLDivElement>(null)
  // Keep the lit pill in view (scrolls the bar only, never the page) — but only
  // once the PAGE has stopped scrolling, only if the pill is actually off the
  // bar, and instantly. A smooth programmatic scroll of the bar while the page
  // is mid-scroll interrupts iOS Safari's momentum, and the page jerked each
  // time a slow scroll crossed a group boundary.
  useEffect(() => {
    let t = 0
    const settle = () => {
      window.clearTimeout(t)
      t = window.setTimeout(() => {
        const r = row.current
        const b = r?.querySelector<HTMLElement>('[aria-current]')
        if (!r || !b) return
        const left = b.offsetLeft - r.scrollLeft
        if (left >= 0 && left + b.offsetWidth <= r.clientWidth) return
        r.scrollLeft = b.offsetLeft - (r.clientWidth - b.offsetWidth) / 2
      }, 250)
    }
    settle()
    window.addEventListener('scroll', settle, { passive: true })
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('scroll', settle)
    }
  }, [active])
  if (!slot || !visible) return null
  return createPortal(
    <nav aria-label="Page sections" className="border-t border-hairline py-2 xl:hidden">
      {/* inline: index.css's unlayered `* { scrollbar-width: thin }` beats a utility class */}
      {/* the lead (back + ticker) stays put; only the section pills scroll */}
      <div className={`${SHELL} flex items-center gap-1.5`}>
      {lead && <span className="ui-fade flex shrink-0 items-center gap-1.5 border-r border-hairline pr-1.5">{lead}</span>}
      <div
        ref={row}
        className="relative flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-1"
        style={{
          scrollbarWidth: 'none',
          // pills slipping off either end fade out instead of being cut flat
          maskImage: 'linear-gradient(to right, transparent, #000 10px, #000 calc(100% - 14px), transparent)',
        }}
      >
        {groups.map((g) => {
          const on = g.id === active
          return (
            <button
              key={g.id}
              type="button"
              onClick={(e) => {
                window.dispatchEvent(new CustomEvent(JUMP_EVENT, { detail: g.id }))
                // centre the tapped pill in the bar right away
                const r = row.current
                const b = e.currentTarget
                if (r) r.scrollLeft = b.offsetLeft - (r.clientWidth - b.offsetWidth) / 2
                jump(`grp-${g.id}`)
              }}
              className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-medium transition ${
                on ? 'text-ink' : 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2'
              }`}
              style={on ? { borderColor: `${g.color}aa`, background: `${g.color}1c` } : undefined}
              aria-current={on ? 'true' : undefined}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: g.color }} />
              {g.short}
            </button>
          )
        })}
        <button
          type="button"
          onClick={onCustomize}
          className="flex shrink-0 items-center gap-1 rounded-full border border-dashed border-edge px-3 py-1 text-[12.5px] font-medium text-ink-muted hover:text-ink-2"
        >
          ⇅ Customize
        </button>
      </div>
      </div>
    </nav>,
    slot,
  )
}

/** Wide screens: a slim sticky "On This Page" rail on the right. Every group
 *  (short name) in a fixed list, then the panels of the group being read in a
 *  section under it — so the rail stays narrow and short, and the group list
 *  never moves while scrolling (opening the active group in place shifted every
 *  group below it at each group boundary). */
function GroupToc({
  groups,
  top,
  onCustomize,
}: {
  groups: GroupDef[]
  top: number
  onCustomize: () => void
}) {
  const wide = useWide()
  const { active, items } = useToc(groups, top, wide)
  const cur = groups.find((g) => g.id === active.group) ?? groups[0]
  const subs = items[cur.id] ?? []
  return (
    <nav
      aria-label="On this page"
      className="sticky max-h-[calc(100vh-var(--toc-top,0px))] overflow-y-auto py-4 [scrollbar-width:thin]"
      style={{ top, ['--toc-top' as string]: `${top}px` }}
    >
      <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">On This Page</p>
      <ol className="space-y-0.5">
        {groups.map((g) => {
          const on = g.id === active.group
          return (
            <li key={g.id}>
              <button
                type="button"
                onClick={() => jump(`grp-${g.id}`)}
                aria-current={on ? 'true' : undefined}
                title={g.title}
                className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[12px] font-semibold transition ${
                  on ? 'text-ink' : 'text-ink-muted hover:bg-surface hover:text-ink-2'
                }`}
                style={on ? { background: `${g.color}17` } : undefined}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full transition"
                  style={{ background: g.color, boxShadow: on ? `0 0 0 3px ${g.color}33` : undefined }}
                />
                <span className="min-w-0 truncate">{g.short}</span>
              </button>
            </li>
          )
        })}
      </ol>
      {subs.length > 0 && (
        <div key={cur.id} className="ui-fade mt-3 border-t border-hairline pt-3">
          <p className="mb-1.5 truncate px-2 text-[10px] font-semibold uppercase tracking-wider" style={{ color: cur.color }}>
            In {cur.short}
          </p>
          <ol className="ml-2 border-l border-hairline">
            {subs.map((it) => {
              const lit = active.item === it.id
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    onClick={() => jump(it.id)}
                    title={it.label}
                    className={`-ml-px block w-full truncate border-l-2 py-[3px] pl-2 pr-1 text-left text-[11px] transition ${
                      lit ? 'font-medium text-ink' : 'border-transparent text-ink-muted hover:text-ink-2'
                    }`}
                    style={lit ? { borderColor: cur.color } : undefined}
                  >
                    {it.label}
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      )}
      <button
        type="button"
        onClick={onCustomize}
        className="mt-3 flex w-full cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-edge px-2 py-1 text-[11.5px] font-medium text-ink-muted hover:text-ink-2"
        title="Reorder or hide this page's groups and panels"
      >
        ⇅ Customize
      </button>
    </nav>
  )
}



export function StockPage({
  code,
  account,
  embedded = false,
}: {
  code: string
  account: Account
  // true when rendered inside the Quick-view peek panel: the "← Dashboard"
  // breadcrumb makes no sense there (the panel has its own close control).
  embedded?: boolean
}) {
  // Land at the top of the page when opening a stock (or switching tickers) from
  // anywhere — e.g. a Valuation Map tile. The page div re-mounts per ticker (its
  // key includes the code), so this runs right after the new page commits, which
  // is more reliable than resetting scroll while the previous page is still up.
  // Skipped when embedded in the Quick-view drawer (that panel scrolls itself).
  // (Coming straight BACK to this stock doesn't re-mount it: App keeps it alive
  // for one hop and restores the scroll itself — see keptStockPage.)
  useLayoutEffect(() => {
    if (!embedded) window.scrollTo(0, 0)
  }, [code, embedded])
  // the Dashboard's Recently Viewed (lib/recentStocks)
  useEffect(() => {
    if (!embedded) recordStockView(code)
  }, [code, embedded])

  const [tf, setTf] = useState<Timeframe>('DAY')
  const [rangeLabel, setRangeLabel] = useState<string>('YTD')
  // Quarterly by default: it is where the consensus / beat-miss overlay lives.
  const [finBasis, setFinBasis] = useState<'year' | 'quarter'>('quarter')
  // Extended hours (pre/after-market bars) — stock page only, intraday only,
  // off by default. Display-only: never fed to detectors/backtests.
  const [extHours, setExtHours] = useState(false)
  const intraday = tf === '15m' || tf === '30m' || tf === '60m'
  const useExt = extHours && intraday && !embedded
  // A phone gets the same lite chart the Quick-view drawer gets: same reason
  // (no room for the MA / indicator / drawing rows), so the same treatment.
  const compact = useIsCompact()
  const liteChart = embedded || compact
  const { alertsFor } = useTickerTags()
  const presets = useMemo(rangesByTf, [])
  const tfPresets = presets[tf]
  const days = useMemo(() => {
    const p = tfPresets.find(([l]) => l === rangeLabel) ?? tfPresets[tfPresets.length - 1]
    return p[1]
  }, [tfPresets, rangeLabel])
  // The visible window starts `days` ago; the long moving averages (EMA/SMA 150 &
  // 200) need ~200 bars of history BEFORE that to carry a value at the left edge
  // rather than starting blank partway across the chart. So we fetch a warm-up
  // buffer before the window and tell the chart (via visibleFrom) to compute the
  // MAs over the full series, then trim the warm-up bars from the view.
  const visibleFrom = useMemo(() => {
    const d = new Date()
    d.setUTCDate(d.getUTCDate() - days)
    return d.toISOString().slice(0, 10)
  }, [days])
  const fetchDays = useMemo(() => {
    // Calendar days per bar (matches the backtest chart): weekly serves daily bars
    // resampled to weeks; intraday packs many bars per trading day.
    const calPerBar =
      tf === 'WEEK' ? 7 : tf === 'DAY' ? 1.4 : tf === '60m' ? 0.22 : tf === '30m' ? 0.11 : 0.06
    // Daily/weekly warm up ~1000 bars so a 200-EMA (SMA-seeded, ~5× its period to
    // converge) reads right at the left edge — matches the backtest chart + backend.
    // Intraday is display-only (never feeds detectors) and EMA200 isn't load-bearing
    // there, so it warms up far less: half the bars to fetch, parse and recompute on
    // every timeframe switch, which is what kept small timeframes feeling heavy.
    const warmBars = tf === 'DAY' || tf === 'WEEK' ? 1000 : 400
    const warmup = Math.ceil(warmBars * calPerBar)
    // Never fetch fewer days than the visible window itself; cap the padded fetch
    // at the backend's 4000-day ceiling so a long range doesn't 422.
    return Math.max(days, Math.min(MAX_FETCH_DAYS, days + warmup))
  }, [days, tf])
  const changeTf = (t: Timeframe) => {
    setTf(t)
    setRangeLabel(DEFAULT_RANGE[t])
  }
  const orders = usePolling(() => getOrders(account, code), 30_000, [account, code])
  const ledger = usePolling(() => getLedger(account), 60_000, [account])
  const positions = usePolling(() => getPositions(account), 15_000, [account])
  // the OTHER account's position here, so an empty view can point at it (a
  // stock opened from the paper side still shows that you hold it for real)
  const otherAccount: Account = account === 'paper' ? 'real' : 'paper'
  const otherPositions = usePolling(() => getPositions(otherAccount).catch(() => []), 60_000, [otherAccount])
  // Cached per (code, days, tf, ext) so flipping between intraday timeframes you've
  // already opened is instant — no blank, no refetch (usePolling blanks + refetches
  // on every switch, which is what made small timeframes stutter). Intraday polls
  // every ~5 min (bars form through the session); daily every 10 min.
  const candles = useCandleCache(code, fetchDays, tf, useExt, intraday ? 300_000 : 600_000)
  const info = usePolling(() => getStockInfo(code), 300_000, [code])
  // Fundamentals change quarterly — poll rarely; the backend caches them for hours.
  // Statements change once a quarter: show the last copy at once (memory, then
  // browser storage) and re-ask the server - which answers from SQLite - at
  // most every 30 min. The server decides when moomoo is asked again.
  const financials = useCachedResource(`fin|${code}|${finBasis}`, () => getFinancials(code, finBasis), 1_800_000, {
    persist: true,
  })
  const earnings = usePolling(() => getEarnings(code), 1_800_000, [code])
  // Earnings Track Record: what's saved in SQLite only (no moomoo call). The
  // user presses Check to pull fresh reports; the backfill runs server-side,
  // so re-ask every 15 s until it is done.
  const earnTrack = usePolling(() => getEarningsTrack(code, false), 1_800_000, [code])
  const checkEarnTrack = () =>
    getEarningsTrack(code, true)
      .then(() => earnTrack.refresh())
      .catch(() => {})
  useEffect(() => {
    if (!earnTrack.data?.filling) return
    const t = window.setTimeout(() => void earnTrack.refresh(), 15_000)
    return () => window.clearTimeout(t)
  }, [earnTrack.data, earnTrack.refresh])
  // ValueSource fair value for the price-chart line — refreshed weekly on import,
  // so poll rarely; null when this ticker isn't in the covered S&P 500 set.
  const valuation = usePolling(() => getValuation(code), 60_000, [code]) // SQLite; picks up a ValueSource capture
  /* An ETF or index has no company behind it: no income statement, earnings
   * date, analyst targets, moat or fair value. Those panels were rendering as
   * a wall of dashes and "no data", so for a fund they go, and the Scorecard
   * slot shows the ETF Snapshot instead (returns vs SPY, beta, volatility). */
  const summary = useSignalSummary(code, earnings.data?.next_date ?? null)
  // In the Quick-view drawer the beacon opens the card in place, under the header.
  const [sumOpen, setSumOpen] = useState(false)
  const kind = info.data?.quote.kind ?? 'stock'
  const isFund = kind === 'etf' || kind === 'index'
  // moomoo data panels (Morningstar, short interest, money flow, ratings,
  // valuation history, business): the saved copy at once, then any section
  // older than its max age reloads itself. Not in the Quick-view drawer or for
  // funds, which don't show these panels.
  const extras = useStockExtras(code, !embedded && !!info.data && !isFund)
  const lastPx = info.data?.quote.last_price ?? null
  // Banks and insurers: lines 1 and 2 SD either side of the fair value. 1 SD
  // is how widely the stock's P/B has swung (moomoo's Valuation History,
  // saved by its Check) as a share of its average P/B.
  const fairSd = useMemo<FairSd | null>(() => {
    if (!/bank|insur/i.test(info.data?.industry ?? '')) return null
    const v = extras.data?.valuation?.data
    const pb = v?.by?.PB ?? (v?.metric === 'PB' ? v : null)
    if (!pb || pb.average == null || pb.high_band == null || !(pb.average > 0)) return null
    const sd = pb.low_band != null ? (pb.high_band - pb.low_band) / 2 : pb.high_band - pb.average
    if (!(sd > 0)) return null
    return { pct: sd / pb.average, avgPb: pb.average, sdPb: sd, asOf: pb.as_of }
  }, [info.data?.industry, extras.data?.valuation?.data])
  const [titleRef, titlePast] = useScrolledPast<HTMLDivElement>()
  const back = previousPage()
  const { fmt, cur } = usePnlFmt()

  const [orderTick, setOrderTick] = useState(0)
  // Any order change anywhere (the app-wide watcher, a ticket) refreshes this page's book.
  useEffect(() => {
    const bump = () => setOrderTick((n) => n + 1)
    window.addEventListener(ORDERS_CHANGED, bump)
    return () => window.removeEventListener(ORDERS_CHANGED, bump)
  }, [])
  const working = usePolling(() => getOpenOrders(code), 30_000, [code, orderTick])
  const orderLines = useMemo(
    () =>
      (working.data ?? [])
        .filter((o) => o.price != null && o.order_type !== 'MARKET')
        .map((o) => ({ id: o.order_id, side: o.trd_side, qty: o.qty ?? 0, price: o.price as number })),
    [working.data],
  )
  /* A starting stop for the order ticket: 1.5×ATR(14) under the last close,
   * from the daily bars already loaded for the chart (daily view only — an
   * intraday ATR would be a much tighter, different stop). */
  const atrStop = useMemo(() => {
    const bars = (candles.data ?? []).filter((c) => c.high != null && c.low != null && c.close != null)
    if (tf !== 'DAY' || bars.length < 15) return null
    const recent = bars.slice(-15)
    let sum = 0
    for (let i = 1; i < recent.length; i++) {
      const h = recent[i].high as number
      const l = recent[i].low as number
      const pc = recent[i - 1].close as number
      sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc))
    }
    const last = recent[recent.length - 1].close as number
    return last - 1.5 * (sum / (recent.length - 1))
  }, [candles.data, tf])
  const stats = ledger.data?.by_symbol.find((s) => s.code === code) ?? null
  const pos = positions.data?.find((p) => p.code === code) ?? null
  // your own records first, then moomoo's quote — a stock you never traded
  // (GS) had no name at all
  const name =
    stats?.name ?? pos?.name ?? orders.data?.find((o) => o.stock_name)?.stock_name ?? info.data?.quote.name ?? null

  const fills = useMemo<FillMarker[]>(() => {
    return (orders.data ?? [])
      .filter((o) => (o.dealt_qty ?? 0) > 0 && o.dealt_avg_price != null)
      .map((o) => ({
        // the full New York time: a daily chart reads the date, an intraday one
        // puts the mark on the bar it filled in
        date: o.updated_time ?? o.create_time ?? '',
        price: o.dealt_avg_price as number,
        qty: o.dealt_qty ?? undefined,
        side: (o.trd_side.startsWith('BUY') ? 'BUY' : 'SELL') as FillMarker['side'],
      }))
      .filter((f) => f.date)
  }, [orders.data])

  const ledgerLoading = ledger.data === null && !ledger.error
  // Layout preferences (Customize): group order, panel order, hidden, folded.
  const { layout, ops: layoutOps, isDefault: layoutIsDefault } = useStockLayout()
  const [customizing, setCustomizing] = useState(false)
  // What this stock shows at all: a fund has no fundamentals / valuation /
  // short-flow panels, and the Quick-view drawer skips the moomoo panels.
  const available = useMemo(() => {
    const out = new Set<string>()
    for (const g of DEFAULT_GROUP_ORDER) {
      if (isFund && (g === 'fundamentals' || g === 'valuation')) continue
      out.add(g)
      for (const p of STOCK_PANELS[g]) {
        if (isFund && p.id === 'short_flow') continue
        if (embedded && ['short_flow', 'analysts_business', 'morningstar'].includes(p.id)) continue
        out.add(p.id)
      }
    }
    return out
  }, [isFund, embedded])
  // The groups on the page, in your order: available, not hidden, and not
  // emptied by hiding every panel inside.
  const groups = useMemo(
    () =>
      layout.order
        .filter((g) => available.has(g) && !layout.hidden.includes(g))
        .filter((g) => layout.panels[g].some((p) => available.has(p) && !layout.hidden.includes(p)))
        .map((g) => G[g]),
    [layout, available],
  )
  const navTop = useHeaderHeight()
  // the scroll-spy needs at least one group (everything may be hidden)
  const tocGroups = useMemo(() => (groups.length ? groups : [G.overview]), [groups])
  const posLoading = positions.data === null && !positions.error

  // Every panel, keyed by its layout id (lib/stockLayout.ts STOCK_PANELS);
  // the groups below render them in the order you chose in Customize.
  // The Ask box moves into the Profile card when the Company Scorecard beside
  // it leaves spare room there (it answers under Insight & News, where the
  // page scrolls after a question). Falls back to the Ask panel otherwise.
  const ask = useAsk(code)
  const askGroup = (Object.keys(layout.panels) as StockGroupId[]).find((g) => layout.panels[g].includes('ask'))
  const askInProfile = !embedded && !isFund && available.has('ask') && !layout.hidden.includes('ask') && !!askGroup && !layout.hidden.includes(askGroup)
  const [askShown, setAskShown] = useState(false)
  const goToAnswer = () => {
    // unfold the answers' group first if it was folded
    if (askGroup && layout.collapsed.includes(askGroup)) layoutOps.toggleCollapsed(askGroup)
    window.setTimeout(() => jump('stock-ask'), 60)
  }
  const panelNodes: Record<string, React.ReactNode> = {
    profile: (
      <>
        {/* Overview and the Company Scorecard sit side by side (stack on narrow
            screens). Both columns are flex sections whose cards fill the column
            (h-full) in an items-stretch grid, so the two cards' heights ALWAYS
            match — whichever panel has more content sets the height and the
            other fills to it. */}
        <div className="grid items-stretch gap-4 @5xl/stock:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <section className="flex flex-col space-y-3">
            <div className="flex min-h-[1.75rem] items-center justify-between gap-2">
              <SubTitle>Profile</SubTitle>
              {!embedded && !isFund && <RefreshAllBar x={extras} />}
            </div>
            <div className="flex-1">
              <StockProfile
                info={info.data}
                loading={info.data === null && !info.error}
                code={code}
                footer={askInProfile ? <AskBox ask={ask} symbol={displayCode(code)} flat onAsked={goToAnswer} /> : undefined}
                onFooterShown={setAskShown}
              />
            </div>
            {info.error && <ErrorNote tone="muted" onRetry={info.refresh}>Profile unavailable: {info.error}</ErrorNote>}
          </section>
          <section className="flex flex-col space-y-3">
            {/* the card carries its own title; an invisible twin of the Profile
                title keeps the two cards' tops aligned */}
            <span aria-hidden className="invisible flex min-h-[1.75rem] select-none items-center">
              <SubTitle toc={isFund ? 'Fund Snapshot' : 'Company Scorecard'}>Scorecard</SubTitle>
            </span>
            <div className="flex-1">
              {isFund ? (
                <FundSnapshot code={code} kind={kind === 'index' ? 'index' : 'etf'} />
              ) : (
                <StockScorecard
                  code={code}
                  info={info.data}
                  earnings={earnings.data}
                  valuation={valuation.data ?? null}
                  morningstar={extras.data?.morningstar?.data ?? null}
                  loading={(info.data === null && !info.error) || (earnings.data === null && !earnings.error)}
                />
              )}
            </div>
          </section>
        </div>
      </>
    ),
    themes:
      !isFund && (info.data?.themes?.length ?? 0) > 0 ? (
        <ThemesPanel
          code={code}
          companyName={info.data!.quote.name}
          themes={info.data!.themes}
          baskets={info.data!.baskets}
        />
      ) : null,
    price_chart: (
      <div data-page-chart={embedded ? undefined : code} style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}>
        <Section title="Price Chart">
          <StockPriceChart
            orderLines={orderLines}
            candles={candles.data}
            // No buy/sell fill markers in the lite drawer chart — the fill legend
            // is hidden there too; the full page shows them.
            fills={embedded ? [] : fills}
            loading={candles.data === null && !candles.error}
            title={displayCode(code)}
            timeframe={tf}
            visibleFrom={visibleFrom}
            zoomable
            // Daily/weekly: fit the whole range on open. Intraday packs hundreds
            // of bars (thousands with extended hours) into the same window —
            // fitting them all makes Recharts lag, drops the hover tooltip and
            // stalls zoom, so intraday opens on a windowed slice of the most
            // recent bars (still scroll-to-zoom / drag-to-pan out to the rest).
            fitInitial={!intraday}
            // Lite (line/candle + timeframe/range only) in the Quick-view drawer
            // AND on a phone: neither has width for the MA/indicator/drawing
            // rows. Saved drawings still render, read-only.
            simple={liteChart}
            // Shade the pre-market / after-hours bars when Extended Hours is on.
            markExtendedHours={useExt}
            // ValueSource fair value → a violet reference line (legend toggle).
            fairValue={embedded || isFund ? null : valuation.data?.oracle_value ?? null}
            msFairValue={embedded || isFund ? null : extras.data?.morningstar?.data.fair_value ?? null}
            fairSd={embedded || isFund ? null : fairSd}
            // your average cost (the account this page shows) — a line to read price against
            costBasis={pos && pos.qty && pos.cost_price ? { price: pos.cost_price, qty: pos.qty, last: lastPx } : null}
            // Your moomoo price alerts on this ticker, behind an "Alerts" toggle
            // (the legend chip, or the header button on the lite chart). From the
            // app-wide alert list, so no extra call.
            alerts={alertsFor(code)}
            alertCode={code}
            // Quick Trade with nothing drawn: the last price and the 1.5×ATR stop
            tradeDefault={embedded ? null : { code, side: 'BUY', source: 'stock', lastPrice: info.data?.quote.last_price ?? null, suggestedStop: atrStop, context: atrStop != null ? 'the last price, 1.5×ATR stop' : undefined }}
            // Drawing tools, saved against this ticker across timeframes.
            drawingsCode={embedded ? undefined : code}
            // Tall enough to work on a chart; shorter on a phone so the panels
            // below stay discoverable.
            heightClass={compact ? 'h-[20rem]' : 'h-[34rem]'}
            // ⤢ opens the chart full screen, fitted to any window / phone rotation
            maximizable={!embedded}
            // timeframe / range + Fit all under the chart; the header keeps Trades, Line / Candles and ⤢
            actionsBelow={!embedded}
            actions={
              <TimeframeRange
                tf={tf}
                onTf={changeTf}
                presets={tfPresets}
                rangeLabel={rangeLabel}
                onRange={setRangeLabel}
                options={embedded ? TF_OPTIONS_DRAWER : TF_OPTIONS}
                // Extended-hours toggle: stock page only, intraday only.
                extra={!embedded && intraday ? <ExtHoursToggle on={extHours} onToggle={setExtHours} /> : undefined}
              />
            }
          />
          {candles.error && <ErrorNote onRetry={candles.refresh}>Chart: {candles.error}</ErrorNote>}
        </Section>
      </div>
    ),
    indicator_read: (
      <>
        {/* What the indicators say about the chart: six daily-bar checks voting
            bullish / bearish. A description, not a trade signal — measured, the
            vote alone doesn't predict returns. */}
        <Section title="Indicator Read">
          <TechnicalSignals code={code} />
        </Section>
      </>
    ),
    backtest_winrate: (
      <>
        <Section
          title="Backtest Win Rate"
          action={
            <GoLink href={`#/backtest/${encodeURIComponent(code)}`} title={`Open the Backtest page with ${displayCode(code)} filled in`}>
              Backtest {displayCode(code)}
            </GoLink>
          }
        >
          <BacktestWinRate code={code} />
        </Section>
      </>
    ),
    short_flow: (
      <>
        {!embedded && !isFund && <ShortFlowPanel x={extras} />}
      </>
    ),
    key_metrics: (
      <>
        {info.data?.quote && (
          <Section title="Key Metrics">
            <KeyMetricsPanel q={info.data.quote} code={code} />
          </Section>
        )}
      </>
    ),
    fin_earnings: (
      <>
        {/* Financials and Earnings & Analysts sit side by side on wide screens,
            stacking on narrow ones; the cards stretch to equal height. */}
        <div className="grid items-stretch gap-4 @4xl/stock:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full">
          <section className="flex flex-col space-y-3">
            <SubTitle>Financials</SubTitle>
            <div className="flex-1">
              <FinancialsChart
                data={dropBadPeriods(financials.data)}
                loading={financials.data === null && !financials.error}
                basis={finBasis}
                onBasis={setFinBasis}
                track={earnTrack.data}
              />
            </div>
            {financials.error && <ErrorNote tone="muted" onRetry={financials.retry}>Financials unavailable: {financials.error}</ErrorNote>}
          </section>
          <section className="flex flex-col space-y-3">
            <SubTitle>Earnings &amp; Analysts</SubTitle>
            <div className="flex-1">
              <EarningsCard
                data={earnings.data}
                loading={earnings.data === null && !earnings.error}
                lastPrice={info.data?.quote.last_price ?? null}
                currency={financials.data?.currency}
              />
            </div>
            {earnings.error && <ErrorNote tone="muted" onRetry={earnings.refresh}>Earnings unavailable: {earnings.error}</ErrorNote>}
          </section>
        </div>
      </>
    ),
    earnings_track: (
      <>
        <EarningsTrackSection
          code={code}
          data={earnTrack.data}
          loading={earnTrack.data === null && !earnTrack.error}
          nextDate={earnings.data?.next_date ?? null}
          onCheck={checkEarnTrack}
        />
      </>
    ),
    analysts_business: (
      <>
        {!embedded && (
          <div className="grid items-stretch gap-4 @4xl/stock:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full">
            <AnalystRatingsPanel x={extras} lastPrice={lastPx} />
            <BusinessPanel x={extras} />
          </div>
        )}
      </>
    ),
    morningstar: (
      <>
        {!embedded && (
          // An opened analyst note takes the whole row, so Valuation History drops
          // below at its own height instead of stretching its chart to match, and
          // the note drops its 68ch reading cap to use the row it was given.
          <div className="grid items-stretch gap-4 @4xl/stock:grid-cols-2 [&>*:has([data-expanded])]:col-span-full read-open-wide">
            <div className="col-span-full">
              <MorningstarPanel x={extras} lastPrice={lastPx} />
            </div>
            {/* ten years, up to six measures: the full row */}
            <div className="col-span-full">
              <ValuationHistoryPanel x={extras} code={code} />
            </div>
          </div>
        )}
      </>
    ),
    oracle_details: (
      <>
        <Section title="ValueSource Details">
          <OracleDetails code={code} lastPrice={lastPx} />
        </Section>
      </>
    ),
    qmi: (
      <>
        <Section title="QMI 7-Step Check">
          <QmiPanel code={code} />
        </Section>
      </>
    ),
    ask: (
      <>
        <div id="stock-ask" style={{ scrollMarginTop: 'var(--stock-nav-offset, 7rem)' }}>
          <Section title={`Ask About ${displayCode(code)}`}>
            <AskPanel symbol={displayCode(code)} ask={ask} boxElsewhere={askInProfile && askShown} />
          </Section>
        </div>
      </>
    ),
    sources_news: (
      <>
        {/* What the followed channels said and market news side by side — the
            two "what's being said about this stock" feeds. Stack on narrow. */}
        <div className="grid grid-cols-1 items-start gap-4 @4xl/stock:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full">
          <StockSourceInsight code={code} />
          <StockNews code={code} />
        </div>
      </>
    ),
    activity: (
      <>
        <Section title={`Your Activity in ${displayCode(code)}`}>
          {/* your own money: blurred while Real is locked (lib/privacy.tsx) */}
          <div data-private>
          {(() => {
            // this account has nothing here but the other one does: say so
            // (the sidebar switch picks the account; this jumps there)
            const otherPos = otherPositions.data?.find((p) => p.code === code && p.qty) ?? null
            if (pos || !otherPos) return null
            return (
              <GoLink href={stockHref(code, otherAccount)} size="md" className="mb-3">
                You hold {otherPos.qty} {displayCode(code)} in your {otherAccount === 'real' ? 'Real' : 'Paper'} account · View
              </GoLink>
            )
          })()}
          {/* two panels: what you hold (wider, first) and your closed-trade
              record - stacked on narrow (owner, 2026-11-17) */}
          <div className="grid grid-cols-1 gap-2 @2xl/stock:gap-3 @4xl/stock:grid-cols-[3fr_2fr]">
            {pos ? (
              <OpenPositionTile pos={pos} cur={cur} fmt={fmt} account={account} price={lastPx} />
            ) : (
              <StatTile label="Open Position" loading={posLoading} value="None" tone="neutral" hint="No shares held" />
            )}
            <TradeRecordTile stats={stats ?? null} cur={cur} fmt={fmt} loading={ledgerLoading} />
          </div>
          {pos && pos.qty > 0 && (
            <div className="mt-3">
              <PositionReviewSlot code={code} account={account} pos={pos} nextEarnings={earnings.data?.next_date ?? null} />
            </div>
          )}
          <div className="mt-3">
            <StockTradeReview code={code} account={account} />
          </div>
          <div className="mt-3">
            <OpenOrders code={code} refreshKey={orderTick} />
          </div>
          <div className="mt-3">
            <ManagedExits code={code} />
          </div>
          <OrdersTable orders={orders.data} account={account} error={orders.error} code={code} />
          </div>
        </Section>
      </>
    ),
  }

  return (
    // @container/stock: the side-by-side rows below stack on their OWN width, not
    // the viewport's — so in the narrow Quick-view drawer (a slim panel inside a
    // wide window) they drop to a vertical stack instead of squeezing.
    <div className="@container/stock space-y-6">
      {/* Phones: [← TSLA Tesla ↻] / [Signal Watching] / [Buy | Sell] - the
          name takes the rest of row 1 so the pills start a clean row 2, and the
          trade buttons fill row 3 as two equal halves. */}
      <div ref={titleRef} className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        {!embedded && <BackButton />}
        <h2 className="text-xl font-semibold">{displayCode(code)}</h2>
        {/* max-w-full + truncate: a long company name ("Taiwan Semiconductor
            Manufacturing Company Limited") wrapped to three lines on a phone
            and pushed the badges down; cap and ellipsize it instead. */}
        {name && <span className="min-w-0 max-w-full flex-1 truncate text-sm text-ink-muted sm:flex-none">{name}</span>}
        {!embedded && <PageRefreshButton x={extras} checks={!isFund} />}
        {!embedded && code.startsWith('US.') && <ComparePeersButton code={code} />}
        {/* phones: Signal + Watching always start their own row */}
        <span aria-hidden className="h-0 basis-full sm:hidden" />
        <SignalBeacon
          code={code}
          res={summary}
          inline={embedded}
          inlineOpen={sumOpen}
          onToggleInline={() => setSumOpen((o) => !o)}
        />
        {!embedded && <StockActivityBell code={code} />}
        {!embedded && <WatchlistButton code={code} />}
        {!embedded && (
          <TradeButtons
            code={code}
            lastPrice={info.data?.quote.last_price ?? null}
            heldQty={account === 'paper' ? (pos?.qty ?? 0) : 0}
            suggestedStop={atrStop}
            onPlaced={() => setOrderTick((n) => n + 1)}
          />
        )}
      </div>

      {/* The Signal Summary lives behind the blinking beacon in the header (a
          panel on the full page); the drawer opens it in place, here. */}
      {embedded && sumOpen && <SignalSummaryCard code={code} res={summary} />}

      {/* Scrolled past the chart: a bottom-right button glides back to it. */}
      {!embedded && <ChartJump code={code} />}

      {/* The page reads as seven colour-coded groups, each with its own header.
          Full page: a contents rail on the right (wide screens) or a sticky
          pill bar (narrower); the drawer has neither. */}
      {!embedded && (
        <GroupNav
          groups={tocGroups}
          top={navTop}
          onCustomize={() => setCustomizing(true)}
          // Once the title row has scrolled away: just enough to know where you
          // are (back + ticker + price) and the 🔔. The verdict, refresh and
          // the rest live in the title row — the bar is for moving around.
          lead={
            titlePast ? (
              <>
                <BackPill onClick={back.go} label={displayCode(code)} />
                {lastPx != null && <span className="text-[12.5px] font-semibold tabular-nums text-ink-2">{lastPx.toFixed(2)}</span>}
                <StockActivityBell code={code} compact />
              </>
            ) : undefined
          }
        />
      )}
      {/* wide screens have no pill bar (the rail replaces it): the back + ticker
          strip rides in the header on its own once the title row scrolls away */}
      <HeaderStrip show={!embedded && titlePast} className="hidden xl:block">
        <BackPill onClick={back.go} label={back.label} />
        <span className="text-[13px] font-semibold text-ink">{displayCode(code)}</span>
        {name && <span className="min-w-0 truncate text-[12.5px] text-ink-muted">{name}</span>}
        {lastPx != null && <span className="text-[13px] font-semibold tabular-nums text-ink-2">{lastPx.toFixed(2)}</span>}
        <SignalBeacon code={code} res={summary} compact />
        <StockActivityBell code={code} compact />
        <SavedStamp match={(p) => (p.startsWith('/stock_info') || p.startsWith('/candles') || p.startsWith('/signal_summary')) && p.includes(encodeURIComponent(code))} />
        <span className="ml-auto flex items-center gap-2">
          <PageRefreshButton x={extras} checks={!isFund} />
          <TopButton className="" />
        </span>
      </HeaderStrip>

      <div className={embedded ? '' : 'xl:grid xl:grid-cols-[minmax(0,1fr)_9.5rem] xl:gap-4'}>
      {/* its own @container/stock, so the panels size to this column, not the rail */}
      <div className="@container/stock min-w-0 space-y-6">
      {customizing && !embedded && (
        <StockCustomize
          layout={layout}
          ops={layoutOps}
          groups={G}
          available={available}
          isDefault={layoutIsDefault}
          onClose={() => setCustomizing(false)}
        />
      )}
      {groups.map((g, gi) => (
        <Group
          key={g.id}
          g={g}
          collapsed={layout.collapsed.includes(g.id)}
          onToggle={() => layoutOps.toggleCollapsed(g.id)}
          onCustomize={embedded || gi > 0 ? undefined : () => setCustomizing(true)}
        >
          {layout.panels[g.id]
            .filter((pid) => available.has(pid) && !layout.hidden.includes(pid))
            .map((pid) => (
              <Fragment key={pid}>{panelNodes[pid]}</Fragment>
            ))}
        </Group>
      ))}
      {groups.length === 0 && (
        <p className="rounded-xl border border-dashed border-edge px-4 py-8 text-center text-sm text-ink-muted">
          Every group is hidden.{' '}
          <button type="button" onClick={() => setCustomizing(true)} className="cursor-pointer font-semibold text-ink-2 underline">
            Customize
          </button>{' '}
          to bring some back.
        </p>
      )}
      </div>
      {!embedded && (
        <aside className="hidden xl:block">
          <GroupToc groups={tocGroups} top={navTop} onCustomize={() => setCustomizing(true)} />
        </aside>
      )}
      </div>
    </div>
  )
}

/** Buy / Sell on the paper account from the stock page header (roadmap T1).
 *  Sell defaults to closing what's held; Buy prefills a 1.5×ATR stop so it can
 *  size by risk. Paper only, whatever account the page is showing. */
function TradeButtons({ code, lastPrice, heldQty, suggestedStop, onPlaced }: {
  code: string
  lastPrice: number | null
  heldQty: number
  suggestedStop: number | null
  onPlaced: () => void
}) {
  const canWrite = useCanWrite()
  const [side, setSide] = useState<'BUY' | 'SELL' | null>(null)
  // Solid and full-size on purpose: these are the page's primary actions, and
  // as outlined pills they read as tags beside the Watchlist chip.
  const btn =
    'min-w-[84px] flex-1 cursor-pointer rounded-lg px-4 py-1.5 text-sm font-bold shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none'
  return (
    <span className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
      <button
        type="button"
        disabled={!canWrite}
        onClick={() => setSide('BUY')}
        title={canWrite ? 'Buy on the paper account' : CANNOT_WRITE_HINT}
        className={`${btn} bg-up text-black`}
      >
        ▲ Buy
      </button>
      <button
        type="button"
        disabled={!canWrite}
        onClick={() => setSide('SELL')}
        title={canWrite ? (heldQty > 0 ? `Sell / close your ${heldQty} paper shares` : 'Sell on the paper account') : CANNOT_WRITE_HINT}
        className={`${btn} bg-down text-white`}
      >
        ▼ {heldQty > 0 ? 'Sell / Close' : 'Sell'}
      </button>
      {side && (
        <OrderTicket
          code={code}
          open={side !== null}
          onClose={() => setSide(null)}
          side={side}
          heldQty={heldQty}
          lastPrice={lastPrice}
          suggestedStop={suggestedStop}
          onPlaced={onPlaced}
          source="stock"
        />
      )}
    </span>
  )
}
