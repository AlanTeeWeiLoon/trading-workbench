import { OpenOrders } from '../orders/OpenOrders'
import { CompareListButton } from '../compare/CompareButton'
import { PageIcon } from '../ui/PageIcon'
import { SavedStamp } from '../ui/SavedStamp'
import { TradeReview } from '../account/TradeReview'
import { TradeLessons } from '../account/TradeLessons'
import { FundingPanel } from '../account/FundingPanel'
import { ThemeExposureCard } from '../themes/ThemeWidgets'
import { ManagedExits } from '../orders/ManagedExits'
import { PositionAnalyzer } from '../account/PositionAnalyzer'
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { SHELL } from '../../lib/layout'
import { useLocalState } from '../../hooks/usePersistentState'
import { ACCOUNT_TAB_KEY, type AccountTab } from '../account/accountTabs'
import { PositionsTable } from '../trading/PositionsTable'
import { OrdersTable } from '../trading/OrdersTable'
import { LedgerAnalytics } from '../trading/LedgerAnalytics'
import {
  getAccountSummary,
  getCandles,
  getIndustries,
  getLedger,
  getOrders,
  getPnlCurve,
  getPositions,
  getTrades,
} from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { ErrorNote } from '../ui/ErrorNote'
import type { Account } from '../../types'
import { AllocationCharts } from '../account/AccountOverview'
import { AccountSnapshot } from '../account/AccountSnapshot'
import { DepositAllocation } from '../account/DepositAllocation'
import { MonthlyPnl, PnlBenchmarkOverlay } from '../charts/Charts'
import { Hint } from '../ui/Hint'
import { focusAnchor } from '../../lib/focusAnchor'

// S&P 500 proxy ETF — daily candles cached permanently server-side.
const BENCHMARK_CODE = 'US.SPY'

const parseTime = (s: string | null) =>
  s ? new Date(s.replace(' ', 'T')).getTime() : null

const TABS: { key: AccountTab; label: string; icon: string }[] = [
  { key: 'overview', label: 'Overview', icon: '◔' },
  { key: 'positions', label: 'Positions', icon: '▤' },
  { key: 'analyzer', label: 'Analyzer', icon: '◎' },
  { key: 'orders', label: 'Order History', icon: '☰' },
  { key: 'performance', label: 'Performance', icon: '↗' },
  { key: 'lessons', label: 'Trade Lessons', icon: '✎' },
]

