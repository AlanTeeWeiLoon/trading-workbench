import { CotWidget } from './components/dashboard/CotWidget'
import { QUOTE_POLL } from './lib/marketClock'
import { ApplyAppearance } from './lib/appearance'
import { TermDrawer } from './components/learn/TermDrawer'
import { DuplicateAlertNotice } from './components/alerts/DuplicateAlertNotice'
import { ChartPopupHost } from './components/charts/ChartPopupHost'
import { TitleTooltips } from './components/system/TitleTooltips'
import { NumberSteppers } from './components/system/NumberSteppers'
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useHeaderHidden } from './lib/appHeader'
import {
  getCandles,
  getHealth,
  getLedger,
  getPositions,
  getQuotes,
  getWatchlists,
} from './api/client'
import { HeatList, IndexCard, MarketPulse } from './components/dashboard/MarketOverview'
import { MacroWidget, MoversWidget } from './components/dashboard/MarketExtras'
import { DashboardGrid, QuickLaunch } from './components/dashboard/DashboardGrid'
import type { WidgetId } from './lib/dashboardLayout'
import { PortfolioHero } from './components/dashboard/PortfolioHero'
import { AlertsNudge, MentorFollowNudge, SetupsPanel, TodayInsight, TopNews, UpcomingEarnings } from './components/dashboard/TodayPanels'
import { AlertsRadar, ContinueLearning, GlanceStrip, HoldingsSnapshot, RecentlyViewed, TodaysPlan, ValuePicks, YourMovers } from './components/dashboard/HomeWidgets'
import { AccountProvider, useAccountSwitchReload, isAccountView } from './lib/account'
import { RealPrivacy } from './lib/privacy'
import { NoteComposer } from './components/notes/NoteComposer'
import { SelectionCapture } from './components/notes/SelectionCapture'
import { Header } from './components/layout/Header'
import { ValuationSummaryTile } from './components/valuation/ValuationSummaryTile'
import { ThemeMomentumWidget } from './components/themes/ThemeWidgets'
import { Sidebar } from './components/layout/Sidebar'
import { MobileTabBar } from './components/layout/MobileTabBar'
import { PageErrorBoundary } from './components/system/PageErrorBoundary'

