export const money = (v: number | null | undefined) =>
  v == null
    ? '—'
    : v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 'YYYY-MM-DD HH:MM:SS.ffffff' -> 'YYYY-MM-DD HH:MM:SS' (seconds precision). */
export const fmtDateTime = (s: string | null | undefined) => (s ? s.slice(0, 19) : '—')

/** Drop the redundant "US." market prefix; keep it for non-US codes (SG., HK., …). */
export const displayCode = (code: string) =>
  code.startsWith('US.') ? code.slice(3) : code

/** Shape of a real ticker: optional market prefix, then a 1-6 char symbol with
 *  an optional share-class suffix (NVDA, BRK.B, US.AAPL, HK.00700). Anything
 *  longer is a sentence, not a ticker. */
export const TICKER_RE = /^(?:(?:US|HK|SH|SZ|SG|JP)\.)?[A-Z0-9]{1,6}(?:[.-][A-Z])?$/
export const looksLikeTicker = (raw: string) => TICKER_RE.test(raw.trim().toUpperCase())
/** The inverse: bare symbol -> full moomoo code ("NVDA" -> "US.NVDA");
 *  codes that already carry a market prefix pass through unchanged. */
export const withMarket = (code: string) => (code.includes('.') ? code : `US.${code}`)

// moomoo has no quote or chart for the US indexes here (US.SPX and US..SPX both
// come back empty), so an index ticker in a summary opens the ETF that tracks it.
const INDEX_ETF: Record<string, { etf: string; name: string }> = {
  SPX: { etf: 'SPY', name: 'S&P 500' },
  INX: { etf: 'SPY', name: 'S&P 500' },
  GSPC: { etf: 'SPY', name: 'S&P 500' },
  SP500: { etf: 'SPY', name: 'S&P 500' },
  NDX: { etf: 'QQQ', name: 'Nasdaq 100' },
  IXIC: { etf: 'QQQ', name: 'Nasdaq Composite' },
  COMP: { etf: 'QQQ', name: 'Nasdaq Composite' },
  DJI: { etf: 'DIA', name: 'Dow Jones' },
  DJIA: { etf: 'DIA', name: 'Dow Jones' },
  INDU: { etf: 'DIA', name: 'Dow Jones' },
  RUT: { etf: 'IWM', name: 'Russell 2000' },
}
const bareIndex = (code: string) => code.replace(/^US\.\.?/i, '').replace(/^\./, '').toUpperCase()
/** The index an index ticker names (SPX, US.SPX, US..SPX), with its ETF; else null. */
export const indexInfo = (code: string) => INDEX_ETF[bareIndex(code)] ?? null
/** A stock code with an index swapped for the ETF that tracks it (US.SPX -> US.SPY). */
export const tradableCode = (code: string) => {
  const ix = indexInfo(code)
  return ix ? `US.${ix.etf}` : code
}

/** Title-cased account name for section headings ("Paper" / "Real (read-only)"). */
export const accountLabel = (account: string) =>
  account === 'real' ? 'Real (read-only)' : 'Paper'
