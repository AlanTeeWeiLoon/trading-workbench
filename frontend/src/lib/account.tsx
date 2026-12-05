import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { stockHref, type Route } from '../hooks/useHashRoute'
import { useLocalState } from '../hooks/usePersistentState'
import type { Account } from '../types'
import { requestRefreshAll } from './refreshAll'

/**
 * Which account the whole app shows — chosen in ONE place, the Paper | Real
 * switch at the foot of the sidebar (the phone's More page), and remembered.
 * Every page reads it; a stock page's URL carries it too, so the two are kept
 * in step: opening a stock link for the other account flips the switch, and
 * flipping the switch on a stock page reopens that stock in the new account.
 */
const AccountContext = createContext<{
  account: Account
  setAccount: (a: Account) => void
  realAvailable: boolean
}>({ account: 'paper', setAccount: () => {}, realAvailable: false })

export function AccountProvider({
  route,
  realAvailable,
  healthLoaded,
  children,
}: {
  route: Route
  realAvailable: boolean
  healthLoaded: boolean
  children: React.ReactNode
}) {
  const [account, setAccount] = useLocalState<Account>('ui.account', 'paper')
  const stockAcc = route.view === 'stock' ? route.account : null
  const stockCode = route.view === 'stock' ? route.code : null
  // a stock link names its account: the switch follows it
  useEffect(() => {
    if (stockAcc) setAccount(stockAcc)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockCode, stockAcc])
  // an account link that names its account (a Daily Review task): switch to it
  const linkAcc = route.view === 'account' ? route.linkAccount ?? null : null
  useEffect(() => {
    if (linkAcc && (linkAcc === 'paper' || realAvailable)) setAccount(linkAcc)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkAcc, realAvailable])
  // the switch flipped while a stock is open: reopen it in that account
  const prev = useRef(account)
  useEffect(() => {
    if (prev.current !== account && stockCode && stockAcc && stockAcc !== account) {
      window.location.replace(stockHref(stockCode, account))
    }
    prev.current = account
  }, [account, stockCode, stockAcc])
  // the backend stopped reporting a live account: back to paper
  useEffect(() => {
    if (account === 'real' && healthLoaded && !realAvailable) setAccount('paper')
  }, [account, healthLoaded, realAvailable, setAccount])
  return <AccountContext.Provider value={{ account, setAccount, realAvailable }}>{children}</AccountContext.Provider>
}

export const useAccount = () => useContext(AccountContext)

/** The app-wide Paper | Real switch (sidebar foot, phone More page). */
export function AccountSwitch({ className = '' }: { className?: string }) {
  const { account, setAccount, realAvailable } = useAccount()
  const note =
    account === 'real'
      ? 'Showing your live account everywhere — read-only, the firewall blocks orders'
      : 'Showing your paper account everywhere — orders go to paper only'
  return (
    <div className={`inline-flex whitespace-nowrap rounded-full border border-edge bg-page/60 p-0.5 text-[11px] ${className}`} role="group" aria-label="Account" title={note}>
      <button
        type="button"
        onClick={() => setAccount('paper')}
        aria-pressed={account === 'paper'}
        className={`cursor-pointer rounded-full px-2.5 py-0.5 font-bold uppercase tracking-wide transition ${
          account === 'paper' ? 'bg-brand text-on-brand' : 'text-ink-muted hover:text-ink'
        }`}
      >
        Paper
      </button>
      <button
        type="button"
        onClick={() => setAccount('real')}
        disabled={!realAvailable}
        aria-pressed={account === 'real'}
        title={realAvailable ? 'Real · Read-Only — your live account, orders blocked' : 'No live account attached'}
        className={`cursor-pointer rounded-full px-2.5 py-0.5 font-bold uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-40 ${
          account === 'real' ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink'
        }`}
      >
        {/* the lock says read-only; the tooltip spells it out */}
        <span className="inline-flex items-center gap-1">
          Real
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          <span className="sr-only">(read-only)</span>
        </span>
      </button>
    </div>
  )
}

/** Pages that show the account itself (balances, positions, orders, the
 *  Analyzer, tools that read holdings). The stock page is handled above (its
 *  URL carries the account and is reopened). */
const ACCOUNT_VIEWS = new Set<Route['view']>(['home', 'account', 'tools'])
export const isAccountView = (view: Route['view']) => ACCOUNT_VIEWS.has(view)
const SWITCH_NOTICE_MS = 900

/**
 * Flipping Paper | Real on an account page: say so, then reload the page in
 * the new account. Some panels keep their own state (the Analyzer's reading,
 * a tool's picked holding) and only re-read on a fresh mount, so the page is
 * remounted (its key) after Refresh All clears the shared read cache.
 * Returns the account the page should be keyed on; on other pages it follows
 * the switch at once, no notice.
 */
export function useAccountSwitchReload(view: Route['view']): { pageAccount: Account; notice: React.ReactNode } {
  const { account } = useAccount()
  const [pageAccount, setPageAccount] = useState(account)
  const [switching, setSwitching] = useState<Account | null>(null)
  useEffect(() => {
    if (account === pageAccount) return
    if (!ACCOUNT_VIEWS.has(view)) {
      setPageAccount(account)
      return
    }
    setSwitching(account)
    const t = window.setTimeout(() => {
      requestRefreshAll()
      setPageAccount(account)
      setSwitching(null)
    }, SWITCH_NOTICE_MS)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account])
  const notice = switching ? (
    <div className="pointer-events-none fixed inset-0 z-[80] flex items-center justify-center bg-page/40 p-4 backdrop-blur-[2px]">
      <div role="status" aria-live="polite" className="ui-rise flex max-w-sm items-center gap-3 rounded-2xl border border-edge bg-surface px-5 py-4 shadow-2xl">
        <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-brand/30 border-t-brand" aria-hidden />
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold text-ink">Switching To {switching === 'real' ? 'Real' : 'Paper'} Account</span>
          <span className="block text-[12.5px] text-ink-muted">
            Refreshing this page to show your {switching === 'real' ? 'real (read-only)' : 'paper'} account.
          </span>
        </span>
      </div>
    </div>
  ) : null
  return { pageAccount: ACCOUNT_VIEWS.has(view) ? pageAccount : account, notice }
}