// Route-level pages are heavy (charts, backtest, editors), so they're
// code-split: each becomes its own chunk fetched on first navigation to it,
// keeping the initial bundle to just the shell + dashboard. Rendered under
// <Suspense> below.
const AccountPage = lazy(() => import('./components/pages/AccountPage').then((m) => ({ default: m.AccountPage })))
const AlertsPage = lazy(() => import('./components/pages/AlertsPage').then((m) => ({ default: m.AlertsPage })))
const BacktestPage = lazy(() => import('./components/pages/BacktestPage').then((m) => ({ default: m.BacktestPage })))
const EarningsPage = lazy(() => import('./components/pages/EarningsPage').then((m) => ({ default: m.EarningsPage })))
const InsightPage = lazy(() => import('./components/pages/InsightPage').then((m) => ({ default: m.InsightPage })))
const SourceAccuracyPage = lazy(() => import('./components/pages/SourceAccuracyPage').then((m) => ({ default: m.SourceAccuracyPage })))
const ChartScanPage = lazy(() => import('./components/pages/ChartScanPage').then((m) => ({ default: m.ChartScanPage })))
const PreferencesPage = lazy(() => import('./components/pages/PreferencesPage').then((m) => ({ default: m.PreferencesPage })))
const LearnPage = lazy(() => import('./components/pages/LearnPage').then((m) => ({ default: m.LearnPage })))
const MailDigestPage = lazy(() => import('./components/pages/MailDigestPage').then((m) => ({ default: m.MailDigestPage })))
const MorePage = lazy(() => import('./components/pages/MorePage').then((m) => ({ default: m.MorePage })))
const NewsPage = lazy(() => import('./components/pages/NewsPage').then((m) => ({ default: m.NewsPage })))
const NotesPage = lazy(() => import('./components/pages/NotesPage').then((m) => ({ default: m.NotesPage })))
const RankingsPage = lazy(() => import('./components/pages/RankingsPage').then((m) => ({ default: m.RankingsPage })))
const ScreenerPage = lazy(() => import('./components/pages/ScreenerPage').then((m) => ({ default: m.ScreenerPage })))
const SignalsPage = lazy(() => import('./components/pages/SignalsPage').then((m) => ({ default: m.SignalsPage })))
const StrategiesPage = lazy(() => import('./components/pages/StrategiesPage').then((m) => ({ default: m.StrategiesPage })))
// Fair Value + QMI Scanner, one Valuation page with a tab each
const ValuationHubPage = lazy(() => import('./components/pages/ValuationHubPage').then((m) => ({ default: m.ValuationHubPage })))
const WatchlistPage = lazy(() => import('./components/pages/WatchlistPage').then((m) => ({ default: m.WatchlistPage })))
const ComparePage = lazy(() => import('./components/pages/ComparePage').then((m) => ({ default: m.ComparePage })))
const ToolsPage = lazy(() => import('./components/pages/ToolsPage').then((m) => ({ default: m.ToolsPage })))
const ThemesPage = lazy(() => import('./components/pages/ThemesPage').then((m) => ({ default: m.ThemesPage })))
const StockPage = lazy(() => import('./components/pages/StockPage').then((m) => ({ default: m.StockPage })))
import { StockPeekDrawer } from './components/layout/StockPeekDrawer'
import { GlobalOrderTicket } from './components/orders/GlobalOrderTicket'
import { OrdersDock } from './components/orders/OrdersDock'
import { FloatStack } from './components/layout/FloatStack'
import { OpenOrders } from './components/orders/OpenOrders'
import { ManagedExits } from './components/orders/ManagedExits'
import { OrderWatcher } from './components/orders/OrderWatcher'
import { EarningsReviewWatcher } from './components/earnings/EarningsReviewWatcher'
import { PatternBreakoutWatcher } from './components/screener/PatternBreakoutWatcher'
import { WhatsNew } from './components/dashboard/WhatsNew'
import { ActivityWatcher } from './components/dashboard/ActivityWatcher'
import { startProgressSync } from './lib/lessonProgress'
import { CleanupPrompt } from './components/system/CleanupPrompt'
import { OfflineBanner } from './components/system/OfflineBanner'
import { DemoBanner } from './components/system/DemoBanner'
import { WatchlistDrawer } from './components/trading/WatchlistPanel'
import { AiAssistant } from './components/layout/AiAssistant'
import { keptStockPage, navSeq, pageTitle, previousPage, stockPopScroll, takeStockReturnScroll, useHashRoute, type Route } from './hooks/useHashRoute'
import { BackLink, usePageHasBack } from './components/ui/BackLink'
import { restoreScroll } from './hooks/useScrollMemory'
import { PageVisibleContext } from './lib/pageVisible'
import { usePolling } from './hooks/usePolling'
import { TickerTagsProvider } from './hooks/useTickerTags'
import { ConfirmProvider } from './components/ui/ConfirmDialog'
import { CurrencyProvider } from './lib/currency'
import { SHELL } from './lib/layout'
import { useCanDock, useStockPeek } from './lib/stockPeek'
import { ToastHost } from './lib/toast'
import { useHints } from './lib/hints'
import type { Account, Health } from './types'

