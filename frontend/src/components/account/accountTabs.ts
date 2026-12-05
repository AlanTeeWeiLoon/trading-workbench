// The Account page's tabs. Remembered per viewer, and other pages can open a
// specific one (the Dashboard's Holdings widget → "All positions").
export type AccountTab = 'overview' | 'positions' | 'analyzer' | 'orders' | 'performance' | 'lessons'

// v2 (2026-11-07): Analyzer links used to overwrite the remembered tab, so
// the sidebar's Account kept opening the Analyzer; a fresh key resets that.
export const ACCOUNT_TAB_KEY = 'account.tab.v2'

export function openAccountTab(tab: AccountTab) {
  try {
    localStorage.setItem(ACCOUNT_TAB_KEY, JSON.stringify(tab))
  } catch {
    /* blocked storage — lands on the last tab instead */
  }
  window.dispatchEvent(new CustomEvent('account-tab', { detail: tab }))
  window.location.hash = '#/account'
}
