import { createContext, useContext, useState } from 'react'

export type DisplayCurrency = 'USD' | 'SGD'

const CurrencyContext = createContext<{
  display: DisplayCurrency
  setDisplay: (d: DisplayCurrency) => void
  rate: number // USD -> SGD
}>({ display: 'USD', setDisplay: () => {}, rate: 1.3 })

const STORAGE_KEY = 'displayCurrency'

export function CurrencyProvider({
  rate,
  children,
}: {
  rate: number
  children: React.ReactNode
}) {
  const [display, setDisplayState] = useState<DisplayCurrency>(() =>
    localStorage.getItem(STORAGE_KEY) === 'SGD' ? 'SGD' : 'USD',
  )
  const setDisplay = (d: DisplayCurrency) => {
    localStorage.setItem(STORAGE_KEY, d)
    setDisplayState(d)
  }
  return (
    <CurrencyContext.Provider value={{ display, setDisplay, rate }}>
      {children}
    </CurrencyContext.Provider>
  )
}

export const useCurrency = () => useContext(CurrencyContext)

/** Formatter for P&L figures: converts USD-based P&L into the selected
 *  display currency. (US trades settle in USD; the lone SG position keeps
 *  its native currency in per-row tables.) */
export function usePnlFmt() {
  const { display, rate } = useCurrency()
  const fmt = (v: number | null | undefined) =>
    v == null
      ? '—'
      : (display === 'SGD' ? v * rate : v).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
  return { fmt, cur: display }
}
