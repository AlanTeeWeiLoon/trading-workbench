import { useEffect, useState } from 'react'
import { getEarningsTrack, getSignalSummaries, getSourceCalls, getTechSignals } from '../../api/client'
import type { EarningsTrack, SignalSummary, SourceCall, TechSignal } from '../../types'

/** Phase 2's reads, all cache-only (no moomoo history quota): the chart
 *  signals, one Signal Summary verdict per ticker, each one's SAVED earnings
 *  record, and what the Insight sources said about it. Each part lands on its
 *  own, so a slow one doesn't hold the others back. */
export function useCompareExtras(codes: string[]) {
  const [tech, setTech] = useState<Record<string, TechSignal> | null>(null)
  const [summary, setSummary] = useState<Record<string, SignalSummary> | null>(null)
  const [earnings, setEarnings] = useState<Record<string, EarningsTrack | null> | null>(null)
  const [calls, setCalls] = useState<Record<string, SourceCall[]> | null>(null)
  const key = codes.join(',')

  useEffect(() => {
    let alive = true
    setTech(null)
    setSummary(null)
    setEarnings(null)
    setCalls(null)
    const by = <T extends { code: string }>(rows: T[]) => Object.fromEntries(rows.map((r) => [r.code, r]))
    getTechSignals(codes)
      .then((r) => alive && setTech(by(r)))
      .catch(() => alive && setTech({}))
    getSignalSummaries(codes)
      .then((r) => alive && setSummary(by(r)))
      .catch(() => alive && setSummary({}))
    Promise.all(codes.map((c) => getEarningsTrack(c, false).catch(() => null))).then(
      (r) => alive && setEarnings(Object.fromEntries(codes.map((c, i) => [c, r[i]]))),
    )
    Promise.all(codes.map((c) => getSourceCalls({ code: c }).catch(() => [] as SourceCall[]))).then(
      (r) => alive && setCalls(Object.fromEntries(codes.map((c, i) => [c, r[i]]))),
    )
    return () => {
      alive = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  return { tech, summary, earnings, calls }
}