export function AccountPage({
  account,
  initialTab,
  focusId,
}: {
  account: Account
  /** '#/account/{tab}[/{anchor}]' — a Daily Review task's target */
  initialTab?: AccountTab
  focusId?: string
}) {
  // The tab YOU last picked is remembered. A link to a tab (a Daily Review or
  // Analyzer push: '#/account/analyzer/...') opens it WITHOUT replacing that
  // memory, else every Analyzer link made the sidebar's Account open there.
  const [savedTab, setSavedTab] = useLocalState<AccountTab>(ACCOUNT_TAB_KEY, 'overview')
  const [linkTab, setLinkTab] = useState<AccountTab | undefined>(initialTab)
  useEffect(() => {
    setLinkTab(initialTab)
    // the Analyzer lands on its own card once its data is in
    if (focusId && initialTab !== 'analyzer' && initialTab !== 'lessons') return focusAnchor(focusId)
  }, [initialTab, focusId])
  const tab = linkTab ?? savedTab
  const setTab = useCallback(
    (t: AccountTab) => {
      setLinkTab(undefined)
      setSavedTab(t)
    },
    [setSavedTab],
  )
  // the Dashboard can ask for a tab (Holdings → "All positions")
  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<AccountTab>).detail)
    window.addEventListener('account-tab', on)
    return () => window.removeEventListener('account-tab', on)
  }, [setTab])
  // Desktop: the tab bar sticks just under the app's sticky header (its height
  // differs with the update banner, so measure it). Phone: it's portaled INTO
  // the header's band (#app-header-slot) like the stock page's section pills —
  // a second sticky layer positioned from a measured height jumps during iOS
  // momentum scrolling.
  const q = '(min-width: 768px)'
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => setSlot(document.getElementById('app-header-slot')), [])
  const [headerH, setHeaderH] = useState(64)
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('[data-app-header]')
    if (!el) return
    const ro = new ResizeObserver(() => setHeaderH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const orders = usePolling(() => (tab === 'orders' ? getOrders(account) : Promise.resolve(null)), 30_000, [account, tab])
  const trades = usePolling(() => getTrades(account), 60_000, [account])
  const ledger = usePolling(() => getLedger(account), 60_000, [account])
  const positions = usePolling(() => getPositions(account), 30_000, [account])
  const summary = usePolling(() => getAccountSummary(account), 30_000, [account])
  const curve = usePolling(() => getPnlCurve(account), 300_000, [account])
  const posCodes = useMemo(
    () => (positions.data ?? []).map((p) => p.code),
    [positions.data],
  )
  const industries = usePolling(
    () => (posCodes.length ? getIndustries(posCodes) : Promise.resolve({})),
    600_000,
    [posCodes.join(',')],
  )
  // 2000 days so the benchmark always reaches back past the account's start
  const benchmark = usePolling(() => getCandles(BENCHMARK_CODE, 2000), 600_000)

  const loading = trades.data === null && !trades.error
  const s = ledger.data?.summary
  const unrealized = positions.data
    ? positions.data.reduce((sum, p) => sum + (p.pl_val ?? 0), 0)
    : null
  // Today's P&L across open positions — only if the broker reports it.
  const todayPl = useMemo(() => {
    const list = positions.data
    if (!list) return null
    const vals = list.filter((p) => p.today_pl_val != null)
    return vals.length ? vals.reduce((s, p) => s + (p.today_pl_val ?? 0), 0) : null
  }, [positions.data])
  const total = s && unrealized != null ? s.realized_pnl + unrealized : null

  const derived = useMemo(() => {
    const list = trades.data ?? []
    if (list.length === 0) return null
    const best = list.reduce((a, b) => (b.pnl > a.pnl ? b : a))
    const worst = list.reduce((a, b) => (b.pnl < a.pnl ? b : a))
    const holds = list
      .map((t) => {
        const a = parseTime(t.entry_time)
        const b = parseTime(t.exit_time)
        return a != null && b != null ? (b - a) / 86_400_000 : null
      })
      .filter((d): d is number => d != null && d >= 0)
    const avgHold = holds.length
      ? holds.reduce((x, y) => x + y, 0) / holds.length
      : null
    return { best, worst, avgHold }
  }, [trades.data])

  const tabBar = (
      <div role="tablist" aria-label="Account sections" className="flex gap-1 overflow-x-auto rounded-xl border border-hairline bg-surface p-1 shadow-[0_8px_18px_-14px_rgba(0,0,0,0.9)]" style={{ scrollbarWidth: 'none' }}>
      {TABS.map((t) => {
        const on = tab === t.key
        const n = t.key === 'positions' ? positions.data?.length : undefined
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => setTab(t.key)}
            className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition ${
              on ? 'bg-[#6366f1]/15 text-ink shadow-[inset_0_0_0_1px_rgba(99,102,241,0.45)]' : 'text-ink-2 hover:bg-page hover:text-ink'
            }`}
          >
            <span aria-hidden className={on ? 'text-[#a5a8f5]' : 'text-ink-muted'}>{t.icon}</span>
            {t.label}
            {n != null && n > 0 && <span className="rounded-full bg-edge px-1.5 text-[10.5px] tabular-nums text-ink-muted">{n}</span>}
          </button>
        )
      })}
    </div>
  )

  return (
    // every figure here is the account's own: blurred while Real is locked (lib/privacy.tsx)
    <div className="space-y-4" data-private>
      <SavedStamp match={(p) => p.startsWith('/positions') || p.startsWith('/account_summary') || p.startsWith('/pnl_curve')} />
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <PageIcon name="account" size="sm" />
        Account
      </h2>

      {/* Tabs: the account at a glance, then the three working tables that used
          to sit on the Dashboard (Positions, Order History, Performance). */}
      {wide ? (
        <div className="sticky z-20 -mx-1 bg-page/90 px-1 py-1.5 backdrop-blur" style={{ top: headerH }}>
          {tabBar}
        </div>
      ) : (
        slot && createPortal(<div className={`${SHELL} border-t border-hairline py-1.5`}>{tabBar}</div>, slot)
      )}

      {tab === 'positions' && (
        <div key="positions" className="ui-rise space-y-4">
          <div id="open-orders">
            <OpenOrders />
          </div>
          <ManagedExits />
          {/* the biggest holdings, side by side on the Compare page */}
          <div className="-mb-2 flex justify-end">
            <CompareListButton
              codes={[...(positions.data ?? [])].filter((p) => p.qty > 0).sort((a, b) => (b.market_val ?? 0) - (a.market_val ?? 0)).map((p) => p.code)}
              label="Compare Holdings"
              title="Your biggest holdings (up to 8) side by side on the Compare page"
            />
          </div>
          <PositionsTable positions={positions.data} account={account} error={positions.error} />
        </div>
      )}
      {tab === 'analyzer' && (
        <div key="analyzer" className="ui-rise">
          <PositionAnalyzer account={account} focusId={initialTab === 'analyzer' ? focusId : undefined} />
        </div>
      )}
      {tab === 'orders' && (
        <div key="orders" className="ui-rise">
          <OrdersTable orders={orders.data} account={account} error={orders.error} />
        </div>
      )}
      {tab === 'performance' && (
        <div key="performance" className="ui-rise space-y-4">
          <LedgerAnalytics ledger={ledger.data} account={account} error={ledger.error} />
          <div id="trade-review">
            <TradeReview account={account} />
          </div>
        </div>
      )}

      {tab === 'lessons' && (
        <div key="lessons" className="ui-rise">
          <TradeLessons account={account} focusId={initialTab === 'lessons' ? focusId : undefined} />
        </div>
      )}

      {tab === 'overview' && (
      <div key="overview" className="ui-rise @container/acct space-y-4">
      {/* Balances + P&L + Trades in one panel (they were three thin ones) */}
      <AccountSnapshot
        account={account}
        cash={summary.data?.cash ?? null}
        totalAssets={summary.data?.total_assets ?? null}
        marketVal={summary.data?.market_val ?? null}
        positions={positions.data}
        realized={s?.realized_pnl ?? null}
        closed={s?.closed_trades ?? null}
        winRate={s?.win_rate ?? null}
        unrealized={unrealized}
        todayPl={todayPl}
        total={total}
        best={derived?.best ?? null}
        worst={derived?.worst ?? null}
        avgHold={derived?.avgHold ?? null}
        loading={summary.data === null && !summary.error}
      />

      <AllocationCharts
        positions={positions.data}
        industries={industries.data}
        loading={positions.data === null && !positions.error}
      />

      <DepositAllocation account={account} positions={positions.data} cash={summary.data?.cash ?? null} totalAssets={summary.data?.total_assets ?? null} />

      <ThemeExposureCard account={account} />


      {trades.error && <ErrorNote onRetry={trades.refresh}>{trades.error}</ErrorNote>}
      {curve.error && <ErrorNote onRetry={curve.refresh}>P&L curve: {curve.error}</ErrorNote>}
      {benchmark.error && <ErrorNote onRetry={benchmark.refresh}>Benchmark: {benchmark.error}</ErrorNote>}

      {/* Side by side on a wide screen, stacked below xl. */}
      <div className="grid gap-4 xl:grid-cols-2">
        <PnlBenchmarkOverlay
          curve={curve.data}
          candles={benchmark.data}
          loading={
            (curve.data === null && !curve.error) ||
            (benchmark.data === null && !benchmark.error)
          }
        />
        <MonthlyPnl trades={trades.data} curve={curve.data} loading={loading} />
      </div>

      {account === 'real' && <FundingPanel account={account} />}
      </div>
      )}

      <Hint>
        Built from FIFO-matched closed trades; real-account P&L is net of moomoo's
        per-order fees. Growth % = total P&L (realized + open lots at each day's close)
        ÷ BASE_CAPITAL set in backend\.env — set it to your actual net deposits (USD)
        for an exact yield. Dividends, margin interest and daily FX are not in the API,
        so small gaps vs the moomoo app remain; the tiles above use live broker data
        and are the authoritative current amounts. Click a legend chip to show/hide a
        line. The USD/SGD toggle converts P&L figures at USD_SGD_RATE.
      </Hint>
    </div>
  )
}