function Dashboard({ account }: { account: Account }) {
  const positions = usePolling(() => getPositions(account), 10_000, [account])
  const ledger = usePolling(() => getLedger(account), 60_000, [account])
  const watchlists = usePolling(getWatchlists, 60_000)
  // Index ETFs as market proxies (daily candles cached permanently server-side).
  const spy = usePolling(() => getCandles('US.SPY', 180), 600_000)
  const qqq = usePolling(() => getCandles('US.QQQ', 180), 600_000)
  const dia = usePolling(() => getCandles('US.DIA', 180), 600_000)
  // Live snapshots for the three index cards — intraday last price + day %, so
  // the cards match a live index widget instead of the settled daily close.
  const idxQuotes = usePolling(() => getQuotes(['US.SPY', 'US.QQQ', 'US.DIA']), QUOTE_POLL)
  const idxQ = useMemo(
    () => new Map((idxQuotes.data ?? []).map((q) => [q.code, q])),
    [idxQuotes.data],
  )

  const positionCodes = useMemo(
    () => (positions.data ?? []).map((p) => p.code),
    [positions.data],
  )
  const watchlistCodes = useMemo(() => {
    const codes = new Set<string>()
    for (const g of watchlists.data ?? []) for (const it of g.items) codes.add(it.code)
    return [...codes]
  }, [watchlists.data])
  // Every ticker the Setups panel judges; null until both lists have loaded,
  // so the batch runs once instead of once per list.
  const setupCodes = useMemo(
    () =>
      positions.data == null || watchlists.data == null
        ? null
        : [...new Set([...positionCodes, ...watchlistCodes])].slice(0, 300),
    [positions.data, watchlists.data, positionCodes, watchlistCodes],
  )
  // One snapshot call covers both tabs (deduped, capped so it stays cheap).
  const heatCodes = useMemo(
    () => [...new Set([...positionCodes, ...watchlistCodes])].slice(0, 120),
    [positionCodes, watchlistCodes],
  )
  const heatKey = heatCodes.join(',')
  const quotes = usePolling(
    () => (heatCodes.length ? getQuotes(heatCodes) : Promise.resolve([])),
    QUOTE_POLL,
    [heatKey],
  )

  // Each widget's content; the grid frames, orders, sizes and persists them
  // (components/dashboard/DashboardGrid.tsx + lib/dashboardLayout.ts).
  const render: Record<WidgetId, () => React.ReactNode> = {
    launch: () => <QuickLaunch />,
    portfolio: () => <PortfolioHero account={account} positions={positions.data} ledger={ledger.data} />,
    markets: () => (
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <IndexCard label="S&P 500" ticker="SPY" candles={spy.data} quote={idxQ.get('US.SPY')} loading={spy.data === null && !spy.error} />
          <IndexCard label="Nasdaq 100" ticker="QQQ" candles={qqq.data} quote={idxQ.get('US.QQQ')} loading={qqq.data === null && !qqq.error} />
          <IndexCard label="Dow Jones" ticker="DIA" candles={dia.data} quote={idxQ.get('US.DIA')} loading={dia.data === null && !dia.error} />
        </div>
        <MarketPulse account={account} />
      </div>
    ),
    fairvalue: () => <ValuationSummaryTile />,
    themes: () => <ThemeMomentumWidget />,
    macro: () => <MacroWidget />,
    cot: () => <CotWidget />,
    movers: () => <MoversWidget account={account} />,
    heatmap: () => (
      <HeatList
        quotes={quotes.data}
        account={account}
        loading={quotes.data === null && !quotes.error}
        positionCodes={positionCodes}
        watchlistCodes={watchlistCodes}
      />
    ),
    insights: () => <TodayInsight />,
    news: () => <TopNews />,
    earnings: () => <UpcomingEarnings account={account} />,
    setups: () => <SetupsPanel account={account} codes={setupCodes} />,
    working: () => (
      <div>
        <div className="peer space-y-3 empty:hidden">
          <OpenOrders />
          <ManagedExits compact />
        </div>
        <p className="hidden py-4 text-center text-[12.5px] text-ink-muted peer-empty:block">
          No working orders or app-managed exits right now.
        </p>
      </div>
    ),
    recent: () => <RecentlyViewed account={account} />,
    holdings: () => <HoldingsSnapshot positions={positions.data} account={account} />,
    mymovers: () => <YourMovers quotes={quotes.data} positionCodes={positionCodes} account={account} />,
    radar: () => <AlertsRadar account={account} />,
    valuepicks: () => <ValuePicks codes={heatCodes} account={account} />,
    whatsnew: () => <WhatsNew codes={heatCodes} account={account} />,
    learning: () => <ContinueLearning />,
    plan: () => <TodaysPlan />,
  }

  return (
    <div className="space-y-4">
      {/* reminders only (pushes Daily Review tasks); renders nothing */}
      <AlertsNudge />
      <MentorFollowNudge />
      <DashboardGrid
        render={render}
        glance={<GlanceStrip positions={positions.data} />}
      />
      <WatchlistDrawer
        groups={watchlists.data}
        account={account}
        error={watchlists.error}
        ledger={ledger.data}
        positions={positions.data}
      />
    </div>
  )
}

export default function App() {
  const route = useHashRoute()
  // 30 s is plenty for a status badge; every poll also pings OpenD via the
  // backend's cached global_state, so there is no need to hammer it.
  const health = usePolling(getHealth, 30_000)
  // the account the whole app shows: one switch (sidebar foot / More page)
  return (
    <AccountProvider route={route} realAvailable={health.data?.real_acc_id != null} healthLoaded={!!health.data}>
      <AppBody route={route} health={health} />
      <RealPrivacy />
    </AccountProvider>
  )
}

