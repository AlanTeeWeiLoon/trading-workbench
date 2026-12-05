// The latest earnings Key Points for one stock, on its stock page (Earnings
// Track Record). Reads the saved digest (GET /earnings/digests, SQLite only);
// asking for one is the same on-demand Claude run as the Earnings page's
// Results In board, offered only for a fresh report.
import { useCallback, useEffect, useState } from 'react'
import { getEarningsDigests, startEarningsDigests } from '../../api/client'
import type { EarningsDigest, EarningsDigestStatus } from '../../types'
import { GUIDANCE, Point } from './ResultsBoard'

const POLL_MS = 4000
const ASK_WITHIN_DAYS = 30
const busy = (d?: EarningsDigest) => !!d && d.status !== 'done' && d.status !== 'error'
const day = (s: string | null) => (s ? new Date(s.slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '')

export function EarningsKeyPoints({ code, lastReport, sinceLast }: { code: string; lastReport: string | null; sinceLast: number | null }) {
  const [digest, setDigest] = useState<EarningsDigest | undefined>()
  const [status, setStatus] = useState<EarningsDigestStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    getEarningsDigests([code])
      .then((r) => {
        setDigest(r.items[code])
        setStatus(r.status)
      })
      .catch(() => {})
  }, [code])
  useEffect(load, [load])
  useEffect(() => {
    if (!busy(digest)) return
    const t = window.setInterval(load, POLL_MS)
    return () => window.clearInterval(t)
  }, [digest, load])

  const stale = !!digest && digest.status === 'done' && !!lastReport && (digest.report_date ?? '') < lastReport.slice(0, 10)
  const ans = digest?.status === 'done' && !stale ? digest.answer : null
  const fresh = sinceLast != null && sinceLast >= 0 && sinceLast <= ASK_WITHIN_DAYS
  if (!ans && !busy(digest) && !fresh) return null // nothing saved, and no recent report worth asking about

  const ask = (force: boolean) => {
    setErr(null)
    startEarningsDigests([code], force)
      .then((r) => {
        setStatus(r.status)
        load()
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }
  const canAsk = !!status?.ready
  const g = ans ? GUIDANCE[ans.guidance] : null
  return (
    <div className="border-t border-hairline px-3 py-2.5">
      <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
        Key Points{ans && digest?.period ? ` · ${digest.period}` : ''}{ans && digest?.report_date ? ` · reported ${day(digest.report_date)}` : ''}
      </p>
      {ans ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {g && <span className={`rounded-full border px-1.5 py-px text-[10px] font-semibold ${g.cls}`}>{g.label}</span>}
            <p className="text-[12.5px] font-semibold leading-snug text-ink [text-wrap:balance]">{ans.headline}</p>
          </div>
          <ul className="mt-1.5 space-y-1">
            {ans.points.map((p, i) => (
              <Point key={i} p={p} />
            ))}
          </ul>
          <p className="mt-1.5 flex items-center gap-2 text-[10px] text-ink-muted">
            Key points by Claude from public data
            {digest!.removed ? ` · ${digest!.removed} unbacked statement${digest!.removed === 1 ? '' : 's'} removed` : ''}
            <button type="button" onClick={() => ask(true)} disabled={!canAsk} className="ml-auto cursor-pointer font-semibold hover:text-ink-2 disabled:cursor-default disabled:opacity-50" title="Ask again (uses one of today's runs)">
              ↻ Refresh
            </button>
          </p>
        </>
      ) : busy(digest) ? (
        <p className="flex items-center gap-2 text-[12px] text-ink-muted">
          <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-brand/30 border-t-brand" aria-hidden />
          {digest!.status === 'queued' ? 'Waiting its turn…' : digest!.status === 'gathering' ? 'Gathering the report, headlines and source calls…' : 'Claude is reading it…'}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => ask(stale)}
            disabled={!canAsk}
            title={canAsk ? undefined : status?.reason ?? 'Not available right now'}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-brand/50 bg-brand/10 px-3 py-1 text-[12px] font-semibold text-brand transition hover:bg-brand/20 disabled:cursor-default disabled:opacity-50"
          >
            ✦ Key Points
          </button>
          <span className="text-[11px] text-ink-muted">
            {err ? <span className="text-down">{err}</span> : digest?.status === 'error' ? <span className="text-down">Last try failed: {digest.error}</span> : stale ? 'New report since the last key points' : 'Results, guidance, reaction, what sources say'}
          </span>
        </div>
      )}
    </div>
  )
}
