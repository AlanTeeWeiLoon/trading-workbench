// The Position Analyzer's verdict (Sell / Watch / Review / Add / Hold) as a
// small chip for other pages: the Dashboard's Holdings widget and a held
// stock's Open Position tile. Reads the saved reviews only (GET
// /positions/analysis never calls moomoo); a tap opens that holding in
// Account → Analyzer.
import { useMemo } from 'react'
import { getPositionAnalysis } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import type { Account, PaAction, PaReview } from '../../types'

export const ACTION: Record<PaAction, { label: string; color: string; tip: string }> = {
  SELL: { label: 'Sell', color: '#e5534b', tip: 'Speculative holding below a falling 200-day SMA: the exit rule fired' },
  WATCH: { label: 'Watch', color: '#e3a33b', tip: 'Speculative holding below a falling 50-day: the early warning' },
  REVIEW: { label: 'Review', color: '#a78bfa', tip: 'Long-term holding whose revenue and profit both shrank: check the reason to own it' },
  ADD: { label: 'Add', color: '#22c55e', tip: 'Long-term holding: a strategy with a proven backtest edge fired at or below fair value' },
  HOLD: { label: 'Hold', color: '#2ec5d3', tip: 'No rule says act: keep it' },
  NO_DATA: { label: 'No Data', color: '#8b95a5', tip: 'Not enough daily history to read it' },
}

/** code → the saved Analyzer read, for one account (refreshed every 5 min). */
export function usePositionReviews(account: Account): Map<string, PaReview> {
  const r = usePolling(() => getPositionAnalysis(account), 300_000, [account])
  return useMemo(() => new Map((r.data?.reviews ?? []).map((x) => [x.code, x])), [r.data])
}

export const analyzerHref = (account: Account, code: string) => `#/account/analyzer/${account}-${code}`

export function AnalyzerChip({ review, account, className = '' }: { review: PaReview | undefined; account: Account; className?: string }) {
  if (!review || review.action === 'NO_DATA') return null
  const a = ACTION[review.action]
  const kind = review.kind === 'long' ? 'Long-Term' : review.kind === 'spec' ? 'Speculative' : null
  const tip = [`Analyzer: ${a.label}`, review.headline || a.tip, kind ? `Holding Type: ${kind}` : null, 'Tap to open it in the Analyzer'].filter(Boolean).join('\n')
  // a span, not a link: it sits inside rows that are links themselves
  const go = (e: React.SyntheticEvent) => {
    e.preventDefault()
    e.stopPropagation()
    window.location.hash = analyzerHref(account, review.code)
  }
  return (
    <span
      role="link"
      tabIndex={0}
      onClick={go}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && go(e)}
      title={tip}
      className={`inline-flex shrink-0 cursor-pointer items-center rounded-full border px-1.5 py-px text-[10px] font-bold uppercase tracking-wide transition hover:brightness-125 ${className}`}
      style={{ color: a.color, borderColor: `${a.color}66`, background: `${a.color}1a` }}
    >
      {a.label}
    </span>
  )
}