/** Every page gets a "← Back to …" (the real previous page in this tab, or the
 *  Dashboard when you landed here directly) unless it shows its own. The
 *  Dashboard is home: it never shows one. */
function PageBack({ home }: { home: boolean }) {
  const own = usePageHasBack()
  if (own || home) return null
  const back = previousPage()
  return (
    <div className="mb-3">
      <BackLink register={false} onClick={back.go} label={back.label} />
    </div>
  )
}

function AppBody({ route, health }: { route: Route; health: ReturnType<typeof usePolling<Health>> }) {
  const hintsOn = useHints()
  // Back on the stock page you just left (kept alive, see keptStockPage):
  // put you where you were. The router scrolls a forward nav to the top, once
  // now and once next frame, so this answers both.
  const returnTo = route.view === 'stock' ? takeStockReturnScroll(route.code) : null
  useLayoutEffect(() => {
    if (returnTo == null) return
    window.scrollTo(0, returnTo)
    const raf = requestAnimationFrame(() => window.scrollTo(0, returnTo))
    return () => cancelAnimationFrame(raf)
    // navSeq, not route: route is a fresh object every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnTo, navSeq])
  // Back (any number of steps) to a stock page that wasn't kept alive: it
  // remounts, so keep re-applying where you were while its panels load in.
  const popTo = route.view === 'stock' && returnTo == null ? stockPopScroll(route.code) : null
  useEffect(() => {
    if (popTo == null) return
    return restoreScroll(popTo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popTo, navSeq])
  // Learn reading progress: offline-first on this device, synced to the server
  useEffect(() => startProgressSync(), [])
  // Browser-tab title follows the page: "NVDA · Trading Workbench", "Alerts · …"
  const tabTitle = pageTitle(route)
  useEffect(() => {
    document.title = `${tabTitle} · Trading Workbench`
  }, [tabTitle])
  // an account page shows a notice and reloads in the new account (lib/account)
  const { pageAccount: account, notice: accountNotice } = useAccountSwitchReload(route.view)

  let page: React.ReactNode
  switch (route.view) {
    case 'stock':
      page = <StockPage code={route.code} account={route.account} />
      break
    case 'account':
      page = (
        <AccountPage account={account} initialTab={route.accountTab} focusId={route.focusId} />
      )
      break
    case 'alerts':
      page = <AlertsPage account={account} focusCode={route.alertsCode} />
      break
    case 'watchlist':
      page = (
        <WatchlistPage
          account={account}
          initialView={route.watchView === 'chart-signals' ? 'signals' : route.watchView === 'health' || route.watchView === 'ideas' ? route.watchView : undefined}
        />
      )
      break
    case 'screener':
      page = <ScreenerPage key={route.themeCode ?? ''} account={account} strategyId={route.strategyId} themeCode={route.themeCode} patternCode={route.patternCode} />
      break
    case 'earnings':
      page = <EarningsPage account={account} />
      break
    case 'themes':
      page = <ThemesPage account={account} themeCode={route.themeCode} />
      break
    case 'valuation':
      page = <ValuationHubPage account={account} tab="fair" focusId={route.focusId} />
      break
    case 'qmi':
      page = <ValuationHubPage account={account} tab="qmi" />
      break
    case 'strategies':
      page = <StrategiesPage account={account} />
      break
    case 'backtest':
      page = <BacktestPage account={account} focusCode={route.backtestCode} />
      break
    case 'chart-scan':
      page = <ChartScanPage account={account} />
      break
    case 'signals':
      page = <SignalsPage account={account} focusCode={route.signalsCode} focusSetup={route.signalsSetup} />
      break
    case 'insight':
      page = (
        <InsightPage
          account={account}
          initialTab={route.insightTab}
          focusVideo={route.insightVideo}
        />
      )
      break
    case 'accuracy':
      page = <SourceAccuracyPage account={account} focusSource={route.source} />
      break
    case 'learn':
      page = (
        <LearnPage
          account={account}
          lessonId={route.lessonId}
          section={route.section}
          family={route.family}
          patternKey={route.patternKey}
          indicatorKey={route.indicatorKey}
          termKey={route.termKey}
        />
      )
      break
    case 'mail':
      page = <MailDigestPage account={account} />
      break
    case 'news':
      page = <NewsPage account={account} focusId={route.newsFocus} />
      break
    case 'notes':
      page = <NotesPage account={account} />
      break
    case 'more':
      page = <MorePage route={route} health={health.data} error={health.error} />
      break
    case 'tools':
      page = <ToolsPage account={account} tool={route.tool} />
      break
    case 'rankings':
      page = <RankingsPage account={account} board={route.rankBoard} />
      break
    case 'compare':
      page = <ComparePage account={account} codes={route.compareCodes} />
      break
    case 'preferences':
      page = <PreferencesPage account={account} />
      break
    default:
      page = (
        <Dashboard account={account} />
      )
  }

  const pageKey = route.view + ('code' in route ? `:${route.code}` : '') + (isAccountView(route.view) ? `:${account}` : '')
  const keptPage = keptStockPage()
  const kept = keptPage ? { ...keptPage, key: `stock:${keptPage.code}` } : null
  const returning = returnTo != null
  return (
    <CurrencyProvider rate={health.data?.usd_sgd_rate ?? 1.3}>
      <TickerTagsProvider>
        <ConfirmProvider>
        <AppShell>
          <ApplyAppearance />
          <TitleTooltips />
          <NumberSteppers />
          <ChartPopupHost />
          <DuplicateAlertNotice />
          {accountNotice}
          {/* One sticky band for the banner + header.
              pt-safe: installed to the Home Screen the app runs standalone with
              `apple-mobile-web-app-status-bar-style: black-translucent`, so the
              web view extends UNDER the iOS clock/battery and the title and
              hamburger were hidden behind them. In Safari the browser chrome
              covered it up, which is why only the installed app showed it.
              The inset lives here rather than on each child because both were
              `sticky top-0` and would otherwise each need it — and double it
              whenever the banner was visible. */}
          <AppHeaderBand
            row={
              <>
                <OfflineBanner />
                <DemoBanner demo={health.data?.demo} />
                <Header health={health.data} error={health.error} account={account} />
              </>
            }
          >
            {/* a page's own sticky bar (the stock page's section pills) portals
                in here, so it scrolls as one block with the header — a second
                sticky layer under it left a seam and jittered on iOS */}
            <div id="app-header-slot" />
            {/* floating strips (a detail page's Back bar) hang just BELOW the
                band: absolutely placed, so showing / hiding one never changes
                the header's height — in-flow, it shoved the page 40px each time.
                Click-through: a hidden strip still fills this box, and it ate
                clicks on whatever sat under it (the stock page's Back button) */}
            <div id="app-header-overlay" className="pointer-events-none absolute inset-x-0 top-full" />
          </AppHeaderBand>
          <div className={`${SHELL} flex gap-6 py-6`}>
            <Sidebar route={route} health={health.data} error={health.error} />
            {/* overflow-x-clip: a page never scrolls sideways — any panel wider
                than the content column is clipped, not turned into a horizontal
                scrollbar. `clip` (not `hidden`) leaves vertical scroll and
                sticky headers untouched. The `key` re-mounts on navigation so
                `page-enter` replays the fade-in for each page. */}
            {/* The stock page you just left stays mounted, hidden, while you're on
                the next page (one hop — useHashRoute's keptStockPage). Same key as
                the stock page itself, so coming back re-shows the very same
                instance: no reload, nothing jumps, scroll restored below. */}
            {kept && kept.key !== pageKey && (
              <div key={kept.key} hidden className="min-w-0 flex-1 overflow-x-clip">
                <PageVisibleContext.Provider value={false}>
                  <PageErrorBoundary>
                    <Suspense fallback={null}>
                      <StockPage code={kept.code} account={kept.account} />
                    </Suspense>
                  </PageErrorBoundary>
                </PageVisibleContext.Provider>
              </div>
            )}
            <div
              key={pageKey}
              className={`${returning ? '' : 'page-enter '}min-w-0 flex-1 overflow-x-clip`}
            >
              {/* Inside the keyed div, so navigating away resets it for free.
                  Without it, a route chunk that won't load offline throws out
                  of Suspense uncaught and React 19 unmounts the whole app —
                  a black screen with nothing to act on. */}
              <PageVisibleContext.Provider value={true}>
                <PageBack home={route.view === 'home'} />
                <PageErrorBoundary>
                  <Suspense fallback={<div className="py-16 text-center text-sm text-ink-muted">Loading…</div>}>
                    {page}
                  </Suspense>
                </PageErrorBoundary>
              </PageVisibleContext.Provider>
            </div>
          </div>
          {/* Phone primary nav; hidden on desktop (the sidebar rail owns it). */}
          <MobileTabBar route={route} />
          {/* Bottom room for the fixed FloatStack (Lens + Orders, ~122px tall
              from the viewport bottom), so a page's last row — a pager's Next
              button — can always scroll clear of the floating buttons. */}
          <footer className={`${SHELL} pb-[calc(env(safe-area-inset-bottom)+8rem)] text-xs text-ink-muted lg:pb-32`}>
            {hintsOn &&
              'Orders are hardlocked to the paper (SIMULATE) account. The real account, when attached, is read-only: the trade-unlock call live orders require does not exist in this codebase, so OpenD rejects them at the gateway.'}
          </footer>
          <ToastHost />
          <CleanupPrompt />
          <StockPeekDrawer />
          <TermDrawer />
          <GlobalOrderTicket />
          <AiAssistant currentCode={route.view === 'stock' ? route.code : null} account={account} />
          <OrderWatcher />
          <EarningsReviewWatcher account={account} />
          <PatternBreakoutWatcher account={account} />
          <ActivityWatcher account={account} />
          <FloatStack />
          <OrdersDock />
          {/* Capture anything from anywhere: the selection button appears on
              any highlighted text, the composer is the one place notes are
              written or edited. */}
          <SelectionCapture />
          <NoteComposer />
        </AppShell>
        </ConfirmProvider>
      </TickerTagsProvider>
    </CurrencyProvider>
  )
}

/** The sticky band: the title row (offline banner + header) over a page's own
 *  bar (#app-header-slot). On a phone the title row slides up out of view while
 *  you scroll down and returns on the way up; the page's bar stays pinned. */
function AppHeaderBand({ row, children }: { row: React.ReactNode; children: React.ReactNode }) {
  const hidden = useHeaderHidden()
  const ref = useRef<HTMLDivElement>(null)
  const [rowH, setRowH] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setRowH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    // Phones: a solid band (no frosted 95% + blur). Slid up by a transform, iOS
    // drew the frosting as a shaded strip over the section bar.
    <div
      data-app-header
      className="sticky top-0 z-30 bg-page pt-[env(safe-area-inset-top)] transition-transform lg:bg-page/95 lg:backdrop-blur duration-200 ease-out motion-reduce:transition-none"
      style={{
        transform: hidden ? `translateY(-${rowH}px)` : undefined,
        // tucked: a soft edge so the page doesn't look sliced off under the bar
        boxShadow: hidden ? '0 10px 18px -14px rgba(0,0,0,0.9)' : undefined,
      }}
    >
      <div
        ref={ref}
        data-app-header-row
        inert={hidden}
        // invisible (not just transparent) once tucked: iOS kept painting the
        // faded row as a grey veil over the bar's top edge
        className={`transition-[opacity,visibility] duration-200 ${hidden ? 'invisible opacity-0' : 'visible'}`}
      >
        {row}
      </div>
      {children}
    </div>
  )
}

/** The page shell. When the stock Quick-view panel is docked, the whole shell
 *  (header, body and footer alike) is padded by exactly its width, so the page
 *  reflows *beside* the panel instead of being covered by it. */
function AppShell({ children }: { children: React.ReactNode }) {
  const { target } = useStockPeek()
  const canDock = useCanDock()
  const docked = target != null && canDock

  return (
    // Width comes from the --peek-w CSS variable, not a prop, so dragging the
    // panel repaints without re-rendering the app (see lib/stockPeek.ts).
    // pb-16 below `lg`: clears the fixed MobileTabBar so the last content row
    // (and the footer) isn't hidden behind it.
    <div
      className="peek-shell min-h-screen pb-16 transition-[padding] duration-200 lg:pb-0"
      style={{ paddingRight: docked ? 'var(--peek-w)' : undefined }}
    >
      {children}
    </div>
  )
}
